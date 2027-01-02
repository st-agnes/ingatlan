using Otthonra.Api;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using Xunit;

namespace Otthonra.Tests;

public sealed class PropertyAddressValidationTests
{
    private static PropertyAddressInput Address(string house = "1.c.") => new("city:Debrecen", "Debrecen", null,
        "Böszörményi út", null, house, "4027");

    [Fact]
    public void CatalogueNormalizationResolvesCanonicalStreetAndHouseBeforeTheProviderCheck()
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
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2027, 1, 2, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }
    private sealed class Provider : IPropertyGeocoder
    {
        public int Calls;
        public bool Reject;
        public PropertyGeocodingRequest? Last;
        public Task<PropertyGeocodeResult> GeocodeAsync(PropertyGeocodingRequest address, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested(); Calls++; Last = address;
            if (Reject) throw new ApiException(400, "A pontos cím nem azonosítható egyértelműen.", "PROPERTY_ADDRESS_INVALID");
            return Task.FromResult(new PropertyGeocodeResult(47.5284, 21.6251, "google", "private-provider-place", "rooftop"));
        }
    }
    private static Property Property(Guid owner, string house = "1/C") => new() { OwnerId = owner, City = "Debrecen", LocationId = "city:Debrecen",
        StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = house, PostalCode = "4027" };

    [Fact]
    public async Task AnonymousLocationStepPerformsTheFullProviderCheckAndCannotApproveAnUnrecognizedVigadoAddress()
    {
        using var db = Context(); var provider = new Provider { Reject = true }; var clock = new Clock();
        var verification = new PropertyAddressVerification(new EmailSecrets(new string('s', 40)), clock);
        var input = new PropertyAddressInput("district:Budapest:5", "Budapest", "V.", "Vigadó tér", "street:083614825ecf8738517df43d", "5", "1051", CreationRequestId: Guid.NewGuid());
        Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => PropertyAddressValidation.ValidateAsync(input, db, provider, verification))).Status);
        Assert.Equal(1, provider.Calls); Assert.Equal("Vigadó tér", provider.Last!.Street); Assert.Equal("5", provider.Last.HouseNumber);
        Assert.Equal("district:Budapest:5", provider.Last.LocationId);
    }

    [Fact]
    public async Task AnonymousProofSurvivesAuthenticationAndPreventsADuplicateProviderChargeAtCreation()
    {
        using var db = Context(); var provider = new Provider(); var clock = new Clock(); var secrets = new EmailSecrets(new string('s', 40));
        var verification = new PropertyAddressVerification(secrets, clock); var scope = Guid.NewGuid(); var owner = Guid.NewGuid();
        var input = Address() with { CreationRequestId = scope };
        var first = await PropertyAddressValidation.ValidateAsync(input, db, provider, verification);
        Assert.Equal(1, provider.Calls); Assert.NotNull(first.AddressValidation); Assert.Equal(clock.Now.UtcDateTime.AddHours(24), first.AddressValidationExpiresAt);
        var json = JsonSerializer.Serialize(first); Assert.DoesNotContain("private-provider-place", json); Assert.DoesNotContain("Latitude", json); Assert.DoesNotContain("Longitude", json);
        clock.Now = clock.Now.AddHours(1);
        var adopted = await PropertyAddressValidation.ValidateAsync(input with { AddressValidation = first.AddressValidation }, db, provider, verification, owner);
        Assert.Equal(1, provider.Calls); Assert.Equal(first.AddressValidationExpiresAt, adopted.AddressValidationExpiresAt);
        var property = Property(owner); var service = new PropertyGeocodingService(provider, verification);
        await service.UpdateVerifiedAsync(property, adopted.AddressValidation, scope);
        Assert.Equal(1, provider.Calls); Assert.Equal(47.5284, property.Latitude); Assert.Equal("google", property.GeocodingProvider);
        var another = Property(Guid.NewGuid());
        Assert.Equal("PROPERTY_ADDRESS_RECHECK", (await Assert.ThrowsAsync<ApiException>(() => service.UpdateVerifiedAsync(another, adopted.AddressValidation, scope))).Code);
        Assert.Equal(1, provider.Calls);
    }

    [Fact]
    public async Task ProofsAreBoundToExactAddressAndDraftAndCannotBeReusedAfterExpiryOrTampering()
    {
        using var db = Context(); var provider = new Provider(); var clock = new Clock(); var verification = new PropertyAddressVerification(new EmailSecrets(new string('s', 40)), clock);
        var scope = Guid.NewGuid(); var owner = Guid.NewGuid(); var input = Address() with { CreationRequestId = scope };
        var proof = await PropertyAddressValidation.ValidateAsync(input, db, provider, verification, owner);
        var service = new PropertyGeocodingService(provider, verification); var token = proof.AddressValidation!;
        var tampered = token[..20] + (token[20] == 'A' ? "B" : "A") + token[21..];
        foreach (var invalid in new[] { (Property(owner, "1"), scope, token), (Property(owner), Guid.NewGuid(), token), (Property(owner), scope, tampered) })
            Assert.Equal("PROPERTY_ADDRESS_RECHECK", (await Assert.ThrowsAsync<ApiException>(() => service.UpdateVerifiedAsync(invalid.Item1, invalid.Item3, invalid.Item2))).Code);
        clock.Now = clock.Now.AddHours(25);
        Assert.Equal("PROPERTY_ADDRESS_RECHECK", (await Assert.ThrowsAsync<ApiException>(() => service.UpdateVerifiedAsync(Property(owner), token, scope))).Code);
        Assert.Equal(1, provider.Calls);
        var refreshed = await PropertyAddressValidation.ValidateAsync(input with { AddressValidation = token }, db, provider, verification, owner);
        Assert.Equal(2, provider.Calls); Assert.True(refreshed.AddressValidationExpiresAt > proof.AddressValidationExpiresAt);
    }

    [Fact]
    public async Task OwnedPropertyProofCannotCrossPropertiesAndLegacyClientsStillCallTheProvider()
    {
        var provider = new Provider(); var clock = new Clock(); var verification = new PropertyAddressVerification(new EmailSecrets(new string('s', 40)), clock);
        var property = Property(Guid.NewGuid()); var address = new PropertyGeocodingRequest(property.OwnerId, property.Id, property.City, property.Street, property.HouseNumber, property.PostalCode, property.LocationId);
        var proof = verification.Issue(address, new(47.5284, 21.6251, "google", "private-place", "rooftop"), property.Id, true, property.OwnerId);
        var service = new PropertyGeocodingService(provider, verification);
        Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => service.UpdateVerifiedAsync(Property(property.OwnerId), proof.Token, null))).Status);
        await service.UpdateVerifiedAsync(property, proof.Token, null); Assert.Equal(0, provider.Calls);
        await service.UpdateAsync(Property(property.OwnerId)); Assert.Equal(1, provider.Calls);
    }

    [Fact]
    public void TransportProofNeverChangesCreationIdentityButRealAddressChangesDo()
    {
        var input = new PropertyInput("Cím", "Debrecen", null, null, null, null, "Lakás", 1, 1, 1, 1, "Jó", "Tégla", null, false, []);
        Assert.Equal(EntityCreation.RequestHash(input), EntityCreation.RequestHash(input with { AddressValidation = "first-proof" }));
        Assert.Equal(EntityCreation.RequestHash(input), EntityCreation.RequestHash(input with { AddressValidation = "refreshed-proof" }));
        Assert.NotEqual(EntityCreation.RequestHash(input), EntityCreation.RequestHash(input with { HouseNumber = "2" }));
    }

}
