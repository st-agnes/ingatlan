using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class MatchViewsTests
{
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);

    [Fact]
    public void EachParticipantHasNullableFirstViewStateAndItsOwnProfileIndex()
    {
        using var db = Context();
        var entity = db.Model.FindEntityType(typeof(Match))!;
        foreach (var (profile, seen) in new[] { (nameof(Match.PropertyId), nameof(Match.SellerSeenAt)),
            (nameof(Match.SearchRequestId), nameof(Match.BuyerSeenAt)) })
        {
            var property = entity.FindProperty(seen)!;
            Assert.Equal(typeof(DateTime?), property.ClrType);
            Assert.True(property.IsNullable);
            Assert.Contains(entity.GetIndexes(), index => !index.IsUnique && index.Properties.Select(item => item.Name).SequenceEqual(new[] { profile, seen }));
        }
        var match = new Match(); Assert.Null(match.SellerSeenAt); Assert.Null(match.BuyerSeenAt);
        foreach (var target in new[] { nameof(Match.PropertyId), nameof(Match.SearchRequestId) })
            Assert.Contains(entity.GetIndexes(), index => index.Properties.Select(item => item.Name)
                .SequenceEqual(new[] { target, nameof(Match.CreatedAt), nameof(Match.Id) }));
        var ddl = db.Database.GenerateCreateScript();
        Assert.Contains("IX_Matches_PropertyId_CreatedAt_Id", ddl);
        Assert.Contains("IX_Matches_SearchRequestId_CreatedAt_Id", ddl);
    }

    [Fact]
    public void OnlyAnExplicitBoundedDisplayedSnapshotCanBeAcknowledged()
    {
        var id = Guid.NewGuid();
        Assert.Equal(new[] { id }, MatchViews.DisplayedIds([id, id]));
        Assert.Empty(MatchViews.DisplayedIds([]));
        Assert.Equal(500, MatchViews.DisplayedIds(Enumerable.Range(0, 500).Select(_ => Guid.NewGuid()).ToArray()).Length);
        Assert.Equal(400, Assert.Throws<ApiException>(() => MatchViews.DisplayedIds(null)).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => MatchViews.DisplayedIds([Guid.Empty])).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => MatchViews.DisplayedIds(Enumerable.Repeat(id, 501).ToArray())).Status);
    }

    [Theory]
    [InlineData("property", "Properties", "SellerSeenAt", "BuyerSeenAt")]
    [InlineData("search", "SearchRequests", "BuyerSeenAt", "SellerSeenAt")]
    public void FirstSeenUpdateRequiresTheExactDisplayedMatchAndViewerOwnedSide(string kind, string ownTable,
        string ownTimestamp, string otherTimestamp)
    {
        using var db = Context();
        var ownerId = Guid.NewGuid(); var matchId = Guid.NewGuid();
        var sql = MatchViews.UnseenOwnedSide(db, ownerId, [matchId], kind).Select(match => match.Id).ToQueryString();
        Assert.Contains(ownerId.ToString(), sql); Assert.Contains(matchId.ToString(), sql);
        Assert.Contains("`" + ownTable + "`", sql); Assert.Contains("`OwnerId`", sql);
        Assert.Contains("`" + ownTimestamp + "` IS NULL", sql); Assert.DoesNotContain("`" + otherTimestamp + "`", sql);
        Assert.Contains("EXISTS", sql);
        // Historical conversation access remains independent of activation and
        // archival; only live-profile badge aggregation excludes archived rows.
        Assert.DoesNotContain("`Archived`", sql); Assert.DoesNotContain("`ActiveEntityId`", sql);
        Assert.DoesNotContain("`Messages`", sql); Assert.DoesNotContain("`UserNotifications`", sql);
        Assert.DoesNotContain("`Description`", sql); Assert.DoesNotContain("`Latitude`", sql);
    }

    [Fact]
    public void IncomingFirstViewRequiresABoundedSnapshotAndTheStillActiveProfile()
    {
        var id = Guid.NewGuid(); var decisionId = Guid.NewGuid();
        var user = new User { ActiveKind = "search", ActiveEntityId = id };
        IncomingLikeViews.ValidateActive(new("search", id, [decisionId]), user);
        Assert.Equal(new[] { decisionId }, IncomingLikeViews.DisplayedIds([decisionId, decisionId]));
        Assert.Empty(IncomingLikeViews.DisplayedIds([]));
        foreach (var invalid in new Guid[]?[] { null, [Guid.Empty], Enumerable.Repeat(decisionId, 501).ToArray() })
            Assert.Equal(400, Assert.Throws<ApiException>(() => IncomingLikeViews.DisplayedIds(invalid)).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => IncomingLikeViews.ValidateActive(new("other", id, []), user)).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => IncomingLikeViews.ValidateActive(new("search", Guid.Empty, []), user)).Status);
        Assert.Equal(409, Assert.Throws<ApiException>(() => IncomingLikeViews.ValidateActive(new("property", id, []), user)).Status);
        Assert.Equal(409, Assert.Throws<ApiException>(() => IncomingLikeViews.ValidateActive(new("search", Guid.NewGuid(), []), user)).Status);
    }

    [Fact]
    public void IncomingReceiptsReuseAllPendingOwnershipAndConnectionGuardsWithoutNotificationState()
    {
        using var db = Context();
        var user = new User { ActiveKind = "search", ActiveEntityId = Guid.NewGuid() }; var id = Guid.NewGuid();
        var sql = IncomingLikeViews.PendingDisplayed(db, user, [id]).Select(row => row.Decision.Id).ToQueryString();
        foreach (var value in new[] { user.Id, user.ActiveEntityId!.Value, id }) Assert.Contains(value.ToString(), sql);
        foreach (var field in new[] { "`OwnerId`", "`Archived`", "`ActorUserId`", "`ActorKind`", "`Matches`", "NOT EXISTS" }) Assert.Contains(field, sql);
        Assert.DoesNotContain("`UserNotifications`", sql); Assert.DoesNotContain("`Messages`", sql);
        Assert.DoesNotContain("`Description`", sql); Assert.DoesNotContain("`ImagesJson`", sql);
        var seen = db.Model.FindEntityType(typeof(Decision))!.FindProperty(nameof(Decision.RecipientSeenAt))!;
        Assert.Equal(typeof(DateTime?), seen.ClrType); Assert.True(seen.IsNullable); Assert.Null(new Decision().RecipientSeenAt);
    }

    [Fact]
    public void OpaqueCursorsBindListOwnerAndActiveProfileAndValidateTimeAndPrecision()
    {
        var now = new DateTime(2026, 12, 13, 12, 0, 0, DateTimeKind.Utc).AddTicks(19);
        var owner = Guid.NewGuid(); var profile = Guid.NewGuid(); var id = Guid.NewGuid();
        var first = ListingPageCursor.Read(null, "matches", owner, "property", profile, now);
        Assert.Equal(0, first.Snapshot.Ticks % 10);
        var value = first.Encode(first.Snapshot.AddMinutes(-1), id);
        var cursor = ListingPageCursor.Read(value, "matches", owner, "property", profile, now.AddSeconds(1));
        Assert.Equal(first.Snapshot, cursor.Snapshot); Assert.Equal(id, cursor.Last);
        Assert.Equal(409, Assert.Throws<ApiException>(() => ListingPageCursor.Read(value, "incoming", owner, "property", profile, now)).Status);
        Assert.Equal(409, Assert.Throws<ApiException>(() => ListingPageCursor.Read(value, "matches", Guid.NewGuid(), "property", profile, now)).Status);
        Assert.Equal(409, Assert.Throws<ApiException>(() => ListingPageCursor.Read(value, "matches", owner, "property", Guid.NewGuid(), now)).Status);
        foreach (var invalid in new[] { "", "bad!", new string('a', 769) })
            Assert.Equal(400, Assert.Throws<ApiException>(() => ListingPageCursor.Read(invalid, "matches", owner, "property", profile, now)).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => ListingPageCursor.Read(value, "matches", owner, "property", profile, now.AddDays(1).AddSeconds(1))).Status);
        var future = (first with { Snapshot = first.Snapshot.AddMinutes(1) }).Encode(first.Snapshot, id);
        Assert.Equal(400, Assert.Throws<ApiException>(() => ListingPageCursor.Read(future, "matches", owner, "property", profile, now)).Status);
    }

    [Fact]
    public void MatchKeysetUsesTheSameGuidAndCreationOrderBeforeItsSqlLimit()
    {
        using var db = Context();
        var at = new DateTime(2026, 12, 13, 12, 0, 0, DateTimeKind.Utc); var profile = Guid.NewGuid(); var last = Guid.NewGuid();
        var cursor = new ListingPageCursor(1, "matches", Guid.NewGuid(), "property", profile, at, at.AddMinutes(-1), last);
        var sql = MatchViews.After(db.Matches.Where(row => row.PropertyId == profile && row.CreatedAt <= at), cursor)
            .OrderByDescending(row => row.CreatedAt).ThenByDescending(row => row.Id).Select(row => row.Id).Take(50).ToQueryString();
        Assert.Contains(profile.ToString(), sql); Assert.Contains(last.ToString(), sql);
        Assert.Contains("ORDER BY", sql); Assert.Contains("`CreatedAt` DESC", sql); Assert.Contains("`Id` DESC", sql); Assert.Contains("LIMIT 50", sql);
        Assert.DoesNotContain("`Messages`", sql); Assert.DoesNotContain("`Properties`", sql); Assert.DoesNotContain("`SearchRequests`", sql);
    }
}
