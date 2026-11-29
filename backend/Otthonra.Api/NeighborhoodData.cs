using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Otthonra.Api;

/// <summary>Versioned, streamed native-MySQL geometry import and point membership.</summary>
public static class NeighborhoodData
{
    public const string UnifiedGeometryVersion = "20261129-unified-neighborhood-geometries";

    public static async Task InitializeAsync(AppDb db, CancellationToken cancellationToken = default)
    {
        // Validate the embedded header even when this database already has the
        // expected version. A packaging error must stop startup/readiness.
        var version = NeighborhoodCatalog.DatasetVersion;
        await MatchingGeography.EnsureSchemaAsync(db, cancellationToken);
        if (db.Database.CurrentTransaction is not null)
            throw new InvalidOperationException("Neighborhood initialization must run outside an application transaction.");
        var connection = db.Database.GetDbConnection();
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere) await db.Database.OpenConnectionAsync(cancellationToken);
        var lockName = "otthonra-neighborhoods-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(connection.Database)))[..24];
        var acquired = false;
        try
        {
            acquired = Convert.ToInt32(await ScalarAsync(connection, null, "SELECT GET_LOCK(@name,120)", cancellationToken, ("name", lockName))) == 1;
            if (!acquired) throw new InvalidOperationException("Could not acquire the neighborhood dataset import lock.");
            await ExecuteAsync(connection, null, """
                CREATE TABLE IF NOT EXISTS `__OtthonraNeighborhoodDataset` (
                    `Id` TINYINT NOT NULL PRIMARY KEY,
                    `SourceSha256` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `FeatureCount` INT NOT NULL,
                    `ImportedAt` DATETIME(6) NOT NULL
                ) ENGINE=InnoDB
                """, cancellationToken);
            await ExecuteAsync(connection, null, """
                CREATE TABLE IF NOT EXISTS `__OtthonraNeighborhoodMembership` (
                    `Id` TINYINT NOT NULL PRIMARY KEY,
                    `SourceSha256` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `ReclassifiedAt` DATETIME(6) NOT NULL
                ) ENGINE=InnoDB
                """, cancellationToken);
            await ExecuteAsync(connection, null,
                "CREATE TABLE IF NOT EXISTS `__OtthonraSchemaVersions` (`Version` varchar(80) NOT NULL PRIMARY KEY, `AppliedAt` datetime(6) NOT NULL)", cancellationToken);
            var storageReady = Convert.ToInt32(await ScalarAsync(connection, null,
                "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", cancellationToken,
                ("version", UnifiedGeometryVersion))) != 0;
            var current = Convert.ToString(await ScalarAsync(connection, null,
                "SELECT `SourceSha256` FROM `__OtthonraNeighborhoodDataset` WHERE `Id`=1 AND `FeatureCount`=@count", cancellationToken,
                ("count", NeighborhoodCatalog.ExpectedCount)));
            var importedCount = Convert.ToInt32(await ScalarAsync(connection, null,
                "SELECT COUNT(*) FROM `MatchingLocationAreas` WHERE `Kind`='neighborhood'", cancellationToken));
            if (storageReady && current == version && importedCount == NeighborhoodCatalog.ExpectedCount)
            {
                await VerifyCountAsync(connection, null, cancellationToken);
            }
            else
            {
                await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
                // One canonical geometry copy serves both exact membership and
                // distance ranking. Display names and provenance stay in the
                // immutable application catalogue rather than duplicate SQL rows.
                await RemoveRetiredIdentitiesAsync(connection, transaction, cancellationToken);
                await MatchingGeography.ImportNeighborhoods(connection, transaction, cancellationToken);
                await VerifyCountAsync(connection, transaction, cancellationToken, validateIds: true);
                await ExecuteAsync(connection, transaction, """
                    INSERT INTO `__OtthonraNeighborhoodDataset` (`Id`,`SourceSha256`,`FeatureCount`,`ImportedAt`)
                    VALUES (1,@version,@count,UTC_TIMESTAMP(6))
                    ON DUPLICATE KEY UPDATE `SourceSha256`=VALUES(`SourceSha256`),`FeatureCount`=VALUES(`FeatureCount`),`ImportedAt`=VALUES(`ImportedAt`)
                    """, cancellationToken, ("version", version), ("count", NeighborhoodCatalog.ExpectedCount));
                await ExecuteAsync(connection, transaction,
                    "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", cancellationToken,
                    ("version", UnifiedGeometryVersion));
                await transaction.CommitAsync(cancellationToken);
            }
            // Import's ADO transaction is disposed before EF starts its bounded
            // reclassification transactions. The shared dataset lock spans both.
            var membershipVersion = Convert.ToString(await ScalarAsync(connection, null,
                "SELECT `SourceSha256` FROM `__OtthonraNeighborhoodMembership` WHERE `Id`=1", cancellationToken));
            if (membershipVersion != version)
            {
                await PropertyNeighborhoodIndex.ReclassifyAsync(db, cancellationToken);
                // Partial page commits are safe to repeat after an interrupted
                // startup; only a fully completed pass receives this marker.
                await ExecuteAsync(connection, null, """
                    INSERT INTO `__OtthonraNeighborhoodMembership` (`Id`,`SourceSha256`,`ReclassifiedAt`)
                    VALUES (1,@version,UTC_TIMESTAMP(6))
                    ON DUPLICATE KEY UPDATE `SourceSha256`=VALUES(`SourceSha256`),`ReclassifiedAt`=VALUES(`ReclassifiedAt`)
                    """, cancellationToken, ("version", version));
            }
            await ExecuteAsync(connection, null, "DROP TABLE IF EXISTS `NeighborhoodSearchAreas`", cancellationToken);
        }
        finally
        {
            try
            {
                if (acquired) await ScalarAsync(connection, null, "SELECT RELEASE_LOCK(@name)", CancellationToken.None, ("name", lockName));
            }
            finally { if (openedHere) await db.Database.CloseConnectionAsync(); }
        }
    }

    private static async Task VerifyCountAsync(DbConnection connection, DbTransaction? transaction, CancellationToken cancellationToken, bool validateIds = true)
    {
        var count = Convert.ToInt32(await ScalarAsync(connection, transaction, "SELECT COUNT(*) FROM `MatchingLocationAreas` WHERE `Kind`='neighborhood'", cancellationToken));
        if (count != NeighborhoodCatalog.ExpectedCount)
            throw new InvalidOperationException($"The neighborhood geometry import has {count} rows; expected {NeighborhoodCatalog.ExpectedCount}.");
        var invalid = Convert.ToInt32(await ScalarAsync(connection, transaction, """
            SELECT COUNT(*) FROM `MatchingLocationAreas`
            WHERE `Kind`='neighborhood' AND (ST_SRID(`Boundary`)<>4326
                OR ST_GeometryType(`Boundary`) NOT IN ('POLYGON','MULTIPOLYGON')
                OR ST_IsEmpty(`Boundary`))
            """, cancellationToken));
        // Preserve the pinned original geometries. OGC validity can differ for
        // geographic/geodesic interpretations and must not become a new dataset
        // acceptance gate during a storage-only migration.
        if (invalid != 0) throw new InvalidOperationException("The neighborhood geometry import contains an empty or incorrectly typed geographic boundary.");
        if (validateIds)
        {
            // A pre-existing different ID with the same unique municipality/
            // canonical key must not silently absorb an upsert and receive a
            // successful version marker. This reads only the small PK index.
            await using var command = connection.CreateCommand(); command.Transaction = transaction;
            command.CommandText = "SELECT `Id` FROM `MatchingLocationAreas` WHERE `Kind`='neighborhood'";
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
                if (NeighborhoodCatalog.Get(reader.GetString(0)) is null)
                    throw new InvalidOperationException("The neighborhood geometry table contains an unexpected persistent ID.");
        }
    }

    private static async Task RemoveRetiredIdentitiesAsync(DbConnection connection, DbTransaction transaction, CancellationToken cancellationToken)
    {
        // Upsert preserves every current area and its member references. Only
        // identities absent from the pinned catalogue can be retired; never
        // delete/recreate the complete neighborhood set during a reimport.
        var retired = new List<string>();
        await using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = "SELECT `Id` FROM `MatchingLocationAreas` WHERE `Kind`='neighborhood'";
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
                if (NeighborhoodCatalog.Get(reader.GetString(0)) is null) retired.Add(reader.GetString(0));
        }
        foreach (var batch in retired.Chunk(100))
        {
            await using var command = connection.CreateCommand(); command.Transaction = transaction;
            for (var index = 0; index < batch.Length; index++) Parameter(command, "id" + index, batch[index]);
            command.CommandText = "DELETE FROM `MatchingLocationAreas` WHERE `Kind`='neighborhood' AND `Id` IN ("
                + string.Join(',', Enumerable.Range(0, batch.Length).Select(index => "@id" + index)) + ")";
            await command.ExecuteNonQueryAsync(cancellationToken);
        }
    }

    /// <summary>Return all intersecting areas, including overlaps and boundary points, across municipality labels.</summary>
    public static async Task<string[]> ComputeMembershipAsync(AppDb db, double latitude, double longitude, CancellationToken cancellationToken = default)
    {
        if (!double.IsFinite(latitude) || !double.IsFinite(longitude) || latitude is < -90 or > 90 || longitude is <= -180 or > 180)
            throw new ArgumentOutOfRangeException(nameof(latitude), "Coordinates must be finite WGS84 latitude/longitude values.");
        var connection = db.Database.GetDbConnection();
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere) await db.Database.OpenConnectionAsync(cancellationToken);
        try
        {
            await using var command = connection.CreateCommand();
            command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
            command.CommandTimeout = 30;
            // GeoJSON import uses longitude,latitude. Explicit WKT axis order
            // matches it even though EPSG:4326's default axes are latitude first.
            command.CommandText = """
                SELECT `Id` FROM `MatchingLocationAreas`
                WHERE `Kind`='neighborhood'
                  AND MBRIntersects(`Boundary`,ST_GeomFromText(@point,4326,'axis-order=long-lat'))
                  AND ST_Intersects(`Boundary`,ST_GeomFromText(@point,4326,'axis-order=long-lat'))
                ORDER BY `Id`
                """;
            Parameter(command, "point", FormattableString.Invariant($"POINT({longitude:R} {latitude:R})"));
            var result = new List<string>();
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken)) result.Add(reader.GetString(0));
            return result.ToArray();
        }
        finally { if (openedHere) await db.Database.CloseConnectionAsync(); }
    }

    private static void Parameter(DbCommand command, string name, object value)
    {
        var parameter = command.CreateParameter(); parameter.ParameterName = "@" + name; parameter.Value = value;
        command.Parameters.Add(parameter);
    }

    private static async Task<object?> ScalarAsync(DbConnection connection, DbTransaction? transaction, string sql, CancellationToken cancellationToken, params (string Name, object Value)[] parameters)
    {
        await using var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandTimeout = 150; command.CommandText = sql;
        foreach (var (name, value) in parameters) Parameter(command, name, value);
        return await command.ExecuteScalarAsync(cancellationToken);
    }

    private static async Task ExecuteAsync(DbConnection connection, DbTransaction? transaction, string sql, CancellationToken cancellationToken, params (string Name, object Value)[] parameters)
    {
        await using var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandTimeout = 120; command.CommandText = sql;
        foreach (var (name, value) in parameters) Parameter(command, name, value);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
