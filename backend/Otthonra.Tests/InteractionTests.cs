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
    [InlineData(true)]
    [InlineData(false)]
    public void ThinDecisionMatchesShareInboxPrivacyAndMarkHistoryAsIncomplete(bool sellerPerspective)
    {
        var seller = new User { FirstName = "Anna", LastName = "Nagy", Email = "seller@example.test", Phone = "+36301234567" };
        var buyer = new User { FirstName = "Péter", LastName = "Kiss", Email = "buyer@example.test", Phone = "+36201234567" };
        var property = new Property { OwnerId = seller.Id, Title = "Egyeztetett lakás", City = "Debrecen", LocationId = "city:Debrecen",
            Type = "Lakás", Price = 75_000_000, Area = 65, Rooms = 3, Street = "Titkos utca", HouseNumber = "12",
            Address = "Titkos utca 12", HideStreet = true, HideHouseNumber = true, Latitude = 47.5312345, Longitude = 21.6212345 };
        var search = new SearchRequest { OwnerId = buyer.Id, Title = "Saját keresés", City = "Debrecen",
            LocationIdsJson = "[\"city:Debrecen\"]", Type = "Lakás", MaxPrice = 80_000_000, PublicMaxPrice = 70_000_000 };
        var match = new Match { PropertyId = property.Id, SearchRequestId = search.Id,
            SellerSeenAt = DateTime.UtcNow.AddMinutes(-2), BuyerSeenAt = DateTime.UtcNow.AddMinutes(-1) };
        var viewer = sellerPerspective ? seller : buyer; var partner = sellerPerspective ? buyer : seller;
        var evaluation = MatchingRanking.Evaluate(property, MatchingRanking.Prepare(search, sellerPerspective));
        var contact = new ListingConnectionContact(partner.Id, partner.Name, partner.Email, partner.Phone, partner.AccountType);
        var sellerSummary = new PublicOwnerSummary(seller.AccountType, seller.FirstName);
        var buyerSummary = new PublicOwnerSummary(buyer.AccountType, buyer.FirstName);
        JsonElement Serialize(object value) => JsonSerializer.SerializeToElement(value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var receipt = Serialize(Dto.Match(match, property, search, viewer.Id, contact, sellerSummary, buyerSummary, evaluation, 3));
        Assert.False(receipt.GetProperty("messagesIncluded").GetBoolean());
        Assert.Empty(receipt.GetProperty("messages").EnumerateArray()); Assert.Equal(3, receipt.GetProperty("unread").GetInt32());
        Assert.Equal(partner.Id, receipt.GetProperty("contact").GetProperty("id").GetGuid());
        Assert.Equal(partner.Email, receipt.GetProperty("contact").GetProperty("email").GetString());
        Assert.Equal(partner.Phone, receipt.GetProperty("contact").GetProperty("phone").GetString());
        Assert.Equal(evaluation.Score, receipt.GetProperty("score").GetInt32());
        Assert.Equal(!sellerPerspective, receipt.GetProperty("isExact").GetBoolean());
        Assert.Equal(sellerPerspective ? match.SellerSeenAt : match.BuyerSeenAt, receipt.GetProperty("seenAt").GetDateTime());
        var shownProperty = receipt.GetProperty("property"); var shownSearch = receipt.GetProperty("searchRequest");
        Assert.Equal(sellerPerspective ? 70_000_000 : 80_000_000, shownSearch.GetProperty("maxPrice").GetDecimal());
        Assert.Equal(!sellerPerspective, shownSearch.TryGetProperty("publicMaxPrice", out _));
        Assert.Equal(sellerPerspective ? "Titkos utca 12" : "", shownProperty.GetProperty("address").GetString());
        Assert.Equal(sellerPerspective ? JsonValueKind.Object : JsonValueKind.Null, shownProperty.GetProperty("addressDetails").ValueKind);
        Assert.Equal("", shownProperty.GetProperty("street").GetString()); Assert.Equal("", shownProperty.GetProperty("houseNumber").GetString());
        var message = new Message { MatchId = match.Id, SenderId = partner.Id, Text = "Csak a beszélgetésben látható" };
        var full = Serialize(Dto.Match(match, property, search, viewer.Id, contact, sellerSummary, buyerSummary, evaluation, 3, [message]));
        Assert.True(full.GetProperty("messagesIncluded").GetBoolean());
        Assert.Equal(message.Text, Assert.Single(full.GetProperty("messages").EnumerateArray()).GetProperty("text").GetString());
        Assert.Equal(receipt.GetProperty("property").GetRawText(), full.GetProperty("property").GetRawText());
        Assert.Equal(receipt.GetProperty("searchRequest").GetRawText(), full.GetProperty("searchRequest").GetRawText());
        Assert.False(receipt.TryGetProperty("lastMessage", out _)); Assert.False(full.TryGetProperty("lastMessage", out _));
        var preview = Serialize(Dto.Match(match, property, search, viewer.Id, contact, sellerSummary, buyerSummary, evaluation, 3,
            includeLastMessage: true, lastMessage: message));
        Assert.False(preview.GetProperty("messagesIncluded").GetBoolean()); Assert.Empty(preview.GetProperty("messages").EnumerateArray());
        Assert.Equal(message.Text, preview.GetProperty("lastMessage").GetProperty("text").GetString());
        var emptyPreview = Serialize(Dto.Match(match, property, search, viewer.Id, contact, sellerSummary, buyerSummary, evaluation, 0, includeLastMessage: true));
        Assert.Equal(JsonValueKind.Null, emptyPreview.GetProperty("lastMessage").ValueKind);
    }

    [Fact]
    public void MatchProjectionRejectsAnUnrelatedViewerPairOrContact()
    {
        var seller = new User { FirstName = "Anna" }; var buyer = new User { FirstName = "Péter" };
        var property = new Property { OwnerId = seller.Id }; var search = new SearchRequest { OwnerId = buyer.Id };
        var match = new Match { PropertyId = property.Id, SearchRequestId = search.Id };
        var contact = new ListingConnectionContact(buyer.Id, buyer.Name, "buyer@example.test", "+36201234567", buyer.AccountType);
        var owner = new PublicOwnerSummary(AccountTypes.Private, "Anna"); var evaluation = new MatchEvaluation(true, true, 100, []);
        Assert.Equal(403, Assert.Throws<ApiException>(() => Dto.Match(match, property, search, Guid.NewGuid(), contact, owner, owner, evaluation, 0)).Status);
        Assert.Equal(403, Assert.Throws<ApiException>(() => Dto.Match(match, property, search, seller.Id, contact with { Id = Guid.NewGuid() }, owner, owner, evaluation, 0)).Status);
        Assert.Equal(403, Assert.Throws<ApiException>(() => Dto.Match(new Match { PropertyId = property.Id, SearchRequestId = Guid.NewGuid() }, property, search, seller.Id, contact, owner, owner, evaluation, 0)).Status);
        var foreignMessage = new Message { MatchId = Guid.NewGuid(), Text = "Másik beszélgetés titkos szövege" };
        Assert.Equal(403, Assert.Throws<ApiException>(() => Dto.Match(match, property, search, seller.Id, contact, owner, owner, evaluation, 0, [foreignMessage])).Status);
        Assert.Equal(403, Assert.Throws<ApiException>(() => Dto.Match(match, property, search, seller.Id, contact, owner, owner, evaluation, 0, includeLastMessage: true, lastMessage: foreignMessage)).Status);
    }

    [Fact]
    public void TargetedDecisionActivityOmitsUnchangedCategoriesAndRetainsAuthoritativeZero()
    {
        var id = Guid.NewGuid(); var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var incoming = JsonSerializer.SerializeToElement(new DecisionActivityReceipt("property", id, PendingIncomingLikeCount: 0), options);
        Assert.Equal(id, incoming.GetProperty("id").GetGuid()); Assert.Equal("property", incoming.GetProperty("kind").GetString());
        Assert.Equal(0, incoming.GetProperty("pendingIncomingLikeCount").GetInt32());
        Assert.False(incoming.TryGetProperty("unseenMatchCount", out _)); Assert.False(incoming.TryGetProperty("unreadMessageCount", out _));
        var mutual = JsonSerializer.SerializeToElement(new DecisionActivityReceipt("search", id, 4, 9), options);
        Assert.Equal(4, mutual.GetProperty("pendingIncomingLikeCount").GetInt32()); Assert.Equal(9, mutual.GetProperty("unseenMatchCount").GetInt32());
        Assert.Equal(4, mutual.EnumerateObject().Count());
        var counts = JsonSerializer.SerializeToElement(new DecisionActivityReceipt("search", id,
            UnseenIncomingLikeCount: 0, TotalMatchCount: 6), options);
        Assert.Equal(0, counts.GetProperty("unseenIncomingLikeCount").GetInt32());
        Assert.Equal(6, counts.GetProperty("totalMatchCount").GetInt32());
        Assert.False(counts.TryGetProperty("pendingIncomingLikeCount", out _));
        Assert.False(counts.TryGetProperty("unreadMessageCount", out _));
        var summary = JsonSerializer.SerializeToElement(new NotificationSummaryReceipt(8, 3, null), options);
        Assert.Equal(8, summary.GetProperty("unreadCount").GetInt32()); Assert.Equal(3, summary.GetProperty("newCount").GetInt32());
        Assert.Equal(JsonValueKind.Null, summary.GetProperty("visitedAt").ValueKind); Assert.Equal(3, summary.EnumerateObject().Count());
    }

    [Fact]
    public void LatestConversationPreviewsUsePartitionedTopOneSqlAndDeterministicTimestampTies()
    {
        var options = new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options;
        using var db = new AppDb(options); var selected = Guid.NewGuid(); var foreign = Guid.NewGuid();
        var sql = ConversationMessages.LatestInMatches(db.Messages.AsNoTracking(), [selected]).ToQueryString();
        Assert.Contains("ROW_NUMBER()", sql); Assert.Contains("PARTITION BY", sql); Assert.Contains("`MatchId`", sql);
        Assert.Contains("`CreatedAt` DESC", sql); Assert.Contains("`Id` DESC", sql); Assert.Contains(selected.ToString(), sql);
        Assert.DoesNotContain("UserNotifications", sql);
        var at = new DateTime(2026, 12, 13, 12, 0, 0, DateTimeKind.Utc);
        var low = new Message { Id = Guid.Parse("11111111-1111-1111-1111-111111111111"), MatchId = selected, CreatedAt = at, Text = "Azonos időpont, kisebb azonosító" };
        var high = new Message { Id = Guid.Parse("99999999-9999-9999-9999-999999999999"), MatchId = selected, CreatedAt = at, Text = "Azonos időpont, nagyobb azonosító" };
        var outsider = new Message { MatchId = foreign, CreatedAt = at.AddDays(1), Text = "Nem a kiválasztott chat" };
        var older = new Message { MatchId = selected, CreatedAt = at.AddSeconds(-1), Text = "Régebbi" };
        Assert.Same(high, Assert.Single(ConversationMessages.LatestInMatches(new[] { high, outsider, older, low }.AsQueryable(), [selected])));
    }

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
