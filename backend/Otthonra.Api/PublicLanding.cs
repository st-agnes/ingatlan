using System.Data;
using System.Data.Common;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Otthonra.Api;

public sealed record LandingSearchTeaser(string Key, string Title, string Type, string[] Locations,
    decimal? MinPrice, decimal? MaxPrice, decimal? MinArea, decimal? MaxArea, decimal? MinRooms,
    decimal? MaxRooms, string OwnerAccountType, string OwnerFirstName = "", LandingSearchPrefill? Prefill = null, string SourceKey = "")
{
    public string Href => "#listing/search/" + SourceKey;
}

public sealed record LandingPropertyTeaser(string Key, string Title, string Type, string Location,
    decimal Price, decimal Area, int? WholeRooms, int? HalfRooms, decimal Rooms, decimal? LotArea,
    string OwnerAccountType, string OwnerFirstName = "", LandingPropertyPrefill? Prefill = null, string SourceKey = "", string Image = "")
{
    public string Href => "#listing/property/" + SourceKey;
    [System.Text.Json.Serialization.JsonIgnore]
    public DateTime? ImageExpiresAt { get; init; }
}
public sealed record PublicLandingResponse(IReadOnlyList<LandingRegion> Regions, LandingRegion? Region,
    string Scope, LandingSearchTeaser[] Searches, LandingPropertyTeaser[] Properties);
public sealed record PublicLandingBatchResponse(string Kind, LandingRegion? Region, string Scope,
    object[] Items, string? NextCursor, bool HasMore);

public static class PublicLanding
{
    public static IServiceCollection AddPublicLanding(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddSingleton<PublicLandingCache>();
        services.AddSingleton(provider => new PublicLandingCursor(configuration["Jwt:Key"]
            ?? (provider.GetRequiredService<IHostEnvironment>().IsDevelopment()
                ? "otthonra-development-only-signing-key-change-before-production"
                : throw new InvalidOperationException("The public listing cursor requires the configured signing key."))));
        return services;
    }

    public static IEndpointRouteBuilder MapPublicLanding(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/public/landing", async (string? region, AppDb db, PublicLandingCache cache, CancellationToken cancellationToken) =>
        {
            var selected = ParseRegion(region);
            var snapshot = await cache.GetAsync(db, cancellationToken);
            return Results.Ok(snapshot.Response(selected));
        }).AllowAnonymous();
        endpoints.MapGet("/api/public/landing/batch", async (string? kind, string? region, string? cursor, int? limit,
            AppDb db, PublicLandingCache cache, PublicLandingCursor cursors, CancellationToken cancellationToken) =>
        {
            var selected = ParseRegion(region);
            var position = cursors.Read(cursor, PublicLandingCursor.Kind(kind), selected?.Id, DateTime.UtcNow);
            return Results.Ok(await cache.BatchAsync(db, selected, position, PublicLandingCursor.Limit(limit), cursors, cancellationToken));
        }).AllowAnonymous();
        return endpoints;
    }

    public static LandingRegion? ParseRegion(string? region)
    {
        if (string.IsNullOrWhiteSpace(region)) return null;
        return RegionCatalog.Get(region.Trim()) ?? throw new ApiException(400, "Ismeretlen régió. Válassz a régiók listájából.");
    }

    // Only sanitized ad titles, given names and opaque source keys are public;
    // Contacts, raw source IDs and hidden addresses stay private.
    public static string SourceKey(string kind, Guid id) => kind + "-" + Convert.ToHexString(
        SHA256.HashData(Encoding.UTF8.GetBytes($"otthonra:landing-source:v1:{kind}:{id:N}"))).ToLowerInvariant();
    public static string SafeType(string? type) => Rules.Normalize(type ?? "") switch
    {
        "LAKAS" => "Lakás", "HAZ" => "Ház", "TELEK" => "Telek", "NYARALO" => "Nyaraló",
        "IRODA" => "Iroda", "UZLETHELYISEG" => "Üzlethelyiség", "GARAZS" => "Garázs",
        "EGYEB" => "Egyéb", _ => "Ingatlan"
    };
    private static string SearchTitle(string type) => type switch
    {
        "Lakás" => "Lakást keres", "Ház" => "Házat keres", "Telek" => "Telket keres",
        "Nyaraló" => "Nyaralót keres", "Iroda" => "Irodát keres", "Üzlethelyiség" => "Üzlethelyiséget keres",
        "Garázs" => "Garázst keres", _ => "Ingatlant keres"
    };
    private static decimal? SafeBound(decimal? value) => value >= 0 ? value : null;

    public static (LandingSearchTeaser Teaser, string[] Regions)? SearchTeaser(SearchRequest search, string? accountType, string? ownerName = null, string? ownerGivenName = null, bool includePaused = false)
    {
        if (search.Archived || search.Paused && !includePaused) return null;
        Location[] locations;
        try { locations = LocationCatalog.ForSearch(search); }
        catch (JsonException) { return null; }
        if (locations.Length == 0) return null;
        var type = SafeType(search.Type);
        return (new LandingSearchTeaser("", PublicListings.Title(search.Title, SearchTitle(type)), type,
            locations.Select(location => location.Label).ToArray(), SafeBound(search.MinPrice), SafeBound(SearchBudgets.PublicMaximum(search)),
            SafeBound(search.MinArea), SafeBound(search.MaxArea), CommercialAttributes.UsesRooms(type) ? SafeBound(search.MinRooms) : null, CommercialAttributes.UsesRooms(type) ? SafeBound(search.MaxRooms) : null,
            AccountTypes.PublicType(accountType), ownerGivenName is null ? PublicProfile.FirstName(ownerName) : PublicProfile.GivenName(ownerGivenName), LandingPrefill.Search(search, locations),
            SourceKey("search", search.Id)), RegionCatalog.ForLocations(locations));
    }

    public static (LandingPropertyTeaser Teaser, string[] Regions)? PropertyTeaser(Property property, string? accountType, string? ownerName = null, string? ownerGivenName = null, bool includePaused = false)
    {
        if (property.Archived || property.Paused && !includePaused || property.Price <= 0 || property.Area <= 0 || property.Rooms < 0) return null;
        // A declared unknown identity must not become a public listing through
        // the legacy city fallback. Blank old IDs retain that compatibility.
        if (!string.IsNullOrWhiteSpace(property.LocationId) && LocationCatalog.Get(property.LocationId) is null) return null;
        var location = LocationCatalog.ForProperty(property);
        if (location is null) return null;
        var type = SafeType(property.Type);
        var rooms = Rules.RoomCounts(property);
        var image = PropertyPhotoTerms.VisibleImages(property).FirstOrDefault() ?? "";
        var imageExpiry = PropertyPhotoTerms.Read(property).FirstOrDefault(slot => slot.Url is not null && slot.Url == image)?.ExpiresAt;
        return (new LandingPropertyTeaser("", PublicListings.Title(property.Title, "Eladó " + type.ToLowerInvariant()), type, location.Label,
            property.Price, property.Area, rooms.WholeRooms >= 0 ? rooms.WholeRooms : null,
            rooms.HalfRooms >= 0 ? rooms.HalfRooms : null, property.Rooms,
            type == "Ház" ? SafeBound(property.LotArea) : null, AccountTypes.PublicType(accountType), ownerGivenName is null ? PublicProfile.FirstName(ownerName) : PublicProfile.GivenName(ownerGivenName),
            LandingPrefill.Property(property, location), SourceKey("property", property.Id), image) {
                ImageExpiresAt = imageExpiry
            },
            RegionCatalog.ForLocation(location));
    }
}

/// <summary>Stores bounded candidate pools; every response independently selects a diverse sample.</summary>
public sealed class PublicLandingSnapshot
{
    private sealed class Content(Random random)
    {
        public object Gate { get; } = new();
        public LandingCandidatePool<LandingSearchTeaser> Searches { get; } = new(random);
        public LandingCandidatePool<LandingPropertyTeaser> Properties { get; } = new(random);
    }
    private readonly Dictionary<string, Content> contents;
    public DateTime? PhotoDeadline { get; private set; }

    public PublicLandingSnapshot(Random? random = null)
    {
        random ??= Random.Shared;
        contents = RegionCatalog.All.Select(region => region.Id).Prepend("")
            .ToDictionary(id => id, _ => new Content(new Random(random.Next())), StringComparer.Ordinal);
    }

    public void Add(SearchRequest search, string? accountType, string? ownerName = null, string? ownerGivenName = null)
    {
        if (PublicLanding.SearchTeaser(search, accountType, ownerName, ownerGivenName) is not { } item) return;
        var candidate = new LandingCandidate<LandingSearchTeaser>(search.Id, item.Teaser, LandingTraits.From(item.Teaser));
        foreach (var id in item.Regions.Prepend(""))
        {
            var content = contents[id];
            lock (content.Gate) content.Searches.Add(candidate);
        }
    }
    public void Add(Property property, string? accountType, string? ownerName = null, string? ownerGivenName = null)
    {
        if (PublicLanding.PropertyTeaser(property, accountType, ownerName, ownerGivenName) is not { } item) return;
        if (PropertyPhotoTerms.NextExpiry(property) is { } deadline && (PhotoDeadline is null || deadline < PhotoDeadline)) PhotoDeadline = deadline;
        var candidate = new LandingCandidate<LandingPropertyTeaser>(property.Id, item.Teaser, LandingTraits.From(item.Teaser));
        foreach (var id in item.Regions.Prepend(""))
        {
            var content = contents[id];
            lock (content.Gate) content.Properties.Add(candidate);
        }
    }
    public PublicLandingResponse Response(LandingRegion? region)
    {
        var content = contents[region?.Id ?? ""];
        lock (content.Gate)
        {
            var searches = content.Searches.Select(16).Select((candidate, index) => candidate.Value with {
                Key = "search-" + (index + 1), Locations = candidate.Value.Locations.ToArray(),
                Prefill = LandingPrefill.Clone(candidate.Value.Prefill)
            }).ToArray();
            var properties = content.Properties.Select(16).Select((candidate, index) => candidate.Value with {
                Key = "property-" + (index + 1), Prefill = LandingPrefill.Clone(candidate.Value.Prefill),
                Image = candidate.Value.ImageExpiresAt <= DateTime.UtcNow ? "" : candidate.Value.Image
            }).ToArray();
            return new(RegionCatalog.All, region, region is null ? "national" : "region", searches, properties);
        }
    }
}

public sealed class PublicLandingCache
{
    private sealed record Cached(DateTime ExpiresAt, PublicLandingSnapshot Snapshot);
    private readonly SemaphoreSlim gate = new(1, 1);
    private Cached? cached;

    public async Task<PublicLandingSnapshot> GetAsync(AppDb db, CancellationToken cancellationToken)
    {
        var previous = Volatile.Read(ref cached);
        if (previous is not null && previous.ExpiresAt > DateTime.UtcNow) return previous.Snapshot;
        await gate.WaitAsync(cancellationToken);
        try
        {
            previous = cached;
            if (previous is not null && previous.ExpiresAt > DateTime.UtcNow) return previous.Snapshot;
            var snapshot = new PublicLandingSnapshot();
            await ReadSnapshotAsync(db, snapshot, cancellationToken);
            Volatile.Write(ref cached, new Cached(snapshot.PhotoDeadline is { } deadline && deadline < DateTime.UtcNow.AddSeconds(60) ? deadline : DateTime.UtcNow.AddSeconds(60), snapshot));
            return snapshot;
        }
        finally { gate.Release(); }
    }

    // Correlated aggregates use each relationship table's parent-first primary
    // key. They produce one scalar row per listing, so the reader can stream
    // without EF split-query buffers, parent duplication, offset scans or N+1
    // round trips. All candidates remain eligible for the bounded reservoirs.
    private const string SearchProjectionSql = """
        SELECT s.`Id`,s.`City`,s.`DistrictsJson`,s.`Type`,s.`MinPrice`,
            COALESCE(s.`PublicMaxPrice`,s.`MaxPrice`) AS `MaxPrice`,
            s.`MinArea`,s.`MaxArea`,s.`MinRooms`,s.`MaxRooms`,s.`ConditionsJson`,
            s.`BuildingsJson`,s.`ConstructionAgesJson`,s.`ViewsJson`,s.`CeilingHeight`,
            s.`FloorsJson`,s.`HeatingTypesJson`,s.`Balcony`,s.`Elevator`,
            s.`ExcludeTopFloor`,s.`ExcludeGroundFloorAndBelow`,s.`AirConditioning`,
            s.`CommercialTypesJson`,s.`LandTypesJson`,s.`LandPositionsJson`,s.`LandZonesJson`,s.`MinBuildability`,s.`MinBuildingHeight`,
            s.`LandElectricityOptionsJson`,s.`LandWaterOptionsJson`,s.`LandGasOptionsJson`,s.`LandSewerOptionsJson`,
            s.`PrivateGarden`,s.`AtticPreference`,s.`HigherFloorWithElevator`,s.`MinEnergyRating`,s.`MoveIn`,s.`Financing`,s.`Title`,
            u.`FirstName`,u.`AccountType`,
            COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id',l.`LocationId`,'order',l.`SortOrder`))
                FROM `SearchLocations` l WHERE l.`SearchRequestId`=s.`Id`),JSON_ARRAY()) AS `LocationRows`
        FROM `SearchRequests` s JOIN `Users` u ON u.`Id`=s.`OwnerId`
        WHERE s.`Archived`=0 AND s.`Paused`=0 ORDER BY s.`CreatedAt` DESC,s.`Id` DESC
        """;

    private const string PropertyProjectionSql = """
        SELECT p.`Id`,p.`City`,p.`District`,p.`LocationId`,p.`Type`,p.`Price`,p.`Area`,
            p.`Rooms`,p.`WholeRooms`,p.`HalfRooms`,p.`LotArea`,p.`Condition`,p.`Building`,
            p.`ConstructionYear`,p.`ConstructionYearExact`,p.`View`,p.`CeilingHeight`,p.`Floor`,p.`FloorIsUpperRange`,
            p.`BuildingFloors`,p.`AirConditioning`,p.`PrivateGarden`,p.`HeatingType`,
            p.`Balcony`,p.`Elevator`,p.`Title`,p.`ImagesJson`,p.`PhotoSlotsJson`,p.`IsAttic`,
            p.`CommercialType`,p.`LandType`,p.`LandPosition`,p.`LandZone`,p.`MaxBuildability`,p.`MaxBuildingHeight`,
            p.`LandElectricity`,p.`LandWater`,p.`LandGas`,p.`LandSewer`,
            p.`EnergyRating`,p.`EnergyRatingScheme`,u.`FirstName`,u.`AccountType`,
            COALESCE((SELECT JSON_ARRAYAGG(n.`NeighborhoodId`) FROM `PropertyNeighborhoods` n
                WHERE n.`PropertyId`=p.`Id`),JSON_ARRAY()) AS `NeighborhoodIdsJson`
        FROM `Properties` p JOIN `Users` u ON u.`Id`=p.`OwnerId`
        WHERE p.`Archived`=0 AND p.`Paused`=0 ORDER BY p.`CreatedAt` DESC,p.`Id` DESC
        """;

    // The existing unique public-key index provides an already mixed, stable
    // stream. Limit the inner key window BEFORE joins/projections: a sparse
    // county or many archived rows must never turn a page into a full scan.
    public const int BatchWindowSize = 256;
    public const int BatchMaximumScanned = 2048;
    private static string BatchProjectionSql(string kind)
    {
        var (table, alias, projection) = kind == "property"
            ? ("Properties", "p", PropertyProjectionSql) : ("SearchRequests", "s", SearchProjectionSql);
        var boundary = projection.IndexOf($"FROM `{table}` {alias} JOIN `Users`", StringComparison.Ordinal);
        var columns = projection["SELECT ".Length..boundary];
        return $"""
            SELECT page.`BatchKey`,{alias}.`Archived` AS `RowArchived`,{alias}.`Paused` AS `RowPaused`,{alias}.`CreatedAt` AS `RowCreatedAt`,
                u.`Id` AS `HasOwner`,{columns}
            FROM (SELECT `Id`,`PublicListingKey` AS `BatchKey`
                FROM `{table}` FORCE INDEX (`IX_{table}_PublicListingKey`)
                WHERE `PublicListingKey` IS NOT NULL AND `PublicListingKey`>@after
                ORDER BY `PublicListingKey` LIMIT @take) page
            JOIN `{table}` {alias} ON {alias}.`Id`=page.`Id`
            LEFT JOIN `Users` u ON u.`Id`={alias}.`OwnerId`
            ORDER BY page.`BatchKey`
            """;
    }

    public async Task<PublicLandingBatchResponse> BatchAsync(AppDb db, LandingRegion? region,
        PublicLandingPosition position, int limit, PublicLandingCursor cursors, CancellationToken cancellationToken)
    {
        var connection = db.Database.GetDbConnection();
        var opened = connection.State != ConnectionState.Open;
        if (opened) await db.Database.OpenConnectionAsync(cancellationToken);
        var items = new List<object>(limit);
        var after = position.After;
        var scanned = 0;
        var hasMore = true;
        try
        {
            while (items.Count < limit && scanned < BatchMaximumScanned && hasMore)
            {
                await using var command = connection.CreateCommand();
                command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
                command.CommandTimeout = 10;
                command.CommandText = BatchProjectionSql(position.Kind);
                var bookmark = command.CreateParameter(); bookmark.ParameterName = "@after"; bookmark.Value = after;
                command.Parameters.Add(bookmark);
                var take = command.CreateParameter(); take.ParameterName = "@take"; take.Value = BatchWindowSize + 1;
                command.Parameters.Add(take);
                await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                var available = await reader.ReadAsync(cancellationToken);
                var window = 0;
                while (available && window < BatchWindowSize && items.Count < limit)
                {
                    // Advancing over every examined key also makes an empty
                    // regional/invalid window resumable with constant state.
                    after = Text(reader, "BatchKey"); window++; scanned++;
                    if (!Flag(reader, "RowArchived") && !Flag(reader, "RowPaused") && !reader.IsDBNull(reader.GetOrdinal("HasOwner"))
                        && reader.GetDateTime(reader.GetOrdinal("RowCreatedAt")) <= position.Snapshot)
                    {
                        if (position.Kind == "property")
                        {
                            var row = PublicLanding.PropertyTeaser(ReadProperty(reader), Text(reader, "AccountType"), ownerGivenName: Text(reader, "FirstName"));
                            if (row is { } property && property.Teaser.SourceKey == after
                                && (region is null || property.Regions.Contains(region.Id, StringComparer.Ordinal)))
                                items.Add(property.Teaser with { Key = "property-" + (items.Count + 1) });
                        }
                        else
                        {
                            var row = PublicLanding.SearchTeaser(ReadSearch(reader), Text(reader, "AccountType"), ownerGivenName: Text(reader, "FirstName"));
                            if (row is { } search && search.Teaser.SourceKey == after
                                && (region is null || search.Regions.Contains(region.Id, StringComparer.Ordinal)))
                                items.Add(search.Teaser with { Key = "search-" + (items.Count + 1) });
                        }
                    }
                    // This is a lookahead only. Its key is deliberately not
                    // committed to the cursor, so the next page includes it.
                    available = await reader.ReadAsync(cancellationToken);
                }
                hasMore = available;
            }
        }
        finally { if (opened) await db.Database.CloseConnectionAsync(); }
        var ordered = position.Kind == "property"
            ? PublicLandingBatches.OrderProperties(items.Cast<LandingPropertyTeaser>().ToArray()).Cast<object>().ToArray()
            : PublicLandingBatches.OrderSearches(items.Cast<LandingSearchTeaser>().ToArray()).Cast<object>().ToArray();
        return new(position.Kind, region, region is null ? "national" : "region", ordered,
            hasMore ? cursors.Encode(position with { After = after }) : null, hasMore);
    }

    private static async Task ReadSnapshotAsync(AppDb db, PublicLandingSnapshot snapshot, CancellationToken cancellationToken)
    {
        var connection = db.Database.GetDbConnection();
        var opened = connection.State != ConnectionState.Open;
        if (opened) await db.Database.OpenConnectionAsync(cancellationToken);
        try
        {
            await using (var command = connection.CreateCommand())
            {
                command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
                command.CommandTimeout = 30;
                command.CommandText = SearchProjectionSql;
                await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                {
                    var search = ReadSearch(reader);
                    snapshot.Add(search, Text(reader, "AccountType"), ownerGivenName: Text(reader, "FirstName"));
                }
            }
            await using (var command = connection.CreateCommand())
            {
                command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
                command.CommandTimeout = 30;
                command.CommandText = PropertyProjectionSql;
                await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                    snapshot.Add(ReadProperty(reader), Text(reader, "AccountType"), ownerGivenName: Text(reader, "FirstName"));
            }
        }
        finally { if (opened) await db.Database.CloseConnectionAsync(); }
    }

    private static SearchRequest ReadSearch(DbDataReader reader)
    {
        // JSON_ARRAYAGG does not guarantee element order. Carry the
        // stored ordinal explicitly instead of relying on it or on
        // GROUP_CONCAT's length-limited string aggregation.
        using var locations = JsonDocument.Parse(Text(reader, "LocationRows"));
        var search = new SearchRequest {
            Id = reader.GetGuid(reader.GetOrdinal("Id")), City = Text(reader, "City"),
            DistrictsJson = Text(reader, "DistrictsJson"), Type = Text(reader, "Type"),
            MinPrice = Number(reader, "MinPrice"), MaxPrice = Number(reader, "MaxPrice"),
            MinArea = Number(reader, "MinArea"), MaxArea = Number(reader, "MaxArea"),
            MinRooms = Number(reader, "MinRooms"), MaxRooms = Number(reader, "MaxRooms"),
            CommercialTypesJson = Text(reader, "CommercialTypesJson"), LandTypesJson = Text(reader, "LandTypesJson"), LandPositionsJson = Text(reader, "LandPositionsJson"), LandZonesJson = Text(reader, "LandZonesJson"),
            MinBuildability = Number(reader, "MinBuildability"), MinBuildingHeight = Number(reader, "MinBuildingHeight"),
            LandElectricityOptionsJson = Text(reader, "LandElectricityOptionsJson"), LandWaterOptionsJson = Text(reader, "LandWaterOptionsJson"),
            LandGasOptionsJson = Text(reader, "LandGasOptionsJson"), LandSewerOptionsJson = Text(reader, "LandSewerOptionsJson"),
            ConditionsJson = Text(reader, "ConditionsJson"), BuildingsJson = Text(reader, "BuildingsJson"),
            ConstructionAgesJson = Text(reader, "ConstructionAgesJson"), ViewsJson = Text(reader, "ViewsJson"),
            CeilingHeight = Text(reader, "CeilingHeight"), FloorsJson = Text(reader, "FloorsJson"),
            HeatingTypesJson = Text(reader, "HeatingTypesJson"), Balcony = Flag(reader, "Balcony"),
            Elevator = Flag(reader, "Elevator"), ExcludeTopFloor = Flag(reader, "ExcludeTopFloor"),
            ExcludeGroundFloorAndBelow = Flag(reader, "ExcludeGroundFloorAndBelow"),
            AirConditioning = Flag(reader, "AirConditioning"), PrivateGarden = Flag(reader, "PrivateGarden"),
            AtticPreference = Text(reader, "AtticPreference"), HigherFloorWithElevator = Flag(reader, "HigherFloorWithElevator"), MinEnergyRating = Text(reader, "MinEnergyRating"),
            MoveIn = Text(reader, "MoveIn"), Financing = Text(reader, "Financing"),
            Title = Text(reader, "Title")
        };
        search.LocationSelections = locations.RootElement.EnumerateArray().Select(row => new SearchLocation {
            SearchRequestId = search.Id, LocationId = row.GetProperty("id").GetString()!,
            SortOrder = row.GetProperty("order").GetInt32()
        }).ToList();
        return search;
    }

    private static Property ReadProperty(DbDataReader reader) => new Property {
        Id = reader.GetGuid(reader.GetOrdinal("Id")), City = Text(reader, "City"),
        District = Text(reader, "District"), LocationId = Text(reader, "LocationId"), Type = Text(reader, "Type"),
        Price = Number(reader, "Price")!.Value, Area = Number(reader, "Area")!.Value,
        Rooms = Number(reader, "Rooms")!.Value, WholeRooms = Integer(reader, "WholeRooms"),
        HalfRooms = Integer(reader, "HalfRooms"), LotArea = Number(reader, "LotArea"),
        CommercialType = Text(reader, "CommercialType"), LandType = Text(reader, "LandType"), LandPosition = Text(reader, "LandPosition"), LandZone = Text(reader, "LandZone"),
        MaxBuildability = Number(reader, "MaxBuildability"), MaxBuildingHeight = Number(reader, "MaxBuildingHeight"),
        LandElectricity = Text(reader, "LandElectricity"), LandWater = Text(reader, "LandWater"), LandGas = Text(reader, "LandGas"), LandSewer = Text(reader, "LandSewer"),
        Condition = Text(reader, "Condition"), Building = Text(reader, "Building"),
        ConstructionYear = Integer(reader, "ConstructionYear"), ConstructionYearExact = Flag(reader, "ConstructionYearExact"), View = Text(reader, "View"),
        CeilingHeight = Text(reader, "CeilingHeight"), Floor = Number(reader, "Floor"),
        FloorIsUpperRange = Flag(reader, "FloorIsUpperRange"), BuildingFloors = Integer(reader, "BuildingFloors"),
        AirConditioning = NullableFlag(reader, "AirConditioning"), PrivateGarden = NullableFlag(reader, "PrivateGarden"),
        HeatingType = Text(reader, "HeatingType"), Balcony = NullableFlag(reader, "Balcony"),
        Elevator = Flag(reader, "Elevator"), Title = Text(reader, "Title"), ImagesJson = Text(reader, "ImagesJson"), PhotoSlotsJson = Text(reader, "PhotoSlotsJson"),
        IsAttic = NullableFlag(reader, "IsAttic"), EnergyRating = Text(reader, "EnergyRating"),
        EnergyRatingScheme = Text(reader, "EnergyRatingScheme"), NeighborhoodIdsJson = Text(reader, "NeighborhoodIdsJson")
    };

    private static string Text(DbDataReader reader, string name)
    {
        var index = reader.GetOrdinal(name);
        return reader.IsDBNull(index) ? "" : reader.GetString(index);
    }
    private static decimal? Number(DbDataReader reader, string name)
    {
        var index = reader.GetOrdinal(name);
        return reader.IsDBNull(index) ? null : reader.GetDecimal(index);
    }
    private static int? Integer(DbDataReader reader, string name)
    {
        var index = reader.GetOrdinal(name);
        return reader.IsDBNull(index) ? null : reader.GetInt32(index);
    }
    private static bool? NullableFlag(DbDataReader reader, string name)
    {
        var index = reader.GetOrdinal(name);
        return reader.IsDBNull(index) ? null : reader.GetBoolean(index);
    }
    private static bool Flag(DbDataReader reader, string name) => NullableFlag(reader, name) == true;

}

/// <summary>Stateless, signed continuation state containing public keys only.</summary>
public sealed record PublicLandingPosition(int Version, string Kind, string Region, DateTime Snapshot, string After);

public sealed class PublicLandingCursor
{
    private const string Purpose = "otthonra:public-landing-batch:v1:";
    private readonly byte[] key;
    public PublicLandingCursor(string signingKey)
    {
        if (signingKey.Length < 32) throw new ArgumentException("The signing key must contain at least 32 characters.", nameof(signingKey));
        key = Encoding.UTF8.GetBytes(signingKey);
    }
    public static string Kind(string? kind) => kind is "property" or "search" ? kind
        : throw new ApiException(400, "Válassz ingatlant vagy keresést a lapozáshoz.");
    public static int Limit(int? limit) => limit is null ? 24 : limit is >= 1 and <= 48 ? limit.Value
        : throw new ApiException(400, "Egyszerre legalább 1, legfeljebb 48 hirdetést kérhetsz.");
    private static bool ValidKey(string value, string kind) => value.Length == kind.Length + 65
        && value.StartsWith(kind + "-", StringComparison.Ordinal)
        && value.AsSpan(kind.Length + 1).IndexOfAnyExcept("0123456789abcdef") < 0;
    private static string EncodePart(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    private static byte[] DecodePart(string value)
    {
        if (value.Length == 0 || value.Any(character => !char.IsAsciiLetterOrDigit(character) && character is not ('-' or '_')))
            throw new FormatException();
        var encoded = value.Replace('-', '+').Replace('_', '/');
        return Convert.FromBase64String(encoded.PadRight((encoded.Length + 3) / 4 * 4, '='));
    }
    private byte[] Signature(string payload) => HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(Purpose + payload));
    public string Encode(PublicLandingPosition position)
    {
        var payload = EncodePart(JsonSerializer.SerializeToUtf8Bytes(position));
        return payload + "." + EncodePart(Signature(payload));
    }
    public PublicLandingPosition Read(string? value, string kind, string? region, DateTime now)
    {
        kind = Kind(kind); region ??= "";
        if (value is null) return new(1, kind, region, DateTime.SpecifyKind(now, DateTimeKind.Utc), "");
        if (value.Length is < 1 or > 1024) throw Invalid();
        PublicLandingPosition? position;
        try
        {
            var parts = value.Split('.');
            if (parts.Length != 2 || !CryptographicOperations.FixedTimeEquals(Signature(parts[0]), DecodePart(parts[1]))) throw Invalid();
            position = JsonSerializer.Deserialize<PublicLandingPosition>(DecodePart(parts[0]), new JsonSerializerOptions { MaxDepth = 4 });
        }
        catch (Exception error) when (error is JsonException or FormatException or ArgumentException) { throw Invalid(); }
        if (position is null || position.Version != 1 || position.Kind != kind || position.Region != region
            || position.Snapshot.Kind != DateTimeKind.Utc || position.Snapshot > now.AddMinutes(1)
            || position.Snapshot < now.AddDays(-1) || !ValidKey(position.After ?? "", kind)) throw Invalid();
        return position;
    }
    private static ApiException Invalid() => new(400, "Érvénytelen vagy lejárt lapozási azonosító. Nyisd meg újra a hirdetéseket.");
}

public static class PublicLandingBatches
{
    public static LandingPropertyTeaser[] OrderProperties(IEnumerable<LandingPropertyTeaser> rows) =>
        LandingCandidatePool<LandingPropertyTeaser>.OrderBatch(rows.Select(row => new LandingCandidate<LandingPropertyTeaser>(
            Guid.Empty, row, LandingTraits.From(row)))).ToArray();
    public static LandingSearchTeaser[] OrderSearches(IEnumerable<LandingSearchTeaser> rows) =>
        LandingCandidatePool<LandingSearchTeaser>.OrderBatch(rows.Select(row => new LandingCandidate<LandingSearchTeaser>(
            Guid.Empty, row, LandingTraits.From(row)))).ToArray();
}
