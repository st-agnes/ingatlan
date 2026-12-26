using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class LocationStorageSchemaTests
{
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=model_only;User=test;Password=test",
        new MySqlServerVersion(new Version(8, 4, 0))).Options);

    [Fact]
    public void NewSchemasPersistOneRequiredSpatialPointAndNoDuplicateLocationListsOrRetiredFields()
    {
        using var db = Context();
        var property = db.Model.FindEntityType(typeof(Property))!;
        var search = db.Model.FindEntityType(typeof(SearchRequest))!;
        var point = property.FindProperty(nameof(Property.Position))!;
        Assert.Equal(typeof(Point), point.ClrType);
        Assert.False(point.IsNullable);
        Assert.Equal(PropertyAccessMode.Property, point.GetPropertyAccessMode());
        Assert.Equal("point", point.GetColumnType());
        foreach (var name in new[] { "Latitude", "Longitude", "NeighborhoodIdsJson", "SecondaryHeatingType", "SharedGarden", "Street" })
            Assert.Null(property.FindProperty(name));
        foreach (var name in new[] { "LocationIdsJson", "SharedGarden" })
            Assert.Null(search.FindProperty(name));

        var sql = db.Database.GenerateCreateScript();
        Assert.Contains("`Position` point NOT NULL", sql);
        Assert.Contains("SRID 4326", sql);
        Assert.Contains("SPATIAL INDEX `SX_Properties_Position`", sql);
        Assert.True(property.FindProperty(nameof(Property.StreetId))!.IsNullable);
        Assert.False(property.FindProperty(nameof(Property.NoPostalAddress))!.IsNullable);
        Assert.Contains("`NoPostalAddress`=0 AND `StreetId` IS NOT NULL", sql);
        Assert.Contains("`NoPostalAddress`=1", sql);
        Assert.Contains("`StreetId` varchar(64)", sql);
        Assert.Contains("CONSTRAINT `" + StreetData.RequiredStreetConstraint + "` CHECK", sql);
        foreach (var column in new[] { "Latitude", "Longitude", "NeighborhoodIdsJson", "LocationIdsJson", "SecondaryHeatingType", "SharedGarden", "Street" })
            Assert.DoesNotContain("`" + column + "`", sql);
    }

    [Fact]
    public void StoredStreetIdentityProvidesItsCanonicalDisplayNameWithoutAnotherSqlColumn()
    {
        var street = StreetCatalog.Get("street:aae22ff8e2d0fa698c0291dc")!;
        var property = new Property { StreetId = street.Id, HouseNumber = "12/A", HideStreet = false, HideHouseNumber = false };
        Assert.Equal("Böszörményi út", property.Street);
        Assert.Equal("Böszörményi út 12/A", Dto.PublicAddress(property));
        using var db = Context();
        var sql = db.Properties.Where(row => row.StreetId == street.Id).ToQueryString();
        Assert.Contains("`StreetId`", sql);
        Assert.DoesNotContain("`Street`", sql);
        Assert.DoesNotContain("JOIN `StreetCatalog`", sql);
    }

    [Theory]
    [InlineData("", "Debrecen", "1")]
    [InlineData("street:000000000000000000000000", "Debrecen", "1")]
    [InlineData("street:aae22ff8e2d0fa698c0291dc", "Szeged", "1")]
    [InlineData("street:aae22ff8e2d0fa698c0291dc", "Debrecen", "")]
    public async Task InternalPropertyWritesRejectInvalidAddressesBeforeOpeningASqlConnection(string id, string city, string house)
    {
        using var db = Context();
        db.Properties.Add(new Property { City = city, LocationId = "city:" + city, StreetId = id, HouseNumber = house });
        var exception = await Assert.ThrowsAsync<ApiException>(() => db.SaveChangesAsync());
        Assert.Equal(400, exception.Status);
        Assert.Equal(System.Data.ConnectionState.Closed, db.Database.GetDbConnection().State);
    }

    [Fact]
    public void ScalarAddressAdaptersAndTheSpatialPointShareOneCoordinateInLongitudeLatitudeOrder()
    {
        var property = new Property { Latitude = 47.5284, Longitude = 21.6251 };
        Assert.NotNull(property.Position);
        Assert.Equal(4326, property.Position!.SRID);
        Assert.Equal(21.6251, property.Position.X);
        Assert.Equal(47.5284, property.Position.Y);

        property.Latitude = 47.6;
        Assert.Equal(21.6251, property.Position!.X);
        Assert.Equal(47.6, property.Position.Y);
        property.Longitude = 21.7;
        Assert.Equal(21.7, property.Position!.X);
        Assert.Equal(47.6, property.Position.Y);

        property.Position = new Point(19.05, 47.5) { SRID = 4326 };
        Assert.Equal(19.05, property.Longitude);
        Assert.Equal(47.5, property.Latitude);
        property.Latitude = 48;
        Assert.Equal(19.05, property.Position!.X);
        Assert.Equal(48, property.Position.Y);
        property.Longitude = 20.05;
        Assert.Equal(20.05, property.Position!.X);
        Assert.Equal(48, property.Position.Y);
        property.Position = null;
        Assert.Null(property.Latitude);
        Assert.Null(property.Longitude);
        Assert.Null(property.Position);
        property.Longitude = 20;
        Assert.Null(property.Position); // An incomplete geocoder result never becomes an invented point.
        property.Latitude = 46;
        Assert.Equal(20, property.Position!.X);
        Assert.Equal(46, property.Position.Y);
    }

    [Fact]
    public void MaterializedRelationshipRowsAreTheSingleSourceForLocationLists()
    {
        var property = new Property();
        property.NeighborhoodMemberships.Add(new PropertyNeighborhood {
            PropertyId = property.Id, NeighborhoodId = "neighborhood:f22df415c7b5ea79925e8886"
        });
        property.NeighborhoodMemberships.Add(new PropertyNeighborhood {
            PropertyId = property.Id, NeighborhoodId = "neighborhood:e8c749e1fc0a306c717ad312"
        });
        Assert.Equal(new[] { "neighborhood:e8c749e1fc0a306c717ad312", "neighborhood:f22df415c7b5ea79925e8886" },
            JsonSerializer.Deserialize<string[]>(property.NeighborhoodIdsJson!));
        property.NeighborhoodMemberships.Clear();
        Assert.Empty(JsonSerializer.Deserialize<string[]>(property.NeighborhoodIdsJson!)!);

        var search = new SearchRequest();
        search.LocationSelections.Add(new SearchLocation { SearchRequestId = search.Id, LocationId = "city:Szeged", SortOrder = 0 });
        search.LocationSelections.Add(new SearchLocation { SearchRequestId = search.Id, LocationId = "city:Debrecen", SortOrder = 1 });
        Assert.Equal(new[] { "city:Szeged", "city:Debrecen" }, JsonSerializer.Deserialize<string[]>(search.LocationIdsJson!));
        search.LocationSelections.RemoveAll(row => row.LocationId == "city:Debrecen");
        Assert.Equal(new[] { "city:Szeged" }, JsonSerializer.Deserialize<string[]>(search.LocationIdsJson!));
    }

    [Fact]
    public void RelationshipQueriesRetainIndexedKeysAndAutomaticallyLoadTheAuthoritativeLists()
    {
        using var db = Context();
        var searchLinks = db.Model.FindEntityType(typeof(SearchLocation))!;
        var propertyLinks = db.Model.FindEntityType(typeof(PropertyNeighborhood))!;
        Assert.Equal(new[] { "SearchRequestId", "LocationId" }, searchLinks.FindPrimaryKey()!.Properties.Select(column => column.Name));
        Assert.Equal(new[] { "PropertyId", "NeighborhoodId" }, propertyLinks.FindPrimaryKey()!.Properties.Select(column => column.Name));
        Assert.Contains(searchLinks.GetIndexes(), index => index.Properties.Select(column => column.Name)
            .SequenceEqual(new[] { "LocationId", "SearchRequestId" }));
        Assert.Contains(propertyLinks.GetIndexes(), index => index.Properties.Select(column => column.Name)
            .SequenceEqual(new[] { "NeighborhoodId", "PropertyId" }));
        Assert.True(db.Model.FindEntityType(typeof(Property))!.FindNavigation(nameof(Property.NeighborhoodMemberships))!.IsEagerLoaded);
        Assert.True(db.Model.FindEntityType(typeof(SearchRequest))!.FindNavigation(nameof(SearchRequest.LocationSelections))!.IsEagerLoaded);
    }
}
