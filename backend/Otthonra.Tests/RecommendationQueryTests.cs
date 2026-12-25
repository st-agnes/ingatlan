using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class RecommendationQueryTests
{
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=query_only;User=test;Password=test",
        new MySqlServerVersion(new Version(8, 4, 0))).Options);

    [Fact]
    public void BuyerRankingQueryScoresAndLimitsInMySqlWithoutSelectingListingBodies()
    {
        using var db = Context();
        var user = new User { Id = Guid.NewGuid(), AccountType = AccountTypes.Agent, ActiveKind = "search" };
        var search = new SearchRequest { OwnerId = user.Id, LocationIdsJson = "[\"area:Debrecen\"]", Type = "Lakás" };
        var sql = RecommendationFeed.CandidateQuerySql(db, user, search: search);
        Assert.Contains("JOIN", sql);
        Assert.Contains("NOT EXISTS", sql);
        Assert.Contains("LocationId", sql);
        Assert.Contains("ActorKind", sql);
        Assert.Contains("AccountType", sql);
        Assert.DoesNotContain("`Description`", sql);
        Assert.DoesNotContain("`ImagesJson`", sql);
        Assert.DoesNotContain("`Address`", sql);
        Assert.Contains("DistanceSquared", sql);
        Assert.Contains("ORDER BY", sql);
        Assert.Contains("LIMIT 50", sql);
        Assert.True(sql.LastIndexOf("LIMIT 50", StringComparison.Ordinal) > sql.LastIndexOf("FROM ranked", StringComparison.Ordinal));
    }

    [Fact]
    public void SellerRankingUsesIndexedCanonicalLocationsAndOmitsListingBodies()
    {
        using var db = Context();
        var user = new User { Id = Guid.NewGuid(), AccountType = AccountTypes.Agent, ActiveKind = "property" };
        var property = new Property { OwnerId = user.Id, LocationId = "district:Budapest:13", City = "Budapest", Type = "Lakás" };
        var sql = RecommendationFeed.CandidateQuerySql(db, user, property: property);
        Assert.Contains("SearchLocations", sql);
        // The exact stage has only this one candidate branch, so a UNION in
        // partial discovery cannot rescue duplicate city/area memberships.
        Assert.Matches(@"candidate_searches\s+AS\s*\(\s*SELECT\s+DISTINCT\s+sl\.`SearchRequestId`\s+AS\s+`Id`", sql);
        Assert.Contains("j.`Value` COLLATE utf8mb4_bin", sql);
        Assert.Contains("legacy_city.`City`=TRIM(p.`City`) COLLATE utf8mb4_0900_as_ci LIMIT 1", sql);
        Assert.Contains("folded_city.`City` COLLATE utf8mb4_0900_ai_ci=TRIM(p.`City`) COLLATE utf8mb4_0900_ai_ci HAVING COUNT(*)=1", sql);
        Assert.DoesNotContain("JSON_OVERLAPS", sql);
        Assert.Contains("NOT EXISTS", sql);
        Assert.Contains("JOIN", sql);
        Assert.DoesNotContain("`Description`", sql);
        Assert.DoesNotContain("`Financing`", sql);
        Assert.Contains("DistanceSquared", sql);
        Assert.Contains("ORDER BY", sql);
        Assert.Contains("LIMIT 50", sql);
    }

    [Fact]
    public void CandidateIndexesExistInNewSchemasAndHaveAnAdditiveUpgradeVersion()
    {
        using var db = Context();
        var sql = db.Database.GenerateCreateScript();
        Assert.Contains("IX_Properties_Archived_Type_LocationId", sql);
        Assert.Contains("IX_Properties_Archived_Type_City", sql);
        Assert.Contains("IX_SearchRequests_Archived_Type_City", sql);
        Assert.Contains("IX_SearchLocations_LocationId_SearchRequestId", sql);
        Assert.Contains("PK_SearchLocations", sql);
        Assert.Contains("IX_Decisions_SearchRequestId_ActorKind_PropertyId", sql);
        Assert.Contains("IX_Matches_PropertyId_SearchRequestId", sql);
        Assert.Contains("IX_Matches_SearchRequestId_BuyerSeenAt", sql);
        Assert.Contains("IX_Properties_OwnerId_Archived", sql);
        Assert.Contains("IX_SearchRequests_OwnerId_Archived", sql);
        Assert.Equal("20261110-ranked-recommendation-indexes", SchemaUpgrade.RecommendationIndexesVersion);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ConnectedListingsAreExcludedBeforeRankingInEveryDiscoveryPhase(bool buyer)
    {
        var user = new User { Id = Guid.NewGuid(), ActiveKind = buyer ? "search" : "property" };
        var property = buyer ? null : new Property { OwnerId = user.Id, City = "Debrecen", LocationId = "city:Debrecen", Type = "Lakás" };
        var search = buyer ? new SearchRequest { OwnerId = user.Id, Type = "Lakás", LocationIdsJson = "[\"city:Debrecen\"]" } : null;
        foreach (var exact in new[] { false, true })
        foreach (var existsOnly in new[] { false, true })
        {
            var query = RecommendationSql.Build(user, property, search, exact, existsOnly);
            var ctes = query.Text[..query.Text.IndexOf("features AS (", StringComparison.Ordinal)];
            var candidate = buyer ? "p" : "s";
            Assert.Contains("connected_candidates AS (", ctes);
            Assert.Contains("connected_owners AS (", ctes);
            Assert.Equal(2, ctes.Split("SELECT DISTINCT linked.", StringSplitOptions.None).Length
                + ctes.Split("SELECT DISTINCT other_profile.", StringSplitOptions.None).Length - 2);
            Assert.Contains("own_profile.`OwnerId`=@userId", ctes);
            Assert.Contains(buyer ? "linked.`SearchRequestId`=@activeId" : "linked.`PropertyId`=@activeId", ctes);
            var connectionCtes = ctes[..ctes.IndexOf(")", ctes.IndexOf("connected_owners AS (", StringComparison.Ordinal), StringComparison.Ordinal)];
            Assert.DoesNotContain("Archived", connectionCtes);
            var candidateGate = $"AND NOT EXISTS (SELECT 1 FROM connected_candidates connected WHERE connected.`Id`={candidate}.`Id`)";
            var ownerGate = $"AND NOT EXISTS (SELECT 1 FROM connected_owners connected WHERE connected.`Id`={candidate}.`OwnerId`)";
            Assert.Contains(candidateGate, query.Text); Assert.Contains(ownerGate, query.Text);
            Assert.True(query.Text.IndexOf(candidateGate, StringComparison.Ordinal) < query.Text.IndexOf("), distances AS (", StringComparison.Ordinal));
            Assert.True(query.Text.IndexOf(ownerGate, StringComparison.Ordinal) < query.Text.IndexOf("), distances AS (", StringComparison.Ordinal));
            Assert.Contains(existsOnly ? "LIMIT 1" : "LIMIT 50", query.Text);
        }
    }

    [Fact]
    public void ExactDiscoveryAvoidsSpatialDistanceWhilePartialDiscoveryScoresOnlyInMySql()
    {
        var user = new User { Id = Guid.NewGuid(), ActiveKind = "search" };
        var search = new SearchRequest { OwnerId = user.Id, Type = "Lakás", LocationIdsJson = "[\"city:Debrecen\"]" };
        var exact = RecommendationSql.Build(user, search: search);
        var partial = RecommendationSql.Build(user, search: search, exact: false);
        var availability = RecommendationSql.Build(user, search: search, exact: false, existsOnly: true);
        Assert.DoesNotContain("ST_Distance(", exact.Text);
        Assert.Contains("ST_Distance(", availability.Text);
        Assert.Contains("SELECT 1 FROM ranked WHERE Score>=@minimumScore LIMIT 1", availability.Text);
        Assert.Equal(20, availability.Parameters["minimumScore"]);
        Assert.Contains("ST_Distance(", partial.Text);
        Assert.Contains("p.`Position`", partial.Text);
        Assert.DoesNotContain("MatchingPropertyPoints", partial.Text);
        Assert.DoesNotContain("StreetCatalog", partial.Text);
        Assert.Contains("MatchingLocationAreas", partial.Text);
        Assert.Contains("DistanceSquared", partial.Text);
        Assert.Contains("POW(", partial.Text);
        Assert.Contains("EXP(-SQRT(", partial.Text);
        Assert.Contains("LIMIT 50", partial.Text);
        Assert.Contains("city:Debrecen", Assert.IsType<string>(partial.Parameters["targetAreas"]));
        foreach (var column in new[] { "Description", "ImagesJson", "Street", "HouseNumber", "Address" })
            Assert.DoesNotContain("`" + column + "`", partial.Text);
    }

    [Fact]
    public void BothDiscoveryRolesFilterTheRoundedRelevanceBeforeOrderingAndPagination()
    {
        var buyer = new User { Id = Guid.NewGuid(), ActiveKind = "search" };
        var search = new SearchRequest { OwnerId = buyer.Id, Type = "Lakás", LocationIdsJson = "[\"city:Debrecen\"]" };
        var seller = new User { Id = Guid.NewGuid(), ActiveKind = "property" };
        var property = new Property { OwnerId = seller.Id, Type = "Lakás", LocationId = "city:Debrecen", City = "Debrecen" };
        foreach (var query in new[] { RecommendationSql.Build(buyer, search: search, exact: false), RecommendationSql.Build(seller, property: property, exact: false) })
        {
            Assert.Equal(RecommendationFeed.MinimumScore, query.Parameters["minimumScore"]);
            Assert.Matches(@"FROM ranked WHERE Score>=@minimumScore ORDER BY[\s\S]*LIMIT 50", query.Text);
        }
    }

    [Fact]
    public void FinalSqlOrderingPreservesRoundedScoreTiesAndIncomingInterestForEachRole()
    {
        var buyer = new User { Id = Guid.NewGuid(), ActiveKind = "search" };
        var search = new SearchRequest { OwnerId = buyer.Id, Type = "Lakás", LocationIdsJson = "[\"city:Debrecen\"]" };
        var buyerSql = RecommendationSql.Build(buyer, search: search, exact: false).Text;
        Assert.Matches(@"ORDER BY\s+Score DESC\s*,\s*LikedYou DESC\s*,\s*ValueForMoney DESC", buyerSql);
        var seller = new User { Id = Guid.NewGuid(), ActiveKind = "property" };
        var property = new Property { OwnerId = seller.Id, Type = "Lakás", LocationId = "city:Debrecen", City = "Debrecen" };
        var sellerSql = RecommendationSql.Build(seller, property: property, exact: false).Text;
        Assert.Matches(@"ORDER BY\s+LikedYou DESC\s*,\s*Score DESC\s*,\s*Specificity DESC", sellerSql);
        Assert.Contains("COALESCE(s.`PublicMaxPrice`,s.`MaxPrice`)", sellerSql);
    }
    [Fact]
    public void LandSqlUsesLandLossesAndKeepsServerSideExactRankingBudgetAndPagination()
    {
        var buyer = new User { Id = Guid.NewGuid(), ActiveKind = "search" };
        var search = new SearchRequest { OwnerId = buyer.Id, Type = "Telek", LocationIdsJson = "[\"city:Debrecen\"]",
            LandTypesJson = "[\"Lakóövezeti telek\"]", MinBuildability = 30, MinBuildingHeight = 6,
            LandElectricityOptionsJson = "[\"plot\",\"street\"]" };
        var seller = new User { Id = Guid.NewGuid(), ActiveKind = "property" };
        var property = new Property { OwnerId = seller.Id, Type = "Telek", LocationId = "city:Debrecen", City = "Debrecen" };
        foreach (var exact in new[] { true, false })
        foreach (var query in new[] { RecommendationSql.Build(buyer, search: search, exact: exact), RecommendationSql.Build(seller, property: property, exact: exact) })
        {
            foreach (var field in new[] { "LandType", "LandPosition", "LandZone", "MaxBuildability", "MaxBuildingHeight", "LandElectricity", "LandWater", "LandGas", "LandSewer" })
                Assert.Contains("p.`" + field + "`", query.Text);
            foreach (var loss in new[] { "LandTypeLoss", "LandPositionLoss", "LandZoneLoss", "BuildabilityLoss", "BuildingHeightLoss", "LandElectricityLoss", "LandWaterLoss", "LandGasLoss", "LandSewerLoss" })
                Assert.Contains("POW(" + loss + ",2)", query.Text);
            Assert.Contains("WHEN s.`MinBuildability` IS NULL THEN 0 WHEN p.`MaxBuildability` IS NULL THEN 1", query.Text);
            Assert.Contains("THEN 0 ELSE (CASE WHEN s.`MinRooms`>0", query.Text);
            Assert.Contains("(ExactLocation AND DistanceSquared=0)", query.Text);
            Assert.Matches(@"FROM ranked WHERE Score>=@minimumScore ORDER BY[\s\S]*LIMIT 50", query.Text);
            Assert.Equal(!exact, query.Text.Contains("ST_Distance(", StringComparison.Ordinal));
            Assert.DoesNotContain("`Description`", query.Text);
        }
        var sellerSql = RecommendationSql.Build(seller, property: property).Text;
        Assert.Contains("COALESCE(s.`PublicMaxPrice`,s.`MaxPrice`)", sellerSql);
        Assert.Contains("s.`LandElectricityOptionsJson`", sellerSql);
        Assert.Contains("COALESCE(p.`MaxBuildability`,0)/100.0", sellerSql);
        Assert.Contains("WHEN 'plot' THEN 0.02 WHEN 'street' THEN 0.005", sellerSql);
    }

}
