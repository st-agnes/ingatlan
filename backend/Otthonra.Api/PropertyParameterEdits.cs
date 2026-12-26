using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

/// <summary>One successfully committed material edit, never a creation or a photo/price/text-only save.</summary>
public sealed class PropertyParameterEdit
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PropertyId { get; set; }
    public DateTime ChangedAt { get; set; }
}

/// <summary>
/// The caller locks the owner and current property, checks this policy before replacing its values,
/// then saves the receipt and property in the same transaction. This is deliberately independent
/// of duplicate detection: suspected duplicates receive exactly the same ordinary editing rule.
/// </summary>
public static class PropertyParameterEdits
{
    public const int MaximumEdits = 2;
    public static readonly TimeSpan Window = TimeSpan.FromDays(60);

    // Keep an explicit inventory: immutable IDs, publication lifecycle, derived postal coordinates,
    // provider data, photo billing and display adapters are not user-entered parameters.
    // An owner-selected map point is an explicit location parameter and does count.
    private static readonly (string Name, Func<Property, object?> Value)[] Fields = [
        (nameof(Property.Title), p => p.Title),
        (nameof(Property.LocationId), p => p.LocationId),
        (nameof(Property.StreetId), p => p.StreetId),
        (nameof(Property.NoPostalAddress), p => p.NoPostalAddress),
        (nameof(Property.Position), p => p.NoPostalAddress ? p.Position?.AsText() : null),
        (nameof(Property.HouseNumber), p => p.HouseNumber),
        (nameof(Property.PostalCode), p => p.PostalCode),
        (nameof(Property.HideStreet), p => p.HideStreet),
        (nameof(Property.HideHouseNumber), p => p.HideHouseNumber),
        (nameof(Property.Type), p => p.Type),
        (nameof(Property.Area), p => p.Area),
        (nameof(Property.CommercialType), p => p.CommercialType),
        (nameof(Property.LandType), p => p.LandType),
        (nameof(Property.LandPosition), p => p.LandPosition),
        (nameof(Property.LandZone), p => p.LandZone),
        (nameof(Property.MaxBuildability), p => p.MaxBuildability),
        (nameof(Property.MaxBuildingHeight), p => p.MaxBuildingHeight),
        (nameof(Property.LandElectricity), p => p.LandElectricity),
        (nameof(Property.LandWater), p => p.LandWater),
        (nameof(Property.LandGas), p => p.LandGas),
        (nameof(Property.LandSewer), p => p.LandSewer),
        (nameof(Property.LotArea), p => p.LotArea),
        (nameof(Property.Rooms), p => p.Rooms),
        (nameof(Property.WholeRooms), p => Rules.RoomCounts(p).WholeRooms),
        (nameof(Property.HalfRooms), p => Rules.RoomCounts(p).HalfRooms),
        (nameof(Property.Floor), p => p.Floor),
        (nameof(Property.FloorIsUpperRange), p => p.FloorIsUpperRange),
        (nameof(Property.IsAttic), p => p.IsAttic),
        (nameof(Property.BuildingFloors), p => p.BuildingFloors),
        (nameof(Property.PrivateGarden), p => p.PrivateGarden),
        (nameof(Property.Condition), p => p.Condition),
        (nameof(Property.Building), p => p.Building),
        (nameof(Property.ConstructionYear), p => p.ConstructionYear),
        (nameof(Property.ConstructionYearExact), p => p.ConstructionYearExact),
        (nameof(Property.View), p => p.View),
        (nameof(Property.CeilingHeight), p => p.CeilingHeight),
        (nameof(Property.HeatingType), p => p.HeatingType),
        (nameof(Property.Insulated), p => p.Insulated),
        (nameof(Property.EnergyRating), p => p.EnergyRating),
        (nameof(Property.EnergyRatingScheme), p => p.EnergyRatingScheme),
        (nameof(Property.AirConditioning), p => p.AirConditioning),
        (nameof(Property.SolarPanels), p => p.SolarPanels),
        (nameof(Property.Balcony), p => p.Balcony),
        (nameof(Property.Elevator), p => p.Elevator),
        (nameof(Property.ParkingTypesJson), p => string.Join("\n", PropertyAttributes.Parking(p)
            .Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)))
    ];

    public static IReadOnlyList<string> MaterialPropertyNames { get; } = Array.AsReadOnly(Fields.Select(field => field.Name).ToArray());

    /// <summary>Compare already validated/canonicalized values, not the raw form or JSON formatting.</summary>
    public static bool HasMaterialChanges(Property current, Property proposed) =>
        Fields.Any(field => !Equals(field.Value(current), field.Value(proposed)));

    public static bool WithinWindow(DateTime changedAt, DateTime now) => changedAt > now - Window;

    public static void EnsureWindowAvailable(IEnumerable<DateTime> recentEdits, DateTime now)
    {
        if (recentEdits.Count(changedAt => WithinWindow(changedAt, now)) >= MaximumEdits)
            throw new ApiException(409, "Az ingatlan adatait 60 napon belül legfeljebb kétszer módosíthatod. Az árat, a képeket és a leírást továbbra is módosíthatod.");
    }

    public static async Task<bool> EnforceAndRecordAsync(AppDb db, Property current, Property proposed,
        DateTime now, CancellationToken cancellationToken = default)
    {
        EnsureSameProperty(current, proposed);
        if (!HasMaterialChanges(current, proposed)) return false;
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Parameter edits require an owned-property lock and transaction.");
        await AssertAvailableAsync(db, current, proposed, now, cancellationToken);
        db.Set<PropertyParameterEdit>().Add(new PropertyParameterEdit { PropertyId = current.Id, ChangedAt = now });
        return true;
    }

    /// <summary>A read-only early check avoids an unnecessary geocoder call; the locked write still rechecks.</summary>
    public static async Task<bool> AssertAvailableAsync(AppDb db, Property current, Property proposed,
        DateTime now, CancellationToken cancellationToken = default)
    {
        EnsureSameProperty(current, proposed);
        if (!HasMaterialChanges(current, proposed)) return false;
        var cutoff = now - Window;
        // The parent FOR UPDATE lock serializes changes to this property across instances.
        // Only the two most recent rows are needed, using (PropertyId, ChangedAt).
        var recent = await db.Set<PropertyParameterEdit>().AsNoTracking()
            .Where(edit => edit.PropertyId == current.Id && edit.ChangedAt > cutoff)
            .OrderByDescending(edit => edit.ChangedAt).Take(MaximumEdits)
            .Select(edit => edit.ChangedAt).ToListAsync(cancellationToken);
        EnsureWindowAvailable(recent, now);
        return true;
    }

    private static void EnsureSameProperty(Property current, Property proposed)
    {
        if (current.Id != proposed.Id || current.OwnerId != proposed.OwnerId)
            throw new InvalidOperationException("Parameter edit comparison requires the same owned property.");
    }
}
