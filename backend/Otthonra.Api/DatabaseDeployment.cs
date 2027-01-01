using System.Data;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using MySqlConnector;

namespace Otthonra.Api;

/// <summary>The job and serving revision must receive exactly the same immutable deployment identity.</summary>
public sealed record DatabaseDeploymentSettings(string DeploymentId, string DeploymentImage, DateTimeOffset RequestedAt,
    string ContractHash, string DeploymentName, bool SeedTestFixtures, bool SeedDemo)
{
    public static DatabaseDeploymentSettings? From(IConfiguration configuration, DeploymentSettings deployment, bool development)
    {
        var mode = configuration["Database:InitializationMode"];
        if (string.IsNullOrEmpty(mode)) return null;
        if (mode != "deployment") throw new InvalidOperationException("Unknown database initialization mode.");
        var id = configuration["Database:DeploymentId"] ?? "";
        var image = configuration["Database:DeploymentImage"] ?? "";
        var requested = configuration["Database:DeploymentRequestedAt"] ?? "";
        if (!Regex.IsMatch(id, @"\A[a-z0-9][a-z0-9._:-]{0,199}\z")
            || !Regex.IsMatch(image, @"\Asha256:[a-f0-9]{64}\z")
            || !Regex.IsMatch(requested, @"\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z\z")
            || !DateTimeOffset.TryParse(requested, CultureInfo.InvariantCulture, DateTimeStyles.None, out var requestedAt)
            || requestedAt.Offset != TimeSpan.Zero
            || deployment.Name is not ("test" or "development" or "production"))
            throw new InvalidOperationException("A complete, valid database deployment identity is required.");
        // An accidentally enabled flag in ordinary production never authorizes a reset.
        var fixtures = deployment.IsTest && deployment.Name == "test" && configuration.GetValue<bool>("Database:SeedTestFixtures");
        var demo = development && !fixtures && configuration.GetValue<bool>("Database:SeedDemo");
        return new(id, image, requestedAt, DatabaseDeployment.ContractHashFor(deployment.Name, fixtures, demo), deployment.Name, fixtures, demo);
    }
}

public sealed record DatabaseInitializationReceipt(string DeploymentId, string DeploymentImage, string ContractHash,
    DateTimeOffset RequestedAt, string DeploymentName, bool SeedTestFixtures, bool SeedDemo, string? TestDataVersion,
    string NeighborhoodVersion, string StreetVersion, string MatchingVersion, string MatchingPointsVersion);

/// <summary>One deployment-time writer; serving replicas only verify a few indexed receipt/metadata rows.</summary>
public static class DatabaseDeployment
{
    public const string ProtocolVersion = "20270108-deployment-initialization-v22-client-photos";
    public const string ReceiptTable = "__OtthonraDeploymentInitializations";
    // Packaging tests keep this tiny serving contract aligned with the embedded fixture header.
    public const string ExpectedTestDataVersion = "20261227-test-fixtures-v24";
    private const int ReadTimeoutSeconds = 5;

    public static string ContractHashFor(string deploymentName, bool seedTestFixtures, bool seedDemo) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('|', ProtocolVersion,
            typeof(DatabaseDeployment).Assembly.ManifestModule.ModuleVersionId.ToString("D"), deploymentName,
            seedTestFixtures ? "fixtures" : "no-fixtures", seedDemo ? "demo" : "no-demo")))).ToLowerInvariant();

    public static async Task<DatabaseInitializationReceipt> InitializeAsync(string connectionString, DatabaseDeploymentSettings settings,
        DeploymentSettings deployment, bool development, CancellationToken cancellationToken = default,
        Func<AppDb, CancellationToken, Task>? preparePhotoFingerprints = null,
        Func<DateTime, CancellationToken, Task>? resetTestPhotos = null)
    {
        ValidateSettings(settings);
        if (settings.DeploymentName != deployment.Name || settings.SeedTestFixtures && (!deployment.IsTest || deployment.Name != "test")
            || settings.SeedDemo && !development)
            throw new InvalidOperationException("Database initialization capabilities do not match the deployment.");
        if (settings.SeedTestFixtures && TestDataSeed.CatalogVersion != ExpectedTestDataVersion)
            throw new InvalidOperationException("The compiled test fixture version differs from the embedded fixture header.");
        var parsed = Connection(connectionString, ReadTimeoutSeconds);
        var database = parsed.Database;
        if (string.IsNullOrWhiteSpace(database)) throw new InvalidOperationException("Database initialization requires a named database.");
        // This dedicated session owns the outer lock across EF connection opens,
        // DDL implicit commits, seed transactions, backfills and the final receipt.
        parsed.Database = ""; parsed.Pooling = false;
        await using var guard = new MySqlConnection(parsed.ConnectionString);
        await guard.OpenAsync(cancellationToken);
        var lockName = "otthonra-deployment-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(database)))[..24];
        var acquired = false;
        try
        {
            acquired = Convert.ToInt32(await Scalar(guard, "SELECT GET_LOCK(@name,120)", 125, cancellationToken, ("name", lockName))) == 1;
            if (!acquired) throw new InvalidOperationException("Could not acquire the database deployment lock.");
            var exists = Convert.ToInt32(await Scalar(guard,
                "SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=@database", ReadTimeoutSeconds, cancellationToken, ("database", database))) != 0;
            if (exists)
            {
                await guard.ChangeDatabaseAsync(database, cancellationToken);
                if (Convert.ToInt32(await Scalar(guard,
                    "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@table",
                    ReadTimeoutSeconds, cancellationToken, ("table", ReceiptTable))) != 0)
                {
                    var completed = Convert.ToInt32(await Scalar(guard,
                        "SELECT COUNT(*) FROM `__OtthonraDeploymentInitializations` WHERE `DeploymentId`=@id", ReadTimeoutSeconds, cancellationToken, ("id", settings.DeploymentId))) != 0;
                    if (completed) return await VerifyOnConnection(guard, settings, cancellationToken);
                    var latest = await Scalar(guard, "SELECT MAX(`RequestedAt`) FROM `__OtthonraDeploymentInitializations`", ReadTimeoutSeconds, cancellationToken);
                    if (latest is DateTime previous && settings.RequestedAt.UtcDateTime <= DateTime.SpecifyKind(previous, DateTimeKind.Utc))
                        throw new InvalidOperationException("An unseen older database deployment cannot initialize after a newer completed deployment.");
                }
            }

            var options = new DbContextOptionsBuilder<AppDb>().UseMySql(connectionString, new MySqlServerVersion(new Version(8, 4, 0))).Options;
            await using (var db = new AppDb(options))
            {
                await db.Database.EnsureCreatedAsync(cancellationToken);
                await MatchingGeography.EnsureSchemaAsync(db, cancellationToken);
                await SchemaUpgrade.ApplyAsync(db, cancellationToken, discardUnlocatedProperties: settings.SeedTestFixtures,
                    repairSyntheticPropertyAttributes: settings.SeedTestFixtures || settings.SeedDemo,
                    repairSyntheticSearchRooms: settings.SeedTestFixtures || settings.SeedDemo);
                await NeighborhoodData.InitializeAsync(db, cancellationToken);
                await MatchingGeography.InitializeAsync(db, cancellationToken);
                await StreetData.InitializeAsync(db, cancellationToken);
                if (settings.SeedTestFixtures)
                {
                    await TestEmailScenarios.EnsureSchemaAsync(db, cancellationToken);
                    await TestDataSeed.RunAsync(db, deployment, settings.DeploymentId, cancellationToken, resetTestPhotos);
                    // A failed deployment can have committed its seed receipt
                    // before a newer failed deployment resets again. Retrying
                    // that older unfinished deployment must not publish success
                    // against the newer reset, even after its cleanup completes.
                    if (await db.Database.SqlQuery<long>($"SELECT COUNT(*) AS `Value` FROM `__OtthonraTestPhotoCleanup` WHERE `Id`=1 AND `RevisionId`={settings.DeploymentId} AND `CompletedAt` IS NOT NULL")
                        .SingleAsync(cancellationToken) != 1)
                        throw new InvalidOperationException("A newer TEST reset superseded this unfinished database deployment.");
                }
                else if (settings.SeedDemo) await Seed.Run(db);
                // Disposable TEST resets include the clock; recreate it after the reset transaction.
                await DiscoveryAlerts.EnsureSchemaAsync(db, cancellationToken);
                await ActivityNotificationBackfill.RunAsync(db, settings.DeploymentId, cancellationToken);
                if (preparePhotoFingerprints is not null) await preparePhotoFingerprints(db, cancellationToken);
                await PropertyDuplicates.BackfillAsync(db, DateTime.UtcNow, cancellationToken);
            }
            if (!exists) await guard.ChangeDatabaseAsync(database, cancellationToken);
            // Native metadata is deliberately outside AppDb and disposable fixture resets.
            await Execute(guard, null, """
                CREATE TABLE IF NOT EXISTS `__OtthonraDeploymentInitializations` (
                    `DeploymentId` VARCHAR(200) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
                    `DeploymentImage` CHAR(71) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `ContractHash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `RequestedAt` DATETIME(6) NOT NULL,
                    `CompletedAt` DATETIME(6) NOT NULL,
                    `DeploymentName` VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `SeedTestFixtures` BOOLEAN NOT NULL, `SeedDemo` BOOLEAN NOT NULL,
                    `TestDataVersion` VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NULL,
                    `NeighborhoodVersion` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `StreetVersion` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `MatchingVersion` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `MatchingPointsVersion` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    KEY `IX_OtthonraDeploymentInitializations_RequestedAt` (`RequestedAt`)
                ) ENGINE=InnoDB
                """, 30, cancellationToken);
            await using var receiptTransaction = await guard.BeginTransactionAsync(cancellationToken);
            await Execute(guard, receiptTransaction, """
                INSERT INTO `__OtthonraDeploymentInitializations`
                    (`DeploymentId`,`DeploymentImage`,`ContractHash`,`RequestedAt`,`CompletedAt`,`DeploymentName`,
                     `SeedTestFixtures`,`SeedDemo`,`TestDataVersion`,`NeighborhoodVersion`,`StreetVersion`,`MatchingVersion`,`MatchingPointsVersion`)
                SELECT @id,@image,@contract,@requested,UTC_TIMESTAMP(6),@deployment,@fixtures,@demo,@testVersion,
                    n.`SourceSha256`,s.`DatasetVersion`,g.`Version`,g.`PointsVersion`
                FROM `__OtthonraNeighborhoodDataset` n JOIN `__OtthonraStreetAssociation` s ON s.`Id`=1
                JOIN `__OtthonraMatchingGeography` g ON g.`Id`=1 WHERE n.`Id`=1
                """, 30, cancellationToken, ("id", settings.DeploymentId), ("image", settings.DeploymentImage), ("contract", settings.ContractHash),
                ("requested", settings.RequestedAt.UtcDateTime), ("deployment", settings.DeploymentName), ("fixtures", settings.SeedTestFixtures),
                ("demo", settings.SeedDemo), ("testVersion", settings.SeedTestFixtures ? TestDataSeed.CatalogVersion : null));
            var receipt = await VerifyOnConnection(guard, settings, cancellationToken, receiptTransaction);
            await receiptTransaction.CommitAsync(cancellationToken);
            return receipt;
        }
        finally
        {
            if (acquired)
            {
                try { await Scalar(guard, "SELECT RELEASE_LOCK(@name)", ReadTimeoutSeconds, CancellationToken.None, ("name", lockName)); }
                catch { /* Closing the dedicated connection also releases this session lock. */ }
            }
        }
    }

    public static async Task<DatabaseInitializationReceipt> VerifyAsync(string connectionString, DatabaseDeploymentSettings settings,
        CancellationToken cancellationToken = default)
    {
        ValidateSettings(settings);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        deadline.CancelAfter(TimeSpan.FromSeconds(ReadTimeoutSeconds));
        try
        {
            await using var connection = new MySqlConnection(Connection(connectionString, ReadTimeoutSeconds).ConnectionString);
            await connection.OpenAsync(deadline.Token);
            return await VerifyOnConnection(connection, settings, deadline.Token);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception error) when (error is MySqlException or OperationCanceledException or TimeoutException)
        {
            throw new InvalidOperationException("The database deployment initialization is missing, unavailable or incompatible.");
        }
    }

    public static async Task<bool> CanConnectAsync(string connectionString, CancellationToken cancellationToken = default)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        deadline.CancelAfter(TimeSpan.FromSeconds(ReadTimeoutSeconds));
        try
        {
            await using var connection = new MySqlConnection(Connection(connectionString, ReadTimeoutSeconds).ConnectionString);
            await connection.OpenAsync(deadline.Token);
            return Convert.ToInt32(await Scalar(connection, "SELECT 1", ReadTimeoutSeconds, deadline.Token)) == 1;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception error) when (error is MySqlException or OperationCanceledException or TimeoutException) { return false; }
    }

    private static void ValidateSettings(DatabaseDeploymentSettings value)
    {
        if (value.ContractHash != ContractHashFor(value.DeploymentName, value.SeedTestFixtures, value.SeedDemo))
            throw new InvalidOperationException("The database deployment contract differs from this application image.");
    }

    private static MySqlConnectionStringBuilder Connection(string text, int timeout)
    {
        try { return new(text) { ConnectionTimeout = (uint)timeout, DefaultCommandTimeout = (uint)timeout }; }
        catch (ArgumentException) { throw new InvalidOperationException("A valid database connection is required."); }
    }

    private static async Task<DatabaseInitializationReceipt> VerifyOnConnection(MySqlConnection connection, DatabaseDeploymentSettings settings, CancellationToken ct,
        MySqlTransaction? transaction = null)
    {
        await using var command = connection.CreateCommand(); command.CommandTimeout = ReadTimeoutSeconds; command.Transaction = transaction;
        command.CommandText = """
            SELECT r.`DeploymentId`,r.`DeploymentImage`,r.`ContractHash`,r.`RequestedAt`,r.`DeploymentName`,
                r.`SeedTestFixtures`,r.`SeedDemo`,r.`TestDataVersion`,r.`NeighborhoodVersion`,r.`StreetVersion`,r.`MatchingVersion`,r.`MatchingPointsVersion`,
                (n.`SourceSha256`=r.`NeighborhoodVersion` AND n.`FeatureCount`=@neighborhoodCount
                    AND m.`SourceSha256`=r.`NeighborhoodVersion` AND a.`DatasetVersion`=r.`StreetVersion` AND a.`PolicyVersion`=@streetPolicy AND g.`Version`=r.`MatchingVersion` AND g.`PointsVersion`=r.`MatchingPointsVersion`
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@schema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@neighborhoodNamesSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@userNamesSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@requiredPropertySchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@messageReadSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@profileActivitySchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@activityStatisticsSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@propertyImagesSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@directPhotoUploadsSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@requiredStreetSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@propertyDuplicatesSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@wholeSearchRoomsSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@constructionYearSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@landSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@landMapSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@commercialSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@requestLifecycleSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@decisionReconsiderationSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@discoveryAlertsSchema)
                    AND EXISTS (SELECT 1 FROM `PropertyDuplicateBackfill` WHERE `Id`=1 AND `AlgorithmVersion`=@duplicateVersion AND `CompletedAt` IS NOT NULL)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@photoTermsSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@photoPurchasesSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@listingPauseSchema)
                    AND EXISTS (SELECT 1 FROM `__OtthonraSchemaVersions` WHERE `Version`=@emailSchema)) AS `ArtifactsCurrent`
            FROM `__OtthonraDeploymentInitializations` r
            LEFT JOIN `__OtthonraNeighborhoodDataset` n ON n.`Id`=1
            LEFT JOIN `__OtthonraNeighborhoodMembership` m ON m.`Id`=1
            LEFT JOIN `__OtthonraStreetAssociation` a ON a.`Id`=1
            LEFT JOIN `__OtthonraMatchingGeography` g ON g.`Id`=1
            WHERE r.`DeploymentId`=@id
            """;
        command.Parameters.AddWithValue("@id", settings.DeploymentId);
        command.Parameters.AddWithValue("@neighborhoodCount", NeighborhoodCatalog.ExpectedCount);
        command.Parameters.AddWithValue("@streetPolicy", StreetData.AssociationPolicy);
        command.Parameters.AddWithValue("@schema", SchemaUpgrade.SingleSourceLocationsVersion);
        command.Parameters.AddWithValue("@neighborhoodNamesSchema", SchemaUpgrade.DerivedNeighborhoodNamesVersion);
        command.Parameters.AddWithValue("@userNamesSchema", SchemaUpgrade.UserNamesVersion);
        command.Parameters.AddWithValue("@requiredPropertySchema", SchemaUpgrade.RequiredPropertyAttributesVersion);
        command.Parameters.AddWithValue("@messageReadSchema", SchemaUpgrade.MessageReadStateVersion);
        command.Parameters.AddWithValue("@profileActivitySchema", SchemaUpgrade.ProfileActivityVersion);
        command.Parameters.AddWithValue("@activityStatisticsSchema", SchemaUpgrade.ActivityStatisticsVersion);
        command.Parameters.AddWithValue("@propertyImagesSchema", SchemaUpgrade.PropertyImagesVersion);
        command.Parameters.AddWithValue("@directPhotoUploadsSchema", PropertyPhotos.Version);
        command.Parameters.AddWithValue("@requiredStreetSchema", SchemaUpgrade.RequiredStreetVersion);
        command.Parameters.AddWithValue("@propertyDuplicatesSchema", SchemaUpgrade.PropertyDuplicatesVersion);
        command.Parameters.AddWithValue("@wholeSearchRoomsSchema", SchemaUpgrade.WholeSearchRoomsVersion);
        command.Parameters.AddWithValue("@constructionYearSchema", SchemaUpgrade.ConstructionYearVersion);
        command.Parameters.AddWithValue("@landSchema", SchemaUpgrade.LandProfilesVersion);
        command.Parameters.AddWithValue("@landMapSchema", SchemaUpgrade.LandMapLocationVersion);
        command.Parameters.AddWithValue("@commercialSchema", SchemaUpgrade.CommercialProfilesVersion);
        command.Parameters.AddWithValue("@requestLifecycleSchema", SchemaUpgrade.ContactRequestLifecycleVersion);
        command.Parameters.AddWithValue("@decisionReconsiderationSchema", SchemaUpgrade.DecisionReconsiderationVersion);
        command.Parameters.AddWithValue("@discoveryAlertsSchema", DiscoveryAlerts.Version);
        command.Parameters.AddWithValue("@duplicateVersion", PropertyDuplicates.Version);
        command.Parameters.AddWithValue("@photoTermsSchema", PropertyPhotoTerms.Version);
        command.Parameters.AddWithValue("@photoPurchasesSchema", PhotoPurchases.Version);
        command.Parameters.AddWithValue("@listingPauseSchema", ListingPause.Version);
        command.Parameters.AddWithValue("@emailSchema", TransactionalEmail.Version);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw new InvalidOperationException("The requested database deployment has not completed initialization.");
        var receipt = new DatabaseInitializationReceipt(reader.GetString(0), reader.GetString(1), reader.GetString(2),
            new DateTimeOffset(DateTime.SpecifyKind(reader.GetDateTime(3), DateTimeKind.Utc)), reader.GetString(4), reader.GetBoolean(5), reader.GetBoolean(6),
            reader.IsDBNull(7) ? null : reader.GetString(7), reader.GetString(8), reader.GetString(9), reader.GetString(10), reader.GetString(11));
        if (receipt.DeploymentImage != settings.DeploymentImage || receipt.ContractHash != settings.ContractHash || receipt.RequestedAt != settings.RequestedAt
            || receipt.DeploymentName != settings.DeploymentName || receipt.SeedTestFixtures != settings.SeedTestFixtures || receipt.SeedDemo != settings.SeedDemo
            || receipt.TestDataVersion != (settings.SeedTestFixtures ? ExpectedTestDataVersion : null)
            || receipt.NeighborhoodVersion != NeighborhoodCatalog.ExpectedSourceSha256 || receipt.StreetVersion != StreetCatalog.ExpectedDatasetVersion
            || reader.IsDBNull(12) || !reader.GetBoolean(12))
            throw new InvalidOperationException("The database deployment receipt or shared artifact versions do not match this serving revision.");
        return receipt;
    }

    private static async Task<object?> Scalar(MySqlConnection connection, string sql, int timeout, CancellationToken ct, params (string Name, object? Value)[] values)
    {
        await using var command = connection.CreateCommand(); command.CommandText = sql; command.CommandTimeout = timeout;
        foreach (var value in values) command.Parameters.AddWithValue("@" + value.Name, value.Value ?? DBNull.Value);
        return await command.ExecuteScalarAsync(ct);
    }
    private static async Task Execute(MySqlConnection connection, MySqlTransaction? transaction, string sql, int timeout, CancellationToken ct, params (string Name, object? Value)[] values)
    {
        await using var command = connection.CreateCommand(); command.CommandText = sql; command.CommandTimeout = timeout; command.Transaction = transaction;
        foreach (var value in values) command.Parameters.AddWithValue("@" + value.Name, value.Value ?? DBNull.Value);
        await command.ExecuteNonQueryAsync(ct);
    }
}
