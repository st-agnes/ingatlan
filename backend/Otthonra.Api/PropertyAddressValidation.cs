namespace Otthonra.Api;

public sealed record PropertyAddressInput(string? LocationId, string? City, string? District,
    string? Street, string? StreetId, string? HouseNumber, string? PostalCode);

public sealed record PropertyAddressResult(string LocationId, string City, string? District,
    string Street, string StreetId, string HouseNumber, string PostalCode);

/// <summary>Cheap catalogue validation for the address topic. Exact house geocoding remains a save-time check.</summary>
public static class PropertyAddressValidation
{
    public static PropertyAddressResult Validate(PropertyAddressInput input)
    {
        if ((input.Street?.Length ?? 0) > 180 || (input.StreetId?.Length ?? 0) > 64
            || (input.City?.Length ?? 0) > 100 || (input.District?.Length ?? 0) > 100
            || (input.LocationId?.Length ?? 0) > 180 || (input.PostalCode?.Length ?? 0) > 4)
            throw PropertyGeocodingAddress.InvalidAddress();
        var location = LocationCatalog.ResolvePropertyInput(input.LocationId, input.City ?? "", input.District);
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
