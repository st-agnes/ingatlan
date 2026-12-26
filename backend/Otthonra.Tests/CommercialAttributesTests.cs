using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class CommercialAttributesTests
{
    private static PropertyInput Input() => new("Eladó üzlethelyiség", "Debrecen", null, null, null, null,
        "Üzlethelyiség", 30_000_000, 80, 0, null, "Jó", null, null, false, [], LocationId: "city:Debrecen",
        CommercialType: CommercialAttributes.Types[0]);
    private static SearchInput Search() => new("Üzlethelyiséget keresek", "Debrecen", null, null, "Üzlethelyiség",
        null, 40_000_000, 50, null, null, null, false, false, null, null,
        LocationIds: ["city:Debrecen"], CommercialTypes: [CommercialAttributes.Types[0], CommercialAttributes.Types[1]]);

    [Fact]
    public void CommercialSubtypeIsOptionalCanonicalAndClearedOnOtherTypes()
    {
        var property = new Property { OwnerId = Guid.NewGuid() }; Rules.Apply(property, Input() with { CommercialType = "utcai bejáratos", Rooms = 8, WholeRooms = 7, HalfRooms = 2 });
        Assert.Equal(CommercialAttributes.Types[0], property.CommercialType);
        Assert.Equal(0, property.Rooms); Assert.Null(property.WholeRooms); Assert.Null(property.HalfRooms);
        Assert.Null(property.Floor); Assert.Null(property.BuildingFloors); Assert.Equal("Jó", property.Condition);
        Rules.Apply(property, Input() with { CommercialType = null }); Assert.Equal("", property.CommercialType);
        Assert.Throws<ApiException>(() => Rules.Apply(property, Input() with { CommercialType = "unknown" }));
        Rules.Apply(property, Input() with { Type = "Lakás", Rooms = 2, Floor = 0, BuildingFloors = 2, CommercialType = "unknown" });
        Assert.Equal("", property.CommercialType); Assert.Equal(2, property.Rooms);
        Assert.Throws<ApiException>(() => Rules.Apply(property, Input() with { Condition = null }));
    }

    [Fact]
    public void CommercialFloorsRemainValidatedAndOptionalRatherThanDiscarded()
    {
        var property = new Property { OwnerId = Guid.NewGuid() }; Rules.Apply(property, Input() with { Floor = 2, BuildingFloors = 4, IsAttic = false });
        Assert.Equal(2, property.Floor); Assert.Equal(4, property.BuildingFloors); Assert.False(property.IsAttic);
        Rules.Apply(property, Input() with { Floor = 2 }); Assert.Equal(2, property.Floor); Assert.Null(property.BuildingFloors);
        Assert.Throws<ApiException>(() => Rules.Apply(property, Input() with { Floor = 3, BuildingFloors = 2 }));
        Assert.Throws<ApiException>(() => Rules.Apply(property, Input() with { Floor = 1.2m }));
    }

    [Fact]
    public void CommercialSearchUsesOrTypesAndIgnoresObsoleteRoomBoundsEverywhere()
    {
        var search = new SearchRequest { OwnerId = Guid.NewGuid() }; Rules.Apply(search, Search() with { MinRooms = 99.5m, MaxRooms = 1 });
        Assert.Null(search.MinRooms); Assert.Null(search.MaxRooms);
        Assert.Equal(CommercialAttributes.Types.Take(2), Dto.Strings(search.CommercialTypesJson));
        var property = new Property { OwnerId = Guid.NewGuid() }; Rules.Apply(property, Input());
        var exact = MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search)); Assert.Equal(100, exact.Score);
        Assert.DoesNotContain(exact.MatchDetails, criterion => criterion.Key == "rooms");
        Assert.True(Assert.Single(exact.MatchDetails, criterion => criterion.Key == "commercialType").Matches);
        property.CommercialType = CommercialAttributes.Types[1]; Assert.Equal(100, MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search)).Score);
        property.CommercialType = CommercialAttributes.Types[2]; var partial = MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search));
        Assert.Equal(MatchingRanking.ScoreFromDistanceSquared((double)MatchingRanking.LandTypeWeight), partial.Score);
        Assert.False(Assert.Single(partial.MatchDetails, criterion => criterion.Key == "commercialType").Matches);
        var focus = MatchingRanking.Specificity(search); search.MinRooms = 100; search.MaxRooms = 200;
        Assert.Equal(focus, MatchingRanking.Specificity(search)); Assert.Equal(partial.Score, MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search)).Score);
        Assert.Throws<ApiException>(() => Rules.Apply(search, Search() with { CommercialTypes = ["unknown"] }));
        Rules.Apply(search, Search() with { Type = "Lakás", CommercialTypes = ["unknown"] }); Assert.Empty(Dto.Strings(search.CommercialTypesJson));
    }

    [Fact]
    public void OptionalFloorChoicesStillParticipateInCommercialMatching()
    {
        var property = new Property { OwnerId = Guid.NewGuid() }; Rules.Apply(property, Input());
        var search = new SearchRequest { OwnerId = Guid.NewGuid() }; Rules.Apply(search, Search() with { Floors = [2] });
        Assert.False(MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search)).IsExact);
        Rules.Apply(property, Input() with { Floor = 2 });
        Assert.True(MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search)).IsExact);
    }

    [Fact]
    public void SchemaAndMaterialEditInventoryIncludeCommercialDataWithoutNewCandidateIndexes()
    {
        using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql("Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
        var sql = db.Database.GenerateCreateScript();
        Assert.Contains(CommercialAttributes.PropertyConstraint, sql); Assert.Contains(CommercialAttributes.SearchConstraint, sql);
        Assert.False(db.Model.FindEntityType(typeof(SearchRequest))!.FindProperty(nameof(SearchRequest.CommercialTypesJson))!.IsNullable);
        var current = new Property { OwnerId = Guid.NewGuid() }; var proposed = new Property { OwnerId = Guid.NewGuid() }; Rules.Apply(current, Input()); Rules.Apply(proposed, Input() with { CommercialType = CommercialAttributes.Types[1] });
        Assert.True(PropertyParameterEdits.HasMaterialChanges(current, proposed));
        var postal = Input() with { CommercialType = null }; Assert.DoesNotContain(nameof(PropertyInput.CommercialType), JsonSerializer.Serialize(postal));
        var noSubtype = Search() with { CommercialTypes = null }; Assert.DoesNotContain(nameof(SearchInput.CommercialTypes), JsonSerializer.Serialize(noSubtype));
    }

    [Fact]
    public void PublicDetailsAndClonePrefillsRetainTheSubtypeAndNoRoomCriteria()
    {
        var property = new Property { OwnerId = Guid.NewGuid() }; Rules.Apply(property, Input());
        var detail = JsonSerializer.SerializeToElement(PublicListings.Property(property, AccountTypes.Private), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal(property.CommercialType, detail.GetProperty("listing").GetProperty("commercialType").GetString());
        Assert.Equal(property.CommercialType, detail.GetProperty("prefill").GetProperty("commercialType").GetString());
        var search = new SearchRequest { OwnerId = Guid.NewGuid() }; Rules.Apply(search, Search());
        var searchDetail = JsonSerializer.SerializeToElement(PublicListings.Search(search, AccountTypes.Private), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal(2, searchDetail.GetProperty("clonePrefill").GetProperty("commercialTypes").GetArrayLength());
        Assert.Equal(JsonValueKind.Null, searchDetail.GetProperty("listing").GetProperty("minRooms").ValueKind);
    }
}
