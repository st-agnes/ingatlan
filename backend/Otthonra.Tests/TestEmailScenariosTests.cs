using System.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using MySqlConnector;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

[Collection(HostedFixturePlanCollection.Name)]
public sealed class TestEmailScenariosTests
{
    private static AppDb ModelOnly(TestEmailScenariosSettings? settings = null) => new(
        new DbContextOptionsBuilder<AppDb>().UseMySql("Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options,
        testEmailScenarios: settings);
    private static UserNotification[] Sources(string deploymentId)
    {
        var property = TestEmailScenarios.SourceId(deploymentId, "own-property"); var search = TestEmailScenarios.SourceId(deploymentId, "own-search");
        var package = TestEmailScenarios.SourceId(deploymentId, "feedback-package");
        return [
            new() { UserId = TestEmailScenarios.RecipientId, Kind = "photo_expired", PropertyId = property, EntityId = property, EntityKind = "property", EventKey = "photo_expired:" + property + ":123" },
            new() { UserId = TestEmailScenarios.RecipientId, Kind = "like_refund", DecisionId = TestEmailScenarios.SourceId(deploymentId, "outgoing") },
            new() { UserId = TestEmailScenarios.RecipientId, Kind = "incoming_expiring", PropertyId = property, EventKey = "incoming_expiring:" + TestEmailScenarios.SourceId(deploymentId, "incoming") },
            new() { UserId = TestEmailScenarios.RecipientId, Kind = "feedback_expired", PropertyId = property, EventKey = "feedback_expired:" + package },
            new() { UserId = TestEmailScenarios.RecipientId, Kind = "feedback_refund", FeedbackPackageId = package },
            new() { UserId = TestEmailScenarios.RecipientId, Kind = "discovery_available", EntityKind = "property", EntityId = property, PropertyId = property },
            new() { UserId = TestEmailScenarios.RecipientId, Kind = "discovery_available", EntityKind = "search", EntityId = search, SearchRequestId = search }
        ];
    }
    [Fact]
    public void ScenarioSourceAndOutboxIdentitiesAreBoundToOneDeploymentAndOneRecipient()
    {
        Assert.NotEqual(TestEmailScenarios.SourceId("deployment-a", "own-property"), TestEmailScenarios.SourceId("deployment-b", "own-property"));
        Assert.Equal(TestEmailScenarios.SourceId("deployment-a", "own-property"), TestEmailScenarios.SourceId("deployment-a", "own-property"));
        Assert.Matches("^test-email:[a-f0-9]{32}:$", TestEmailScenarios.OutboxPrefix("deployment-a"));
        Assert.NotEqual(TestEmailScenarios.OutboxPrefix("deployment-a"), TestEmailScenarios.OutboxPrefix("deployment-b"));
        var sources = Sources("deployment-a"); Assert.Equal(TestEmailScenarios.ExpectedNotifications, sources.Length);
        foreach (var source in sources)
        {
            Assert.True(TestEmailScenarios.MatchesSource(source, "deployment-a"));
            Assert.False(TestEmailScenarios.MatchesSource(source, "deployment-b"));
            source.UserId = Guid.NewGuid(); Assert.False(TestEmailScenarios.MatchesSource(source, "deployment-a"));
        }
        Assert.False(TestEmailScenarios.MatchesSource(new UserNotification { UserId = TestEmailScenarios.RecipientId, Kind = "message_received" }, "deployment-a"));
    }
    [Fact]
    public async Task DisabledOrUnrelatedScenarioCaptureNeverOpensTheDatabaseOrChangesOrdinaryTiming()
    {
        foreach (var setting in new TestEmailScenariosSettings?[] { null, new(false, "", "deployment-a") })
        {
            using var db = ModelOnly(setting);
            Assert.Null(await TestEmailScenarios.CaptureEventKeyAsync(db, Sources("deployment-a")[0], default));
            Assert.Equal(ConnectionState.Closed, db.Database.GetDbConnection().State);
        }
        using var enabled = ModelOnly(new(true, "deploy@test.iam.gserviceaccount.com", "deployment-a"));
        Assert.Null(await TestEmailScenarios.CaptureEventKeyAsync(enabled, new UserNotification { UserId = Guid.NewGuid(), Kind = "photo_expired" }, default));
        Assert.Equal(ConnectionState.Closed, enabled.Database.GetDbConnection().State);
    }
    [Fact]
    public async Task DisabledAndWrongDeploymentCallsFailBeforeOpeningAnyScope()
    {
        var scopes = new RejectScopes();
        var disabled = new TestEmailScenarios(scopes, new(false, "", "deployment-a"), TimeProvider.System, null!, null!, null!);
        Assert.Equal(404, (await Assert.ThrowsAsync<ApiException>(() => disabled.ArmAsync("deployment-a"))).Status);
        Assert.Equal(404, (await Assert.ThrowsAsync<ApiException>(() => disabled.ProcessAsync("deployment-a"))).Status);
        var enabled = new TestEmailScenarios(scopes, new(true, "deploy@test.iam.gserviceaccount.com", "deployment-a"), TimeProvider.System, null!, null!, null!);
        Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => enabled.ArmAsync("deployment-b"))).Status);
        Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => enabled.ProcessAsync("deployment-b"))).Status);
        Assert.Equal(0, scopes.Calls);
    }
    private sealed class RejectScopes : IServiceScopeFactory
    {
        public int Calls;
        public IServiceScope CreateScope() { Calls++; throw new InvalidOperationException("No scope should be opened."); }
    }
    [Fact]
    public void MissingMailIntentIsTerminalOnlyWhenAnOrdinaryConsentOrReadGateSuppressesIt()
    {
        var user = new User { Id = TestEmailScenarios.RecipientId, Email = "aktivitas-elado@otthonra.local", EmailVerifiedAt = DateTime.UtcNow };
        var note = Sources("deployment-a")[0];
        var email = new EmailSettings(true, "eu-central-1", "noreply@lakaspiac.com", "lakáspiac.com", "https://lakaspiac.com/", "key", "secret", true, [], Capture: true);
        Assert.False(TestEmailScenarios.SuppressMissingIntent(user, note, email));
        user.EmailAccountActivity = false; Assert.True(TestEmailScenarios.SuppressMissingIntent(user, note, email)); user.EmailAccountActivity = true;
        note.ReadAt = DateTime.UtcNow; Assert.True(TestEmailScenarios.SuppressMissingIntent(user, note, email)); note.ReadAt = null;
        user.EmailVerifiedAt = null; Assert.True(TestEmailScenarios.SuppressMissingIntent(user, note, email));
        user.EmailVerifiedAt = DateTime.UtcNow; user.Email = "other@example.com"; Assert.True(TestEmailScenarios.SuppressMissingIntent(user, note, email));
    }

    [MySqlCachingSha2Fact]
    [Trait("Layer", "Database")]
    public async Task RealMySqlArmsOnceRunsRealLifecycleAndDiscoveryAndFencesANewerReset()
    {
        await CheckDatabaseScenarioAsync(optOut: false);
        await CheckDatabaseScenarioAsync(optOut: true);
    }
    private static async Task CheckDatabaseScenarioAsync(bool optOut)
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__MySql")!;
        Assert.Equal("otthonra_ci", new MySqlConnectionStringBuilder(connection).Database);
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(4)); var ct = deadline.Token;
        var revision = "email-scenario-" + Guid.NewGuid().ToString("N"); var newer = revision + "-new";
        var setting = new TestEmailScenariosSettings(true, "deploy@test.iam.gserviceaccount.com", revision);
        var email = new EmailSettings(true, "eu-central-1", "noreply@lakaspiac.com", "lakáspiac.com", "https://lakaspiac.com/", "key", "secret", true, [], Capture: true);
        var time = new ScenarioClock(DateTimeOffset.UtcNow); var transport = new CaptureTransport();
        var options = new DbContextOptionsBuilder<AppDb>().UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))).Options;
        AppDb Context() => new(options, email, setting);
        await using var setup = Context();
        await setup.Database.EnsureCreatedAsync(ct); await MatchingGeography.EnsureSchemaAsync(setup, ct);
        await NeighborhoodData.InitializeAsync(setup, ct); await MatchingGeography.InitializeAsync(setup, ct);
        await DiscoveryAlerts.EnsureSchemaAsync(setup, ct); await TestEmailScenarios.EnsureSchemaAsync(setup, ct);
        var hadDeployments = await TableExists(setup, "__OtthonraDeploymentInitializations", ct);
        var hadSeeds = await TableExists(setup, "__OtthonraTestSeeds", ct);
        var hadCleanup = await TableExists(setup, "__OtthonraTestPhotoCleanup", ct);
        await PrepareNativeTables(setup, ct);
        var oldCleanup = await setup.Database.SqlQuery<CleanupRow>($"SELECT `Id`,`RevisionId`,`Before`,`CompletedAt` FROM `__OtthonraTestPhotoCleanup` WHERE `Id`=1").SingleOrDefaultAsync(ct);
        var snapshots = await setup.Users.AsNoTracking().Where(user => user.Id == TestEmailScenarios.RecipientId || user.Id == TestEmailScenarios.CounterpartId).ToArrayAsync(ct);
        var created = new List<Guid>();
        var ownPropertyId = TestEmailScenarios.SourceId(revision, "own-property");
        var propertyIds = new[] { ownPropertyId, TestEmailScenarios.SourceId(revision, "foreign-property") };
        var searchIds = new[] { "own-search", "refund-search", "warning-search", "discovery-search" }.Select(name => TestEmailScenarios.SourceId(revision, name)).ToArray();
        var decisionIds = new[] { TestEmailScenarios.SourceId(revision, "outgoing"), TestEmailScenarios.SourceId(revision, "incoming"), TestEmailScenarios.SourceId(revision, "accepted") };
        var matchId = TestEmailScenarios.SourceId(revision, "accepted-match");
        var packageId = TestEmailScenarios.SourceId(revision, "feedback-package");
        var subscriptionIds = new[] { TestEmailScenarios.SourceId(revision, "property-subscription"), TestEmailScenarios.SourceId(revision, "search-subscription") };
        var chargeIds = new[] { "photo-charge", "feedback-charge", "outgoing-charge", "accepted-charge" }.Select(name => TestEmailScenarios.SourceId(revision, name)).ToArray();
        var ordinaryStates = await StateSnapshot(setup, ct);
        try
        {
            foreach (var definition in new[] { (TestEmailScenarios.RecipientId, "aktivitas-elado@otthonra.local"), (TestEmailScenarios.CounterpartId, "aktivitas-kereso@otthonra.local") })
                if (!snapshots.Any(user => user.Id == definition.Item1))
                {
                    setup.Users.Add(new User { Id = definition.Item1, Email = definition.Item2, FirstName = "Teszt", Credits = 100, EmailVerifiedAt = time.GetUtcNow().UtcDateTime });
                    created.Add(definition.Item1);
                }
            await setup.SaveChangesAsync(ct);
            var oldRequested = await setup.Database.SqlQuery<DateTime?>($"SELECT MAX(`RequestedAt`) AS `Value` FROM `__OtthonraDeploymentInitializations`").SingleAsync(ct);
            var requested = time.GetUtcNow().UtcDateTime.AddDays(1);
            if (oldRequested >= requested) requested = oldRequested.Value.AddMinutes(1);
            await AddDeployment(setup, revision, requested, ct);
            await setup.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO `__OtthonraTestSeeds` (`RevisionId`,`Version`,`AppliedAt`) VALUES ({revision},{TestDataSeed.CatalogVersion},{requested})", ct);
            await setup.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO `__OtthonraTestPhotoCleanup` (`Id`,`RevisionId`,`Before`,`CompletedAt`) VALUES (1,{revision},{requested},{requested}) ON DUPLICATE KEY UPDATE `RevisionId`=VALUES(`RevisionId`),`Before`=VALUES(`Before`),`CompletedAt`=VALUES(`CompletedAt`)", ct);
            var services = new ServiceCollection().AddLogging().AddSingleton(setting).AddSingleton(email).AddSingleton<TimeProvider>(time)
                .AddSingleton(new EmailSecrets("private-capture-only-email-scenario-test-key-0123456789"))
                .AddSingleton<ITransactionalEmailTransport>(transport)
                .AddDbContext<AppDb>(builder => builder.UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))))
                .AddSingleton<FeedbackRefundService>().AddSingleton<LikeRefundService>().AddSingleton<DiscoveryAlertService>()
                .AddSingleton<EmailDeliveryService>().AddSingleton<TestEmailScenarios>().BuildServiceProvider();
            await using (services)
            {
                var service = services.GetRequiredService<TestEmailScenarios>();
                var armed = await service.ArmAsync(revision, ct); var balance = 0;
                await using (var verify = Context()) balance = (await verify.Users.AsNoTracking().SingleAsync(user => user.Id == TestEmailScenarios.RecipientId, ct)).Credits;
                var replay = await service.ArmAsync(revision, ct);
                Assert.Equal(armed.DueAt, replay.DueAt); Assert.Equal("armed", replay.Phase);
                Assert.Equal("waiting", (await service.ProcessAsync(revision, ct)).Phase); Assert.Equal(0, transport.Count);
                await using (var verify = Context())
                {
                    Assert.Equal(balance, (await verify.Users.SingleAsync(user => user.Id == TestEmailScenarios.RecipientId, ct)).Credits);
                    Assert.Equal(new EmailPreferences(), EmailPreferences.For(await verify.Users.SingleAsync(user => user.Id == TestEmailScenarios.RecipientId, ct)));
                    Assert.False(await verify.Set<EmailOutboxItem>().AnyAsync(row => row.EventKey.StartsWith(TestEmailScenarios.OutboxPrefix(revision)), ct));
                }
                if (optOut)
                {
                    await using var optedOut = Context();
                    TestEmailScenarios.SetPreferences(await optedOut.Users.SingleAsync(user => user.Id == TestEmailScenarios.RecipientId, ct), false);
                    await optedOut.SaveChangesAsync(ct);
                }
                time.Advance(TimeSpan.FromSeconds(65));
                var processed = await service.ProcessAsync(revision, ct);
                Assert.True(processed.Completed); Assert.Equal("completed", processed.Phase);
                var expectedSent = optOut ? 0 : 7; var expectedSuppressed = optOut ? 7 : 0;
                Assert.Equal(new TestEmailScenarioCounts(7, expectedSent, 0, expectedSuppressed, 0), processed.Counts); Assert.Equal(expectedSent, transport.Count);
                await using (var verify = Context())
                {
                    Assert.Equal(1, await verify.CreditEntries.CountAsync(row => row.RefundedDecisionId == decisionIds[0], ct));
                    Assert.Equal(1, await verify.CreditEntries.CountAsync(row => row.RefundedFeedbackPackageId == packageId, ct));
                    Assert.Equal(2, await TestEmailScenarios.NotificationQuery(verify, revision).CountAsync(row => row.Kind == "discovery_available", ct));
                    Assert.Equal(expectedSent, await verify.Set<EmailOutboxItem>().CountAsync(row => row.EventKey.StartsWith(TestEmailScenarios.OutboxPrefix(revision)) && row.Status == "sent", ct));
                    var recipient = await verify.Users.AsNoTracking().SingleAsync(user => user.Id == TestEmailScenarios.RecipientId, ct);
                    Assert.Equal(optOut ? new EmailPreferences(false, false, false, false, false) : new EmailPreferences(), EmailPreferences.For(recipient));
                    Assert.Equal(ordinaryStates, await StateSnapshot(verify, ct));
                }
                Assert.True((await service.ProcessAsync(revision, ct)).Completed); Assert.Equal(expectedSent, transport.Count);
                // The same save that accepts this incoming request creates both
                // in-app match receipts, but only the other party's email.
                await using (var accept = Context())
                {
                    var owner = await accept.Users.SingleAsync(user => user.Id == TestEmailScenarios.RecipientId, ct);
                    var charge = AccountTypes.DecisionCost(owner.AccountType, "property", true); owner.Credits -= charge;
                    accept.Decisions.Add(new Decision { Id = decisionIds[2], PropertyId = ownPropertyId, SearchRequestId = searchIds[2],
                        ActorKind = "property", ActorUserId = owner.Id, Liked = true, Charged = charge, CreatedAt = time.GetUtcNow().UtcDateTime });
                    accept.CreditEntries.Add(new CreditEntry { Id = chargeIds[3], UserId = owner.Id, Amount = -charge, DecisionId = decisionIds[2],
                        Description = "E-mail-próba: kapcsolat elfogadása", CreatedAt = time.GetUtcNow().UtcDateTime });
                    accept.Matches.Add(new Match { Id = matchId, PropertyId = ownPropertyId, SearchRequestId = searchIds[2], CreatedAt = time.GetUtcNow().UtcDateTime });
                    await accept.SaveChangesAsync(ct);
                }
                await using (var verify = Context())
                {
                    var receipts = await verify.UserNotifications.AsNoTracking().Where(row => row.Kind == "match_created" && row.MatchId == matchId).ToArrayAsync(ct);
                    Assert.Equal(2, receipts.Length); Assert.All(receipts, row => Assert.Null(row.ReadAt));
                    var receiptIds = receipts.Select(row => row.Id).ToArray();
                    var mails = await verify.Set<EmailOutboxItem>().AsNoTracking().Where(row => row.NotificationId != null && receiptIds.Contains(row.NotificationId.Value)).ToArrayAsync(ct);
                    var mail = Assert.Single(mails); Assert.Equal(TestEmailScenarios.CounterpartId, mail.UserId);
                    Assert.StartsWith("notification:", mail.EventKey); Assert.DoesNotContain(TestEmailScenarios.OutboxMarker, mail.EventKey);
                }
                await AddDeployment(setup, newer, requested.AddMinutes(1), ct);
                await setup.Database.ExecuteSqlInterpolatedAsync($"UPDATE `__OtthonraTestPhotoCleanup` SET `RevisionId`={newer} WHERE `Id`=1", ct);
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => service.ArmAsync(revision, ct))).Status);
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => service.ProcessAsync(revision, ct))).Status);
            }
        }
        finally
        {
            await using var cleanup = Context(); cleanup.SuppressEmailCapture = true;
            var notifications = cleanup.UserNotifications.Where(row => row.PropertyId != null && propertyIds.Contains(row.PropertyId.Value)
                || row.SearchRequestId != null && searchIds.Contains(row.SearchRequestId.Value)
                || row.DecisionId != null && decisionIds.Contains(row.DecisionId.Value) || row.FeedbackPackageId == packageId);
            await cleanup.Set<EmailOutboxItem>().Where(row => row.NotificationId != null && notifications.Select(item => item.Id).Contains(row.NotificationId.Value)).ExecuteDeleteAsync(ct);
            await notifications.ExecuteDeleteAsync(ct);
            await cleanup.CreditEntries.Where(row => chargeIds.Contains(row.Id) || row.RefundedDecisionId != null && decisionIds.Contains(row.RefundedDecisionId.Value)
                || row.RefundedFeedbackPackageId == packageId).ExecuteDeleteAsync(ct);
            await cleanup.Set<DiscoveryAlertObservation>().Where(row => subscriptionIds.Contains(row.SubscriptionId)).ExecuteDeleteAsync(ct);
            await cleanup.Set<DiscoveryAlertSubscription>().Where(row => subscriptionIds.Contains(row.Id)).ExecuteDeleteAsync(ct);
            await cleanup.Set<DiscoveryAlertChange>().Where(row => row.PropertyId != null && propertyIds.Contains(row.PropertyId.Value) || row.SearchRequestId != null && searchIds.Contains(row.SearchRequestId.Value)).ExecuteDeleteAsync(ct);
            await cleanup.Matches.Where(row => row.Id == matchId).ExecuteDeleteAsync(ct);
            await cleanup.Decisions.IgnoreQueryFilters().Where(row => decisionIds.Contains(row.Id)).ExecuteDeleteAsync(ct);
            await cleanup.FeedbackPackages.Where(row => row.Id == packageId).ExecuteDeleteAsync(ct);
            await cleanup.PropertyNeighborhoods.Where(row => propertyIds.Contains(row.PropertyId)).ExecuteDeleteAsync(ct);
            await cleanup.SearchLocations.Where(row => searchIds.Contains(row.SearchRequestId)).ExecuteDeleteAsync(ct);
            await cleanup.Properties.Where(row => propertyIds.Contains(row.Id)).ExecuteDeleteAsync(ct);
            await cleanup.SearchRequests.Where(row => searchIds.Contains(row.Id)).ExecuteDeleteAsync(ct);
            foreach (var snapshot in snapshots)
            {
                var user = await cleanup.Users.SingleAsync(row => row.Id == snapshot.Id, ct); user.Credits = snapshot.Credits; EmailPreferences.For(snapshot).Apply(user);
            }
            await cleanup.SaveChangesAsync(ct); await cleanup.Users.Where(row => created.Contains(row.Id)).ExecuteDeleteAsync(ct);
            await cleanup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `__OtthonraTestEmailScenarios` WHERE `DeploymentId`={revision}", ct);
            await cleanup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `__OtthonraDeploymentInitializations` WHERE `DeploymentId`={revision} OR `DeploymentId`={newer}", ct);
            await cleanup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `__OtthonraTestSeeds` WHERE `RevisionId`={revision}", ct);
            if (oldCleanup is null) await cleanup.Database.ExecuteSqlRawAsync("DELETE FROM `__OtthonraTestPhotoCleanup` WHERE `Id`=1", ct);
            else await cleanup.Database.ExecuteSqlInterpolatedAsync($"UPDATE `__OtthonraTestPhotoCleanup` SET `RevisionId`={oldCleanup.RevisionId},`Before`={oldCleanup.Before},`CompletedAt`={oldCleanup.CompletedAt} WHERE `Id`=1", ct);
            if (!hadDeployments) await cleanup.Database.ExecuteSqlRawAsync("DROP TABLE `__OtthonraDeploymentInitializations`", ct);
            if (!hadSeeds) await cleanup.Database.ExecuteSqlRawAsync("DROP TABLE `__OtthonraTestSeeds`", ct);
            if (!hadCleanup) await cleanup.Database.ExecuteSqlRawAsync("DROP TABLE `__OtthonraTestPhotoCleanup`", ct);
        }
    }
    private static async Task<string[]> StateSnapshot(AppDb db, CancellationToken ct)
    {
        var rows = await db.Set<EmailDeliveryState>().AsNoTracking().Where(row => row.UserId == TestEmailScenarios.RecipientId).OrderBy(row => row.Category).ToArrayAsync(ct);
        return rows.Select(row => $"{row.Category}|{row.LastSentAt:O}|{row.LeaseId}|{row.LeaseUntil:O}").ToArray();
    }
    private static Task<bool> TableExists(AppDb db, string name, CancellationToken ct) => db.Database.SqlQuery<long>(
        $"SELECT COUNT(*) AS `Value` FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME={name}").Select(count => count > 0).SingleAsync(ct);
    private static async Task PrepareNativeTables(AppDb db, CancellationToken ct)
    {
        await db.Database.ExecuteSqlRawAsync("CREATE TABLE IF NOT EXISTS `__OtthonraTestSeeds` (`RevisionId` varchar(200) NOT NULL PRIMARY KEY, `Version` varchar(80) NOT NULL, `AppliedAt` datetime(6) NOT NULL) ENGINE=InnoDB", ct);
        await db.Database.ExecuteSqlRawAsync("CREATE TABLE IF NOT EXISTS `__OtthonraTestPhotoCleanup` (`Id` tinyint NOT NULL PRIMARY KEY, `RevisionId` varchar(200) NOT NULL, `Before` datetime(6) NOT NULL, `CompletedAt` datetime(6) NULL) ENGINE=InnoDB", ct);
        await db.Database.ExecuteSqlRawAsync("""
            CREATE TABLE IF NOT EXISTS `__OtthonraDeploymentInitializations` (
                `DeploymentId` VARCHAR(200) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
                `DeploymentImage` CHAR(71) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                `ContractHash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                `RequestedAt` DATETIME(6) NOT NULL, `CompletedAt` DATETIME(6) NOT NULL,
                `DeploymentName` VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                `SeedTestFixtures` BOOLEAN NOT NULL, `SeedDemo` BOOLEAN NOT NULL,
                `TestDataVersion` VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NULL,
                `NeighborhoodVersion` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                `StreetVersion` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                `MatchingVersion` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                `MatchingPointsVersion` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                KEY `IX_OtthonraDeploymentInitializations_RequestedAt` (`RequestedAt`)
            ) ENGINE=InnoDB
            """, ct);
    }
    private static Task AddDeployment(AppDb db, string id, DateTime requested, CancellationToken ct) => db.Database.ExecuteSqlInterpolatedAsync(
        $"INSERT INTO `__OtthonraDeploymentInitializations` (`DeploymentId`,`DeploymentImage`,`ContractHash`,`RequestedAt`,`CompletedAt`,`DeploymentName`,`SeedTestFixtures`,`SeedDemo`,`TestDataVersion`,`NeighborhoodVersion`,`StreetVersion`,`MatchingVersion`,`MatchingPointsVersion`) VALUES ({id},{"sha256:" + new string('a', 64)},{new string('b', 64)},{requested},{requested},'test',1,0,{TestDataSeed.CatalogVersion},{new string('c', 64)},{new string('d', 64)},{new string('e', 64)},{new string('f', 64)})", ct);
    public sealed class CleanupRow
    {
        public int Id { get; set; }
        public string RevisionId { get; set; } = "";
        public DateTime Before { get; set; }
        public DateTime? CompletedAt { get; set; }
    }
    private sealed class ScenarioClock(DateTimeOffset at) : TimeProvider
    {
        private DateTimeOffset current = at;
        public override DateTimeOffset GetUtcNow() => current;
        public void Advance(TimeSpan by) => current += by;
    }
    private sealed class CaptureTransport : ITransactionalEmailTransport
    {
        public int Count;
        public Task<string> SendAsync(OutgoingEmail message, CancellationToken ct) { Count++; return Task.FromResult("capture-" + Count); }
    }
}
