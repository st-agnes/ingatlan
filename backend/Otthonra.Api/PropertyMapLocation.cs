using System.Data;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Otthonra.Api;

/// <summary>Owner-selected land points share the ordinary stored Position and neighborhood indexes.</summary>
public static class PropertyMapLocation
{
    public const string Provider = "manual-map";
    public const string Quality = "USER_SELECTED";

    public static void ValidateInput(string? type, double? latitude, double? longitude)
    {
        if (!LandAttributes.IsLand(type))
            throw new ApiException(400, "Cím nélküli térképes helyszínt csak telekhez adhatsz meg.");
        if (!PropertyGeocodingAddress.ValidCoordinates(latitude, longitude))
            throw new ApiException(400, "Jelöld meg a telek helyét a magyarországi térképen.");
    }

    public static void Apply(Property property, PropertyInput input)
    {
        ValidateInput(input.Type, input.MapLatitude, input.MapLongitude);
        property.NoPostalAddress = true;
        property.StreetId = null; property.Street = "";
        property.HouseNumber = property.PostalCode = property.Address = "";
        property.HideStreet = property.HideHouseNumber = true;
        property.Latitude = input.MapLatitude; property.Longitude = input.MapLongitude;
    }

    public static void ValidateStored(Property property)
    {
        ValidateInput(property.Type, property.Latitude, property.Longitude);
        if (property.StreetId is not null || property.Street.Length != 0 || property.HouseNumber.Length != 0
            || property.PostalCode.Length != 0 || property.Address.Length != 0 || !property.HideStreet || !property.HideHouseNumber)
            throw new ApiException(400, "A cím nélküli telekhez ne adj meg postai címadatokat.");
    }

    public static string Key(Property property) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
        string.Join('|', Provider, property.OwnerId.ToString("D"), property.Id.ToString("D"), property.LocationId,
            property.Latitude?.ToString("R", CultureInfo.InvariantCulture), property.Longitude?.ToString("R", CultureInfo.InvariantCulture)))));

    public static void Stamp(Property property)
    {
        ValidateStored(property);
        var key = Key(property);
        if (property.GeocodingAddressKey != key || property.GeocodingProvider != Provider || !property.GeocodedAt.HasValue)
            property.GeocodedAt = DateTime.UtcNow;
        property.GeocodingProvider = Provider; property.GeocodingQuality = Quality;
        property.GeocodingPlaceId = ""; property.GeocodingAddressKey = key;
    }

    /// <summary>One keyed polygon check, only on location validation/save; no external geocoding request.</summary>
    public static async Task ValidateTownAsync(AppDb db, string locationId, double? latitude, double? longitude,
        CancellationToken cancellationToken = default)
    {
        ValidateInput("Telek", latitude, longitude);
        var location = LocationCatalog.Get(locationId);
        if (location?.Kind is not ("city" or "district"))
            throw new ApiException(400, "Add meg, melyik településen található az ingatlan.");
        var connection = db.Database.GetDbConnection();
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere) await db.Database.OpenConnectionAsync(cancellationToken);
        try
        {
            await using var command = connection.CreateCommand();
            command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
            command.CommandTimeout = 15;
            command.CommandText = "SELECT ST_Intersects(`Boundary`,ST_GeomFromText(@point,4326,'axis-order=long-lat')) FROM `MatchingLocationAreas` WHERE `Id`=@id AND `Kind` IN ('city','district') LIMIT 1";
            foreach (var (name, value) in new[] { ("id", location.Id), ("point", FormattableString.Invariant($"POINT({longitude!.Value:R} {latitude!.Value:R})")) })
            {
                var parameter = command.CreateParameter(); parameter.ParameterName = "@" + name; parameter.Value = value;
                command.Parameters.Add(parameter);
            }
            var contained = await command.ExecuteScalarAsync(cancellationToken);
            if (contained is null or DBNull || Convert.ToInt32(contained) != 1)
                throw new ApiException(400, "A megjelölt pont nincs a kiválasztott településen vagy kerületben. Ellenőrizd a jelölőt és a települést.");
        }
        finally { if (openedHere) await db.Database.CloseConnectionAsync(); }
    }
}
