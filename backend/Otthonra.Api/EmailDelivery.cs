using System.Data;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record EmailListingPreview(string Kind, string Title, string PublicKey, string Location, string[] Parameters,
    string? ImageUrl = null);
public sealed record EmailNotificationContext(Guid NotificationId, Guid RecipientId, string CounterpartGivenName,
    string OwnKind, string OwnTitle, string OwnPublicKey, string CounterpartKind, string CounterpartPublicKey,
    DateTime? RequestCreatedAt = null, DateTime? RequestExpiresAt = null,
    int? CreditedAmount = null, bool? PurchasedCredits = null, int? RequestedFeedback = null,
    int? ReceivedFeedback = null, DateTime? FeedbackExpiresAt = null,
    EmailListingPreview? OwnListing = null, EmailListingPreview? CounterpartListing = null);
public sealed record EmailDiscoveryContext(UserNotification Notification, EmailNotificationContext Context);

// A durable per-user/category lease batches concurrent message events across instances.
public sealed class EmailDeliveryState
{
    public Guid UserId { get; set; }
    public string Category { get; set; } = "";
    public Guid? LeaseId { get; set; }
    public DateTime? LeaseUntil { get; set; }
    public DateTime? LastSentAt { get; set; }
}
public sealed class EmailDeliveryService(IServiceScopeFactory scopes, EmailSettings settings, EmailSecrets secrets,
    ITransactionalEmailTransport transport, TimeProvider clock, ILogger<EmailDeliveryService> logger)
{
    private readonly SemaphoreSlim running = new(1, 1);
    public async Task<int> RunAsync(CancellationToken ct = default, Guid? accountUserId = null)
    {
        if (!settings.Ready) return 0;
        var ownsScan = accountUserId is null;
        // Account delivery cannot wait behind a throttled background scan: the
        // durable per-user/category leases already serialize immediate attempts.
        if (ownsScan && !await running.WaitAsync(0, ct)) return 0;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct); timeout.CancelAfter(TimeSpan.FromSeconds(accountUserId is null ? 45 : 10));
            await using var scope = scopes.CreateAsyncScope(); var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            var now = clock.GetUtcNow().UtcDateTime;
            var query = db.Set<EmailOutboxItem>().AsNoTracking().Where(row => !row.EventKey.StartsWith(TestEmailScenarios.OutboxMarker) && row.AvailableAt <= now
                && (row.Status == "queued" || row.Status == "leased" && row.LeaseUntil <= now));
            if (accountUserId is not null) query = query.Where(row => row.UserId == accountUserId && (row.Category == "verify" || row.Category == "reset"));
            var heads = await query.OrderBy(row => row.AvailableAt).ThenBy(row => row.Id).Take(40)
                .Select(row => new { row.UserId, row.Category }).Distinct().ToListAsync(timeout.Token);
            var delivered = 0;
            foreach (var head in heads)
            {
                var batch = await ClaimAsync(db, head.UserId, head.Category, clock.GetUtcNow().UtcDateTime, timeout.Token);
                if (batch.Length == 0) continue;
                delivered += await DeliverAsync(db, batch, timeout.Token);
                db.ChangeTracker.Clear();
            }
            // No scans/backfill. Retain bounded delivery receipts for 30 days and erase encrypted links.
            var cutoff = now.AddDays(-30);
            var stale = await db.Set<EmailOutboxItem>().Where(row => row.CreatedAt < cutoff && (row.Status == "sent" || row.Status == "suppressed" || row.Status == "failed"))
                .OrderBy(row => row.CreatedAt).Select(row => row.Id).Take(100).ToArrayAsync(timeout.Token);
            if (stale.Length > 0) await db.Set<EmailOutboxItem>().Where(row => stale.Contains(row.Id)).ExecuteDeleteAsync(timeout.Token);
            var hashes = await db.Set<EmailToken>().Where(row => row.ExpiresAt < cutoff).OrderBy(row => row.ExpiresAt).Select(row => row.Hash).Take(100).ToArrayAsync(timeout.Token);
            if (hashes.Length > 0) await db.Set<EmailToken>().Where(row => hashes.Contains(row.Hash)).ExecuteDeleteAsync(timeout.Token);
            return delivered;
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return 0; }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            // Never log provider text, email addresses, links or credentials.
            logger.LogWarning("Email delivery batch deferred ({Category})", error.GetType().Name); return 0;
        }
        finally { if (ownsScan) running.Release(); }
    }
    // Called only by the deployment-fenced TEST scenario service. Scenario rows
    // keep the normal recipient/preferences/read/provider checks, but each event
    // has its own outbox lease and never changes the ordinary category cooldown.
    internal async Task<int> RunTestScenarioAsync(string deploymentId, Guid[] notificationIds, CancellationToken ct)
    {
        if (!settings.Ready || notificationIds.Length is < 1 or > TestEmailScenarios.ExpectedNotifications) return 0;
        await using var scope = scopes.CreateAsyncScope(); var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        if (db.TestEmailScenarios is not { Enabled: true } configured || configured.DeploymentId != deploymentId) return 0;
        await TestEmailScenarios.ValidateCurrentAsync(db, deploymentId, ct);
        var prefix = TestEmailScenarios.OutboxPrefix(deploymentId);
        var approved = await TestEmailScenarios.NotificationQuery(db, deploymentId).Where(row => notificationIds.Contains(row.Id))
            .Select(row => row.Id).ToArrayAsync(ct);
        var now = clock.GetUtcNow().UtcDateTime;
        var candidates = await db.Set<EmailOutboxItem>().AsNoTracking().Where(row => row.UserId == TestEmailScenarios.RecipientId
            && row.EventKey.StartsWith(prefix) && row.NotificationId != null && approved.Contains(row.NotificationId.Value)
            && (row.Status == "queued" && (row.Attempts == 0 || row.AvailableAt <= now) || row.Status == "leased" && row.LeaseUntil <= now))
            .OrderBy(row => row.CreatedAt).ThenBy(row => row.Id).Select(row => row.Id).Take(TestEmailScenarios.ExpectedNotifications).ToArrayAsync(ct);
        var sent = 0; var elapsed = Stopwatch.StartNew();
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct); budget.CancelAfter(TimeSpan.FromSeconds(45));
        try
        {
            for (var index = 0; index < candidates.Length; index++)
            {
                if (elapsed.Elapsed > TimeSpan.FromSeconds(30)) break;
                // SES sandbox permits one message per second. Capture transports
                // never contact SES and need no real-time pause in CI.
                if (index > 0 && !settings.Capture) await Task.Delay(TimeSpan.FromMilliseconds(1100), budget.Token);
                await using (var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, budget.Token))
                {
                    _ = await ActivityNotifications.LockUsersAsync(db, [TestEmailScenarios.RecipientId], budget.Token);
                    var row = (await db.Set<EmailOutboxItem>().FromSqlInterpolated($"SELECT * FROM `EmailOutbox` WHERE `Id`={candidates[index]} FOR UPDATE").ToListAsync(budget.Token)).SingleOrDefault();
                    now = clock.GetUtcNow().UtcDateTime;
                    if (row is null || row.UserId != TestEmailScenarios.RecipientId || !row.EventKey.StartsWith(prefix, StringComparison.Ordinal)
                        || row.NotificationId is not Guid noteId || !approved.Contains(noteId)
                        || !(row.Status == "queued" && (row.Attempts == 0 || row.AvailableAt <= now) || row.Status == "leased" && row.LeaseUntil <= now))
                    { await tx.CommitAsync(budget.Token); db.ChangeTracker.Clear(); continue; }
                    row.Status = "leased"; row.LeaseId = Guid.NewGuid(); row.LeaseUntil = now.AddMinutes(2); row.Attempts++;
                    await db.SaveChangesAsync(budget.Token); await tx.CommitAsync(budget.Token);
                }
                var leased = db.Set<EmailOutboxItem>().Local.Single(row => row.Id == candidates[index]);
                sent += await DeliverAsync(db, [leased], budget.Token, scenario: true);
                db.ChangeTracker.Clear();
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { }
        return sent;
    }
    private static TimeSpan Cooldown(string category) => category switch { "message" => TimeSpan.FromMinutes(15), "discovery" => TimeSpan.FromHours(23), _ => TimeSpan.Zero };
    private async Task<EmailOutboxItem[]> ClaimAsync(AppDb db, Guid userId, string category, DateTime now, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        // Same user-first ordering as source writes; no network call under these locks.
        if ((await db.Users.FromSqlInterpolated($"SELECT * FROM `Users` WHERE `Id` = {userId} FOR UPDATE").ToListAsync(ct)).Count == 0) return [];
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT IGNORE INTO `EmailDeliveryStates` (`UserId`,`Category`) VALUES ({userId},{category})", ct);
        var state = (await db.Set<EmailDeliveryState>().FromSqlInterpolated($"SELECT * FROM `EmailDeliveryStates` WHERE `UserId` = {userId} AND `Category` = {category} FOR UPDATE").ToListAsync(ct)).Single();
        if (state.LeaseUntil > now) return [];
        var earliest = state.LastSentAt?.Add(Cooldown(category));
        if (earliest > now)
        {
            await db.Set<EmailOutboxItem>().Where(row => row.UserId == userId && row.Category == category && !row.EventKey.StartsWith(TestEmailScenarios.OutboxMarker) && row.Status == "queued" && row.AvailableAt < earliest)
                .ExecuteUpdateAsync(setters => setters.SetProperty(row => row.AvailableAt, earliest!.Value), ct);
            await tx.CommitAsync(ct); return [];
        }
        var account = category is "verify" or "reset";
        var pending = account
            ? db.Set<EmailOutboxItem>().FromSqlInterpolated($"SELECT * FROM `EmailOutbox` WHERE `UserId` = {userId} AND `Category` = {category} AND `EventKey` NOT LIKE 'test-email:%' AND `AvailableAt` <= {now} AND (`Status` = 'queued' OR (`Status` = 'leased' AND `LeaseUntil` <= {now})) ORDER BY `CreatedAt` DESC,`Id` DESC LIMIT 50 FOR UPDATE")
            : db.Set<EmailOutboxItem>().FromSqlInterpolated($"SELECT * FROM `EmailOutbox` WHERE `UserId` = {userId} AND `Category` = {category} AND `EventKey` NOT LIKE 'test-email:%' AND `AvailableAt` <= {now} AND (`Status` = 'queued' OR (`Status` = 'leased' AND `LeaseUntil` <= {now})) ORDER BY `AvailableAt`,`Id` LIMIT 50 FOR UPDATE");
        var rows = await pending.ToArrayAsync(ct);
        // Only the newest account challenge can remain valid. Deliver it now,
        // suppressing a bounded stale backlog in the same attempt, not next hour.
        if (!account && category is not "message" and not "discovery") rows = rows.Take(1).ToArray();
        if (rows.Length == 0) { await tx.CommitAsync(ct); return []; }
        var lease = Guid.NewGuid(); state.LeaseId = lease; state.LeaseUntil = now.AddMinutes(2);
        foreach (var row in rows) { row.Status = "leased"; row.LeaseId = lease; row.LeaseUntil = state.LeaseUntil; row.Attempts++; }
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct); return rows;
    }
    private async Task<int> DeliverAsync(AppDb db, EmailOutboxItem[] batch, CancellationToken ct, bool scenario = false)
    {
        var first = batch[0]; var now = clock.GetUtcNow().UtcDateTime;
        try
        {
            var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(row => row.Id == first.UserId, ct);
            var valid = new List<EmailOutboxItem>();
            var discoveryContexts = new Dictionary<(string Kind, Guid Id), EmailDiscoveryContext>();
            UserNotification? firstNotification = null;
            foreach (var row in batch)
            {
                if (user is null || user.Email != row.Recipient || !settings.Allows(row.Recipient)) { Suppress(row); continue; }
                if (row.Category is "verify" or "reset")
                {
                    var token = row.ProtectedToken is null ? "" : secrets.Unprotect(row.ProtectedToken, "account-token");
                    var stored = await db.Set<EmailToken>().AsNoTracking().Where(item => item.UserId == user.Id && item.Email == user.Email
                        && item.Purpose == row.Category && item.ConsumedAt == null && item.ExpiresAt > now).OrderByDescending(item => item.CreatedAt).FirstOrDefaultAsync(ct);
                    var hash = row.Category == "verify" && stored?.Nonce is not null ? secrets.CodeHash(user.Id, stored.Nonce, token) : EmailSecrets.Hash(token);
                    if (stored is null || stored.Hash != hash || row.Category == "verify" && user.EmailVerifiedAt is not null) { Suppress(row); continue; }
                }
                else
                {
                    if (user.EmailVerifiedAt is null || row.Category != "discovery" && !EmailPreferences.For(user).Allows(row.Category)) { Suppress(row); continue; }
                    var notification = await db.UserNotifications.AsNoTracking().SingleOrDefaultAsync(item => item.Id == row.NotificationId && item.UserId == user.Id, ct);
                    if (notification is null || notification.ReadAt is not null) { Suppress(row); continue; }
                    if (row.Category == "discovery" && !await TransactionalEmail.DiscoveryEnabledAsync(db, notification, ct)) { Suppress(row); continue; }
                    if (row.Category == "discovery" && TransactionalEmail.DiscoveryProfile(notification) is { } profile
                        && !discoveryContexts.ContainsKey(profile))
                    {
                        var discoveryContext = await NotificationContextAsync(db, user.Id, notification, ct);
                        if (discoveryContext is null || discoveryContext.NotificationId != notification.Id || discoveryContext.RecipientId != user.Id
                            || discoveryContext.OwnKind != profile.Kind || discoveryContext.OwnPublicKey != PublicLanding.SourceKey(profile.Kind, profile.Id))
                        { Suppress(row); continue; }
                        discoveryContexts.Add(profile, new(notification, discoveryContext));
                    }
                    if (row.Category == "message" && !await db.Messages.AsNoTracking().AnyAsync(message => message.MatchId == notification.MatchId && message.SenderId != user.Id && message.ReadAt == null, ct))
                    { Suppress(row); continue; }
                    if (valid.Count == 0) firstNotification = notification;
                }
                valid.Add(row);
            }
            string? acknowledgement = null;
            if (valid.Count > 0)
            {
                var context = TransactionalEmail.DiscoveryProfile(firstNotification) is { } firstProfile && discoveryContexts.TryGetValue(firstProfile, out var firstDiscovery)
                    ? firstDiscovery.Context : await NotificationContextAsync(db, user!.Id, firstNotification, ct);
                var outgoing = Compose(user!, valid, settings, secrets, now, firstNotification, context?.CounterpartGivenName, context, discoveryContexts.Values.ToArray());
                using var deliveryTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct); deliveryTimeout.CancelAfter(TimeSpan.FromSeconds(8));
                acknowledgement = await transport.SendAsync(outgoing, deliveryTimeout.Token);
                foreach (var row in valid) { row.Status = "sent"; row.SentAt = now; row.ProviderMessageId = acknowledgement; if (!settings.Capture) row.ProtectedToken = null; row.LastErrorCode = null; }
            }
            if (scenario) await CompleteScenarioAsync(db, batch, ct);
            else await CompleteAsync(db, batch, acknowledgement is not null, now, ct);
            return acknowledgement is null ? 0 : 1;
        }
        catch (Exception error) when (error is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            foreach (var row in batch.Where(row => row.Status == "leased"))
            {
                row.Status = row.Attempts >= 8 ? "failed" : "queued";
                row.AvailableAt = now.AddSeconds(Math.Min(3600, 30 * Math.Pow(2, Math.Min(row.Attempts, 7))));
                row.LastErrorCode = error is CryptographicException or FormatException ? "invalid_payload" : "delivery_retry";
                if (row.Status == "failed") row.ProtectedToken = null;
            }
            if (scenario) await CompleteScenarioAsync(db, batch, ct);
            else await CompleteAsync(db, batch, false, now, ct);
            return 0;
        }
    }
    private static void Suppress(EmailOutboxItem row) { row.Status = "suppressed"; row.ProtectedToken = null; row.LastErrorCode = null; }
    private static async Task CompleteScenarioAsync(AppDb db, EmailOutboxItem[] batch, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        _ = await ActivityNotifications.LockUsersAsync(db, [TestEmailScenarios.RecipientId], ct);
        foreach (var row in batch)
            await db.Set<EmailOutboxItem>().Where(item => item.Id == row.Id && item.UserId == TestEmailScenarios.RecipientId
                && item.LeaseId == row.LeaseId && item.Status == "leased" && item.EventKey.StartsWith(TestEmailScenarios.OutboxMarker))
                .ExecuteUpdateAsync(setters => setters.SetProperty(item => item.Status, row.Status).SetProperty(item => item.AvailableAt, row.AvailableAt)
                    .SetProperty(item => item.SentAt, row.SentAt).SetProperty(item => item.ProviderMessageId, row.ProviderMessageId)
                    .SetProperty(item => item.ProtectedToken, row.ProtectedToken).SetProperty(item => item.LastErrorCode, row.LastErrorCode), ct);
        await tx.CommitAsync(ct);
    }
    private static async Task CompleteAsync(AppDb db, EmailOutboxItem[] batch, bool sent, DateTime now, CancellationToken ct)
    {
        var first = batch[0]; var lease = first.LeaseId;
        // Fencing ensures a late acknowledgement cannot overwrite a newer worker's lease.
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        // Claim and completion both lock state before outbox. Fence a suspended
        // worker before touching rows that may already belong to a newer batch.
        var ownedState = await db.Set<EmailDeliveryState>().FromSqlInterpolated($"SELECT * FROM `EmailDeliveryStates` WHERE `UserId` = {first.UserId} AND `Category` = {first.Category} AND `LeaseId` = {lease} FOR UPDATE").ToListAsync(ct);
        if (ownedState.Count == 0) { await tx.CommitAsync(ct); return; }
        foreach (var row in batch)
            await db.Set<EmailOutboxItem>().Where(item => item.Id == row.Id && item.LeaseId == lease && item.Status == "leased")
                .ExecuteUpdateAsync(setters => setters.SetProperty(item => item.Status, row.Status).SetProperty(item => item.AvailableAt, row.AvailableAt)
                    .SetProperty(item => item.SentAt, row.SentAt).SetProperty(item => item.ProviderMessageId, row.ProviderMessageId)
                    .SetProperty(item => item.ProtectedToken, row.ProtectedToken).SetProperty(item => item.LastErrorCode, row.LastErrorCode)
                    .SetProperty(item => item.LeaseUntil, (DateTime?)null).SetProperty(item => item.LeaseId, (Guid?)null), ct);
        var states = db.Set<EmailDeliveryState>().Where(state => state.UserId == first.UserId && state.Category == first.Category && state.LeaseId == lease);
        if (sent) await states.ExecuteUpdateAsync(setters => setters.SetProperty(state => state.LastSentAt, now).SetProperty(state => state.LeaseId, (Guid?)null).SetProperty(state => state.LeaseUntil, (DateTime?)null), ct);
        else await states.ExecuteUpdateAsync(setters => setters.SetProperty(state => state.LeaseId, (Guid?)null).SetProperty(state => state.LeaseUntil, (DateTime?)null), ct);
        await tx.CommitAsync(ct);
    }
    private static async Task<EmailNotificationContext?> NotificationContextAsync(AppDb db, Guid recipientId, UserNotification? notification, CancellationToken ct)
    {
        if (notification is null || notification.UserId != recipientId) return null;
        if (notification.Kind is "incoming_like" or "incoming_expiring" or "match_created" or "message_received")
            return await PairContextAsync(db, recipientId, notification, ct);

        if (notification.Kind == "credit_added")
        {
            var sourceId = NotificationSourceId(notification);
            if (sourceId is null) return null;
            var credit = await db.CreditEntries.AsNoTracking().Where(row => row.Id == sourceId && row.UserId == recipientId
                && row.Amount > 0 && row.RefundedDecisionId == null && row.RefundedFeedbackPackageId == null)
                .Select(row => new { row.Id, row.Amount }).SingleOrDefaultAsync(ct);
            if (credit is null || credit.Amount != notification.Amount) return null;
            var purchased = await db.Set<PaymentOrder>().AsNoTracking().AnyAsync(row => row.Id == credit.Id
                && row.UserId == recipientId && row.Status == "credited" && row.Credits == credit.Amount
                && (row.Purpose == "credits" || row.Purpose == "photo"), ct);
            return new(notification.Id, recipientId, "", notification.EntityKind ?? "", "", "", "", "",
                CreditedAmount: credit.Amount, PurchasedCredits: purchased);
        }

        if (notification.Kind is not ("discovery_available" or "photo_expired" or "like_refund"
            or "feedback_received" or "feedback_completed" or "feedback_expired" or "feedback_refund")
            || notification.EntityKind is not ("property" or "search") || notification.EntityId is not { } ownId) return null;
        var ownProperty = notification.EntityKind == "property";
        if (notification.Kind is not ("discovery_available" or "like_refund") && !ownProperty) return null;
        if (ownProperty && notification.PropertyId is { } propertyId && propertyId != ownId
            || !ownProperty && notification.SearchRequestId is { } searchId && searchId != ownId) return null;
        EmailNotificationContext? context;
        if (ownProperty)
        {
            var property = await db.Properties.AsNoTracking().Where(row => row.Id == ownId && row.OwnerId == recipientId)
                .Select(row => new { row.Title, row.PublicListingKey }).SingleOrDefaultAsync(ct);
            context = property is null ? null : new(notification.Id, recipientId, "", "property",
                PublicProfile.Title(property.Title, "hirdetésed"), property.PublicListingKey ?? PublicLanding.SourceKey("property", ownId), "", "");
        }
        else
        {
            var search = await db.SearchRequests.AsNoTracking().Where(row => row.Id == ownId && row.OwnerId == recipientId)
                .Select(row => new { row.Title, row.PublicListingKey }).SingleOrDefaultAsync(ct);
            context = search is null ? null : new(notification.Id, recipientId, "", "search",
                PublicProfile.Title(search.Title, "keresésed"), search.PublicListingKey ?? PublicLanding.SourceKey("search", ownId), "", "");
        }
        if (context is null) return null;
        if (notification.Kind == "feedback_received")
        {
            var sourceId = NotificationSourceId(notification);
            var exists = await (from invitation in db.FeedbackInvitations.AsNoTracking()
                join package in db.FeedbackPackages.AsNoTracking() on invitation.PackageId equals package.Id
                where invitation.Id == sourceId && package.OwnerId == recipientId && package.PropertyId == ownId && invitation.PropertyId == ownId
                    && invitation.AnsweredAt != null && invitation.Reason != null && invitation.Reason != SellerFeedbackPolicy.Decline
                select invitation.Id).AnyAsync(ct);
            if (!exists) return null;
        }
        if (notification.Kind == "like_refund")
        {
            var sourceId = notification.DecisionId ?? NotificationSourceId(notification);
            var decision = await db.Decisions.IgnoreQueryFilters().AsNoTracking().Where(row => row.Id == sourceId
                && row.ActorUserId == recipientId && row.ActorKind == notification.EntityKind
                && row.PropertyId == notification.PropertyId && row.SearchRequestId == notification.SearchRequestId
                && row.RefundedAt != null && row.Charged > 0)
                .Select(row => new { row.Charged }).SingleOrDefaultAsync(ct);
            return decision is null || decision.Charged != notification.Amount ? null : context with { CreditedAmount = decision.Charged };
        }
        if (notification.Kind is "feedback_completed" or "feedback_expired" or "feedback_refund")
        {
            var sourceId = notification.FeedbackPackageId ?? NotificationSourceId(notification);
            var package = await db.FeedbackPackages.AsNoTracking().Where(row => row.Id == sourceId && row.OwnerId == recipientId && row.PropertyId == ownId)
                .Select(row => new { row.Size, row.ReceivedCount, row.ExpiresAt, row.RefundedCredits, row.RefundedAt }).SingleOrDefaultAsync(ct);
            if (package is null) return null;
            if (notification.Kind == "feedback_refund" && (package.RefundedAt is null || package.RefundedCredits <= 0
                || package.RefundedCredits != notification.Amount)) return null;
            context = context with { RequestedFeedback = package.Size, ReceivedFeedback = package.ReceivedCount,
                FeedbackExpiresAt = package.ExpiresAt, CreditedAmount = notification.Kind == "feedback_refund" ? package.RefundedCredits : null };
        }
        return context;
    }
    private static Guid? NotificationSourceId(UserNotification notification)
    {
        var prefix = notification.Kind + ":";
        return notification.EventKey?.StartsWith(prefix, StringComparison.Ordinal) == true
            && Guid.TryParseExact(notification.EventKey[prefix.Length..], "D", out var sourceId) ? sourceId : null;
    }
    private static async Task<EmailNotificationContext?> PairContextAsync(AppDb db, Guid recipientId, UserNotification? notification, CancellationToken ct)
    {
        if (notification is null || notification.UserId != recipientId
            || notification.Kind is not ("incoming_like" or "incoming_expiring" or "match_created" or "message_received")
            || notification.PropertyId is not { } propertyId || notification.SearchRequestId is not { } searchId
            || notification.EntityKind is not ("property" or "search")
            || notification.EntityId != (notification.EntityKind == "property" ? propertyId : searchId)) return null;
        if (notification.Kind == "match_created" && (notification.MatchId is not { } matchId
            || !await db.Matches.AsNoTracking().AnyAsync(row => row.Id == matchId && row.PropertyId == propertyId && row.SearchRequestId == searchId, ct))) return null;
        var ownProperty = notification.EntityKind == "property";
        // Resolve only display fields for this notification's exact owned pair,
        // independently of the recipient's currently active profile.
        var pair = await (from property in db.Properties.AsNoTracking()
                      from search in db.SearchRequests.AsNoTracking()
                      where property.Id == propertyId && search.Id == searchId
                          && property.OwnerId != search.OwnerId
                          && (ownProperty ? property.OwnerId == recipientId : search.OwnerId == recipientId)
                      join counterpart in db.Users.AsNoTracking()
                          on (ownProperty ? search.OwnerId : property.OwnerId) equals counterpart.Id
                      select new { counterpart.FirstName, PropertyTitle = property.Title, SearchTitle = search.Title,
                          PropertyKey = property.PublicListingKey, SearchKey = search.PublicListingKey,
                          PropertyOwnerId = property.OwnerId, SearchOwnerId = search.OwnerId }).SingleOrDefaultAsync(ct);
        if (pair is null) return null;
        DateTime? createdAt = null;
        if (notification.Kind is "incoming_like" or "incoming_expiring")
        {
            var prefix = notification.Kind + ":";
            var sourceId = notification.DecisionId;
            if (sourceId is null && notification.EventKey?.StartsWith(prefix, StringComparison.Ordinal) == true
                && Guid.TryParse(notification.EventKey[prefix.Length..], out var parsed)) sourceId = parsed;
            if (sourceId is { } id)
                createdAt = await db.Decisions.IgnoreQueryFilters().AsNoTracking()
                    .Where(decision => decision.Id == id && decision.PropertyId == propertyId && decision.SearchRequestId == searchId
                        && decision.ActorKind == (ownProperty ? "search" : "property") && decision.ActorUserId != recipientId)
                    .Select(decision => (DateTime?)decision.CreatedAt).SingleOrDefaultAsync(ct);
        }
        var propertyKey = pair.PropertyKey ?? PublicLanding.SourceKey("property", propertyId);
        var searchKey = pair.SearchKey ?? PublicLanding.SourceKey("search", searchId);
        EmailListingPreview? ownListing = null, counterpartListing = null;
        if (notification.Kind == "match_created")
        {
            // Only a proved match loads the two bounded source entities. The
            // resulting preview whitelist never carries contacts or addresses.
            var property = await db.Properties.AsNoTracking().SingleOrDefaultAsync(row => row.Id == propertyId && row.OwnerId == pair.PropertyOwnerId, ct);
            var search = await db.SearchRequests.AsNoTracking().SingleOrDefaultAsync(row => row.Id == searchId && row.OwnerId == pair.SearchOwnerId, ct);
            var propertyPreview = property is null ? null : PropertyListingPreview(property);
            var searchPreview = search is null ? null : SearchListingPreview(search, own: !ownProperty);
            ownListing = ownProperty ? propertyPreview : searchPreview;
            counterpartListing = ownProperty ? searchPreview : propertyPreview;
        }
        return new(notification.Id, recipientId, pair.FirstName, notification.EntityKind!,
            PublicProfile.Title(ownProperty ? pair.PropertyTitle : pair.SearchTitle, "hirdetésed"),
            ownProperty ? propertyKey : searchKey, ownProperty ? "search" : "property", ownProperty ? searchKey : propertyKey,
            createdAt, createdAt?.AddDays(LikeRefundPolicy.ResponseDays), OwnListing: ownListing, CounterpartListing: counterpartListing);
    }
    public static EmailListingPreview? PropertyListingPreview(Property property, DateTime? now = null)
    {
        try
        {
            var teaser = PublicLanding.PropertyTeaser(property, AccountTypes.Private, includePaused: true)?.Teaser;
            if (teaser is null || LocationCatalog.ForProperty(property) is not { } location) return null;
            var key = property.PublicListingKey ?? PublicLanding.SourceKey("property", property.Id);
            if (!PublicListings.ValidKey("property", key)) return null;
            var parameters = new List<string> { teaser.Type, PreviewNumber(teaser.Price) + " Ft", PreviewNumber(teaser.Area) + " m²" };
            if (CommercialAttributes.UsesRooms(teaser.Type))
            {
                var rooms = teaser.WholeRooms is { } whole && teaser.HalfRooms is { } half
                    ? half == 0 ? whole + " szoba" : whole == 0 ? half + " fél szoba" : whole + " egész + " + half + " fél szoba"
                    : PreviewNumber(teaser.Rooms) + " szoba";
                parameters.Add(rooms);
            }
            // VisibleImages already applies the public HTTPS whitelist and
            // hides expired paid photos, even before lifecycle cleanup runs.
            var image = PropertyPhotoTerms.VisibleImages(property, now).FirstOrDefault();
            return new("property", teaser.Title, key, PreviewLocation([location]), parameters.ToArray(), image);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException) { return null; }
    }
    public static EmailListingPreview? SearchListingPreview(SearchRequest search, bool own = false)
    {
        try
        {
            var teaser = PublicLanding.SearchTeaser(search, AccountTypes.Private, includePaused: true)?.Teaser;
            if (teaser is null) return null;
            var key = search.PublicListingKey ?? PublicLanding.SourceKey("search", search.Id);
            if (!PublicListings.ValidKey("search", key)) return null;
            // A match shares contact details, never the other person's private
            // ceiling. Only the exact recipient-owned search may use MaxPrice.
            var maximum = own ? search.MaxPrice : SearchBudgets.PublicMaximum(search);
            var parameters = new List<string> { teaser.Type };
            var price = PreviewRange(teaser.MinPrice, maximum, " Ft"); if (price.Length > 0) parameters.Add(price);
            var area = PreviewRange(teaser.MinArea, teaser.MaxArea, " m²"); if (area.Length > 0) parameters.Add(area);
            if (CommercialAttributes.UsesRooms(teaser.Type))
            {
                var rooms = PreviewRange(teaser.MinRooms, teaser.MaxRooms, " szoba"); if (rooms.Length > 0) parameters.Add(rooms);
            }
            return new("search", teaser.Title, key, PreviewLocation(LocationCatalog.ForSearch(search)), parameters.ToArray());
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException) { return null; }
    }
    private static string PreviewNumber(decimal value) => value.ToString("#,0.##", CultureInfo.GetCultureInfo("hu-HU"));
    private static string PreviewRange(decimal? minimum, decimal? maximum, string unit)
    {
        minimum = minimum >= 0 ? minimum : null; maximum = maximum >= 0 ? maximum : null;
        if (minimum > maximum) return "";
        if (minimum is { } min && maximum is { } max) return min == max ? PreviewNumber(min) + unit : PreviewNumber(min) + "–" + PreviewNumber(max) + unit;
        return minimum is { } lower ? "Legalább " + PreviewNumber(lower) + unit : maximum is { } upper ? "Legfeljebb " + PreviewNumber(upper) + unit : "";
    }
    private static string PreviewLocation(IEnumerable<Location> locations)
    {
        var coarse = locations.Select(location => string.IsNullOrWhiteSpace(location.District) ? location.City : location.City + ", " + location.District + " kerület")
            .Distinct(StringComparer.Ordinal).ToArray();
        return string.Join(" · ", coarse.Take(3)) + (coarse.Length > 3 ? " +" + (coarse.Length - 3).ToString(CultureInfo.InvariantCulture) : "");
    }
    public static OutgoingEmail Compose(User user, IReadOnlyList<EmailOutboxItem> rows, EmailSettings settings, EmailSecrets secrets, DateTime now,
        UserNotification? notification = null, string? counterpartGivenName = null, EmailNotificationContext? context = null,
        IReadOnlyList<EmailDiscoveryContext>? discoveryContexts = null)
    {
        var first = rows[0]; var account = first.Category is "verify" or "reset";
        if (notification is null || notification.Id != first.NotificationId || notification.UserId != user.Id
            || TransactionalEmail.Category(notification.Kind) != first.Category)
        { notification = null; counterpartGivenName = null; context = null; }
        if (context is not null && (notification is null || context.NotificationId != notification.Id || context.RecipientId != user.Id
            || context.OwnKind != (notification.EntityKind ?? ""))) context = null;
        EmailDiscoveryContext[] discovery = first.Category == "discovery" ? ValidDiscoveryContexts(user, rows,
            discoveryContexts ?? (notification is not null && context is not null ? [new(notification, context)] : [])) : [];
        counterpartGivenName = context?.CounterpartGivenName ?? counterpartGivenName;
        var code = first.Category == "verify" ? secrets.Unprotect(first.ProtectedToken!, "account-token") : null;
        var link = code is not null ? AccountEmail.VerificationLink(user, first, settings, secrets)
            : account ? settings.PublicOrigin + "#reset-password?token=" + Uri.EscapeDataString(secrets.Unprotect(first.ProtectedToken!, "account-token"))
            : settings.PublicOrigin + "#notifications?notification=" + first.NotificationId;
        var text = first.Category switch {
            "verify" => "Az e-mail-címed megerősítéséhez írd be ezt a kódot a lakáspiac.com-on. A kód 15 percig érvényes.",
            "reset" => "Az alábbi hivatkozással új jelszót állíthatsz be. A hivatkozás 30 percig használható. Ha nem te kérted, hagyd figyelmen kívül ezt az üzenetet.",
            "contact" => "Új kapcsolatfelvételi kérelmed érkezett. A részleteket a fiókodban találod.",
            "match" => "Vegyétek fel a kapcsolatot, és beszéljétek meg a következő lépést!",
            "message" => rows.Count > 1 ? "Új üzeneteid érkeztek." : "Új üzeneted érkezett.",
            "discovery" => "Új, számodra megfelelő ajánlások várnak a felfedezésben.", _ => "Új rendszerértesítésed érkezett. A részleteket a fiókodban találod."
        };
        var heading = discovery.Length > 1 ? TransactionalEmail.Subject("discovery")
            : first.Category == "message" && rows.Count > 1 && notification?.Kind != "message_received"
                ? "Új üzeneteid érkeztek" : TransactionalEmail.Subject(first.Category, discovery.FirstOrDefault()?.Notification ?? notification, counterpartGivenName);
        var subject = "lakáspiac.com – " + heading;
        var styles = "";
        var plain = text + "\n\n" + (code ?? link);
        var html = "<p>" + WebUtility.HtmlEncode(text)
            + (code is null ? "</p><p><a href=\"" + WebUtility.HtmlEncode(link) + "\">Megnyitás a lakáspiac.com-on</a></p>" : "</p><p style=\"font-family:ui-monospace,monospace;font-size:32px;font-weight:bold;letter-spacing:2px\">" + code + "</p>");
        if (code is not null)
        {
            plain += "\n\nAz e-mail-címedet ezen a hivatkozáson is megerősítheted:\n" + link;
            html += "<p>Az e-mail-címedet ezen a hivatkozáson is megerősítheted:</p><p>" + EmailButton(link, "Email-cím megerősítése", true) + "</p>";
        }
        else if (notification?.Kind is ("incoming_like" or "incoming_expiring")
            && context is { RequestCreatedAt: { } arrived, RequestExpiresAt: { } expires })
        {
            var name = PublicProfile.GivenName(counterpartGivenName);
            if (name.Length == 0) name = "Valaki";
            var own = ListingUrl(settings, context.OwnKind, context.OwnPublicKey, link);
            var other = ListingUrl(settings, context.CounterpartKind, context.CounterpartPublicKey, link);
            var title = PublicProfile.Title(context.OwnTitle, "hirdetésed");
            var warning = notification.Kind == "incoming_expiring";
            var days = Math.Max(0, (int)Math.Floor((NotificationVisits.Normalize(now) - NotificationVisits.Normalize(arrived)).TotalDays));
            var age = days == 0 ? "ma" : days.ToString(CultureInfo.InvariantCulture) + " napja";
            var sentence = warning
                ? name + " " + age + " kapcsolatfelvételi kérelmet küldött " + title + " című hirdetéseddel kapcsolatban. Reagálj rá, míg nem késő!"
                : name + " kapcsolatfelvételi kérelmet küldött neked " + title + " című hirdetéseddel kapcsolatban:";
            var arrivedText = EmailTimestamp(arrived); var expiresText = EmailTimestamp(expires);
            var accept = link + "&action=accept"; var reject = link + "&action=reject";
            plain = sentence + "\n\nSaját hirdetésed: " + own + "\n\nÉrkezett: " + arrivedText + "\nLejár: " + expiresText
                + "\nMegtekintem: " + other + "\n\nElfogadom: " + accept + "\nElutasítom: " + reject;
            var linkedTitle = "<a href=\"" + WebUtility.HtmlEncode(own) + "\">" + WebUtility.HtmlEncode(title) + "</a>";
            var linkedSentence = warning
                ? WebUtility.HtmlEncode(name + " " + age + " kapcsolatfelvételi kérelmet küldött ") + linkedTitle
                    + " című hirdetéseddel kapcsolatban. Reagálj rá, míg nem késő!"
                : WebUtility.HtmlEncode(name) + " <a href=\"" + WebUtility.HtmlEncode(other) + "\">kapcsolatfelvételi kérelmet</a> küldött neked "
                    + linkedTitle + " című hirdetéseddel kapcsolatban:";
            html = "<p>" + linkedSentence + "</p><table role=\"presentation\"" + (warning ? "" : " width=\"100%\"")
                + " cellpadding=\"0\" cellspacing=\"0\" style=\"margin:16px 0;\"><tr>"
                + "<td style=\"vertical-align:middle;font-size:14px;line-height:1.6;\">Érkezett: " + WebUtility.HtmlEncode(arrivedText) + "<br>Lejár: <strong"
                + (warning ? " style=\"background:#fff0df;color:#a52a1c;padding:4px 6px;\"" : "") + ">" + WebUtility.HtmlEncode(expiresText) + "</strong></td>"
                + "<td" + (warning ? "" : " align=\"right\"") + " style=\"vertical-align:middle;padding-left:12px;\">"
                + (warning ? EmailViewButton(other) : EmailButton(other, "Megtekintem", false)) + "</td></tr></table><p>"
                + EmailButton(accept, "Elfogadom", true) + " " + EmailButton(reject, "Elutasítom", false) + "</p>";
        }
        else if (first.Category is "match" or "message")
        {
            if (notification?.Kind is "match_created" or "message_received") link += "&view=messages";
            var label = first.Category == "match" ? "Kapcsolatfelvétel" : "Megtekintés";
            plain = text + "\n\n" + label + ": " + link;
            html = "<p>" + WebUtility.HtmlEncode(text) + "</p><p>" + EmailButton(link, label, true) + "</p>";
            if (notification?.Kind == "match_created" && notification.MatchId.HasValue && context is { OwnKind: "property" or "search" })
            {
                var name = PublicProfile.GivenName(counterpartGivenName);
                if (name.Length == 0) name = "Valaki";
                var introduction = context.OwnKind == "property"
                    ? "Az ingatlanod párba állt " + name + " keresésével."
                    : "A keresésed párba állt " + name + " ingatlanával.";
                var cards = MatchListingCards(context, settings);
                plain = introduction + "\n\n" + cards.Plain + "\n\n" + plain;
                html = "<p>" + WebUtility.HtmlEncode(introduction) + "</p>" + cards.Html + html;
                styles = MatchListingStyles;
            }
        }
        else if (discovery.Length > 0)
        {
            var bodies = discovery.Select(item => NotificationBody(item.Notification, item.Context, settings,
                settings.PublicOrigin + "#notifications?notification=" + item.Notification.Id)!.Value).ToArray();
            plain = string.Join("\n\n", bodies.Select(body => body.Plain)); html = string.Join("", bodies.Select(body => body.Html));
        }
        else if (first.Category != "discovery" && notification is not null && context is not null && NotificationBody(notification, context, settings, link) is { } body)
        {
            plain = body.Plain;
            html = body.Html;
        }
        var recipient = PublicProfile.GivenName(user.FirstName);
        if (recipient.Length == 0) recipient = PublicProfile.FirstName(user.Name);
        var greeting = "Kedves " + (recipient.Length == 0 ? "Felhasználó" : recipient) + ",";
        var homepage = settings.PublicOrigin + "#landing";
        var unsubscribes = new List<(string? ProfileTitle, string Url)>();
        if (discovery.Length > 0)
            foreach (var item in discovery)
                unsubscribes.Add((discovery.Length > 1 ? PublicProfile.Title(item.Context.OwnTitle, item.Context.OwnKind == "property" ? "hirdetésed" : "keresésed") : null,
                    settings.PublicOrigin + "#email-unsubscribe?token=" + AccountEmail.UnsubscribeToken(user, "discovery", secrets, now, item.Notification)));
        else if (!account && (first.Category != "discovery" || TransactionalEmail.DiscoveryProfile(notification) is not null))
            unsubscribes.Add((null, settings.PublicOrigin + "#email-unsubscribe?token=" + AccountEmail.UnsubscribeToken(user, first.Category, secrets, now, notification)));
        plain = greeting + "\n\n" + plain + "\n\nÜdvözlettel:\nA lakáspiac.com csapata\n" + homepage + "\n\nlakáspiac.com\nAhol a jó üzlet rád talál."
            + string.Concat(unsubscribes.Select(item => "\nleiratkozás" + (item.ProfileTitle is null ? "" : " (" + item.ProfileTitle + ")") + ": " + item.Url));
        html = "<!doctype html><html lang=\"hu\">" + styles + "<body style=\"margin:0;color:#26352e;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;\">"
            + "<div style=\"max-width:640px;margin:0 auto;padding:24px 16px;\"><h1 style=\"font-size:24px;line-height:1.3;\">" + WebUtility.HtmlEncode(heading)
            + "</h1><p style=\"font-size:16px;\">" + WebUtility.HtmlEncode(greeting) + "</p>" + html
            + "<p>Üdvözlettel:<br>A <a href=\"" + WebUtility.HtmlEncode(homepage)
            + "\" style=\"color:inherit;text-decoration:underline;\">lakáspiac.com</a> csapata</p>" + EmailFooter(settings, unsubscribes) + "</div></body></html>";
        return new(first.Id, first.Recipient, subject, plain, html);
    }
    private static EmailDiscoveryContext[] ValidDiscoveryContexts(User user, IReadOnlyList<EmailOutboxItem> rows, IReadOnlyList<EmailDiscoveryContext> candidates)
    {
        var valid = new List<EmailDiscoveryContext>(); var profiles = new HashSet<(string Kind, Guid Id)>();
        foreach (var row in rows.Take(50))
        {
            if (row.Category != "discovery" || row.UserId != user.Id || row.Recipient != user.Email) continue;
            var item = candidates.Take(50).FirstOrDefault(candidate => candidate.Notification.Id == row.NotificationId
                && candidate.Notification.UserId == user.Id && candidate.Context.NotificationId == candidate.Notification.Id
                && candidate.Context.RecipientId == user.Id && TransactionalEmail.DiscoveryProfile(candidate.Notification) is { } profile
                && candidate.Context.OwnKind == profile.Kind && candidate.Context.OwnPublicKey == PublicLanding.SourceKey(profile.Kind, profile.Id));
            if (item is not null && TransactionalEmail.DiscoveryProfile(item.Notification) is { } target && profiles.Add(target)) valid.Add(item);
        }
        return valid.ToArray();
    }
    private const string MatchListingStyles = """
        <head><meta name="viewport" content="width=device-width, initial-scale=1"><style>
        @media only screen and (max-width:591px) {
          .email-match-card { height:calc(46vw - 14.72px) !important;min-height:132px !important; }
          .email-match-visual { height:calc(13.8vw - 4.416px) !important;line-height:calc(13.8vw - 4.416px) !important;font-size:30px !important; }
          .email-match-copy { padding:8px !important; }
          .email-match-parameters { font-size:11px !important; }
          .email-match-connection { font-size:20px !important; }
        }
        @media only screen and (max-width:400px) {
          .email-match-copy { padding:5px 6px !important; }
          .email-match-title { font-size:12px !important;line-height:1.15 !important; }
          .email-match-location,.email-match-parameters { font-size:10px !important;line-height:1.2 !important;margin-top:3px !important; }
        }
        @media only screen and (max-width:340px) {
          .email-match-visual { height:24px !important;line-height:24px !important;font-size:22px !important; }
          .email-match-copy { padding:4px 6px !important; }
        }
        </style></head>
        """;
    private static (string Plain, string Html) MatchListingCards(EmailNotificationContext context, EmailSettings settings)
    {
        var own = MatchListingCard(context.OwnListing, context.OwnKind, context.OwnPublicKey, "Saját hirdetésed", settings);
        var otherKind = context.OwnKind == "property" ? "search" : "property";
        var other = MatchListingCard(context.CounterpartKind == otherKind ? context.CounterpartListing : null,
            otherKind, context.CounterpartPublicKey, "Kapcsolódó hirdetés", settings);
        return (own.Plain + "\n\n" + other.Plain,
            "<table role=\"presentation\" class=\"email-match-pair\" width=\"560\" cellpadding=\"0\" cellspacing=\"0\" style=\"width:100%;max-width:560px;table-layout:fixed;margin:20px auto;\"><tr>"
            + "<td width=\"46%\" valign=\"top\">" + own.Html + "</td>"
            + "<td width=\"8%\" align=\"center\" class=\"email-match-connection\" aria-label=\"Kapcsolódás\" style=\"vertical-align:middle;font-size:28px;color:#427a59;\">&#128279;</td>"
            + "<td width=\"46%\" valign=\"top\">" + other.Html + "</td></tr></table>");
    }
    private static (string Plain, string Html) MatchListingCard(EmailListingPreview? preview, string kind, string key,
        string role, EmailSettings settings)
    {
        const string frame = "display:block;box-sizing:border-box;height:258px;overflow:hidden;border:1px solid #dce5da;border-radius:12px;background:#f4f8ef;color:#26352e;text-decoration:none;";
        const string visual = "display:block;height:104px;line-height:104px;text-align:center;background:#e5efde;color:#427a59;font-size:56px;";
        var icon = kind == "search" ? "&#128269;" : "&#8962;";
        if (preview is null || preview.Kind != kind || preview.PublicKey != key || !PublicListings.ValidKey(kind, key))
        {
            const string unavailable = "Ez a hirdetés már nem érhető el.";
            return (role + ":\n" + unavailable,
                "<div class=\"email-match-card\" style=\"" + frame + "background:#f2f3f0;color:#737d75;\"><span class=\"email-match-visual\" style=\"" + visual + "\">" + icon
                + "</span><span class=\"email-match-copy\" style=\"display:block;padding:10px;font-size:14px;\">" + unavailable + "</span></div>");
        }
        var title = PublicListings.Title(preview.Title, kind == "property" ? "Ingatlanhirdetés" : "Keresői hirdetés");
        var location = PublicProfile.Title(preview.Location, "");
        var parameters = preview.Parameters.Where(value => !string.IsNullOrWhiteSpace(value)).Take(4).ToArray();
        var link = ListingUrl(settings, kind, key, settings.PublicOrigin);
        var image = kind == "property" && preview.ImageUrl is { Length: > 0 } url
            ? PublicListings.Images(System.Text.Json.JsonSerializer.Serialize(new[] { url })).FirstOrDefault() : null;
        var picture = image is null
            ? "<span class=\"email-match-visual\" style=\"" + visual + "\">" + icon + "</span>"
            : "<img class=\"email-match-visual\" src=\"" + WebUtility.HtmlEncode(image)
                + "\" alt=\"\" height=\"104\" style=\"display:block;width:100%;max-width:100%;height:104px;object-fit:cover;border:0;\">";
        return (role + ": " + title + "\n" + (location.Length == 0 ? "" : location + "\n")
                + string.Join(" · ", parameters) + "\n" + link,
            "<a class=\"email-match-card\" href=\"" + WebUtility.HtmlEncode(link) + "\" aria-label=\"" + WebUtility.HtmlEncode(role + ": " + title)
                + "\" style=\"" + frame + "\">" + picture + "<span class=\"email-match-copy\" style=\"display:block;padding:10px;\">"
                + "<strong class=\"email-match-title\" style=\"display:block;font-size:15px;line-height:1.25;\">" + WebUtility.HtmlEncode(EmailCardExcerpt(title, 36)) + "</strong>"
                + (location.Length == 0 ? "" : "<span class=\"email-match-location\" style=\"display:block;margin-top:4px;font-size:12px;line-height:1.25;color:#657269;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;\">"
                    + WebUtility.HtmlEncode(location) + "</span>")
                + "<span class=\"email-match-parameters\" style=\"display:block;margin-top:4px;font-size:12px;line-height:1.35;\">"
                + WebUtility.HtmlEncode(string.Join(" · ", parameters)) + "</span></span></a>");
    }
    private static string EmailCardExcerpt(string value, int maximum)
    {
        var text = new StringInfo(value);
        return text.LengthInTextElements <= maximum ? value : text.SubstringByTextElements(0, maximum - 1).TrimEnd() + "…";
    }
    private static (string Plain, string Html)? NotificationBody(UserNotification notification, EmailNotificationContext context, EmailSettings settings, string link)
    {
        var title = PublicProfile.Title(context.OwnTitle, "hirdetésed");
        var own = ListingUrl(settings, context.OwnKind, context.OwnPublicKey, link);
        var linked = "<a href=\"" + WebUtility.HtmlEncode(own) + "\">" + WebUtility.HtmlEncode(title) + "</a>";
        (string Plain, string Html) Simple(string sentence, string htmlSentence, string label = "Megtekintés") =>
            (sentence + "\n\n" + label + ": " + link,
                "<p>" + htmlSentence + "</p><p>" + EmailButton(link, label, true) + "</p>");
        switch (notification.Kind)
        {
            case "discovery_available" when context.OwnKind == "search":
                return Simple(title + " című keresésedhez új ingatlanok jelentek meg a lakáspiac.com-on. Nézd meg, hogy melyik tetszik neked!",
                    linked + " című keresésedhez új ingatlanok jelentek meg a lakáspiac.com-on. Nézd meg, hogy melyik tetszik neked!");
            case "discovery_available" when context.OwnKind == "property":
                return Simple(title + " című hirdetésedhez új ingatlan-keresők jelentek meg a lakáspiac.com-on. Nézd meg, kik keresnek olyan ingatlant, mint a tied, és vedd fel velük a kapcsolatot!",
                    linked + " című hirdetésedhez új ingatlan-keresők jelentek meg a lakáspiac.com-on. Nézd meg, kik keresnek olyan ingatlant, mint a tied, és vedd fel velük a kapcsolatot!");
            case "photo_expired" when context.OwnKind == "property":
                return Simple(title + " című hirdetésed képei lejártak, és 14 napon belül törlésre kerülnek. Ha el akarod kerülni a végleges törlést, újítsd meg a képeidet!",
                    linked + " című hirdetésed képei lejártak, és 14 napon belül törlésre kerülnek. Ha el akarod kerülni a végleges törlést, újítsd meg a képeidet!", "Képek megújítása");
            case "credit_added" when context.CreditedAmount is > 0:
            {
                var sentence = context.PurchasedCredits == true ? "Megvásárolt kreditjeidet jóváírtuk."
                    : context.CreditedAmount.Value.ToString(CultureInfo.InvariantCulture) + " kreditet jóváírtunk a fiókodban.";
                return Simple(sentence, WebUtility.HtmlEncode(sentence));
            }
            case "like_refund" when context.CreditedAmount is > 0:
            {
                var sentence = "Egy kapcsolatfelvételi kérelmed nem ért célt, mert a másik fél inaktívvá vált, ezért "
                    + context.CreditedAmount.Value.ToString(CultureInfo.InvariantCulture) + " kreditet visszatérítettünk.";
                return Simple(sentence, WebUtility.HtmlEncode(sentence));
            }
            case "feedback_received" when context.OwnKind == "property":
                return Simple("Egy ingatlan-kereső visszajelzést adott " + title + " című ingatlanodra.",
                    "Egy ingatlan-kereső visszajelzést adott " + linked + " című ingatlanodra.");
            case "feedback_completed" when context.OwnKind == "property" && context.RequestedFeedback is > 0
                && context.ReceivedFeedback is { } completed && completed >= context.RequestedFeedback.Value:
                return Simple(title + " című ingatlanodra beérkezett az összes, általad igényelt visszajelzés, így a visszajelzés-csomagod lezárult.",
                    linked + " című ingatlanodra beérkezett az összes, általad igényelt visszajelzés, így a visszajelzés-csomagod lezárult.");
            case "feedback_expired" when context.OwnKind == "property" && context.FeedbackExpiresAt is not null:
                return Simple(title + " című ingatlanod kapcsán igényelt visszajelzés-csomagod lezárult.",
                    linked + " című ingatlanod kapcsán igényelt visszajelzés-csomagod lezárult.", "Eredmények megtekintése");
            case "feedback_refund" when context.OwnKind == "property" && context.FeedbackExpiresAt is { } expiry
                && context.RequestedFeedback is > 0 && context.ReceivedFeedback is >= 0
                && context.ReceivedFeedback.Value < context.RequestedFeedback.Value && context.CreditedAmount is > 0:
            {
                var date = EmailDate(expiry);
                var sentence = title + " című ingatlanod kapcsán igényelt visszajelzés-csomagra a lejáratig (" + date
                    + ") nem érkezett be az igényelt visszajelzés-szám, ezért a hiányzó visszajelzések után kreditet írtunk jóvá.";
                var htmlSentence = linked + " című ingatlanod kapcsán igényelt visszajelzés-csomagra a lejáratig (" + WebUtility.HtmlEncode(date)
                    + ") nem érkezett be az igényelt visszajelzés-szám, ezért a hiányzó visszajelzések után kreditet írtunk jóvá.";
                var requested = context.RequestedFeedback.Value.ToString(CultureInfo.InvariantCulture);
                var received = context.ReceivedFeedback.Value.ToString(CultureInfo.InvariantCulture);
                var credited = context.CreditedAmount.Value.ToString(CultureInfo.InvariantCulture);
                return (sentence + "\n\nIgényelt visszajelzések: " + requested + "\nBeérkezett visszajelzések: " + received
                    + "\nJóváírt kreditek: " + credited + "\n\nMegtekintés: " + link,
                    "<p>" + htmlSentence + "</p><p>Igényelt visszajelzések: <strong>" + requested + "</strong><br>Beérkezett visszajelzések: <strong>" + received
                    + "</strong><br>Jóváírt kreditek: <strong>" + credited + "</strong></p><p>" + EmailButton(link, "Megtekintés", true) + "</p>");
            }
            default: return null;
        }
    }
    private static string ListingUrl(EmailSettings settings, string kind, string key, string fallback) => PublicListings.ValidKey(kind, key)
        ? settings.PublicOrigin.TrimEnd('/') + PublicSeo.Path(kind, key) : fallback;
    private static string EmailFooter(EmailSettings settings, IReadOnlyList<(string? ProfileTitle, string Url)> unsubscribes) =>
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"border-top:1px solid #e1e6e1;margin-top:28px;\"><tr><td align=\"center\" style=\"padding-top:20px;\">"
        + "<a href=\"" + WebUtility.HtmlEncode(settings.PublicOrigin + "#landing") + "\" style=\"display:inline-block;color:#26352e;font-family:Arial,Helvetica,sans-serif;font-size:24px;font-weight:800;line-height:1.2;text-decoration:none;\">lakáspiac<span style=\"color:#df7855;\">.com</span></a>"
        + "<p style=\"margin:8px 0;color:#657269;font-size:13px;\">Ahol a jó üzlet rád talál.</p>"
        + string.Concat(unsubscribes.Select(item => "<p style=\"margin:14px 0 0;font-size:12px;\"><a href=\"" + WebUtility.HtmlEncode(item.Url)
            + "\" style=\"color:#737d75;font-size:12px;text-decoration:underline;\">leiratkozás" + (item.ProfileTitle is null ? "" : " (" + WebUtility.HtmlEncode(item.ProfileTitle) + ")") + "</a></p>"))
        + "</td></tr></table>";
    private static string EmailTimestamp(DateTime value) => TimeZoneInfo.ConvertTimeFromUtc(
        DateTime.SpecifyKind(NotificationVisits.Normalize(value), DateTimeKind.Utc), TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest"))
        .ToString("yyyy. MM. dd. HH:mm", CultureInfo.InvariantCulture);
    private static string EmailDate(DateTime value) => TimeZoneInfo.ConvertTimeFromUtc(
        DateTime.SpecifyKind(NotificationVisits.Normalize(value), DateTimeKind.Utc), TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest"))
        .ToString("yyyy. MM. dd.", CultureInfo.InvariantCulture);
    private static string EmailButton(string href, string label, bool orange) => "<a href=\"" + WebUtility.HtmlEncode(href)
        + "\" style=\"display:inline-block;margin:4px 6px 4px 0;padding:12px 18px;border-radius:6px;border:1px solid "
        + (orange ? "#df743f;background:#df743f;color:#ffffff;" : "#d4d7d2;background:#f2f3f0;color:#2c3f33;")
        + "font-family:Arial,sans-serif;font-weight:bold;text-decoration:none;\">" + WebUtility.HtmlEncode(label) + "</a>";
    private static string EmailViewButton(string href) => "<a href=\"" + WebUtility.HtmlEncode(href)
        + "\" style=\"display:inline-block;padding:7px 11px;border:1px solid #91b8cb;border-radius:20px;background:#eef6fa;color:#27617c;"
        + "font-family:Arial,sans-serif;font-size:13px;font-weight:600;white-space:nowrap;text-decoration:none;\">Megtekintem</a>";
}
public sealed class EmailDeliveryWorker(EmailDeliveryService delivery, EmailSettings settings) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!settings.Ready) return;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        try { while (await timer.WaitForNextTickAsync(stoppingToken)) await delivery.RunAsync(stoppingToken); }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }
}
