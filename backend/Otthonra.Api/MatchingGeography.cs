using System.Data;
using System.Data.Common;
using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Otthonra.Api;

/// <summary>
/// Original search boundaries and indexed property positions for distance ranking.
/// These native tables are intentionally outside the disposable application data
/// model. Property positions live directly on the application property row.
/// No provider lookup, display approximation or fixture point is used here.
/// </summary>
public static class MatchingGeography
{
    public const string MunicipalityResource = "Otthonra.Api.MunicipalityBoundaries.json.gz";
    public const int ExpectedAreaCount = 3155 + NeighborhoodCatalog.ExpectedCount + 23;
    public const string IdentityCollation = "utf8mb4_bin";
    public const string CityLabelCollation = "utf8mb4_0900_as_ci";
    private const string Policy = "20261129-matching-geography-v3-single-boundaries";
    private const string PointPolicy = "20261129-properties-position-v1";
    private const int BatchRows = 40;
    private const int BatchBytes = 768 * 1024;
    private sealed record AreaRow(Location Location, double West, double South, double East, double North, string Geometry);

    /// <summary>Create before any application SaveChanges/backfill can run.</summary>
    public static async Task EnsureSchemaAsync(AppDb db, CancellationToken cancellationToken = default)
    {
        if (db.Database.CurrentTransaction is not null) throw new InvalidOperationException("Matching geography schema setup requires no application transaction.");
        var connection = db.Database.GetDbConnection();
        var opened = connection.State != ConnectionState.Open;
        if (opened) await db.Database.OpenConnectionAsync(cancellationToken);
        var acquired = false;
        var lockName = LockName(connection);
        try
        {
            acquired = Convert.ToInt32(await Scalar(connection, null, "SELECT GET_LOCK(@name,120)", cancellationToken, ("name", lockName))) == 1;
            if (!acquired) throw new InvalidOperationException("Could not acquire the matching geography schema lock.");
            // Canonical IDs are binary. Legacy city labels need case-insensitive
            // but accent-sensitive lookup so "komló" resolves to Komló without
            // merging it with Kömlő. Other labels retain the old text collation.
            var collation = Convert.ToString(await Scalar(connection, null,
                "SELECT COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='SearchLocations' AND COLUMN_NAME='LocationId'", cancellationToken));
            if (string.IsNullOrEmpty(collation)) collation = "utf8mb4_0900_ai_ci";
            if (!collation.StartsWith("utf8mb4_", StringComparison.Ordinal) || collation.Any(character => !char.IsAsciiLetterOrDigit(character) && character != '_'))
                throw new InvalidOperationException("The location key collation is not supported.");
            await Execute(connection, null, $"""
                CREATE TABLE IF NOT EXISTS `MatchingLocationAreas` (
                    `Id` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE {IdentityCollation} NOT NULL PRIMARY KEY,
                    `City` VARCHAR(128) CHARACTER SET utf8mb4 COLLATE {CityLabelCollation} NOT NULL,
                    `District` VARCHAR(8) NULL,
                    `Kind` VARCHAR(16) NOT NULL,
                    `West` DOUBLE NOT NULL, `South` DOUBLE NOT NULL,
                    `East` DOUBLE NOT NULL, `North` DOUBLE NOT NULL,
                    `Boundary` GEOMETRY NOT NULL SRID 4326,
                    KEY `IX_MatchingLocationAreas_City` (`City`,`Kind`),
                    SPATIAL INDEX `SX_MatchingLocationAreas_Boundary` (`Boundary`)
                ) ENGINE=InnoDB CHARACTER SET utf8mb4 COLLATE {collation}
                """, cancellationToken);
            await Execute(connection, null, $"""
                CREATE TABLE IF NOT EXISTS `MatchingLocationMembers` (
                    `SelectionId` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE {IdentityCollation} NOT NULL,
                    `AreaId` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE {IdentityCollation} NOT NULL,
                    PRIMARY KEY (`SelectionId`,`AreaId`),
                    KEY `IX_MatchingLocationMembers_AreaId_SelectionId` (`AreaId`,`SelectionId`)
                ) ENGINE=InnoDB CHARACTER SET utf8mb4 COLLATE {collation}
                """, cancellationToken);
            await RepairIdentityCollations(connection, cancellationToken);
            await Execute(connection, null, """
                CREATE TABLE IF NOT EXISTS `__OtthonraMatchingGeography` (
                    `Id` TINYINT NOT NULL PRIMARY KEY,
                    `Version` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `AreaCount` INT NOT NULL,
                    `MemberCount` INT NOT NULL,
                    `ImportedAt` DATETIME(6) NOT NULL,
                    `PointsVersion` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL
                ) ENGINE=InnoDB
                """, cancellationToken);
        }
        finally
        {
            try { if (acquired) await Scalar(connection, null, "SELECT RELEASE_LOCK(@name)", CancellationToken.None, ("name", lockName)); }
            finally { if (opened) await db.Database.CloseConnectionAsync(); }
        }
    }

    /// <summary>Preserve rows while repairing a previous accent-insensitive native schema.</summary>
    private static async Task RepairIdentityCollations(DbConnection connection, CancellationToken cancellationToken)
    {
        var needsRepair = Convert.ToInt32(await Scalar(connection, null, """
            SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE()
              AND ((TABLE_NAME='MatchingLocationAreas' AND COLUMN_NAME='Id')
                OR (TABLE_NAME='MatchingLocationMembers' AND COLUMN_NAME IN ('SelectionId','AreaId')))
              AND COLLATION_NAME<>@collation
            """, cancellationToken, ("collation", IdentityCollation))) > 0;
        async Task<bool> HasForeignKey() => Convert.ToInt32(await Scalar(connection, null, """
            SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
            WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='MatchingLocationMembers'
              AND CONSTRAINT_NAME='FK_MatchingLocationMembers_Area' AND CONSTRAINT_TYPE='FOREIGN KEY'
            """, cancellationToken)) > 0;
        if (needsRepair)
        {
            if (await HasForeignKey()) await Execute(connection, null,
                "ALTER TABLE `MatchingLocationMembers` DROP FOREIGN KEY `FK_MatchingLocationMembers_Area`", cancellationToken);
            await Execute(connection, null, $"ALTER TABLE `MatchingLocationAreas` MODIFY `Id` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE {IdentityCollation} NOT NULL", cancellationToken);
            await Execute(connection, null, $"""
                ALTER TABLE `MatchingLocationMembers`
                    MODIFY `SelectionId` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE {IdentityCollation} NOT NULL,
                    MODIFY `AreaId` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE {IdentityCollation} NOT NULL
                """, cancellationToken);
        }
        // An interrupted ALTER can leave the FK absent even after every column
        // was changed. Restore it on every retry, without disabling FK checks.
        if (!await HasForeignKey()) await Execute(connection, null, """
            ALTER TABLE `MatchingLocationMembers` ADD CONSTRAINT `FK_MatchingLocationMembers_Area`
                FOREIGN KEY (`AreaId`) REFERENCES `MatchingLocationAreas` (`Id`) ON DELETE CASCADE
            """, cancellationToken);
        var cityCollation = Convert.ToString(await Scalar(connection, null, """
            SELECT COLLATION_NAME FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='MatchingLocationAreas' AND COLUMN_NAME='City'
            """, cancellationToken));
        if (cityCollation != CityLabelCollation)
            await Execute(connection, null, $"ALTER TABLE `MatchingLocationAreas` MODIFY `City` VARCHAR(128) CHARACTER SET utf8mb4 COLLATE {CityLabelCollation} NOT NULL", cancellationToken);
    }

    /// <summary>Run after the original neighborhood dataset has been imported.</summary>
    public static async Task InitializeAsync(AppDb db, CancellationToken cancellationToken = default)
    {
        if (db.Database.CurrentTransaction is not null) throw new InvalidOperationException("Matching geography initialization requires no application transaction.");
        ValidateMunicipalityResource();
        var members = BuildMembers();
        var version = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Policy + "|" + NeighborhoodCatalog.DatasetVersion + "|"
            + NeighborhoodCatalog.ExpectedMunicipalitiesSha256 + "|" + JsonSerializer.Serialize(members.Select(row => new { row.Selection, row.Area }))))).ToLowerInvariant();
        var connection = db.Database.GetDbConnection();
        var opened = connection.State != ConnectionState.Open;
        if (opened) await db.Database.OpenConnectionAsync(cancellationToken);
        var acquired = false;
        var lockName = LockName(connection);
        try
        {
            acquired = Convert.ToInt32(await Scalar(connection, null, "SELECT GET_LOCK(@name,120)", cancellationToken, ("name", lockName))) == 1;
            if (!acquired) throw new InvalidOperationException("Could not acquire the matching geography import lock.");
            var current = Convert.ToString(await Scalar(connection, null, "SELECT `Version` FROM `__OtthonraMatchingGeography` WHERE `Id`=1", cancellationToken));
            if (current != version)
            {
                await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
                await Execute(connection, transaction, "DELETE FROM `MatchingLocationMembers`", cancellationToken);
                await Execute(connection, transaction, "DELETE FROM `MatchingLocationAreas` WHERE `Kind`<>'neighborhood'", cancellationToken);
                await ImportMunicipalities(connection, transaction, cancellationToken);
                foreach (var district in LocationCatalog.All.Where(location => location.Kind == "district").OrderBy(location => location.Id, StringComparer.Ordinal))
                {
                    var neighborhood = NeighborhoodCatalog.All.Single(area => area.City == "Budapest" && area.Name == district.District + " kerület");
                    await Execute(connection, transaction, """
                        INSERT INTO `MatchingLocationAreas` (`Id`,`City`,`District`,`Kind`,`West`,`South`,`East`,`North`,`Boundary`)
                        SELECT @id,@city,@district,'district',`West`,`South`,`East`,`North`,`Boundary`
                        FROM `MatchingLocationAreas` WHERE `Id`=@source
                        """, cancellationToken, ("id", district.Id), ("city", district.City), ("district", district.District!), ("source", neighborhood.Id));
                }
                await ImportMembers(connection, transaction, members, cancellationToken);
                await VerifyCounts(connection, transaction, members.Count, cancellationToken);
                await Execute(connection, transaction, """
                    INSERT INTO `__OtthonraMatchingGeography` (`Id`,`Version`,`AreaCount`,`MemberCount`,`ImportedAt`)
                    VALUES (1,@version,@count,@members,UTC_TIMESTAMP(6))
                    ON DUPLICATE KEY UPDATE `Version`=VALUES(`Version`),`AreaCount`=VALUES(`AreaCount`),
                        `MemberCount`=VALUES(`MemberCount`),`ImportedAt`=VALUES(`ImportedAt`)
                    """, cancellationToken, ("version", version), ("count", ExpectedAreaCount), ("members", members.Count));
                await transaction.CommitAsync(cancellationToken);
            }
            else await VerifyCounts(connection, null, members.Count, cancellationToken);

            // A schema contract marker only: points are now mandatory, mapped
            // directly on Properties and need no startup synchronization pass.
            await Execute(connection, null, "UPDATE `__OtthonraMatchingGeography` SET `PointsVersion`=@version WHERE `Id`=1", cancellationToken, ("version", PointPolicy));
        }
        finally
        {
            try { if (acquired) await Scalar(connection, null, "SELECT RELEASE_LOCK(@name)", CancellationToken.None, ("name", lockName)); }
            finally { if (opened) await db.Database.CloseConnectionAsync(); }
        }
    }

    /// <summary>Canonical polygon IDs; streets deliberately do not get a proximity anchor.</summary>
    public static string[] SelectedAreaIds(SearchRequest search)
    {
        var locations = LocationCatalog.ForSearch(search);
        return locations.SelectMany(location => location.Kind == "street" ? Array.Empty<string>()
            : location.Kind == "area" ? MatchingRanking.Prepare(new SearchRequest { LocationIdsJson = JsonSerializer.Serialize(new[] { location.Id }) })
                .Cities.Select(city => "city:" + city)
            : new[] { location.Id }).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
    }

    /// <summary>Compatibility entry point; mapped Properties.Position is saved by EF itself.</summary>
    public static Task<int> SaveAsync(AppDb db, Func<Task<int>> save, CancellationToken cancellationToken) => save();

    private static bool ValidPoint(double? latitude, double? longitude) => latitude is { } lat && longitude is { } lon
        && double.IsFinite(lat) && double.IsFinite(lon) && lat is >= -90 and <= 90 && lon is > -180 and <= 180;

    private static List<(string Selection, string Area)> BuildMembers()
    {
        var members = new HashSet<(string Selection, string Area)>();
        foreach (var location in LocationCatalog.All)
            if (location.Kind is "city" or "district" or "neighborhood") members.Add((location.Id, location.Id));
            else if (location.Kind == "area")
                foreach (var city in MatchingRanking.Prepare(new SearchRequest { LocationIdsJson = JsonSerializer.Serialize(new[] { location.Id }) }).Cities)
                    members.Add((location.Id, "city:" + city));
        return members.OrderBy(row => row.Selection, StringComparer.Ordinal).ThenBy(row => row.Area, StringComparer.Ordinal).ToList();
    }

    private static void ValidateMunicipalityResource()
    {
        using var stream = typeof(MatchingGeography).Assembly.GetManifestResourceStream(MunicipalityResource)
            ?? throw new InvalidOperationException("The original municipality boundary resource is missing.");
        var hash = Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
        if (hash != NeighborhoodCatalog.ExpectedMunicipalitiesSha256)
            throw new InvalidOperationException("The original municipality boundary resource has the wrong source fingerprint.");
    }

    private static async Task ImportMunicipalities(DbConnection connection, DbTransaction transaction, CancellationToken cancellationToken)
    {
        using var resource = typeof(MatchingGeography).Assembly.GetManifestResourceStream(MunicipalityResource)!;
        using var stream = new GZipStream(resource, CompressionMode.Decompress);
        using var document = await JsonDocument.ParseAsync(stream, new JsonDocumentOptions { MaxDepth = 32 }, cancellationToken);
        var selected = new Dictionary<string, (double Footprint, JsonElement Geometry)>(StringComparer.Ordinal);
        foreach (var feature in document.RootElement.GetProperty("features").EnumerateArray())
        {
            var id = feature.GetProperty("properties").GetProperty("municipalityId").GetString()!;
            if (LocationCatalog.Get(id) is not { Kind: "city" }) throw new InvalidOperationException("An original municipality has no canonical search identity.");
            var geometry = feature.GetProperty("geometry");
            var footprint = Footprint(geometry);
            // Same deterministic duplicate policy as the existing municipality
            // map catalogue; retain one unmodified source geometry, never merge
            // a land-use alternative into a synthetic municipal boundary.
            if (!selected.TryGetValue(id, out var previous) || footprint > previous.Footprint)
                selected[id] = (footprint, geometry);
        }
        if (selected.Count != 3155) throw new InvalidOperationException("The original municipality boundary resource is incomplete.");
        var batch = new List<AreaRow>(); var bytes = 0;
        foreach (var (id, value) in selected.OrderBy(row => row.Key, StringComparer.Ordinal))
        {
            var row = Row(LocationCatalog.Get(id)!, value.Geometry);
            var size = Encoding.UTF8.GetByteCount(row.Geometry!);
            if (size > BatchBytes) throw new InvalidOperationException("A municipality boundary exceeds the bounded import payload.");
            if (batch.Count > 0 && (batch.Count >= BatchRows || bytes + size > BatchBytes))
            { await ImportBatch(connection, transaction, batch, cancellationToken); batch.Clear(); bytes = 0; }
            batch.Add(row); bytes += size;
        }
        if (batch.Count > 0) await ImportBatch(connection, transaction, batch, cancellationToken);
    }

    internal static async Task ImportNeighborhoods(DbConnection connection, DbTransaction transaction, CancellationToken cancellationToken)
    {
        using var stream = NeighborhoodCatalog.OpenRuntimeStream();
        var header = false; var seen = new HashSet<string>(StringComparer.Ordinal); var batch = new List<AreaRow>(); var bytes = 0;
        await foreach (var element in JsonSerializer.DeserializeAsyncEnumerable<JsonElement>(stream, cancellationToken: cancellationToken))
        {
            if (!header) { NeighborhoodCatalog.ValidateHeader(element); header = true; continue; }
            var id = element.GetProperty("id").GetString()!;
            var location = LocationCatalog.Get(id);
            if (location is not { Kind: "neighborhood" } || !seen.Add(id)) throw new InvalidOperationException("A neighborhood matching identity is invalid or repeated.");
            var row = Row(location, element.GetProperty("geometry"));
            var size = Encoding.UTF8.GetByteCount(row.Geometry);
            if (size > BatchBytes) throw new InvalidOperationException("A neighborhood boundary exceeds the bounded import payload.");
            if (batch.Count > 0 && (batch.Count >= BatchRows || bytes + size > BatchBytes))
            { await ImportBatch(connection, transaction, batch, cancellationToken); batch.Clear(); bytes = 0; }
            batch.Add(row); bytes += size;
        }
        if (batch.Count > 0) await ImportBatch(connection, transaction, batch, cancellationToken);
        if (!header || seen.Count != NeighborhoodCatalog.ExpectedCount) throw new InvalidOperationException("The matching neighborhood dataset is incomplete.");
    }

    private static AreaRow Row(Location location, JsonElement geometry)
    {
        var west = double.PositiveInfinity; var south = double.PositiveInfinity;
        var east = double.NegativeInfinity; var north = double.NegativeInfinity;
        var longestEdgeUpperKm = 0d;
        foreach (var polygon in Polygons(geometry))
        foreach (var ring in polygon.EnumerateArray())
        {
            double? previousLongitude = null; double previousLatitude = 0;
            foreach (var coordinate in ring.EnumerateArray())
            {
                var longitude = coordinate[0].GetDouble(); var latitude = coordinate[1].GetDouble();
                if (!ValidPoint(latitude, longitude)) throw new InvalidOperationException("A matching boundary contains an invalid coordinate.");
                west = Math.Min(west, longitude); south = Math.Min(south, latitude);
                east = Math.Max(east, longitude); north = Math.Max(north, latitude);
                if (previousLongitude.HasValue)
                    longestEdgeUpperKm = Math.Max(longestEdgeUpperKm, 111.7 * (Math.Abs(latitude - previousLatitude) + Math.Abs(longitude - previousLongitude.Value)));
                previousLongitude = longitude; previousLatitude = latitude;
            }
        }
        if (!double.IsFinite(west) || east <= west || north <= south) throw new InvalidOperationException("A matching boundary is empty or degenerate.");
        // Geographic polygon edges are geodesics, whose latitude extrema can
        // lie between vertices. A vertex-only envelope is not a safe pruning
        // bound. The shortest edge is no longer than a meridian+parallel route
        // (111.7 km per degree upper bound on WGS84). Every point on it is at
        // most half that edge length from an endpoint. Conservative latitude
        // and longitude margins cover that whole edge without changing it.
        var latitudeMargin = longestEdgeUpperKm / 220d + 1e-9;
        var maximumLatitude = Math.Max(Math.Abs(south), Math.Abs(north)) + latitudeMargin;
        var longitudeMargin = maximumLatitude >= 89d ? 180d : latitudeMargin / Math.Cos(maximumLatitude * Math.PI / 180d);
        west = Math.Max(-180d, west - longitudeMargin); east = Math.Min(180d, east + longitudeMargin);
        south = Math.Max(-90d, south - latitudeMargin); north = Math.Min(90d, north + latitudeMargin);
        return new(location, west, south, east, north, geometry.GetRawText());
    }

    private static IEnumerable<JsonElement> Polygons(JsonElement geometry) => geometry.GetProperty("type").GetString() switch
    {
        "Polygon" => new[] { geometry.GetProperty("coordinates") },
        "MultiPolygon" => geometry.GetProperty("coordinates").EnumerateArray().ToArray(),
        _ => throw new InvalidOperationException("A matching boundary must be polygonal.")
    };

    private static double Footprint(JsonElement geometry)
    {
        var total = 0d;
        foreach (var polygon in Polygons(geometry))
        {
            var outer = true;
            foreach (var ring in polygon.EnumerateArray())
            {
                var points = ring.EnumerateArray().ToArray(); var sum = 0d;
                for (var index = 1; index < points.Length; index++)
                    sum += points[index - 1][0].GetDouble() * points[index][1].GetDouble() - points[index][0].GetDouble() * points[index - 1][1].GetDouble();
                total += (outer ? 1 : -1) * Math.Abs(sum); outer = false;
            }
        }
        if (total <= 0) throw new InvalidOperationException("A municipality boundary has no positive footprint.");
        return total;
    }

    private static async Task ImportBatch(DbConnection connection, DbTransaction transaction, List<AreaRow> batch, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandTimeout = 120;
        var rows = new List<string>();
        for (var index = 0; index < batch.Count; index++)
        {
            var row = batch[index]; var suffix = index.ToString(CultureInfo.InvariantCulture);
            foreach (var (name, value) in new (string, object)[] { ("id", row.Location.Id), ("city", row.Location.City),
                ("district", (object?)row.Location.District ?? DBNull.Value), ("kind", row.Location.Kind),
                ("west", row.West), ("south", row.South), ("east", row.East), ("north", row.North) }) Parameter(command, name + suffix, value);
            Parameter(command, "geometry" + suffix, row.Geometry);
            rows.Add($"(@id{suffix},@city{suffix},@district{suffix},@kind{suffix},@west{suffix},@south{suffix},@east{suffix},@north{suffix},ST_GeomFromGeoJSON(@geometry{suffix},1,4326))");
        }
        command.CommandText = "INSERT INTO `MatchingLocationAreas` (`Id`,`City`,`District`,`Kind`,`West`,`South`,`East`,`North`,`Boundary`) VALUES "
            + string.Join(',', rows)
            + " ON DUPLICATE KEY UPDATE `City`=VALUES(`City`),`District`=VALUES(`District`),`Kind`=VALUES(`Kind`),`West`=VALUES(`West`),`South`=VALUES(`South`),`East`=VALUES(`East`),`North`=VALUES(`North`),`Boundary`=VALUES(`Boundary`)";
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task ImportMembers(DbConnection connection, DbTransaction transaction, List<(string Selection, string Area)> members, CancellationToken cancellationToken)
    {
        foreach (var batch in members.Chunk(100))
        {
            await using var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandTimeout = 120;
            var values = new List<string>();
            for (var index = 0; index < batch.Length; index++)
            { Parameter(command, "selection" + index, batch[index].Selection); Parameter(command, "area" + index, batch[index].Area); values.Add($"(@selection{index},@area{index})"); }
            command.CommandText = "INSERT INTO `MatchingLocationMembers` (`SelectionId`,`AreaId`) VALUES " + string.Join(',', values);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }
    }

    private static async Task VerifyCounts(DbConnection connection, DbTransaction? transaction, int members, CancellationToken cancellationToken)
    {
        if (Convert.ToInt32(await Scalar(connection, transaction, "SELECT COUNT(*) FROM `MatchingLocationAreas`", cancellationToken)) != ExpectedAreaCount
            || Convert.ToInt32(await Scalar(connection, transaction, "SELECT COUNT(*) FROM `MatchingLocationMembers`", cancellationToken)) != members)
            throw new InvalidOperationException("The indexed matching geography dataset is incomplete.");
    }

    private static string LockName(DbConnection connection) => "otthonra-matching-geo-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(connection.Database)))[..24];
    private static void Parameter(DbCommand command, string name, object value)
    { var parameter = command.CreateParameter(); parameter.ParameterName = "@" + name; parameter.Value = value; command.Parameters.Add(parameter); }
    private static async Task<object?> Scalar(DbConnection connection, DbTransaction? transaction, string sql, CancellationToken cancellationToken, params (string Name, object Value)[] parameters)
    {
        await using var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandTimeout = 150; command.CommandText = sql;
        foreach (var (name, value) in parameters) Parameter(command, name, value);
        return await command.ExecuteScalarAsync(cancellationToken);
    }
    private static async Task Execute(DbConnection connection, DbTransaction? transaction, string sql, CancellationToken cancellationToken, params (string Name, object Value)[] parameters)
    {
        await using var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandTimeout = 150; command.CommandText = sql;
        foreach (var (name, value) in parameters) Parameter(command, name, value);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
