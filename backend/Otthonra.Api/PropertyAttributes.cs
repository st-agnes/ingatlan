using System.Text.Json;

namespace Otthonra.Api;

/// <summary>Canonical attributes shared by listing validation and matching.</summary>
public static class PropertyAttributes
{
    public static readonly string[] Conditions = ["Felújítandó", "Átlagos", "Jó", "Új/felújított"];
    public static readonly string[] Buildings = ["Tégla", "Panel", "Csúsztatott zsalu", "Vályog", "Szilikát", "Vegyes falazat", "Fa", "Könnyűszerkezet", "Kő és tégla", "Rönkház", "Passzívház", "Egyéb"];
    public static readonly string[] ConstructionAges = ["10 évnél fiatalabb", "10–30 év közötti", "31–40 év közötti", "41–50 év közötti", "Több mint 50 éves"];
    public static readonly string[] Views = ["Kertre néző", "Utcai", "Udvari", "Panorámás"];
    public static readonly string[] CeilingHeights = ["3 m alatti", "3 m feletti"];
    public static readonly string[] HeatingTypes = ["Gázkazán / cirkó", "Gázkonvektor", "Távfűtés", "Házközponti fűtés", "Hőszivattyú", "Fűtő klíma", "Elektromos fűtés", "Fa- / vegyes tüzelésű kazán", "Pelletkazán", "Kályha / cserépkályha", "Kandalló", "Egyéb", "Nincs fűtés"];
    public static readonly string[] EnergyRatings = ["I", "H", "G", "F", "E", "D", "C", "B", "A", "A+", "A++", "A+++"];
    public static readonly string[] ParkingTypes = ["Utcai parkolás", "Udvari beálló", "Fedett beálló", "Garázs", "Mélygarázs", "Teremgarázs", "Egyéb"];

    // Old rows retain their stored value. Only the representation used for
    // reading/filtering is canonicalized; no data-rewriting migration is needed.
    public static string NormalizeCondition(string? value)
    {
        var text = value?.Trim() ?? "";
        return Rules.Normalize(text) switch
        {
            "FELUJITOTT" or "UJSZERU" or "UJ EPITESU" => "Új/felújított",
            "JO ALLAPOTU" => "Jó",
            _ => Canonical(text, Conditions)
        };
    }
    public static string NormalizeBuilding(string? value) => Canonical(value?.Trim() ?? "", Buildings);
    public static string NormalizeHeating(string? value) => Rules.Normalize(value ?? "") switch {
        "GAZKAZAN" or "GAZCIRKO" => "Gázkazán / cirkó",
        "KLIMA" => "Fűtő klíma",
        "VEGYES TUEZELESU KAZAN" or "VEGYES TUZELESU KAZAN" => "Fa- / vegyes tüzelésű kazán",
        "CSEREPKALYHA" => "Kályha / cserépkályha",
        _ => Canonical(value?.Trim() ?? "", HeatingTypes)
    };
    public static string[] Parking(Property property)
    {
        var values = property.ParkingTypesJson is not null
            ? Dto.Strings(property.ParkingTypesJson)
            : string.IsNullOrWhiteSpace(property.ParkingType) ? [] : new[] { property.ParkingType };
        return values.Select(value => Canonical(value.Trim(), ParkingTypes)).Distinct().ToArray();
    }
    private static string Canonical(string value, string[] options) =>
        options.FirstOrDefault(option => Rules.Normalize(option) == Rules.Normalize(value)) ?? value;

    public static string Choice(string? value, string[] options, string name, bool condition = false)
    {
        var text = Rules.PublicText(value, 100);
        if (text.Length == 0) return "";
        var result = condition ? NormalizeCondition(text) : ReferenceEquals(options, HeatingTypes) ? NormalizeHeating(text) : Canonical(text, options);
        if (!options.Contains(result)) throw new ApiException(400, $"Érvénytelen {name}.");
        return result;
    }
    private static string ChoicePreservingLegacy(string? value, string previous, string[] options, string name, bool condition = false)
    {
        var text = Rules.PublicText(value, 100);
        var canonical = condition ? NormalizeCondition(text) : ReferenceEquals(options, HeatingTypes) ? NormalizeHeating(text) : Canonical(text, options);
        // Older API versions permitted arbitrary metadata. An unrelated edit
        // may retain that exact value, but cannot introduce another unknown one.
        if (text.Length > 0 && text == previous.Trim() && !options.Contains(canonical)) return text;
        return Choice(text, options, name, condition);
    }
    public static string[] Selections(string[]? values, string[] options, string name, bool condition = false)
    {
        if (values is null) return [];
        if (values.Length > options.Length) throw new ApiException(400, $"Túl sok {name} került megadásra.");
        var result = values.Select(value => Choice(value, options, name, condition)).ToArray();
        if (result.Any(string.IsNullOrEmpty)) throw new ApiException(400, $"Érvénytelen {name}.");
        return result.Distinct().ToArray();
    }
    public static bool KnownFloor(decimal? floor) => floor is >= -5m and <= 200m
        && (floor == .5m || decimal.Truncate(floor.Value) == floor.Value);
    public static decimal FloorBucket(decimal floor) => floor is >= 8m and <= 11m ? 8m : floor;
    public static decimal? EffectiveTopFloor(Property property) => property.BuildingFloors == 0 && property.Floor == .5m
        ? .5m : property.BuildingFloors;
    public static bool KnownTopFloor(Property property) => !property.FloorIsUpperRange && KnownFloor(property.Floor)
        && property.BuildingFloors is >= 0 and <= 200 && property.Floor <= EffectiveTopFloor(property);
    public static bool BelowTopFloor(Property property) => KnownTopFloor(property) && property.Floor < EffectiveTopFloor(property);
    public static bool AboveGroundFloor(Property property) => KnownFloor(property.Floor) && property.Floor > 0;
    public static decimal[] FloorSelections(decimal[]? values)
    {
        if (values is null) return [];
        // Old callers can still echo 9/10/11. The visible search category now
        // combines every floor at or above eight, without changing raw receipts.
        if (values.Length > 14 || values.Any(value => value != .5m
            && (value < -1m || value > 11m || decimal.Truncate(value) != value)))
            throw new ApiException(400, "Érvénytelen emeletlista.");
        return values.Select(FloorBucket).Distinct().ToArray();
    }
    public static decimal[] Floors(string? json) => string.IsNullOrWhiteSpace(json) ? []
        : (JsonSerializer.Deserialize<decimal[]>(json) ?? []).Select(FloorBucket).Distinct().ToArray();

    private static bool Selected(string[] selected, string? propertyValue) => selected.Length == 0
        || (!string.IsNullOrEmpty(propertyValue) && selected.Contains(propertyValue));

    public static bool Compatible(Property property, SearchRequest search)
    {
        if (LandAttributes.IsLand(search.Type)) return LandAttributes.Compatible(property, search);
        var conditions = Dto.Strings(search.ConditionsJson).Select(NormalizeCondition).ToArray();
        var buildings = Dto.Strings(search.BuildingsJson).Select(NormalizeBuilding).ToArray();
        var floors = Floors(search.FloorsJson);
        var type = Rules.Normalize(search.Type);
        return Selected(conditions, NormalizeCondition(property.Condition))
            && Selected(buildings, NormalizeBuilding(property.Building))
            && Selected(Dto.Strings(search.ConstructionAgesJson), property.ConstructionAge)
            && Selected(Dto.Strings(search.ViewsJson), property.View)
            && (string.IsNullOrEmpty(search.CeilingHeight) || search.CeilingHeight == property.CeilingHeight)
            && Selected(Dto.Strings(search.HeatingTypesJson).Select(NormalizeHeating).ToArray(), NormalizeHeating(property.HeatingType))
            && EnergyCertificates.MinimumSatisfied(property, search.MinEnergyRating)
            && (!search.AirConditioning || property.AirConditioning == true)
            && (type != "LAKAS" || !search.PrivateGarden || property.PrivateGarden == true)
            && (type == "HAZ" || FloorSelectionSatisfied(property, floors, search.AtticPreference, search.HigherFloorWithElevator)
                && (!search.ExcludeTopFloor || BelowTopFloor(property))
                && (!search.ExcludeGroundFloorAndBelow || AboveGroundFloor(property))
                && (search.AtticPreference != "exclude" || AtticSatisfied(property, "exclude")));
    }

    // "only" is the retained wire value for the attic choice: it is an
    // alternative to selected floors, while the exclusion flags stay conjunctive.
    public static bool FloorSelectionSatisfied(Property property, decimal[] floors, string? atticPreference, bool higherFloorWithElevator = false) =>
        floors.Length == 0 && atticPreference != "only"
        || KnownFloor(property.Floor) && floors.Any(floor => floor == 8m ? property.Floor!.Value >= 8m : floor == property.Floor!.Value)
        || HigherFloorSatisfied(property, floors, higherFloorWithElevator)
        || atticPreference == "only" && property.IsAttic == true;

    public static bool HigherFloorSatisfied(Property property, decimal[] floors, bool allowed) =>
        allowed && floors.Length > 0 && property.Elevator && KnownFloor(property.Floor) && property.Floor > floors.Max();

    public static bool AtticSatisfied(Property property, string? preference) => preference switch {
        "only" => property.IsAttic == true, "exclude" => property.IsAttic == false, _ => true
    };
    public static void Apply(Property property, PropertyInput input)
    {
        property.Condition = RequiredPropertyAttributes.Condition(input.Condition);
        property.Building = ChoicePreservingLegacy(input.Building, property.Building, Buildings, "falazat");
        ConstructionYears.Apply(property, input);
        property.View = Choice(input.View, Views, "kilátás");
        property.CeilingHeight = Choice(input.CeilingHeight, CeilingHeights, "belmagasság");
        property.HeatingType = ChoicePreservingLegacy(input.HeatingType, property.HeatingType, HeatingTypes, "fűtéstípus");
        EnergyCertificates.Apply(property, input);
        var parking = ParkingSelections(property, input);
        property.ParkingTypesJson = JsonSerializer.Serialize(parking);
        property.ParkingType = string.Join(", ", parking);
        property.Insulated = input.Insulated;
        property.AirConditioning = input.AirConditioning;
        property.SolarPanels = input.SolarPanels;
    }
    private static string[] ParkingSelections(Property property, PropertyInput input)
    {
        var previous = Parking(property);
        // An older client echoes only the compatibility string. Preserve the
        // authoritative stored list rather than splitting its joined label.
        if (input.ParkingTypes is null && property.ParkingTypesJson is not null && input.ParkingType == property.ParkingType)
            return previous;
        var values = input.ParkingTypes ?? (string.IsNullOrWhiteSpace(input.ParkingType) ? [] : new[] { input.ParkingType! });
        if (values.Length > 20) throw new ApiException(400, "Túl sok parkolóhelytípus került megadásra.");
        return values.Select(value => {
            var text = Rules.PublicText(value, 100);
            var canonical = Canonical(text, ParkingTypes);
            if (text.Length == 0 || !ParkingTypes.Contains(canonical) && !previous.Contains(text))
                throw new ApiException(400, "Érvénytelen parkolóhelytípus.");
            return canonical;
        }).Distinct().ToArray();
    }
    public static void Apply(SearchRequest search, SearchInput input)
    {
        search.ConditionsJson = JsonSerializer.Serialize(Selections(input.Conditions, Conditions, "állapot", condition: true));
        search.BuildingsJson = JsonSerializer.Serialize(Selections(input.Buildings, Buildings, "falazat"));
        search.ConstructionAgesJson = JsonSerializer.Serialize(Selections(input.ConstructionAges, ConstructionAges, "építési korcsoport"));
        search.ViewsJson = JsonSerializer.Serialize(Selections(input.Views, Views, "kilátás"));
        search.CeilingHeight = Choice(input.CeilingHeight, CeilingHeights, "belmagasság");
        search.FloorsJson = JsonSerializer.Serialize(Rules.Normalize(search.Type) == "HAZ" ? Array.Empty<decimal>() : FloorSelections(input.Floors));
        search.HeatingTypesJson = JsonSerializer.Serialize(Selections(input.HeatingTypes, HeatingTypes, "fűtéstípus"));
        var attic = Rules.Optional(input.AtticPreference, 20);
        if (attic is not ("" or "only" or "exclude")) throw new ApiException(400, "Érvénytelen tetőtér-feltétel.");
        search.AtticPreference = Rules.Normalize(search.Type) == "HAZ" ? "" : attic;
        search.HigherFloorWithElevator = Rules.Normalize(search.Type) != "HAZ" && input.HigherFloorWithElevator;
        search.MinEnergyRating = Choice(input.MinEnergyRating, EnergyRatings, "minimum energetikai besorolás");
    }
}


/// <summary>One persisted year plus precision; 1950 is the public "1950 or earlier" sentinel.</summary>
public static class ConstructionYears
{
    public const int Earliest = 1950;
    public const string ConstraintName = "CK_Properties_ConstructionYear";
    public const string ConstraintSql = "(`ConstructionYear` IS NULL OR `ConstructionYear` BETWEEN 1950 AND 9999) AND `ConstructionYearExact` IN (0,1) AND (`ConstructionYearExact`=0 OR (`ConstructionYear` IS NOT NULL AND `ConstructionYear`>1950))";
    public static void Validate(int? year, bool exact, int? currentYear = null)
    {
        if (year.HasValue && (year < Earliest || year > (currentYear ?? DateTime.UtcNow.Year)) || exact && (!year.HasValue || year == Earliest))
            throw new ApiException(400, "Az építés éve 1950 és az aktuális év közé essen; pontos évszámként 1950 utáni évet adj meg.");
    }
    public static int? FromLegacy(string? category, int? currentYear = null)
    {
        var canonical = PropertyAttributes.ConstructionAges.FirstOrDefault(value => Rules.Normalize(value) == Rules.Normalize(category ?? ""));
        var rank = Array.IndexOf(PropertyAttributes.ConstructionAges, canonical);
        return rank < 0 ? null : Math.Max(Earliest, (currentYear ?? DateTime.UtcNow.Year) - new[] {5,20,35,45,60}[rank]);
    }
    public static int Rank(int? year, int? currentYear = null)
    {
        if (!year.HasValue || year < Earliest || year > (currentYear ?? DateTime.UtcNow.Year)) return -1;
        var age = (currentYear ?? DateTime.UtcNow.Year) - year.Value;
        return age < 10 ? 0 : age <= 30 ? 1 : age <= 40 ? 2 : age <= 50 ? 3 : 4;
    }
    public static string Category(int? year, int? currentYear = null)
    {
        var rank = Rank(year, currentYear);
        return rank < 0 ? "" : PropertyAttributes.ConstructionAges[rank];
    }
    public static void Apply(Property property, PropertyInput input)
    {
        var year = input.ConstructionYear;
        var exact = input.ConstructionYearExact;
        if (year is null && exact) Validate(year, exact);
        if (year is null && input.ConstructionAge is not null)
        {
            var category = PropertyAttributes.Choice(input.ConstructionAge, PropertyAttributes.ConstructionAges, "építési korcsoport");
            // Old clients echo only the derived category on unrelated saves.
            // Preserve a more specific stored fact instead of replacing it by a midpoint.
            if (category.Length > 0 && property.ConstructionYear.HasValue && category == property.ConstructionAge)
            {
                year = property.ConstructionYear; exact = property.ConstructionYearExact;
            }
            else year = FromLegacy(category);
        }
        Validate(year, exact);
        property.ConstructionYear = year; property.ConstructionYearExact = exact;
    }
    public static string Label(int? year, bool exact) => year is null ? "Nem adom meg / fogalmam sincs"
        : year == Earliest ? "1950 vagy az előtti" : exact ? year.Value.ToString() : year + " körüli";
    // YEAR(UTC_DATE()) is statement-constant: aging requires no row rewrite or extra query.
    public static string RankSql(string alias = "p") => $"CASE WHEN {alias}.`ConstructionYear` IS NULL OR {alias}.`ConstructionYear`<1950 OR {alias}.`ConstructionYear`>YEAR(UTC_DATE()) THEN -1 WHEN YEAR(UTC_DATE())-{alias}.`ConstructionYear`<10 THEN 0 WHEN YEAR(UTC_DATE())-{alias}.`ConstructionYear`<=30 THEN 1 WHEN YEAR(UTC_DATE())-{alias}.`ConstructionYear`<=40 THEN 2 WHEN YEAR(UTC_DATE())-{alias}.`ConstructionYear`<=50 THEN 3 ELSE 4 END";
}
