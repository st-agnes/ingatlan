using System.Data;
using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record TestEmailScenariosSettings(bool Enabled, string ServiceAccountEmail, string DeploymentId)
{
    public static TestEmailScenariosSettings From(IConfiguration config, DeploymentSettings deployment, EmailSettings email,
        DatabaseDeploymentSettings? database)
    {
        if (!config.GetValue<bool>("EmailTestScenarios:Enabled")) return new(false, "", database?.DeploymentId ?? "");
        var serviceAccount = config["EmailTestScenarios:ServiceAccountEmail"]?.Trim() ?? "";
        if (!deployment.IsTest || deployment.Name != "test" || !config.GetValue<bool>("Database:SeedTestFixtures")
            || database is not { SeedTestFixtures: true, DeploymentName: "test" }
            || config["K_REVISION"] != database.DeploymentId || RefundSchedulerSettings.From(config) is null
            || !Regex.IsMatch(serviceAccount, @"\A[a-zA-Z0-9][a-zA-Z0-9._-]*@[a-zA-Z0-9.-]+\.iam\.gserviceaccount\.com\z")
            || !email.Ready || !email.Capture && (!email.Test || email.DevRecipient is null || !email.Allows(RecipientEmail)))
            throw new InvalidOperationException("Timed email scenarios require a ready, explicit seeded TEST deployment and its configured Google identity and email destination.");
        return new(true, serviceAccount, database.DeploymentId);
    }
    private const string RecipientEmail = "aktivitas-elado@otthonra.local";
}

public sealed record TestEmailScenarioCounts(int Notifications, int Sent, int Pending, int Suppressed, int Failed);
public sealed record TestEmailScenarioResult(string DeploymentId, DateTime DueAt, string Phase, bool Armed, bool Completed,
    TestEmailScenarioCounts Counts);

/// <summary>One opt-in, deployment-bound fixture run. Real lifecycle producers retain their ordinary rules and clocks.</summary>
public sealed class TestEmailScenarios(IServiceScopeFactory scopes, TestEmailScenariosSettings settings, TimeProvider clock,
    LikeRefundService refunds, DiscoveryAlertService discovery, EmailDeliveryService delivery)
{
    public const string OutboxMarker = "test-email:";
    public const int ExpectedNotifications = 7;
    public static readonly TimeSpan Delay = TimeSpan.FromSeconds(60);
    public static readonly Guid RecipientId = TestDataSeed.StableId("user:activityseller");
    public static readonly Guid CounterpartId = TestDataSeed.StableId("user:activitybuyer");
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static Guid SourceId(string deploymentId, string name) => TestDataSeed.StableId("timed-email:" + deploymentId + ":" + name);
    public static string OutboxPrefix(string deploymentId) => OutboxMarker + SourceId(deploymentId, "run").ToString("N") + ":";
    public static void SetPreferences(User user, bool enabled) =>
        new EmailPreferences(enabled, enabled, enabled, enabled).Apply(user);

    public static Task EnsureSchemaAsync(AppDb db, CancellationToken ct = default) => db.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS `__OtthonraTestEmailScenarios` (
            `DeploymentId` VARCHAR(200) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
            `ArmedAt` DATETIME(6) NOT NULL, `DueAt` DATETIME(6) NOT NULL,
            `PreparedAt` DATETIME(6) NULL, `CompletedAt` DATETIME(6) NULL,
            `NotificationIdsJson` LONGTEXT NULL
        ) ENGINE=InnoDB
        """, ct);

    public async Task<TestEmailScenarioResult> ArmAsync(string deploymentId, CancellationToken ct = default)
    {
        RequireDeployment(deploymentId);
        await using var scope = scopes.CreateAsyncScope(); var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        await using var gate = await AcquireGateAsync(db, ct);
        await ValidateCurrentAsync(db, deploymentId, ct);
        var previous = await ReadReceiptAsync(db, deploymentId, ct);
        if (previous is not null) return await ResultAsync(db, previous, previous.CompletedAt is null ? "armed" : "completed", ct);
        var now = NotificationVisits.Normalize(clock.GetUtcNow().UtcDateTime); var due = now + Delay;
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var users = await ActivityNotifications.LockUsersAsync(db, [RecipientId, CounterpartId], ct);
        var owner = users.SingleOrDefault(user => user.Id == RecipientId && user.Email == "aktivitas-elado@otthonra.local");
        var counterpart = users.SingleOrDefault(user => user.Id == CounterpartId && user.Email == "aktivitas-kereso@otthonra.local");
        if (owner is null || counterpart is null || owner.EmailVerifiedAt is null || counterpart.EmailVerifiedAt is null)
            throw new ApiException(409, "Az időzített e-mail-próba tesztfiókjai nem érhetők el.");
        db.SuppressEmailCapture = true;
        SetPreferences(owner, true);
        await CreateSourcesAsync(db, owner, counterpart, deploymentId, now, due, ct);
        await db.SaveChangesAsync(ct);
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO `__OtthonraTestEmailScenarios` (`DeploymentId`,`ArmedAt`,`DueAt`) VALUES ({deploymentId},{now},{due})", ct);
        await tx.CommitAsync(ct);
        return new(deploymentId, due, "armed", true, false, new(0, 0, 0, 0, 0));
    }

    public async Task<TestEmailScenarioResult> ProcessAsync(string deploymentId, CancellationToken ct = default)
    {
        RequireDeployment(deploymentId);
        await using var scope = scopes.CreateAsyncScope(); var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        await using var gate = await AcquireGateAsync(db, ct);
        await ValidateCurrentAsync(db, deploymentId, ct);
        var receipt = await ReadReceiptAsync(db, deploymentId, ct) ?? throw new ApiException(409, "Az e-mail-próbát előbb el kell indítani.");
        if (receipt.CompletedAt is not null) return await ResultAsync(db, receipt, "completed", ct);
        var now = NotificationVisits.Normalize(clock.GetUtcNow().UtcDateTime);
        if (now < receipt.DueAt) return await ResultAsync(db, receipt, "waiting", ct);
        if (receipt.PreparedAt is null)
        {
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
            _ = await ActivityNotifications.LockUsersAsync(db, [RecipientId, CounterpartId], ct);
            var propertyId = SourceId(deploymentId, "foreign-property"); var searchId = SourceId(deploymentId, "discovery-search");
            var property = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={propertyId} FOR UPDATE").ToListAsync(ct)).SingleOrDefault();
            var search = (await db.SearchRequests.FromSqlInterpolated($"SELECT * FROM `SearchRequests` WHERE `Id`={searchId} FOR UPDATE").ToListAsync(ct)).SingleOrDefault();
            if (property?.OwnerId != CounterpartId || search?.OwnerId != CounterpartId || property.Archived || search.Archived
                || property.CreationRequestId != SourceId(deploymentId, "create:foreign-property") || search.CreationRequestId != SourceId(deploymentId, "create:discovery-search"))
                throw new ApiException(409, "Az e-mail-próba forráshirdetései közben megváltoztak.");
            property.Paused = false; search.Paused = false;
            var subscriptionIds = new[] { SourceId(deploymentId, "property-subscription"), SourceId(deploymentId, "search-subscription") };
            var subscriptions = await db.Set<DiscoveryAlertSubscription>().Where(row => subscriptionIds.Contains(row.Id) && row.UserId == RecipientId).ToArrayAsync(ct);
            if (subscriptions.Length != 2) throw new ApiException(409, "Az e-mail-próba értesítési forrása már nem érhető el.");
            foreach (var subscription in subscriptions) { subscription.NeedsRescan = true; subscription.NextCheckAt = receipt.DueAt; }
            await db.SaveChangesAsync(ct);
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE `__OtthonraTestEmailScenarios` SET `PreparedAt`={now} WHERE `DeploymentId`={deploymentId} AND `PreparedAt` IS NULL", ct);
            await tx.CommitAsync(ct); receipt.PreparedAt = now;
        }
        // These services use their real injected clock, eligibility checks, ledger
        // uniqueness and normal source transactions. No application-wide time shift.
        await refunds.RunAsync(RecipientId, ct);
        await PropertyPhotoTerms.ProcessDueAsync(db, clock.GetUtcNow().UtcDateTime, RecipientId, ct);
        await discovery.PublishAsync(ct);
        await discovery.ProcessAsync(SourceId(deploymentId, "property-subscription"), ct);
        await discovery.ProcessAsync(SourceId(deploymentId, "search-subscription"), ct);
        db.ChangeTracker.Clear();
        await using (var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
        {
            var owner = (await ActivityNotifications.LockUsersAsync(db, [RecipientId], ct)).Single();
            var notes = NotificationQuery(db, deploymentId).Where(row => row.CreatedAt >= receipt.DueAt);
            if (receipt.NotificationIdsJson is { } frozen)
            {
                var ids = JsonSerializer.Deserialize<Guid[]>(frozen)!;
                notes = notes.Where(row => ids.Contains(row.Id));
            }
            var candidates = await notes.OrderBy(row => row.Id).Take(ExpectedNotifications + 1).ToArrayAsync(ct);
            if (candidates.Length != ExpectedNotifications || !await HasIntendedDiscoveryAsync(db, deploymentId, ct))
                return await ResultAsync(db, receipt, "source-unavailable", ct);
            await ReconcileMailIntentsAsync(db, owner, deploymentId, candidates, clock.GetUtcNow().UtcDateTime, ct);
            await db.SaveChangesAsync(ct);
            if (receipt.NotificationIdsJson is null)
            {
                receipt.NotificationIdsJson = JsonSerializer.Serialize(candidates.Select(row => row.Id).ToArray());
                await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE `__OtthonraTestEmailScenarios` SET `NotificationIdsJson`={receipt.NotificationIdsJson} WHERE `DeploymentId`={deploymentId} AND `NotificationIdsJson` IS NULL", ct);
            }
            await tx.CommitAsync(ct);
        }
        var notificationIds = JsonSerializer.Deserialize<Guid[]>(receipt.NotificationIdsJson)!;
        await delivery.RunTestScenarioAsync(deploymentId, notificationIds, ct);
        var result = await ResultAsync(db, receipt, "delivery-pending", ct);
        if (result.Counts.Pending != 0 || result.Counts.Failed != 0) return result;
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE `__OtthonraTestEmailScenarios` SET `CompletedAt`={NotificationVisits.Normalize(clock.GetUtcNow().UtcDateTime)} WHERE `DeploymentId`={deploymentId} AND `CompletedAt` IS NULL", ct);
        return result with { Phase = "completed", Completed = true };
    }

    private void RequireDeployment(string deploymentId)
    {
        if (!settings.Enabled) throw new ApiException(404, "A próba nem érhető el.");
        if (!string.Equals(deploymentId, settings.DeploymentId, StringComparison.Ordinal))
            throw new ApiException(409, "A próba telepítési azonosítója nem aktuális.");
    }

    public static bool SuppressMissingIntent(User user, UserNotification note, EmailSettings? email)
    {
        var category = TransactionalEmail.Category(note.Kind);
        return user.Id != RecipientId || note.UserId != user.Id || user.Email != "aktivitas-elado@otthonra.local"
            || user.EmailVerifiedAt is null || note.ReadAt is not null || category is null
            || email is null || !email.Allows(user.Email) || category != "discovery" && !EmailPreferences.For(user).Allows(category);
    }
    private static async Task ReconcileMailIntentsAsync(AppDb db, User owner, string deploymentId, UserNotification[] notes, DateTime now, CancellationToken ct)
    {
        var ids = notes.Select(row => row.Id).ToArray(); var prefix = OutboxPrefix(deploymentId); now = NotificationVisits.Normalize(now);
        var existing = await db.Set<EmailOutboxItem>().Where(row => row.UserId == RecipientId && row.NotificationId != null && ids.Contains(row.NotificationId.Value)).ToArrayAsync(ct);
        foreach (var note in notes)
        {
            var row = existing.SingleOrDefault(item => item.NotificationId == note.Id);
            var key = prefix + note.Id.ToString("N");
            if (row is not null)
            {
                // A still-running older instance may have captured the genuine
                // event with its normal key. Preserve terminal/provider receipts;
                // never steal its live lease or send an acknowledged event again.
                if (row.EventKey != key && !(row.Status == "leased" && row.LeaseUntil > now))
                {
                    row.EventKey = key;
                    if (row.Status == "queued" && row.Attempts == 0) row.AvailableAt = now.AddDays(1);
                }
            }
            else if (SuppressMissingIntent(owner, note, db.EmailSettings)
                || note.Kind == "discovery_available" && !await TransactionalEmail.DiscoveryEnabledAsync(db, note, ct))
                db.Set<EmailOutboxItem>().Add(new() { UserId = owner.Id, NotificationId = note.Id, Recipient = "aktivitas-elado@otthonra.local",
                    EventKey = key, Category = TransactionalEmail.Category(note.Kind)!, Status = "suppressed", CreatedAt = now, AvailableAt = now });
        }
    }
    private static async Task<bool> HasIntendedDiscoveryAsync(AppDb db, string deploymentId, CancellationToken ct)
    {
        var propertySubscription = SourceId(deploymentId, "property-subscription"); var propertyEpoch = SourceId(deploymentId, "property-epoch");
        var searchSubscription = SourceId(deploymentId, "search-subscription"); var searchEpoch = SourceId(deploymentId, "search-epoch");
        var targetSearch = SourceId(deploymentId, "discovery-search"); var targetProperty = SourceId(deploymentId, "foreign-property");
        return await db.Set<DiscoveryAlertObservation>().CountAsync(row =>
            row.SubscriptionId == propertySubscription && row.Epoch == propertyEpoch && row.CounterpartId == targetSearch
            || row.SubscriptionId == searchSubscription && row.Epoch == searchEpoch && row.CounterpartId == targetProperty, ct) == 2;
    }

    private static async Task CreateSourcesAsync(AppDb db, User owner, User counterpart, string deploymentId, DateTime now, DateTime due, CancellationToken ct)
    {
        var catalog = TestDataSeed.LoadCatalog();
        var propertyInput = catalog.Fixtures.Single(row => row.Key == "activityseller-property-1").Input.Deserialize<PropertyInput>(Json)!;
        var searchInput = catalog.Fixtures.Single(row => row.Key == "activityseller-search-1").Input.Deserialize<SearchInput>(Json)!;
        Property Property(string name, Guid uid, string title, bool paused = false)
        {
            var value = new Property { Id = SourceId(deploymentId, name), OwnerId = uid, CreatedAt = now, CreationRequestId = SourceId(deploymentId, "create:" + name) };
            Rules.Apply(value, propertyInput); TestDataSeed.AssignSyntheticCoordinates(value, name, propertyInput.Neighborhood);
            value.Title = title; value.Paused = paused; return value;
        }
        SearchRequest Search(string name, string title, Guid uid, bool paused = false)
        {
            var value = new SearchRequest { Id = SourceId(deploymentId, name), OwnerId = uid, CreatedAt = now, CreationRequestId = SourceId(deploymentId, "create:" + name) };
            Rules.Apply(value, searchInput); value.Title = title; value.Paused = paused; return value;
        }
        var ownProperty = Property("own-property", owner.Id, "Időzített e-mail-próba: napfényes lakás");
        var ownSearch = Search("own-search", "Időzített e-mail-próba: otthont keresek", owner.Id);
        var foreignProperty = Property("foreign-property", counterpart.Id, "Időzített e-mail-próba: új találat", true);
        var refundSearch = Search("refund-search", "Időzített e-mail-próba: meg nem nézett ajánlás", counterpart.Id);
        var warningSearch = Search("warning-search", "Időzített e-mail-próba: lejáró kapcsolatfelvétel", counterpart.Id);
        var discoverySearch = Search("discovery-search", "Időzített e-mail-próba: új érdeklődő", counterpart.Id, true);
        var outgoingCharge = AccountTypes.DecisionCost(owner.AccountType, "property", true);
        const int packageSize = 10, photoCharge = 1;
        var total = checked(outgoingCharge + packageSize + photoCharge);
        if (owner.Credits < total) throw new ApiException(409, "Nincs elegendő tesztkredit az e-mail-próba valós forrásaihoz.");
        owner.Credits -= total;
        var outgoing = new Decision { Id = SourceId(deploymentId, "outgoing"), PropertyId = ownProperty.Id, SearchRequestId = refundSearch.Id,
            ActorKind = "property", ActorUserId = owner.Id, Liked = true, Charged = outgoingCharge, CreatedAt = due.AddDays(-LikeRefundPolicy.ResponseDays) };
        var incoming = new Decision { Id = SourceId(deploymentId, "incoming"), PropertyId = ownProperty.Id, SearchRequestId = warningSearch.Id,
            ActorKind = "search", ActorUserId = counterpart.Id, Liked = true, Charged = AccountTypes.DecisionCost(counterpart.AccountType, "search", true),
            CreatedAt = due.AddHours(LikeRefundPolicy.WarningHours).AddDays(-LikeRefundPolicy.ResponseDays) };
        if (incoming.Charged != 0) throw new InvalidOperationException("The canonical private scenario counterpart must use its ordinary free search decision.");
        var package = new FeedbackPackage { Id = SourceId(deploymentId, "feedback-package"), RequestId = SourceId(deploymentId, "feedback-request"),
            PropertyId = ownProperty.Id, OwnerId = owner.Id, Size = packageSize, Enabled = true,
            CreatedAt = due.AddDays(-SellerFeedbackPolicy.DurationDays), ExpiresAt = due };
        var paidUrl = Dto.Strings(ownProperty.ImagesJson).Last();
        PropertyPhotoTerms.Write(ownProperty, [new PaidPhotoSlot(SourceId(deploymentId, "photo-slot"), paidUrl, due)]);
        db.AddRange(ownProperty, ownSearch, foreignProperty, refundSearch, warningSearch, discoverySearch, outgoing, incoming, package);
        db.CreditEntries.AddRange(
            new CreditEntry { Id = SourceId(deploymentId, "outgoing-charge"), UserId = owner.Id, Amount = -outgoingCharge, DecisionId = outgoing.Id, CreatedAt = outgoing.CreatedAt, Description = "Időzített e-mail-próba: kapcsolatfelvételi kérelem" },
            new CreditEntry { Id = SourceId(deploymentId, "feedback-charge"), UserId = owner.Id, Amount = -packageSize, FeedbackPackageId = package.Id, CreatedAt = package.CreatedAt, Description = "Időzített e-mail-próba: visszajelzés-csomag" },
            new CreditEntry { Id = SourceId(deploymentId, "photo-charge"), UserId = owner.Id, Amount = -photoCharge, CreatedAt = due.AddMonths(-6), Description = "Időzített e-mail-próba: fizetett képhely" });
        await TestDataSeed.AssignSyntheticMembershipAsync(db, [ownProperty, foreignProperty], ct);
        await db.SaveChangesAsync(ct);
        var publication = (await db.Set<DiscoveryAlertClock>().FromSqlRaw("SELECT * FROM DiscoveryAlertClocks WHERE Id=1 FOR UPDATE").ToListAsync(ct)).Single();
        var propertySubscription = new DiscoveryAlertSubscription { Id = SourceId(deploymentId, "property-subscription"), UserId = owner.Id, PropertyId = ownProperty.Id,
            Epoch = SourceId(deploymentId, "property-epoch"), Enabled = true, LastSequence = publication.PublishedThrough, NextCheckAt = due };
        var searchSubscription = new DiscoveryAlertSubscription { Id = SourceId(deploymentId, "search-subscription"), UserId = owner.Id, SearchRequestId = ownSearch.Id,
            Epoch = SourceId(deploymentId, "search-epoch"), Enabled = true, LastSequence = publication.PublishedThrough, NextCheckAt = due };
        db.AddRange(propertySubscription, searchSubscription);
        // Only these new test subscriptions receive a baseline. Existing users'
        // subscriptions, observations, clocks and cooldowns are never reset.
        var searchIds = await db.SearchRequests.AsNoTracking().Where(row => row.Id != discoverySearch.Id).Select(row => row.Id).Take(10001).ToArrayAsync(ct);
        var propertyIds = await db.Properties.AsNoTracking().Where(row => row.Id != foreignProperty.Id).Select(row => row.Id).Take(10001).ToArrayAsync(ct);
        if (searchIds.Length > 10000 || propertyIds.Length > 10000) throw new InvalidOperationException("The isolated TEST scenario baseline exceeds its fixture budget.");
        db.Set<DiscoveryAlertObservation>().AddRange(searchIds.Select(id => new DiscoveryAlertObservation { SubscriptionId = propertySubscription.Id, Epoch = propertySubscription.Epoch, CounterpartId = id }));
        db.Set<DiscoveryAlertObservation>().AddRange(propertyIds.Select(id => new DiscoveryAlertObservation { SubscriptionId = searchSubscription.Id, Epoch = searchSubscription.Epoch, CounterpartId = id }));
    }

    public static IQueryable<UserNotification> NotificationQuery(AppDb db, string deploymentId)
    {
        var ownProperty = SourceId(deploymentId, "own-property"); var ownSearch = SourceId(deploymentId, "own-search");
        var outgoing = SourceId(deploymentId, "outgoing"); var incomingKey = "incoming_expiring:" + SourceId(deploymentId, "incoming").ToString("D");
        var package = SourceId(deploymentId, "feedback-package"); var expiredKey = "feedback_expired:" + package.ToString("D");
        var photoPrefix = "photo_expired:" + ownProperty.ToString("D") + ":";
        return db.UserNotifications.Where(row => row.UserId == RecipientId && (
            row.Kind == "photo_expired" && row.PropertyId == ownProperty && row.EntityId == ownProperty && row.EventKey != null && row.EventKey.StartsWith(photoPrefix)
            || row.Kind == "like_refund" && row.DecisionId == outgoing
            || row.Kind == "incoming_expiring" && row.PropertyId == ownProperty && row.EventKey == incomingKey
            || row.Kind == "feedback_expired" && row.PropertyId == ownProperty && row.EventKey == expiredKey
            || row.Kind == "feedback_refund" && row.FeedbackPackageId == package
            || row.Kind == "discovery_available" && (row.EntityKind == "property" && row.EntityId == ownProperty && row.PropertyId == ownProperty
                || row.EntityKind == "search" && row.EntityId == ownSearch && row.SearchRequestId == ownSearch)));
    }
    public static bool MatchesSource(UserNotification row, string deploymentId)
    {
        if (row.UserId != RecipientId) return false;
        var property = SourceId(deploymentId, "own-property"); var search = SourceId(deploymentId, "own-search");
        return row.Kind switch {
            "photo_expired" => row.PropertyId == property && row.EntityId == property && row.EventKey?.StartsWith("photo_expired:" + property.ToString("D") + ":", StringComparison.Ordinal) == true,
            "like_refund" => row.DecisionId == SourceId(deploymentId, "outgoing"),
            "incoming_expiring" => row.PropertyId == property && row.EventKey == "incoming_expiring:" + SourceId(deploymentId, "incoming").ToString("D"),
            "feedback_expired" => row.PropertyId == property && row.EventKey == "feedback_expired:" + SourceId(deploymentId, "feedback-package").ToString("D"),
            "feedback_refund" => row.FeedbackPackageId == SourceId(deploymentId, "feedback-package"),
            "discovery_available" => row.EntityKind == "property" && row.EntityId == property && row.PropertyId == property
                || row.EntityKind == "search" && row.EntityId == search && row.SearchRequestId == search,
            _ => false
        };
    }

    public static async Task<string?> CaptureEventKeyAsync(AppDb db, UserNotification row, CancellationToken ct)
    {
        var setting = db.TestEmailScenarios;
        if (setting?.Enabled != true || !MatchesSource(row, setting.DeploymentId)) return null;
        await ValidateCurrentAsync(db, setting.DeploymentId, ct);
        var receipt = await ReadReceiptAsync(db, setting.DeploymentId, ct);
        if (receipt is null || receipt.CompletedAt is not null || row.CreatedAt < receipt.DueAt
            || receipt.NotificationIdsJson is { } frozen && !JsonSerializer.Deserialize<Guid[]>(frozen)!.Contains(row.Id)) return null;
        return OutboxPrefix(setting.DeploymentId) + row.Id.ToString("N");
    }

    public static async Task ValidateCurrentAsync(AppDb db, string deploymentId, CancellationToken ct)
    {
        var latest = await db.Database.SqlQuery<TestEmailDeploymentRow>($"SELECT `DeploymentId`,`DeploymentName`,`SeedTestFixtures`,`TestDataVersion` FROM `__OtthonraDeploymentInitializations` ORDER BY `RequestedAt` DESC,`DeploymentId` DESC LIMIT 1").SingleOrDefaultAsync(ct);
        var current = await db.Database.SqlQuery<long>($"SELECT COUNT(*) AS `Value` FROM `__OtthonraTestPhotoCleanup` cleanup JOIN `__OtthonraTestSeeds` seed ON seed.`RevisionId`=cleanup.`RevisionId` WHERE cleanup.`Id`=1 AND cleanup.`RevisionId`={deploymentId} AND cleanup.`CompletedAt` IS NOT NULL AND seed.`Version`={TestDataSeed.CatalogVersion}").SingleAsync(ct);
        if (latest is null || latest.DeploymentId != deploymentId || latest.DeploymentName != "test" || !latest.SeedTestFixtures
            || latest.TestDataVersion != TestDataSeed.CatalogVersion || current != 1)
            throw new ApiException(409, "Az e-mail-próba telepítését újabb teszttelepítés váltotta fel.");
    }

    private static async Task<TestEmailScenarioReceipt?> ReadReceiptAsync(AppDb db, string deploymentId, CancellationToken ct) =>
        await db.Database.SqlQuery<TestEmailScenarioReceipt>($"SELECT `DeploymentId`,`ArmedAt`,`DueAt`,`PreparedAt`,`CompletedAt`,`NotificationIdsJson` FROM `__OtthonraTestEmailScenarios` WHERE `DeploymentId`={deploymentId}").SingleOrDefaultAsync(ct);

    private static async Task<TestEmailScenarioResult> ResultAsync(AppDb db, TestEmailScenarioReceipt receipt, string phase, CancellationToken ct)
    {
        var prefix = OutboxPrefix(receipt.DeploymentId);
        var query = NotificationQuery(db, receipt.DeploymentId).Where(row => row.CreatedAt >= receipt.DueAt);
        if (receipt.NotificationIdsJson is { } frozen)
        {
            var approved = JsonSerializer.Deserialize<Guid[]>(frozen)!;
            query = query.Where(row => approved.Contains(row.Id));
        }
        var notificationIds = query.Select(row => row.Id);
        var notifications = await notificationIds.CountAsync(ct);
        var states = await db.Set<EmailOutboxItem>().AsNoTracking().Where(row => row.UserId == RecipientId && row.EventKey.StartsWith(prefix)
            && row.NotificationId != null && notificationIds.Contains(row.NotificationId.Value)).Select(row => row.Status).Take(ExpectedNotifications + 1).ToArrayAsync(ct);
        var counts = new TestEmailScenarioCounts(notifications, states.Count(value => value == "sent"),
            states.Count(value => value is "queued" or "leased") + Math.Max(0, notifications - states.Length),
            states.Count(value => value == "suppressed"), states.Count(value => value == "failed"));
        return new(receipt.DeploymentId, DateTime.SpecifyKind(receipt.DueAt, DateTimeKind.Utc), phase, true, phase == "completed", counts);
    }

    private static async Task<SeedGate> AcquireGateAsync(AppDb db, CancellationToken ct)
    {
        await db.Database.OpenConnectionAsync(ct);
        var connection = db.Database.GetDbConnection(); var name = TestDataSeed.LockName(connection.Database);
        await using var command = connection.CreateCommand(); command.CommandText = "SELECT GET_LOCK(@name,30)"; command.CommandTimeout = 35;
        var parameter = command.CreateParameter(); parameter.ParameterName = "@name"; parameter.Value = name; command.Parameters.Add(parameter);
        if (Convert.ToInt32(await command.ExecuteScalarAsync(ct), CultureInfo.InvariantCulture) != 1)
        { await db.Database.CloseConnectionAsync(); throw new ApiException(409, "Az e-mail-próba másik művelete még folyamatban van."); }
        return new(db, name);
    }
    private sealed class SeedGate(AppDb db, string name) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync()
        {
            try
            {
                await using var command = db.Database.GetDbConnection().CreateCommand(); command.CommandText = "SELECT RELEASE_LOCK(@name)";
                var parameter = command.CreateParameter(); parameter.ParameterName = "@name"; parameter.Value = name; command.Parameters.Add(parameter);
                await command.ExecuteScalarAsync(CancellationToken.None);
            }
            finally { await db.Database.CloseConnectionAsync(); }
        }
    }
}

public sealed class TestEmailScenarioReceipt
{
    public string DeploymentId { get; set; } = "";
    public DateTime ArmedAt { get; set; }
    public DateTime DueAt { get; set; }
    public DateTime? PreparedAt { get; set; }
    public DateTime? CompletedAt { get; set; }
    public string? NotificationIdsJson { get; set; }
}
public sealed class TestEmailDeploymentRow
{
    public string DeploymentId { get; set; } = "";
    public string DeploymentName { get; set; } = "";
    public bool SeedTestFixtures { get; set; }
    public string? TestDataVersion { get; set; }
}
