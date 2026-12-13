using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class ProfileActivityTests
{
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);

    [Fact]
    public void LiveProfileProjectionContainsOnlyOwnerScopedKeys()
    {
        using var db = Context();
        var ownerId = Guid.NewGuid();
        var sql = ProfileActivity.OwnedProfiles(db, ownerId).ToQueryString();
        Assert.Contains("UNION ALL", sql); Assert.Contains(ownerId.ToString(), sql);
        Assert.Contains("`Properties`", sql); Assert.Contains("`SearchRequests`", sql);
        Assert.Contains("`Archived`", sql); Assert.DoesNotContain("`ActiveEntityId`", sql);
        NoPrivateMaterialization(sql);
    }

    [Fact]
    public void AllCategoryCountsAreGroupedSqlQueriesWithNoForeignCardsOrMessages()
    {
        using var db = Context();
        var ownerId = Guid.NewGuid();
        var pending = ProfileActivity.PendingIncomingLikes(db, ownerId).ToQueryString();
        var unread = ProfileActivity.UnreadMessages(db, ownerId).ToQueryString();
        var unseen = ProfileActivity.UnseenMatches(db, ownerId).ToQueryString();
        var incomingCounts = ProfileActivity.IncomingCounts(db, ownerId).ToQueryString();
        var matchCounts = ProfileActivity.MatchCounts(db, ownerId).ToQueryString();
        foreach (var sql in new[] { pending, unread, unseen, incomingCounts, matchCounts })
        {
            Assert.Contains("COUNT(*)", sql); Assert.Contains("GROUP BY", sql);
            Assert.Contains("UNION ALL", sql); Assert.Contains(ownerId.ToString(), sql);
            Assert.Contains("`OwnerId`", sql); Assert.Contains("`Archived`", sql);
            Assert.DoesNotContain("`ActiveEntityId`", sql);
            NoPrivateMaterialization(sql);
        }
        Assert.Contains("`ActorKind`", pending); Assert.Contains("`ActorUserId`", pending);
        Assert.Contains("NOT EXISTS", pending); Assert.Contains("`AccountType`", pending);
        Assert.Contains("`Matches`", pending); Assert.Contains("`Liked`", pending);
        Assert.Contains("`ReadAt` IS NULL", unread); Assert.Contains("`SenderId` <>", unread);
        Assert.Contains("`SellerSeenAt` IS NULL", unseen); Assert.Contains("`BuyerSeenAt` IS NULL", unseen);
        Assert.DoesNotContain("`UserNotifications`", unread); Assert.DoesNotContain("`UserNotifications`", unseen);
        Assert.Contains("`RecipientSeenAt` IS NULL", incomingCounts);
        Assert.DoesNotContain("`UserNotifications`", incomingCounts);
        Assert.Contains("`Messages`", matchCounts); Assert.Contains("EXISTS", matchCounts);
        Assert.Contains("`SellerSeenAt` IS NULL", matchCounts); Assert.Contains("`BuyerSeenAt` IS NULL", matchCounts);
        Assert.DoesNotContain("`ReadAt`", matchCounts); // A conversation includes already-read and own sent messages.
    }

    [Fact]
    public void SummaryKeepsAllLiveProfilesAndSeparatesCategoriesAndKinds()
    {
        var sharedId = Guid.NewGuid(); var quietId = Guid.NewGuid(); var foreignId = Guid.NewGuid();
        ProfileActivityKey[] profiles = [new() { Kind = "property", Id = sharedId },
            new() { Kind = "search", Id = sharedId }, new() { Kind = "search", Id = quietId }];
        var summary = ProfileActivity.Compose(profiles,
            [new() { Kind = "property", Id = sharedId, Count = 2 }, new() { Kind = "search", Id = foreignId, Count = 99 }],
            [new() { Kind = "search", Id = sharedId, Count = 3 }],
            [new() { Kind = "search", Id = sharedId, Count = 1 }],
            [new() { Kind = "property", Id = sharedId, Count = 1 }],
            [new() { Kind = "search", Id = sharedId, Count = 5 }],
            [new() { Kind = "search", Id = sharedId, Count = 2 }]);
        Assert.Equal(3, summary.Length);
        Assert.Contains(new ProfileActivityItem("property", sharedId, 2, 0, 0, 1, 0, 0), summary);
        Assert.Contains(new ProfileActivityItem("search", sharedId, 0, 3, 1, 0, 5, 2), summary);
        Assert.Contains(new ProfileActivityItem("search", quietId, 0, 0, 0), summary);
        Assert.DoesNotContain(summary, profile => profile.Id == foreignId);
        Assert.Empty(ProfileActivity.Compose([], [], [], []));
    }

    [Fact]
    public void AccountSummaryExposesOnlyOwnProfileKeysAndCounts()
    {
        var ownId = Guid.NewGuid();
        var profile = Dto.Profile(new User { PasswordHash = "PRIVATE" }, profileActivity:
            [new("search", ownId, 2, 3, 1)]);
        var json = JsonSerializer.SerializeToElement(profile, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var activity = Assert.Single(json.GetProperty("profileActivity").EnumerateArray());
        Assert.Equal(new[] { "conversationCount", "id", "kind", "pendingIncomingLikeCount", "totalMatchCount", "unreadMessageCount", "unseenIncomingLikeCount", "unseenMatchCount" },
            activity.EnumerateObject().Select(field => field.Name).Order(StringComparer.Ordinal));
        Assert.Equal(ownId, activity.GetProperty("id").GetGuid());
        Assert.DoesNotContain("PRIVATE", json.GetRawText());
        var empty = JsonSerializer.SerializeToElement(Dto.Profile(new User()), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal(0, empty.GetProperty("profileActivity").GetArrayLength());
    }

    private static void NoPrivateMaterialization(string sql)
    {
        foreach (var column in new[] { "Description", "ImagesJson", "Text", "Email", "Phone", "Latitude", "Longitude", "MatchingAreas", "PasswordHash" })
            Assert.DoesNotContain("`" + column + "`", sql);
        Assert.DoesNotContain("ST_Distance", sql);
    }
}
