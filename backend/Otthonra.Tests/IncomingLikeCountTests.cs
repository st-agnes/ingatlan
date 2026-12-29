using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class IncomingLikeCountTests
{
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);

    [Theory]
    [InlineData("property")]
    [InlineData("search")]
    public void BadgeIsAnOwnerScopedSqlAggregateWithoutCardOrGeographyMaterialization(string kind)
    {
        using var db = Context();
        var user = new User { Id = Guid.NewGuid(), ActiveKind = kind, ActiveEntityId = Guid.NewGuid() };
        var query = IncomingLikes.Awaiting(db, user);
        var sql = query.GroupBy(_ => 1).Select(group => group.Count()).ToQueryString();
        Assert.Contains("COUNT(*)", sql); Assert.Contains(user.Id.ToString(), sql); Assert.Contains(user.ActiveEntityId.ToString()!, sql);
        Assert.Contains("`Paused`", sql); Assert.Contains("`Archived`", sql); Assert.Contains("`ActorKind`", sql); Assert.Contains("`ActorUserId`", sql);
        Assert.Contains("`Matches`", sql); Assert.Contains("NOT EXISTS", sql); Assert.Contains("`AccountType`", sql);
        Assert.DoesNotContain("`Description`", sql); Assert.DoesNotContain("`ImagesJson`", sql);
        Assert.DoesNotContain("ST_Distance", sql); Assert.DoesNotContain("MatchingAreas", sql);
        // The same query must support ordered bounded list projection as well.
        var pageSql = query.OrderByDescending(row => row.Decision.CreatedAt).ThenByDescending(row => row.Decision.Id)
            .Take(50).ToQueryString();
        Assert.Contains("LIMIT", pageSql);
    }

    [Fact]
    public void InactiveRequestsRetainHistoryAfterExpiredAndRejectedSectionsWithStableKeysetPaging()
    {
        var now = new DateTime(2026, 12, 29, 12, 0, 0, DateTimeKind.Utc);
        IncomingLikeRow Row(int id, bool paused = false, bool expired = false, bool rejected = false) => new() {
            Decision = new Decision { Id = Guid.Parse($"00000000-0000-0000-0000-{id:x12}"), CreatedAt = now.AddDays(expired ? -15 : -1) },
            OwnDecision = rejected ? new Decision { Liked = false } : null, Property = new Property { Paused = paused }, Search = new SearchRequest(),
            PropertyOwnerType = "private", SearchOwnerType = "private", PropertyOwnerFirstName = "Péter", SearchOwnerFirstName = "Anna"
        };
        var rows = new[] { Row(1, paused: true), Row(2), Row(3, paused: true, expired: true), Row(4, paused: true, rejected: true) }.AsQueryable();
        var expected = new[] { 2, 3, 4, 1 }.Select(id => Guid.Parse($"00000000-0000-0000-0000-{id:x12}")).ToArray();
        Assert.Equal(expected, IncomingLikes.OrderedListed(rows, now).Select(row => row.Decision.Id));
        var cursor = new ListingPageCursor(1, "incoming", Guid.NewGuid(), "search", Guid.NewGuid(), now, now.AddDays(-1), expected[2], 3);
        Assert.Equal(new[] { expected[3] }, IncomingLikes.AfterListed(rows, cursor).Select(row => row.Decision.Id));
        Assert.Equal(4, IncomingLikes.DisplayRank(rows.First(), now));
        Assert.Equal(4, ListingPageCursor.Read(cursor.Encode(now.AddDays(-1), expected[3], 4), "incoming", cursor.Owner, cursor.Kind, cursor.Profile, now).Rank);
        using var db = Context();
        var sql = IncomingLikes.OrderedListed(IncomingLikes.ListedAll(db, "search"), now).Select(row => row.Decision.Id).Take(50).ToQueryString();
        Assert.Contains("`Paused`", sql); Assert.Contains("LIMIT 50", sql);
    }

    [Fact]
    public void ProfileBadgeIsDistinctFromBothNotificationCounters()
    {
        var json = JsonSerializer.SerializeToElement(Dto.Profile(new User(), unreadNotificationCount: 9,
            newNotificationCount: 7, pendingIncomingLikeCount: 4), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal(9, json.GetProperty("unreadNotificationCount").GetInt32());
        Assert.Equal(7, json.GetProperty("newNotificationCount").GetInt32());
        Assert.Equal(4, json.GetProperty("pendingIncomingLikeCount").GetInt32());
    }

    [Fact]
    public void KeysetRemainsStableAcrossMoreThanFiftyOwnAcknowledgmentsAndTimestampTies()
    {
        var at = new DateTime(2026, 12, 13, 12, 0, 0, DateTimeKind.Utc);
        var rows = Enumerable.Range(1, 110).Select(index => new IncomingLikeRow {
            Decision = new Decision { Id = Guid.Parse($"00000000-0000-0000-0000-{index:x12}"),
                CreatedAt = index > 100 ? at.AddDays(-15).AddMinutes(-index % 9) : at.AddMinutes(-index % 9),
                RecipientSeenAt = index > 70 && index <= 100 ? at.AddHours(-1) : null },
            Property = new Property(), Search = new SearchRequest(), PropertyOwnerType = "private", SearchOwnerType = "private",
            PropertyOwnerFirstName = "Anna", SearchOwnerFirstName = "Péter"
        }).ToList();
        var query = rows.AsQueryable().Where(row => row.Decision.CreatedAt <= at);
        var expected = IncomingLikes.Ordered(query, at).Select(row => row.Decision.Id).ToArray();
        var scope = ListingPageCursor.Read(null, "incoming", Guid.NewGuid(), "search", Guid.NewGuid(), at);
        var actual = new List<Guid>();
        while (true)
        {
            var remaining = scope.Last == Guid.Empty ? query : IncomingLikes.After(query, scope);
            var page = IncomingLikes.Ordered(remaining, at).Take(50).ToArray();
            if (page.Length == 0) break;
            actual.AddRange(page.Select(row => row.Decision.Id));
            foreach (var row in page) row.Decision.RecipientSeenAt ??= at; // Same frozen-clock instant as the snapshot.
            var last = page[^1].Decision;
            scope = scope with { Created = last.CreatedAt, Last = last.Id, Rank = IncomingLikes.DisplayRank(last, at) };
        }
        Assert.Equal(expected, actual); Assert.Equal(110, actual.Distinct().Count());
        Assert.Empty(IncomingLikes.ValidUnseen(query, at));
        var boundary = new Decision { CreatedAt = at.AddDays(-LikeRefundPolicy.ResponseDays) };
        Assert.False(IncomingLikes.IsExpired(boundary, at.AddTicks(-1))); Assert.True(IncomingLikes.IsExpired(boundary, at));
        Assert.Equal(2, IncomingLikes.DisplayRank(boundary, at));
        Assert.Equal(0, IncomingLikes.DisplayRank(new Decision { CreatedAt = at.AddHours(-1), RecipientSeenAt = at }, at));
        Assert.Equal(1, IncomingLikes.DisplayRank(new Decision { CreatedAt = at.AddHours(-1), RecipientSeenAt = at.AddTicks(-1) }, at));
    }

    [Theory]
    [InlineData("property")]
    [InlineData("search")]
    public void CursorOrderingAndGuidSeekTranslateBeforeTheBoundedSqlProjection(string kind)
    {
        using var db = Context();
        var user = new User { ActiveKind = kind, ActiveEntityId = Guid.NewGuid() };
        var at = new DateTime(2026, 12, 13, 12, 0, 0, DateTimeKind.Utc);
        var cursor = new ListingPageCursor(1, "incoming", user.Id, kind, user.ActiveEntityId.Value, at, at.AddMinutes(-1), Guid.NewGuid());
        var query = IncomingLikes.After(IncomingLikes.Awaiting(db, user).Where(row => row.Decision.CreatedAt <= at), cursor);
        var sql = IncomingLikes.Ordered(query, at).Select(row => row.Decision.Id).Take(50).ToQueryString();
        foreach (var field in new[] { user.Id, user.ActiveEntityId.Value, cursor.Last }) Assert.Contains(field.ToString(), sql);
        foreach (var token in new[] { "ORDER BY", "CASE", "`RecipientSeenAt`", "`CreatedAt`", "NOT EXISTS", "`Matches`", "LIMIT 50" }) Assert.Contains(token, sql);
        Assert.True(sql.IndexOf("WHERE", StringComparison.Ordinal) < sql.LastIndexOf("LIMIT 50", StringComparison.Ordinal));
        foreach (var field in new[] { "Description", "ImagesJson", "Messages", "UserNotifications" }) Assert.DoesNotContain("`" + field + "`", sql);
    }
}
