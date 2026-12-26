using System.Text.Json.Serialization;

namespace Otthonra.Api;

public sealed record PropertyAddressInput(string? LocationId, string? City, string? District,
    string? Street, string? StreetId, string? HouseNumber, string? PostalCode,
    string? Type = null, bool NoPostalAddress = false, double? MapLatitude = null, double? MapLongitude = null);

public sealed record PropertyAddressResult(string LocationId, string City, string? District,
    string Street, string? StreetId, string HouseNumber, string PostalCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool NoPostalAddress = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] double? MapLatitude = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] double? MapLongitude = null);

/// <summary>Cheap catalogue validation for the address topic. Exact house geocoding remains a save-time check.</summary>
public static class PropertyAddressValidation
{
    public static async Task<PropertyAddressResult> ValidateAsync(PropertyAddressInput input, AppDb db, CancellationToken cancellationToken = default)
    {
        var result = Validate(input);
        if (result.NoPostalAddress) await PropertyMapLocation.ValidateTownAsync(db, result.LocationId, result.MapLatitude, result.MapLongitude, cancellationToken);
        return result;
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
