using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class PropertyAttributeTests
{
    private static PropertyInput PropertyInput() => new(
        "Világos otthon", "Budapest", "XIII.", "Újlipótváros", null, "Kellemes otthon.",
        "Lakás", 80_000_000m, 70m, 3m, 2, "Jó", null, false, false, [],
        LocationId: "district:Budapest:13", BuildingFloors: 5);
    private static SearchInput SearchInput() => new(
        "Otthont keresünk", "Budapest", null, "Világos lakást keresünk.", "Lakás",
        null, 100_000_000m, null, null, null, null, false, false, null, null,
        LocationIds: ["city:Budapest"]);
    private static (Property Property, SearchRequest Search) Pair()
    {
        var property = new Property { OwnerId = Guid.NewGuid() };
        var search = new SearchRequest { OwnerId = Guid.NewGuid() };
        Rules.Apply(property, PropertyInput());
        Rules.Apply(search, SearchInput());
        return (property, search);
    }
    private static JsonElement Field(JsonElement item, string name) =>
        item.EnumerateObject().Single(value => value.Name.Equals(name, StringComparison.OrdinalIgnoreCase)).Value;

    [Fact]
    public void ConstructionYearAndPrecisionReplaceThePersistedAgeCategory()
    {
        var property = new Property(); var current = DateTime.UtcNow.Year;
        foreach (var (year, exact) in new (int? Year, bool Exact)[] { (null, false), (1950, false), (1951, false), (current, true), (current - 20, false) })
        {
            Rules.Apply(property, PropertyInput() with { ConstructionYear = year, ConstructionYearExact = exact });
            Assert.Equal(year, property.ConstructionYear); Assert.Equal(exact, property.ConstructionYearExact);
        }
        foreach (var (year, exact) in new (int? Year, bool Exact)[] { (null, true), (1950, true), (1949, false), (current + 1, false) })
            Assert.Equal(400, Assert.Throws<ApiException>(() => Rules.Apply(property,
                PropertyInput() with { ConstructionYear = year, ConstructionYearExact = exact })).Status);
        Rules.Apply(property, PropertyInput() with { ConstructionAge = "31–40 év közötti" });
        Assert.Equal(current - 35, property.ConstructionYear); Assert.False(property.ConstructionYearExact);
        using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8,4,0))).Options);
        var entity = db.Model.FindEntityType(typeof(Property))!;
        Assert.Null(entity.FindProperty(nameof(Property.ConstructionAge)));
        Assert.NotNull(entity.FindProperty(nameof(Property.ConstructionYear)));
        var sql = db.Database.GenerateCreateScript(); Assert.Contains(ConstructionYears.ConstraintName, sql);
        Assert.Contains(ConstructionYears.ConstraintSql, sql);
    }

    [Fact]
    public void LegacyCategoryEchoOnAPriceOnlySavePreservesStoredYearAndPrecision()
    {
        var year = DateTime.UtcNow.Year - 28;
        foreach (var exact in new[] { false, true })
        {
            var original = PropertyInput() with { ConstructionYear = year, ConstructionYearExact = exact };
            var current = new Property(); var proposed = new Property();
            Rules.Apply(current, original); Rules.Apply(proposed, original);
            var oldClient = PropertyInput() with { Price = original.Price + 100_000, ConstructionAge = current.ConstructionAge };
            Rules.Apply(proposed, oldClient);
            Assert.Equal(year, proposed.ConstructionYear); Assert.Equal(exact, proposed.ConstructionYearExact);
            Assert.Equal(oldClient.Price, proposed.Price);
            Assert.False(PropertyParameterEdits.HasMaterialChanges(current, proposed), "A legacy price-only save cannot spend a material edit by rounding an unchanged year.");
            Rules.Apply(proposed, oldClient with { ConstructionAge = "31–40 év közötti" });
            Assert.Equal(DateTime.UtcNow.Year - 35, proposed.ConstructionYear); Assert.False(proposed.ConstructionYearExact);
            Rules.Apply(proposed, oldClient with { ConstructionAge = "" });
            Assert.Null(proposed.ConstructionYear); Assert.False(proposed.ConstructionYearExact);
            Rules.Apply(proposed, original);
            Rules.Apply(proposed, oldClient with { ConstructionAge = null, ConstructionYear = null, ConstructionYearExact = false });
            Assert.Null(proposed.ConstructionYear); Assert.False(proposed.ConstructionYearExact);
        }
        var created = new Property();
        Rules.Apply(created, PropertyInput() with { ConstructionAge = "10–30 év közötti" });
        Assert.Equal(DateTime.UtcNow.Year - 20, created.ConstructionYear); Assert.False(created.ConstructionYearExact);
    }

    [Fact]
    public void ConstructionYearClassificationAgesDynamicallyAndExactnessDoesNotChangeTheBucket()
    {
        foreach (var (age, rank) in new[] { (0,0), (9,0), (10,1), (30,1), (31,2), (40,2), (41,3), (50,3), (51,4) })
            Assert.Equal(rank, ConstructionYears.Rank(2026-age, 2026));
        Assert.Equal(-1, ConstructionYears.Rank(null, 2026)); Assert.Equal(-1, ConstructionYears.Rank(2027, 2026));
        Assert.Equal(0, ConstructionYears.Rank(2017, 2026)); Assert.Equal(1, ConstructionYears.Rank(2017, 2027));
        Assert.Equal("1950 vagy az előtti", ConstructionYears.Label(1950,false));
        Assert.Equal("2001 körüli", ConstructionYears.Label(2001,false)); Assert.Equal("2001", ConstructionYears.Label(2001,true));
        Assert.Equal("Nem adom meg / fogalmam sincs", ConstructionYears.Label(null,false));
    }

    [Fact]
    public void RequiredSellerDetailsAndUnspecifiedOptionalDetailsDoNotRestrictAnUnfilteredSearch()
    {
        var (property, search) = Pair();
        Assert.True(Rules.Compatible(property, search));
        Assert.Equal("Jó", property.Condition); Assert.Equal("", property.Building);
        Assert.Equal("", property.ConstructionAge); Assert.Equal("", property.View);
        Assert.Equal("", property.CeilingHeight); Assert.Equal(2m, property.Floor); Assert.Equal(5, property.BuildingFloors);
        Assert.Null(property.Insulated); Assert.Null(property.AirConditioning); Assert.Null(property.SolarPanels);
        Assert.Empty(Dto.Strings(search.ConditionsJson));
        Assert.Empty(Dto.Strings(search.BuildingsJson));
        Assert.Empty(Dto.Strings(search.ConstructionAgesJson));
        Assert.Empty(Dto.Strings(search.ViewsJson)); Assert.Empty(PropertyAttributes.Floors(search.FloorsJson));
    }

    [Fact]
    public void AlternativeChoicesWithinAFieldAreOrButDifferentFieldsAreAnd()
    {
        var (property, search) = Pair();
        Rules.Apply(property, PropertyInput() with {
            Condition = "Felújított", Building = "Panel", ConstructionAge = "31–40 év közötti",
            View = "Kertre néző", CeilingHeight = "3 m alatti", Floor = 12, BuildingFloors = 12
        });
        Rules.Apply(search, SearchInput() with {
            Conditions = ["Jó", "Új/felújított"], Buildings = ["Tégla", "Panel"],
            ConstructionAges = ["10 évnél fiatalabb", "31–40 év közötti"], Views = ["Kertre néző", "Panorámás"],
            CeilingHeight = "3 m alatti", Floors = [0, 11]
        });
        Assert.True(Rules.Compatible(property, search));
        property.Building = "Fa";
        Assert.False(Rules.Compatible(property, search));
        property.Building = "Panel"; property.View = "Utcai";
        Assert.False(Rules.Compatible(property, search));
    }

    [Theory]
    [InlineData("condition")]
    [InlineData("building")]
    [InlineData("constructionAge")]
    [InlineData("view")]
    [InlineData("ceilingHeight")]
    [InlineData("floor")]
    public void EverySelectedAttributeRequiresKnownMatchingSellerData(string attribute)
    {
        var (property, search) = Pair();
        // Matching still handles raw legacy/unknown data conservatively even
        // though new apartment saves require these facts.
        if (attribute == "condition") property.Condition = "";
        if (attribute == "floor") property.Floor = null;
        var input = attribute switch
        {
            "condition" => SearchInput() with { Conditions = ["Jó"] },
            "building" => SearchInput() with { Buildings = ["Tégla"] },
            "constructionAge" => SearchInput() with { ConstructionAges = ["10 évnél fiatalabb"] },
            "view" => SearchInput() with { Views = ["Panorámás"] },
            "ceilingHeight" => SearchInput() with { CeilingHeight = "3 m feletti" },
            _ => SearchInput() with { Floors = [0] }
        };
        Rules.Apply(search, input);
        Assert.False(Rules.Compatible(property, search));
    }

    [Theory]
    [InlineData(-1, -1, true)]
    [InlineData(0, -1, false)]
    [InlineData(-1, 0, false)]
    [InlineData(0, 0, true)]
    [InlineData(8, 8, true)]
    [InlineData(8, 9, true)]
    [InlineData(8, 10, true)]
    [InlineData(8, 11, true)]
    [InlineData(7, 8, false)]
    [InlineData(10, 11, true)]
    [InlineData(11, 11, true)]
    [InlineData(12, 11, true)]
    [InlineData(200, 11, true)]
    [InlineData(-2, -1, false)]
    public void FloorBucketsDistinguishBasementGroundAndNormalizeOldElevenSelection(int actual, int selected, bool expected)
    {
        var (property, search) = Pair();
        property.Floor = actual;
        Rules.Apply(search, SearchInput() with { Floors = [selected] });
        Assert.Equal(expected, Rules.Compatible(property, search));
    }

    [Fact]
    public void UnsupportedNewFloorsAreRejectedButAnExistingLegacyBasementLevelCanBeKept()
    {
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), PropertyInput() with { Floor = -2 }));
        var property = new Property { Floor = -2 };
        Rules.Apply(property, PropertyInput() with { Floor = -2 });
        Assert.Equal(-2m, property.Floor);
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), SearchInput() with { Floors = [-2] }));
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), SearchInput() with { Floors = [12] }));
    }

    [Theory]
    [InlineData("Felújított", "Új/felújított")]
    [InlineData("Újszerű", "Új/felújított")]
    [InlineData("Új építésű", "Új/felújított")]
    [InlineData("Jó állapotú", "Jó")]
    public void ExistingConditionLabelsRemainCompatibleWithoutRewritingTheStoredRow(string previous, string canonical)
    {
        var (property, search) = Pair();
        property.Condition = previous;
        Rules.Apply(search, SearchInput() with { Conditions = [canonical] });
        Assert.True(Rules.Compatible(property, search));
        using var dto = JsonDocument.Parse(JsonSerializer.Serialize(Dto.Property(property)));
        Assert.Equal(canonical, Field(dto.RootElement, "condition").GetString());
        Assert.Equal(previous, property.Condition);
    }

    [Fact]
    public void UnknownLegacyConditionCannotBeResavedWhileOptionalLegacyBuildingCanBePreserved()
    {
        var (property, search) = Pair();
        property.Condition = "Korábbi egyéni állapot";
        property.Building = "Korábbi egyéni szerkezet";
        Assert.Equal(400, Assert.Throws<ApiException>(() => Rules.Apply(property,
            PropertyInput() with { Condition = property.Condition, Building = property.Building })).Status);
        Assert.Equal("Korábbi egyéni állapot", property.Condition);
        Assert.Equal("Korábbi egyéni szerkezet", property.Building);
        Assert.True(Rules.Compatible(property, search));
        Rules.Apply(search, SearchInput() with { Conditions = ["Jó"] });
        Assert.False(Rules.Compatible(property, search));
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), PropertyInput() with { Condition = property.Condition }));
        Rules.Apply(property, PropertyInput() with { Building = property.Building });
        Assert.Equal("Jó", property.Condition); Assert.Equal("Korábbi egyéni szerkezet", property.Building);
        Assert.Throws<ApiException>(() => Rules.Apply(property, PropertyInput() with { Building = "Másik ismeretlen" }));
    }

    [Fact]
    public void ChoiceListsAreCanonicalDistinctBoundedAndRejectUnknownOrEmptyMembers()
    {
        var search = new SearchRequest();
        Rules.Apply(search, SearchInput() with { Conditions = ["jó", "Jó"], Buildings = ["tegla", "Tégla"], Floors = [0, 0, 11] });
        Assert.Equal(new[] { "Jó" }, Dto.Strings(search.ConditionsJson));
        Assert.Equal(new[] { "Tégla" }, Dto.Strings(search.BuildingsJson));
        Assert.Equal(new[] { 0m, 8m }, PropertyAttributes.Floors(search.FloorsJson));
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), SearchInput() with { Views = ["Ismeretlen"] }));
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), SearchInput() with { Conditions = [""] }));
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), SearchInput() with { Buildings = [null!] }));
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), SearchInput() with { CeilingHeight = "5 méter" }));
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), SearchInput() with { Views = Enumerable.Repeat("Utcai", 100).ToArray() }));
    }

    [Fact]
    public void OptionalSellerAddonsPreserveExplicitFalseSeparatelyFromUnknownAndAreReturnedByTheDto()
    {
        var property = new Property();
        Rules.Apply(property, PropertyInput() with {
            HeatingType = "Hőszivattyú", Insulated = false, EnergyRating = "AA++",
            AirConditioning = true, SolarPanels = null, ParkingTypes = ["Garázs", "Udvari beálló"]
        });
        Assert.False(property.Insulated); Assert.True(property.AirConditioning); Assert.Null(property.SolarPanels);
        using var dto = JsonDocument.Parse(JsonSerializer.Serialize(Dto.Property(property)));
        Assert.False(Field(dto.RootElement, "insulated").GetBoolean());
        Assert.True(Field(dto.RootElement, "airConditioning").GetBoolean());
        Assert.Equal(JsonValueKind.Null, Field(dto.RootElement, "solarPanels").ValueKind);
        Assert.Equal("AA++", Field(dto.RootElement, "energyRating").GetString());
        Rules.Apply(property, PropertyInput());
        Assert.Null(property.Insulated); Assert.Null(property.AirConditioning); Assert.Null(property.SolarPanels);
        Assert.Equal("", property.HeatingType); Assert.Equal("", property.EnergyRating); Assert.Equal("", property.ParkingType);
    }

    [Fact]
    public void SellerAddonsRejectInvalidOptionsAndCannotLeakContactDetails()
    {
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), PropertyInput() with { HeatingType = new string('x', 81) }));
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), PropertyInput() with { EnergyRating = new string('x', 21) }));
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), PropertyInput() with { ParkingType = new string('x', 81) }));
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), PropertyInput() with { HeatingType = "contact@example.hu" }));
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), PropertyInput() with { ParkingType = "+36 30 123 4567" }));
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), PropertyInput() with { EnergyRating = "hello@example.hu" }));
    }

    [Fact]
    public void SearchDtoReturnsAllOptionalFiltersAsListsAndEmptyFiltersClearTheRestrictions()
    {
        var (property, search) = Pair();
        Rules.Apply(search, SearchInput() with {
            Conditions = ["Átlagos", "Jó"], Buildings = ["Panel"], ConstructionAges = ["41–50 év közötti"],
            Views = ["Udvari"], CeilingHeight = "3 m alatti", Floors = [-1, 0, 11]
        });
        using var dto = JsonDocument.Parse(JsonSerializer.Serialize(Dto.Search(search)));
        Assert.Equal(2, Field(dto.RootElement, "conditions").GetArrayLength());
        Assert.Equal("Panel", Field(dto.RootElement, "buildings")[0].GetString());
        Assert.Equal("41–50 év közötti", Field(dto.RootElement, "constructionAges")[0].GetString());
        Assert.Equal("Udvari", Field(dto.RootElement, "views")[0].GetString());
        Assert.Equal("3 m alatti", Field(dto.RootElement, "ceilingHeight").GetString());
        Assert.Equal(8m, Field(dto.RootElement, "floors")[2].GetDecimal());
        Rules.Apply(search, SearchInput());
        Assert.True(Rules.Compatible(property, search));
    }

    [Fact]
    public void SchemaUsesNullableTriStateFlagsAndNullableLongtextFilterLists()
    {
        var options = new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options;
        using var db = new AppDb(options);
        var property = db.Model.FindEntityType(typeof(Property))!;
        foreach (var name in new[] { nameof(Property.Insulated), nameof(Property.AirConditioning), nameof(Property.SolarPanels) })
            Assert.True(property.FindProperty(name)!.IsNullable);
        var search = db.Model.FindEntityType(typeof(SearchRequest))!;
        foreach (var name in new[] { nameof(SearchRequest.ConditionsJson), nameof(SearchRequest.BuildingsJson), nameof(SearchRequest.ConstructionAgesJson), nameof(SearchRequest.ViewsJson), nameof(SearchRequest.FloorsJson) })
        {
            Assert.True(search.FindProperty(name)!.IsNullable);
            Assert.Equal("longtext", search.FindProperty(name)!.GetColumnType());
        }
        Assert.Equal("20261105-property-attributes", SchemaUpgrade.PropertyAttributesVersion);
    }
}
