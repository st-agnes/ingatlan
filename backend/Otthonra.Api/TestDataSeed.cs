using System.Data;
using System.Data.Common;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Storage;

namespace Otthonra.Api;

/// <summary>
/// Disposable fixtures for explicitly configured test deployments. A new Cloud
/// Run revision starts a fresh dataset; another instance of that revision does
/// not reset somebody's ongoing test session.
/// </summary>
public static class TestDataSeed
{
    public const string ResourceName = "Otthonra.Api.TestFixtures.json";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly Lazy<TestFixtureCatalog> Embedded = new(() =>
    {
        using var stream = typeof(TestDataSeed).Assembly.GetManifestResourceStream(ResourceName)
            ?? throw new InvalidOperationException("The embedded test fixture catalog is missing.");
        return JsonSerializer.Deserialize<TestFixtureCatalog>(stream, Json)
            ?? throw new InvalidOperationException("The embedded test fixture catalog is empty.");
    });
    public static string CatalogVersion => LoadCatalog().Version;
    public static TestFixtureCatalog LoadCatalog() => Embedded.Value;

    public static string RevisionKey(string? revision, string catalogVersion)
    {
        if (!Regex.IsMatch(catalogVersion, @"\A[a-z0-9][a-z0-9.-]{0,79}\z"))
            throw new InvalidOperationException("Invalid embedded test catalog version.");
        var key = revision ?? "local:" + catalogVersion;
        if (!Regex.IsMatch(key, @"\A[a-z0-9][a-z0-9._:-]{0,199}\z"))
            throw new InvalidOperationException("Invalid test deployment revision.");
        return key;
    }

    public static Guid StableId(string key)
    {
        if (string.IsNullOrWhiteSpace(key)) throw new ArgumentException("A stable fixture key is required.", nameof(key));
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes("otthonra-test-fixtures:" + key))[..16];
        // A namespaced deterministic UUID; no database IDs depend on row order.
        bytes[6] = (byte)((bytes[6] & 0x0f) | 0x50);
        bytes[8] = (byte)((bytes[8] & 0x3f) | 0x80);
        return Guid.ParseExact(Convert.ToHexString(bytes), "N");
    }
    public static string LockName(string database) => "otthonra-test-seed-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(database)))[..24];

    /// <summary>Fully validate and construct the fixture graph before touching existing data.</summary>
    public static TestDataPlan BuildPlan(TestFixtureCatalog catalog)
    {
        _ = RevisionKey(null, catalog.Version);
        Rules.Password(catalog.Password);
        if (catalog.Users is null || catalog.Users.Length is < 1 or > 100
            || catalog.Fixtures is null || catalog.Fixtures.Length is < 1 or > 10000)
            throw new InvalidOperationException("Invalid test fixture catalog size.");
        var users = new Dictionary<string, User>(StringComparer.Ordinal);
        var fixtureEntities = new Dictionary<string, (string Owner, string Kind, Guid Id)>(StringComparer.Ordinal);
        var emails = new HashSet<string>(StringComparer.Ordinal);
        var properties = new List<Property>();
        var searches = new List<SearchRequest>();
        var credits = new List<CreditEntry>();
        var feedbackPackages = new List<FeedbackPackage>();
        var now = DateTime.UtcNow;
        foreach (var definition in catalog.Users)
        {
            Key(definition.Key);
            var email = Rules.Email(definition.Email);
            if (users.ContainsKey(definition.Key) || !emails.Add(email))
                throw new InvalidOperationException("Duplicate test account key or email.");
            var startingCredits = definition.StartingCredits ?? 100;
            if (startingCredits is < 100 or > 10000) throw new InvalidOperationException("Invalid initial fixture credit allocation.");
            var names = UserNames.Input(definition.FirstName, definition.LastName, definition.Name);
            var user = new User {
                Id = StableId("user:" + definition.Key),
                FirstName = names.FirstName, LastName = names.LastName, Email = email,
                Phone = Rules.Optional(definition.Phone, 40),
                AccountType = AccountTypes.RegistrationType(definition.AccountType),
                PasswordHash = Passwords.Hash(catalog.Password), EmailVerifiedAt = now, Credits = startingCredits, CreatedAt = now
            };
            users.Add(definition.Key, user);
            if (definition.Key == "activityseller") TestEmailScenarios.SetPreferences(user, false);
            credits.Add(new CreditEntry {
                Id = StableId("credit:" + definition.Key), UserId = user.Id, Amount = startingCredits,
                Description = "Kezdő tesztkreditek – valódi fizetés nélkül", CreatedAt = now
            });
        }
        foreach (var fixture in catalog.Fixtures)
        {
            Key(fixture.Key);
            if (!users.TryGetValue(fixture.Owner, out var owner))
                throw new InvalidOperationException("A test fixture refers to an unknown owner.");
            if (fixtureEntities.ContainsKey(fixture.Key) || fixture.Input.ValueKind != JsonValueKind.Object)
                throw new InvalidOperationException("Duplicate or invalid test fixture.");
            var id = StableId(fixture.Kind + ":" + fixture.Key);
            if (fixture.Kind == "property")
            {
                var input = fixture.Input.Deserialize<PropertyInput>(Json)
                    ?? throw new InvalidOperationException("A property fixture is empty.");
                var property = new Property { Id = id, OwnerId = owner.Id, CreatedAt = now };
                Rules.Apply(property, input);
                AssignSyntheticCoordinates(property, fixture.Key, input.Neighborhood);
                if (property.Archived) throw new InvalidOperationException("Initial test properties must be active.");
                properties.Add(property);
            }
            else if (fixture.Kind == "search")
            {
                var input = fixture.Input.Deserialize<SearchInput>(Json)
                    ?? throw new InvalidOperationException("A search fixture is empty.");
                var search = new SearchRequest { Id = id, OwnerId = owner.Id, CreatedAt = now };
                Rules.Apply(search, input);
                if (search.Archived) throw new InvalidOperationException("Initial test searches must be active.");
                searches.Add(search);
            }
            else throw new InvalidOperationException("Unknown test fixture kind.");
            fixtureEntities.Add(fixture.Key, (fixture.Owner, fixture.Kind, id));
        }
        foreach (var definition in catalog.Users)
        {
            if (definition.Active is null || !fixtureEntities.TryGetValue(definition.Active.Key, out var active)
                || active.Owner != definition.Key || active.Kind != definition.Active.Kind)
                throw new InvalidOperationException("An initial active profile must belong to its test account.");
            users[definition.Key].ActiveKind = active.Kind;
            users[definition.Key].ActiveEntityId = active.Id;
        }
        var scenarioUsers = new HashSet<Guid>();
        foreach (var scenario in catalog.FeedbackScenarios ?? [])
        {
            Key(scenario.Key);
            if (!users.TryGetValue(scenario.Seller, out var seller) || !users.TryGetValue(scenario.Buyer, out var buyer)
                || seller.Id == buyer.Id || !scenarioUsers.Add(seller.Id) || !scenarioUsers.Add(buyer.Id)
                || seller.AccountType != AccountTypes.Private || buyer.AccountType != AccountTypes.Private
                || !SellerFeedbackPolicy.PackageSizes.Contains(scenario.Size))
                throw new InvalidOperationException("Invalid feedback test scenario participants or package.");
            if (!fixtureEntities.TryGetValue(scenario.Property, out var propertyRef) || propertyRef.Kind != "property" || propertyRef.Owner != scenario.Seller
                || !fixtureEntities.TryGetValue(scenario.Search, out var searchRef) || searchRef.Kind != "search" || searchRef.Owner != scenario.Buyer)
                throw new InvalidOperationException("A feedback test scenario must refer to its participants' own entities.");
            var property = properties.Single(item => item.Id == propertyRef.Id);
            var search = searches.Single(item => item.Id == searchRef.Id);
            if (!Rules.Compatible(property, search) || seller.Credits < scenario.Size
                || seller.ActiveKind != "property" || seller.ActiveEntityId != property.Id
                || buyer.ActiveKind != "search" || buyer.ActiveEntityId != search.Id)
                throw new InvalidOperationException("The feedback test pair must be exact, active and prepaid.");
            var package = new FeedbackPackage {
                Id = StableId("feedback-package:" + scenario.Key), RequestId = StableId("feedback-request:" + scenario.Key),
                PropertyId = property.Id, OwnerId = seller.Id, Size = scenario.Size, Enabled = true,
                CreatedAt = now, ExpiresAt = now.AddDays(SellerFeedbackPolicy.DurationDays)
            };
            seller.Credits -= scenario.Size;
            buyer.FeedbackPassCounter = SellerFeedbackPolicy.PromptSpacing - 1;
            feedbackPackages.Add(package);
            credits.Add(new CreditEntry {
                Id = StableId("feedback-charge:" + scenario.Key), UserId = seller.Id, Amount = -scenario.Size,
                FeedbackPackageId = package.Id, Description = "Előkészített visszajelzés-próba – 10 válaszos csomag", CreatedAt = now
            });
        }
        var activity = TestActivitySeed.Build(catalog.ActivityScenarios, fixtureEntities, users, properties, searches, credits, now);
        var lifecycle = TestLifecycleSeed.Build(catalog.LifecycleScenarios, catalog.ActivityScenarios, fixtureEntities, users, properties, searches, activity, now);
        activity = lifecycle.Activity;
        return new(catalog.Version, users.Values.ToArray(), properties.ToArray(), searches.ToArray(), credits.ToArray()) {
            FeedbackPackages = feedbackPackages.ToArray(), Decisions = activity.Decisions,
            Matches = activity.Matches, Messages = activity.Messages, Notifications = activity.Notifications,
            PropertyImpressions = activity.PropertyImpressions, SearchImpressions = activity.SearchImpressions,
            DiscoverySubscriptions = lifecycle.Subscriptions, DiscoveryObservations = lifecycle.Observations
        };
    }

    private static void Key(string? key)
    {
        if (key is null || !Regex.IsMatch(key, @"\A[a-z0-9][a-z0-9-]{0,199}\z"))
            throw new InvalidOperationException("Invalid stable fixture key.");
    }

    private static readonly Lazy<TestFixtureAddress[]> AddressSources = new(() =>
    {
        using var stream = typeof(TestDataSeed).Assembly.GetManifestResourceStream("Otthonra.Api.TestAddresses.json")
            ?? throw new InvalidOperationException("The public fixture-address sources are missing.");
        var source = JsonSerializer.Deserialize<TestFixtureAddresses>(stream, Json)
            ?? throw new InvalidOperationException("The public fixture-address sources are empty.");
        if (source.SchemaVersion != 1 || source.Addresses.Length == 0) throw new InvalidOperationException("The public fixture-address sources are empty or unsupported.");
        foreach (var address in source.Addresses)
        {
            var street = StreetCatalog.Get(address.StreetId);
            if (street is null || street.City != address.City || street.StreetName != address.Street
                || !street.PostalCodes.Contains(address.PostalCode, StringComparer.Ordinal)
                || PropertyGeocodingAddress.NormalizeHouseNumber(address.HouseNumber) != address.HouseNumber
                || !PropertyGeocodingAddress.ValidCoordinates(address.Latitude, address.Longitude)
                || !Uri.TryCreate(address.SourceUrl, UriKind.Absolute, out var url)
                || url.Scheme != "https" || url.Host != "www.openstreetmap.org")
                throw new InvalidOperationException("An archived public fixture address is invalid.");
        }
        return source.Addresses;
    });

    public static IReadOnlyList<TestFixtureAddress> PublicAddressSources => AddressSources.Value;

    /// <summary>
    /// A fictional listing uses an archived publicly mapped actual address and
    /// mapped point. This seed-only source is explicit; it is never represented
    /// as a Google-verified real residential listing or used by ordinary writes.
    /// </summary>
    public static void AssignSyntheticCoordinates(Property property, string? fixtureKey = null, string? neighborhoodHint = null)
    {
        var address = AddressSources.Value.FirstOrDefault(source => source.LocationId == property.LocationId
            && source.StreetId == property.StreetId && source.HouseNumber == property.HouseNumber
            && source.PostalCode == property.PostalCode);
        if (address is null)
            throw new InvalidOperationException("Synthetic fixture coordinates require an archived public fixture address.");
        property.Latitude = address.Latitude;
        property.Longitude = address.Longitude;
        property.GeocodedAt = DateTime.UtcNow;
        property.GeocodingProvider = "synthetic-test-fixture";
        property.GeocodingQuality = "SYNTHETIC";
        property.GeocodingPlaceId = "synthetic:osm:" + address.SourceType + ":" + address.SourceId;
        property.GeocodingAddressKey = PropertyGeocodingService.AddressKey(property);
        property.NeighborhoodIdsJson = "[]";
    }

    /// <summary>Classify fixture points with the same native polygon query as real saved properties.</summary>
    public static async Task AssignSyntheticMembershipAsync(AppDb db, IEnumerable<Property> properties, CancellationToken cancellationToken = default)
    {
        var classified = new Dictionary<(double Latitude, double Longitude), string>();
        foreach (var property in properties)
        {
            if (property.GeocodingProvider != "synthetic-test-fixture" || property.Latitude is not double latitude || property.Longitude is not double longitude)
                throw new InvalidOperationException("Only explicitly synthetic fixture points can use fixture membership assignment.");
            var coordinate = (latitude, longitude);
            if (!classified.TryGetValue(coordinate, out var membership))
            {
                membership = JsonSerializer.Serialize(await NeighborhoodData.ComputeMembershipAsync(db, latitude, longitude, cancellationToken));
                classified.Add(coordinate, membership);
            }
            property.NeighborhoodIdsJson = membership;
        }
    }

    /// <summary>Delete dependent rows first, keeping real MySQL foreign keys enabled.</summary>
    public static IReadOnlyList<string> DeletionOrder(IModel model)
    {
        var entities = model.GetEntityTypes().ToArray();
        var tables = entities.Select(entity => entity.GetTableName()
            ?? throw new InvalidOperationException("A test data entity has no table.")).Distinct(StringComparer.Ordinal).ToArray();
        var dependencies = tables.ToDictionary(table => table, _ => new HashSet<string>(StringComparer.Ordinal), StringComparer.Ordinal);
        foreach (var entity in entities)
        foreach (var foreignKey in entity.GetForeignKeys())
        {
            var table = entity.GetTableName()!;
            var principal = foreignKey.PrincipalEntityType.GetTableName()!;
            if (table == principal) throw new InvalidOperationException("Self-referencing test data requires an explicit reset strategy.");
            dependencies[table].Add(principal);
        }
        var visiting = new HashSet<string>(StringComparer.Ordinal);
        var complete = new HashSet<string>(StringComparer.Ordinal);
        var parentFirst = new List<string>();
        void Visit(string table)
        {
            if (complete.Contains(table)) return;
            if (!visiting.Add(table)) throw new InvalidOperationException("Cyclic test data cannot be reset safely.");
            foreach (var parent in dependencies[table].Order(StringComparer.Ordinal)) Visit(parent);
            visiting.Remove(table); complete.Add(table); parentFirst.Add(table);
        }
        foreach (var table in tables.Order(StringComparer.Ordinal)) Visit(table);
        parentFirst.Reverse();
        return parentFirst;
    }

    public static async Task<bool> RunAsync(AppDb db, DeploymentSettings deployment, string? revision, CancellationToken cancellationToken = default,
        Func<DateTime, CancellationToken, Task>? resetPhotos = null)
    {
        // This check deliberately precedes catalog loading, opening connections,
        // or issuing any SQL. The flag alone must never authorize a production reset.
        if (!deployment.IsTest || deployment.Name != "test")
            throw new InvalidOperationException("Disposable fixture initialization is allowed only in an explicit test deployment.");
        var catalog = LoadCatalog();
        var revisionKey = RevisionKey(revision, catalog.Version);
        var connection = db.Database.GetDbConnection();
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere) await db.Database.OpenConnectionAsync(cancellationToken);
        var lockName = LockName(connection.Database);
        var acquired = false;
        try
        {
            acquired = Convert.ToInt32(await Scalar(db, connection, "SELECT GET_LOCK(@name, 120)", cancellationToken, ("name", lockName))) == 1;
            if (!acquired) throw new InvalidOperationException("Could not acquire the test fixture initialization lock.");
            // This history is deliberately not an AppDb entity and is never
            // deleted by fixture reset. Older revisions therefore cannot wipe
            // a newer revision's sessions when a tagged instance starts again.
            await Execute(db, connection, "CREATE TABLE IF NOT EXISTS `__OtthonraTestSeeds` (`RevisionId` varchar(200) NOT NULL PRIMARY KEY, `Version` varchar(80) NOT NULL, `AppliedAt` datetime(6) NOT NULL) ENGINE=InnoDB", cancellationToken);
            // A native singleton survives the disposable graph and records only
            // the latest reset. Old revisions can never sweep newer uploads.
            await Execute(db, connection, "CREATE TABLE IF NOT EXISTS `__OtthonraTestPhotoCleanup` (`Id` tinyint NOT NULL PRIMARY KEY, `RevisionId` varchar(200) NOT NULL, `Before` datetime(6) NOT NULL, `CompletedAt` datetime(6) NULL) ENGINE=InnoDB", cancellationToken);
            var resetPending = Convert.ToInt32(await Scalar(db, connection,
                "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", cancellationToken,
                ("version", SchemaUpgrade.DisposableResetPendingVersion))) > 0;
            if (!resetPending && Convert.ToInt32(await Scalar(db, connection,
                    "SELECT COUNT(*) FROM `__OtthonraTestSeeds` WHERE `RevisionId` = @revision", cancellationToken, ("revision", revisionKey))) > 0)
            {
                await CompletePhotoCleanupAsync(db, connection, revisionKey, resetPhotos, cancellationToken);
                return false;
            }
            var plan = BuildPlan(catalog); // Validation precedes DELETE.
            await AssignSyntheticMembershipAsync(db, plan.Properties, cancellationToken);
            var tables = DeletionOrder(db.Model);
            db.ChangeTracker.Clear();
            await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            // Staged/public R2 objects outlive SQL rows. Retain only opaque IDs
            // in a native queue before the authorized TEST reset removes owners.
            await Execute(db, connection, "INSERT INTO `__PropertyPhotoGarbage` (`AssetId`,`CreatedAt`) SELECT `Id`,GREATEST(UTC_TIMESTAMP(6),COALESCE(`UploadExpiresAt`,UTC_TIMESTAMP(6))) FROM `PropertyPhotoAssets` ON DUPLICATE KEY UPDATE `Generation`=`Generation`+1,`CreatedAt`=VALUES(`CreatedAt`)", cancellationToken);
            var cleanupRequired = resetPhotos is not null || Convert.ToInt32(await Scalar(db, connection,
                "SELECT EXISTS(SELECT 1 FROM `__PropertyPhotoGarbage` LIMIT 1) OR EXISTS(SELECT 1 FROM `__OtthonraTestPhotoCleanup` WHERE `Id`=1 AND `CompletedAt` IS NULL)", cancellationToken)) != 0;
            await Execute(db, connection, "INSERT INTO `__OtthonraTestPhotoCleanup` (`Id`,`RevisionId`,`Before`,`CompletedAt`) VALUES (1,@revision,UTC_TIMESTAMP(6),"
                + (cleanupRequired ? "NULL" : "UTC_TIMESTAMP(6)")
                + ") ON DUPLICATE KEY UPDATE `RevisionId`=VALUES(`RevisionId`),`Before`=VALUES(`Before`),`CompletedAt`=VALUES(`CompletedAt`)", cancellationToken, ("revision", revisionKey));
            // The singleton coordinates concurrent publication, not application
            // data. Preserve it across the explicitly authorized TEST reset.
            foreach (var table in tables.Where(table => table != "PropertyDuplicateMutex"))
                await Execute(db, connection, "DELETE FROM `" + table.Replace("`", "``") + "`", cancellationToken);
            db.Users.AddRange(plan.Users);
            db.Properties.AddRange(plan.Properties);
            db.SearchRequests.AddRange(plan.Searches);
            db.FeedbackPackages.AddRange(plan.FeedbackPackages);
            db.Decisions.AddRange(plan.Decisions);
            db.Matches.AddRange(plan.Matches);
            db.PropertyImpressions.AddRange(plan.PropertyImpressions);
            db.SearchImpressions.AddRange(plan.SearchImpressions);
            db.Messages.AddRange(plan.Messages);
            db.UserNotifications.AddRange(plan.Notifications);
            db.CreditEntries.AddRange(plan.Credits);
            db.Set<DiscoveryAlertSubscription>().AddRange(plan.DiscoverySubscriptions);
            db.Set<DiscoveryAlertObservation>().AddRange(plan.DiscoveryObservations);
            await db.SaveChangesAsync(cancellationToken);
            await Execute(db, connection,
                "INSERT INTO `__OtthonraTestSeeds` (`RevisionId`, `Version`, `AppliedAt`) VALUES (@revision, @version, UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE `Version`=VALUES(`Version`),`AppliedAt`=VALUES(`AppliedAt`)",
                cancellationToken, ("revision", revisionKey), ("version", plan.Version));
            if (resetPending) await Execute(db, connection,
                "DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", cancellationToken,
                ("version", SchemaUpgrade.DisposableResetPendingVersion));
            await transaction.CommitAsync(cancellationToken);
            db.ChangeTracker.Clear();
            // Remote work occurs after SQL commit and outside its transaction,
            // but under the same reset lock. Failure leaves a durable pending
            // marker; retry does not reseed or publish a deployment receipt.
            await CompletePhotoCleanupAsync(db, connection, revisionKey, resetPhotos, cancellationToken);
            return true;
        }
        finally
        {
            try
            {
                if (acquired) await Scalar(db, connection, "SELECT RELEASE_LOCK(@name)", CancellationToken.None, ("name", lockName));
            }
            finally { if (openedHere) await db.Database.CloseConnectionAsync(); }
        }
    }

    private static async Task CompletePhotoCleanupAsync(AppDb db, DbConnection connection, string revision,
        Func<DateTime, CancellationToken, Task>? resetPhotos, CancellationToken cancellationToken)
    {
        var value = await Scalar(db, connection,
            "SELECT `Before` FROM `__OtthonraTestPhotoCleanup` WHERE `Id`=1 AND `RevisionId`=@revision AND `CompletedAt` IS NULL",
            cancellationToken, ("revision", revision));
        if (value is not DateTime before) return;
        if (resetPhotos is null) throw new InvalidOperationException("The pending TEST photo cleanup requires its configured storage connection.");
        await resetPhotos(DateTime.SpecifyKind(before, DateTimeKind.Utc), cancellationToken);
        await Execute(db, connection,
            "UPDATE `__OtthonraTestPhotoCleanup` SET `CompletedAt`=UTC_TIMESTAMP(6) WHERE `Id`=1 AND `RevisionId`=@revision AND `CompletedAt` IS NULL",
            cancellationToken, ("revision", revision));
    }

    private static DbCommand Command(AppDb db, DbConnection connection, string sql, params (string Name, string Value)[] parameters)
    {
        var command = connection.CreateCommand(); command.CommandText = sql; command.CommandTimeout = 150;
        command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
        foreach (var (name, value) in parameters)
        {
            var parameter = command.CreateParameter(); parameter.ParameterName = "@" + name; parameter.Value = value; command.Parameters.Add(parameter);
        }
        return command;
    }
    private static async Task<object?> Scalar(AppDb db, DbConnection connection, string sql, CancellationToken cancellationToken, params (string Name, string Value)[] parameters)
    {
        await using var command = Command(db, connection, sql, parameters);
        return await command.ExecuteScalarAsync(cancellationToken);
    }
    private static async Task Execute(AppDb db, DbConnection connection, string sql, CancellationToken cancellationToken, params (string Name, string Value)[] parameters)
    {
        await using var command = Command(db, connection, sql, parameters);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}

public sealed record TestFixtureCatalog(string Version, string Password, TestFixtureUser[] Users, TestFixture[] Fixtures,
    TestFeedbackScenario[]? FeedbackScenarios = null, TestActivityScenario[]? ActivityScenarios = null, TestLifecycleScenario[]? LifecycleScenarios = null);
public sealed record TestFeedbackScenario(string Key, string Seller, string Buyer, string Property, string Search, int Size);
public sealed record TestFixtureUser(string Key, string? Name, string Email, string? Phone, string? AccountType, TestFixtureActive Active, int? StartingCredits = null, string? FirstName = null, string? LastName = null);
public sealed record TestFixtureActive(string Kind, string Key);
public sealed record TestFixture(string Key, string Owner, string Kind, JsonElement Input);
public sealed record TestDataPlan(string Version, User[] Users, Property[] Properties, SearchRequest[] Searches, CreditEntry[] Credits)
{
    public FeedbackPackage[] FeedbackPackages { get; init; } = [];
    public Decision[] Decisions { get; init; } = [];
    public Match[] Matches { get; init; } = [];
    public Message[] Messages { get; init; } = [];
    public UserNotification[] Notifications { get; init; } = [];
    public PropertyImpression[] PropertyImpressions { get; init; } = [];
    public SearchImpression[] SearchImpressions { get; init; } = [];
    public DiscoveryAlertSubscription[] DiscoverySubscriptions { get; init; } = [];
    public DiscoveryAlertObservation[] DiscoveryObservations { get; init; } = [];
}

public sealed record TestFixtureAddresses(int SchemaVersion, TestFixtureAddress[] Addresses);
public sealed record TestFixtureAddress(string LocationId, string City, string? District, string StreetId,
    string Street, string HouseNumber, string PostalCode, double Latitude, double Longitude,
    string SourceUrl, string SourceType, long SourceId);
