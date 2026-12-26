using System.Data;
using System.Data.Common;
using System.Numerics;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Otthonra.Api;

/// <summary>Private, append-only evidence about a pair, not proof of ownership or a transitive identity group.</summary>
public sealed class PropertyDuplicateLink
{
    public Guid OriginalPropertyId { get; set; }
    public Guid DuplicatePropertyId { get; set; }
    public DateTime DetectedAt { get; set; }
    public string Kind { get; set; } = "suspected";
    public string EvidenceJson { get; set; } = "{}";
    public int AlgorithmVersion { get; set; }
}

/// <summary>A transaction-scoped publication mutex, held only while reading and inserting private evidence.</summary>
public sealed class PropertyDuplicateMutex
{
    public int Id { get; set; }
}

public sealed class PropertyDuplicateBackfill
{
    public int Id { get; set; } = 1;
    public int AlgorithmVersion { get; set; }
    public string LastPropertyId { get; set; } = "";
    public DateTime? CompletedAt { get; set; }
}

public sealed record DuplicatePropertyFacts(Guid Id, DateTime CreatedAt, string? StreetId, string HouseNumber,
    string Type, decimal Area, decimal Rooms, decimal? Floor, bool FloorIsUpperRange, decimal? LotArea,
    string Condition, string Building, int? ConstructionYear, int? BuildingFloors, bool? IsAttic, string LandType = "", string LandPosition = "", string LandZone = "", string CommercialType = "")
{
    public string ConstructionAge => ConstructionYears.Category(ConstructionYear);
}

public sealed record DuplicatePhotoFingerprint(ulong DifferenceHash, ulong AverageHash, int Width, int Height);

public sealed record PropertyDuplicateEvidence(string Kind, bool SameAddress, bool SameType, bool SimilarArea,
    bool SimilarRooms, bool SameFloor, bool ConflictingFloor, int MatchingPhotos, int AdditionalAgreements);

/// <summary>
/// Runs on publication/material edits and once in deployment initialization, never in discovery queries.
/// Private similarity edges are monotonic: later edits, photo removal, and archive do not erase them.
/// </summary>
public static class PropertyDuplicates
{
    public const int Version = 1;
    public const int CandidatePageSize = 128;
    public const int MaximumDifferenceHashDistance = 3;
    public const int MaximumAverageHashDistance = 6;
    private const int FingerprintVersion = 1;

    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<PropertyDuplicateLink>().ToTable("PropertyDuplicateLinks");
        builder.Entity<PropertyDuplicateLink>().HasKey(row => new { row.OriginalPropertyId, row.DuplicatePropertyId });
        builder.Entity<PropertyDuplicateLink>().HasIndex(row => row.DuplicatePropertyId);
        builder.Entity<PropertyDuplicateLink>().HasOne<Property>().WithMany()
            .HasForeignKey(row => row.OriginalPropertyId).OnDelete(DeleteBehavior.Restrict);
        builder.Entity<PropertyDuplicateLink>().HasOne<Property>().WithMany()
            .HasForeignKey(row => row.DuplicatePropertyId).OnDelete(DeleteBehavior.Restrict);
        builder.Entity<PropertyDuplicateLink>().ToTable(table => table.HasCheckConstraint(
            "CK_PropertyDuplicateLinks_DifferentProperties", "`OriginalPropertyId` <> `DuplicatePropertyId`"));
        builder.Entity<PropertyDuplicateMutex>().ToTable("PropertyDuplicateMutex");
        builder.Entity<PropertyDuplicateMutex>().HasKey(row => row.Id);
        builder.Entity<PropertyDuplicateMutex>().Property(row => row.Id).ValueGeneratedNever();
        builder.Entity<PropertyDuplicateMutex>().HasData(new PropertyDuplicateMutex { Id = 1 });
        builder.Entity<PropertyDuplicateBackfill>().ToTable("PropertyDuplicateBackfill");
        builder.Entity<PropertyDuplicateBackfill>().HasKey(row => row.Id);
        builder.Entity<PropertyDuplicateBackfill>().Property(row => row.Id).ValueGeneratedNever();
        builder.Entity<Property>().HasIndex(row => new { row.StreetId, row.HouseNumber, row.Id })
            .HasDatabaseName("IX_Properties_DuplicateAddress");
    }

    public static void ConfigureLengths(ModelBuilder builder)
    {
        builder.Entity<PropertyDuplicateLink>().Property(row => row.Kind).HasMaxLength(20);
        builder.Entity<PropertyDuplicateLink>().Property(row => row.EvidenceJson).HasColumnType("longtext");
        builder.Entity<PropertyDuplicateBackfill>().Property(row => row.LastPropertyId).HasMaxLength(36)
            .UseCollation("ascii_bin").HasCharSet("ascii");
    }

    public static DuplicatePropertyFacts Facts(Property property) => new(property.Id, property.CreatedAt,
        property.StreetId, property.NoPostalAddress ? "" : PropertyGeocodingAddress.NormalizeHouseNumber(property.HouseNumber), property.Type,
        property.Area, property.Rooms, property.Floor, property.FloorIsUpperRange, property.LotArea,
        property.Condition, property.Building, property.ConstructionYear, property.BuildingFloors, property.IsAttic, property.LandType, property.LandPosition, property.LandZone, property.CommercialType);

    public static (Guid Original, Guid Duplicate) OrderedPair(DuplicatePropertyFacts left, DuplicatePropertyFacts right)
    {
        var comparison = left.CreatedAt.CompareTo(right.CreatedAt);
        if (comparison == 0) comparison = string.CompareOrdinal(left.Id.ToString("D"), right.Id.ToString("D"));
        return comparison <= 0 ? (left.Id, right.Id) : (right.Id, left.Id);
    }

    public static bool SimilarPhoto(DuplicatePhotoFingerprint left, DuplicatePhotoFingerprint right)
    {
        if (left.Width <= 0 || left.Height <= 0 || right.Width <= 0 || right.Height <= 0) return false;
        var aspect = (double)left.Width * right.Height / ((double)left.Height * right.Width);
        return aspect is >= (1d / 1.1d) and <= 1.1d
            && BitOperations.PopCount(left.DifferenceHash ^ right.DifferenceHash) <= MaximumDifferenceHashDistance
            && BitOperations.PopCount(left.AverageHash ^ right.AverageHash) <= MaximumAverageHashDistance;
    }

    public static int MatchingPhotos(IReadOnlyList<DuplicatePhotoFingerprint> first, IReadOnlyList<DuplicatePhotoFingerprint> second)
    {
        // Repeating/reordering the same photograph is not additional evidence.
        // Collapse small edits within each album before a one-to-one bipartite match.
        static DuplicatePhotoFingerprint[] DistinctScenes(IReadOnlyList<DuplicatePhotoFingerprint> input)
        {
            var result = new List<DuplicatePhotoFingerprint>();
            foreach (var photo in input)
                if (!result.Any(previous => SimilarPhoto(previous, photo))) result.Add(photo);
            return result.ToArray();
        }
        var left = DistinctScenes(first); var right = DistinctScenes(second);
        if (left.Length == 0 || right.Length == 0) return 0;
        var assigned = Enumerable.Repeat(-1, right.Length).ToArray();
        bool Assign(int index, bool[] visited)
        {
            for (var candidate = 0; candidate < right.Length; candidate++)
            {
                if (visited[candidate] || !SimilarPhoto(left[index], right[candidate])) continue;
                visited[candidate] = true;
                if (assigned[candidate] < 0 || Assign(assigned[candidate], visited))
                { assigned[candidate] = index; return true; }
            }
            return false;
        }
        var count = 0;
        for (var index = 0; index < left.Length; index++) if (Assign(index, new bool[right.Length])) count++;
        return count;
    }

    public static PropertyDuplicateEvidence? Compare(DuplicatePropertyFacts left, DuplicatePropertyFacts right,
        IReadOnlyList<DuplicatePhotoFingerprint> leftPhotos, IReadOnlyList<DuplicatePhotoFingerprint> rightPhotos)
    {
        if (left.Id == right.Id) return null;
        var sameAddress = !string.IsNullOrEmpty(left.StreetId) && left.StreetId == right.StreetId
            && left.HouseNumber == right.HouseNumber;
        var sameType = Rules.Normalize(left.Type) == Rules.Normalize(right.Type);
        var area = Close(left.Area, right.Area, .10m);
        var rooms = sameType && !CommercialAttributes.UsesRooms(left.Type)
            || left.Rooms > 0 && right.Rooms > 0 && Math.Abs(left.Rooms - right.Rooms) <= .5m;
        var exactFloors = left.Floor.HasValue && right.Floor.HasValue && !left.FloorIsUpperRange && !right.FloorIsUpperRange;
        var sameFloor = exactFloors && left.Floor == right.Floor;
        var conflictingFloor = exactFloors && left.Floor != right.Floor;
        var matchingPhotos = MatchingPhotos(leftPhotos, rightPhotos);
        var additional = SameKnown(left.Condition, right.Condition) + SameKnown(left.Building, right.Building)
            + SameKnown(left.ConstructionAge, right.ConstructionAge)
            + (left.BuildingFloors.HasValue && left.BuildingFloors == right.BuildingFloors ? 1 : 0)
            + (left.IsAttic.HasValue && left.IsAttic == right.IsAttic ? 1 : 0)
            + (CommercialAttributes.IsCommercial(left.Type) && sameType ? SameKnown(left.CommercialType, right.CommercialType) : 0)
            + (LandAttributes.IsLand(left.Type) && sameType ? SameKnown(left.LandType, right.LandType) + SameKnown(left.LandPosition, right.LandPosition) + SameKnown(left.LandZone, right.LandZone) : 0);
        var flatOrCommercial = Rules.Normalize(left.Type) is "LAKAS" or "UZLETHELYISEG";
        var compatibleLot = !left.LotArea.HasValue || !right.LotArea.HasValue || Close(left.LotArea.Value, right.LotArea.Value, .10m);
        // An address alone identifies a building, not a flat. Same-building flats
        // need precise equal floors and closely agreeing dimensions; ambiguity is
        // deliberately recorded as suspected, never as ownership proof.
        var parameterEvidence = sameAddress && sameType && area && rooms && !conflictingFloor
            && (flatOrCommercial ? sameFloor : compatibleLot);
        var imageEvidence = matchingPhotos >= 2 || matchingPhotos == 1 && sameAddress && sameType && area && rooms;
        if (!parameterEvidence && !imageEvidence) return null;
        var strong = sameAddress && sameType && area && rooms && !conflictingFloor && matchingPhotos >= 2;
        return new(strong ? "strong" : "suspected", sameAddress, sameType, area, rooms, sameFloor,
            conflictingFloor, matchingPhotos, additional);
    }

    private static bool Close(decimal first, decimal second, decimal relative) => first > 0 && second > 0
        && Math.Abs(first - second) <= Math.Max(first, second) * relative;
    private static int SameKnown(string first, string second) => !string.IsNullOrWhiteSpace(first)
        && Rules.Normalize(first) == Rules.Normalize(second) ? 1 : 0;

    /// <summary>Caller has saved/bound the property in a ReadCommitted transaction. Do not lock another owner's property.</summary>
    public static async Task<int> DetectAsync(AppDb db, Property property, DateTime now, CancellationToken cancellationToken = default)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Duplicate detection requires the property's publication transaction.");
        await AcquireAsync(db, cancellationToken);
        return await DetectCoreAsync(db, Facts(property), now, cancellationToken);
    }

    /// <summary>
    /// Acquire before locking/writing any property row, otherwise an evidence FK
    /// could wait on a property whose writer is itself waiting on this mutex.
    /// Held until the publication transaction commits/rolls back.
    /// </summary>
    public static async Task AcquireAsync(AppDb db, CancellationToken ct = default)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Duplicate publication locking requires a transaction.");
        await using var command = Command(db, "SELECT `Id` FROM `PropertyDuplicateMutex` WHERE `Id`=1 FOR UPDATE");
        var value = await command.ExecuteScalarAsync(ct);
        if (value is null || value is DBNull) throw new InvalidOperationException("The private property duplicate mutex has not been initialized.");
    }

    private static async Task<int> DetectCoreAsync(AppDb db, DuplicatePropertyFacts property, DateTime now, CancellationToken ct)
    {
        var ownPhotos = await PhotosAsync(db, [property.Id], ct);
        var photos = ownPhotos.GetValueOrDefault(property.Id) ?? [];
        var inserted = 0;
        if (!string.IsNullOrEmpty(property.StreetId))
        {
            var addressParameters = new Dictionary<string, object> { ["@street"] = property.StreetId, ["@house"] = property.HouseNumber };
            inserted += await CheckCandidatesAsync(db, property, photos, now,
                "SELECT `Id` FROM `Properties` WHERE `StreetId`=@street AND `HouseNumber`=@house AND `Id`>@cursor AND `Id`<>@current ORDER BY `Id` LIMIT " + CandidatePageSize,
                addressParameters, ct);
        }
        // Four independent indexed searches. A dHash at Hamming distance<=3
        // necessarily retains one of its four16-bit bands. Each query has its
        // own bounded keyset page; no all-country candidate set is materialized.
        for (var band = 0; band < 4 && photos.Count > 0; band++)
        {
            var values = photos.Select(photo => (ushort)(photo.DifferenceHash >> (band * 16))).Distinct().ToArray();
            var parameters = values.Select((value, index) => (Key: "@band" + index, Value: (object)value))
                .ToDictionary(item => item.Key, item => item.Value);
            var slots = string.Join(",", parameters.Keys);
            inserted += await CheckCandidatesAsync(db, property, photos, now,
                "SELECT DISTINCT `PropertyId` FROM `PropertyPhotoAssets` WHERE `FingerprintVersion`=1 AND `FingerprintBand" + band
                + "` IN (" + slots + ") AND `PropertyId`>@cursor AND `PropertyId`<>@current AND `Status`='ready' ORDER BY `PropertyId` LIMIT " + CandidatePageSize,
                parameters, ct);
        }
        return inserted;
    }

    private static async Task<int> CheckCandidatesAsync(AppDb db, DuplicatePropertyFacts property,
        IReadOnlyList<DuplicatePhotoFingerprint> photos, DateTime now, string query, IReadOnlyDictionary<string, object> parameters, CancellationToken ct)
    {
        var cursor = ""; var inserted = 0;
        while (true)
        {
            var ids = await ReadIdsAsync(db, query, parameters, cursor, property.Id, ct);
            if (ids.Length == 0) break;
            var candidates = await FactsQuery(db, ids).ToListAsync(ct);
            var candidatePhotos = await PhotosAsync(db, ids, ct);
            foreach (var candidate in candidates)
            {
                var evidence = Compare(property, candidate, photos, candidatePhotos.GetValueOrDefault(candidate.Id) ?? []);
                if (evidence is null) continue;
                var pair = OrderedPair(property, candidate);
                // Preserve the first timestamp, classification and evidence even
                // when a later edit no longer resembles the other advertisement.
                inserted += await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO `PropertyDuplicateLinks` (`OriginalPropertyId`,`DuplicatePropertyId`,`DetectedAt`,`Kind`,`EvidenceJson`,`AlgorithmVersion`) SELECT {pair.Original},{pair.Duplicate},{now},{evidence.Kind},{JsonSerializer.Serialize(evidence)},{Version} WHERE NOT EXISTS (SELECT 1 FROM `PropertyDuplicateLinks` WHERE `OriginalPropertyId`={pair.Original} AND `DuplicatePropertyId`={pair.Duplicate})", ct);
            }
            cursor = ids[^1].ToString("D");
            if (ids.Length < CandidatePageSize) break;
        }
        return inserted;
    }

    private static IQueryable<DuplicatePropertyFacts> FactsQuery(AppDb db, Guid[] ids) => db.Properties.AsNoTracking().IgnoreAutoIncludes()
        .Where(property => ids.Contains(property.Id)).Select(property =>
        new DuplicatePropertyFacts(property.Id, property.CreatedAt, property.StreetId, property.HouseNumber, property.Type,
            property.Area, property.Rooms, property.Floor, property.FloorIsUpperRange, property.LotArea,
            property.Condition, property.Building, property.ConstructionYear, property.BuildingFloors, property.IsAttic, property.LandType, property.LandPosition, property.LandZone, property.CommercialType));

    private static async Task<Dictionary<Guid, List<DuplicatePhotoFingerprint>>> PhotosAsync(AppDb db, Guid[] propertyIds, CancellationToken ct)
    {
        var rows = await db.PropertyPhotoAssets.AsNoTracking().Where(asset => asset.PropertyId.HasValue
            && propertyIds.Contains(asset.PropertyId.Value) && asset.Status == "ready" && asset.FingerprintVersion == FingerprintVersion
            && asset.DifferenceHash.HasValue && asset.AverageHash.HasValue)
            .Select(asset => new { Id = asset.PropertyId!.Value, Hash = asset.DifferenceHash!.Value,
                Average = asset.AverageHash!.Value, asset.Width, asset.Height }).ToListAsync(ct);
        return rows.GroupBy(row => row.Id).ToDictionary(group => group.Key,
            group => group.Select(row => new DuplicatePhotoFingerprint(row.Hash, row.Average, row.Width, row.Height)).ToList());
    }

    private static DbCommand Command(AppDb db, string sql)
    {
        var command = db.Database.GetDbConnection().CreateCommand();
        command.CommandText = sql; command.CommandTimeout = 30;
        command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
        return command;
    }
    private static void Parameter(DbCommand command, string name, object value)
    { var parameter = command.CreateParameter(); parameter.ParameterName = name; parameter.Value = value; command.Parameters.Add(parameter); }

    private static async Task<Guid[]> ReadIdsAsync(AppDb db, string query, IReadOnlyDictionary<string, object> parameters,
        string cursor, Guid current, CancellationToken ct)
    {
        await using var command = Command(db, query);
        foreach (var parameter in parameters) Parameter(command, parameter.Key, parameter.Value);
        Parameter(command, "@cursor", cursor); Parameter(command, "@current", current.ToString("D"));
        var result = new List<Guid>(CandidatePageSize);
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct)) result.Add(reader.GetGuid(0));
        return result.ToArray();
    }

    /// <summary>Deployment-only; existing remote image URLs are never fetched. Each page commits independently.</summary>
    public static async Task<int> BackfillAsync(AppDb db, DateTime now, CancellationToken cancellationToken = default)
    {
        if (db.Database.CurrentTransaction is not null)
            throw new InvalidOperationException("Duplicate backfill owns bounded page transactions.");
        var count = 0;
        while (true)
        {
            await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            await AcquireAsync(db, cancellationToken);
            var checkpoint = await db.Set<PropertyDuplicateBackfill>().AsNoTracking().SingleOrDefaultAsync(row => row.Id == 1, cancellationToken);
            if (checkpoint?.AlgorithmVersion == Version && checkpoint.CompletedAt.HasValue)
            { await transaction.CommitAsync(cancellationToken); return count; }
            var cursor = checkpoint?.AlgorithmVersion == Version ? checkpoint.LastPropertyId : "";
            var ids = await ReadIdsAsync(db, "SELECT `Id` FROM `Properties` WHERE `Id`>@cursor AND `Id`<>@current ORDER BY `Id` LIMIT " + CandidatePageSize,
                new Dictionary<string, object>(), cursor, Guid.Empty, cancellationToken);
            var properties = await FactsQuery(db, ids).ToListAsync(cancellationToken);
            foreach (var property in properties) count += await DetectCoreAsync(db, property, now, cancellationToken);
            var last = ids.Length == 0 ? cursor : ids[^1].ToString("D");
            DateTime? completed = ids.Length < CandidatePageSize ? now : null;
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO `PropertyDuplicateBackfill` (`Id`,`AlgorithmVersion`,`LastPropertyId`,`CompletedAt`) VALUES (1,{Version},{last},{completed}) ON DUPLICATE KEY UPDATE `AlgorithmVersion`=VALUES(`AlgorithmVersion`),`LastPropertyId`=VALUES(`LastPropertyId`),`CompletedAt`=VALUES(`CompletedAt`)", cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            if (ids.Length < CandidatePageSize) break;
        }
        return count;
    }
}
