using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Otthonra.Api;

/// <summary>
/// Request-relative matching stays in MySQL: only the selected IDs and small
/// ranking values cross the database boundary. No candidate-side Take precedes
/// evaluation, and an exact-only query never evaluates geographic distances.
/// </summary>
public static class RecommendationSql
{
    private static readonly double[] NearbyWindowsKm = [5d, 20d, 80d, 320d];
    public sealed record RankedPair(Guid PropertyId, Guid SearchRequestId, int Score, bool IsExact,
        bool LikedYou, decimal ValueForMoney, int Specificity, double DistanceSquared, double LocationDistanceKm);

    public sealed record Query(string Text, IReadOnlyDictionary<string, object?> Parameters);
    public sealed record ReviewAfter(DateTime Snapshot, bool Exact, int Score, bool LikedYou,
        decimal ValueForMoney, int Specificity, Guid PropertyId, Guid SearchRequestId);
    public sealed record OwnedProfileSelection(int Offset = 0, int Limit = 50, string Query = "", bool Summary = false, bool ForDecision = false);
    public sealed record RankedOwnedProfile(Guid Id, int Score, bool IsExact, bool Compatible, bool AlreadyConnected, double? LocationDistanceKm);

    public static Query Build(User user, Property? property = null, SearchRequest? search = null,
        bool exact = true, bool existsOnly = false, string[]? boundingBoxesWkt = null, double? radiusKm = null,
        OwnedProfileSelection? ownedProfiles = null, bool reviewRejected = false,
        IReadOnlyCollection<Guid>? candidateIds = null, Guid? alertSubscriptionId = null, Guid? alertEpoch = null, bool allEligible = false, ReviewAfter? reviewAfter = null, DateTime? reviewSnapshot = null)
    {
        if ((property is null) == (search is null)) throw new ArgumentException("Supply exactly one active entity.");
        if (ownedProfiles is not null) exact = false;
        var buyer = search is not null;
        // Discovery fixes an owned entity; the listing entry fixes the foreign
        // entity instead. Query shape and price perspective are independent.
        var sellerPerspective = ownedProfiles is null ? !buyer : buyer;
        var parameters = new Dictionary<string, object?> {
            ["userId"] = user.Id.ToString("D"), ["activeId"] = (search?.Id ?? property!.Id).ToString("D"),
            ["agent"] = AccountTypes.Agent, ["userIsAgent"] = user.AccountType == AccountTypes.Agent,
            ["minimumScore"] = RecommendationFeed.MinimumScore
        };
        string Array(string name, IEnumerable<string> values)
        {
            parameters[name] = JsonSerializer.Serialize(values.Distinct(StringComparer.Ordinal).ToArray());
            // These are canonical identities, not accent-insensitive labels.
            // Komló and Kömlő must remain different even on an older database
            // whose Properties/SearchLocations columns still use an AI collation.
            return $"SELECT j.`Value` COLLATE utf8mb4_bin FROM JSON_TABLE(@{name}, '$[*]' COLUMNS (`Value` VARCHAR(191) PATH '$')) AS j";
        }
        var activePrepared = buyer ? MatchingRanking.Prepare(search!, sellerPerspective) : null;
        string exactLocation;
        string geography;
        var buyerExactBranches=new List<string>();
        string? sellerExactIds=null;
        if (buyer)
        {
            var prepared = activePrepared!;
            var ids = LocationCatalog.All.Where(location => (location.Kind is "city" or "district")
                && (prepared.Cities.Contains(location.City) || prepared.DistrictIds.Contains(location.Id))).Select(location => location.Id);
            var places = Array("exactPlaces", ids);
            var neighborhoods = Array("exactNeighborhoods", prepared.NeighborhoodIds);
            var streets = Array("exactStreets", prepared.StreetIds);
            exactLocation = $"COALESCE((place.`Id` IN ({places}) OR EXISTS (SELECT 1 FROM `PropertyNeighborhoods` pn WHERE pn.`PropertyId`=p.`Id` AND pn.`NeighborhoodId` IN ({neighborhoods})) OR (NOT p.`HideStreet` AND p.`StreetId` IN ({streets}))),0)";
            parameters["wantedType"]=search!.Type;
            var typeGate=string.IsNullOrEmpty(search.Type)?"":"AND p.`Type`=@wantedType";
            // Each branch can start from an existing location-first index;
            // wrapping the property LocationId in a legacy CASE for every row
            // would otherwise prevent this cheap candidate lookup.
            buyerExactBranches.Add($"SELECT p.`Id` FROM `Properties` p WHERE p.`Archived`=0 AND p.`Paused`=0 {typeGate} AND p.`LocationId` IN ({places})");
            buyerExactBranches.Add($"SELECT pn.`PropertyId` AS `Id` FROM `PropertyNeighborhoods` pn WHERE pn.`NeighborhoodId` IN ({neighborhoods})");
            buyerExactBranches.Add($"SELECT p.`Id` FROM `Properties` p WHERE p.`Archived`=0 AND p.`Paused`=0 {typeGate} AND NOT p.`HideStreet` AND p.`StreetId` IN ({streets})");
            buyerExactBranches.Add($"SELECT p.`Id` FROM `Properties` p JOIN `MatchingLocationAreas` place ON place.`Id`=({PropertyLocationSql()}) COLLATE utf8mb4_bin AND place.`Kind` IN ('city','district') WHERE p.`Archived`=0 AND p.`Paused`=0 {typeGate} AND TRIM(COALESCE(p.`LocationId`,''))='' AND {exactLocation}");
            var targets = Array("targetAreas", MatchingGeography.SelectedAreaIds(search!));
            geography = $"(SELECT MIN(ST_Distance({PointSql}, a.`Boundary`))/1000.0 FROM `MatchingLocationAreas` a WHERE a.`Id` IN ({targets}))";
            parameters["specificity"] = prepared.Specificity;
        }
        else
        {
            var accepted = AcceptedLocations(property!);
            var acceptedSql = Array("acceptedLocations", accepted);
            sellerExactIds=$"SELECT DISTINCT sl.`SearchRequestId` AS `Id` FROM `SearchLocations` sl WHERE sl.`LocationId` IN ({acceptedSql})";
            exactLocation = $"EXISTS (SELECT 1 FROM `SearchLocations` sl WHERE sl.`SearchRequestId`=s.`Id` AND sl.`LocationId` IN ({acceptedSql}))";
            geography = $"(SELECT MIN(ST_Distance({PointSql}, a.`Boundary`))/1000.0 FROM `SearchLocations` gl JOIN `MatchingLocationMembers` lm ON lm.`SelectionId`=gl.`LocationId` COLLATE utf8mb4_bin JOIN `MatchingLocationAreas` a ON a.`Id`=lm.`AreaId` WHERE gl.`SearchRequestId`=s.`Id`)";
        }
        var maxPrice = sellerPerspective ? "COALESCE(s.`PublicMaxPrice`,s.`MaxPrice`)" : "s.`MaxPrice`";
        var house = Equal("s.`Type`", "Ház");
        var flat = Equal("s.`Type`", "Lakás");
        var land = Equal("s.`Type`", "Telek");
        var commercial = Equal("s.`Type`", "Üzlethelyiség");
        var floorKnown = "(p.`Floor` IS NOT NULL AND p.`Floor` BETWEEN -5 AND 200 AND (p.`Floor`=0.5 OR MOD(p.`Floor`,1)=0))";
        var top = "(CASE WHEN p.`Floor`=0.5 AND p.`BuildingFloors`=0 THEN 0.5 ELSE p.`BuildingFloors` END)";
        var belowTop = $"({floorKnown} AND NOT p.`FloorIsUpperRange` AND p.`BuildingFloors` BETWEEN 0 AND 200 AND p.`Floor`<{top})";
        var aboveGround = $"({floorKnown} AND p.`Floor`>0)";
        var floorCount = Count("s.`FloorsJson`", "Floor");
        var floorMinimum = $"COALESCE((SELECT MIN(CASE WHEN f.`Value` BETWEEN 8 AND 11 AND p.`Floor`>=8 THEN 0 ELSE ABS((CASE WHEN f.`Value` BETWEEN 8 AND 11 THEN 8 ELSE f.`Value` END)-p.`Floor`)/5.0 END) FROM JSON_TABLE(COALESCE(s.`FloorsJson`,'[]'),'$[*]' COLUMNS (`Value` DECIMAL(10,2) PATH '$')) f),0)";
        var higherFloor = $"(s.`HigherFloorWithElevator` AND p.`Elevator` AND {floorKnown} AND {floorCount}>0 AND p.`Floor`>(SELECT MAX(CASE WHEN f.`Value` BETWEEN 8 AND 11 THEN 8 ELSE f.`Value` END) FROM JSON_TABLE(COALESCE(s.`FloorsJson`,'[]'),'$[*]' COLUMNS (`Value` DECIMAL(10,2) PATH '$')) f))";
        var numberedFloorLoss = $"CASE WHEN {floorCount}>0 THEN CASE WHEN {higherFloor} THEN 0 WHEN {floorKnown} THEN {floorMinimum} ELSE 1 END WHEN s.`AtticPreference`='only' THEN 1 ELSE 0 END";
        // An attic is an alternative to the selected floors. Exclusion flags
        // still apply to both alternatives and share the same floor weight.
        var floorChoiceLoss = $"CASE WHEN s.`AtticPreference`='only' THEN LEAST(({numberedFloorLoss}),CASE WHEN p.`IsAttic`=1 THEN 0 ELSE 1 END) ELSE ({numberedFloorLoss}) END";
        var floorLoss = $"CASE WHEN {house} THEN 0 ELSE GREATEST({floorChoiceLoss},CASE WHEN s.`ExcludeTopFloor` AND NOT COALESCE({belowTop},0) THEN 1 ELSE 0 END,CASE WHEN s.`ExcludeGroundFloorAndBelow` AND NOT COALESCE({aboveGround},0) THEN 1 ELSE 0 END,CASE WHEN s.`AtticPreference`='exclude' AND COALESCE(p.`IsAttic`,1)<>0 THEN 1 ELSE 0 END) END";
        var condition = Rank("p.`Condition`", PropertyAttributes.Conditions, "Condition");
        var conditionMin = MinimumRank("s.`ConditionsJson`", PropertyAttributes.Conditions, "Condition");
        var energy = Rank("p.`EnergyRating`", PropertyAttributes.EnergyRatings, binary: true);
        var minEnergy = Rank("s.`MinEnergyRating`", PropertyAttributes.EnergyRatings, binary: true);
        var age = ConstructionYears.RankSql();
        var terms = new List<(string Alias, decimal Weight, string Loss)> {
            ("MinPriceLoss",MatchingRanking.MinPriceWeight,Minimum("p.`Price`","s.`MinPrice`")),
            ("MaxPriceLoss",MatchingRanking.MaxPriceWeight,Maximum("p.`Price`",maxPrice)),
            ("MinRoomsLoss",MatchingRanking.MinRoomsWeight,$"CASE WHEN {commercial} THEN 0 ELSE ({Minimum("p.`Rooms`","s.`MinRooms`")}) END"),
            ("MaxRoomsLoss",MatchingRanking.MaxRoomsWeight,$"CASE WHEN {commercial} THEN 0 ELSE ({Maximum("p.`Rooms`","s.`MaxRooms`")}) END"),
            ("MinAreaLoss",MatchingRanking.MinAreaWeight,Minimum("p.`Area`","s.`MinArea`")),
            ("MaxAreaLoss",MatchingRanking.MaxAreaWeight,Maximum("p.`Area`","s.`MaxArea`")),
            ("ConditionLoss",MatchingRanking.ConditionWeight,$"CASE WHEN {Count("s.`ConditionsJson`","Condition")}=0 THEN 0 WHEN {condition}<0 OR {conditionMin}<0 THEN 1 ELSE GREATEST(0,({conditionMin}-{condition})/3.0) END"),
            ("FloorLoss",MatchingRanking.FloorWeight,floorLoss),
            ("ElevatorLoss",MatchingRanking.ElevatorWeight,$"CASE WHEN NOT {house} AND s.`Elevator` AND NOT p.`Elevator` THEN 1 ELSE 0 END"),
            ("BalconyLoss",MatchingRanking.BalconyWeight,$"CASE WHEN NOT {house} AND s.`Balcony` AND COALESCE(p.`Balcony`,0)<>1 THEN 1 ELSE 0 END"),
            ("AirConditioningLoss",MatchingRanking.AirConditioningWeight,"CASE WHEN s.`AirConditioning` AND COALESCE(p.`AirConditioning`,0)<>1 THEN 1 ELSE 0 END"),
            ("PrivateGardenLoss",MatchingRanking.PrivateGardenWeight,$"CASE WHEN {flat} AND s.`PrivateGarden` AND COALESCE(p.`PrivateGarden`,0)<>1 THEN 1 ELSE 0 END"),
            ("BuildingLoss",MatchingRanking.BuildingWeight,CategoryLoss("p.`Building`","s.`BuildingsJson`",PropertyAttributes.Buildings)),
            ("HeatingLoss",MatchingRanking.HeatingWeight,CategoryLoss("p.`HeatingType`","s.`HeatingTypesJson`",PropertyAttributes.HeatingTypes,"Heating")),
            ("EnergyLoss",MatchingRanking.EnergyWeight,$"CASE WHEN s.`MinEnergyRating`='' THEN 0 WHEN p.`EnergyRatingScheme`<>'2023' OR {energy}<0 OR {minEnergy}<0 THEN 1 ELSE GREATEST(0,({minEnergy}-{energy})/11.0) END"),
            ("AgeLoss",MatchingRanking.AgeWeight,$"CASE WHEN {Count("s.`ConstructionAgesJson`")}=0 THEN 0 WHEN {age}<0 THEN 1 ELSE COALESCE((SELECT MIN(ABS({Rank("j.`Value`",PropertyAttributes.ConstructionAges)}-{age})/4.0) FROM {Items("s.`ConstructionAgesJson`")} j),1) END"),
            ("CeilingLoss",MatchingRanking.CeilingWeight,$"CASE WHEN TRIM(s.`CeilingHeight`)='' THEN 0 WHEN {Canonical("p.`CeilingHeight`",PropertyAttributes.CeilingHeights)}<>'' AND {Canonical("p.`CeilingHeight`",PropertyAttributes.CeilingHeights)}={Canonical("s.`CeilingHeight`",PropertyAttributes.CeilingHeights)} THEN 0 ELSE 1 END"),
            ("ViewLoss",MatchingRanking.ViewWeight,CategoryLoss("p.`View`","s.`ViewsJson`",PropertyAttributes.Views))
        };
        // Old rows may retain residential criteria after their type changed.
        // Telek uses its own criteria even before those rows are normalized.
        for (var index = 0; index < terms.Count; index++)
        {
            var term = terms[index];
            if (term.Alias is not ("MinPriceLoss" or "MaxPriceLoss" or "MinAreaLoss" or "MaxAreaLoss"))
                terms[index] = (term.Alias, term.Weight, $"CASE WHEN {land} THEN 0 ELSE ({term.Loss}) END");
        }
        void LandTerm(string alias, decimal weight, string loss) => terms.Add((alias, weight, $"CASE WHEN {land} THEN ({loss}) ELSE 0 END"));
        terms.Add(("CommercialTypeLoss", MatchingRanking.LandTypeWeight, $"CASE WHEN {commercial} THEN ({CategoryLoss("p.`CommercialType`", "s.`CommercialTypesJson`", CommercialAttributes.Types)}) ELSE 0 END"));
        LandTerm("LandTypeLoss", MatchingRanking.LandTypeWeight, CategoryLoss("p.`LandType`", "s.`LandTypesJson`", LandAttributes.Types));
        LandTerm("LandPositionLoss", MatchingRanking.LandPositionWeight, CategoryLoss("p.`LandPosition`", "s.`LandPositionsJson`", LandAttributes.Positions));
        LandTerm("LandZoneLoss", MatchingRanking.LandZoneWeight, CategoryLoss("p.`LandZone`", "s.`LandZonesJson`", LandAttributes.Zones));
        LandTerm("BuildabilityLoss", MatchingRanking.BuildabilityWeight, LandMinimum("p.`MaxBuildability`", "s.`MinBuildability`"));
        LandTerm("BuildingHeightLoss", MatchingRanking.BuildingHeightWeight, LandMinimum("p.`MaxBuildingHeight`", "s.`MinBuildingHeight`"));
        foreach (var utility in new[] { "Electricity", "Water", "Gas", "Sewer" })
            LandTerm("Land" + utility + "Loss", MatchingRanking.LandUtilityWeight,
                CategoryLoss("p.`Land" + utility + "`", "s.`Land" + utility + "OptionsJson`", LandAttributes.UtilityOptions));
        var q = string.Join(" + ", terms.Select(term => $"{Number(term.Weight)}*POW({term.Alias},2)"));
        if (!exact) q += $" + {Number(MatchingRanking.LocationWeight)}*POW(LocationDistanceKm/{MatchingRanking.LocationDistanceScaleKm.ToString("R",CultureInfo.InvariantCulture)},2)";
        var actorKind = buyer ? "search" : "property";
        var opposite = buyer ? "property" : "search";
        var owner = buyer ? "p" : "s";
        var oppositeOwner = buyer ? "p.`OwnerId`" : "s.`OwnerId`";
        // Availability needs the real geographic loss too: treating a distant
        // target as zero would offer partial discovery when every score is <20.
        var geo = exact ? "0.0" : $"CASE WHEN {exactLocation} THEN 0.0 ELSE {geography} END";
        var specificity = buyer ? "@specificity" : SpecificitySql(maxPrice, house, flat, land, conditionMin);
        var extraLocationGate = exact ? $"AND {exactLocation}" : "";
        var activeGate = buyer ? "s.`Id`=@activeId" : "p.`Id`=@activeId";
        var selectedColumns = $"p.`Id` AS PropertyId,s.`Id` AS SearchRequestId,{exactLocation} AS ExactLocation,{geo} AS LocationDistanceKm,EXISTS(SELECT 1 FROM `Decisions` incoming WHERE incoming.`RetiredAt` IS NULL AND incoming.`PropertyId`=p.`Id` AND incoming.`SearchRequestId`=s.`Id` AND incoming.`ActorKind`='{opposite}' AND incoming.`Liked` AND incoming.`ActorUserId`={oppositeOwner}) AS LikedYou,{ValueForMoneySql()} AS ValueForMoney,{specificity} AS Specificity";
        var features = string.Join(",\n", terms.Select(term => $"({term.Loss}) AS {term.Alias}"));
        var exactPredicate = "(ExactLocation AND DistanceSquared=0)";
        var score = $"CASE WHEN {exactPredicate} THEN 100 ELSE LEAST(99,GREATEST(0,ROUND(CAST(100.0*EXP(-SQRT(DistanceSquared)) AS DECIMAL(30,12)),0))) END";
        var order = buyer ? "Score DESC,LikedYou DESC,ValueForMoney DESC,PropertyId,SearchRequestId"
            : "LikedYou DESC,Score DESC,Specificity DESC,PropertyId,SearchRequestId";
        var final = existsOnly ? "SELECT 1 FROM ranked WHERE Score>=@minimumScore LIMIT 1"
            : $"SELECT PropertyId,SearchRequestId,Score,IsExact,LikedYou,ValueForMoney,Specificity,DistanceSquared,LocationDistanceKm FROM ranked WHERE Score>=@minimumScore ORDER BY {order} LIMIT {RecommendationFeed.PageSize}";
        if (reviewRejected && reviewSnapshot is DateTime snapshot)
            parameters["reviewSnapshot"] = snapshot;
        if (reviewAfter is not null)
        {
            parameters["reviewScore"] = reviewAfter.Score; parameters["reviewLiked"] = reviewAfter.LikedYou;
            parameters["reviewValue"] = reviewAfter.ValueForMoney; parameters["reviewSpecificity"] = reviewAfter.Specificity;
            parameters["reviewProperty"] = reviewAfter.PropertyId.ToString("D"); parameters["reviewSearch"] = reviewAfter.SearchRequestId.ToString("D");
            var idsAfter = "(PropertyId>@reviewProperty OR PropertyId=@reviewProperty AND SearchRequestId>@reviewSearch)";
            var seek = buyer
                ? $"(Score<@reviewScore OR Score=@reviewScore AND (LikedYou<@reviewLiked OR LikedYou=@reviewLiked AND (ValueForMoney<@reviewValue OR ValueForMoney=@reviewValue AND {idsAfter})))"
                : $"(LikedYou<@reviewLiked OR LikedYou=@reviewLiked AND (Score<@reviewScore OR Score=@reviewScore AND (Specificity<@reviewSpecificity OR Specificity=@reviewSpecificity AND {idsAfter})))";
            final = $"SELECT PropertyId,SearchRequestId,Score,IsExact,LikedYou,ValueForMoney,Specificity,DistanceSquared,LocationDistanceKm FROM ranked WHERE Score>=@minimumScore AND {seek} ORDER BY {order} LIMIT {RecommendationFeed.PageSize}";
        }
        var candidateGate = "";
        if (candidateIds is not null)
        {
            if (candidateIds.Count > 500) throw new ArgumentException("At most 500 candidates are allowed.");
            parameters["candidateIds"] = JsonSerializer.Serialize(candidateIds.Distinct().Select(id => id.ToString("D")));
            candidateGate = $"AND {(buyer ? "p" : "s")}.`Id` IN (SELECT CONVERT(ids.id USING ascii) COLLATE ascii_general_ci FROM JSON_TABLE(@candidateIds,'$[*]' COLUMNS(id CHAR(36) PATH '$')) ids)";
        }
        if (alertSubscriptionId is Guid subscription && alertEpoch is Guid epoch)
        {
            parameters["alertSubscriptionId"] = subscription.ToString("D"); parameters["alertEpoch"] = epoch.ToString("D");
            candidateGate += $" AND NOT EXISTS (SELECT 1 FROM `DiscoveryAlertObservations` ao WHERE ao.`SubscriptionId`=@alertSubscriptionId AND ao.`Epoch`=@alertEpoch AND ao.`CounterpartId`={(buyer ? "p" : "s")}.`Id`)";
        }
        var decisionGate = reviewRejected
            ? $"EXISTS (SELECT 1 FROM `Decisions` d WHERE d.`RetiredAt` IS NULL AND d.`PropertyId`=p.`Id` AND d.`SearchRequestId`=s.`Id` AND d.`ActorKind`='{actorKind}' AND d.`Liked`=0{(reviewSnapshot is null ? "" : " AND d.`CreatedAt`<=@reviewSnapshot")})"
            : $"NOT EXISTS (SELECT 1 FROM `Decisions` d WHERE d.`RetiredAt` IS NULL AND d.`PropertyId`=p.`Id` AND d.`SearchRequestId`=s.`Id` AND d.`ActorKind`='{actorKind}')";
        if (allEligible) final = $"SELECT PropertyId,SearchRequestId,Score,IsExact,LikedYou,ValueForMoney,Specificity,DistanceSquared,LocationDistanceKm FROM ranked WHERE Score>=@minimumScore ORDER BY {order} LIMIT 500";
        var coarseCte="";var coarseJoin="";var coarseSearchJoin="";
        if(buyer && (exact || boundingBoxesWkt is {Length:>0}))
        {
            // Exact canonical memberships (including a selected visible street)
            // must survive even when an old/synthetic coordinate is outside the
            // selected polygon. Only foreign-location candidates use the box.
            var pointBranches=(boundingBoxesWkt??[]).Select((box,index)=>{
                parameters["box"+index]=box;
                return $"SELECT boxpoint.`Id` FROM `Properties` boxpoint WHERE boxpoint.`Archived`=0 AND boxpoint.`Paused`=0 AND MBRIntersects(boxpoint.`Position`,ST_GeomFromText(@box{index},4326,'axis-order=long-lat'))";
            });
            var branches=buyerExactBranches.Concat(pointBranches).ToList();
            coarseCte=$"""
                candidate_properties AS (
                    {string.Join(" UNION ",branches)}
                ),
                """;
            coarseJoin="JOIN candidate_properties candidates ON candidates.`Id`=p.`Id`";
        }
        else if(!buyer && (exact || radiusKm.HasValue))
        {
            var branches=new List<string>{sellerExactIds!};
            if(!exact && property!.Latitude is {} latitude && property.Longitude is {} longitude
                && ExpandedRectangle(new Bounds(longitude,latitude,longitude,latitude),radiusKm!.Value) is {} box)
            {
                parameters["west"]=box.West;parameters["east"]=box.East;parameters["south"]=box.South;parameters["north"]=box.North;
                // Original-geodesic padded bounds contain every polygon edge.
                // A metadata-only pass over ~7.5k places selects search IDs
                // before touching their criteria or expensive shape distance.
                branches.Add("SELECT sl.`SearchRequestId` AS `Id` FROM `MatchingLocationAreas` a JOIN `MatchingLocationMembers` lm ON lm.`AreaId`=a.`Id` JOIN `SearchLocations` sl ON sl.`LocationId` COLLATE utf8mb4_bin=lm.`SelectionId` WHERE a.`West`<=@east AND a.`East`>=@west AND a.`South`<=@north AND a.`North`>=@south");
            }
            coarseCte=$"candidate_searches AS ({string.Join(" UNION ",branches)}),";
            coarseSearchJoin="JOIN candidate_searches candidates ON candidates.`Id`=s.`Id`";
        }
        var activeOwner=buyer?"s":"p";
        if (ownedProfiles is not null)
        {
            var candidate = buyer ? "p" : "s";
            parameters["sourceOwnerId"] = (search?.OwnerId ?? property!.OwnerId).ToString("D");
            parameters["currentActiveId"] = (user.ActiveKind == (buyer ? "property" : "search")
                ? user.ActiveEntityId ?? Guid.Empty : Guid.Empty).ToString("D");
            parameters["profileQuery"] = ownedProfiles.Query;
            parameters["profileOffset"] = ownedProfiles.Offset;
            parameters["profileLimit"] = ownedProfiles.Limit;
            var ownTable = buyer ? "Properties" : "SearchRequests";
            var foreignTable = buyer ? "SearchRequests" : "Properties";
            var ownKey = buyer ? "PropertyId" : "SearchRequestId";
            var foreignKey = buyer ? "SearchRequestId" : "PropertyId";
            // The contact choice only offers still-actionable alternatives.
            // Correlated indexed decision checks run before the top-two LIMIT;
            // the active profile and ordinary browsing pickers stay unchanged.
            var decisionAlternatives = ownedProfiles.ForDecision ? $"""
                AND Compatible AND NOT AlreadyConnected AND NOT EXISTS (
                    SELECT 1 FROM `Decisions` previous
                    WHERE previous.`RetiredAt` IS NULL AND previous.`ActorUserId`=@userId AND previous.`ActorKind`='{(buyer ? "property" : "search")}'
                        AND previous.`{ownKey}`=ranked_profiles.ProfileId AND previous.`{foreignKey}`=@activeId
                )
                """ : "";
            var profileFinal = ownedProfiles.Summary ? $"""
                , active_score AS (SELECT Score FROM ranked_profiles WHERE ProfileId=@currentActiveId),
                alternatives AS (
                    SELECT ProfileId,Score,IsExact,Compatible,AlreadyConnected,LocationDistanceKm,RankingPosition
                    FROM ranked_profiles
                    WHERE ProfileId<>@currentActiveId AND (NOT AlreadyConnected OR NOT EXISTS(SELECT 1 FROM active_score))
                        AND Score>COALESCE((SELECT Score FROM active_score),-1)
                        {decisionAlternatives}
                    ORDER BY RankingPosition LIMIT 2
                )
                SELECT ProfileId,Score,IsExact,Compatible,AlreadyConnected,LocationDistanceKm FROM (
                    SELECT ProfileId,Score,IsExact,Compatible,AlreadyConnected,LocationDistanceKm,RankingPosition FROM ranked_profiles WHERE ProfileId=@currentActiveId
                    UNION ALL SELECT ProfileId,Score,IsExact,Compatible,AlreadyConnected,LocationDistanceKm,RankingPosition FROM alternatives
                ) choices ORDER BY ProfileId=@currentActiveId DESC,RankingPosition
                """ : """
                SELECT ProfileId,Score,IsExact,Compatible,AlreadyConnected,LocationDistanceKm FROM ranked_profiles
                ORDER BY RankingPosition LIMIT @profileLimit OFFSET @profileOffset
                """;
            // Rank all owned candidates in SQL before paging. The window keeps
            // this shared score projection materialized for active/top-two
            // selection without transferring the unselected profile bodies.
            var profileSql = $"""
                WITH source_connections AS (
                    SELECT linked.`Id` FROM `Matches` linked
                    JOIN `{ownTable}` own_profile ON own_profile.`Id`=linked.`{ownKey}`
                    WHERE linked.`{foreignKey}`=@activeId AND own_profile.`OwnerId`=@userId LIMIT 1
                ), blocked_profiles AS (
                    SELECT DISTINCT linked.`{ownKey}` AS `Id` FROM `{ownTable}` own_profile
                    JOIN `Matches` linked ON linked.`{ownKey}`=own_profile.`Id`
                    JOIN `{foreignTable}` counterpart ON counterpart.`Id`=linked.`{foreignKey}`
                    WHERE own_profile.`OwnerId`=@userId AND counterpart.`OwnerId`=@sourceOwnerId
                ), features AS (
                    SELECT {candidate}.`Id` AS ProfileId,p.`Id` AS PropertyId,s.`Id` AS SearchRequestId,
                        {exactLocation} AS ExactLocation,{geo} AS LocationDistanceKm,
                        (s.`Type`='' OR p.`Type`=s.`Type`) AS TypeCompatible,
                        EXISTS(SELECT 1 FROM source_connections) OR EXISTS(SELECT 1 FROM blocked_profiles blocked WHERE blocked.`Id`={candidate}.`Id`) AS AlreadyConnected,
                        {features}
                    FROM `Properties` p JOIN `SearchRequests` s ON {activeGate}
                    JOIN `Users` owner ON owner.`Id`={activeOwner}.`OwnerId`
                    JOIN `MatchingLocationAreas` place ON place.`Id`=({PropertyLocationSql()}) COLLATE utf8mb4_bin AND place.`Kind` IN ('city','district')
                    WHERE p.`Archived`=0 AND p.`Paused`=0 AND s.`Archived`=0 AND s.`Paused`=0 AND {candidate}.`OwnerId`=@userId
                        AND {activeOwner}.`OwnerId`<>@userId AND (NOT @userIsAgent OR owner.`AccountType`<>@agent)
                        AND (@profileQuery='' OR LOCATE(@profileQuery,{candidate}.`Title`)>0)
                ), distances AS (
                    SELECT ProfileId,PropertyId,SearchRequestId,ExactLocation,LocationDistanceKm,AlreadyConnected,
                        TypeCompatible,({q}) AS DistanceSquared FROM features
                ), profile_scores AS (
                    SELECT ProfileId,AlreadyConnected,LocationDistanceKm,TypeCompatible AND LocationDistanceKm IS NOT NULL AS Compatible,
                        TypeCompatible AND LocationDistanceKm IS NOT NULL AND {exactPredicate} AS IsExact,
                        CASE WHEN NOT TypeCompatible OR LocationDistanceKm IS NULL THEN 0 ELSE {score} END AS Score
                    FROM distances
                ), ranked_profiles AS (
                    SELECT profile_scores.*,ROW_NUMBER() OVER(ORDER BY Score DESC,ProfileId) AS RankingPosition FROM profile_scores
                )
                {profileFinal}
                """;
            return new Query(profileSql, parameters);
        }
        var sql = $"""
            WITH {ConnectedCandidateCtes(buyer)}, {coarseCte} features AS (
                SELECT {selectedColumns},
                    {features}
                FROM `Properties` p
                {coarseJoin}
                JOIN `SearchRequests` s ON {activeGate}
                {coarseSearchJoin}
                JOIN `Users` owner ON owner.`Id`={owner}.`OwnerId`
                JOIN `MatchingLocationAreas` place ON place.`Id`=({PropertyLocationSql()}) COLLATE utf8mb4_bin AND place.`Kind` IN ('city','district')
                WHERE p.`Archived`=0 AND p.`Paused`=0 AND s.`Archived`=0 AND s.`Paused`=0 AND p.`OwnerId`<>s.`OwnerId`
                    AND {activeOwner}.`OwnerId`=@userId AND {owner}.`OwnerId`<>@userId AND (s.`Type`='' OR p.`Type`=s.`Type`)
                    AND (NOT @userIsAgent OR owner.`AccountType`<>@agent)
                    AND {decisionGate}
                    {candidateGate}
                    {ConnectedCandidateGate(buyer)}
                    {extraLocationGate}
            ), distances AS (
                SELECT PropertyId,SearchRequestId,ExactLocation,LocationDistanceKm,LikedYou,ValueForMoney,Specificity,({q}) AS DistanceSquared
                FROM features WHERE LocationDistanceKm IS NOT NULL
            ), ranked AS (
                SELECT PropertyId,SearchRequestId,LocationDistanceKm,LikedYou,ValueForMoney,Specificity,DistanceSquared,{exactPredicate} AS IsExact,{score} AS Score
                FROM distances WHERE {(allEligible ? "1=1" : exact ? exactPredicate : "NOT " + exactPredicate)}
            )
            {final}
            """;
        return new Query(sql, parameters);
    }

    public static async Task<RankedPair[]> SelectAsync(AppDb db, User user, Property? property, SearchRequest? search,
        bool exact, CancellationToken cancellationToken = default, bool reviewRejected = false,
        ReviewAfter? reviewAfter = null, DateTime? reviewSnapshot = null)
    {
        if (reviewRejected) return await ReadRankedAsync(db, Build(user, property, search, exact, reviewRejected: true,
            reviewAfter: reviewAfter, reviewSnapshot: reviewSnapshot), cancellationToken);
        if(!exact && search is not null && MatchingRanking.Prepare(search).HasNonStreetLocations)
        {
            var bounds=await ReadBoundsAsync(db,MatchingGeography.SelectedAreaIds(search),cancellationToken);
            if(bounds.Length>0)
                foreach(var radius in NearbyWindowsKm)
                {
                    var boxes=ExpandedBoxes(bounds,radius);
                    if(boxes.Length==0)break;
                    var partial=await ReadRankedAsync(db,Build(user,property,search,exact:false,boundingBoxesWkt:boxes,reviewRejected:reviewRejected),cancellationToken);
                    // Strict inequality preserves every rounded-score tie and
                    // its incoming-like/value tie breakers. At equal scores we
                    // expand, rather than silently using a nearest-N shortcut.
                    var outsideUpperScore=OutsideLocationUpperScore(radius);
                    if(outsideUpperScore<RecommendationFeed.MinimumScore
                        || partial.Length==RecommendationFeed.PageSize && outsideUpperScore<partial[^1].Score)return partial;
                }
        }
        else if(!exact && property is not null && property.Latitude is {} latitude && property.Longitude is {} longitude
            && double.IsFinite(latitude) && double.IsFinite(longitude))
        {
            // Incoming interest has higher priority than percentage for the
            // seller. The count is an upper bound (it may include an invalid
            // location), so it can only prevent an early stop, never hide one.
            var incomingCount=await CountIncomingAsync(db,user,property,cancellationToken);
            foreach(var radius in NearbyWindowsKm)
            {
                if(ExpandedRectangle(new Bounds(longitude,latitude,longitude,latitude),radius) is null)break;
                var partial=await ReadRankedAsync(db,Build(user,property,search,exact:false,radiusKm:radius,reviewRejected:reviewRejected),cancellationToken);
                var outsideUpperScore=OutsideLocationUpperScore(radius);
                if(outsideUpperScore<RecommendationFeed.MinimumScore
                    || partial.Length==RecommendationFeed.PageSize && outsideUpperScore<partial[^1].Score
                        && (partial[^1].LikedYou || partial.Count(candidate=>candidate.LikedYou)>=incomingCount))return partial;
            }
        }
        return await ReadRankedAsync(db,Build(user,property,search,exact,reviewRejected:reviewRejected),cancellationToken);
    }


    public static async Task<Guid[]> FindEligibleCandidateIdsAsync(AppDb db, User owner, Property? property, SearchRequest? search,
        IReadOnlyCollection<Guid> candidateIds, CancellationToken ct = default)
    {
        if (candidateIds.Count == 0) return [];
        var pairs = await ReadRankedAsync(db, Build(owner, property, search, exact: false, candidateIds: candidateIds, allEligible: true), ct);
        return pairs.Select(pair => search is not null ? pair.PropertyId : pair.SearchRequestId).ToArray();
    }
    public static async Task<Guid[]> FindUnobservedEligibleCandidateIdsAsync(AppDb db, User owner, Property? property, SearchRequest? search,
        Guid subscriptionId, Guid epoch, CancellationToken ct = default)
    {
        var pairs = await ReadRankedAsync(db, Build(owner, property, search, exact: false,
            alertSubscriptionId: subscriptionId, alertEpoch: epoch, allEligible: true), ct);
        return pairs.Select(pair => search is not null ? pair.PropertyId : pair.SearchRequestId).ToArray();
    }

    private static async Task<RankedPair[]> ReadRankedAsync(AppDb db,Query query,CancellationToken cancellationToken)
    {
        return await ExecuteAsync(db,query,async reader => {
            var result = new List<RankedPair>(RecommendationFeed.PageSize);
            while (await reader.ReadAsync(cancellationToken))
                result.Add(new(reader.GetGuid(0),reader.GetGuid(1),Convert.ToInt32(reader.GetValue(2)),
                    Convert.ToBoolean(reader.GetValue(3)),Convert.ToBoolean(reader.GetValue(4)),Convert.ToDecimal(reader.GetValue(5)),
                    Convert.ToInt32(reader.GetValue(6)),Convert.ToDouble(reader.GetValue(7)),Convert.ToDouble(reader.GetValue(8))));
            return result.ToArray();
        },cancellationToken);
    }

    public static Task<RankedOwnedProfile[]> SelectOwnedProfilesAsync(AppDb db, User user,
        Property? property, SearchRequest? search, OwnedProfileSelection selection, CancellationToken cancellationToken = default) =>
        ExecuteAsync(db, Build(user, property, search, ownedProfiles: selection), async reader => {
            var result = new List<RankedOwnedProfile>(selection.Summary ? 3 : selection.Limit);
            while (await reader.ReadAsync(cancellationToken))
                result.Add(new(reader.GetGuid(0), Convert.ToInt32(reader.GetValue(1)),
                    Convert.ToBoolean(reader.GetValue(2)), Convert.ToBoolean(reader.GetValue(3)), Convert.ToBoolean(reader.GetValue(4)),
                    reader.IsDBNull(5) ? null : Convert.ToDouble(reader.GetValue(5))));
            return result.ToArray();
        }, cancellationToken);

    private sealed record Bounds(double West,double South,double East,double North);
    private static async Task<int> CountIncomingAsync(AppDb db,User user,Property property,CancellationToken cancellationToken)
    {
        var query=new Query($"""
            WITH {ConnectedCandidateCtes(false, "@propertyId")}
            SELECT COUNT(DISTINCT s.`Id`) FROM `Decisions` incoming
            JOIN `SearchRequests` s ON s.`Id`=incoming.`SearchRequestId`
            JOIN `Users` owner ON owner.`Id`=s.`OwnerId`
            WHERE incoming.`RetiredAt` IS NULL AND incoming.`PropertyId`=@propertyId AND incoming.`ActorKind`='search' AND incoming.`Liked`=1
                AND incoming.`ActorUserId`=s.`OwnerId` AND s.`OwnerId`<>@userId AND s.`Archived`=0 AND s.`Paused`=0
                AND (s.`Type`='' OR s.`Type`=@type) AND (NOT @agent OR owner.`AccountType`<>@agentType)
                AND NOT EXISTS(SELECT 1 FROM `Decisions` previous WHERE previous.`RetiredAt` IS NULL AND previous.`PropertyId`=@propertyId
                    AND previous.`SearchRequestId`=s.`Id` AND previous.`ActorKind`='property')
                {ConnectedCandidateGate(false)}
            """,new Dictionary<string,object?>{["propertyId"]=property.Id.ToString("D"),["userId"]=user.Id.ToString("D"),["type"]=property.Type,
                ["agent"]=user.AccountType==AccountTypes.Agent,["agentType"]=AccountTypes.Agent});
        return await ExecuteAsync(db,query,async reader=>{
            await reader.ReadAsync(cancellationToken);return Convert.ToInt32(reader.GetValue(0));
        },cancellationToken);
    }

    // Both sets depend only on this request's owner and active profile, not
    // on each scored candidate. DISTINCT deliberately prevents CTE merging:
    // MySQL materializes and indexes the actor-scoped IDs once per query.
    // Referenced matches remain valid even if an old own profile is archived.
    private static string ConnectedCandidateCtes(bool buyer, string activeParameter = "@activeId") => buyer ? $"""
        connected_candidates AS (
            SELECT DISTINCT linked.`PropertyId` AS `Id`
            FROM `SearchRequests` own_profile
            JOIN `Matches` linked ON linked.`SearchRequestId`=own_profile.`Id`
            WHERE own_profile.`OwnerId`=@userId
        ), connected_owners AS (
            SELECT DISTINCT other_profile.`OwnerId` AS `Id`
            FROM `Matches` linked
            JOIN `Properties` other_profile ON other_profile.`Id`=linked.`PropertyId`
            WHERE linked.`SearchRequestId`={activeParameter}
        )
        """ : $"""
        connected_candidates AS (
            SELECT DISTINCT linked.`SearchRequestId` AS `Id`
            FROM `Properties` own_profile
            JOIN `Matches` linked ON linked.`PropertyId`=own_profile.`Id`
            WHERE own_profile.`OwnerId`=@userId
        ), connected_owners AS (
            SELECT DISTINCT other_profile.`OwnerId` AS `Id`
            FROM `Matches` linked
            JOIN `SearchRequests` other_profile ON other_profile.`Id`=linked.`SearchRequestId`
            WHERE linked.`PropertyId`={activeParameter}
        )
        """;

    private static string ConnectedCandidateGate(bool buyer)
    {
        var candidate = buyer ? "p" : "s";
        return $"""
            AND NOT EXISTS (SELECT 1 FROM connected_candidates connected WHERE connected.`Id`={candidate}.`Id`)
            AND NOT EXISTS (SELECT 1 FROM connected_owners connected WHERE connected.`Id`={candidate}.`OwnerId`)
            """;
    }
    private static async Task<Bounds[]> ReadBoundsAsync(AppDb db,string[] ids,CancellationToken cancellationToken)
    {
        var query=new Query("SELECT `West`,`South`,`East`,`North` FROM `MatchingLocationAreas` WHERE `Id` IN (SELECT j.`Value` COLLATE utf8mb4_bin FROM JSON_TABLE(@ids,'$[*]' COLUMNS (`Value` VARCHAR(255) PATH '$')) j)",
            new Dictionary<string,object?>{["ids"]=JsonSerializer.Serialize(ids)});
        return await ExecuteAsync(db,query,async reader=>{
            var rows=new List<Bounds>();
            while(await reader.ReadAsync(cancellationToken))rows.Add(new(reader.GetDouble(0),reader.GetDouble(1),reader.GetDouble(2),reader.GetDouble(3)));
            return rows.ToArray();
        },cancellationToken);
    }

    private static string[] ExpandedBoxes(Bounds[] source,double radiusKm)
    {
        var boxes=new List<Bounds>();
        foreach(var row in source)
        {
            // WGS84 latitude degrees are at least 110km. Longitude uses the
            // highest latitude reachable by a radius-long geodesic, therefore
            // this rectangle is conservative rather than a distance filter.
            var rectangle=ExpandedRectangle(row,radiusKm);
            if(rectangle is null)return [];
            var next=rectangle;
            for(var index=0;index<boxes.Count;)
            {
                var previous=boxes[index];
                if(next.West<=previous.East && next.East>=previous.West && next.South<=previous.North && next.North>=previous.South)
                {
                    next=new(Math.Min(next.West,previous.West),Math.Min(next.South,previous.South),Math.Max(next.East,previous.East),Math.Max(next.North,previous.North));
                    boxes.RemoveAt(index);index=0;
                }
                else index++;
            }
            boxes.Add(next);
        }
        // Disjoint selections remain correct with a larger enclosing box; this
        // caps SQL branch/parameter count without removing any eligible point.
        if(boxes.Count>16)boxes=[new(boxes.Min(box=>box.West),boxes.Min(box=>box.South),boxes.Max(box=>box.East),boxes.Max(box=>box.North))];
        return boxes.Select(box=>FormattableString.Invariant($"POLYGON(({box.West:R} {box.South:R},{box.East:R} {box.South:R},{box.East:R} {box.North:R},{box.West:R} {box.North:R},{box.West:R} {box.South:R}))")).ToArray();
    }

    private static Bounds? ExpandedRectangle(Bounds row,double radiusKm)
    {
        var latitudeMargin=radiusKm/110d;
        var maximumLatitude=Math.Max(Math.Abs(row.South),Math.Abs(row.North))+latitudeMargin;
        if(maximumLatitude>=89d)return null;
        var longitudeMargin=radiusKm/(110d*Math.Cos(maximumLatitude*Math.PI/180d));
        return new(Math.Max(-179.999999999d,row.West-longitudeMargin),Math.Max(-90d,row.South-latitudeMargin),
            Math.Min(180d,row.East+longitudeMargin),Math.Min(90d,row.North+latitudeMargin));
    }

    private static int OutsideLocationUpperScore(double radiusKm) =>
        MatchingRanking.ScoreFromDistanceSquared((double)MatchingRanking.LocationWeight
            *Math.Pow(radiusKm/MatchingRanking.LocationDistanceScaleKm,2));

    public static async Task<bool> ExistsAsync(AppDb db, User user, Property? property, SearchRequest? search,
        bool exact, CancellationToken cancellationToken = default)
    {
        var query=Build(user,property,search,exact,existsOnly:true);
        // The first window whose outside upper bound is below the relevance
        // floor contains every possible discovery result, even with zero loss
        // on every other criterion. Exact canonical locations remain unioned.
        var completeRadius=NearbyWindowsKm.FirstOrDefault(radius=>OutsideLocationUpperScore(radius)<RecommendationFeed.MinimumScore);
        if(!exact && completeRadius>0)
        {
            if(search is not null && MatchingRanking.Prepare(search).HasNonStreetLocations)
            {
                var bounds=await ReadBoundsAsync(db,MatchingGeography.SelectedAreaIds(search),cancellationToken);
                var boxes=ExpandedBoxes(bounds,completeRadius);
                if(boxes.Length>0)query=Build(user,property,search,exact:false,existsOnly:true,boundingBoxesWkt:boxes);
            }
            else if(property is not null && property.Latitude is {} latitude && property.Longitude is {} longitude
                && double.IsFinite(latitude) && double.IsFinite(longitude)
                && ExpandedRectangle(new Bounds(longitude,latitude,longitude,latitude),completeRadius) is not null)
                query=Build(user,property,search,exact:false,existsOnly:true,radiusKm:completeRadius);
        }
        return await ExecuteAsync(db,query,async reader=>await reader.ReadAsync(cancellationToken),cancellationToken);
    }

    private static async Task<T> ExecuteAsync<T>(AppDb db, Query query, Func<DbDataReader,Task<T>> read, CancellationToken cancellationToken)
    {
        var connection = db.Database.GetDbConnection();
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere) await db.Database.OpenConnectionAsync(cancellationToken);
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText=query.Text; command.CommandTimeout=30;
            command.Transaction=db.Database.CurrentTransaction?.GetDbTransaction();
            foreach(var (name,value) in query.Parameters)
            {
                var parameter=command.CreateParameter();parameter.ParameterName="@"+name;parameter.Value=value??DBNull.Value;
                command.Parameters.Add(parameter);
            }
            await using var reader=await command.ExecuteReaderAsync(cancellationToken);
            return await read(reader);
        }
        finally { if(openedHere) await db.Database.CloseConnectionAsync(); }
    }

    // The property row owns its required, spatially indexed point. Feeds and
    // direct-pair/decision eligibility read the same persisted coordinate.
    private const string PointSql = "p.`Position`";
    private static string Number(decimal value)=>value.ToString(CultureInfo.InvariantCulture);
    private static string Literal(string value)=>"_utf8mb4'"+value.Replace("'","''")+"'";
    private static string Equal(string expression,string value)=>$"TRIM({expression}) COLLATE utf8mb4_0900_ai_ci={Literal(value)} COLLATE utf8mb4_0900_ai_ci";
    private static string Minimum(string value,string minimum)=>$"CASE WHEN {minimum}>0 THEN GREATEST(0,({minimum}-{value})/{minimum}) ELSE 0 END";
    private static string LandMinimum(string value,string minimum)=>$"CASE WHEN {minimum} IS NULL THEN 0 WHEN {value} IS NULL THEN 1 WHEN {minimum}>0 THEN GREATEST(0,({minimum}-{value})/{minimum}) ELSE 0 END";
    private static string Maximum(string value,string maximum)=>$"CASE WHEN {maximum} IS NULL THEN 0 WHEN {maximum}>0 THEN GREATEST(0,({value}-{maximum})/{maximum}) WHEN {value}>{maximum} THEN 1 ELSE 0 END";
    private static string Items(string json)=>$"JSON_TABLE(COALESCE({json},'[]'),'$[*]' COLUMNS (`Value` VARCHAR(200) PATH '$'))";
    private static string Count(string json,string kind="")
    {
        // Match CompiledSearch's sets, rather than counting raw legacy JSON:
        // 8/9/10/11 are one floor bucket, and heating/condition aliases can name
        // the same choice more than once. BINARY preserves ordinal identity of
        // unknown legacy labels after known choices have been canonicalized.
        if(kind=="Floor" || json.Contains("FloorsJson",StringComparison.Ordinal))
            return $"(SELECT COUNT(DISTINCT CASE WHEN counted.`Value` BETWEEN 8 AND 11 THEN 8 ELSE counted.`Value` END) FROM JSON_TABLE(COALESCE({json},'[]'),'$[*]' COLUMNS (`Value` DECIMAL(10,2) PATH '$')) counted)";
        var options=kind=="Condition" || json.Contains("ConditionsJson",StringComparison.Ordinal)?PropertyAttributes.Conditions
            :json.Contains("BuildingsJson",StringComparison.Ordinal)?PropertyAttributes.Buildings
            :json.Contains("HeatingTypesJson",StringComparison.Ordinal)?PropertyAttributes.HeatingTypes
            :json.Contains("ConstructionAgesJson",StringComparison.Ordinal)?PropertyAttributes.ConstructionAges
            :json.Contains("ViewsJson",StringComparison.Ordinal)?PropertyAttributes.Views
            :json.Contains("CommercialTypesJson",StringComparison.Ordinal)?CommercialAttributes.Types
            :json.Contains("LandTypesJson",StringComparison.Ordinal)?LandAttributes.Types
            :json.Contains("LandPositionsJson",StringComparison.Ordinal)?LandAttributes.Positions
            :json.Contains("LandZonesJson",StringComparison.Ordinal)?LandAttributes.Zones
            :json.Contains("OptionsJson",StringComparison.Ordinal) && json.Contains("Land",StringComparison.Ordinal)?LandAttributes.UtilityOptions:null;
        if(options is null)return $"COALESCE(JSON_LENGTH({json}),0)";
        var normalization=ReferenceEquals(options,PropertyAttributes.Conditions)?"Condition"
            :ReferenceEquals(options,PropertyAttributes.HeatingTypes)?"Heating":"";
        var canonical=Canonical("counted.`Value`",options,normalization);
        var value=$"COALESCE(NULLIF({canonical},''),TRIM(COALESCE(counted.`Value`,'')))";
        return $"(SELECT COUNT(DISTINCT CAST(({value}) AS BINARY)) FROM {Items(json)} counted)";
    }
    private static Dictionary<string,string> Aliases(string kind)=>kind switch {
            "Condition"=>new Dictionary<string,string>{{"Felújított","Új/felújított"},{"Újszerű","Új/felújított"},{"Új építésű","Új/felújított"},{"Jó állapotú","Jó"}},
            "Heating"=>new Dictionary<string,string>{{"Gázkazán","Gázkazán / cirkó"},{"Gázcirkó","Gázkazán / cirkó"},{"Klíma","Fűtő klíma"},{"Vegyes tüzelésű kazán","Fa- / vegyes tüzelésű kazán"},{"Vegyes tüezelésű kazán","Fa- / vegyes tüzelésű kazán"},{"Cserépkályha","Kályha / cserépkályha"}},
            _=>new Dictionary<string,string>()
        };
    private static string Canonical(string expression,string[] options,string kind="")
    {
        var cases=Aliases(kind).Concat(options.Select(option=>new KeyValuePair<string,string>(option,option)));
        return "(CASE "+string.Join(" ",cases.Select(pair=>$"WHEN {Equal(expression,pair.Key)} THEN {Literal(pair.Value)}"))+" ELSE '' END)";
    }
    private static string Rank(string expression,string[] options,string kind="",bool binary=false)
    {
        if(binary)return "(CASE "+string.Join(" ",options.Select((value,index)=>$"WHEN BINARY {expression}=BINARY {Literal(value)} THEN {index}"))+" ELSE -1 END)";
        var labels=Aliases(kind).Concat(options.Select(option=>new KeyValuePair<string,string>(option,option)));
        return "(CASE "+string.Join(" ",labels.Select(pair=>$"WHEN {Equal(expression,pair.Key)} THEN {Array.IndexOf(options,pair.Value)}"))+" ELSE -1 END)";
    }
    private static string MinimumRank(string json,string[] options,string kind="")=>
        $"COALESCE((SELECT MIN({Rank("j.`Value`",options,kind)}) FROM {Items(json)} j),-1)";
    private static string CategoryLoss(string property,string selected,string[] options,string kind="")=>
        $"CASE WHEN {Count(selected)}=0 THEN 0 WHEN {Canonical(property,options,kind)}<>'' AND EXISTS(SELECT 1 FROM {Items(selected)} j WHERE {Canonical("j.`Value`",options,kind)}={Canonical(property,options,kind)}) THEN 0 ELSE 1 END";

    private static string PropertyLocationSql()
    {
        // Current rows always use their strict canonical identity. For old
        // free-text rows prefer a case-insensitive, accent-sensitive city name
        // through the (City,Kind) index. Accent folding is only a fallback and
        // may resolve exactly one city: bare "Komlo" must not choose between
        // Komló and Kömlő arbitrarily.
        var cityLabel=$"TRIM(p.`City`) COLLATE {MatchingGeography.CityLabelCollation}";
        var exactCity=$"(SELECT legacy_city.`Id` FROM `MatchingLocationAreas` legacy_city WHERE legacy_city.`Kind`='city' AND legacy_city.`City`={cityLabel} LIMIT 1)";
        var uniqueFoldedCity="(SELECT MIN(folded_city.`Id`) FROM `MatchingLocationAreas` folded_city WHERE folded_city.`Kind`='city' AND folded_city.`City` COLLATE utf8mb4_0900_ai_ci=TRIM(p.`City`) COLLATE utf8mb4_0900_ai_ci HAVING COUNT(*)=1)";
        var city=$"COALESCE({exactCity},{uniqueFoldedCity})";
        var fromCity=LegacyDistrictSql("p.`City`");
        var fromDistrict=LegacyDistrictSql("p.`District`");
        var legacy=$"CASE WHEN TRIM(p.`City`) COLLATE utf8mb4_0900_ai_ci LIKE _utf8mb4'Budapest %' COLLATE utf8mb4_0900_ai_ci THEN {fromCity} WHEN {city}='city:Budapest' AND TRIM(COALESCE(p.`District`,''))<>'' THEN {fromDistrict} ELSE {city} END";
        return $"CASE WHEN TRIM(COALESCE(p.`LocationId`,''))<>'' THEN p.`LocationId` ELSE {legacy} END";
    }

    private static string LegacyDistrictSql(string expression)
    {
        // Same accepted legacy vocabulary as DistrictNumber: Roman or numeric
        // wards, optional Budapest/kerület text and periods (including the old
        // city label "Budapest II." without the word kerület).
        var marks=Literal("["+'\u0300'+"-"+'\u036f'+"]");
        var normalized=$"REGEXP_REPLACE(UPPER(TRIM(COALESCE({expression},''))),{marks},'')";
        foreach(var (accent,plain) in new[]{("Á","A"),("É","E"),("Í","I"),("Ó","O"),("Ö","O"),("Ő","O"),("Ú","U"),("Ü","U"),("Ű","U")})
            normalized=$"REPLACE({normalized},{Literal(accent)},{Literal(plain)})";
        var clean=$"TRIM(REPLACE(REPLACE(REPLACE({normalized},_utf8mb4'BUDAPEST',''),_utf8mb4'KERULET',''),'.',''))";
        var districts=LocationCatalog.All.Where(location=>location.Kind=="district").Select(location=>
            $"WHEN {Literal(location.District!.TrimEnd('.'))} THEN {Literal(location.Id)}");
        var numeric=$"CASE WHEN REGEXP_LIKE({clean},'^[0-9]+$') AND CAST({clean} AS UNSIGNED) BETWEEN 1 AND 23 THEN CONCAT('district:Budapest:',CAST({clean} AS UNSIGNED)) ELSE NULL END";
        return "(CASE "+clean+" COLLATE utf8mb4_0900_ai_ci "+string.Join(" ",districts)+" ELSE "+numeric+" END)";
    }

    private static string[] AcceptedLocations(Property property)
    {
        var place=LocationCatalog.ForProperty(property);
        if(place is null)return [];
        var values=new List<string>{"city:"+place.City};
        if(place.Kind=="district")values.Add(place.Id);
        if(MatchingRanking.VerifiedStreetId(property,place) is {} street)values.Add(street);
        values.AddRange(Dto.Strings(property.NeighborhoodIdsJson).Where(id=>NeighborhoodCatalog.Get(id)is not null));
        foreach(var area in LocationCatalog.All.Where(location=>location.Kind=="area"))
            if(MatchingRanking.Prepare(new SearchRequest{LocationIdsJson=JsonSerializer.Serialize(new[]{area.Id})}).Cities.Contains(place.City))values.Add(area.Id);
        return values.Distinct(StringComparer.Ordinal).ToArray();
    }

    private static string SpecificitySql(string maximum,string house,string flat,string land,string conditionMinimum)
    {
        var commercial=Equal("s.`Type`","Üzlethelyiség");
        var cityCount="(SELECT COUNT(DISTINCT m.`AreaId`) FROM `SearchLocations` x JOIN `MatchingLocationMembers` m ON m.`SelectionId`=x.`LocationId` COLLATE utf8mb4_bin WHERE x.`SearchRequestId`=s.`Id` AND m.`AreaId` LIKE 'city:%')";
        var budapest="EXISTS(SELECT 1 FROM `SearchLocations` x JOIN `MatchingLocationMembers` m ON m.`SelectionId`=x.`LocationId` COLLATE utf8mb4_bin WHERE x.`SearchRequestId`=s.`Id` AND m.`AreaId`='city:Budapest')";
        var districts=$"(SELECT COUNT(*) FROM `SearchLocations` x WHERE x.`SearchRequestId`=s.`Id` AND x.`LocationId` LIKE 'district:%' AND NOT {budapest})";
        string Locations(string prefix)=>$"(SELECT COUNT(*) FROM `SearchLocations` x WHERE x.`SearchRequestId`=s.`Id` AND x.`LocationId` LIKE '{prefix}:%')";
        var coverage=$"({cityCount}+{districts}/23.0+{Locations("neighborhood")}/100.0+{Locations("street")}/10000.0)";
        var selected=new List<string>{$"CASE WHEN {coverage}>0 THEN 8.0/(1.0+LOG2(1.0+{coverage})) ELSE 0 END"};
        var total=new List<string>{"8"};
        void Add(string key,string strength,string applicable="1")
        {
            var weight=Number(MatchingRanking.SpecificityWeight(key));
            selected.Add($"CASE WHEN {applicable} THEN {weight}*LEAST(1,GREATEST(0,{strength})) ELSE 0 END");
            total.Add($"CASE WHEN {applicable} THEN {weight} ELSE 0 END");
        }
        void Bounds(string minimum,string max,string minKey,string maxKey,string applicable="1")
        {
            var strength=$"CASE WHEN {minimum}>0 AND {max} IS NOT NULL THEN 0.5+0.5*LEAST(1,GREATEST(0,CASE WHEN {max}>0 THEN {minimum}/{max} ELSE 1 END)) ELSE 0.5 END";
            Add(minKey,$"CASE WHEN {minimum}>0 THEN {strength} ELSE 0 END",applicable);
            Add(maxKey,$"CASE WHEN {max} IS NOT NULL THEN {strength} ELSE 0 END",applicable);
        }
        string Category(string json,int options)=>$"CASE WHEN {Count(json)}>0 THEN 1.0/SQRT(LEAST({Count(json)},{options})) ELSE 0 END";
        Bounds("s.`MinPrice`",maximum,"minPrice","maxPrice");
        Bounds("s.`MinArea`","s.`MaxArea`","minArea","maxArea");
        Bounds("s.`MinRooms`","s.`MaxRooms`","minRooms","maxRooms","NOT "+land+" AND NOT "+commercial);
        Add("commercialType",Category("s.`CommercialTypesJson`",CommercialAttributes.Types.Length),commercial);
        Add("condition",$"CASE WHEN {conditionMinimum}>=0 THEN ({conditionMinimum}+1)/4.0 ELSE 0 END","NOT "+land);
        Add("building",Category("s.`BuildingsJson`",PropertyAttributes.Buildings.Length),"NOT "+land);
        Add("heatingType",Category("s.`HeatingTypesJson`",PropertyAttributes.HeatingTypes.Length),"NOT "+land);
        var energy=Rank("s.`MinEnergyRating`",PropertyAttributes.EnergyRatings,binary:true);
        Add("minEnergyRating",$"CASE WHEN {energy}>=0 THEN ({energy}+1)/12.0 ELSE 0 END","NOT "+land);
        Add("constructionAge",Category("s.`ConstructionAgesJson`",PropertyAttributes.ConstructionAges.Length),"NOT "+land);
        Add("view",Category("s.`ViewsJson`",PropertyAttributes.Views.Length),"NOT "+land);
        Add("ceilingHeight","CASE WHEN TRIM(s.`CeilingHeight`)<>'' THEN 1 ELSE 0 END","NOT "+land);
        Add("airConditioning","s.`AirConditioning`","NOT "+land);
        Add("privateGarden","s.`PrivateGarden`",flat+" AND NOT "+land);
        Add("floor",$"GREATEST({Category("s.`FloorsJson`",11)},CASE WHEN s.`ExcludeTopFloor` OR s.`ExcludeGroundFloorAndBelow` OR s.`AtticPreference`<>'' THEN 1 ELSE 0 END)","NOT "+house+" AND NOT "+land);
        Add("elevator","s.`Elevator`","NOT "+house+" AND NOT "+land);
        Add("balcony","s.`Balcony`","NOT "+house+" AND NOT "+land);
        Add("landType",Category("s.`LandTypesJson`",LandAttributes.Types.Length),land);
        Add("landPosition",Category("s.`LandPositionsJson`",LandAttributes.Positions.Length),land);
        Add("landZone",Category("s.`LandZonesJson`",LandAttributes.Zones.Length),land);
        Add("minBuildability","CASE WHEN s.`MinBuildability` IS NOT NULL THEN 0.5+0.5*LEAST(1,GREATEST(0,s.`MinBuildability`/100.0)) ELSE 0 END",land);
        Add("minBuildingHeight","CASE WHEN s.`MinBuildingHeight` IS NOT NULL THEN 0.5+0.5*LEAST(1,GREATEST(0,s.`MinBuildingHeight`/20.0)) ELSE 0 END",land);
        foreach (var utility in new[] { "Electricity", "Water", "Gas", "Sewer" })
            Add("land" + utility,Category("s.`Land" + utility + "OptionsJson`",LandAttributes.UtilityOptions.Length),land);
        return $"LEAST(100,GREATEST(0,ROUND(CAST(100.0*({string.Join("+",selected)})/({string.Join("+",total)}) AS DECIMAL(30,12)),0)))";
    }

    private static string ValueForMoneySql()
    {
        var house=Equal("p.`Type`","Ház");var flat=Equal("p.`Type`","Lakás");
        var land=Equal("p.`Type`","Telek");
        var landQuality="LEAST(1,GREATEST(0,COALESCE(p.`MaxBuildability`,0)/100.0))*0.1+LEAST(1,GREATEST(0,COALESCE(p.`MaxBuildingHeight`,0)/12.0))*0.02+"
            +string.Join("+",new[]{"Electricity","Water","Gas","Sewer"}.Select(utility=>
                $"CASE p.`Land{utility}` WHEN 'plot' THEN 0.02 WHEN 'street' THEN 0.005 ELSE 0 END"));
        var condition=Rank("p.`Condition`",PropertyAttributes.Conditions,"Condition");
        var building=Canonical("p.`Building`",PropertyAttributes.Buildings);
        var age=ConstructionYears.RankSql();
        var view=Canonical("p.`View`",PropertyAttributes.Views);
        var heating=Canonical("p.`HeatingType`",PropertyAttributes.HeatingTypes,"Heating");
        var energy="UPPER(TRIM(p.`EnergyRating`))";
        var parking="COALESCE(p.`ParkingTypesJson`,JSON_ARRAY(p.`ParkingType`))";
        var garage=$"EXISTS(SELECT 1 FROM {Items(parking)} j WHERE TRIM(j.`Value`) COLLATE utf8mb4_0900_ai_ci IN ('Garázs','Mélygarázs','Teremgarázs'))";
        var driveway=$"EXISTS(SELECT 1 FROM {Items(parking)} j WHERE TRIM(j.`Value`) COLLATE utf8mb4_0900_ai_ci IN ('Fedett beálló','Udvari beálló'))";
        var floorKnown="(p.`Floor` IS NOT NULL AND p.`Floor` BETWEEN -5 AND 200 AND (p.`Floor`=0.5 OR MOD(p.`Floor`,1)=0))";
        var quality=new[]{
            $"GREATEST(0,{condition})/3.0*0.05",
            $"CASE WHEN {building}='Passzívház' THEN 0.02 WHEN {building} IN ('Tégla','Kő és tégla','Fa','Rönkház','Könnyűszerkezet') THEN 0.015 WHEN {building}='Panel' THEN 0.01 WHEN {building}<>'' THEN 0.005 ELSE 0 END",
            $"CASE WHEN {age}<0 THEN 0 ELSE (4-{age})/4.0*0.025 END",
            $"CASE {view} WHEN 'Panorámás' THEN 0.015 WHEN 'Kertre néző' THEN 0.01 WHEN 'Udvari' THEN 0.005 ELSE 0 END",
            $"CASE WHEN {heating}='Hőszivattyú' THEN 0.025 WHEN {heating} IN ('Gázkazán / cirkó','Távfűtés','Házközponti fűtés') THEN 0.015 WHEN {heating}<>'' AND {heating}<>'Nincs fűtés' THEN 0.005 ELSE 0 END",
            "CASE WHEN p.`Insulated`=1 THEN 0.015 ELSE 0 END",
            $"CASE WHEN REGEXP_LIKE({energy},'^(AA?|A[1-4])[+]{{0,3}}$') THEN 0.02 WHEN REGEXP_LIKE({energy},'^BB?[+]{{0,3}}$') THEN 0.015 WHEN REGEXP_LIKE({energy},'^CC?[+]{{0,3}}$') THEN 0.005 ELSE 0 END",
            "CASE WHEN p.`AirConditioning`=1 THEN 0.01 ELSE 0 END",
            $"CASE WHEN {flat} AND p.`PrivateGarden`=1 THEN 0.015 ELSE 0 END",
            "CASE WHEN p.`SolarPanels`=1 THEN 0.015 ELSE 0 END",
            $"CASE WHEN {garage} THEN 0.015 WHEN {driveway} THEN 0.01 ELSE 0 END",
            $"CASE WHEN {Canonical("p.`CeilingHeight`",PropertyAttributes.CeilingHeights)}='3 m feletti' THEN 0.005 ELSE 0 END",
            $"CASE WHEN NOT {house} AND {floorKnown} AND p.`Floor` BETWEEN 0 AND 3 THEN 0.005 ELSE 0 END",
            $"CASE WHEN NOT {house} AND p.`Balcony`=1 THEN 0.01 ELSE 0 END",
            $"CASE WHEN NOT {house} AND p.`Elevator`=1 THEN 0.01 ELSE 0 END",
            "CASE WHEN "+Equal("p.`Type`","Üzlethelyiség")+" THEN 0 ELSE LEAST(1,GREATEST(0,p.`Rooms`)/(p.`Area`/25.0))*0.005 END"
        };
        return $"CASE WHEN p.`Area`<=0 OR p.`Price`<=0 THEN 0 WHEN {land} THEN p.`Area`/(p.`Price`/1000000.0)*(1+LEAST(0.25,{landQuality})) ELSE (p.`Area`+CASE WHEN {house} THEN 0.04*LEAST(GREATEST(0,COALESCE(p.`LotArea`,0)),5*p.`Area`) ELSE 0 END)/(p.`Price`/1000000.0)*(1+LEAST(0.25,{string.Join("+",quality)})) END";
    }
}
