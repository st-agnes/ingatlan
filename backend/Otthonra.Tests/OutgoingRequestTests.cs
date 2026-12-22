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
    public void SentHistoryFiltersAcceptedBeforeCountingAndPagesUnansweredRejectedAndExpiredInSql(string kind)
    {
        using var db = Context();
        var user = new User { Id = Guid.NewGuid(), ActiveKind = kind, ActiveEntityId = Guid.NewGuid() };
        var at = new DateTime(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
        var query = OutgoingRequests.Sent(db, user, at);
        var count = query.GroupBy(_ => 1).Select(group => group.Count()).ToQueryString();
        foreach (var value in new[] { user.Id, user.ActiveEntityId!.Value }) Assert.Contains(value.ToString(), count);
        foreach (var column in new[] { "ActorKind", "ActorUserId", "OwnerId", "Liked", "Archived", "AccountType" })
            Assert.Contains("`" + column + "`", count);
        Assert.Contains("COUNT(*)", count);
        foreach (var unrelated in new[] { "Messages", "UserNotifications", "Description", "ImagesJson" })
            Assert.DoesNotContain("`" + unrelated + "`", count);
        Assert.Contains("NOT EXISTS", count);
        Assert.Contains("`Matches`", count);
        Assert.Contains("LEFT JOIN", count);
        var cursor = new ListingPageCursor(1, "outgoing-status", user.Id, kind, user.ActiveEntityId.Value, at, at.AddMinutes(-1), Guid.NewGuid());
        var page = OutgoingRequests.Ordered(OutgoingRequests.After(query, cursor, "status"), "status", at)
            .Select(row => row.Decision.Id).Take(50).ToQueryString();
        foreach (var token in new[] { "ORDER BY", "CASE", "`CreatedAt`", "LIMIT 50", cursor.Last.ToString() }) Assert.Contains(token, page);
        var chronological = OutgoingRequests.Ordered(OutgoingRequests.After(query, cursor, "date"), "date", at)
            .Select(row => new { row.Decision.Id, row.RejectedAt }).Take(50).ToQueryString();
        Assert.Contains("LEFT JOIN", chronological); Assert.Contains("LIMIT 50", chronological);
        Assert.DoesNotContain("CASE", chronological[chronological.LastIndexOf("ORDER BY", StringComparison.Ordinal)..]);
    }

    [Fact]
    public void SentKeysetPreservesTimestampTiesAndDoesNotIncludeNewArrivalsAfterItsSnapshot()
    {
        var at = new DateTime(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
        var rows = Enumerable.Range(1, 111).Select(index => new OutgoingRequestRow {
            Decision = new Decision { Id = Guid.Parse($"00000000-0000-0000-0000-{index:x12}"),
                CreatedAt = index == 111 ? at.AddSeconds(1) : at.AddMinutes(-index % 7), Liked = true },
            Property = new Property(), Search = new SearchRequest(), PropertyOwnerType = "private", SearchOwnerType = "private",
            PropertyOwnerFirstName = "Anna", SearchOwnerFirstName = "Péter"
        }).AsQueryable();
        var snapshot = rows.Where(row => row.Decision.CreatedAt <= at);
        var expected = OutgoingRequests.Ordered(snapshot, "date", at).Select(row => row.Decision.Id).ToArray();
        var cursor = ListingPageCursor.Read(null, "outgoing-date", Guid.NewGuid(), "property", Guid.NewGuid(), at);
        var actual = new List<Guid>();
        while (true)
        {
            var remaining = cursor.Last == Guid.Empty ? snapshot : OutgoingRequests.After(snapshot, cursor, "date");
            var page = OutgoingRequests.Ordered(remaining, "date", at).Take(50).ToArray();
            if (page.Length == 0) break;
            actual.AddRange(page.Select(row => row.Decision.Id));
            var last = page[^1].Decision;
            cursor = ListingPageCursor.Read(cursor.Encode(last.CreatedAt, last.Id), "outgoing-date", cursor.Owner, cursor.Kind, cursor.Profile, at);
        }
        Assert.Equal(expected, actual); Assert.Equal(110, actual.Distinct().Count());
        Assert.Throws<ApiException>(() => ListingPageCursor.Read(cursor.Encode(cursor.Created, cursor.Last), "incoming", cursor.Owner, cursor.Kind, cursor.Profile, at));
        Assert.Throws<ApiException>(() => ListingPageCursor.Read(cursor.Encode(cursor.Created, cursor.Last), "outgoing-date", cursor.Owner, cursor.Kind, Guid.NewGuid(), at));
    }

    [Theory]
    [InlineData("status")]
    [InlineData("date")]
    public void SortingRemainsCorrectAcrossSmallPagesAndRejectionOverridesExpiry(string sort)
    {
        var at = new DateTime(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
        OutgoingRequestRow Row(int id, int sentDaysAgo, bool rejected = false) => new() {
            Decision = new Decision { Id = Guid.Parse($"00000000-0000-0000-0000-{id:x12}"), CreatedAt = at.AddDays(-sentDaysAgo) },
            RejectedAt = rejected ? at.AddHours(-1) : null, Property = new Property(), Search = new SearchRequest(),
            PropertyOwnerType = "private", SearchOwnerType = "private", PropertyOwnerFirstName = "Anna", SearchOwnerFirstName = "Péter"
        };
        var rows = new[] { Row(1, 0), Row(2, 1, true), Row(3, 14), Row(4, 2), Row(5, 15, true), Row(6, 18) }.AsQueryable();
        var expected = sort == "status" ? new[] { 1, 4, 2, 5, 3, 6 } : new[] { 1, 2, 4, 3, 5, 6 };
        var cursor = ListingPageCursor.Read(null, "outgoing-" + sort, Guid.NewGuid(), "property", Guid.NewGuid(), at);
        var actual = new List<Guid>();
        while (true)
        {
            var remaining = cursor.Last == Guid.Empty ? rows : OutgoingRequests.After(rows, cursor, sort);
            var page = OutgoingRequests.Ordered(remaining, sort, cursor.Snapshot).Take(2).ToArray();
            if (page.Length == 0) break;
            actual.AddRange(page.Select(row => row.Decision.Id));
            var last = page[^1];
            cursor = ListingPageCursor.Read(cursor.Encode(last.Decision.CreatedAt, last.Decision.Id,
                sort == "date" ? 0 : OutgoingRequests.DisplayRank(last, cursor.Snapshot)), "outgoing-" + sort,
                cursor.Owner, cursor.Kind, cursor.Profile, at.AddMinutes(2));
        }
        Assert.Equal(expected.Select(index => Guid.Parse($"00000000-0000-0000-0000-{index:x12}")), actual);
        Assert.Equal(1, OutgoingRequests.DisplayRank(rows.Single(row => row.RejectedAt.HasValue && row.Decision.CreatedAt < at.AddDays(-14)), at));
        Assert.Throws<ApiException>(() => ListingPageCursor.Read(cursor.Encode(cursor.Created, cursor.Last),
            "outgoing-" + (sort == "date" ? "status" : "date"), cursor.Owner, cursor.Kind, cursor.Profile, at.AddMinutes(2)));
    }

    [Theory]
    [InlineData(null, "status")]
    [InlineData("status", "status")]
    [InlineData("date", "date")]
    public void OutgoingSortHasAnExplicitWhitelist(string? input, string expected) => Assert.Equal(expected, OutgoingRequests.Sort(input));

    [Theory]
    [InlineData("")]
    [InlineData("created")]
    [InlineData("STATUS")]
    public void UnknownOutgoingSortIsRejected(string input) => Assert.Throws<ApiException>(() => OutgoingRequests.Sort(input));

    [Fact]
    public void OutgoingHistorySerializesExactSeenAndRejectionTimesWithoutContacts()
    {
        var at = new DateTime(2026, 12, 20, 12, 0, 0, DateTimeKind.Utc);
        var item = new OutgoingRequestItem(new { }, new { }, Guid.NewGuid(), Guid.NewGuid(), 91, [], false,
            at, at, "liked", "passed", null, true, false, 1, 50, [], Guid.NewGuid(), at.AddDays(14),
            false, 2, null, at.AddHours(1), at.AddHours(2), "rejected");
        var json = JsonSerializer.SerializeToElement(item, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal(at.AddHours(1), json.GetProperty("recipientSeenAt").GetDateTime());
        Assert.Equal(at.AddHours(2), json.GetProperty("rejectedAt").GetDateTime());
        Assert.Equal("rejected", json.GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, json.GetProperty("matchId").ValueKind);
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
