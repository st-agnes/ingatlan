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

    [Theory]
    [InlineData("property")]
    [InlineData("search")]
    public void RankedChoicesScoreEveryOwnedCandidateBeforeApplyingTheRequestedPage(string sourceKind)
    {
        var user = new User { ActiveKind = sourceKind == "property" ? "search" : "property", ActiveEntityId = Guid.NewGuid() };
        var property = sourceKind == "property" ? new Property { OwnerId = Guid.NewGuid(), LocationId = "city:Debrecen", City = "Debrecen", Type = "Lakás" } : null;
        var search = sourceKind == "search" ? new SearchRequest { OwnerId = Guid.NewGuid(), Type = "Lakás", LocationIdsJson = "[\"city:Debrecen\"]" } : null;
        var query = RecommendationSql.Build(user, property, search, ownedProfiles: new(50, 50, "Kedvenc %_"));
        var sql = query.Text;
        var owned = sourceKind == "property" ? "s" : "p";
        var foreign = sourceKind == "property" ? "p" : "s";
        Assert.Contains(owned + ".`OwnerId`=@userId", sql);
        Assert.Contains(foreign + ".`OwnerId`<>@userId", sql);
        Assert.Contains("LOCATE(@profileQuery," + owned + ".`Title`)", sql);
        Assert.Contains("ROW_NUMBER() OVER(ORDER BY Score DESC,ProfileId)", sql);
        Assert.Contains("ORDER BY RankingPosition LIMIT @profileLimit OFFSET @profileOffset", sql);
        Assert.Contains("THEN 0 ELSE", sql); // Wrong types and street-only mismatches remain honest0% choices.
        Assert.DoesNotContain("WHERE Score>=", sql);
        Assert.DoesNotContain("candidate_properties AS", sql); Assert.DoesNotContain("candidate_searches AS", sql);
        Assert.DoesNotContain("FROM `Decisions`", sql);
        foreach (var column in new[] { "Description", "ImagesJson", "Phone", "Email", "HouseNumber" }) Assert.DoesNotContain(column, sql);
        if (sourceKind == "property") Assert.DoesNotContain("PublicMaxPrice", sql);
        else Assert.Contains("COALESCE(s.`PublicMaxPrice`,s.`MaxPrice`)", sql);
        Assert.Equal(50, query.Parameters["profileOffset"]); Assert.Equal(50, query.Parameters["profileLimit"]);
        Assert.Equal("Kedvenc %_", query.Parameters["profileQuery"]);
        Assert.Equal(user.ActiveEntityId!.Value.ToString("D"), query.Parameters["currentActiveId"]);
    }

    [Fact]
    public void SummaryKeepsActiveAndChoosesTwoStrictlyBetterProfilesFromTheGlobalRankedSet()
    {
        var user = new User { ActiveKind = "search", ActiveEntityId = Guid.NewGuid() };
        var property = new Property { OwnerId = Guid.NewGuid(), LocationId = "city:Debrecen", City = "Debrecen" };
        var query = RecommendationSql.Build(user, property, ownedProfiles: new(Summary: true));
        Assert.Contains("active_score AS (SELECT Score FROM ranked_profiles WHERE ProfileId=@currentActiveId)", query.Text);
        Assert.Contains("AND Score>COALESCE((SELECT Score FROM active_score),-1)", query.Text);
        Assert.Contains("ProfileId<>@currentActiveId AND (NOT AlreadyConnected OR NOT EXISTS(SELECT 1 FROM active_score))", query.Text);
        Assert.Contains("ORDER BY RankingPosition LIMIT 2", query.Text);
        Assert.DoesNotContain("LIMIT 50", query.Text);
        Assert.DoesNotContain("LIMIT @profileLimit", query.Text);
        Assert.Contains("UNION ALL SELECT", query.Text);
        Assert.Contains("source_connections AS", query.Text); Assert.Contains("blocked_profiles AS", query.Text);
        var historical = query.Text[..query.Text.IndexOf("features AS (", StringComparison.Ordinal)];
        Assert.DoesNotContain("Archived", historical);
        user.ActiveKind = "property";
        Assert.Equal(Guid.Empty.ToString("D"), RecommendationSql.Build(user, property, ownedProfiles: new(Summary: true)).Parameters["currentActiveId"]);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void DecisionSummarySkipsJudgedAndIneligibleAlternativesBeforeTopTwo(bool viewingProperty)
    {
        var user = new User { ActiveKind = viewingProperty ? "search" : "property", ActiveEntityId = Guid.NewGuid() };
        var property = viewingProperty ? new Property { OwnerId = Guid.NewGuid(), LocationId = "city:Debrecen", City = "Debrecen" } : null;
        var search = viewingProperty ? null : new SearchRequest { OwnerId = Guid.NewGuid(), LocationIdsJson = "[\"city:Debrecen\"]" };
        var ordinary = RecommendationSql.Build(user, property, search, ownedProfiles: new(Summary: true));
        var decision = RecommendationSql.Build(user, property, search, ownedProfiles: new(Summary: true, ForDecision: true));
        Assert.DoesNotContain("previous.`ActorUserId`", ordinary.Text);
        var filter = decision.Text.IndexOf("AND Compatible AND NOT AlreadyConnected AND NOT EXISTS", StringComparison.Ordinal);
        Assert.True(filter > 0);
        Assert.True(filter < decision.Text.IndexOf("ORDER BY RankingPosition LIMIT 2", StringComparison.Ordinal));
        Assert.Contains($"previous.`ActorKind`='{user.ActiveKind}'", decision.Text);
        Assert.Contains(viewingProperty ? "previous.`SearchRequestId`=ranked_profiles.ProfileId" : "previous.`PropertyId`=ranked_profiles.ProfileId", decision.Text);
        Assert.Contains(viewingProperty ? "previous.`PropertyId`=@activeId" : "previous.`SearchRequestId`=@activeId", decision.Text);
        Assert.Contains("previous.`ActorUserId`=@userId", decision.Text);
        Assert.Contains("FROM ranked_profiles WHERE ProfileId=@currentActiveId", decision.Text);
    }

    [Fact]
    public void OwnedMiniCardsCarryOnlyTheirSafePublicNavigationAndCompactFacts()
    {
        var property = new Property { Title = "Saját otthon", Price = 55_000_000m, Area = 66m, Rooms = 2.5m,
            LocationId = "city:Debrecen", City = "Debrecen", Street = "PRIVATE STREET", HouseNumber = "17",
            ImagesJson = "[\"https://images.example.test/home.jpg\",\"javascript:bad\"]" };
        var summary = PublicListingContext.ActiveSummary(property, null)!;
        Assert.Equal(PublicLanding.SourceKey("property", property.Id), summary.PublicListingKey);
        Assert.Equal(66m, summary.Area); Assert.Equal(2.5m, summary.Rooms);
        Assert.Equal("https://images.example.test/home.jpg", summary.Image);
        var json = JsonSerializer.Serialize(summary, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        foreach (var secret in new[] { "PRIVATE STREET", "houseNumber", "ownerId", "latitude", "longitude", "javascript" }) Assert.DoesNotContain(secret, json);
    }
}
