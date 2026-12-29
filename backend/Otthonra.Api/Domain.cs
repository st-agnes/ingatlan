using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Otthonra.Api;

public sealed class ApiException(int status, string message, string? code = null) : Exception(message) { public int Status { get; } = status; public string? Code { get; } = code; }
public static class Rules
{
    public const int SellerLikeCost = 2;
    public const int AgentSearchLikeCost = 1;
    public static Guid UserId(this ClaimsPrincipal principal) => Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier) ?? throw new ApiException(401, "Bejelentkezés szükséges."));
    public static string Required(string? value, string field, int max = 255)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Trim().Length > max) throw new ApiException(400, $"A(z) {field} kötelező, legfeljebb {max} karakter lehet.");
        return value.Trim();
    }
    public static string Optional(string? value, int max = 255)
    {
        if ((value?.Length ?? 0) > max) throw new ApiException(400, $"A szöveg legfeljebb {max} karakter lehet.");
        return value?.Trim() ?? "";
    }
    public static string Phone(string? value) => HungarianPhoneNumber.Normalize(value);
    public static string Email(string? value)
    {
        var email = Required(value, "e-mail-cím").ToLowerInvariant();
        if (!new System.ComponentModel.DataAnnotations.EmailAddressAttribute().IsValid(email)) throw new ApiException(400, "Érvénytelen e-mail-cím.");
        return email;
    }
    public static void Password(string? value)
    {
        if (value is null || value.Length < 6 || value.Length > 128) throw new ApiException(400, "A jelszó 6–128 karakter hosszú legyen.");
    }
    public static string PublicText(string? value, int max = 5000)
    {
        var text = Optional(value, max);
        if (Regex.IsMatch(text, @"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}") || Regex.IsMatch(text, @"(?:\+?36|06)[\s().-]*(?:\d[\s().-]*){8,9}"))
            throw new ApiException(400, "Elérhetőséget csak kölcsönös párosítás után lehet megosztani. A nyilvános szövegből távolítsd el az e-mail-címet és telefonszámot.");
        return text;
    }
    public static string Normalize(string value) => string.Concat(value.Normalize(NormalizationForm.FormD).Where(c => CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)).ToUpperInvariant().Trim();
    public static bool Compatible(Property p, SearchRequest s) => MatchingRanking.Evaluate(p, MatchingRanking.Prepare(s), includeReasons: false).IsExact;
    public static bool Within(decimal value, decimal? min, decimal? max) => (!min.HasValue || value >= min.Value) && (!max.HasValue || value <= max.Value);
    public static void Range(decimal? min, decimal? max, string name)
    {
        if (min < 0 || max < 0 || min > max) throw new ApiException(400, $"Érvénytelen {name} tartomány.");
    }
    public static int Score(Property p, SearchRequest s) => MatchingRanking.Evaluate(p, MatchingRanking.Prepare(s), includeReasons: false).Score;
    public static string[] Reasons(Property p, SearchRequest s) => MatchingRanking.Evaluate(p, MatchingRanking.Prepare(s)).Reasons;
    // Explicit counts preserve compositions such as 2 whole + 3 half rooms.
    // Only lossless half-step legacy totals can be displayed as separate counts.
    public static (int? WholeRooms, int? HalfRooms) RoomCounts(Property property)
    {
        if (!CommercialAttributes.UsesRooms(property.Type)) return (null, null);
        if (property.WholeRooms.HasValue || property.HalfRooms.HasValue)
            return (property.WholeRooms, property.HalfRooms);
        return LegacyRoomCounts(property.Rooms);
    }
    private static (int? WholeRooms, int? HalfRooms) LegacyRoomCounts(decimal rooms)
    {
        if (rooms <= 0 || rooms > 1000 || rooms * 2 % 1 != 0) return (null, null);
        var whole = (int)decimal.Truncate(rooms);
        return (whole, (int)((rooms - whole) * 2));
    }
    public static void Apply(Property p, PropertyInput i)
    {
        p.Title = Required(PublicText(i.Title, 150), "cím", 150); p.Type = Required(PublicText(i.Type, 50), "ingatlantípus", 50);
        var location = LocationCatalog.ResolvePropertyInput(i.LocationId, i.City, i.District);
        p.LocationId = location.Id; p.City = location.City; p.District = location.District ?? "";
        var house = Normalize(p.Type) == "HAZ";
        var land = LandAttributes.IsLand(p.Type);
        var usesRooms = CommercialAttributes.UsesRooms(p.Type);
        var excludesFloor = RequiredPropertyAttributes.ExcludesFloor(p.Type);
        RequiredPropertyAttributes.ValidateFloor(i);
        var explicitRoomCounts = i.WholeRooms.HasValue || i.HalfRooms.HasValue;
        var wholeRooms = i.WholeRooms ?? 0;
        var halfRooms = i.HalfRooms ?? 0;
        var rooms = explicitRoomCounts ? (decimal)wholeRooms + halfRooms / 2m : i.Rooms;
        if (i.Price <= 0 || i.Price > 1_000_000_000_000m || i.Area <= 0 || i.Area > (land ? 100_000_000 : 1_000_000) || usesRooms && (rooms <= 0 || rooms > 1000
            || wholeRooms < 0 || wholeRooms > 1000 || halfRooms < 0 || halfRooms > 1000
            || i.Rooms < 0 || explicitRoomCounts && i.Rooms > 0 && i.Rooms != rooms)
            || !excludesFloor && (i.Floor.HasValue && !PropertyAttributes.KnownFloor(i.Floor) || (i.Floor < -1 && i.Floor != p.Floor)
                || i.BuildingFloors < 0 || i.BuildingFloors > 200
                || i.Floor > i.BuildingFloors && !(i.Floor == .5m && i.BuildingFloors == 0)
                || i.FloorIsUpperRange && i.Floor != 9m))
            throw new ApiException(400, "Az ár, alapterület, szobaszám vagy emelet érvénytelen.");
        if (house && (!i.LotArea.HasValue || i.LotArea <= 0 || i.LotArea > 10_000_000))
            throw new ApiException(400, "Ház esetén a telekméret kötelező, pozitív szám legyen, legfeljebb 10 000 000 m².");
        var savedCounts = explicitRoomCounts ? (WholeRooms: (int?)wholeRooms, HalfRooms: (int?)halfRooms)
            : rooms == p.Rooms && (p.WholeRooms.HasValue || p.HalfRooms.HasValue) ? RoomCounts(p)
            : LegacyRoomCounts(rooms);
        p.Price = i.Price; p.Area = i.Area; p.Rooms = rooms; p.Floor = excludesFloor ? null : i.Floor;
        p.FloorIsUpperRange = !excludesFloor && i.FloorIsUpperRange;
        p.IsAttic = house ? null : i.IsAttic;
        p.HideStreet = i.HideStreet ?? p.HideStreet;
        p.HideHouseNumber = p.HideStreet || (i.HideHouseNumber ?? p.HideHouseNumber);
        p.BuildingFloors = excludesFloor ? null : i.BuildingFloors;
        var flat = Normalize(p.Type) == "LAKAS";
        p.PrivateGarden = flat ? i.PrivateGarden : null;
        p.WholeRooms = savedCounts.WholeRooms;
        p.HalfRooms = savedCounts.HalfRooms;
        p.LotArea = house ? i.LotArea : null;
        // Retain validation of the legacy request field without persisting a
        // second neighborhood value beside the canonical membership rows.
        _ = PublicText(i.Neighborhood, 100);
        // Existing non-address clients can retain an owned structured address;
        // new HTTP saves are checked by PropertyGeocodingService before commit.
        if (i.NoPostalAddress) PropertyMapLocation.Apply(p, i);
        else
        {
            if (i.MapLatitude.HasValue || i.MapLongitude.HasValue)
                throw new ApiException(400, "Postai címhez ne adj meg kézzel térképes koordinátát.");
            p.NoPostalAddress = false;
            if (i.Street is not null || i.HouseNumber is not null || i.PostalCode is not null)
            {
                p.Street = Required(i.Street, "közterület neve és típusa", 180);
                p.HouseNumber = PropertyGeocodingAddress.NormalizeHouseNumber(Required(i.HouseNumber, "házszám", 32));
                p.PostalCode = Optional(i.PostalCode, 4);
                if (p.Street.Any(char.IsControl)
                    || p.PostalCode.Length > 0 && !Regex.IsMatch(p.PostalCode, @"^[0-9]{4}$"))
                    throw new ApiException(400, "Ellenőrizd a közterületet, a házszámot és a négyjegyű irányítószámot.");
            }
            var street = p.Street.Length == 0 && i.StreetId is null ? null : StreetCatalog.ResolveProperty(p, i.StreetId);
            if (p.Street.Length > 0 || i.StreetId is not null)
            {
                if (street is null) throw new ApiException(400, "A közterület nem található egyértelműen a kiválasztott település utcakatalógusában. Válassz a felajánlott közterületek közül.");
                p.AcceptStreet(street);
            }
            p.Address = p.Street.Length > 0 && p.HouseNumber.Length > 0 ? p.Street + " " + p.HouseNumber : Optional(i.Address, 255);
            // A selected Budapest street can make a city-only choice more precise.
            // Resolve the ward before geocoding so the provider verifies that ward.
            if (street?.District is { } ward && p.City == "Budapest" && p.District.Length == 0)
            {
                var exact = LocationCatalog.ResolveLegacy("Budapest", [ward]).Single();
                p.LocationId = exact.Id; p.District = exact.District!;
            }
        }
        p.Description = ContactTextPolicy.ValidateDescription(i.Description);
        if (land) LandAttributes.Apply(p, i);
        else { LandAttributes.Clear(p); PropertyAttributes.Apply(p, i); p.Balcony = house ? null : i.Balcony; p.Elevator = !house && i.Elevator; }
        CommercialAttributes.Apply(p, i);
        p.Archived = i.Archived;
        p.ImagesJson = ValidateImages(i.Images);
    }
    public static string ValidateImages(string[]? supplied)
    {
        var images = supplied ?? [];
        var photoCapacity = PropertyPhotoCapacity.Maximum;
        if (images.Length > photoCapacity || images.Distinct(StringComparer.Ordinal).Count() != images.Length
            || images.Any(x => !Uri.TryCreate(x, UriKind.Absolute, out var uri) || uri.Scheme != "https" || uri.UserInfo.Length > 0 || x.Length > 2000))
            throw new ApiException(400, $"Legfeljebb {photoCapacity} különböző HTTPS-kép adható meg.");
        var json = System.Text.Json.JsonSerializer.Serialize(images);
        if (json.Length > 65536) throw new ApiException(400, "A képhivatkozások összesen legfeljebb 64 KiB hosszúak lehetnek.");
        return json;
    }
    public static void Apply(SearchRequest s, SearchInput i)
    {
        s.Title = Required(PublicText(i.Title, 150), "megnevezés", 150); s.Type = Required(PublicText(i.Type, 50), "ingatlantípus", 50);
        var land = LandAttributes.IsLand(s.Type);
        var usesRooms = CommercialAttributes.UsesRooms(s.Type);
        Range(i.MinPrice, i.MaxPrice, "ár"); Range(i.MinArea, i.MaxArea, "alapterület");
        if (usesRooms) SearchRoomBounds.Validate(i.MinRooms, i.MaxRooms);
        SearchBudgets.Validate(i.MinPrice, i.MaxPrice, i.PublicMaxPrice);
        s.MinPrice = i.MinPrice; s.MaxPrice = i.MaxPrice; s.MinArea = i.MinArea; s.MaxArea = i.MaxArea; s.MinRooms = usesRooms ? i.MinRooms : null; s.MaxRooms = usesRooms ? i.MaxRooms : null;
        s.PublicMaxPrice = i.PublicMaxPrice;
        var districts = i.Districts ?? [];
        if (districts.Length > 50 || districts.Any(x => x is null || x.Length > 50)) throw new ApiException(400, "Érvénytelen kerületlista.");
        var locations = LocationCatalog.ResolveSearchInput(i.LocationIds, i.City, districts);
        s.LocationIdsJson = System.Text.Json.JsonSerializer.Serialize(locations.Select(x => x.Id));
        s.City = locations[0].City;
        var sameCity = locations.Where(x => x.City == s.City).ToArray();
        s.DistrictsJson = System.Text.Json.JsonSerializer.Serialize(sameCity.Any(x => x.District is null) ? Array.Empty<string>() : sameCity.Select(x => x.District!).Distinct());
        if (!land) { LandAttributes.Clear(s); PropertyAttributes.Apply(s, i); }
        var house = Normalize(s.Type) == "HAZ";
        var flat = Normalize(s.Type) == "LAKAS";
        s.ExcludeTopFloor = !house && i.ExcludeTopFloor;
        s.ExcludeGroundFloorAndBelow = !house && i.ExcludeGroundFloorAndBelow;
        s.AirConditioning = i.AirConditioning;
        s.PrivateGarden = flat && i.PrivateGarden;
        s.Description = ContactTextPolicy.ValidateDescription(i.Description); s.MoveIn = PublicText(i.MoveIn, 100); s.Financing = PublicText(i.Financing, 255); s.Balcony = Normalize(s.Type) != "HAZ" && i.Balcony; s.Elevator = Normalize(s.Type) != "HAZ" && i.Elevator; s.Archived = i.Archived;
        if (land) LandAttributes.Apply(s, i);
        CommercialAttributes.Apply(s, i);
    }
}
/// <summary>Search bounds are whole rooms; a property's half-room composition remains independent.</summary>
public static class SearchRoomBounds
{
    public const string ConstraintName = "CK_SearchRequests_WholeRoomBounds";
    public const string ConstraintSql = "(`MinRooms` IS NULL OR (`MinRooms`>=1 AND MOD(`MinRooms`,1)=0)) AND (`MaxRooms` IS NULL OR (`MaxRooms`>=1 AND MOD(`MaxRooms`,1)=0)) AND (`MinRooms` IS NULL OR `MaxRooms` IS NULL OR `MinRooms`<=`MaxRooms`)";
    private static bool Valid(decimal? value) => value is null || value >= 1 && decimal.Truncate(value.Value) == value;
    public static void Validate(decimal? min, decimal? max)
    {
        if (!Valid(min) || !Valid(max) || min > max)
            throw new ApiException(400, "A minimum és maximum szobaszám pozitív egész szám legyen, a minimum nem lehet nagyobb a maximumnál.");
    }
    public static (decimal? Min, decimal? Max) UpgradeExisting(decimal? min, decimal? max, bool repairSynthetic)
    {
        if (Valid(min) && Valid(max) && !(min > max)) return (min, max);
        if (repairSynthetic && !(min <= 0) && !(max <= 0) && !(min > max))
            return (min.HasValue ? decimal.Ceiling(min.Value) : null, max.HasValue ? decimal.Ceiling(max.Value) : null);
        throw new InvalidOperationException("Search room bounds must be positive whole numbers. Review incompatible SearchRequests.MinRooms/MaxRooms before deploying; automatic upward rounding is limited to explicitly disposable TEST/demo data.");
    }
}
public static class Passwords
{
    public static string Hash(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var key = Rfc2898DeriveBytes.Pbkdf2(password, salt, 210_000, HashAlgorithmName.SHA256, 32);
        return $"210000.{Convert.ToBase64String(salt)}.{Convert.ToBase64String(key)}";
    }
    public static bool Verify(string password, string hash)
    {
        try { var parts = hash.Split('.'); var expected = Convert.FromBase64String(parts[2]); return CryptographicOperations.FixedTimeEquals(Rfc2898DeriveBytes.Pbkdf2(password, Convert.FromBase64String(parts[1]), int.Parse(parts[0]), HashAlgorithmName.SHA256, expected.Length), expected); }
        catch (Exception e) when (e is FormatException or IndexOutOfRangeException or ArgumentException) { return false; }
    }
}
