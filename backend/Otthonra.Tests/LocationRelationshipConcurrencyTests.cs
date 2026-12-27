using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MySqlConnector;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class LocationRelationshipConcurrencyTests
{
    [MySqlCachingSha2Fact]
    [Trait("Layer", "Database")]
    public async Task StaleEditorsRestoreTheirExplicitLocationListsWithoutResurrectingOtherEditorsLinks()
    {
        var connectionString = Environment.GetEnvironmentVariable("ConnectionStrings__MySql");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));
        Assert.Equal("otthonra_ci", new MySqlConnectionStringBuilder(connectionString).Database);
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(2));
        var ct = deadline.Token;
        AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(connectionString!,
            new MySqlServerVersion(new Version(8, 4, 0))).Options);

        var owner = new User { Email = "location-race-" + Guid.NewGuid().ToString("N") + "@example.test", Name = "Teszt" };
        var originalPlaces = new[] { "city:Szeged", "city:Debrecen" };
        var neighborhoods = NeighborhoodCatalog.All.Where(row => row.City == "Debrecen").Take(3).Select(row => row.Id).ToArray();
        Assert.Equal(3, neighborhoods.Length);
        var originalNeighborhoods = neighborhoods.Take(2).ToArray();
        var search = new SearchRequest { OwnerId = owner.Id, Title = "Eredeti keresés", City = "Szeged",
            LocationIdsJson = JsonSerializer.Serialize(originalPlaces) };
        var property = new Property { OwnerId = owner.Id, Title = "Eredeti ingatlan", City = "Debrecen",
            LocationId = "city:Debrecen", Latitude = 47.53, Longitude = 21.62,
            StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = "1",
            Price = 60_000_000m, Area = 60m, Rooms = 3m, Condition = "Jó", Floor = 2m, BuildingFloors = 5,
            NeighborhoodIdsJson = JsonSerializer.Serialize(originalNeighborhoods) };
        var mapProperty = new Property { OwnerId = owner.Id };
        Rules.Apply(mapProperty, new PropertyInput("Cím nélküli telek", "Debrecen", null, null, null, null,
            "Telek", 20_000_000, 900, 0, null, null, null, null, false, [], LocationId: "city:Debrecen",
            NoPostalAddress: true, MapLatitude: 47.53, MapLongitude: 21.62));
        PropertyMapLocation.Stamp(mapProperty);

        await using var setup = Context();
        // This guarded CI unit test runs before the normal API startup. The
        // application tables are the actual current EF schema, not test doubles.
        await setup.Database.EnsureCreatedAsync(ct);
        try
        {
            setup.Users.Add(owner); setup.SearchRequests.Add(search); setup.Properties.AddRange(property, mapProperty);
            await setup.SaveChangesAsync(ct);

            // Validate the actual MySQL constraints without bypassing the API
            // through an invented noncanonical stored street/name pair.
            var nullStreet = await Assert.ThrowsAsync<MySqlException>(() => setup.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE `Properties` SET `StreetId`=NULL WHERE `Id`={property.Id}", ct));
            Assert.Equal(3819, nullStreet.Number);
            var emptyStreet = await Assert.ThrowsAsync<MySqlException>(() => setup.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE `Properties` SET `StreetId`='' WHERE `Id`={property.Id}", ct));
            Assert.Equal(3819, emptyStreet.Number);
            var invalidStreet = await Assert.ThrowsAsync<MySqlException>(() => setup.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE `Properties` SET `StreetId`='not-a-catalogue-id' WHERE `Id`={property.Id}", ct));
            Assert.Equal(3819, invalidStreet.Number);
            var emptyHouse = await Assert.ThrowsAsync<MySqlException>(() => setup.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE `Properties` SET `HouseNumber`='' WHERE `Id`={property.Id}", ct));
            Assert.Equal(3819, emptyHouse.Number);
            Assert.True(await setup.Properties.AsNoTracking().AnyAsync(row => row.Id == mapProperty.Id
                && row.NoPostalAddress && row.StreetId == null && row.Position != null, ct));
            foreach (var sql in new[] {
                "`NoPostalAddress`=0", "`Type`='Lakás'", "`StreetId`='street:aae22ff8e2d0fa698c0291dc'",
                "`HouseNumber`='1'", "`PostalCode`='4025'", "`Address`='Böszörményi út 1'", "`HideStreet`=0", "`HideHouseNumber`=0" })
            {
                var invalidMap = await Assert.ThrowsAsync<MySqlException>(() => setup.Database.ExecuteSqlRawAsync(
                    "UPDATE `Properties` SET " + sql + " WHERE `Id`={0}", [mapProperty.Id], ct));
                Assert.Equal(3819, invalidMap.Number);
            }

            await using (var editorA = Context())
            await using (var editorB = Context())
            {
                var stale = await editorA.SearchRequests.SingleAsync(row => row.Id == search.Id, ct);
                Assert.Equal(originalPlaces, Dto.Strings(stale.LocationIdsJson));
                var current = await editorB.SearchRequests.SingleAsync(row => row.Id == search.Id, ct);
                current.LocationIdsJson = JsonSerializer.Serialize(new[] { "district:Budapest:5", "district:Budapest:9" });
                current.City = "Budapest";
                current.DistrictsJson = JsonSerializer.Serialize(new[] { "V.", "IX." });
                current.Title = "Másik szerkesztő címe";
                await editorB.SaveChangesAsync(ct);

                stale.LocationIdsJson = JsonSerializer.Serialize(originalPlaces);
                await editorA.SaveChangesAsync(ct);
            }
            await using (var verify = Context())
            {
                var restored = await verify.SearchRequests.AsNoTracking().SingleAsync(row => row.Id == search.Id, ct);
                Assert.Equal(originalPlaces, Dto.Strings(restored.LocationIdsJson));
                Assert.Equal("Másik szerkesztő címe", restored.Title);
                Assert.Equal("Szeged", restored.City);
                Assert.Empty(Dto.Strings(restored.DistrictsJson));
                var links = await verify.SearchLocations.AsNoTracking().Where(row => row.SearchRequestId == search.Id)
                    .OrderBy(row => row.SortOrder).ToListAsync(ct);
                Assert.Equal(originalPlaces, links.Select(row => row.LocationId));
                Assert.Equal(new[] { 0, 1 }, links.Select(row => row.SortOrder));
            }

            await using (var editorA = Context())
            await using (var editorB = Context())
            {
                var stale = await editorA.Properties.SingleAsync(row => row.Id == property.Id, ct);
                Assert.Equal(originalNeighborhoods.Order(StringComparer.Ordinal), Dto.Strings(stale.NeighborhoodIdsJson));
                var current = await editorB.Properties.SingleAsync(row => row.Id == property.Id, ct);
                current.NeighborhoodIdsJson = JsonSerializer.Serialize(new[] { neighborhoods[0], neighborhoods[2] });
                current.Description = "Másik szerkesztő leírása";
                await editorB.SaveChangesAsync(ct);

                stale.NeighborhoodIdsJson = JsonSerializer.Serialize(originalNeighborhoods);
                await editorA.SaveChangesAsync(ct);
            }
            await using (var verify = Context())
            {
                var restored = await verify.Properties.AsNoTracking().SingleAsync(row => row.Id == property.Id, ct);
                Assert.Equal(originalNeighborhoods.Order(StringComparer.Ordinal), Dto.Strings(restored.NeighborhoodIdsJson));
                Assert.Equal("Másik szerkesztő leírása", restored.Description);
                var links = await verify.PropertyNeighborhoods.AsNoTracking().Where(row => row.PropertyId == property.Id)
                    .OrderBy(row => row.NeighborhoodId).Select(row => row.NeighborhoodId).ToListAsync(ct);
                Assert.Equal(originalNeighborhoods.Order(StringComparer.Ordinal), links);
            }
        }
        finally
        {
            // Leave the disposable database empty for the normal demo seed.
            // Every deletion is scoped to these freshly generated parent IDs.
            await using var cleanup = Context();
            await cleanup.Set<DiscoveryAlertChange>().Where(row => row.PropertyId == property.Id
                || row.PropertyId == mapProperty.Id || row.SearchRequestId == search.Id).ExecuteDeleteAsync();
            await cleanup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `PropertyNeighborhoods` WHERE `PropertyId`={property.Id}");
            await cleanup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `SearchLocations` WHERE `SearchRequestId`={search.Id}");
            await cleanup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `Properties` WHERE `Id`={property.Id}");
            await cleanup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `Properties` WHERE `Id`={mapProperty.Id}");
            await cleanup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `SearchRequests` WHERE `Id`={search.Id}");
            await cleanup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `Users` WHERE `Id`={owner.Id}");
        }
    }
}
