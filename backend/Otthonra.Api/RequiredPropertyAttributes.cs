namespace Otthonra.Api;

/// <summary>Required seller facts, enforced on HTTP writes and by the stored schema.</summary>
public static class RequiredPropertyAttributes
{
    public const string ConditionConstraint = "CK_Properties_RequiredCondition";
    public const string FloorConstraint = "CK_Properties_FloorMetadata";
    public const string ConditionSql = "(`Type` COLLATE utf8mb4_general_ci = 'Telek' AND `Condition`='') OR (`Type` COLLATE utf8mb4_general_ci <> 'Telek' AND BINARY `Condition` IN (BINARY 'Felújítandó',BINARY 'Átlagos',BINARY 'Jó',BINARY 'Új/felújított'))";
    public const string FloorSql = """
        (`Type` COLLATE utf8mb4_general_ci NOT IN ('Lakás','Üzlethelyiség') OR (`Floor` IS NOT NULL AND `BuildingFloors` IS NOT NULL))
        AND (`Type` COLLATE utf8mb4_general_ci NOT IN ('Ház','Telek') OR (`Floor` IS NULL AND `BuildingFloors` IS NULL AND `FloorIsUpperRange`=FALSE))
        AND (`Floor` IS NULL OR (`Floor` BETWEEN -5 AND 200 AND (`Floor`=0.5 OR MOD(`Floor`,1)=0)))
        AND (`BuildingFloors` IS NULL OR `BuildingFloors` BETWEEN 0 AND 200)
        AND (`Floor` IS NULL OR `BuildingFloors` IS NULL OR `Floor`<=`BuildingFloors` OR (`Floor`=0.5 AND `BuildingFloors`=0))
        AND (`FloorIsUpperRange`=FALSE OR (`Floor` IS NOT NULL AND `Floor`=9))
        """;

    public static bool NeedsFloor(string? type) => Rules.Normalize(type ?? "") is "LAKAS" or "UZLETHELYISEG";
    public static bool ExcludesFloor(string? type) => Rules.Normalize(type ?? "") is "HAZ" or "TELEK";

    public static string Condition(string? value)
    {
        var condition = PropertyAttributes.Choice(value, PropertyAttributes.Conditions, "állapot", condition: true);
        if (condition.Length == 0) throw new ApiException(400, "Az ingatlan állapotának megadása kötelező.");
        return condition;
    }

    public static void ValidateFloor(PropertyInput input)
    {
        if (NeedsFloor(input.Type) && (!input.Floor.HasValue || !input.BuildingFloors.HasValue))
            throw new ApiException(400, "Lakásnál és üzlethelyiségnél az emelet és az épület emeleteinek száma kötelező.");
    }

    public static (string Condition, decimal? Floor, int? Height, bool Upper) UpgradeExisting(
        string type, string previousCondition, decimal? previousFloor, int? previousHeight, bool previousUpper, bool repairSynthetic)
    {
        if (LandAttributes.IsLand(type)) return ("", null, null, false);
        var condition = PropertyAttributes.NormalizeCondition(previousCondition);
        if (!PropertyAttributes.Conditions.Contains(condition))
        {
            if (!repairSynthetic) throw new InvalidOperationException("Existing property condition data must be completed before the required-attributes schema upgrade.");
            condition = "Átlagos";
        }
        var needsFloor = NeedsFloor(type);
        var excluded = ExcludesFloor(type);
        var floor = excluded ? null : previousFloor;
        var height = excluded ? null : previousHeight;
        var upper = !excluded && previousUpper;
        if (repairSynthetic)
        {
            // Only explicitly opted-in disposable TEST/development demo data
            // may receive invented values. Real records must first be completed.
            if (needsFloor && !floor.HasValue || floor.HasValue && !PropertyAttributes.KnownFloor(floor)) floor = 0;
            if (height is < 0 or > 200) height = null;
            if (needsFloor && !height.HasValue) height = Math.Max(0, (int)decimal.Ceiling(floor ?? 0));
            if (floor > height && !(floor == .5m && height == 0)) height = Math.Max(0, (int)decimal.Ceiling(floor!.Value));
            if (upper && floor != 9) upper = false;
        }
        if (needsFloor && (!floor.HasValue || !height.HasValue)
            || floor.HasValue && !PropertyAttributes.KnownFloor(floor)
            || height is < 0 or > 200
            || floor > height && !(floor == .5m && height == 0)
            || upper && floor != 9)
            throw new InvalidOperationException("Existing property floor data must be completed before the required-attributes schema upgrade.");
        return (condition, floor, height, upper);
    }
}
