using Otthonra.Api;
using Xunit;
namespace Otthonra.Tests;
public sealed class DecisionLifecycleTests
{
    private static readonly DateTime Now = new(2030, 1, 15, 12, 0, 0, DateTimeKind.Utc);
    private static Decision Row(bool liked, DateTime at) => new() { Liked = liked, CreatedAt = at };

    [Fact]
    public void ReconsiderationUsesTheRequestDeadlineRatherThanTheOlderRejection()
    {
        var rejected = Row(false, Now.AddDays(-40)); var incoming = Row(true, Now.AddDays(-13));
        DecisionLifecycle.ValidateChange(rejected, incoming, "accept", Now);
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(rejected, incoming, "release", Now));
        Assert.False(rejected.Liked); Assert.Null(rejected.RetiredAt);
    }

    [Fact]
    public void ExactDeadlineAllowsReleaseAndResendButNoLongerReconsideration()
    {
        var rejected = Row(false, Now.AddDays(-3)); var incoming = Row(true, Now.AddDays(-14));
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(rejected, incoming, "accept", Now));
        DecisionLifecycle.ValidateChange(rejected, incoming, "release", Now);
        DecisionLifecycle.ValidateChange(incoming, null, "resend", Now);
    }

    [Fact]
    public void RejectedSenderMustWaitForTheRecipientToReleaseTheRejection()
    {
        var request = Row(true, Now.AddDays(-30));
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(request, Row(false, Now.AddDays(-1)), "resend", Now));
        DecisionLifecycle.ValidateChange(request, null, "resend", Now);
        Assert.Equal(Now.AddDays(-30), request.CreatedAt);
    }

    [Fact]
    public void DiscoveryRejectionWithoutAnIncomingRequestCanBeReleasedImmediately()
    {
        var source = Row(false, Now); DecisionLifecycle.ValidateChange(source, null, "release", Now);
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(source, null, "accept", Now));
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(source, null, "resend", Now));
    }

    [Fact]
    public void ExplicitReconsiderationCreatesInterestFromAnyCurrentNegativeJudgment()
    {
        var source = Row(false, Now.AddDays(-40));
        foreach (var opposite in new Decision?[] { null, Row(false, Now.AddDays(-2)), Row(true, Now.AddDays(-2)), Row(true, Now.AddDays(-20)) })
            DecisionLifecycle.ValidateChange(source, opposite, "reconsider", Now);
        Assert.False(source.Liked); Assert.Null(source.RetiredAt);
        Assert.Equal(Now.AddDays(-40), source.CreatedAt);
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(Row(true, Now.AddDays(-20)), null, "reconsider", Now));
    }

    [Fact]
    public void RetiredVersionsCannotBeChangedAgain()
    {
        var source = Row(false, Now.AddDays(-1)); source.RetiredAt = Now;
        foreach (var action in new[] { "accept", "release", "resend", "reconsider" })
            Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(source, Row(true, Now.AddDays(-1)), action, Now));
    }
    [Theory]
    [InlineData("search", true)]
    [InlineData("search", false)]
    [InlineData("property", true)]
    [InlineData("property", false)]
    public void EmailReplyRequiresTheExactCurrentIncomingRequestForEitherAnswer(string actorKind, bool liked)
    {
        var counterpartId = Guid.NewGuid(); var propertyId = Guid.NewGuid(); var searchId = Guid.NewGuid();
        var incoming = new Decision { ActorKind = actorKind == "search" ? "property" : "search", ActorUserId = counterpartId,
            PropertyId = propertyId, SearchRequestId = searchId, Liked = true, CreatedAt = Now.AddDays(-1) };
        var input = new DecisionInput(propertyId, searchId, liked, ExpectedIncomingDecisionId: incoming.Id);
        DecisionLifecycle.ValidateExpectedIncoming(input, null, incoming, actorKind, counterpartId, Now);
        Assert.Null(incoming.RetiredAt); Assert.True(incoming.Liked); Assert.Equal(Now.AddDays(-1), incoming.CreatedAt);
    }
    [Theory]
    [InlineData("missing")]
    [InlineData("empty")]
    [InlineData("replaced")]
    [InlineData("owner")]
    [InlineData("kind")]
    [InlineData("property")]
    [InlineData("search")]
    [InlineData("not-liked")]
    [InlineData("retired")]
    [InlineData("answered")]
    public void EmailReplyRejectsStaleWrongPairOrAlreadyAnsweredSources(string mismatch)
    {
        var counterpartId = Guid.NewGuid(); var propertyId = Guid.NewGuid(); var searchId = Guid.NewGuid();
        Decision? incoming = new() { ActorKind = "property", ActorUserId = counterpartId, PropertyId = propertyId,
            SearchRequestId = searchId, Liked = true, CreatedAt = Now.AddDays(-1) };
        var input = new DecisionInput(propertyId, searchId, true, ExpectedIncomingDecisionId: incoming.Id);
        Decision? prior = null;
        if (mismatch == "missing") incoming = null;
        else if (mismatch == "empty") input = input with { ExpectedIncomingDecisionId = Guid.Empty };
        else if (mismatch == "replaced") incoming.Id = Guid.NewGuid();
        else if (mismatch == "owner") incoming.ActorUserId = Guid.NewGuid();
        else if (mismatch == "kind") incoming.ActorKind = "search";
        else if (mismatch == "property") incoming.PropertyId = Guid.NewGuid();
        else if (mismatch == "search") incoming.SearchRequestId = Guid.NewGuid();
        else if (mismatch == "not-liked") incoming.Liked = false;
        else if (mismatch == "retired") incoming.RetiredAt = Now.AddSeconds(-1);
        else prior = Row(false, Now.AddMinutes(-1));
        var error = Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateExpectedIncoming(input, prior, incoming, "search", counterpartId, Now));
        Assert.Equal(409, error.Status); Assert.Equal("incoming_request_unavailable", error.Code);
    }
    [Fact]
    public void EmailReplyDeadlineRejectsAtTheExactExpiryBeforeItCanBecomeANewInterest()
    {
        var counterpartId = Guid.NewGuid();
        var incoming = new Decision { ActorKind = "property", ActorUserId = counterpartId, PropertyId = Guid.NewGuid(),
            SearchRequestId = Guid.NewGuid(), Liked = true, CreatedAt = Now.AddDays(-LikeRefundPolicy.ResponseDays) };
        var input = new DecisionInput(incoming.PropertyId, incoming.SearchRequestId, true, ExpectedIncomingDecisionId: incoming.Id);
        DecisionLifecycle.ValidateExpectedIncoming(input, null, incoming, "search", counterpartId, Now.AddTicks(-1));
        var error = Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateExpectedIncoming(input, null, incoming, "search", counterpartId, Now));
        Assert.Equal(409, error.Status); Assert.Equal("incoming_request_unavailable", error.Code);
        Assert.Null(incoming.RetiredAt); Assert.Equal(Now, LikeRefundPolicy.Deadline(incoming));
    }
    [Fact]
    public void OrdinaryDiscoveryWithoutAnExpectedIncomingSourceKeepsItsExistingDecisionSemantics()
    {
        var input = new DecisionInput(Guid.NewGuid(), Guid.NewGuid(), true);
        Assert.Null(input.ExpectedIncomingDecisionId);
        DecisionLifecycle.ValidateExpectedIncoming(input, null, null, "search", Guid.NewGuid(), Now);
        DecisionLifecycle.ValidateExpectedIncoming(input, Row(false, Now.AddDays(-1)), Row(true, Now.AddDays(-30)), "search", Guid.NewGuid(), Now);
        var oldBody = System.Text.Json.JsonSerializer.Serialize(new { propertyId = input.PropertyId, searchRequestId = input.SearchRequestId, liked = false });
        var parsed = System.Text.Json.JsonSerializer.Deserialize<DecisionInput>(oldBody, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!;
        Assert.Null(parsed.ExpectedIncomingDecisionId); Assert.Null(parsed.ListingKey); Assert.False(parsed.Liked);
    }
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void RejectedReviewUsesTheSameRankKeysetWithoutOffsetsOrHistoricalRows(bool buyer)
    {
        var user = new User { ActiveKind = buyer ? "search" : "property" };
        var property = buyer ? null : new Property { OwnerId = user.Id, LocationId = "area:Debrecen", City = "Debrecen", Type = "Lakás" };
        var search = buyer ? new SearchRequest { OwnerId = user.Id, LocationIdsJson = "[\"area:Debrecen\"]", Type = "Lakás" } : null;
        var after = new RecommendationSql.ReviewAfter(Now, true, 100, true, 42m, 60, Guid.NewGuid(), Guid.NewGuid());
        var query = RecommendationSql.Build(user, property, search, reviewRejected: true, reviewAfter: after, reviewSnapshot: Now);
        Assert.Contains("d.`RetiredAt` IS NULL", query.Text);
        Assert.Contains("d.`Liked`=0", query.Text);
        Assert.Contains("d.`CreatedAt`<=@reviewSnapshot", query.Text);
        Assert.Contains(buyer ? "ValueForMoney<@reviewValue" : "Specificity<@reviewSpecificity", query.Text);
        Assert.Contains("PropertyId>@reviewProperty", query.Text);
        Assert.DoesNotContain("OFFSET", query.Text);
        Assert.Equal(Now, query.Parameters["reviewSnapshot"]);
    }

    [Fact]
    public void AlertCandidateRestrictionPrecedesRankingAndIncludesExactAndPartial()
    {
        var user = new User { ActiveKind = "search" };
        var search = new SearchRequest { OwnerId = user.Id, LocationIdsJson = "[\"area:Debrecen\"]", Type = "Lakás" };
        var query = RecommendationSql.Build(user, search: search, exact: false,
            candidateIds: [Guid.NewGuid()], allEligible: true);
        Assert.Contains("FROM distances WHERE 1=1", query.Text);
        Assert.Contains("JSON_TABLE(@candidateIds", query.Text);
        Assert.Contains("CONVERT(ids.id USING ascii) COLLATE ascii_general_ci", query.Text);
        Assert.DoesNotContain("SELECT ids.id COLLATE ascii_general_ci", query.Text);
        Assert.Contains("LIMIT 500", query.Text);
        Assert.True(query.Text.IndexOf("JSON_TABLE(@candidateIds", StringComparison.Ordinal)
            < query.Text.IndexOf("ranked AS", StringComparison.Ordinal));
    }
}
