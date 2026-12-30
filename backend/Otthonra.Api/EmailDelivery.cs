using System.Data;
using System.Net;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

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
            var query = db.Set<EmailOutboxItem>().AsNoTracking().Where(row => row.AvailableAt <= now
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
            await db.Set<EmailOutboxItem>().Where(row => row.UserId == userId && row.Category == category && row.Status == "queued" && row.AvailableAt < earliest)
                .ExecuteUpdateAsync(setters => setters.SetProperty(row => row.AvailableAt, earliest!.Value), ct);
            await tx.CommitAsync(ct); return [];
        }
        var account = category is "verify" or "reset";
        var pending = account
            ? db.Set<EmailOutboxItem>().FromSqlInterpolated($"SELECT * FROM `EmailOutbox` WHERE `UserId` = {userId} AND `Category` = {category} AND `AvailableAt` <= {now} AND (`Status` = 'queued' OR (`Status` = 'leased' AND `LeaseUntil` <= {now})) ORDER BY `CreatedAt` DESC,`Id` DESC LIMIT 50 FOR UPDATE")
            : db.Set<EmailOutboxItem>().FromSqlInterpolated($"SELECT * FROM `EmailOutbox` WHERE `UserId` = {userId} AND `Category` = {category} AND `AvailableAt` <= {now} AND (`Status` = 'queued' OR (`Status` = 'leased' AND `LeaseUntil` <= {now})) ORDER BY `AvailableAt`,`Id` LIMIT 50 FOR UPDATE");
        var rows = await pending.ToArrayAsync(ct);
        // Only the newest account challenge can remain valid. Deliver it now,
        // suppressing a bounded stale backlog in the same attempt, not next hour.
        if (!account && category is not "message" and not "discovery") rows = rows.Take(1).ToArray();
        if (rows.Length == 0) { await tx.CommitAsync(ct); return []; }
        var lease = Guid.NewGuid(); state.LeaseId = lease; state.LeaseUntil = now.AddMinutes(2);
        foreach (var row in rows) { row.Status = "leased"; row.LeaseId = lease; row.LeaseUntil = state.LeaseUntil; row.Attempts++; }
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct); return rows;
    }
    private async Task<int> DeliverAsync(AppDb db, EmailOutboxItem[] batch, CancellationToken ct)
    {
        var first = batch[0]; var now = clock.GetUtcNow().UtcDateTime;
        try
        {
            var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(row => row.Id == first.UserId, ct);
            var valid = new List<EmailOutboxItem>();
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
                    if (user.EmailVerifiedAt is null || !EmailPreferences.For(user).Allows(row.Category)) { Suppress(row); continue; }
                    var notification = await db.UserNotifications.AsNoTracking().SingleOrDefaultAsync(item => item.Id == row.NotificationId && item.UserId == user.Id, ct);
                    if (notification is null || notification.ReadAt is not null) { Suppress(row); continue; }
                    if (row.Category == "message" && !await db.Messages.AsNoTracking().AnyAsync(message => message.MatchId == notification.MatchId && message.SenderId != user.Id && message.ReadAt == null, ct))
                    { Suppress(row); continue; }
                }
                valid.Add(row);
            }
            string? acknowledgement = null;
            if (valid.Count > 0)
            {
                var outgoing = Compose(user!, valid, settings, secrets, now);
                using var deliveryTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct); deliveryTimeout.CancelAfter(TimeSpan.FromSeconds(8));
                acknowledgement = await transport.SendAsync(outgoing, deliveryTimeout.Token);
                foreach (var row in valid) { row.Status = "sent"; row.SentAt = now; row.ProviderMessageId = acknowledgement; if (!settings.Capture) row.ProtectedToken = null; row.LastErrorCode = null; }
            }
            await CompleteAsync(db, batch, acknowledgement is not null, now, ct); return acknowledgement is null ? 0 : 1;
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
            await CompleteAsync(db, batch, false, now, ct); return 0;
        }
    }
    private static void Suppress(EmailOutboxItem row) { row.Status = "suppressed"; row.ProtectedToken = null; row.LastErrorCode = null; }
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
    public static OutgoingEmail Compose(User user, IReadOnlyList<EmailOutboxItem> rows, EmailSettings settings, EmailSecrets secrets, DateTime now)
    {
        var first = rows[0]; var account = first.Category is "verify" or "reset";
        var code = first.Category == "verify" ? secrets.Unprotect(first.ProtectedToken!, "account-token") : null;
        var link = account ? settings.PublicOrigin + "#reset-password?token=" + Uri.EscapeDataString(secrets.Unprotect(first.ProtectedToken!, "account-token"))
            : settings.PublicOrigin + "#notifications?notification=" + first.NotificationId;
        var text = first.Category switch {
            "verify" => "Az e-mail-címed megerősítéséhez írd be ezt a kódot a lakáspiac.com-on. A kód 15 percig érvényes.",
            "reset" => "Az alábbi hivatkozással új jelszót állíthatsz be. A hivatkozás 30 percig használható. Ha nem te kérted, hagyd figyelmen kívül ezt az üzenetet.",
            "contact" => "Új kapcsolatfelvételi kérelmed érkezett. A részleteket a fiókodban találod.",
            "match" => "Kölcsönös az érdeklődés! Az elérhetőségeket és a kapcsolatfelvételi lehetőségeket a fiókodban találod.",
            "message" => rows.Count > 1 ? "Új, még olvasatlan üzenetek várnak a fiókodban." : "Új, még olvasatlan üzenet vár a fiókodban.",
            "discovery" => "Új, számodra megfelelő ajánlások várnak a felfedezésben.", _ => "Új rendszerértesítésed érkezett. A részleteket a fiókodban találod."
        };
        var subject = "lakáspiac.com – " + TransactionalEmail.Subject(first.Category);
        var plain = text + "\n\n" + (code ?? link);
        var html = "<!doctype html><html lang=\"hu\"><body><h1>" + WebUtility.HtmlEncode(subject) + "</h1><p>" + WebUtility.HtmlEncode(text)
            + (code is null ? "</p><p><a href=\"" + WebUtility.HtmlEncode(link) + "\">Megnyitás a lakáspiac.com-on</a></p>" : "</p><p style=\"font-family:ui-monospace,monospace;font-size:32px;font-weight:bold;letter-spacing:2px\">" + code + "</p>");
        if (!account)
        {
            var unsubscribe = settings.PublicOrigin + "#email-unsubscribe?token=" + AccountEmail.UnsubscribeToken(user, first.Category, secrets, now);
            plain += "\n\nAz ilyen e-mailekről itt iratkozhatsz le: " + unsubscribe;
            html += "<p><a href=\"" + WebUtility.HtmlEncode(unsubscribe) + "\">Leiratkozás az ilyen e-mailekről</a></p>";
        }
        html += "</body></html>";
        return new(first.Id, first.Recipient, subject, plain, html);
    }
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
