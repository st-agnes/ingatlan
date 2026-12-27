using System.Text.Json;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

[Collection(HostedFixturePlanCollection.Name)]
public class TestActivitySeedTests
{
    private static readonly Lazy<TestDataPlan> Built = new(() => TestDataSeed.BuildPlan(TestDataSeed.LoadCatalog()));
    private static TestDataPlan Plan => Built.Value;
    private static readonly DateTime Now = new(2026, 11, 26, 12, 0, 0, DateTimeKind.Utc);
    private static bool AlreadyConnected(Decision decision)
    {
        var property = Plan.Properties.Single(item => item.Id == decision.PropertyId);
        var search = Plan.Searches.Single(item => item.Id == decision.SearchRequestId);
        return PublicListingConnections.PairMatches(Plan.Matches.AsQueryable(), Plan.Properties.AsQueryable(), Plan.Searches.AsQueryable(),
            property.Id, search.Id, property.OwnerId, search.OwnerId).Any();
    }

    [Fact]
    public void PreparedDecisionsAndMatchesHaveRealisticDistinctViewerHistory()
    {
        var properties = Plan.Properties.ToDictionary(item => item.Id);
        var searches = Plan.Searches.ToDictionary(item => item.Id);
        var propertyViews = Plan.PropertyImpressions.ToDictionary(item => (item.PropertyId, item.ViewerUserId));
        var searchViews = Plan.SearchImpressions.ToDictionary(item => (item.SearchRequestId, item.ViewerUserId));
        Assert.Equal(Plan.Decisions.Where(item => item.ActorKind == "search")
            .Select(item => (item.PropertyId, item.ActorUserId)).Distinct().Count(), propertyViews.Count);
        Assert.Equal(Plan.Decisions.Where(item => item.ActorKind == "property")
            .Select(item => (item.SearchRequestId, item.ActorUserId)).Distinct().Count(), searchViews.Count);
        foreach (var decision in Plan.Decisions)
        {
            if (decision.ActorKind == "search")
            {
                var view = propertyViews[(decision.PropertyId, decision.ActorUserId)];
                Assert.Equal(decision.ActorUserId, searches[view.SearchRequestId].OwnerId);
                Assert.True(view.CreatedAt < decision.CreatedAt);
            }
            else
            {
                var view = searchViews[(decision.SearchRequestId, decision.ActorUserId)];
                Assert.Equal(decision.ActorUserId, properties[view.PropertyId].OwnerId);
                Assert.True(view.CreatedAt < decision.CreatedAt);
            }
        }
        foreach (var match in Plan.Matches)
        {
            Assert.True(propertyViews[(match.PropertyId, searches[match.SearchRequestId].OwnerId)].CreatedAt < match.CreatedAt);
            Assert.True(searchViews[(match.SearchRequestId, properties[match.PropertyId].OwnerId)].CreatedAt < match.CreatedAt);
        }
        foreach (var email in new[] { "aktivitas-kereso@otthonra.local", "aktivitas-elado@otthonra.local" })
        {
            var user = Plan.Users.Single(item => item.Email == email);
            var viewers = user.ActiveKind == "search"
                ? Plan.SearchImpressions.Where(item => item.SearchRequestId == user.ActiveEntityId).Select(item => item.ViewerUserId).ToArray()
                : Plan.PropertyImpressions.Where(item => item.PropertyId == user.ActiveEntityId).Select(item => item.ViewerUserId).ToArray();
            var matched = user.ActiveKind == "search"
                ? Plan.Matches.Where(item => item.SearchRequestId == user.ActiveEntityId).Select(item => properties[item.PropertyId].OwnerId)
                : Plan.Matches.Where(item => item.PropertyId == user.ActiveEntityId).Select(item => searches[item.SearchRequestId].OwnerId);
            Assert.NotEmpty(viewers);
            Assert.InRange(SearchStatistics.MatchRate(viewers.Length, viewers.Intersect(matched).Count()), .1m, 100m);
        }
    }

    [Fact]
    public void ActivityChargesFollowActorRolesAndBalancesEqualTheLedger()
    {
        Assert.Equal(288, Plan.Decisions.Length);
        Assert.Equal(8, Plan.Matches.Length);
        Assert.Equal(16, Plan.Messages.Length);
        Assert.Equal(383, Plan.Decisions.Sum(item => item.Charged));
        Assert.Equal(208, Plan.Decisions.Count(item => item.Charged > 0));
        Assert.Equal(288, Plan.Decisions.Select(item => (item.PropertyId, item.SearchRequestId, item.ActorKind)).Distinct().Count());
        foreach (var decision in Plan.Decisions)
        {
            var property = Plan.Properties.Single(item => item.Id == decision.PropertyId);
            var search = Plan.Searches.Single(item => item.Id == decision.SearchRequestId);
            var seller = Plan.Users.Single(item => item.Id == property.OwnerId);
            var buyer = Plan.Users.Single(item => item.Id == search.OwnerId);
            var actor = decision.ActorKind == "property" ? seller : buyer;
            Assert.Contains(decision.ActorKind, new[] { "property", "search" });
            Assert.NotEqual(seller.Id, buyer.Id);
            Assert.True(AccountTypes.CanInteract(seller.AccountType, buyer.AccountType));
            foreach (var sellerPerspective in new[] { false, true })
            {
                var prepared = MatchingRanking.Prepare(search, sellerPerspective);
                var evaluation = MatchingRanking.Evaluate(property, prepared);
                Assert.True(MatchingRanking.ExactLocation(property, prepared));
                Assert.True(evaluation.Eligible); Assert.InRange(evaluation.Score, 20, 100);
            }
            Assert.Equal(actor.Id, decision.ActorUserId);

            var refunds = Plan.Credits.Where(item => item.RefundedDecisionId == decision.Id).ToArray();
            if (decision.RefundedAt is { } refunded)
            {
                var refund = Assert.Single(refunds); Assert.Equal(actor.Id, refund.UserId);
                Assert.Equal(decision.Charged, refund.Amount); Assert.Equal(LikeRefundPolicy.Deadline(decision), refunded);
                Assert.Equal(refunded, refund.CreatedAt); Assert.Null(decision.RecipientSeenAt);
            }
            else Assert.Empty(refunds);
            Assert.Equal(!decision.Liked ? 0 : decision.ActorKind == "property" ? 2 : actor.AccountType == AccountTypes.Agent ? 1 : 0, decision.Charged);
            var charges = Plan.Credits.Where(item => item.DecisionId == decision.Id).ToArray();
            if (decision.Charged == 0) Assert.Empty(charges);
            else
            {
                var charge = Assert.Single(charges);
                Assert.Equal(actor.Id, charge.UserId); Assert.Equal(-decision.Charged, charge.Amount);
                Assert.Equal(decision.CreatedAt, charge.CreatedAt);
                Assert.Null(charge.FeedbackPackageId); Assert.Null(charge.RefundedDecisionId);
            }
        }
        Assert.All(Plan.Users, user => Assert.Equal(user.Credits, Plan.Credits.Where(item => item.UserId == user.Id).Sum(item => item.Amount)));
        Assert.Equal(468, Plan.Users.Single(item => item.Email == "aktivitas-kereso@otthonra.local").Credits);
        Assert.Equal(440, Plan.Users.Single(item => item.Email == "aktivitas-elado@otthonra.local").Credits);
        Assert.Equal(487, Plan.Users.Single(item => item.Email == "aktivitas-ingatlanos@otthonra.local").Credits);
    }

    [Fact]
    public void ExpiredIncomingExamplesKeepSeenHistoryAndAlreadyRefundedUnseenChargesCoherent()
    {
        var expired = Plan.Decisions.Where(item => item.Liked && LikeRefundPolicy.Deadline(item) <= DateTime.UtcNow
            && !Plan.Decisions.Any(reply => reply.PropertyId == item.PropertyId && reply.SearchRequestId == item.SearchRequestId && reply.ActorKind != item.ActorKind)).ToArray();
        Assert.Equal(12, expired.Length); Assert.Equal(6, expired.Count(item => item.RecipientSeenAt.HasValue));
        Assert.Equal(3, expired.Count(item => item.RefundedAt.HasValue));
        foreach (var decision in expired)
        {
            Assert.DoesNotContain(Plan.Decisions, reply => reply.PropertyId == decision.PropertyId
                && reply.SearchRequestId == decision.SearchRequestId && reply.ActorKind != decision.ActorKind);
            Assert.False(LikeRefundPolicy.IsDue(decision, DateTime.UtcNow, null), "The prepared past must not mutate again on first login.");
            if (decision.RecipientSeenAt.HasValue) Assert.Null(decision.RefundedAt);
            else if (decision.Charged > 0) Assert.NotNull(decision.RefundedAt);
        }
        foreach (var key in new[] { "activitybuyer", "activityseller" })
        {
            var user = Plan.Users.Single(item => item.Id == TestDataSeed.StableId("user:" + key));
            Assert.Equal(2, expired.Count(item => item.ActorUserId != user.Id
                && (user.ActiveKind == "property" ? item.PropertyId : item.SearchRequestId) == user.ActiveEntityId));
        }
    }

    [Theory]
    [InlineData("activitybuyer")]
    [InlineData("activityseller")]
    public void ActiveOutgoingExamplesContainRejectedAndBothSeenAndUnseenExpiredStates(string key)
    {
        var user = Plan.Users.Single(item => item.Id == TestDataSeed.StableId("user:" + key));
        var sent = Plan.Decisions.Where(item => item.Liked && item.ActorUserId == user.Id
            && item.ActorKind == user.ActiveKind && (user.ActiveKind == "property" ? item.PropertyId : item.SearchRequestId) == user.ActiveEntityId
            && !AlreadyConnected(item)).ToArray();
        var rejected = sent.Where(item => Plan.Decisions.Any(reply => reply.PropertyId == item.PropertyId
            && reply.SearchRequestId == item.SearchRequestId && reply.ActorKind != item.ActorKind && !reply.Liked)).ToArray();
        var original = Assert.Single(rejected);
        var response = Assert.Single(Plan.Decisions, reply => reply.PropertyId == original.PropertyId
            && reply.SearchRequestId == original.SearchRequestId && reply.ActorKind != original.ActorKind);
        Assert.False(response.Liked); Assert.Equal(0, response.Charged);
        Assert.Equal(original.CreatedAt.AddDays(1), original.RecipientSeenAt);
        Assert.Equal(original.CreatedAt.AddDays(1).AddSeconds(1), response.CreatedAt);
        Assert.DoesNotContain(Plan.Matches, match => match.PropertyId == original.PropertyId && match.SearchRequestId == original.SearchRequestId);
        Assert.DoesNotContain(Plan.Notifications, notification => notification.EventKey == "incoming_like:" + response.Id.ToString("D"));
        var expired = sent.Where(item => LikeRefundPolicy.Deadline(item) <= DateTime.UtcNow).ToArray();
        Assert.Equal(2, expired.Length); Assert.Single(expired, item => item.RecipientSeenAt.HasValue);
        Assert.Single(expired, item => !item.RecipientSeenAt.HasValue);
        Assert.Contains(sent, item => LikeRefundPolicy.Deadline(item) > DateTime.UtcNow && !rejected.Contains(item));
    }

    [Theory]
    [InlineData("property")]
    [InlineData("search")]
    public void RejectedFixtureRepliesAreRealZeroChargeDecisionsWithViewsAndNoMatch(string initiator)
    {
        var graph = new Graph(); var opposite = initiator == "property" ? "search" : "property";
        var scenario = graph.Scenario with { Actors = [initiator], RejectedBy = opposite, MinutesAgo = 3 * 1440,
            PropertyMessage = null, SearchMessage = null, ReadIncoming = true };
        var plan = graph.Build([scenario]);
        var original = Assert.Single(plan.Decisions, item => item.Liked);
        var reply = Assert.Single(plan.Decisions, item => !item.Liked);
        Assert.Equal(opposite, reply.ActorKind); Assert.Equal(0, reply.Charged);
        Assert.Equal(original.CreatedAt.AddDays(1), original.RecipientSeenAt);
        Assert.Equal(original.CreatedAt.AddDays(1).AddSeconds(1), reply.CreatedAt);
        Assert.Empty(plan.Matches); Assert.Empty(plan.Messages);
        Assert.Single(plan.PropertyImpressions); Assert.Single(plan.SearchImpressions);
        Assert.Single(plan.Notifications); Assert.NotNull(plan.Notifications[0].ReadAt);
        Assert.False(LikeRefundPolicy.IsDue(original, Now.AddDays(20), reply.CreatedAt));
    }

    [Fact]
    public void MatchesRequireBothActorsAndMessagesAlwaysBelongToThoseParticipants()
    {
        foreach (var match in Plan.Matches)
        {
            var decisions = Plan.Decisions.Where(item => item.PropertyId == match.PropertyId && item.SearchRequestId == match.SearchRequestId).ToArray();
            Assert.Equal(new[] { "property", "search" }, decisions.Select(item => item.ActorKind).OrderBy(item => item).ToArray());
            Assert.All(decisions, item => Assert.True(item.CreatedAt < match.CreatedAt));
            var property = Plan.Properties.Single(item => item.Id == match.PropertyId);
            var search = Plan.Searches.Single(item => item.Id == match.SearchRequestId);
            var messages = Plan.Messages.Where(item => item.MatchId == match.Id).ToArray();
            Assert.Equal(2, messages.Length);
            Assert.Equal(new[] { property.OwnerId, search.OwnerId }.OrderBy(item => item), messages.Select(item => item.SenderId).OrderBy(item => item));
            Assert.All(messages, item => { Assert.True(item.CreatedAt > match.CreatedAt); Assert.False(string.IsNullOrWhiteSpace(item.Text)); });
        }
        Assert.All(Plan.Messages, item => Assert.Contains(Plan.Matches, match => match.Id == item.MatchId));
        Assert.Equal(272, Plan.Decisions.Count(item => !Plan.Matches.Any(match => match.PropertyId == item.PropertyId && match.SearchRequestId == item.SearchRequestId)));
    }

    [Theory]
    [InlineData("aktivitas-kereso@otthonra.local")]
    [InlineData("aktivitas-elado@otthonra.local")]
    public void InitialActiveProfilesHaveSeveralDifferentConversationsAndSeparateInactiveUnreadMessages(string email)
    {
        var user = Plan.Users.Single(item => item.Email == email);
        var active = Plan.Matches.Where(item => (user.ActiveKind == "search" ? item.SearchRequestId : item.PropertyId) == user.ActiveEntityId).ToArray();
        Assert.Equal(3, active.Length);
        var people = active.Select(item => user.ActiveKind == "search"
            ? Plan.Properties.Single(profile => profile.Id == item.PropertyId).OwnerId
            : Plan.Searches.Single(profile => profile.Id == item.SearchRequestId).OwnerId);
        Assert.Equal(3, people.Distinct().Count());
        var received = Plan.Messages.Where(item => active.Any(match => match.Id == item.MatchId) && item.SenderId != user.Id).ToArray();
        Assert.Equal(2, received.Count(item => item.ReadAt is null));
        Assert.Single(received, item => item.ReadAt is not null);
        Assert.Equal(3, received.Select(item => item.CreatedAt).Distinct().Count());
        Assert.Contains(Plan.Messages, item => item.SenderId != user.Id && item.ReadAt is null && Plan.Matches.Any(match => match.Id == item.MatchId
            && !active.Any(current => current.Id == match.Id) && (Plan.Properties.Any(profile => profile.Id == match.PropertyId && profile.OwnerId == user.Id)
                || Plan.Searches.Any(profile => profile.Id == match.SearchRequestId && profile.OwnerId == user.Id))));
        foreach (var match in Plan.Matches)
        {
            var property = Plan.Properties.Single(item => item.Id == match.PropertyId);
            var search = Plan.Searches.Single(item => item.Id == match.SearchRequestId);
            Assert.Single(PublicListingConnections.PairMatches(Plan.Matches.AsQueryable(), Plan.Properties.AsQueryable(), Plan.Searches.AsQueryable(),
                property.Id, search.Id, property.OwnerId, search.OwnerId));
        }
    }

    [Fact]
    public void NotificationsHaveUniqueStableIdsCorrectOwnedTargetsAndReadTimestamps()
    {
        Assert.Equal(317, Plan.Notifications.Length);
        Assert.Equal(280, Plan.Notifications.Count(item => item.Kind == "incoming_like"));
        Assert.Equal(2, Plan.Notifications.Count(item => item.Kind == "discovery_available"));
        Assert.Equal(16, Plan.Notifications.Count(item => item.Kind == "match_created"));
        Assert.Equal(16, Plan.Notifications.Count(item => item.Kind == "message_received"));
        Assert.Equal(19, Plan.Notifications.Count(item => item.ReadAt is not null));
        Assert.Equal(298, Plan.Notifications.Count(item => item.ReadAt is null));
        var ids = Plan.Users.Select(item => item.Id).Concat(Plan.Properties.Select(item => item.Id))
            .Concat(Plan.Searches.Select(item => item.Id)).Concat(Plan.Credits.Select(item => item.Id))
            .Concat(Plan.Decisions.Select(item => item.Id)).Concat(Plan.Matches.Select(item => item.Id))
            .Concat(Plan.Messages.Select(item => item.Id)).Concat(Plan.Notifications.Select(item => item.Id)).ToArray();
        Assert.Equal(ids.Length, ids.Distinct().Count());
        Assert.Equal(317, Plan.Notifications.Select(item => (item.UserId, item.EventKey)).Distinct().Count());
        foreach (var item in Plan.Notifications)
        {
            if (item.Kind == "like_refund")
            {
                var source = Plan.Decisions.Single(decision => decision.Id == item.DecisionId);
                var scenario = TestDataSeed.LoadCatalog().ActivityScenarios!.Single(value =>
                    TestDataSeed.StableId($"activity-decision:{value.Key}:{source.ActorKind}") == source.Id);
                Assert.Equal(TestDataSeed.StableId($"activity-refund-notification:{scenario.Key}:{source.ActorKind}"), item.Id);
                Assert.Equal(source.ActorUserId, item.UserId); Assert.Equal(source.Charged, item.Amount);
                Assert.Equal(source.RefundedAt, item.CreatedAt); Assert.Null(item.ReadAt);
                Assert.Equal("credits", ActivityNotifications.Target(item)!.Page);
                continue;
            }
            Assert.Equal(TestDataSeed.StableId($"activity-notification:{item.UserId:D}:{item.EventKey}"), item.Id);
            if (item.Kind == "discovery_available")
            {
                var discoveryTarget = ActivityNotifications.Target(item)!;
                Assert.Equal("discover", discoveryTarget.Page);
                Assert.Equal(item.EntityKind, discoveryTarget.EntityKind); Assert.Equal(item.EntityId, discoveryTarget.EntityId);
                Assert.Null(item.DecisionId); Assert.Null(item.MatchId); Assert.Equal(0, item.Amount);
                if (item.EntityKind == "property")
                {
                    Assert.Null(item.SearchRequestId);
                    Assert.Equal(item.UserId, Plan.Properties.Single(row => row.Id == item.PropertyId).OwnerId);
                }
                else
                {
                    Assert.Null(item.PropertyId);
                    Assert.Equal(item.UserId, Plan.Searches.Single(row => row.Id == item.SearchRequestId).OwnerId);
                }
                continue;
            }
            var property = Plan.Properties.Single(property => property.Id == item.PropertyId);
            var search = Plan.Searches.Single(search => search.Id == item.SearchRequestId);
            Assert.Equal(item.EntityKind == "property" ? property.OwnerId : search.OwnerId, item.UserId);
            Assert.Equal(item.EntityKind == "property" ? property.Id : search.Id, item.EntityId);
            var target = ActivityNotifications.Target(item);
            Assert.NotNull(target);
            Assert.Equal(item.Kind == "incoming_like" ? "incoming" : "messages", target.Page);
            Assert.Equal(item.EntityKind, target.EntityKind); Assert.Equal(item.EntityId, target.EntityId);
            Assert.Equal(item.PropertyId, target.PropertyId); Assert.Equal(item.SearchRequestId, target.SearchRequestId);
            Assert.Equal(item.MatchId, target.MatchId);
            if (item.ReadAt is { } read) { Assert.Contains(item.Kind, new[] { "incoming_like", "message_received" }); Assert.Equal(item.CreatedAt.AddMilliseconds(1), read); Assert.Equal(DateTimeKind.Utc, read.Kind); }
            if (item.Kind == "incoming_like")
            {
                var source = Plan.Decisions.Single(source => item.EventKey == "incoming_like:" + source.Id.ToString("D"));
                Assert.NotEqual(source.ActorUserId, item.UserId); Assert.Equal(source.CreatedAt, item.CreatedAt);
            }
            else if (item.Kind == "message_received")
            {
                var source = Plan.Messages.Single(source => item.EventKey == "message_received:" + source.Id.ToString("D"));
                Assert.NotEqual(source.SenderId, item.UserId); Assert.Equal(source.MatchId, item.MatchId);
            }
            else Assert.Contains(Plan.Matches, source => item.EventKey == "match_created:" + source.Id.ToString("D") && source.Id == item.MatchId);
        }
        foreach (var user in Plan.Users.Where(item => item.Email.StartsWith("aktivitas-", StringComparison.Ordinal)))
        {
            // The plan's activity receipts exclude the initial credit receipt
            // which SaveChanges adds independently for every seeded account.
            var expected = user.Email switch {
                "aktivitas-kereso@otthonra.local" => (Total: 106, Unread: 100),
                "aktivitas-elado@otthonra.local" => (Total: 103, Unread: 97),
                _ => (Total: 70, Unread: 69)
            };
            Assert.Equal(expected.Total, Plan.Notifications.Count(item => item.UserId == user.Id));
            Assert.Equal(expected.Unread, Plan.Notifications.Count(item => item.UserId == user.Id && item.ReadAt is null));
            Assert.Contains(Plan.Notifications, item => item.UserId == user.Id && item.EntityId != user.ActiveEntityId);
            Assert.Contains(Plan.Notifications, item => item.UserId == user.Id && item.ReadAt is null);
            Assert.Contains(Plan.Notifications, item => item.UserId == user.Id && item.ReadAt is not null);
        }
    }

    [Theory]
    [InlineData("aktivitas-kereso@otthonra.local", 62)]
    [InlineData("aktivitas-elado@otthonra.local", 61)]
    [InlineData("aktivitas-ingatlanos@otthonra.local", 61)]
    public void EveryActivityWorkspaceStartsWithMoreThanAFullPageOfDistinctActionableInterests(string email, int count)
    {
        var user = Plan.Users.Single(item => item.Email == email);
        var pending = Plan.Decisions.Where(item => item.ActorUserId != user.Id
            && (user.ActiveKind == "property" ? item.PropertyId : item.SearchRequestId) == user.ActiveEntityId
            && !Plan.Decisions.Any(own => own.ActorUserId == user.Id && own.ActorKind == user.ActiveKind
                && own.PropertyId == item.PropertyId && own.SearchRequestId == item.SearchRequestId)
            && !AlreadyConnected(item) && LikeRefundPolicy.Deadline(item) > DateTime.UtcNow).ToArray();
        Assert.Equal(count, pending.Length);
        Assert.Equal(count, pending.Select(item => (item.PropertyId, item.SearchRequestId)).Distinct().Count());
        Assert.Equal(count, pending.Select(item => item.CreatedAt).Distinct().Count());
    }

    [Fact]
    public void SeveralOwnedProfilesHaveSeparatePendingInboxesWithoutChangingTheInitialSelection()
    {
        var expected = new[] {
            ("activitybuyer", "search", "activitybuyer-search-2", 2),
            ("activitybuyer", "search", "activitybuyer-seller-search-1", 2),
            ("activityseller", "property", "activityseller-property-2", 2),
            ("activityseller", "property", "activityseller-buyer-property-10", 3),
            ("activityagent", "search", "activityagent-search-2", 5)
        };
        foreach (var (ownerKey, kind, fixtureKey, count) in expected)
        {
            var owner = Plan.Users.Single(item => item.Id == TestDataSeed.StableId("user:" + ownerKey));
            var id = TestDataSeed.StableId(kind + ":" + fixtureKey);
            Assert.NotEqual(owner.ActiveEntityId, id);
            Assert.True(kind == "property" ? Plan.Properties.Any(item => item.Id == id && item.OwnerId == owner.Id)
                : Plan.Searches.Any(item => item.Id == id && item.OwnerId == owner.Id));
            var pending = Plan.Decisions.Where(item => item.ActorUserId != owner.Id
                && (kind == "property" ? item.PropertyId : item.SearchRequestId) == id
                && !Plan.Decisions.Any(own => own.ActorUserId == owner.Id && own.ActorKind == kind
                    && own.PropertyId == item.PropertyId && own.SearchRequestId == item.SearchRequestId)
                && !AlreadyConnected(item) && LikeRefundPolicy.Deadline(item) > DateTime.UtcNow).ToArray();
            Assert.Equal(count, pending.Length);
            Assert.Equal(count, pending.Select(item => (item.PropertyId, item.SearchRequestId)).Distinct().Count());
        }
    }

    [Fact]
    public void HistoricalOneSidedInterestsStayInTheLedgerButCannotCreateDuplicateConnections()
    {
        var blocked = Plan.Decisions.Where(item => AlreadyConnected(item)
            && !Plan.Matches.Any(match => match.PropertyId == item.PropertyId && match.SearchRequestId == item.SearchRequestId)).ToArray();
        Assert.Equal(41, blocked.Length);
        Assert.Equal(288, Plan.Decisions.Length);
        foreach (var item in blocked)
        {
            Assert.True(item.Liked);
            Assert.Contains(Plan.Notifications, notification => notification.EventKey == "incoming_like:" + item.Id.ToString("D"));
            if (item.Charged > 0) Assert.Contains(Plan.Credits, credit => credit.DecisionId == item.Id && credit.Amount == -item.Charged);
        }
    }

    [Fact]
    public void TheOriginalAccountsKeepTheirSelectionsAndCoreFeedbackAccountsStayIsolated()
    {
        var catalog = TestDataSeed.LoadCatalog();
        var isolatedKeys = new[] { "anna", "peter", "eszter", "feedbackseller", "feedbackbuyer" };
        var originals = catalog.Users.Where(item => !item.Key.StartsWith("activity", StringComparison.Ordinal)).ToArray();
        Assert.Equal(14, originals.Length);
        Assert.Equal(5, originals.Count(item => isolatedKeys.Contains(item.Key)));
        foreach (var definition in originals)
        {
            var user = Plan.Users.Single(item => item.Id == TestDataSeed.StableId("user:" + definition.Key));
            Assert.Equal(definition.Active.Kind, user.ActiveKind);
            Assert.Equal(TestDataSeed.StableId(definition.Active.Kind + ":" + definition.Active.Key), user.ActiveEntityId);
            var charges = Plan.Decisions.Where(item => item.ActorUserId == user.Id).Sum(item => item.Charged);
            var refunds = Plan.Credits.Where(item => item.UserId == user.Id && item.RefundedDecisionId != null).Sum(item => item.Amount);
            Assert.Equal((definition.Email == "visszajelzes-elado@otthonra.local" ? 90 : 100) - charges + refunds, user.Credits);
            if (!isolatedKeys.Contains(definition.Key))
            {
                Assert.Contains(Plan.Decisions, item => item.ActorUserId == user.Id);
                Assert.Contains(Plan.Notifications, item => item.UserId == user.Id);
                continue;
            }
            Assert.DoesNotContain(Plan.Decisions, item => item.ActorUserId == user.Id);
            Assert.DoesNotContain(Plan.Notifications, item => item.UserId == user.Id);
            Assert.DoesNotContain(Plan.Messages, item => item.SenderId == user.Id);
            Assert.DoesNotContain(Plan.Credits, item => item.UserId == user.Id && item.DecisionId is not null);
        }
    }

    [Theory]
    [InlineData("activitybuyer")]
    [InlineData("activityseller")]
    public void PreparedActiveProfilesHaveDiversePeopleAndScoresInBothInterestDirections(string ownerKey)
    {
        var user = Plan.Users.Single(item => item.Id == TestDataSeed.StableId("user:" + ownerKey));
        foreach (var received in new[] { false, true })
        {
            var pairs = Plan.Decisions.Where(item =>
                (user.ActiveKind == "property" ? item.PropertyId : item.SearchRequestId) == user.ActiveEntityId
                && (received ? item.ActorUserId != user.Id : item.ActorUserId == user.Id)).ToArray();
            var owners = new HashSet<Guid>(); var scores = new List<int>();
            foreach (var decision in pairs)
            {
                var property = Plan.Properties.Single(item => item.Id == decision.PropertyId);
                var search = Plan.Searches.Single(item => item.Id == decision.SearchRequestId);
                owners.Add(user.ActiveKind == "property" ? search.OwnerId : property.OwnerId);
                scores.Add(MatchingRanking.Evaluate(property,
                    MatchingRanking.Prepare(search, sellerPerspective: user.ActiveKind == "property")).Score);
            }
            Assert.True(owners.Count >= 8, "Both incoming and sent interests must represent many different people.");
            Assert.True(scores.Distinct().Count() >= 5, "Prepared interests must not all have the same relevance.");
            Assert.Contains(scores, score => score == 100);
            Assert.Contains(scores, score => score is >= 20 and < 80);
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void PartialActivityRequiresExplicitOptInAndPreservesPrivatePublicBudgetPerspectives(bool privateMaximumAlsoMisses)
    {
        var strict = new Graph();
        strict.Search.MaxPrice = privateMaximumAlsoMisses ? 60_000_000m : 80_000_000m;
        strict.Search.PublicMaxPrice = 50_000_000m;
        Assert.Throws<InvalidOperationException>(() => strict.Build());
        var graph = new Graph();
        graph.Search.MaxPrice = strict.Search.MaxPrice; graph.Search.PublicMaxPrice = strict.Search.PublicMaxPrice;
        var buyer = MatchingRanking.Evaluate(graph.Property, MatchingRanking.Prepare(graph.Search));
        var seller = MatchingRanking.Evaluate(graph.Property, MatchingRanking.Prepare(graph.Search, sellerPerspective: true));
        Assert.InRange(seller.Score, 20, 99); Assert.True(seller.Eligible);
        if (privateMaximumAlsoMisses) Assert.InRange(buyer.Score, 20, 99);
        else Assert.Equal(100, buyer.Score);
        var plan = graph.Build([graph.Scenario with { AllowApproximate = true }]);
        Assert.Equal(2, plan.Decisions.Length); Assert.Single(plan.Matches); Assert.Equal(2, plan.Messages.Length);
    }

    [Theory]
    [InlineData("different-type")]
    [InlineData("own-pair")]
    [InlineData("agent-pair")]
    [InlineData("foreign-location")]
    [InlineData("buyer-below-threshold")]
    [InlineData("seller-below-threshold")]
    public void ExplicitPartialActivityCannotBypassPairAndRelevanceGuards(string failure)
    {
        var graph = new Graph();
        switch (failure)
        {
            case "different-type": graph.Search.Type = "Ház"; break;
            case "own-pair": graph.Search.OwnerId = graph.Seller.Id; graph.References["search"] = ("seller", "search", graph.Search.Id); break;
            case "agent-pair": graph.Seller.AccountType = graph.Buyer.AccountType = AccountTypes.Agent; break;
            case "foreign-location": graph.Search.City = "Debrecen"; graph.Search.LocationIdsJson = "[\"city:Szeged\"]"; break;
            case "buyer-below-threshold": graph.Search.MaxPrice = 10_000_000m; graph.Search.PublicMaxPrice = 10_000_000m; break;
            case "seller-below-threshold": graph.Search.PublicMaxPrice = 20_000_000m; break;
        }
        Assert.Throws<InvalidOperationException>(() => graph.Build([graph.Scenario with { AllowApproximate = true }]));
    }

    [Theory]
    [InlineData("unknown-property")]
    [InlineData("wrong-kind")]
    [InlineData("duplicate-pair")]
    [InlineData("duplicate-key")]
    [InlineData("invalid-actor")]
    [InlineData("duplicate-actor")]
    [InlineData("no-actors")]
    [InlineData("invalid-key")]
    [InlineData("too-many-scenarios")]
    [InlineData("own-pair")]
    [InlineData("wrong-owner-reference")]
    [InlineData("missing-owner")]
    [InlineData("agent-pair")]
    [InlineData("different-type")]
    [InlineData("actual-budget")]
    [InlineData("public-budget")]
    [InlineData("insufficient-credits")]
    [InlineData("message-without-match")]
    [InlineData("empty-message")]
    [InlineData("read-without-message")]
    [InlineData("invalid-message-age")]
    [InlineData("invalid-rejector")]
    [InlineData("same-rejector")]
    [InlineData("rejecting-mutual-pair")]
    [InlineData("future-rejection")]
    public void InvalidActivityGraphsFailDuringPlanConstructionBeforeAnyDatabaseAccess(string failure)
    {
        var graph = new Graph();
        var scenario = graph.Scenario;
        TestActivityScenario[] scenarios = [scenario];
        switch (failure)
        {
            case "unknown-property": scenarios = [scenario with { Property = "missing" }]; break;
            case "wrong-kind": scenarios = [scenario with { Property = "search" }]; break;
            case "duplicate-pair": scenarios = [scenario, scenario with { Key = "another" }]; break;
            case "duplicate-key": scenarios = [scenario, scenario]; break;
            case "invalid-actor": scenarios = [scenario with { Actors = ["other"] }]; break;
            case "duplicate-actor": scenarios = [scenario with { Actors = ["property", "property"] }]; break;
            case "no-actors": scenarios = [scenario with { Actors = [] }]; break;
            case "invalid-key": scenarios = [scenario with { Key = "../invalid" }]; break;
            case "too-many-scenarios": scenarios = Enumerable.Repeat(scenario, 1001).ToArray(); break;
            case "own-pair": graph.Search.OwnerId = graph.Seller.Id; graph.References["search"] = ("seller", "search", graph.Search.Id); break;
            case "wrong-owner-reference": graph.References["property"] = ("buyer", "property", graph.Property.Id); break;
            case "missing-owner": graph.Search.OwnerId = Guid.NewGuid(); break;
            case "agent-pair": graph.Seller.AccountType = graph.Buyer.AccountType = AccountTypes.Agent; break;
            case "different-type": graph.Search.Type = "Ház"; break;
            case "actual-budget": graph.Search.MaxPrice = 60_000_000m; break;
            case "public-budget": graph.Search.PublicMaxPrice = 60_000_000m; break;
            case "insufficient-credits": graph.Seller.Credits = 1; break;
            case "message-without-match": scenarios = [scenario with { Actors = ["property"], SearchMessage = "Nem lehet üzenet" }]; break;
            case "empty-message": scenarios = [scenario with { SearchMessage = " " }]; break;
            case "read-without-message": scenarios = [scenario with { SearchMessage = null, SearchMessageRead = true }]; break;
            case "invalid-message-age": scenarios = [scenario with { MinutesAgo = -1 }]; break;
            case "invalid-rejector": scenarios = [scenario with { Actors = ["property"], RejectedBy = "other", MinutesAgo = 3 * 1440 }]; break;
            case "same-rejector": scenarios = [scenario with { Actors = ["property"], RejectedBy = "property", MinutesAgo = 3 * 1440 }]; break;
            case "rejecting-mutual-pair": scenarios = [scenario with { RejectedBy = "search", MinutesAgo = 3 * 1440 }]; break;
            case "future-rejection": scenarios = [scenario with { Actors = ["property"], RejectedBy = "search", MinutesAgo = 20 }]; break;
        }
        // No AppDb or connection is available to this helper: rejection precedes reset SQL.
        Assert.ThrowsAny<Exception>(() => graph.Build(scenarios));
    }

    [Fact]
    public void PublicSearchDataAndActivityNotificationsNeverExposeThePrivateMaximum()
    {
        var graph = new Graph();
        var activity = graph.Build();
        Assert.Equal(2, activity.Decisions.Length); Assert.Single(activity.Matches); Assert.Equal(2, activity.Messages.Length);
        var json = JsonSerializer.Serialize(new { search = Dto.Search(graph.Search), activity.Notifications }, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Contains("70000000", json); Assert.DoesNotContain("80000000", json);
        Assert.DoesNotContain("publicMaxPrice", json);
        var rebuilt = new Graph().Build();
        Assert.Equal(activity.Decisions.Select(item => item.Id), rebuilt.Decisions.Select(item => item.Id));
        Assert.Equal(activity.Matches.Select(item => item.Id), rebuilt.Matches.Select(item => item.Id));
        Assert.Equal(activity.Messages.Select(item => item.Id), rebuilt.Messages.Select(item => item.Id));
        Assert.Equal(activity.Notifications.Select(item => item.Id), rebuilt.Notifications.Select(item => item.Id));
        Assert.All(activity.Notifications, item => Assert.Equal(DateTimeKind.Utc, item.CreatedAt.Kind));
    }

    private sealed class Graph
    {
        public User Seller { get; } = new() { Id = TestDataSeed.StableId("test-seller"), Name = "Teszt Anna", Credits = 100 };
        public User Buyer { get; } = new() { Id = TestDataSeed.StableId("test-buyer"), Name = "Teszt Péter", Credits = 100 };
        public Property Property { get; }
        public SearchRequest Search { get; }
        public Dictionary<string, (string Owner, string Kind, Guid Id)> References { get; }
        public TestActivityScenario Scenario { get; } = new("test-pair", "property", "search", ["property", "search"], "Üdvözöllek!", "Köszönöm!");
        public Graph()
        {
            Property = new() { Id = TestDataSeed.StableId("test-property"), OwnerId = Seller.Id, Title = "Tesztlakás", Type = "Lakás", LocationId = "city:Debrecen", City = "Debrecen", Price = 65_000_000m, Area = 60m, Rooms = 2m };
            Search = new() { Id = TestDataSeed.StableId("test-search"), OwnerId = Buyer.Id, Title = "Tesztkeresés", Type = "Lakás", City = "Debrecen", LocationIdsJson = "[\"city:Debrecen\"]", MaxPrice = 80_000_000m, PublicMaxPrice = 70_000_000m };
            References = new(StringComparer.Ordinal) { ["property"] = ("seller", "property", Property.Id), ["search"] = ("buyer", "search", Search.Id) };
        }
        public TestActivityPlan Build(TestActivityScenario[]? scenarios = null) => TestActivitySeed.Build(scenarios ?? [Scenario], References,
            new Dictionary<string, User>(StringComparer.Ordinal) { ["seller"] = Seller, ["buyer"] = Buyer }, [Property], [Search], [], Now);
    }
}
