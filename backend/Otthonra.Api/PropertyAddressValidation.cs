using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record PropertyAddressInput(string? LocationId, string? City, string? District,
    string? Street, string? StreetId, string? HouseNumber, string? PostalCode,
    string? Type = null, bool NoPostalAddress = false, double? MapLatitude = null, double? MapLongitude = null,
    Guid? CreationRequestId = null, Guid? PropertyId = null, string? AddressValidation = null);

public sealed record PropertyAddressResult(string LocationId, string City, string? District,
    string Street, string? StreetId, string HouseNumber, string PostalCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool NoPostalAddress = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] double? MapLatitude = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] double? MapLongitude = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? AddressValidation = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTime? AddressValidationExpiresAt = null);

/// <summary>The location topic verifies the same full address/provider result as the final write.</summary>
public static class PropertyAddressValidation
{
    public static async Task<PropertyAddressResult> ValidateAsync(PropertyAddressInput input, AppDb db,
        IPropertyGeocoder geocoder, PropertyAddressVerification verification, Guid? ownerId = null, CancellationToken cancellationToken = default)
    {
        var result = Validate(input);
        if (result.NoPostalAddress)
        {
            await PropertyMapLocation.ValidateTownAsync(db, result.LocationId, result.MapLatitude, result.MapLongitude, cancellationToken);
            return result;
        }
        if (input.CreationRequestId == Guid.Empty || input.PropertyId == Guid.Empty || input.CreationRequestId.HasValue && input.PropertyId.HasValue)
            throw PropertyAddressVerification.Recheck();
        var scopeId = input.PropertyId ?? input.CreationRequestId ?? Guid.NewGuid();
        Property? existing = null;
        if (input.PropertyId.HasValue)
        {
            if (!ownerId.HasValue) throw new ApiException(403, "Az ingatlan címének ellenőrzéséhez jelentkezz be.");
            existing = await db.Properties.AsNoTracking().SingleOrDefaultAsync(property => property.Id == scopeId && property.OwnerId == ownerId && !property.Archived, cancellationToken)
                ?? throw new ApiException(404, "Az ingatlan nem található.");
        }
        var address = PropertyGeocodingAddress.Validate(new(ownerId ?? scopeId, scopeId, result.City, result.Street, result.HouseNumber, result.PostalCode, result.LocationId));
        var previous = verification.Read(input.AddressValidation, address, scopeId, input.PropertyId.HasValue, ownerId);
        if (previous.HasValue)
        {
            // Authentication adopts anonymous draft evidence without another provider charge.
            if (ownerId.HasValue && !previous.Value.OwnerId.HasValue && !input.PropertyId.HasValue)
            {
                var adopted = verification.Issue(address, previous.Value.Result, scopeId, false, ownerId, previous.Value.ExpiresAt);
                return result with { AddressValidation = adopted.Token, AddressValidationExpiresAt = adopted.ExpiresAt };
            }
            return result with { AddressValidation = input.AddressValidation, AddressValidationExpiresAt = previous.Value.ExpiresAt };
        }
        PropertyGeocodeResult geocoded;
        if (existing is not null && existing.GeocodingAddressKey == PropertyGeocodingAddress.Key(address)
            && existing.GeocodedAt.HasValue && !string.IsNullOrEmpty(existing.GeocodingProvider) && !string.IsNullOrEmpty(existing.GeocodingPlaceId)
            && !string.IsNullOrEmpty(existing.GeocodingQuality) && PropertyGeocodingAddress.ValidCoordinates(existing.Latitude, existing.Longitude))
            geocoded = new(existing.Latitude!.Value, existing.Longitude!.Value, existing.GeocodingProvider, existing.GeocodingPlaceId, existing.GeocodingQuality);
        else geocoded = await geocoder.GeocodeAsync(address, cancellationToken);
        var proof = verification.Issue(address, geocoded, scopeId, input.PropertyId.HasValue, ownerId);
        return result with { AddressValidation = proof.Token, AddressValidationExpiresAt = proof.ExpiresAt };
    }

    public static PropertyAddressResult Validate(PropertyAddressInput input)
    {
        if ((input.Street?.Length ?? 0) > 180 || (input.StreetId?.Length ?? 0) > 64
            || (input.City?.Length ?? 0) > 100 || (input.District?.Length ?? 0) > 100
            || (input.LocationId?.Length ?? 0) > 180 || (input.PostalCode?.Length ?? 0) > 4)
            throw PropertyGeocodingAddress.InvalidAddress();
        var location = LocationCatalog.ResolvePropertyInput(input.LocationId, input.City ?? "", input.District);
        if (input.NoPostalAddress)
        {
            PropertyMapLocation.ValidateInput(input.Type, input.MapLatitude, input.MapLongitude);
            return new(location.Id, location.City, location.District, "", null, "", "", true, input.MapLatitude, input.MapLongitude);
        }
        if (input.MapLatitude.HasValue || input.MapLongitude.HasValue)
            throw new ApiException(400, "Postai címhez ne adj meg kézzel térképes koordinátát.");
        var property = new Property { LocationId = location.Id, City = location.City,
            District = location.District ?? "", Street = input.Street?.Trim() ?? "",
            PostalCode = input.PostalCode?.Trim() ?? "" };
        var street = StreetCatalog.ResolveProperty(property, input.StreetId)
            ?? throw new ApiException(400, "Az utca nem található a kiválasztott település közterület-katalógusában. Válassz a felajánlott utcák közül.");
        if (location.Id == "city:Budapest" && !string.IsNullOrEmpty(street.District))
            location = LocationCatalog.ResolvePropertyInput(null, street.City, street.District);
        var houseNumber = PropertyGeocodingAddress.NormalizeHouseNumber(input.HouseNumber);
        return new(location.Id, location.City, location.District, street.StreetName, street.Id, houseNumber, property.PostalCode);
    }
}
