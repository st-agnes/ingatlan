using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class PropertyAddressValidationTests
{
    private static PropertyAddressInput Address(string house = "1.c.") => new("city:Debrecen", "Debrecen", null,
        "Böszörményi út", null, house, "4027");

    [Fact]
    public void FirstTopicResolvesCanonicalStreetAndHouseWithoutDatabaseOrGeocoder()
    {
        var result = PropertyAddressValidation.Validate(Address());
        Assert.Equal("street:aae22ff8e2d0fa698c0291dc", result.StreetId);
        Assert.Equal("Böszörményi út", result.Street);
        Assert.Equal("1/C", result.HouseNumber);
        Assert.Equal("city:Debrecen", result.LocationId);
    }

    [Theory]
    [InlineData("Nemlétező példa közterület")]
    [InlineData("")]
    public void UnknownStreetIsRejectedBeforeAdvancing(string street)
    {
        var error = Assert.Throws<ApiException>(() => PropertyAddressValidation.Validate(Address() with { Street = street }));
        Assert.Equal(400, error.Status);
    }

    [Fact]
    public void ForgedStreetIdentityAndWrongMunicipalityOrPostcodeCannotValidate()
    {
        var address = Address();
        foreach (var invalid in new[] {
            address with { StreetId = "street:" + new string('0', 24) },
            address with { LocationId = "city:Szeged", City = "Szeged" },
            address with { PostalCode = "1051" },
            address with { HouseNumber = "1?C" } })
            Assert.Equal(400, Assert.Throws<ApiException>(() => PropertyAddressValidation.Validate(invalid)).Status);
    }
}
