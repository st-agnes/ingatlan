using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public static class LandAttributes
{
    public static readonly string[] Types = ["Lakóövezeti telek", "Üdülőövezeti telek", "Kereskedelmi, szolgáltató telek", "Ipari telek", "Mezőgazdasági terület", "Erdőterület", "Egyéb telek"];
    public static readonly string[] Positions = ["Külterület", "Belterület", "Zártkert"];
    public static readonly string[] Zones = ["Lke", "Lf", "Lk", "Ln", "Vt", "Gksz", "Gip", "Üh", "Üü", "Má", "Mk"];
    public static readonly string[] UtilityOptions = ["plot", "street", "none"];
    public const decimal MaximumHeight = 9999.99m;
    public const string PropertyConstraint = "CK_Properties_LandAttributes";
    public const string SearchConstraint = "CK_SearchRequests_LandAttributes";
    public static bool IsLand(string? type) => Rules.Normalize(type ?? "") == "TELEK";
    public static string UtilityLabel(string? value) => value switch { "plot" => "Telken belül", "street" => "Utcában", "none" => "Nincs", _ => "Nincs megadva" };
    private static string In(string column, string[] values) => $"BINARY `{column}` IN ({string.Join(',', new[] { "" }.Concat(values).Select(value => "BINARY '" + value.Replace("'", "''") + "'"))})";
    private static string ArraySql(string column, string[] values)
    {
        var schema = JsonSerializer.Serialize(new { type = "array", items = new { type = "string", @enum = values }, uniqueItems = true },
            new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
        return $"(`{column}` IS NOT NULL AND JSON_VALID(`{column}`) AND JSON_SCHEMA_VALID('{schema}',`{column}`))";
    }
    private static string NumberSql(string column, decimal max) => $"(`{column}` IS NULL OR `{column}` BETWEEN 0 AND {max.ToString(System.Globalization.CultureInfo.InvariantCulture)})";
    public static string PropertySql => string.Join(" AND ", new[] {
        In(nameof(Property.LandType), Types), In(nameof(Property.LandPosition), Positions), In(nameof(Property.LandZone), Zones),
        In(nameof(Property.LandElectricity), UtilityOptions), In(nameof(Property.LandWater), UtilityOptions), In(nameof(Property.LandGas), UtilityOptions), In(nameof(Property.LandSewer), UtilityOptions),
        NumberSql(nameof(Property.MaxBuildability), 100), NumberSql(nameof(Property.MaxBuildingHeight), MaximumHeight),
        "(`Type` COLLATE utf8mb4_general_ci <> 'Telek' OR (" + PropertyResidentialEmptySql + "))",
        "(`Type` COLLATE utf8mb4_general_ci = 'Telek' OR (`LandType`='' AND `LandPosition`='' AND `LandZone`='' AND `MaxBuildability` IS NULL AND `MaxBuildingHeight` IS NULL AND `LandElectricity`='' AND `LandWater`='' AND `LandGas`='' AND `LandSewer`=''))"
    });
    public static readonly string[] SearchListFields = [nameof(SearchRequest.LandTypesJson), nameof(SearchRequest.LandPositionsJson), nameof(SearchRequest.LandZonesJson), nameof(SearchRequest.LandElectricityOptionsJson), nameof(SearchRequest.LandWaterOptionsJson), nameof(SearchRequest.LandGasOptionsJson), nameof(SearchRequest.LandSewerOptionsJson)];
    public static string SearchSql => string.Join(" AND ", new[] {
        ArraySql(SearchListFields[0], Types), ArraySql(SearchListFields[1], Positions), ArraySql(SearchListFields[2], Zones),
        ArraySql(SearchListFields[3], UtilityOptions), ArraySql(SearchListFields[4], UtilityOptions), ArraySql(SearchListFields[5], UtilityOptions), ArraySql(SearchListFields[6], UtilityOptions),
        NumberSql(nameof(SearchRequest.MinBuildability), 100), NumberSql(nameof(SearchRequest.MinBuildingHeight), MaximumHeight),
        "(`Type` COLLATE utf8mb4_general_ci <> 'Telek' OR (" + SearchResidentialEmptySql + "))",
        "(`Type` COLLATE utf8mb4_general_ci = 'Telek' OR (`MinBuildability` IS NULL AND `MinBuildingHeight` IS NULL AND " + string.Join(" AND ", SearchListFields.Select(column => $"JSON_LENGTH(`{column}`)=0")) + "))"
    });
    public const string PropertyResidentialEmptySql = "`Rooms`=0 AND `WholeRooms` IS NULL AND `HalfRooms` IS NULL AND `LotArea` IS NULL AND `Condition`='' AND `Building`='' AND `ConstructionYear` IS NULL AND `ConstructionYearExact`=0 AND `View`='' AND `CeilingHeight`='' AND `HeatingType`='' AND `Insulated` IS NULL AND `EnergyRating`='' AND `EnergyRatingScheme`='' AND `AirConditioning` IS NULL AND `SolarPanels` IS NULL AND `ParkingType`='' AND `ParkingTypesJson`='[]' AND `Balcony` IS NULL AND `Elevator`=0 AND `Floor` IS NULL AND `FloorIsUpperRange`=0 AND `IsAttic` IS NULL AND `BuildingFloors` IS NULL AND `PrivateGarden` IS NULL";
    public const string SearchResidentialEmptySql = "`MinRooms` IS NULL AND `MaxRooms` IS NULL AND `ConditionsJson`='[]' AND `BuildingsJson`='[]' AND `ConstructionAgesJson`='[]' AND `ViewsJson`='[]' AND `CeilingHeight`='' AND `FloorsJson`='[]' AND `HeatingTypesJson`='[]' AND `AtticPreference`='' AND `HigherFloorWithElevator`=0 AND `MinEnergyRating`='' AND `Balcony`=0 AND `Elevator`=0 AND `ExcludeTopFloor`=0 AND `ExcludeGroundFloorAndBelow`=0 AND `AirConditioning`=0 AND `PrivateGarden`=0 AND `MoveIn`=''";
    private static decimal? Number(decimal? value, decimal maximum, string name)
    {
        if (value is < 0 || value > maximum || value.HasValue && decimal.Round(value.Value, 2) != value)
            throw new ApiException(400, $"Érvénytelen {name}; legfeljebb két tizedesjegy adható meg.");
        return value;
    }
    public static void Apply(Property p, PropertyInput i)
    {
        ClearResidential(p);
        p.LandType = PropertyAttributes.Choice(i.LandType, Types, "telektípus");
        p.LandPosition = PropertyAttributes.Choice(i.LandPosition, Positions, "telek fekvése");
        p.LandZone = PropertyAttributes.Choice(i.LandZone, Zones, "övezeti besorolás");
        p.MaxBuildability = Number(i.MaxBuildability, 100, "beépíthetőség");
        p.MaxBuildingHeight = Number(i.MaxBuildingHeight, MaximumHeight, "építménymagasság");
        p.LandElectricity = PropertyAttributes.Choice(i.LandElectricity, UtilityOptions, "villanyellátás");
        p.LandWater = PropertyAttributes.Choice(i.LandWater, UtilityOptions, "vízellátás");
        p.LandGas = PropertyAttributes.Choice(i.LandGas, UtilityOptions, "gázellátás");
        p.LandSewer = PropertyAttributes.Choice(i.LandSewer, UtilityOptions, "csatornázás");
    }
    public static void Apply(SearchRequest s, SearchInput i)
    {
        ClearResidential(s);
        s.LandTypesJson = JsonSerializer.Serialize(PropertyAttributes.Selections(i.LandTypes, Types, "telektípus"));
        s.LandPositionsJson = JsonSerializer.Serialize(PropertyAttributes.Selections(i.LandPositions, Positions, "telek fekvése"));
        s.LandZonesJson = JsonSerializer.Serialize(PropertyAttributes.Selections(i.LandZones, Zones, "övezeti besorolás"));
        s.MinBuildability = Number(i.MinBuildability, 100, "minimum beépíthetőség");
        s.MinBuildingHeight = Number(i.MinBuildingHeight, MaximumHeight, "minimum építménymagasság");
        s.LandElectricityOptionsJson = JsonSerializer.Serialize(PropertyAttributes.Selections(i.LandElectricityOptions, UtilityOptions, "villanyellátás"));
        s.LandWaterOptionsJson = JsonSerializer.Serialize(PropertyAttributes.Selections(i.LandWaterOptions, UtilityOptions, "vízellátás"));
        s.LandGasOptionsJson = JsonSerializer.Serialize(PropertyAttributes.Selections(i.LandGasOptions, UtilityOptions, "gázellátás"));
        s.LandSewerOptionsJson = JsonSerializer.Serialize(PropertyAttributes.Selections(i.LandSewerOptions, UtilityOptions, "csatornázás"));
    }
    public static void Clear(Property p)
    {
        p.LandType = p.LandPosition = p.LandZone = p.LandElectricity = p.LandWater = p.LandGas = p.LandSewer = "";
        p.MaxBuildability = p.MaxBuildingHeight = null;
    }
    public static void Clear(SearchRequest s)
    {
        s.LandTypesJson = s.LandPositionsJson = s.LandZonesJson = s.LandElectricityOptionsJson = s.LandWaterOptionsJson = s.LandGasOptionsJson = s.LandSewerOptionsJson = "[]";
        s.MinBuildability = s.MinBuildingHeight = null;
    }
    public static void ClearResidential(Property p)
    {
        p.Rooms = 0; p.WholeRooms = p.HalfRooms = null; p.LotArea = null;
        p.Floor = null; p.FloorIsUpperRange = false; p.BuildingFloors = null; p.IsAttic = p.PrivateGarden = null;
        p.Condition = p.Building = p.View = p.CeilingHeight = p.HeatingType = p.EnergyRating = p.EnergyRatingScheme = p.ParkingType = "";
        p.ConstructionYear = null; p.ConstructionYearExact = false; p.ParkingTypesJson = "[]";
        p.Insulated = p.AirConditioning = p.SolarPanels = p.Balcony = null; p.Elevator = false;
    }
    public static void ClearResidential(SearchRequest s)
    {
        s.MinRooms = s.MaxRooms = null;
        s.ConditionsJson = s.BuildingsJson = s.ConstructionAgesJson = s.ViewsJson = s.FloorsJson = s.HeatingTypesJson = "[]";
        s.CeilingHeight = s.AtticPreference = s.MinEnergyRating = s.MoveIn = "";
        s.HigherFloorWithElevator = s.Balcony = s.Elevator = s.ExcludeTopFloor = s.ExcludeGroundFloorAndBelow = s.AirConditioning = s.PrivateGarden = false;
    }
    public static void Validate(Property p)
    {
        _ = PropertyAttributes.Choice(p.LandType, Types, "telektípus"); _ = PropertyAttributes.Choice(p.LandPosition, Positions, "telek fekvése"); _ = PropertyAttributes.Choice(p.LandZone, Zones, "övezeti besorolás");
        foreach (var value in new[] { p.LandElectricity, p.LandWater, p.LandGas, p.LandSewer }) _ = PropertyAttributes.Choice(value, UtilityOptions, "közmű");
        _ = Number(p.MaxBuildability, 100, "beépíthetőség"); _ = Number(p.MaxBuildingHeight, MaximumHeight, "építménymagasság");
    }
    public static void Validate(SearchRequest s)
    {
        _ = PropertyAttributes.Selections(Dto.Strings(s.LandTypesJson), Types, "telektípus"); _ = PropertyAttributes.Selections(Dto.Strings(s.LandPositionsJson), Positions, "telek fekvése"); _ = PropertyAttributes.Selections(Dto.Strings(s.LandZonesJson), Zones, "övezeti besorolás");
        foreach (var value in new[] { s.LandElectricityOptionsJson, s.LandWaterOptionsJson, s.LandGasOptionsJson, s.LandSewerOptionsJson }) _ = PropertyAttributes.Selections(Dto.Strings(value), UtilityOptions, "közmű");
        _ = Number(s.MinBuildability, 100, "minimum beépíthetőség"); _ = Number(s.MinBuildingHeight, MaximumHeight, "minimum építménymagasság");
    }
    private static bool Selected(string json, string actual) => Dto.Strings(json) is var values && (values.Length == 0 || values.Contains(actual));
    public static bool Compatible(Property p, SearchRequest s) => Selected(s.LandTypesJson, p.LandType) && Selected(s.LandPositionsJson, p.LandPosition) && Selected(s.LandZonesJson, p.LandZone)
        && (!s.MinBuildability.HasValue || p.MaxBuildability >= s.MinBuildability) && (!s.MinBuildingHeight.HasValue || p.MaxBuildingHeight >= s.MinBuildingHeight)
        && Selected(s.LandElectricityOptionsJson, p.LandElectricity) && Selected(s.LandWaterOptionsJson, p.LandWater) && Selected(s.LandGasOptionsJson, p.LandGas) && Selected(s.LandSewerOptionsJson, p.LandSewer);
    public static void Configure(ModelBuilder b)
    {
        foreach (var name in new[] { nameof(Property.LandType), nameof(Property.LandPosition), nameof(Property.LandZone), nameof(Property.LandElectricity), nameof(Property.LandWater), nameof(Property.LandGas), nameof(Property.LandSewer) })
            b.Entity<Property>().Property<string>(name).HasMaxLength(name == nameof(Property.LandType) ? 100 : 30).HasDefaultValue("");
        foreach (var name in SearchListFields) b.Entity<SearchRequest>().Property<string>(name).HasColumnType("longtext").IsRequired();
        b.Entity<Property>().Property(p => p.MaxBuildability).HasPrecision(5, 2);
        b.Entity<Property>().Property(p => p.MaxBuildingHeight).HasPrecision(6, 2);
        b.Entity<SearchRequest>().Property(s => s.MinBuildability).HasPrecision(5, 2);
        b.Entity<SearchRequest>().Property(s => s.MinBuildingHeight).HasPrecision(6, 2);
        b.Entity<Property>().ToTable(t => t.HasCheckConstraint(PropertyConstraint, PropertySql));
        b.Entity<SearchRequest>().ToTable(t => t.HasCheckConstraint(SearchConstraint, SearchSql));
    }
}
