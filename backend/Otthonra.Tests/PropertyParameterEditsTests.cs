using System.Reflection;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class PropertyParameterEditsTests
{
    private static Property Sample() => new() {
        Title = "Világos lakásom", LocationId = "city:Debrecen", City = "Debrecen",
        StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = "1/C", PostalCode = "4025",
        Type = "Lakás", Price = 60_000_000, Area = 60, Rooms = 3, WholeRooms = 3, HalfRooms = 0,
        Floor = 2, BuildingFloors = 5, Condition = "Jó", Building = "Tégla", HeatingType = "Gázkazán",
        HideStreet = false, HideHouseNumber = true, ImagesJson = "[]", Description = "Világos ingatlan."
    };

    private static Property Copy(Property original)
    {
        var copy = new Property();
        foreach (var member in typeof(Property).GetProperties(BindingFlags.Instance | BindingFlags.Public)
            .Where(member => member.CanRead && member.CanWrite && member.Name != nameof(Property.PhotoCapacity) && member.Name != nameof(Property.ConstructionAge)))
            member.SetValue(copy, member.GetValue(original));
        return copy;
    }

    public static IEnumerable<object[]> MaterialChanges() => PropertyParameterEdits.MaterialPropertyNames
        .Select(name => new object[] { name });

    [Theory]
    [MemberData(nameof(MaterialChanges))]
    public void EveryMaterialParameterIsCounted(string name)
    {
        var current = Sample();
        if (name == nameof(Property.Position)) { current.NoPostalAddress = true; current.Position = new Point(21.6, 47.5) { SRID = 4326 }; }
        var proposed = Copy(current);
        var member = typeof(Property).GetProperty(name)!;
        object? changed = name switch {
            nameof(Property.Position) => new Point(21.7, 47.6) { SRID = 4326 },
            nameof(Property.ParkingTypesJson) => "[\"Garázs\"]",
            nameof(Property.HalfRooms) => 1,
            nameof(Property.WholeRooms) => 2,
            _ when member.PropertyType == typeof(string) => (string?)member.GetValue(current) + " más",
            _ when member.PropertyType == typeof(bool) => !(bool)member.GetValue(current)!,
            _ when member.PropertyType == typeof(bool?) => member.GetValue(current) is null ? true : !(bool)member.GetValue(current)!,
            _ when member.PropertyType == typeof(decimal) => (decimal)member.GetValue(current)! + 1m,
            _ when member.PropertyType == typeof(decimal?) => (decimal?)member.GetValue(current) + 1m ?? 1m,
            _ when member.PropertyType == typeof(int?) => (int?)member.GetValue(current) + 1 ?? 1,
            _ => throw new InvalidOperationException("Uncovered material field: " + name)
        };
        member.SetValue(proposed, changed);
        Assert.True(PropertyParameterEdits.HasMaterialChanges(current, proposed), name);
        Assert.False(PropertyParameterEdits.HasMaterialChanges(current, Copy(current)));
    }

    [Fact]
    public void YearAndPrecisionChangesAreMaterialEvenInsideTheSameAgeCategory()
    {
        var current = Sample(); current.ConstructionYear = DateTime.UtcNow.Year - 20;
        var proposed = Copy(current); Assert.Equal(current.ConstructionYear, proposed.ConstructionYear);
        proposed.ConstructionYear++; Assert.Equal(current.ConstructionAge, proposed.ConstructionAge);
        Assert.True(PropertyParameterEdits.HasMaterialChanges(current, proposed));
        proposed = Copy(current); proposed.ConstructionYearExact = true;
        Assert.True(PropertyParameterEdits.HasMaterialChanges(current, proposed));
    }

    [Fact]
    public void PriceImagesAndDescriptionRemainUnlimitedEvenWhenTheEditWindowIsFull()
    {
        var current = Sample(); var proposed = Copy(current);
        proposed.Price += 10_000_000;
        proposed.ImagesJson = "[\"https://images.example.test/photo.webp\"]";
        proposed.Description = "Másik részletes szöveg.";
        Assert.False(PropertyParameterEdits.HasMaterialChanges(current, proposed));
    }

    [Fact]
    public void ServerOwnedCoordinatesAndReceiptsPhotoBillingAndArchiveDoNotSpendParameterEdits()
    {
        var current = Sample(); var proposed = Copy(current);
        proposed.CreatedAt = current.CreatedAt.AddDays(1); proposed.CreationRequestId = Guid.NewGuid();
        proposed.CreationRequestHash = "receipt"; proposed.CreationRequestHashVersion = 2;
        proposed.PublicListingKey = "private-receipt";
        proposed.Latitude = 47.5; proposed.Longitude = 21.6;
        proposed.GeocodedAt = DateTime.UtcNow; proposed.GeocodingProvider = "google";
        proposed.GeocodingPlaceId = "place"; proposed.GeocodingQuality = "ROOFTOP"; proposed.GeocodingAddressKey = "key";
        proposed.NeighborhoodIdsJson = "[\"neighborhood:derived\"]";
        proposed.PhotoWorkAt = DateTime.UtcNow;
        proposed.PhotoSlotsJson = "[{\"id\":\"server-only\"}]"; proposed.Archived = true; proposed.Paused = true;
        Assert.False(PropertyParameterEdits.HasMaterialChanges(current, proposed));
    }

    [Fact]
    public void EquivalentParkingOrderAndLegacyRoomAdaptersAreNoOps()
    {
        var current = Sample(); current.ParkingTypesJson = "[\"Garázs\",\"Utcai parkolás\"]";
        var proposed = Copy(current); proposed.ParkingTypesJson = "[ \"Utcai parkolás\", \"Garázs\" ]";
        proposed.ParkingType = "Utcai parkolás, Garázs";
        Assert.False(PropertyParameterEdits.HasMaterialChanges(current, proposed));
        current.WholeRooms = null; current.HalfRooms = null;
        Assert.False(PropertyParameterEdits.HasMaterialChanges(current, proposed));
        proposed.WholeRooms = 2; proposed.HalfRooms = 2;
        Assert.True(PropertyParameterEdits.HasMaterialChanges(current, proposed));
    }

    [Theory]
    [InlineData(nameof(Property.Balcony))]
    [InlineData(nameof(Property.AirConditioning))]
    [InlineData(nameof(Property.PrivateGarden))]
    [InlineData(nameof(Property.Insulated))]
    [InlineData(nameof(Property.SolarPanels))]
    [InlineData(nameof(Property.IsAttic))]
    public void ClearingAnExplicitNoToUnknownIsAlsoAMaterialChange(string name)
    {
        var current = Sample(); var member = typeof(Property).GetProperty(name)!; member.SetValue(current, false);
        var proposed = Copy(current); member.SetValue(proposed, null);
        Assert.True(PropertyParameterEdits.HasMaterialChanges(current, proposed));
    }

    [Fact]
    public void RollingWindowAllowsTwoEditsAndExpiresEachReceiptAtExactlySixtyDays()
    {
        var now = new DateTime(2026, 12, 18, 12, 0, 0, DateTimeKind.Utc);
        Assert.Equal(2, PropertyParameterEdits.MaximumEdits);
        Assert.Equal(TimeSpan.FromDays(60), PropertyParameterEdits.Window);
        PropertyParameterEdits.EnsureWindowAvailable([], now);
        PropertyParameterEdits.EnsureWindowAvailable([now.AddDays(-10)], now);
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyParameterEdits.EnsureWindowAvailable(
            [now.AddDays(-59), now.AddDays(-1)], now)).Status);
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyParameterEdits.EnsureWindowAvailable(
            [now.AddDays(-60).AddTicks(1), now.AddDays(-1)], now)).Status);
        PropertyParameterEdits.EnsureWindowAvailable([now.AddDays(-60), now.AddDays(-1)], now);
        PropertyParameterEdits.EnsureWindowAvailable([now.AddDays(-61), now.AddDays(-60)], now);
        // A slightly ahead server clock must not make a committed edit disappear.
        Assert.Throws<ApiException>(() => PropertyParameterEdits.EnsureWindowAvailable([now, now.AddSeconds(1)], now));
    }

    [Fact]
    public void RevertingAParameterIsAChangeWhileTheCurrentValueRetryIsNot()
    {
        var original = Sample(); var edited = Copy(original); edited.Area = 65;
        Assert.True(PropertyParameterEdits.HasMaterialChanges(original, edited));
        Assert.True(PropertyParameterEdits.HasMaterialChanges(edited, original));
        Assert.False(PropertyParameterEdits.HasMaterialChanges(edited, Copy(edited)));
    }

    [Fact]
    public void AllInputFieldsHaveAnExplicitMaterialOrExemptClassification()
    {
        var exempt = new[] { nameof(PropertyInput.Price), nameof(PropertyInput.Images), nameof(PropertyInput.Description),
            nameof(PropertyInput.Archived), nameof(PropertyInput.CreationRequestId), nameof(PropertyInput.PhotoCapacity),
            nameof(PropertyInput.PhotoPurchaseCredits), nameof(PropertyInput.City), nameof(PropertyInput.District),
            nameof(PropertyInput.Neighborhood), nameof(PropertyInput.Address), nameof(PropertyInput.SecondaryHeatingType),
            nameof(PropertyInput.SharedGarden), nameof(PropertyInput.AddressValidation) };
        var aliases = new Dictionary<string, string>(StringComparer.Ordinal) {
            [nameof(PropertyInput.ConstructionAge)] = nameof(Property.ConstructionYear),
            [nameof(PropertyInput.MapLatitude)] = nameof(Property.Position),
            [nameof(PropertyInput.MapLongitude)] = nameof(Property.Position),
            [nameof(PropertyInput.Street)] = nameof(Property.StreetId),
            [nameof(PropertyInput.ParkingType)] = nameof(Property.ParkingTypesJson),
            [nameof(PropertyInput.ParkingTypes)] = nameof(Property.ParkingTypesJson)
        };
        var material = PropertyParameterEdits.MaterialPropertyNames.ToHashSet(StringComparer.Ordinal);
        var unknown = typeof(PropertyInput).GetProperties().Where(member => !exempt.Contains(member.Name)
            && !material.Contains(aliases.GetValueOrDefault(member.Name, member.Name))).Select(member => member.Name);
        Assert.Empty(unknown);
    }

    [Fact]
    public void RefreshingAddressEvidenceDoesNotSpendAMaterialEdit()
    {
        var input = new PropertyInput("Világos otthon", "Debrecen", null, null, null, "Világos ingatlan.",
            "Lakás", 60_000_000m, 60m, 3m, 2, "Jó", "Tégla", null, false, [],
            LocationId: "city:Debrecen", WholeRooms: 3, HalfRooms: 0, BuildingFloors: 5,
            Street: "Böszörményi út", StreetId: "street:aae22ff8e2d0fa698c0291dc", HouseNumber: "1/C", PostalCode: "4027");
        var current = new Property(); Rules.Apply(current, input);
        foreach (var proof in new[] { "first-private-evidence", "refreshed-private-evidence" })
        {
            var proposed = Copy(current); Rules.Apply(proposed, input with { AddressValidation = proof });
            Assert.False(PropertyParameterEdits.HasMaterialChanges(current, proposed));
        }
    }

    [Fact]
    public void EveryPersistedPropertyFieldHasAnExplicitMaterialOrServerOwnedClassification()
    {
        using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
        var exempt = new[] { nameof(Property.Id), nameof(Property.OwnerId), nameof(Property.CreationRequestId),
            nameof(Property.CreationRequestHash), nameof(Property.CreationRequestHashVersion), nameof(Property.PublicListingKey),
            nameof(Property.City), nameof(Property.District), nameof(Property.Address),
            nameof(Property.GeocodedAt), nameof(Property.GeocodingProvider), nameof(Property.GeocodingPlaceId),
            nameof(Property.GeocodingQuality), nameof(Property.GeocodingAddressKey), nameof(Property.ParkingType),
            nameof(Property.Price), nameof(Property.Description), nameof(Property.ImagesJson), nameof(Property.PhotoSlotsJson),
            nameof(Property.PhotoWorkAt), nameof(Property.Archived), nameof(Property.Paused), nameof(Property.CreatedAt) };
        var persisted = db.Model.FindEntityType(typeof(Property))!.GetProperties().Select(member => member.Name);
        Assert.Equal(persisted.Order(StringComparer.Ordinal),
            PropertyParameterEdits.MaterialPropertyNames.Concat(exempt).Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task ExemptOnlySaveNeedsNoDatabaseReadAndMaterialSavesRequireATransaction()
    {
        await using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
        var current = Sample(); var proposed = Copy(current); proposed.Price++;
        Assert.False(await PropertyParameterEdits.EnforceAndRecordAsync(db, current, proposed, DateTime.UtcNow));
        Assert.False(await PropertyParameterEdits.AssertAvailableAsync(db, current, proposed, DateTime.UtcNow));
        proposed.Area++;
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            PropertyParameterEdits.EnforceAndRecordAsync(db, current, proposed, DateTime.UtcNow));
        Assert.Empty(db.ChangeTracker.Entries<PropertyParameterEdit>());
    }
}
