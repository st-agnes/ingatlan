using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class RequiredPropertyAttributesTests
{
    private static PropertyInput Input() => new("Teszt ingatlan", "Debrecen", null, null, null, "Leírás",
        "Lakás", 50_000_000, 50, 2, 0, "Jó", null, false, false, [],
        LocationId: "city:Debrecen", BuildingFloors: 0);

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("Ismeretlen állapot")]
    public void EverySellerSaveRequiresAKnownConditionEvenIfTheOldPropertyHadOne(string? condition)
    {
        var previous = new Property { Condition = "Jó" };
        Assert.Equal(400, Assert.Throws<ApiException>(() => Rules.Apply(previous, Input() with { Condition = condition })).Status);
    }

    [Theory]
    [InlineData("Felújított", "Új/felújított")]
    [InlineData("jó állapotú", "Jó")]
    [InlineData("átlagos", "Átlagos")]
    public void KnownConditionAliasesBecomeCanonicalStoredValues(string input, string expected)
    {
        var property = new Property(); Rules.Apply(property, Input() with { Condition = input });
        Assert.Equal(expected, property.Condition);
    }

    [Theory]
    [InlineData("Lakás", true)]
    [InlineData("Üzlethelyiség", true)]
    [InlineData("lakás", true)]
    [InlineData("Ház", false)]
    [InlineData("Telek", false)]
    [InlineData("Nyaraló", false)]
    public void FloorsAreRequiredOnlyForApartmentAndCommercialListings(string type, bool required)
    {
        var input = Input() with { Type = type, LotArea = 500, Floor = null, BuildingFloors = null };
        if (required)
            Assert.Equal(400, Assert.Throws<ApiException>(() => Rules.Apply(new Property(), input)).Status);
        else
        {
            var property = new Property(); Rules.Apply(property, input);
            Assert.Null(property.Floor); Assert.Null(property.BuildingFloors);
        }
    }

    [Fact]
    public void GroundFloorAndGroundOnlyBuildingAreValidExplicitAnswers()
    {
        var property = new Property(); Rules.Apply(property, Input());
        Assert.Equal(0m, property.Floor); Assert.Equal(0, property.BuildingFloors);
        Assert.Throws<ApiException>(() => Rules.Apply(property, Input() with { Floor = null }));
        Assert.Throws<ApiException>(() => Rules.Apply(property, Input() with { BuildingFloors = null }));
    }

    [Fact]
    public void ExistingRealRecordsAreNeverGivenInventedConditionOrFloorValues()
    {
        Assert.Throws<InvalidOperationException>(() => RequiredPropertyAttributes.UpgradeExisting("Lakás", "", 2, 5, false, repairSynthetic: false));
        Assert.Throws<InvalidOperationException>(() => RequiredPropertyAttributes.UpgradeExisting("Lakás", "Jó", null, 5, false, repairSynthetic: false));
        Assert.Throws<InvalidOperationException>(() => RequiredPropertyAttributes.UpgradeExisting("Lakás", "Jó", 2, null, false, repairSynthetic: false));
        var valid = RequiredPropertyAttributes.UpgradeExisting("Lakás", "Felújított", .5m, 0, false, repairSynthetic: false);
        Assert.Equal(("Új/felújított", (decimal?)0.5m, (int?)0, false), valid);
    }

    [Fact]
    public void ExplicitSyntheticRepairCompletesMissingFactsAndIsRepeatable()
    {
        var repaired = RequiredPropertyAttributes.UpgradeExisting("Lakás", "", null, null, false, repairSynthetic: true);
        Assert.Equal(("Átlagos", (decimal?)0, (int?)0, false), repaired);
        Assert.Equal(repaired, RequiredPropertyAttributes.UpgradeExisting("Lakás", repaired.Condition, repaired.Floor, repaired.Height, repaired.Upper, repairSynthetic: true));
        var highFloor = RequiredPropertyAttributes.UpgradeExisting("Üzlethelyiség", "Jó", 12, null, false, repairSynthetic: true);
        Assert.Equal(12, highFloor.Height);
        foreach (var type in new[] { "Ház", "Telek" })
        {
            var cleared = RequiredPropertyAttributes.UpgradeExisting(type, "Jó", 3, 5, true, repairSynthetic: false);
            Assert.Null(cleared.Floor); Assert.Null(cleared.Height); Assert.False(cleared.Upper);
        }
    }

    [Fact]
    public void FreshDatabaseSchemaHasTheSameRequiredAndConditionalChecks()
    {
        using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
        var sql = db.Database.GenerateCreateScript();
        Assert.Contains(RequiredPropertyAttributes.ConditionConstraint, sql);
        Assert.Contains(RequiredPropertyAttributes.FloorConstraint, sql);
        Assert.Contains(RequiredPropertyAttributes.ConditionSql, sql);
        Assert.Contains("`Floor` IS NOT NULL AND `BuildingFloors` IS NOT NULL", sql);
    }
}
