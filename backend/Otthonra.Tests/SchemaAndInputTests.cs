using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class SchemaAndInputTests
{
    [Fact]
    public void LargeContentUsesTextColumnsOutsideTheMySqlRowBudget()
    {
        var options = new DbContextOptionsBuilder<AppDb>()
            .UseMySql("Server=localhost;Database=model_only;User=test;Password=test",
                new MySqlServerVersion(new Version(8, 4, 0)))
            .Options;
        using var db = new AppDb(options);
        Assert.Equal("longtext", db.Model.FindEntityType(typeof(Property))!.FindProperty(nameof(Property.Description))!.GetColumnType());
        Assert.Equal("longtext", db.Model.FindEntityType(typeof(Property))!.FindProperty(nameof(Property.ImagesJson))!.GetColumnType());
        Assert.Null(db.Model.FindEntityType(typeof(Property))!.FindProperty("Neighborhood"));
        Assert.Null(typeof(Property).GetProperty("Neighborhood"));
        Assert.DoesNotContain("`Neighborhood`", db.Database.GenerateCreateScript());
        Assert.Equal("longtext", db.Model.FindEntityType(typeof(SearchRequest))!.FindProperty(nameof(SearchRequest.DistrictsJson))!.GetColumnType());
        Assert.Null(db.Model.FindEntityType(typeof(SearchRequest))!.FindProperty(nameof(SearchRequest.LocationIdsJson)));
        var lotArea = db.Model.FindEntityType(typeof(Property))!.FindProperty(nameof(Property.LotArea))!;
        Assert.True(lotArea.IsNullable); Assert.Equal(18, lotArea.GetPrecision()); Assert.Equal(2, lotArea.GetScale());
        Assert.Equal("longtext", db.Model.FindEntityType(typeof(Message))!.FindProperty(nameof(Message.Text))!.GetColumnType());
        var messages = db.Model.FindEntityType(typeof(Message))!;
        var readAt = messages.FindProperty(nameof(Message.ReadAt))!;
        Assert.True(readAt.IsNullable);
        Assert.Equal(typeof(DateTime?), readAt.ClrType);
        Assert.Equal("datetime(6)", readAt.GetColumnType());
        Assert.Contains(messages.GetIndexes(), index => index.Properties.Select(property => property.Name)
            .SequenceEqual(new[] { nameof(Message.MatchId), nameof(Message.ReadAt), nameof(Message.SenderId) }));
        Assert.Contains("`ReadAt` datetime(6) NULL", db.Database.GenerateCreateScript());
        Assert.Equal(255, db.Model.FindEntityType(typeof(User))!.FindProperty(nameof(User.Email))!.GetMaxLength());
    }

    private static PropertyInput ValidPropertyInput() => new(
        "Világos otthon", "Budapest", "XIII.", "Újlipótváros", null,
        "Egy szerethető lakás.", "Lakás", 79_900_000m, 68m, 3m,
        3, "Felújított", "Tégla", true, true, [], BuildingFloors: 5);

    private static SearchInput ValidSearchInput() => new(
        "Az első otthonunk", "Budapest", ["XIII."], "Világos lakást keresünk.",
        "Lakás", 50_000_000m, 90_000_000m, 50m, 90m, 2m, 4m,
        false, false, "Rugalmas", "Saját megtakarítás");

    [Fact]
    public void LandUsesAreaAndOptionalLandFactsWhileClearingEveryResidentialValue()
    {
        var property = new Property();
        Rules.Apply(property, ValidPropertyInput() with { Type = "Telek", Area = 1200, Rooms = 0,
            WholeRooms = 5, HalfRooms = 2, LotArea = 45, Floor = 8, BuildingFloors = 10,
            Condition = "nem lakóingatlan", ConstructionYear = 2020, ConstructionYearExact = true,
            Insulated = true, SolarPanels = true, ParkingTypes = ["Garázs"], IsAttic = true,
            LandType = "Lakóövezeti telek", LandPosition = "Belterület", LandZone = "Lke",
            MaxBuildability = 0, MaxBuildingHeight = 7.5m, LandElectricity = "plot", LandWater = "street", LandGas = "none" });
        Assert.Equal(1200, property.Area); Assert.Null(property.LotArea);
        Assert.Equal(0, property.Rooms); Assert.Null(property.WholeRooms); Assert.Null(property.HalfRooms);
        Assert.Null(property.Floor); Assert.Null(property.BuildingFloors); Assert.Null(property.IsAttic);
        Assert.Equal("", property.Condition); Assert.Equal("", property.Building); Assert.Null(property.ConstructionYear);
        Assert.False(property.ConstructionYearExact); Assert.Equal("", property.HeatingType);
        Assert.Null(property.Insulated); Assert.Null(property.SolarPanels); Assert.Null(property.AirConditioning);
        Assert.Null(property.Balcony); Assert.False(property.Elevator); Assert.Equal("[]", property.ParkingTypesJson);
        Assert.Equal("Lakóövezeti telek", property.LandType); Assert.Equal("Belterület", property.LandPosition);
        Assert.Equal(0, property.MaxBuildability); Assert.Equal(7.5m, property.MaxBuildingHeight);
        var empty = new Property(); Rules.Apply(empty, ValidPropertyInput() with { Type = "Telek", Rooms = 0, Condition = null });
        Assert.Equal("", empty.LandType); Assert.Null(empty.MaxBuildability); Assert.Equal("", empty.LandWater);
        Rules.Apply(empty, ValidPropertyInput() with { Type = "Telek", Rooms = 0, MaxBuildability = 0, MaxBuildingHeight = 0 });
        Assert.Equal(0, empty.MaxBuildability); Assert.Equal(0, empty.MaxBuildingHeight);
        Rules.Apply(property, ValidPropertyInput() with { LandType = "nincs ilyen", MaxBuildability = -1 });
        Assert.Equal("", property.LandType); Assert.Null(property.MaxBuildability); Assert.Equal(3, property.Rooms);
    }

    [Fact]
    public void LandSearchClearsResidentialConditionsAndRetainsMinimumsAndUtilityAlternatives()
    {
        var search = new SearchRequest();
        Rules.Apply(search, ValidSearchInput() with { Type = "Telek", MinRooms = -5, MaxRooms = .5m,
            Conditions = ["ismeretlen"], Floors = [99], AtticPreference = "invalid", Balcony = true,
            Elevator = true, AirConditioning = true, PrivateGarden = true, HigherFloorWithElevator = true,
            LandTypes = ["Ipari telek", "Erdőterület"], LandPositions = ["Külterület"], LandZones = ["Gip"],
            MinBuildability = 25.5m, MinBuildingHeight = 0, LandElectricityOptions = ["plot", "street"] });
        Assert.Null(search.MinRooms); Assert.Null(search.MaxRooms); Assert.Equal("[]", search.ConditionsJson);
        Assert.Equal("[]", search.FloorsJson); Assert.Equal("", search.AtticPreference); Assert.Equal("", search.MoveIn);
        Assert.False(search.Balcony); Assert.False(search.Elevator); Assert.False(search.AirConditioning); Assert.False(search.PrivateGarden);
        Assert.False(search.HigherFloorWithElevator); Assert.Equal(25.5m, search.MinBuildability); Assert.Equal(0, search.MinBuildingHeight);
        Assert.Equal(new[] { "Ipari telek", "Erdőterület" }, Dto.Strings(search.LandTypesJson));
        Assert.Equal(new[] { "plot", "street" }, Dto.Strings(search.LandElectricityOptionsJson));
        Rules.Apply(search, ValidSearchInput() with { Type = "Telek", MinBuildability = 0, MinBuildingHeight = 0 });
        Assert.Equal(0, search.MinBuildability); Assert.Equal(0, search.MinBuildingHeight);
        Rules.Apply(search, ValidSearchInput() with { Type = "Telek" });
        Assert.Null(search.MinBuildability); Assert.Null(search.MinBuildingHeight);
        Rules.Apply(search, ValidSearchInput() with { LandTypes = ["unknown"], MinBuildability = -1 });
        Assert.Equal("[]", search.LandTypesJson); Assert.Null(search.MinBuildability); Assert.Equal(2, search.MinRooms);
    }

    [Fact]
    public void LandChoicesAndNumericBoundsRejectUnknownAndRemovedValues()
    {
        var input = ValidPropertyInput() with { Type = "Telek", Rooms = 0, Condition = null };
        foreach (var invalid in new[] { input with { LandType = "unknown" }, input with { LandPosition = "unknown" },
            input with { LandZone = "unknown" }, input with { LandElectricity = "available" }, input with { LandWater = "unknown" },
            input with { LandGas = "available" }, input with { LandSewer = "unknown" }, input with { MaxBuildability = -1 },
            input with { MaxBuildability = 100.01m }, input with { MaxBuildability = 5.555m }, input with { MaxBuildingHeight = -1 },
            input with { MaxBuildingHeight = 10000 } })
            Assert.Equal(400, Assert.Throws<ApiException>(() => Rules.Apply(new Property(), invalid)).Status);
        foreach (var value in new[] { 0m, 100m })
        {
            var property = new Property(); Rules.Apply(property, input with { MaxBuildability = value });
            Assert.Equal(value, property.MaxBuildability);
        }
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), ValidSearchInput() with { Type = "Telek", LandWaterOptions = ["available"] }));
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), ValidSearchInput() with { Type = "Telek", MinBuildability = 101 }));
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), ValidSearchInput() with { Type = "Telek", MinBuildingHeight = -1 }));
    }

    [Fact]
    public void LandSchemaChecksAndInternalValidationCoverEveryStoredChoiceAndBound()
    {
        using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
        var sql = db.Database.GenerateCreateScript();
        Assert.Contains(LandAttributes.PropertyConstraint, sql); Assert.Contains(LandAttributes.SearchConstraint, sql);
        Assert.Contains("JSON_SCHEMA_VALID", sql); Assert.Contains("uniqueItems", sql);
        Assert.Contains("`MaxBuildability` decimal(5,2) NULL", sql); Assert.Contains("`MaxBuildingHeight` decimal(6,2) NULL", sql);
        Assert.Contains("`MinBuildability` decimal(5,2) NULL", sql); Assert.Contains("`MinBuildingHeight` decimal(6,2) NULL", sql);
        Assert.DoesNotContain("available", LandAttributes.SearchSql);
        db.SearchRequests.Add(new SearchRequest { Type = "Telek", MinRooms = -1, LandWaterOptionsJson = "[\"available\"]" });
        Assert.Equal(400, Assert.Throws<ApiException>(() => db.SaveChanges()).Status);
        Assert.Null(db.SearchRequests.Local.Single().MinRooms);
        Assert.Equal(System.Data.ConnectionState.Closed, db.Database.GetDbConnection().State);
    }

    [Fact]
    public void LandFieldsRoundTripThroughPublicDtosPrefillsAndCreationReceipts()
    {
        var input = ValidPropertyInput() with { Type = "Telek", Rooms = 0, Condition = null,
            LandType = "Ipari telek", LandZone = "Gip", MaxBuildability = 45, MaxBuildingHeight = 12.5m, LandWater = "plot" };
        var property = new Property(); Rules.Apply(property, input);
        var dto = JsonSerializer.SerializeToElement(Dto.Property(property), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal("Ipari telek", dto.GetProperty("landType").GetString()); Assert.Equal(45, dto.GetProperty("maxBuildability").GetDecimal());
        var prefill = Assert.IsType<LandingPropertyPrefill>(PublicListings.Property(property, AccountTypes.Private)!.Prefill);
        Assert.Equal("Gip", prefill.LandZone); Assert.Equal(12.5m, prefill.MaxBuildingHeight); Assert.Equal("plot", prefill.LandWater);
        var detail = PublicListings.Property(property, AccountTypes.Private)!;
        var publicListing = JsonSerializer.SerializeToElement(detail.Listing);
        Assert.Equal("plot", publicListing.GetProperty("landWater").GetString());
        var html = System.Net.WebUtility.HtmlDecode(PublicSeo.Page(detail, new SeoSettings(new Uri("https://example.com"), false)));
        Assert.Contains("<dt>Telekméret</dt><dd>68 m²</dd>", html);
        Assert.Contains("<dt>Maximális beépíthetőség</dt><dd>45%</dd>", html);
        Assert.Contains("<dt>Víz</dt><dd>Telken belül</dd>", html);
        Assert.DoesNotContain("<dt>Szobák</dt>", html); Assert.DoesNotContain("<dt>Lift</dt>", html);
        var searchInput = ValidSearchInput() with { Type = "Telek", LandZones = ["Gip"], MinBuildability = 30, LandWaterOptions = ["plot", "street"] };
        var search = new SearchRequest(); Rules.Apply(search, searchInput);
        var searchDto = JsonSerializer.SerializeToElement(Dto.Search(search), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal("Gip", searchDto.GetProperty("landZones")[0].GetString()); Assert.Equal(30, searchDto.GetProperty("minBuildability").GetDecimal());
        var searchPrefill = Assert.IsType<LandingSearchPrefill>(PublicListings.Search(search, AccountTypes.Private)!.Prefill);
        Assert.Equal(new[] { "plot", "street" }, searchPrefill.LandWaterOptions);
        Assert.NotEqual(EntityCreation.RequestHash(input), EntityCreation.RequestHash(input with { MaxBuildability = 46 }));
        Assert.NotEqual(EntityCreation.RequestHash(searchInput), EntityCreation.RequestHash(searchInput with { MinBuildability = 31 }));
    }

    [Fact]
    public void SearchRoomBoundsAcceptOnlyNullablePositiveIntegersInOrder()
    {
        foreach (var (min, max) in new (decimal? Min, decimal? Max)[] {
            (null, null), (1, null), (null, 1), (1, 1), (2, 4)
        })
        {
            var search = new SearchRequest();
            Rules.Apply(search, ValidSearchInput() with { MinRooms = min, MaxRooms = max });
            Assert.Equal(min, search.MinRooms); Assert.Equal(max, search.MaxRooms);
        }
        foreach (var (min, max) in new (decimal? Min, decimal? Max)[] {
            (0, null), (null, 0), (-1, 4), (1, -1), (.5m, 4), (1, .5m),
            (2.5m, 4), (1, 4.5m), (4, 2)
        })
        {
            var error = Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(),
                ValidSearchInput() with { MinRooms = min, MaxRooms = max }));
            Assert.Equal(400, error.Status);
        }
    }

    [Fact]
    public void WholeRoomSearchBoundsDoNotRoundPropertyHalfRooms()
    {
        var property = new Property();
        Rules.Apply(property, ValidPropertyInput() with { Rooms = 2.5m, WholeRooms = 2, HalfRooms = 1 });
        Assert.Equal(2.5m, property.Rooms); Assert.Equal(2, property.WholeRooms); Assert.Equal(1, property.HalfRooms);
    }

    [Fact]
    public void SearchRoomUpgradeRoundsOnlyExplicitlyDisposableDataAndRemainsIdempotent()
    {
        foreach (var (min, max) in new (decimal? Min, decimal? Max)[] {
            (null, null), (1, null), (null, 1), (2, 4)
        })
        {
            Assert.Equal((min, max), SearchRoomBounds.UpgradeExisting(min, max, repairSynthetic: false));
            Assert.Equal((min, max), SearchRoomBounds.UpgradeExisting(min, max, repairSynthetic: true));
        }
        foreach (var (min, max) in new (decimal? Min, decimal? Max)[] {
            (2.5m, 4.5m), (null, 1.5m), (.5m, null)
        })
        {
            Assert.Throws<InvalidOperationException>(() => SearchRoomBounds.UpgradeExisting(min, max, repairSynthetic: false));
            var repaired = SearchRoomBounds.UpgradeExisting(min, max, repairSynthetic: true);
            Assert.Equal(min.HasValue ? decimal.Ceiling(min.Value) : null, repaired.Min);
            Assert.Equal(max.HasValue ? decimal.Ceiling(max.Value) : null, repaired.Max);
            Assert.Equal(repaired, SearchRoomBounds.UpgradeExisting(repaired.Min, repaired.Max, repairSynthetic: true));
            SearchRoomBounds.Validate(repaired.Min, repaired.Max);
        }
        foreach (var (min, max) in new (decimal? Min, decimal? Max)[] {
            (0, null), (null, 0), (-1, 2), (1, -1), (4, 2), (2.5m, 2.1m)
        })
            foreach (var repairSynthetic in new[] { false, true })
                Assert.Throws<InvalidOperationException>(() => SearchRoomBounds.UpgradeExisting(min, max, repairSynthetic));
    }

    [Fact]
    public void WholeRoomSearchConstraintIsGeneratedAndInternalWritesFailBeforeConnecting()
    {
        var options = new DbContextOptionsBuilder<AppDb>()
            .UseMySql("Server=localhost;Database=model_only;User=test;Password=test",
                new MySqlServerVersion(new Version(8, 4, 0))).Options;
        using var db = new AppDb(options);
        var sql = db.Database.GenerateCreateScript();
        Assert.Contains(SearchRoomBounds.ConstraintName, sql);
        Assert.Contains(SearchRoomBounds.ConstraintSql, sql);
        db.SearchRequests.Add(new SearchRequest { MinRooms = 1.5m, MaxRooms = 4 });
        var error = Assert.Throws<ApiException>(() => db.SaveChanges());
        Assert.Equal(400, error.Status);
        Assert.Equal(System.Data.ConnectionState.Closed, db.Database.GetDbConnection().State);
    }

    [Fact]
    public void NullDistrictElementIsAValidationErrorRatherThanServerFailure()
    {
        var input = ValidSearchInput() with { Districts = [null!] };
        var error = Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), input));
        Assert.Equal(400, error.Status);
    }

    [Fact]
    public void PublicMetadataCannotBeUsedToPublishAContactBeforeMatching()
    {
        var property = ValidPropertyInput();
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), property with { City = "contact@example.hu" }));
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), property with { Neighborhood = "+36 30 123 4567" }));
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), property with { Condition = "contact@example.hu" }));
        var search = ValidSearchInput();
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), search with { Districts = ["contact@example.hu"] }));
        Assert.Throws<ApiException>(() => Rules.Apply(new SearchRequest(), search with { MoveIn = "+36 30 123 4567" }));
    }

    [Fact]
    public void PublicCardIdentifiersCanContainPhoneSuffixWithoutExposingContactDetails()
    {
        var owner = new User {
            Id = Guid.Parse("99990000-0000-4000-8000-000000000001"),
            Email = "private-owner@example.test", Phone = "+36 30 555 9999", PasswordHash = "private-password-hash"
        };
        var property = new Property {
            Id = Guid.Parse("00000000-9999-4000-8000-000000000002"), OwnerId = owner.Id,
            LocationId = "city:Debrecen", City = "Debrecen", Address = "Private street 12", Rooms = 3
        };
        var search = new SearchRequest {
            Id = Guid.Parse("00000000-0000-4999-8999-999900000003"), OwnerId = owner.Id,
            LocationIdsJson = "[\"city:Debrecen\"]", City = "Debrecen"
        };
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var card = JsonSerializer.SerializeToElement(new {
            propertyId = property.Id, searchRequestId = search.Id,
            property = Dto.Property(property), searchRequest = Dto.Search(search)
        }, options);

        // A numeric suffix can occur in a perfectly valid public identifier.
        // Privacy must be checked against fields and complete private values.
        Assert.Contains("9999", card.GetRawText());
        Assert.Equal(property.Id, card.GetProperty("propertyId").GetGuid());
        Assert.Equal(property.Id, card.GetProperty("property").GetProperty("id").GetGuid());
        Assert.Equal(owner.Id, card.GetProperty("property").GetProperty("ownerId").GetGuid());
        Assert.Equal(search.Id, card.GetProperty("searchRequest").GetProperty("id").GetGuid());
        Assert.Equal("", card.GetProperty("property").GetProperty("address").GetString());
        AssertNoPrivateFields(card);
        foreach (var privateValue in new[] { owner.Email, owner.Phone, owner.PasswordHash, property.Address })
            Assert.DoesNotContain(privateValue, card.GetRawText());

        var owned = JsonSerializer.SerializeToElement(Dto.Property(property, own: true), options);
        Assert.Equal(property.Address, owned.GetProperty("address").GetString());
    }

    private static void AssertNoPrivateFields(JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            foreach (var field in value.EnumerateObject())
            {
                Assert.DoesNotContain(field.Name.ToLowerInvariant(),
                    new[] { "contact", "email", "phone", "password", "passwordhash", "accesstoken" });
                AssertNoPrivateFields(field.Value);
            }
        }
        else if (value.ValueKind == JsonValueKind.Array)
            foreach (var item in value.EnumerateArray()) AssertNoPrivateFields(item);
    }
}
