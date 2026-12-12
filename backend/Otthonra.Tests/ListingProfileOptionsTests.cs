using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class ListingProfileOptionsTests
{
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);

    [Theory]
    [InlineData(null, "")]
    [InlineData("   ", "")]
    [InlineData("  Csendes lakás  ", "Csendes lakás")]
    [InlineData("Cím %_", "Cím %_")]
    public void TitleQueryIsOptionalAndTrimmed(string? value, string expected)
    {
        Assert.Equal(expected, ListingProfileOptions.Query(value));
        Assert.Equal(new string('a', 120), ListingProfileOptions.Query(new string('a', 120)));
        Assert.Equal(400, Assert.Throws<ApiException>(() => ListingProfileOptions.Query(new string('a', 121))).Status);
    }

    [Fact]
    public void TitleSearchStaysOwnerScopedAndAppliesBeforeSqlCountAndPage()
    {
        using var db = Context();
        var userId = Guid.NewGuid();
        var properties = ListingProfileOptions.OwnedProperties(db, userId, "Csendes");
        var searches = ListingProfileOptions.OwnedSearches(db, userId, "Csendes");
        var countSql = new[] {
            properties.GroupBy(_ => 1).Select(group => group.Count()).ToQueryString(),
            searches.GroupBy(_ => 1).Select(group => group.Count()).ToQueryString()
        };
        foreach (var sql in countSql)
        {
            Assert.Contains("COUNT(*)", sql);
            Assert.Contains(userId.ToString(), sql);
            Assert.Contains("`Archived`", sql);
            Assert.Contains("`Title`", sql);
            Assert.Contains("Csendes", sql);
            Assert.DoesNotContain("`Description`", sql);
            Assert.DoesNotContain("`ImagesJson`", sql);
            Assert.DoesNotContain("ST_Distance", sql);
        }
        foreach (var sql in new[] {
            properties.OrderBy(row => row.Title).ThenBy(row => row.Id).Skip(50).Take(50).Select(row => row.Id).ToQueryString(),
            searches.OrderBy(row => row.Title).ThenBy(row => row.Id).Skip(50).Take(50).Select(row => row.Id).ToQueryString()
        })
        {
            Assert.Contains("LIMIT 50 OFFSET 50", sql);
            Assert.True(sql.IndexOf("WHERE", StringComparison.Ordinal) < sql.IndexOf("LIMIT", StringComparison.Ordinal));
            Assert.Contains("Csendes", sql);
        }
        Assert.DoesNotContain("Csendes", ListingProfileOptions.OwnedProperties(db, userId).Select(row => row.Id).ToQueryString());
        Assert.DoesNotContain("Csendes", ListingProfileOptions.OwnedSearches(db, userId).Select(row => row.Id).ToQueryString());
    }

    [Fact]
    public void FilteredPageRetainsOriginalChoiceCount()
    {
        var page = new ListingProfileOptionsPage("property", [], 0, 0, 50, false, UnfilteredTotal: 15);
        var json = JsonSerializer.SerializeToElement(page, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal(0, json.GetProperty("total").GetInt32());
        Assert.Equal(15, json.GetProperty("unfilteredTotal").GetInt32());
        Assert.False(json.GetProperty("hasMore").GetBoolean());
    }

    [Theory]
    [InlineData(null, null, 0, 50)]
    [InlineData(0, 1, 0, 1)]
    [InlineData(1_000_000, 50, 1_000_000, 50)]
    public void PagesAreBoundedWithoutClampingOrSkippingChoices(int? offset, int? limit, int expectedOffset, int expectedLimit)
    {
        Assert.Equal((expectedOffset, expectedLimit), ListingProfileOptions.Page(offset, limit));
    }

    [Theory]
    [InlineData(-1, 50)]
    [InlineData(1_000_001, 50)]
    [InlineData(0, 0)]
    [InlineData(0, 51)]
    public void InvalidPagesAreRejected(int offset, int limit)
    {
        Assert.Equal(400, Assert.Throws<ApiException>(() => ListingProfileOptions.Page(offset, limit)).Status);
    }

    [Fact]
    public void OptionsUseTheAppropriateBudgetPerspectiveAndExposeOnlyOwnedSummaryFields()
    {
        var property = new Property { Id = Guid.NewGuid(), OwnerId = Guid.NewGuid(), Title = "Tágas lakás",
            Type = "Lakás", LocationId = "city:Debrecen", City = "Debrecen", Price = 75_000_000m,
            Area = 60m, Rooms = 2m, Street = "PRIVATE STREET", HouseNumber = "42",
            Latitude = 47.53, Longitude = 21.62, GeocodingPlaceId = "PRIVATE PLACE" };
        var search = new SearchRequest { Id = Guid.NewGuid(), OwnerId = Guid.NewGuid(), Title = "Saját keresés",
            Type = "Lakás", City = "Debrecen", LocationIdsJson = "[\"city:Debrecen\"]",
            MaxPrice = 80_000_000m, PublicMaxPrice = 70_000_000m };
        var buyer = ListingProfileOptions.Option(PublicListingContext.ActiveSummary(null, search)!,
            MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search)), "search", search.Id);
        var seller = ListingProfileOptions.Option(PublicListingContext.ActiveSummary(property, null)!,
            MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search, sellerPerspective: true)), "property", null);
        Assert.Equal(100, buyer.Score); Assert.True(buyer.IsExact); Assert.True(buyer.IsActive);
        Assert.True(seller.Compatible); Assert.False(seller.IsExact); Assert.InRange(seller.Score, 1, 99); Assert.False(seller.IsActive);
        Assert.Equal(search.MaxPrice, buyer.Profile.MaxPrice);
        var json = JsonSerializer.Serialize(seller, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        foreach (var field in new[] { "street", "houseNumber", "latitude", "longitude", "addressDetails", "ownerId", "email", "phone", "provider" }) Assert.DoesNotContain("\"" + field + "\"", json);
        Assert.DoesNotContain("PRIVATE", json); Assert.DoesNotContain("80000000", json);
    }

    [Fact]
    public void DifferentPropertyTypesRemainVisibleAsZeroPercentWithoutEnablingAnExactPair()
    {
        var property = new Property { Id = Guid.NewGuid(), OwnerId = Guid.NewGuid(), Type = "Ház", LocationId = "city:Debrecen", City = "Debrecen", Price = 75_000_000m, Area = 60m, Rooms = 2m };
        var search = new SearchRequest { Id = Guid.NewGuid(), OwnerId = Guid.NewGuid(), Type = "Lakás", City = "Debrecen", LocationIdsJson = "[\"city:Debrecen\"]" };
        var option = ListingProfileOptions.Option(PublicListingContext.ActiveSummary(null, search)!,
            MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search)), "property", property.Id);
        Assert.Equal(0, option.Score); Assert.False(option.IsExact); Assert.False(option.Compatible); Assert.False(option.IsActive);
    }
}
