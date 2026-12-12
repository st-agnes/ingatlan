using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class InteractionTests
{
    private static JsonElement Field(JsonElement item, string name) =>
        item.EnumerateObject().Single(value => value.Name.Equals(name, StringComparison.OrdinalIgnoreCase)).Value;

    [Theory]
    [InlineData("private", "private", true)]
    [InlineData("agent", "private", true)]
    [InlineData("private", "agent", true)]
    [InlineData("agent", "agent", false)]
    [InlineData(null, "agent", true)]
    [InlineData("agent", null, true)]
    public void AgentPairRestrictionIsSymmetricAndPreservesLegacyPrivateAccounts(string? first, string? second, bool allowed)
    {
        Assert.Equal(allowed, AccountTypes.CanInteract(first, second));
        Assert.Equal(allowed, AccountTypes.CanInteract(second, first));
    }

    [Theory]
    [InlineData(null, "suspected_agent")]
    [InlineData("suspected_agent", "suspected_agent")]
    [InlineData(" MISLEADING_CONTENT ", "misleading_content")]
    [InlineData("other_violation", "other_violation")]
    [InlineData("no_longer_current", "no_longer_current")]
    [InlineData("duplicate_listing", "duplicate_listing")]
    [InlineData(" DUPLICATE_LISTING ", "duplicate_listing")]
    public void ReportReasonsAreCanonicalAndOldClientsRetainTheirOriginalMeaning(string? value, string expected)
    {
        Assert.Equal(expected, ReportReasons.Normalize(value));
        Assert.Null(new ReportInput("property", Guid.NewGuid()).Reason);
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    [InlineData("unknown")]
    public void ExplicitlyEmptyOrUnknownReportReasonCannotBeStored(string value)
        => Assert.Equal(400, Assert.Throws<ApiException>(() => ReportReasons.Normalize(value)).Status);

    [Theory]
    [InlineData("private", "suspected_agent", true)]
    [InlineData("agent", "suspected_agent", false)]
    [InlineData("private", "misleading_content", true)]
    [InlineData("agent", "misleading_content", true)]
    [InlineData("private", "other_violation", true)]
    [InlineData("agent", "other_violation", true)]
    [InlineData("private", "no_longer_current", true)]
    [InlineData("agent", "no_longer_current", true)]
    [InlineData("private", "duplicate_listing", true)]
    [InlineData("agent", "duplicate_listing", true)]
    public void GeneralReportsAllowEveryForeignOwnerButSuspectedAgentRequiresAPrivateOwner(string ownerType, string reason, bool allowed)
    {
        var reporter = Guid.NewGuid(); var owner = Guid.NewGuid();
        if (allowed) AccountTypes.ValidateReportTarget(reporter, owner, ownerType, reason);
        else Assert.Equal(400, Assert.Throws<ApiException>(() => AccountTypes.ValidateReportTarget(reporter, owner, ownerType, reason)).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => AccountTypes.ValidateReportTarget(owner, owner, ownerType, reason)).Status);
    }

    [Fact]
    public void ReportReceiptsExposeTheChosenReasonAndSourceWithoutAuditTimestampsOrContacts()
    {
        var report = new UserReport {
            ReporterId = Guid.NewGuid(), ReportedUserId = Guid.NewGuid(), EntityKind = "search",
            EntityId = Guid.NewGuid(), Reason = ReportReasons.MisleadingContent
        };
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(new ReportReceipt(report.Id, true,
            report.ReportedUserId, false, report.EntityKind, report.EntityId, report.Reason)));
        var dto = document.RootElement;
        Assert.Equal(report.EntityId, Field(dto, "entityId").GetGuid());
        Assert.Equal("search", Field(dto, "entityKind").GetString());
        Assert.Equal("misleading_content", Field(dto, "reason").GetString());
        Assert.Equal(DateTimeKind.Utc, report.CreatedAt.Kind);
        Assert.DoesNotContain(dto.EnumerateObject(), item => new[] { "createdAt", "reporterId", "email", "phone" }.Contains(item.Name, StringComparer.OrdinalIgnoreCase));
    }

    [Theory]
    [InlineData(null, null, 0, 50)]
    [InlineData(0, 1, 0, 1)]
    [InlineData(1_000_000, 100, 1_000_000, 100)]
    public void IncomingLikesUseBoundedPagination(int? offset, int? limit, int expectedOffset, int expectedLimit)
        => Assert.Equal((expectedOffset, expectedLimit), IncomingLikes.Page(offset, limit));

    [Theory]
    [InlineData(-1, 50)]
    [InlineData(1_000_001, 50)]
    [InlineData(0, 0)]
    [InlineData(0, 101)]
    public void InvalidIncomingPaginationIsRejectedBeforeAQuery(int offset, int limit)
        => Assert.Equal(400, Assert.Throws<ApiException>(() => IncomingLikes.Page(offset, limit)).Status);

    [Theory]
    [InlineData(null, false)]
    [InlineData("liked", true)]
    [InlineData("passed", false)]
    public void IncomingLikeDtoPreservesJudgmentAndCompatibilityWithoutUnlockingContact(string? decision, bool compatible)
    {
        var property = new Property { OwnerId = Guid.NewGuid(), Rooms = 3m, Address = "Private street 12" };
        var search = new SearchRequest { OwnerId = Guid.NewGuid() };
        var item = new IncomingLikeItem(Dto.Property(property, ownerAccountType: AccountTypes.Agent), Dto.Search(search),
            property.Id, search.Id, compatible ? 97 : 0, compatible ? ["Megfelelő elhelyezkedés"] : [],
            true, DateTime.UtcNow, decision, null, compatible);
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(item));
        var dto = document.RootElement;
        Assert.Equal(compatible, Field(dto, "compatible").GetBoolean());
        Assert.Equal(decision, Field(dto, "myDecision").ValueKind == JsonValueKind.Null ? null : Field(dto, "myDecision").GetString());
        Assert.Equal(JsonValueKind.Null, Field(dto, "matchId").ValueKind);
        Assert.Equal("", Field(Field(dto, "property"), "address").GetString());
        Assert.Equal("agent", Field(Field(dto, "property"), "ownerAccountType").GetString());
        Assert.DoesNotContain(dto.EnumerateObject(), field => new[] { "contact", "phone", "email" }.Contains(field.Name, StringComparer.OrdinalIgnoreCase));
        Assert.DoesNotContain(Field(dto, "searchRequest").EnumerateObject(), field => new[] { "contact", "phone", "email" }.Contains(field.Name, StringComparer.OrdinalIgnoreCase));
    }

    [Fact]
    public void ReportUniquenessTracksReporterSourceAndReasonWhilePreservingTheOriginalAuditColumns()
    {
        var options = new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options;
        using var db = new AppDb(options);
        var report = db.Model.FindEntityType(typeof(UserReport))!;
        var index = Assert.Single(report.GetIndexes(), item => item.IsUnique);
        Assert.Equal(new[] { "ReporterId", "EntityKind", "EntityId", "Reason" }, index.Properties.Select(property => property.Name));
        Assert.NotNull(report.FindProperty("ReportedUserId"));
        Assert.NotNull(report.FindProperty("CreatedAt"));
        Assert.Equal(2, report.GetForeignKeys().Count());
        Assert.Contains("UNIQUE INDEX `IX_UserReports_ReporterId_EntityKind_EntityId_Reason`", db.Database.GenerateCreateScript());
        Assert.Equal("20261107-interactions-and-report-reasons", SchemaUpgrade.InteractionsAndReportReasonsVersion);
    }

    [Fact]
    public void MessageReadAcknowledgementsRequireExplicitBoundedDisplayedIds()
    {
        var id = Guid.NewGuid();
        Assert.Equal(new[] { id }, ConversationMessages.DisplayedIds([id, id]));
        Assert.Empty(ConversationMessages.DisplayedIds([]));
        foreach (var invalid in new Guid[]?[] { null, [Guid.Empty], Enumerable.Repeat(id, 501).ToArray() })
            Assert.Equal(400, Assert.Throws<ApiException>(() => ConversationMessages.DisplayedIds(invalid)).Status);
        Assert.Equal(500, ConversationMessages.DisplayedIds(Enumerable.Range(0, 500).Select(_ => Guid.NewGuid()).ToArray()).Length);
    }

    [Fact]
    public void DisplayedReceiptExcludesOwnMessagesOtherConversationsAndConcurrentArrivalsAndKeepsFirstRead()
    {
        var recipient = Guid.NewGuid(); var sender = Guid.NewGuid(); var match = Guid.NewGuid();
        var at = new DateTime(2026, 12, 12, 12, 0, 0, DateTimeKind.Utc);
        var shown = new Message { MatchId = match, SenderId = sender, CreatedAt = at };
        var own = new Message { MatchId = match, SenderId = recipient, CreatedAt = at };
        var previousRead = new Message { MatchId = match, SenderId = sender, ReadAt = at.AddMinutes(-1) };
        var otherConversation = new Message { MatchId = Guid.NewGuid(), SenderId = sender };
        // A new message may have the same timestamp as one in the displayed
        // snapshot. Exact IDs, rather than a time cutoff, keep it unread.
        var concurrent = new Message { MatchId = match, SenderId = sender, CreatedAt = at };
        var messages = new[] { shown, own, previousRead, otherConversation, concurrent }.AsQueryable();
        var displayedIds = new[] { shown.Id, own.Id, previousRead.Id, otherConversation.Id, Guid.NewGuid() };
        var readAt = at.AddSeconds(1);
        var selected = ConversationMessages.DisplayedUnread(messages, match, recipient, displayedIds).ToArray();
        Assert.Equal(new[] { shown }, selected);
        foreach (var message in selected) message.ReadAt = readAt;
        Assert.Empty(ConversationMessages.DisplayedUnread(messages, match, recipient, displayedIds));
        Assert.Equal(readAt, shown.ReadAt); Assert.Equal(at.AddMinutes(-1), previousRead.ReadAt);
        Assert.Null(own.ReadAt); Assert.Null(otherConversation.ReadAt); Assert.Null(concurrent.ReadAt);
        Assert.Equal(new[] { concurrent }, ConversationMessages.Unread(messages, match, recipient).ToArray());
        Assert.Equal(new[] { own }, ConversationMessages.Unread(messages, match, sender).ToArray());
        Assert.Equal(new[] { concurrent }, ConversationMessages.UnreadInMatches(messages, [match], recipient).ToArray());
    }

    [Fact]
    public void ConversationReadQueriesStayInSqlAndUseAccountWideOwnershipWithoutNotificationReads()
    {
        var options = new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options;
        using var db = new AppDb(options);
        var user = Guid.NewGuid(); var match = Guid.NewGuid();
        var ownedSql = ConversationMessages.OwnedMatches(db, user).Where(row => row.Id == match).Select(row => row.Id).ToQueryString();
        Assert.Contains("`Properties`", ownedSql); Assert.Contains("`SearchRequests`", ownedSql);
        Assert.Contains("`OwnerId`", ownedSql); Assert.Contains(" OR ", ownedSql);
        Assert.DoesNotContain("`Archived`", ownedSql); Assert.DoesNotContain("`ActiveEntityId`", ownedSql);
        var selectedSql = ConversationMessages.DisplayedUnread(db.Messages, match, user, [Guid.NewGuid()]).Select(row => row.Id).ToQueryString();
        Assert.Contains("`MatchId`", selectedSql); Assert.Contains("`SenderId` <>", selectedSql);
        Assert.Contains("`ReadAt` IS NULL", selectedSql); Assert.DoesNotContain("`CreatedAt`", selectedSql);
        Assert.DoesNotContain("UserNotifications", selectedSql);
        var countsSql = ConversationMessages.UnreadInMatches(db.Messages, [match], user)
            .GroupBy(row => row.MatchId).Select(group => new { group.Key, Count = group.Count() }).ToQueryString();
        Assert.Contains("COUNT(*)", countsSql); Assert.Contains("GROUP BY", countsSql);
        Assert.DoesNotContain("`Text`", countsSql); Assert.DoesNotContain("UserNotifications", countsSql);
    }
}
