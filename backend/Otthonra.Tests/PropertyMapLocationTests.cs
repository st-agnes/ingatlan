using System.Text.Json;
using NetTopologySuite.Geometries;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class PropertyMapLocationTests
{
    private static PropertyInput Input() => new("Telek", "Debrecen", null, null, null, null, "Telek",
        30_000_000, 800, 0, null, null, null, null, false, [], LocationId: "city:Debrecen",
        NoPostalAddress: true, MapLatitude: 47.5, MapLongitude: 21.6);

    [Fact]
    public void MapLandUsesOnePointAndClearsEveryPostalComponent()
    {
        var property = new Property { StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = "1/C",
            PostalCode = "4025", Address = "Böszörményi út 1/C", HideStreet = false, HideHouseNumber = false };
        Rules.Apply(property, Input() with { Street = "Stale street", HouseNumber = "9" });
        Assert.True(property.NoPostalAddress); Assert.Null(property.StreetId);
        Assert.Equal("", property.Street); Assert.Equal("", property.HouseNumber);
        Assert.Equal("", property.PostalCode); Assert.Equal("", property.Address);
        Assert.True(property.HideStreet); Assert.True(property.HideHouseNumber);
        Assert.NotNull(property.Position); Assert.Equal(4326, property.Position!.SRID);
        Assert.Equal(21.6, property.Position.X); Assert.Equal(47.5, property.Position.Y);
        PropertyMapLocation.ValidateStored(property);
    }

    [Theory]
    [InlineData("Lakás", 47.5, 21.6)]
    [InlineData("Ház", 47.5, 21.6)]
    [InlineData("Üzlethelyiség", 47.5, 21.6)]
    [InlineData("Telek", 40, 21.6)]
    [InlineData("Telek", 47.5, 30)]
    [InlineData("Telek", double.NaN, 21.6)]
    [InlineData("Telek", 47.5, double.PositiveInfinity)]
    public void WrongTypesAndNonHungarianOrNonFinitePinsAreRejected(string type, double latitude, double longitude)
    {
        Assert.Equal(400, Assert.Throws<ApiException>(() => PropertyMapLocation.ValidateInput(type, latitude, longitude)).Status);
    }

    [Fact]
    public void MissingPinsAndCoordinatesInjectedIntoPostalModeAreRejected()
    {
        Assert.Throws<ApiException>(() => Rules.Apply(new Property(), Input() with { MapLatitude = null }));
        Assert.Throws<ApiException>(() => PropertyAddressValidation.Validate(new("city:Debrecen", "Debrecen", null,
            null, null, null, null, "Telek", true)));
        Assert.Throws<ApiException>(() => PropertyAddressValidation.Validate(new("city:Debrecen", "Debrecen", null,
            "Böszörményi út", null, "1", null, "Telek", false, 47.5, 21.6)));
    }

    [Fact]
    public void TopicValidationReturnsCanonicalTownAndPinWithoutInventingAStreet()
    {
        var result = PropertyAddressValidation.Validate(new("city:Debrecen", "Debrecen", null,
            null, null, null, null, "Telek", true, 47.5, 21.6));
        Assert.True(result.NoPostalAddress); Assert.Equal("city:Debrecen", result.LocationId);
        Assert.Equal(47.5, result.MapLatitude); Assert.Equal(21.6, result.MapLongitude);
        Assert.Null(result.StreetId); Assert.Equal("", result.HouseNumber); Assert.Equal("", result.Street);
    }

    [Fact]
    public async Task OwnerPinNeverCallsThePostalGeocoderAndKeepsItsOwnReceipt()
    {
        var provider = new ForbiddenGeocoder(); var service = new PropertyGeocodingService(provider);
        var property = new Property { OwnerId = Guid.NewGuid() }; Rules.Apply(property, Input());
        await service.UpdateAsync(property);
        Assert.Equal(0, provider.Calls); Assert.Equal(PropertyMapLocation.Provider, property.GeocodingProvider);
        Assert.Equal(PropertyMapLocation.Quality, property.GeocodingQuality); Assert.Equal("", property.GeocodingPlaceId);
        var key = property.GeocodingAddressKey; var timestamp = property.GeocodedAt;
        await service.UpdateAsync(property); Assert.Equal(key, property.GeocodingAddressKey); Assert.Equal(timestamp, property.GeocodedAt);
        property.Longitude = 21.61; await service.UpdateAsync(property);
        Assert.NotEqual(key, property.GeocodingAddressKey); Assert.Equal(0, provider.Calls);
    }

    [Fact]
    public void PinIsOwnerOnlyAndNullStreetAddressesDoNotCreateDuplicateAddressEvidence()
    {
        var property = new Property { OwnerId = Guid.NewGuid() }; Rules.Apply(property, Input()); PropertyMapLocation.Stamp(property);
        var own = JsonSerializer.SerializeToElement(Dto.Property(property, true));
        Assert.True(own.GetProperty("addressDetails").GetProperty("noPostalAddress").GetBoolean());
        Assert.Equal(47.5, own.GetProperty("addressDetails").GetProperty("latitude").GetDouble());
        var foreign = JsonSerializer.SerializeToElement(Dto.Property(property, false));
        Assert.Equal(JsonValueKind.Null, foreign.GetProperty("addressDetails").ValueKind);
        Assert.DoesNotContain(PropertyMapLocation.Provider, foreign.GetRawText());
        Assert.Equal("", Dto.PublicAddress(property));
        var first = PropertyDuplicates.Facts(property);
        var other = first with { Id = Guid.NewGuid() };
        Assert.Null(first.StreetId); Assert.Equal("", first.HouseNumber);
        Assert.Null(PropertyDuplicates.Compare(first, other, [], []));
    }

    [Fact]
    public void ExplicitMapMovementIsMaterialButDerivedPostalMovementIsNot()
    {
        var current = new Property(); var proposed = new Property();
        Rules.Apply(current, Input()); Rules.Apply(proposed, Input() with { MapLongitude = 21.61 });
        Assert.True(PropertyParameterEdits.HasMaterialChanges(current, proposed));
        Rules.Apply(proposed, Input()); Assert.False(PropertyParameterEdits.HasMaterialChanges(current, proposed));
        current.NoPostalAddress = proposed.NoPostalAddress = false;
        proposed.Longitude = 21.7; Assert.False(PropertyParameterEdits.HasMaterialChanges(current, proposed));
    }

    [Fact]
    public void OmittedMapFieldsDoNotAlterLegacyCreationFingerprints()
    {
        var postal = Input() with { NoPostalAddress = false, MapLatitude = null, MapLongitude = null };
        var json = JsonSerializer.SerializeToElement(postal);
        Assert.False(json.TryGetProperty(nameof(PropertyInput.NoPostalAddress), out _));
        Assert.False(json.TryGetProperty(nameof(PropertyInput.MapLatitude), out _));
        Assert.False(json.TryGetProperty(nameof(PropertyInput.MapLongitude), out _));
        Assert.NotEqual(EntityCreation.RequestHash(Input()), EntityCreation.RequestHash(Input() with { MapLongitude = 21.61 }));
    }

    private sealed class ForbiddenGeocoder : IPropertyGeocoder
    {
        public int Calls { get; private set; }
        public Task<PropertyGeocodeResult> GeocodeAsync(PropertyGeocodingRequest request, CancellationToken cancellationToken = default)
        { Calls++; throw new InvalidOperationException("Map points must not call postal geocoding."); }
    }
}
