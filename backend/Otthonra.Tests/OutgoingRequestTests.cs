using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class OutgoingRequestTests
{
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);

    [Theory]
    [InlineData("property")]
    [InlineData("search")]
    public void SentHistoryIsAnActiveOwnedProfileSqlQueryWithoutFilteringAnsweredRequests(string kind)
    {
        using var db = Context();
        var user = new User { Id = Guid.NewGuid(), ActiveKind = kind, ActiveEntityId = Guid.NewGuid() };
        var query = OutgoingRequests.Sent(db, user);
        var count = query.GroupBy(_ => 1).Select(group => group.Count()).ToQueryString();
        foreach (var value in new[] { user.Id, user.ActiveEntityId!.Value }) Assert.Contains(value.ToString(), count);
        foreach (var column in new[] { "ActorKind", "ActorUserId", "OwnerId", "Liked", "Archived", "AccountType" })
            Assert.Contains("`" + column + "`", count);
        Assert.Contains("COUNT(*)", count);
        foreach (var unrelated in new[] { "Matches", "Messages", "UserNotifications", "Description", "ImagesJson" })
            Assert.DoesNotContain("`" + unrelated + "`", count);
        Assert.DoesNotContain("NOT EXISTS", count); // Replies and mutual matches remain in sent history.
        var at = new DateTime(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
        var cursor = new ListingPageCursor(1, "outgoing", user.Id, kind, user.ActiveEntityId.Value, at, at.AddMinutes(-1), Guid.NewGuid());
        var page = OutgoingRequests.Ordered(OutgoingRequests.After(query.Where(row => row.Decision.CreatedAt <= at), cursor))
            .Select(row => row.Decision.Id).Take(50).ToQueryString();
        foreach (var token in new[] { "ORDER BY", "`CreatedAt`", "LIMIT 50", cursor.Last.ToString() }) Assert.Contains(token, page);
    }

    [Fact]
    public void SentKeysetPreservesTimestampTiesAndDoesNotIncludeNewArrivalsAfterItsSnapshot()
    {
        var at = new DateTime(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
        var rows = Enumerable.Range(1, 111).Select(index => new IncomingLikeRow {
            Decision = new Decision { Id = Guid.Parse($"00000000-0000-0000-0000-{index:x12}"),
                CreatedAt = index == 111 ? at.AddSeconds(1) : at.AddMinutes(-index % 7), Liked = true },
            Property = new Property(), Search = new SearchRequest(), PropertyOwnerType = "private", SearchOwnerType = "private",
            PropertyOwnerFirstName = "Anna", SearchOwnerFirstName = "Péter"
        }).AsQueryable();
        var snapshot = rows.Where(row => row.Decision.CreatedAt <= at);
        var expected = OutgoingRequests.Ordered(snapshot).Select(row => row.Decision.Id).ToArray();
        var cursor = ListingPageCursor.Read(null, "outgoing", Guid.NewGuid(), "property", Guid.NewGuid(), at);
        var actual = new List<Guid>();
        while (true)
        {
            var remaining = cursor.Last == Guid.Empty ? snapshot : OutgoingRequests.After(snapshot, cursor);
            var page = OutgoingRequests.Ordered(remaining).Take(50).ToArray();
            if (page.Length == 0) break;
            actual.AddRange(page.Select(row => row.Decision.Id));
            var last = page[^1].Decision;
            cursor = ListingPageCursor.Read(cursor.Encode(last.CreatedAt, last.Id), "outgoing", cursor.Owner, cursor.Kind, cursor.Profile, at);
        }
        Assert.Equal(expected, actual); Assert.Equal(110, actual.Distinct().Count());
        Assert.Throws<ApiException>(() => ListingPageCursor.Read(cursor.Encode(cursor.Created, cursor.Last), "incoming", cursor.Owner, cursor.Kind, cursor.Profile, at));
        Assert.Throws<ApiException>(() => ListingPageCursor.Read(cursor.Encode(cursor.Created, cursor.Last), "outgoing", cursor.Owner, cursor.Kind, Guid.NewGuid(), at));
    }

    [Fact]
    public void IncomingCardMetadataContainsTheImmutableRequestTimeAndDeadline()
    {
        var at = new DateTime(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
        var id = Guid.NewGuid();
        var item = new FeedItem(new { }, new { }, Guid.NewGuid(), Guid.NewGuid(), 91, [], true,
            IncomingDecisionId: id, LikedAt: at, ExpiresAt: at.AddDays(14));
        var json = JsonSerializer.SerializeToElement(item, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal(id, json.GetProperty("incomingDecisionId").GetGuid());
        Assert.Equal(at, json.GetProperty("likedAt").GetDateTime());
        Assert.Equal(at.AddDays(14), json.GetProperty("expiresAt").GetDateTime());
    }
}
