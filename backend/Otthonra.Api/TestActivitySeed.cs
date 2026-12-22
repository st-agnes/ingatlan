using System.Text.RegularExpressions;

namespace Otthonra.Api;

/// <summary>A bounded, validated activity graph for the disposable hosted test catalog.</summary>
public static class TestActivitySeed
{
    public static TestActivityPlan Build(TestActivityScenario[]? scenarios,
        IReadOnlyDictionary<string, (string Owner, string Kind, Guid Id)> references,
        IReadOnlyDictionary<string, User> users, IReadOnlyCollection<Property> properties,
        IReadOnlyCollection<SearchRequest> searches, List<CreditEntry> credits, DateTime now)
    {
        if (scenarios is { Length: > 1000 }) throw new InvalidOperationException("Too many activity fixture scenarios.");
        var decisions = new List<Decision>(); var matches = new List<Match>();
        var messages = new List<Message>(); var notifications = new List<UserNotification>();
        var propertyViews = new Dictionary<(Guid Property, Guid Viewer), PropertyImpression>();
        var searchViews = new Dictionary<(Guid Search, Guid Viewer), SearchImpression>();
        var keys = new HashSet<string>(StringComparer.Ordinal);
        var pairs = new HashSet<(Guid, Guid)>();
        foreach (var scenario in scenarios ?? [])
        {
            if (!Regex.IsMatch(scenario.Key ?? "", @"\A[a-z0-9][a-z0-9-]{0,199}\z") || !keys.Add(scenario.Key)
                || scenario.Actors is not { Length: >= 1 and <= 2 }
                || scenario.Actors.Distinct(StringComparer.Ordinal).Count() != scenario.Actors.Length
                || scenario.Actors.Any(kind => kind is not ("property" or "search"))
                || string.IsNullOrEmpty(scenario.Property) || string.IsNullOrEmpty(scenario.Search)
                || !references.TryGetValue(scenario.Property, out var propertyRef) || propertyRef.Kind != "property"
                || !references.TryGetValue(scenario.Search, out var searchRef) || searchRef.Kind != "search"
                || scenario.MinutesAgo is < 0 or > 43200
                || scenario.RecipientSeen && scenario.Actors.Length != 1
                || scenario.RejectedBy is not null && (scenario.Actors.Length != 1
                    || scenario.RejectedBy is not ("property" or "search") || scenario.Actors.Contains(scenario.RejectedBy)
                    || scenario.MinutesAgo is null or < 1441)
                || scenario.PropertyMessageRead && scenario.PropertyMessage is null
                || scenario.SearchMessageRead && scenario.SearchMessage is null
                || !pairs.Add((propertyRef.Id, searchRef.Id)))
                throw new InvalidOperationException("Invalid or duplicate activity fixture pair.");
            var property = properties.SingleOrDefault(item => item.Id == propertyRef.Id);
            var search = searches.SingleOrDefault(item => item.Id == searchRef.Id);
            if (property is null || search is null
                || !users.TryGetValue(propertyRef.Owner, out var seller) || seller.Id != property.OwnerId
                || !users.TryGetValue(searchRef.Owner, out var buyer) || buyer.Id != search.OwnerId)
                throw new InvalidOperationException("Activity fixture references must retain their entity owners.");
            var buyerSearch = MatchingRanking.Prepare(search);
            var sellerSearch = MatchingRanking.Prepare(search, sellerPerspective: true);
            var buyerMatch = MatchingRanking.Evaluate(property, buyerSearch);
            var sellerMatch = MatchingRanking.Evaluate(property, sellerSearch);
            var permittedScore = scenario.AllowApproximate
                ? MatchingRanking.ExactLocation(property, buyerSearch)
                    && buyerMatch.Eligible && sellerMatch.Eligible && buyerMatch.Score >= 20 && sellerMatch.Score >= 20
                : buyerMatch.IsExact && sellerMatch.IsExact;
            if (seller.Id == buyer.Id || !AccountTypes.CanInteract(seller.AccountType, buyer.AccountType) || !permittedScore)
                throw new InvalidOperationException("An activity fixture needs a permitted exact pair or an explicitly enabled, same-location partial pair scoring at least 20 in both perspectives.");
            var at = now.AddMinutes(-(scenario.MinutesAgo ?? 0)).AddMilliseconds(keys.Count * 10);
            foreach (var kind in scenario.RejectedBy is null ? scenario.Actors : scenario.Actors.Append(scenario.RejectedBy))
            {
                var liked = kind != scenario.RejectedBy;
                var decidedAt = liked ? at : at.AddDays(1).AddSeconds(1);
                var actor = kind == "property" ? seller : buyer;
                // Every prepared decision represents a listing the actor actually
                // saw. Seed that history too, using the same per-person identity
                // as production impressions, rather than fabricating a rate.
                var viewedAt = decidedAt.AddMilliseconds(-1);
                if (kind == "search")
                {
                    var key = (property.Id, buyer.Id);
                    if (!propertyViews.TryGetValue(key, out var previous) || viewedAt < previous.CreatedAt)
                        propertyViews[key] = new PropertyImpression {
                            Id = TestDataSeed.StableId($"activity-property-view:{property.Id:D}:{buyer.Id:D}"),
                            PropertyId = property.Id, ViewerUserId = buyer.Id, SearchRequestId = search.Id, CreatedAt = viewedAt
                        };
                }
                else
                {
                    var key = (search.Id, seller.Id);
                    if (!searchViews.TryGetValue(key, out var previous) || viewedAt < previous.CreatedAt)
                        searchViews[key] = new SearchImpression {
                            Id = TestDataSeed.StableId($"activity-search-view:{search.Id:D}:{seller.Id:D}"),
                            SearchRequestId = search.Id, ViewerUserId = seller.Id, PropertyId = property.Id, CreatedAt = viewedAt
                        };
                }
                var cost = liked ? AccountTypes.LikeCost(actor.AccountType, kind) : 0;
                if (actor.Credits < cost) throw new InvalidOperationException("Insufficient activity fixture credits.");
                var decision = new Decision {
                    Id = TestDataSeed.StableId($"activity-decision:{scenario.Key}:{kind}"),
                    PropertyId = property.Id, SearchRequestId = search.Id,
                    ActorKind = kind, ActorUserId = actor.Id, Liked = liked, Charged = cost, CreatedAt = decidedAt
                };
                if (liked && (scenario.RecipientSeen || scenario.RejectedBy is not null)) decision.RecipientSeenAt = at.AddDays(1);
                decisions.Add(decision); actor.Credits -= cost;
                if (cost > 0) credits.Add(new CreditEntry {
                    Id = TestDataSeed.StableId($"activity-charge:{scenario.Key}:{kind}"), UserId = actor.Id,
                    Amount = -cost, DecisionId = decision.Id, Description = "Előkészített tesztérdeklődés", CreatedAt = at
                });
                if (liked) Add(ActivityNotifications.IncomingLike(decision, property, search, actorGivenName: actor.FirstName), scenario.ReadIncoming);
                if (liked && scenario.Actors.Length == 1 && scenario.RejectedBy is null && LikeRefundPolicy.IsDue(decision, now, null))
                {
                    var refundedAt = LikeRefundPolicy.Deadline(decision);
                    decision.RefundedAt = refundedAt; actor.Credits = checked(actor.Credits + cost);
                    credits.Add(new CreditEntry {
                        Id = TestDataSeed.StableId($"activity-refund:{scenario.Key}:{kind}"), UserId = actor.Id,
                        Amount = cost, RefundedDecisionId = decision.Id,
                        Description = "14 napja megválaszolatlan kedvelés visszatérítése", CreatedAt = refundedAt
                    });
                    var refund = new UserNotification {
                        Id = TestDataSeed.StableId($"activity-refund-notification:{scenario.Key}:{kind}"),
                        UserId = actor.Id, DecisionId = decision.Id, Amount = cost, CreatedAt = refundedAt,
                        Text = $"Visszakaptál {cost} kreditet, mert kapcsolatfelvételi kérelmedet 14 napon belül nem nézték meg és nem válaszolták meg."
                    };
                    notifications.Add(refund);
                }
            }
            if (scenario.Actors.Length == 1)
            {
                if (scenario.PropertyMessage is not null || scenario.SearchMessage is not null)
                    throw new InvalidOperationException("Fixture messages require mutual interest.");
                continue;
            }
            var match = new Match {
                Id = TestDataSeed.StableId("activity-match:" + scenario.Key),
                PropertyId = property.Id, SearchRequestId = search.Id, CreatedAt = at.AddMilliseconds(1)
            };
            matches.Add(match);
            foreach (var item in ActivityNotifications.MatchCreated(match, property, search)) Add(item);
            AddMessage(scenario.PropertyMessage, seller, "property", scenario.PropertyMessageRead);
            AddMessage(scenario.SearchMessage, buyer, "search", scenario.SearchMessageRead);
            void AddMessage(string? text, User sender, string kind, bool read)
            {
                if (text is null) return;
                var message = new Message {
                    Id = TestDataSeed.StableId($"activity-message:{scenario.Key}:{kind}"),
                    MatchId = match.Id, SenderId = sender.Id, Text = Rules.Required(text, "test message", 4000),
                    CreatedAt = at.AddMilliseconds(kind == "property" ? 2 : 3)
                };
                if (read) message.ReadAt = message.CreatedAt.AddMilliseconds(1);
                messages.Add(message); Add(ActivityNotifications.MessageReceived(message, match, property, search), read);
            }
        }
        return new(decisions.ToArray(), matches.ToArray(), messages.ToArray(), notifications.ToArray()) {
            PropertyImpressions = propertyViews.Values.ToArray(), SearchImpressions = searchViews.Values.ToArray()
        };

        void Add(UserNotification item, bool read = false)
        {
            item.Id = TestDataSeed.StableId($"activity-notification:{item.UserId:D}:{item.EventKey}");
            if (read) item.ReadAt = item.CreatedAt.AddMilliseconds(1);
            notifications.Add(item);
        }
    }
}

public sealed record TestActivityScenario(string Key, string Property, string Search, string[] Actors,
    string? PropertyMessage = null, string? SearchMessage = null, bool ReadIncoming = false, bool AllowApproximate = false,
    bool PropertyMessageRead = false, bool SearchMessageRead = false, int? MinutesAgo = null, bool RecipientSeen = false, string? RejectedBy = null);
public sealed record TestActivityPlan(Decision[] Decisions, Match[] Matches, Message[] Messages, UserNotification[] Notifications)
{
    public PropertyImpression[] PropertyImpressions { get; init; } = [];
    public SearchImpression[] SearchImpressions { get; init; } = [];
}
