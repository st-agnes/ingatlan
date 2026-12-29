using System.Text.Json;
using System.Text.Json.Nodes;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class MatchingRankingTests
{
    private static readonly Guid Seller = Guid.Parse("00000000-0000-4000-8000-000000000001");
    private static readonly Guid Buyer = Guid.Parse("00000000-0000-4000-8000-000000000002");
    private static Property Home() => new() {
        OwnerId = Seller, LocationId = "city:Debrecen", City = "Debrecen", Type = "Lakás",
        Price = 80_000_000m, Area = 60m, Rooms = 3m
    };
    private static SearchRequest Wanted() => new() {
        OwnerId = Buyer, LocationIdsJson = "[\"city:Debrecen\"]", City = "Debrecen", Type = "Lakás"
    };
    private static MatchEvaluation Match(Property p, SearchRequest s) => MatchingRanking.Evaluate(p, MatchingRanking.Prepare(s));

    [Fact]
    public void ExactPairsHaveOneHundredWithoutABaseOrAmenityBonus()
    {
        var q = Wanted(); q.MaxPrice = 100_000_000m;
        foreach (var price in new[] { 60_000_000m, 80_000_000m, 100_000_000m })
        {
            var p = Home(); p.Price = price;
            Assert.True(Match(p, q).IsExact); Assert.Equal(100, Match(p, q).Score);
            p.Balcony = p.Elevator = true; Assert.Equal(100, Match(p, q).Score);
        }
        var house = Home(); house.Type = q.Type = "Ház";
        Assert.Equal(100, Match(house, q).Score);
    }

    [Fact]
    public void TypeLocationSelfAndArchiveAreHardGatesEvenWhenEverythingElseMatches()
    {
        var q = Wanted(); var p = Home();
        p.Type = "Ház"; Assert.False(Match(p, q).Eligible);
        p.Type = "Lakás"; p.LocationId = "city:Szeged"; Assert.False(Match(p, q).Eligible);
        p.LocationId = "city:missing"; Assert.False(Match(p, q).Eligible);
        p.LocationId = "area:Debrecen"; Assert.False(Match(p, q).Eligible);
        p.LocationId = "city:Debrecen"; p.OwnerId = Buyer; Assert.False(Match(p, q).Eligible);
        p.OwnerId = Seller; p.Archived = true; Assert.False(Match(p, q).Eligible);
        p.Archived = false; q.Archived = true; Assert.False(Match(p, q).Eligible);
        q.Archived = false; p.Paused = true; Assert.False(Match(p, q).Eligible);
        p.Paused = false; q.Paused = true; Assert.False(Match(p, q).Eligible);
        q.Paused = false; q.Type = "Bármilyen"; Assert.False(Match(p, q).Eligible);
    }

    [Fact]
    public void ZeroScoresAndHardExclusionsExplainKnownCriteriaWithoutChangingEligibility()
    {
        var q = Wanted(); q.MaxPrice = 1_000_000m; q.MinArea = 50; q.MinRooms = 4;
        var p = Home(); p.Price = 10_000_000_000m;
        var zero = Match(p, q);
        Assert.True(zero.Eligible); Assert.False(zero.IsExact); Assert.Equal(0, zero.Score);
        Assert.False(zero.MatchDetails.Single(value => value.Key == "price").Matches);
        Assert.False(zero.MatchDetails.Single(value => value.Key == "rooms").Matches);
        Assert.True(zero.MatchDetails.Single(value => value.Key == "area").Matches);
        p.Type = "Ház";
        var wrongType = Match(p, q);
        Assert.False(wrongType.Eligible); Assert.False(wrongType.IsExact); Assert.Equal(0, wrongType.Score);
        Assert.Equal(new MatchCriterion("type", "Ingatlantípus", "Lakás", "Ház", false), wrongType.MatchDetails.Single(value => value.Key == "type"));
        Assert.True(wrongType.MatchDetails.Single(value => value.Key == "area").Matches);
        p.Type = "Lakás"; p.LocationId = "city:Szeged"; p.City = "Szeged";
        foreach (var distance in new double?[] { null, -1, double.NaN, double.PositiveInfinity })
        {
            var result = MatchingRanking.Evaluate(p, MatchingRanking.Prepare(q), locationDistanceKm: distance);
            Assert.False(result.Eligible); Assert.Equal(0, result.Score);
            Assert.Equal(new MatchCriterion("location", "Helyszín", "Debrecen", "Szeged", false), result.MatchDetails.Single(value => value.Key == "location"));
            var lean = MatchingRanking.Evaluate(p, MatchingRanking.Prepare(q), includeReasons: false, locationDistanceKm: distance);
            Assert.Empty(lean.MatchDetails); Assert.Empty(lean.Reasons);
        }
        p.LocationId = "city:missing";
        Assert.Equal("Nincs megadva", Match(p, q).MatchDetails.Single(value => value.Key == "location").Actual);
    }

    [Fact]
    public void StreetOnlyExclusionExplainsPublicBudgetWithoutRevealingTheHiddenAddress()
    {
        var street = StreetCatalog.All.First(value => value.City == "Debrecen");
        var p = Home(); p.HideStreet = true; p.StreetId = street.Id; p.Street = "PRIVATE-STREET"; p.HouseNumber = "PRIVATE-HOUSE";
        p.Latitude = 47.123456; p.Longitude = 21.654321;
        var q = Wanted(); q.LocationIdsJson = JsonSerializer.Serialize(new[] { street.Id });
        q.MaxPrice = 987_654_321m; q.PublicMaxPrice = 70_000_000m; q.MinArea = 50;
        var prepared = MatchingRanking.Prepare(q, sellerPerspective: true);
        var result = MatchingRanking.Evaluate(p, prepared, locationDistanceKm: 1);
        Assert.False(result.Eligible); Assert.Equal(0, result.Score);
        Assert.Equal("legfeljebb 70 M Ft", result.MatchDetails.Single(value => value.Key == "price").Expected);
        Assert.True(result.MatchDetails.Single(value => value.Key == "area").Matches);
        var json = JsonSerializer.Serialize(result.MatchDetails);
        foreach (var secret in new[] { "PRIVATE-STREET", "PRIVATE-HOUSE", "987654321", "987,654321", "47.123456", "21.654321" }) Assert.DoesNotContain(secret, json);
        Assert.Empty(MatchingRanking.Evaluate(p, prepared, includeReasons: false).MatchDetails);
    }

    [Fact]
    public void CanonicalAreasAndBudapestDistrictsKeepTheirLocationMeaning()
    {
        var p = Home(); var q = Wanted(); q.LocationIdsJson = "[\"area:Debrecen\"]";
        p.LocationId = "city:Hajdúsámson"; Assert.Equal(100, Match(p, q).Score);
        p.LocationId = "district:Budapest:2"; p.City = "Budapest"; p.District = "II.";
        q.LocationIdsJson = "[\"city:Budapest\"]"; Assert.Equal(100, Match(p, q).Score);
        q.LocationIdsJson = "[\"district:Budapest:13\"]"; Assert.False(Match(p, q).Eligible);
        q.LocationIdsJson = "[\"area:Budapest\"]";
        var prepared = MatchingRanking.Prepare(q);
        Assert.Contains("Budapest", prepared.Cities); Assert.Contains("Solymár", prepared.Cities);
        Assert.True(MatchingRanking.Evaluate(p, prepared).Eligible);
    }

    [Theory]
    [InlineData(100_000_000, 100)] [InlineData(110_000_000, 90)]
    [InlineData(120_000_000, 80)] [InlineData(150_000_000, 58)] [InlineData(200_000_000, 33)]
    public void PriceDeviationUsesRelativeDistanceAndKeepsInclusiveBounds(int price, int expected)
    {
        var p = Home(); p.Price = price; var q = Wanted(); q.MaxPrice = 100_000_000;
        Assert.Equal(expected, Match(p, q).Score);
        Assert.Equal(expected == 100, Match(p, q).IsExact);
    }

    [Fact]
    public void TinyFailuresNeverRoundToOneHundredAndSmallPriceUnitsRemainProportional()
    {
        var p = Home(); var q = Wanted(); q.MaxPrice = 100_000_000m; p.Price = 100_000_001m;
        Assert.Equal(99, Match(p, q).Score);
        q.MaxPrice = 500_000m; p.Price = 600_000m; Assert.Equal(80, Match(p, q).Score);
        q.MaxPrice = 0; Assert.Equal(33, Match(p, q).Score);
        q.MaxPrice = null; q.MinPrice = 500_000m; p.Price = 400_000m;
        Assert.Equal(94, Match(p, q).Score); // Fixed weights are not renormalized by the selected criteria.
    }

    [Fact]
    public void MaximumPriceThenMinimumRoomsThenMinimumAreaHaveDecreasingImportance()
    {
        var q = Wanted(); q.MaxPrice = 100_000_000m; q.MinRooms = 4; q.MinArea = 80;
        var p = Home(); p.Price = 150_000_000m; p.Rooms = 4; p.Area = 80;
        var price = Match(p, q).Score;
        p.Price = 100_000_000m; p.Rooms = 2; var rooms = Match(p, q).Score;
        p.Rooms = 4; p.Area = 40; var area = Match(p, q).Score;
        Assert.True(price < rooms && rooms < area);
    }

    [Fact]
    public void MinimumRoomAndAreaShortfallsUseTheirOwnRelativeDeviation()
    {
        var p = Home(); p.Rooms = 2; var q = Wanted(); q.MinRooms = 3;
        Assert.Equal(70, Match(p, q).Score);
        p.Rooms = 2.5m; q.MinRooms = 4; Assert.Equal(67, Match(p, q).Score);
        q.MinRooms = null; q.MinArea = 50; p.Area = 40; Assert.Equal(82, Match(p, q).Score);
    }

    [Fact]
    public void SevereAreaShortageCannotBeDilutedByOtherwiseSatisfiedCriteria()
    {
        var p = Home(); p.Area = 50; p.Condition = "Jó"; p.Building = "Tégla";
        p.Floor = 2; p.Balcony = p.Elevator = true;
        var q = Wanted(); q.MinArea = 250;
        var onlyArea = Match(p, q);
        Assert.Equal(45, onlyArea.Score);
        Assert.InRange(Math.Abs(onlyArea.DistanceSquared - .64d), 0d, 1e-12);
        q.MaxPrice = 100_000_000; q.MinRooms = 1; q.MaxArea = 300;
        q.ConditionsJson = "[\"Jó\"]"; q.BuildingsJson = "[\"Tégla\"]";
        q.FloorsJson = "[2]"; q.Balcony = q.Elevator = true;
        var withSatisfiedCriteria = Match(p, q);
        Assert.Equal(onlyArea.Score, withSatisfiedCriteria.Score);
        Assert.Equal(onlyArea.DistanceSquared, withSatisfiedCriteria.DistanceSquared);
        Assert.All(withSatisfiedCriteria.MatchDetails.Where(value => value.Key != "area"), value => Assert.True(value.Matches));
    }

    [Fact]
    public void NumericOverrunsContinueToGrowRatherThanSaturatingAtOneHundredPercent()
    {
        var p = Home(); var q = Wanted(); q.MaxPrice = 100_000_000;
        p.Price = 200_000_000; var twice = Match(p, q);
        p.Price = 400_000_000; var fourTimes = Match(p, q);
        Assert.Equal(33, twice.Score); Assert.Equal(4, fourTimes.Score);
        Assert.True(fourTimes.DistanceSquared > twice.DistanceSquared);
        q = Wanted(); q.MaxArea = 50; p.Area = 250;
        Assert.Equal(20, Match(p, q).Score);
    }

    [Fact]
    public void VerifiedNearbyDistanceAddsAnIndependentLocationPenaltyWithoutCreatingPerfectMatches()
    {
        var p = Home(); p.LocationId = "city:Szeged"; p.City = "Szeged";
        var prepared = MatchingRanking.Prepare(Wanted());
        var near = MatchingRanking.Evaluate(p, prepared, locationDistanceKm: 1);
        var far = MatchingRanking.Evaluate(p, prepared, locationDistanceKm: 20);
        Assert.True(near.Eligible); Assert.False(near.IsExact);
        Assert.Equal(94, near.Score); Assert.Equal(29, far.Score);
        Assert.True(near.DistanceSquared < far.DistanceSquared);
        var detail = Assert.Single(near.MatchDetails.Where(value => value.Key == "location"));
        Assert.False(detail.Matches); Assert.Contains("Debrecen", detail.Expected);
        Assert.Equal(99, MatchingRanking.Evaluate(p, prepared, locationDistanceKm: 0).Score);
        foreach (var invalid in new[] { -1d, double.NaN, double.PositiveInfinity })
            Assert.False(MatchingRanking.Evaluate(p, prepared, locationDistanceKm: invalid).Eligible);
        p.LocationId = "city:missing";
        Assert.False(MatchingRanking.Evaluate(p, prepared, locationDistanceKm: 1).Eligible);
    }

    [Fact]
    public void ConditionUsesTheWorstAllowedThresholdAndUnknownDataIsNotExact()
    {
        var q = Wanted(); q.ConditionsJson = "[\"Jó\",\"Új/felújított\"]";
        var p = Home(); var scores = new[] { 67, 82, 100, 100 };
        for (var i = 0; i < PropertyAttributes.Conditions.Length; i++)
        { p.Condition = PropertyAttributes.Conditions[i]; Assert.Equal(scores[i], Match(p, q).Score); }
        p.Condition = "Felújított"; Assert.Equal(100, Match(p, q).Score);
        p.Condition = ""; Assert.Equal(55, Match(p, q).Score);
        q.ConditionsJson = "[\"Átlagos\"]"; p.Condition = "Jó";
        Assert.True(Rules.Compatible(p, q)); Assert.Equal(100, Rules.Score(p, q));
    }

    [Fact]
    public void FloorUsesNearestSelectedLevelAndNormalizesTheOldElevenPlusBucket()
    {
        var q = Wanted(); q.FloorsJson = "[1,5]"; var p = Home();
        p.Floor = 4; Assert.Equal(90, Match(p, q).Score);
        p.Floor = 3; Assert.Equal(82, Match(p, q).Score);
        p.Floor = null; Assert.Equal(61, Match(p, q).Score);
        q.FloorsJson = "[11]"; p.Floor = 27; Assert.Equal(100, Match(p, q).Score);
        q.FloorsJson = "[0]"; p.Floor = -1; Assert.Equal(90, Match(p, q).Score);
    }

    [Fact]
    public void UnknownSelectedCategoriesArePartialAndLegacyCanonicalLabelsRemainUsable()
    {
        var p = Home(); var q = Wanted();
        q.BuildingsJson = "[\"Tégla\",\"Panel\"]"; q.HeatingTypesJson = "[\"Gázkazán\"]";
        q.ConstructionAgesJson = "[\"10 évnél fiatalabb\"]"; q.ViewsJson = "[\"Kertre néző\"]"; q.CeilingHeight = "3 m alatti";
        Assert.False(Match(p, q).IsExact);
        p.Building = "panel"; p.HeatingType = "gázkazán"; p.ConstructionAge = "10 évnél fiatalabb";
        p.View = "kertre néző"; p.CeilingHeight = "3 m alatti"; Assert.Equal(100, Match(p, q).Score);
        q = Wanted(); q.ConstructionAgesJson = "[\"10 évnél fiatalabb\"]"; p.ConstructionAge = "10–30 év közötti";
        Assert.Equal(97, Match(p, q).Score);
    }

    [Fact]
    public void HousesIgnoreIrrelevantOldApartmentPreferences()
    {
        var p = Home(); p.Type = "Ház"; var q = Wanted(); q.Type = "Ház";
        q.FloorsJson = "[11]"; q.Balcony = q.Elevator = true;
        Assert.Equal(100, Match(p, q).Score);
        Assert.Equal(MatchingRanking.Specificity(WantedHouse()), MatchingRanking.Specificity(q));
    }
    private static SearchRequest WantedHouse() { var q = Wanted(); q.Type = "Ház"; return q; }

    [Fact]
    public void OtherExistingSearchBoundsAndViewsStillAffectThePercentage()
    {
        var p = Home(); var q = Wanted(); p.Price = 40_000_000m; q.MinPrice = 50_000_000m;
        Assert.Equal(94, Match(p, q).Score);
        q = Wanted(); p.Area = 90; q.MaxArea = 60; Assert.Equal(82, Match(p, q).Score);
        q = Wanted(); p.Rooms = 6; q.MaxRooms = 3; Assert.Equal(67, Match(p, q).Score);
        q = Wanted(); q.ViewsJson = "[\"Kertre néző\"]"; p.View = "Utcai"; Assert.Equal(90, Match(p, q).Score);
    }

    [Fact]
    public void ValueForMoneyKeepsPriceLivingAreaAndBoundedPlotAboveSmallQualityBonuses()
    {
        var p = Home(); p.Area = 100; p.Price = 100_000_000m; p.Rooms = 4;
        var baseline = MatchingRanking.ValueForMoney(p);
        p.Price = 80_000_000m; Assert.True(MatchingRanking.ValueForMoney(p) > baseline);
        p.Price = 100_000_000m; p.Condition = "Új/felújított"; p.Insulated = true;
        Assert.True(MatchingRanking.ValueForMoney(p) > baseline);
        p.Type = "Ház"; p.LotArea = 500; var capped = MatchingRanking.ValueForMoney(p);
        p.LotArea = 50000; Assert.Equal(capped, MatchingRanking.ValueForMoney(p));
        p.Area = 200; p.Rooms = 8; Assert.True(MatchingRanking.ValueForMoney(p) > capped);
        p.Price = 0; Assert.Equal(0m, MatchingRanking.ValueForMoney(p));
    }

    [Fact]
    public void SpecificityIncreasesWithRestrictionsNarrowBoundsAndFewerAlternatives()
    {
        var broad = Wanted(); var q = Wanted(); q.MinPrice = 70_000_000m; q.MaxPrice = 90_000_000m;
        q.MinRooms = 2; q.MaxRooms = 3; q.MinArea = 50; q.MaxArea = 70;
        q.ConditionsJson = "[\"Jó\"]"; q.BuildingsJson = "[\"Tégla\"]"; q.FloorsJson = "[1]"; q.Balcony = q.Elevator = true;
        Assert.True(MatchingRanking.Specificity(q) > MatchingRanking.Specificity(broad));
        q = Wanted(); q.MinPrice = 90_000_000m; q.MaxPrice = 100_000_000m; var narrow = MatchingRanking.Specificity(q);
        q.MinPrice = 10_000_000m; Assert.True(narrow > MatchingRanking.Specificity(q));
        q = Wanted(); q.BuildingsJson = "[\"Tégla\"]"; var one = MatchingRanking.Specificity(q);
        q.BuildingsJson = "[\"Tégla\",\"Panel\"]"; Assert.True(one > MatchingRanking.Specificity(q));
        q = Wanted(); var local = MatchingRanking.Specificity(q); q.LocationIdsJson = "[\"city:Debrecen\",\"city:Szeged\",\"city:Pécs\"]";
        Assert.True(local > MatchingRanking.Specificity(q));
    }

    [Fact]
    public void CompiledSearchSnapshotsFiltersForRepeatedLeanEvaluationsWithoutReasons()
    {
        var q = Wanted(); q.MaxPrice = 100_000_000m; q.BuildingsJson = "[\"Tégla\"]";
        var compiled = MatchingRanking.Prepare(q); var p = Home(); p.Building = "Tégla";
        q.MaxPrice = 1; q.BuildingsJson = "[\"Panel\"]"; q.LocationIdsJson = "[\"city:Szeged\"]";
        for (var i = 0; i < 10000; i++)
        {
            var result = MatchingRanking.Evaluate(p, compiled, includeReasons: false);
            Assert.Equal(100, result.Score); Assert.Empty(result.Reasons); Assert.Empty(result.MatchDetails);
        }
        Assert.NotEmpty(MatchingRanking.Evaluate(p, compiled).Reasons);
        Assert.Equal(80_000_000m, p.Price); Assert.Equal("Tégla", p.Building);
    }

    [Fact]
    public void PartialExplanationsContainSpecificRequestedAndActualValuesAndSuccessfulCriteria()
    {
        var p = Home(); p.Price = 95_000_000m; p.Condition = "Átlagos"; p.Floor = 2;
        p.Building = "Tégla"; p.HeatingType = "Gázkazán";
        var s = Wanted(); s.MaxPrice = 80_000_000m; s.MinRooms = 4; s.MinArea = 50;
        s.ConditionsJson = "[\"Jó\",\"Új/felújított\"]"; s.FloorsJson = "[1,5]"; s.Elevator = true;
        s.BuildingsJson = "[\"Tégla\"]"; s.HeatingTypesJson = "[\"Gázkazán\"]";
        var result = Match(p, s); var details = result.MatchDetails.ToDictionary(value => value.Key);
        Assert.False(result.IsExact);
        Assert.Equal(new MatchCriterion("rooms", "Szobaszám", "legalább 4 szoba", "3 szoba", false), details["rooms"]);
        Assert.Equal(new MatchCriterion("price", "Ár", "legfeljebb 80 M Ft", "95 M Ft", false), details["price"]);
        Assert.Equal(new MatchCriterion("area", "Alapterület", "legalább 50 m²", "60 m²", true), details["area"]);
        Assert.Equal("Jó vagy jobb", details["condition"].Expected); Assert.Equal("Átlagos", details["condition"].Actual);
        Assert.Equal("1. emelet vagy 5. emelet", details["floor"].Expected); Assert.Equal("2. emelet", details["floor"].Actual);
        Assert.Equal("Van lift", details["elevator"].Expected); Assert.Equal("Nincs lift", details["elevator"].Actual);
        foreach (var key in new[] { "location", "type", "area", "building", "heatingType" }) Assert.True(details[key].Matches);
    }

    [Fact]
    public void ExplanationsRespectBoundsAliasesNinePlusUnknownValuesAndHouseApplicability()
    {
        var p = Home(); p.Price = 80_500_000m; p.Rooms = 3.5m;
        var q = Wanted(); q.MinPrice = 60_000_000m; q.MaxPrice = 100_000_000m;
        q.MinRooms = 2.5m; q.MaxRooms = 4; q.MinArea = 50; q.MaxArea = 70;
        var details = Match(p, q).MatchDetails.ToDictionary(value => value.Key);
        Assert.Equal("2,5–4 szoba", details["rooms"].Expected); Assert.Equal("80,5 M Ft", details["price"].Actual);
        q = Wanted(); q.FloorsJson = "[11]"; q.ConditionsJson = "[\"Jó\"]"; p.Floor = 27; p.Condition = "Felújított";
        var result = Match(p, q); details = result.MatchDetails.ToDictionary(value => value.Key);
        Assert.Equal("8. emelet vagy afölötti", details["floor"].Expected); Assert.Equal("27. emelet", details["floor"].Actual);
        Assert.All(result.MatchDetails, value => Assert.True(value.Matches));
        q = Wanted(); q.BuildingsJson = "[\"Panel\",\"Tégla\"]"; q.HeatingTypesJson = "[\"Nincs fűtés\"]";
        details = Match(p, q).MatchDetails.ToDictionary(value => value.Key);
        Assert.Equal("Tégla vagy Panel", details["building"].Expected); Assert.Equal("Nincs megadva", details["building"].Actual);
        Assert.False(details["heatingType"].Matches);
        q = WantedHouse(); q.FloorsJson = "[11]"; q.Elevator = q.Balcony = true; p.Type = "Ház";
        Assert.Equal(new[] { "location", "type" }, Match(p, q).MatchDetails.Select(value => value.Key));
        var wrongType = Match(p, Wanted());
        Assert.False(wrongType.Eligible);
        Assert.False(wrongType.MatchDetails.Single(value => value.Key == "type").Matches);
    }

    [Fact]
    public void BrowserAndBackendConsumeTheSameFixedCrossLanguageFixtures()
    {
        using var stream = typeof(MatchingRankingTests).Assembly.GetManifestResourceStream("Otthonra.Tests.MatchingRankingCases.json");
        using var fixtures = JsonDocument.Parse(stream!);
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        foreach (var item in fixtures.RootElement.EnumerateArray())
        {
            var p = Home(); p.Price /= 1_000_000m;
            var property = Merge(p, item.GetProperty("property"), options);
            var search = Merge(Wanted(), item.GetProperty("search"), options);
            property.Price *= 1_000_000m;
            search.MinPrice *= 1_000_000m; search.MaxPrice *= 1_000_000m; search.PublicMaxPrice *= 1_000_000m;
            var rawSearch = item.GetProperty("search");
            if (rawSearch.TryGetProperty("locationIds", out var ids)) search.LocationIdsJson = ids.GetRawText();
            if (rawSearch.TryGetProperty("conditions", out var conditions)) search.ConditionsJson = conditions.GetRawText();
            if (rawSearch.TryGetProperty("buildings", out var buildings)) search.BuildingsJson = buildings.GetRawText();
            if (rawSearch.TryGetProperty("heatingTypes", out var heating)) search.HeatingTypesJson = heating.GetRawText();
            if (rawSearch.TryGetProperty("constructionAges", out var ages)) search.ConstructionAgesJson = ages.GetRawText();
            if (rawSearch.TryGetProperty("views", out var views)) search.ViewsJson = views.GetRawText();
            if (rawSearch.TryGetProperty("floors", out var floors)) search.FloorsJson = floors.GetRawText();
            foreach (var (field, propertyName) in new[] {
                ("landTypes", "LandTypesJson"), ("landPositions", "LandPositionsJson"), ("landZones", "LandZonesJson"),
                ("landElectricityOptions", "LandElectricityOptionsJson"), ("landWaterOptions", "LandWaterOptionsJson"),
                ("landGasOptions", "LandGasOptionsJson"), ("landSewerOptions", "LandSewerOptionsJson") })
                if (rawSearch.TryGetProperty(field, out var choices)) typeof(SearchRequest).GetProperty(propertyName)!.SetValue(search, choices.GetRawText());
            var sellerPerspective = item.TryGetProperty("perspective", out var perspective) && perspective.GetString() == "seller";
            var locationDistanceKm = item.TryGetProperty("locationDistanceKm", out var distance) ? distance.GetDouble() : (double?)null;
            var result = MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search, sellerPerspective), locationDistanceKm: locationDistanceKm);
            if (item.TryGetProperty("eligible", out var eligible)) Assert.Equal(eligible.GetBoolean(), result.Eligible);
            if (item.TryGetProperty("score", out var score))
            {
                Assert.Equal(score.GetInt32(), result.Score);
                Assert.Equal(score.GetInt32() == 100, result.IsExact);
            }
            if (item.TryGetProperty("specificity", out var specificity)) Assert.Equal(specificity.GetInt32(), MatchingRanking.Specificity(search, sellerPerspective));
            if (item.TryGetProperty("valueForMoney", out var value))
                Assert.InRange(Math.Abs((double)MatchingRanking.ValueForMoney(property) - value.GetDouble()), 0d, 1e-8);
            if (item.TryGetProperty("matchDetails", out var details))
                Assert.Equal(details.Deserialize<MatchCriterion[]>(options)!, result.MatchDetails);
        }
    }

    [Fact]
    public void LandMatchingExplainsOnlyLandFactsAndEverySelectedCriterionMustHold()
    {
        var p = Home(); p.Type = "Telek"; p.Area = 800; p.Rooms = 0;
        p.LandType = "Lakóövezeti telek"; p.LandPosition = "Belterület"; p.LandZone = "Lke";
        p.MaxBuildability = 30; p.MaxBuildingHeight = 6;
        p.LandElectricity = "plot"; p.LandWater = "street"; p.LandGas = "none"; p.LandSewer = "plot";
        var q = Wanted(); q.Type = "Telek"; q.MinArea = 700; q.MaxArea = 1000;
        q.LandTypesJson = "[\"Lakóövezeti telek\",\"Üdülőövezeti telek\"]";
        q.LandPositionsJson = "[\"Belterület\"]"; q.LandZonesJson = "[\"Lke\",\"Lf\"]";
        q.MinBuildability = 30; q.MinBuildingHeight = 6;
        q.LandElectricityOptionsJson = "[\"plot\",\"street\"]"; q.LandWaterOptionsJson = "[\"street\"]";
        q.LandGasOptionsJson = "[\"none\"]"; q.LandSewerOptionsJson = "[\"plot\"]";
        q.MinRooms = 20; q.FloorsJson = "[11]"; q.ConditionsJson = "[\"Új/felújított\"]";
        q.HeatingTypesJson = "[\"Hőszivattyú\"]"; q.MinEnergyRating = "A+++";
        var result = Match(p, q);
        Assert.Equal(100, result.Score); Assert.True(result.IsExact);
        Assert.All(result.MatchDetails, row => Assert.True(row.Matches));
        Assert.Equal(new[] { "location", "type", "area", "landType", "landPosition", "landZone", "minBuildability", "minBuildingHeight", "landElectricity", "landWater", "landGas", "landSewer" }, result.MatchDetails.Select(row => row.Key));
        Assert.Equal("Telekterület", result.MatchDetails.Single(row => row.Key == "area").Label);
        Assert.Equal("Telken belül vagy Utcában", result.MatchDetails.Single(row => row.Key == "landElectricity").Expected);
        Assert.Equal("legalább 30 %", result.MatchDetails.Single(row => row.Key == "minBuildability").Expected);
        foreach (var field in new[] { "LandType", "LandPosition", "LandZone", "MaxBuildability", "MaxBuildingHeight", "LandElectricity", "LandWater", "LandGas", "LandSewer" })
        {
            var member = typeof(Property).GetProperty(field)!; var saved = member.GetValue(p);
            member.SetValue(p, field.StartsWith("Max", StringComparison.Ordinal) ? null : "");
            Assert.False(Match(p, q).IsExact); member.SetValue(p, saved);
        }
        p.LandWater = "plot"; Assert.False(Match(p, q).IsExact); p.LandWater = "street";
        p.MaxBuildability = 80; p.MaxBuildingHeight = 12; Assert.True(Match(p, q).IsExact);
        Assert.Empty(MatchingRanking.Evaluate(p, MatchingRanking.Prepare(q), includeReasons: false).MatchDetails);
    }

    [Fact]
    public void LandFocusAndValueIgnoreResidentialFactsAndRewardLandCapacityAndUtilities()
    {
        var p = Home(); p.Type = "Telek"; p.Area = 800; p.Price = 40_000_000; p.Rooms = 0;
        var q = Wanted(); q.Type = "Telek"; var broad = MatchingRanking.Specificity(q);
        q.MinRooms = 10; q.ConditionsJson = "[\"Új/felújított\"]"; q.FloorsJson = "[2]";
        q.AirConditioning = true; q.HeatingTypesJson = "[\"Hőszivattyú\"]";
        Assert.Equal(broad, MatchingRanking.Specificity(q));
        q.LandTypesJson = "[\"Lakóövezeti telek\"]"; q.MinBuildability = 30; q.LandElectricityOptionsJson = "[\"plot\"]";
        var focused = MatchingRanking.Specificity(q); Assert.True(focused > broad);
        q.MinBuildability = 60; Assert.True(MatchingRanking.Specificity(q) > focused); q.MinBuildability = 30;
        q.LandTypesJson = "[\"Lakóövezeti telek\",\"Ipari telek\"]"; Assert.True(MatchingRanking.Specificity(q) < focused);
        Assert.Equal(20m, MatchingRanking.ValueForMoney(p));
        p.Rooms = 10; p.LotArea = 50000; p.Condition = "Új/felújított"; p.Building = "Passzívház";
        p.EnergyRating = "A+++"; p.HeatingType = "Hőszivattyú"; p.Floor = 2; p.Elevator = true; p.Balcony = p.SolarPanels = true;
        Assert.Equal(20m, MatchingRanking.ValueForMoney(p));
        p.LandElectricity = "street"; var street = MatchingRanking.ValueForMoney(p);
        p.LandElectricity = "plot"; Assert.True(MatchingRanking.ValueForMoney(p) > street);
        p.MaxBuildability = 100; p.MaxBuildingHeight = 12; p.LandWater = p.LandGas = p.LandSewer = "plot";
        Assert.Equal(24m, MatchingRanking.ValueForMoney(p));
    }

    private static T Merge<T>(T original, JsonElement patch, JsonSerializerOptions options)
    {
        var node = JsonSerializer.SerializeToNode(original, options)!.AsObject();
        foreach (var field in patch.EnumerateObject()) node[field.Name] = JsonNode.Parse(field.Value.GetRawText());
        return node.Deserialize<T>(options)!;
    }
}
