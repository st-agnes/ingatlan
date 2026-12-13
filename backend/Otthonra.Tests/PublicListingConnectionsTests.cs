using System.Text.Json;
using Regex = System.Text.RegularExpressions.Regex;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class PublicListingConnectionsTests
{
    private static readonly DateTime At = new(2026, 11, 27, 12, 0, 0, DateTimeKind.Utc);
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=model_only;User=test;Password=test",
        new MySqlServerVersion(new Version(8, 4, 0))).Options);
    private static (User Seller, User Buyer, User Outsider, Property Home, SearchRequest Search, Match Match) Pair()
    {
        var seller = new User { Name = "Eladó Anna", Email = "seller@example.test", Phone = "+36 20 555 0199", AccountType = AccountTypes.Agent };
        var buyer = new User { Name = "Kereső Péter", Email = "buyer@example.test", Phone = "+36 20 555 0198", AccountType = AccountTypes.Agent };
        var home = new Property { OwnerId = seller.Id, Title = "Világos otthon", Latitude = 47.5, Longitude = 19.1, Street = "PRIVATE STREET", HouseNumber = "SECRET HOUSE" };
        var search = new SearchRequest { OwnerId = buyer.Id, Title = "Otthont keresek", MaxPrice = 98_765_432m, PublicMaxPrice = 65_000_000m };
        return (seller, buyer, new User(), home, search, new Match { PropertyId = home.Id, SearchRequestId = search.Id, CreatedAt = At });
    }

    [Fact]
    public void ConnectionIsScopedToViewedForeignEntityAndViewerParticipantInsteadOfSharedOwnerOrActiveProfile()
    {
        var f = Pair();
        var otherHome = new Property { OwnerId = f.Seller.Id };
        var otherSearch = new SearchRequest { OwnerId = f.Buyer.Id };
        var matches = new[] { f.Match }.AsQueryable(); var homes = new[] { f.Home, otherHome }.AsQueryable();
        var searches = new[] { f.Search, otherSearch }.AsQueryable(); var users = new[] { f.Seller, f.Buyer, f.Outsider }.AsQueryable();
        ListingConnectionRow? Find(Guid viewer, string kind, Guid id) => PublicListingConnections.ForListing(matches, homes, searches, users, viewer, kind, id).FirstOrDefault();
        Assert.Equal(f.Seller.Id, Find(f.Buyer.Id, "property", f.Home.Id)!.ContactId);
        Assert.Equal(f.Buyer.Id, Find(f.Seller.Id, "search", f.Search.Id)!.ContactId);
        Assert.Null(Find(f.Outsider.Id, "property", f.Home.Id)); Assert.Null(Find(f.Outsider.Id, "search", f.Search.Id));
        Assert.Null(Find(f.Seller.Id, "property", f.Home.Id)); Assert.Null(Find(f.Buyer.Id, "search", f.Search.Id));
        Assert.Null(Find(f.Buyer.Id, "property", otherHome.Id)); Assert.Null(Find(f.Seller.Id, "search", otherSearch.Id));
        Assert.Null(Find(f.Buyer.Id, "unknown", f.Home.Id));
        // Active state is deliberately irrelevant, including no active profile
        // and old agent-agent conversations which remain legitimate history.
        f.Buyer.ActiveKind = "property"; f.Buyer.ActiveEntityId = Guid.NewGuid();
        Assert.NotNull(Find(f.Buyer.Id, "property", f.Home.Id));
        f.Buyer.ActiveKind = null; f.Buyer.ActiveEntityId = null;
        Assert.NotNull(Find(f.Buyer.Id, "property", f.Home.Id));
    }

    [Fact]
    public void ArchivedOwnProfilesKeepConversationAccessButViewedArchivedProfilesAreNotPublic()
    {
        var f = Pair();
        ListingConnectionRow? Find(Guid viewer, string kind, Guid id) => PublicListingConnections.ForListing(
            new[] { f.Match }.AsQueryable(), new[] { f.Home }.AsQueryable(), new[] { f.Search }.AsQueryable(),
            new[] { f.Seller, f.Buyer }.AsQueryable(), viewer, kind, id).FirstOrDefault();
        f.Home.Archived = true;
        Assert.NotNull(Find(f.Seller.Id, "search", f.Search.Id)); Assert.Null(Find(f.Buyer.Id, "property", f.Home.Id));
        f.Home.Archived = false; f.Search.Archived = true;
        Assert.NotNull(Find(f.Buyer.Id, "property", f.Home.Id)); Assert.Null(Find(f.Seller.Id, "search", f.Search.Id));
    }

    [Fact]
    public void SeveralOwnedPairsWithSameViewedListingChooseTheNewestMatchDeterministically()
    {
        var f = Pair(); var second = new SearchRequest { OwnerId = f.Buyer.Id };
        var newest = new Match { Id = Guid.Parse("ffffffff-ffff-ffff-ffff-ffffffffffff"), PropertyId = f.Home.Id, SearchRequestId = second.Id, CreatedAt = At.AddMinutes(1) };
        var lowerTie = new Match { Id = Guid.Empty, PropertyId = f.Home.Id, SearchRequestId = second.Id, CreatedAt = newest.CreatedAt };
        var rows = PublicListingConnections.ForListing(new[] { newest, f.Match, lowerTie }.AsQueryable(), new[] { f.Home }.AsQueryable(),
            new[] { f.Search, second }.AsQueryable(), new[] { f.Seller, f.Buyer }.AsQueryable(), f.Buyer.Id, "property", f.Home.Id).ToArray();
        Assert.Equal(newest.Id, rows[0].MatchId); Assert.Equal(lowerTie.Id, rows[1].MatchId); Assert.Equal(f.Match.Id, rows[2].MatchId);
    }

    [Theory]
    [InlineData("property")]
    [InlineData("search")]
    public void ConnectionReturnsOnlyViewersSeenTimestampAcrossActiveAndHistoricalOwnedProfiles(string kind)
    {
        var f = Pair();
        f.Match.SellerSeenAt = At.AddMinutes(2);
        f.Match.BuyerSeenAt = At.AddMinutes(3);
        var viewer = kind == "property" ? f.Buyer : f.Seller;
        var ownedKind = kind == "property" ? "search" : "property";
        var ownedId = kind == "property" ? f.Search.Id : f.Home.Id;
        var listingId = kind == "property" ? f.Home.Id : f.Search.Id;
        var expected = kind == "property" ? f.Match.BuyerSeenAt : f.Match.SellerSeenAt;
        ListingConnection Read() => PublicListingConnections.From(PublicListingConnections.ForListing(
            new[] { f.Match }.AsQueryable(), new[] { f.Home }.AsQueryable(), new[] { f.Search }.AsQueryable(),
            new[] { f.Seller, f.Buyer }.AsQueryable(), viewer.Id, kind, listingId).Single());

        viewer.ActiveKind = ownedKind; viewer.ActiveEntityId = ownedId;
        Assert.Equal(expected, Read().SeenAt);
        viewer.ActiveKind = null; viewer.ActiveEntityId = null;
        if (kind == "property") f.Search.Archived = true; else f.Home.Archived = true;
        var historical = JsonSerializer.SerializeToElement(Read(), WebJson);
        Assert.Equal(expected, historical.GetProperty("seenAt").GetDateTime());
        Assert.DoesNotContain("sellerSeenAt", historical.GetRawText());
        Assert.DoesNotContain("buyerSeenAt", historical.GetRawText());

        if (kind == "property") f.Match.BuyerSeenAt = null; else f.Match.SellerSeenAt = null;
        Assert.Null(Read().SeenAt);
    }

    [Fact]
    public void ConnectionDtoContainsOnlyAuthorizedContactAndMinimalLinkedProfileMetadata()
    {
        var f = Pair();
        var row = PublicListingConnections.ForListing(new[] { f.Match }.AsQueryable(), new[] { f.Home }.AsQueryable(), new[] { f.Search }.AsQueryable(),
            new[] { f.Seller, f.Buyer }.AsQueryable(), f.Seller.Id, "search", f.Search.Id).Single();
        var connection = JsonSerializer.SerializeToElement(PublicListingConnections.From(row), WebJson);
        Assert.True(connection.GetProperty("connected").GetBoolean()); Assert.Equal(f.Match.Id, connection.GetProperty("matchId").GetGuid());
        Assert.Equal(f.Buyer.Email, connection.GetProperty("contact").GetProperty("email").GetString());
        Assert.Equal(f.Buyer.Phone, connection.GetProperty("contact").GetProperty("phone").GetString());
        Assert.Equal(f.Buyer.Id, connection.GetProperty("contact").GetProperty("id").GetGuid());
        Assert.Equal(PublicLanding.SourceKey("property", f.Home.Id), connection.GetProperty("property").GetProperty("publicListingKey").GetString());
        Assert.Equal(PublicLanding.SourceKey("search", f.Search.Id), connection.GetProperty("searchRequest").GetProperty("publicListingKey").GetString());
        foreach (var field in new[] { "property", "searchRequest" })
            Assert.Equal(new[] { "id", "publicListingKey", "title" }, connection.GetProperty(field).EnumerateObject().Select(value => value.Name).OrderBy(value => value));
        var text = connection.GetRawText();
        foreach (var secret in new[] { "98765432", "65000000", "PRIVATE STREET", "SECRET HOUSE", "latitude", "longitude", "ownerId", "messages", "passwordHash" }) Assert.DoesNotContain(secret, text);
        var absent = JsonSerializer.SerializeToElement(PublicListingConnections.From(null), WebJson);
        Assert.False(absent.GetProperty("connected").GetBoolean()); Assert.Equal(JsonValueKind.Null, absent.GetProperty("contact").ValueKind);
    }

    [Fact]
    public void ExistingConnectionBlocksEitherReusedProfileButDoesNotBecomeAnAccountWideBan()
    {
        var f = Pair();
        var otherHome = new Property { OwnerId = f.Seller.Id };
        var otherSearch = new SearchRequest { OwnerId = f.Buyer.Id };
        var outsiderHome = new Property { OwnerId = f.Outsider.Id };
        var outsiderSearch = new SearchRequest { OwnerId = f.Outsider.Id };
        var homes = new[] { f.Home, otherHome, outsiderHome }.AsQueryable();
        var searches = new[] { f.Search, otherSearch, outsiderSearch }.AsQueryable();
        var matches = new[] { f.Match }.AsQueryable();
        bool Blocks(Property home, SearchRequest search) => PublicListingConnections.PairMatches(matches, homes, searches,
            home.Id, search.Id, home.OwnerId, search.OwnerId).Any();

        Assert.True(Blocks(f.Home, f.Search));
        Assert.True(Blocks(f.Home, otherSearch));
        Assert.True(Blocks(otherHome, f.Search));
        Assert.False(Blocks(otherHome, otherSearch));
        Assert.False(Blocks(f.Home, outsiderSearch));
        Assert.False(Blocks(outsiderHome, f.Search));
        // Deleting an owned profile must not let the same participant connect
        // to the already matched foreign profile again through another one.
        f.Home.Archived = f.Search.Archived = true;
        Assert.True(Blocks(f.Home, otherSearch));
        Assert.True(Blocks(otherHome, f.Search));
    }

    [Theory]
    [InlineData("property")]
    [InlineData("search")]
    public void ContextMayReturnTheActualExistingPairForEitherBlockedAxisWithoutInventingANewMatch(string kind)
    {
        var f = Pair();
        f.Match.SellerSeenAt = At.AddMinutes(2); f.Match.BuyerSeenAt = At.AddMinutes(3);
        var otherHome = new Property { OwnerId = f.Seller.Id };
        var otherSearch = new SearchRequest { OwnerId = f.Buyer.Id };
        var homes = new[] { f.Home, otherHome }.AsQueryable(); var searches = new[] { f.Search, otherSearch }.AsQueryable();
        var users = new[] { f.Seller, f.Buyer, f.Outsider }.AsQueryable(); var matches = new[] { f.Match }.AsQueryable();
        var viewer = kind == "property" ? f.Buyer : f.Seller;
        var contact = kind == "property" ? f.Seller : f.Buyer;
        foreach (var (home, search) in new[] { (f.Home, otherSearch), (otherHome, f.Search) })
        {
            var row = PublicListingConnections.ForPair(matches, homes, searches, users, viewer.Id,
                home.Id, search.Id, home.OwnerId, search.OwnerId).Single();
            Assert.Equal(f.Match.Id, row.MatchId); Assert.Equal(contact.Id, row.ContactId);
            Assert.Equal(f.Home.Id, row.PropertyId); Assert.Equal(f.Search.Id, row.SearchRequestId);
            Assert.True(row.PropertyId != home.Id || row.SearchRequestId != search.Id);
            var json = JsonSerializer.SerializeToElement(PublicListingConnections.From(row), WebJson);
            Assert.Equal(f.Home.Id, json.GetProperty("property").GetProperty("id").GetGuid());
            Assert.Equal(f.Search.Id, json.GetProperty("searchRequest").GetProperty("id").GetGuid());
            Assert.Equal(kind == "property" ? f.Match.BuyerSeenAt : f.Match.SellerSeenAt,
                json.GetProperty("seenAt").GetDateTime());
            foreach (var secret in new[] { "98765432", "65000000", "PRIVATE STREET", "SECRET HOUSE", "latitude", "longitude", "ownerId", "messages" })
                Assert.DoesNotContain(secret, json.GetRawText());
        }
        Assert.Empty(PublicListingConnections.ForPair(matches, homes, searches, users, f.Outsider.Id,
            f.Home.Id, otherSearch.Id, f.Seller.Id, f.Buyer.Id));
        Assert.Empty(PublicListingConnections.ForPair(matches, homes, searches, users, viewer.Id,
            otherHome.Id, otherSearch.Id, f.Seller.Id, f.Buyer.Id));
        // The public standalone endpoint keeps its narrower viewed-entity
        // authorization even when contextual duplicate prevention is broader.
        Assert.Empty(PublicListingConnections.ForListing(matches, homes, searches, users, viewer.Id,
            kind, kind == "property" ? otherHome.Id : otherSearch.Id));
    }

    [Fact]
    public void ContextPrefersTheActualCurrentPairOverNewerHistoricalCrossProfileConnections()
    {
        var f = Pair(); var otherHome = new Property { OwnerId = f.Seller.Id }; var otherSearch = new SearchRequest { OwnerId = f.Buyer.Id };
        var newer = new Match { PropertyId = f.Home.Id, SearchRequestId = otherSearch.Id, CreatedAt = At.AddDays(1) };
        var newest = new Match { PropertyId = otherHome.Id, SearchRequestId = f.Search.Id, CreatedAt = At.AddDays(2) };
        foreach (var viewer in new[] { f.Seller, f.Buyer })
        {
            var row = PublicListingConnections.ForPair(new[] { newest, newer, f.Match }.AsQueryable(),
                new[] { f.Home, otherHome }.AsQueryable(), new[] { f.Search, otherSearch }.AsQueryable(),
                new[] { f.Seller, f.Buyer }.AsQueryable(), viewer.Id, f.Home.Id, f.Search.Id, f.Seller.Id, f.Buyer.Id).First();
            Assert.Equal(f.Match.Id, row.MatchId);
        }
    }

    [Fact]
    public void ContextConnectionQueryIsBoundedAndProjectsNoPrivateListingFields()
    {
        using var db = Context();
        var sellerId = Guid.NewGuid(); var buyerId = Guid.NewGuid();
        var sql = PublicListingConnections.ForPair(db.Matches, db.Properties, db.SearchRequests, db.Users,
            buyerId, Guid.NewGuid(), Guid.NewGuid(), sellerId, buyerId).Take(1).ToQueryString();
        Assert.Contains("LIMIT", sql); Assert.Contains("ORDER BY", sql); Assert.Contains("INNER JOIN", sql);
        Assert.Contains(sellerId.ToString(), sql); Assert.Contains(buyerId.ToString(), sql);
        Assert.Contains("`PropertyId`", sql); Assert.Contains("`SearchRequestId`", sql); Assert.Contains("`OwnerId`", sql);
        foreach (var field in new[] { "Latitude", "Longitude", "Position", "MaxPrice", "PublicMaxPrice", "Messages", "ActiveEntityId", "ActiveKind", "Street", "PasswordHash", "Archived" })
            Assert.DoesNotContain(field, sql);
    }

    [Theory]
    [InlineData("property")]
    [InlineData("search")]
    public void QueryIsOneBoundedIndexedProjectionWithoutGeometryMessagesOrActiveUserReads(string kind)
    {
        using var db = Context();
        var sql = PublicListingConnections.ForListing(db.Matches, db.Properties, db.SearchRequests, db.Users,
            Guid.NewGuid(), kind, Guid.NewGuid()).Take(1).ToQueryString();
        var limit = Regex.Match(sql, @"LIMIT\s+(1|@\w+)"); Assert.True(limit.Success, sql);
        if (limit.Groups[1].Value.StartsWith('@')) Assert.Contains("SET " + limit.Groups[1].Value + " = 1;", sql);
        Assert.Contains("ORDER BY", sql); Assert.Contains("INNER JOIN", sql);
        Assert.Contains(kind == "property" ? "`PropertyId`" : "`SearchRequestId`", sql);
        Assert.Contains(kind == "property" ? "`BuyerSeenAt`" : "`SellerSeenAt`", sql);
        foreach (var field in new[] { "Latitude", "Longitude", "Position", "MaxPrice", "PublicMaxPrice", "Messages", "ActiveEntityId", "ActiveKind", "Street", "PasswordHash" }) Assert.DoesNotContain(field, sql);
    }
}
