using System.Data;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record OutgoingRequestItem(object Property, object SearchRequest, Guid PropertyId, Guid SearchRequestId,
    int CompatibilityScore, string[] Reasons, bool LikedYou, DateTime SentAt, DateTime LikedAt,
    string MyDecision, string? ReplyDecision, Guid? MatchId, bool Compatible,
    bool IsExact, decimal ValueForMoney, int SearchSpecificity, MatchCriterion[] MatchDetails,
    Guid OutgoingDecisionId, DateTime ExpiresAt, bool IsExpired, int Charged, DateTime? RefundedAt,
    DateTime? RecipientSeenAt, DateTime? RejectedAt, string Status,
    Guid? MyDecisionId = null, DateTime? MyDecisionAt = null, Guid? OppositeDecisionId = null,
    DateTime? OppositeDecisionAt = null, bool? OppositeDecisionLiked = null);

public sealed class OutgoingRequestRow
{
    public required Decision Decision { get; init; }
    public required Property Property { get; init; }
    public required SearchRequest Search { get; init; }
    public required string PropertyOwnerType { get; init; }
    public required string SearchOwnerType { get; init; }
    public required string PropertyOwnerFirstName { get; init; }
    public required string SearchOwnerFirstName { get; init; }
    public DateTime? RejectedAt { get; init; }
    public Guid? ReplyId { get; init; }
}

/// <summary>Active-profile sent-request history, read directly in bounded SQL pages.</summary>
public static class OutgoingRequests
{
    public static IQueryable<OutgoingRequestRow> Sent(AppDb db, User user, DateTime snapshot)
    {
        var kind = user.ActiveKind; var activeId = user.ActiveEntityId;
        var opposite = kind == "property" ? "search" : "property";
        return from decision in db.Decisions.AsNoTracking()
            join property in db.Properties.AsNoTracking() on decision.PropertyId equals property.Id
            join search in db.SearchRequests.AsNoTracking() on decision.SearchRequestId equals search.Id
            join propertyOwner in db.Users.AsNoTracking() on property.OwnerId equals propertyOwner.Id
            join searchOwner in db.Users.AsNoTracking() on search.OwnerId equals searchOwner.Id
            join response in db.Decisions.AsNoTracking().Where(row => row.ActorKind == opposite)
                on new { decision.PropertyId, decision.SearchRequestId,
                    ActorUserId = kind == "property" ? search.OwnerId : property.OwnerId }
                equals new { response.PropertyId, response.SearchRequestId, response.ActorUserId } into responses
            from response in responses.DefaultIfEmpty()
            where decision.Liked && decision.ActorKind == kind && decision.ActorUserId == user.Id
                && (kind == "property" && property.Id == activeId && property.OwnerId == user.Id
                    || kind == "search" && search.Id == activeId && search.OwnerId == user.Id)
                && property.OwnerId != search.OwnerId && !property.Archived && !search.Archived
                && decision.CreatedAt <= snapshot
                && !(propertyOwner.AccountType == AccountTypes.Agent && searchOwner.AccountType == AccountTypes.Agent)
                && (response == null || !response.Liked)
                && !db.Matches.Any(match => match.PropertyId == property.Id && match.SearchRequestId == search.Id)
            select new OutgoingRequestRow {
                Decision = decision, Property = property, Search = search,
                PropertyOwnerType = propertyOwner.AccountType, SearchOwnerType = searchOwner.AccountType,
                PropertyOwnerFirstName = propertyOwner.FirstName, SearchOwnerFirstName = searchOwner.FirstName,
                RejectedAt = response != null && response.CreatedAt <= snapshot ? response.CreatedAt : (DateTime?)null,
                ReplyId = response != null && response.CreatedAt <= snapshot ? response.Id : (Guid?)null
            };
    }

    public static string Sort(string? value) => value is null or "status" ? "status"
        : value == "date" ? "date" : throw new ApiException(400, "Érvénytelen rendezési beállítás.");

    // Freeze section membership at the first page's snapshot. A response or an
    // expiry during pagination must not move an already displayed card across
    // the cursor. Accepted requests are always excluded by Sent, even later.
    public static int DisplayRank(OutgoingRequestRow row, DateTime snapshot) => row.RejectedAt.HasValue ? 1
        : IncomingLikes.IsExpired(row.Decision, snapshot) ? 2 : 0;

    public static IOrderedQueryable<OutgoingRequestRow> Ordered(IQueryable<OutgoingRequestRow> query, string sort, DateTime snapshot)
    {
        var cutoff = snapshot.AddDays(-LikeRefundPolicy.ResponseDays);
        return sort == "date" ? query.OrderByDescending(row => row.Decision.CreatedAt).ThenByDescending(row => row.Decision.Id)
            : query.OrderBy(row => row.RejectedAt != null ? 1 : row.Decision.CreatedAt <= cutoff ? 2 : 0)
                .ThenByDescending(row => row.Decision.CreatedAt).ThenByDescending(row => row.Decision.Id);
    }

    public static IQueryable<OutgoingRequestRow> After(IQueryable<OutgoingRequestRow> query, ListingPageCursor position, string sort)
    {
        var lastId = position.Last.ToString("D");
        if (sort == "date") return query.Where(row => row.Decision.CreatedAt < position.Created
            || row.Decision.CreatedAt == position.Created && string.Compare(row.Decision.Id.ToString(), lastId) < 0);
        var cutoff = position.Snapshot.AddDays(-LikeRefundPolicy.ResponseDays);
        return query.Where(row =>
            (row.RejectedAt != null ? 1 : row.Decision.CreatedAt <= cutoff ? 2 : 0) > position.Rank
            || (row.RejectedAt != null ? 1 : row.Decision.CreatedAt <= cutoff ? 2 : 0) == position.Rank
                && (row.Decision.CreatedAt < position.Created || row.Decision.CreatedAt == position.Created
                    && string.Compare(row.Decision.Id.ToString(), lastId) < 0));
    }

    public static RouteGroupBuilder MapOutgoingRequests(this RouteGroupBuilder api)
    {
        api.MapGet("/outgoing-likes", async (int? offset, int? limit, string? cursor, string? sort, AppDb db,
            ClaimsPrincipal principal, TimeProvider clock, CancellationToken cancellationToken) =>
        {
            var page = ListingProfileOptions.Page(offset, limit);
            var ordering = Sort(sort);
            var now = NotificationVisits.Normalize(clock.GetUtcNow().UtcDateTime);
            await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, cancellationToken);
            var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(row => row.Id == principal.UserId(), cancellationToken)
                ?? throw new ApiException(401, "A fiók nem található.");
            var kind = user.ActiveKind; var id = user.ActiveEntityId;
            var ownsActive = kind == "property"
                ? await db.Properties.AsNoTracking().AnyAsync(row => row.Id == id && row.OwnerId == user.Id && !row.Archived, cancellationToken)
                : kind == "search" && await db.SearchRequests.AsNoTracking().AnyAsync(row => row.Id == id && row.OwnerId == user.Id && !row.Archived, cancellationToken);
            if (!ownsActive && cursor is not null) throw new ApiException(409, "A lista aktív profilja időközben megváltozott.");
            if (!ownsActive) return Results.Ok(new { active = (object?)null, items = Array.Empty<OutgoingRequestItem>(), total = 0,
                offset = page.Offset, limit = page.Limit, hasMore = false, nextCursor = (string?)null, snapshotAt = now, sort = ordering });
            var position = ListingPageCursor.Read(cursor, "outgoing-" + ordering, user.Id, kind!, id!.Value, now);
            var sent = Sent(db, user, position.Snapshot);
            var total = await sent.CountAsync(cancellationToken);
            var remaining = cursor is null ? sent : After(sent, position, ordering);
            var selected = await Ordered(remaining, ordering, position.Snapshot).Skip(cursor is null ? page.Offset : 0).Take(page.Limit + 1).ToListAsync(cancellationToken);
            var hasMore = selected.Count > page.Limit;
            if (hasMore) selected.RemoveAt(selected.Count - 1);
            var evaluations = await MatchingPairEvaluation.EvaluateManyAsync(db,
                selected.Select(row => (row.Property, row.Search)), sellerPerspective: kind == "property", cancellationToken: cancellationToken);
            var items = selected.Select(row => {
                var evaluation = evaluations[(row.Property.Id, row.Search.Id)];
                var rank = DisplayRank(row, position.Snapshot);
                return new OutgoingRequestItem(
                    Dto.Property(row.Property, ownerAccountType: row.PropertyOwnerType, ownerGivenName: row.PropertyOwnerFirstName),
                    Dto.Search(row.Search, row.SearchOwnerType, own: kind == "search", ownerGivenName: row.SearchOwnerFirstName),
                    row.Property.Id, row.Search.Id, evaluation.Eligible ? evaluation.Score : 0,
                    evaluation.Eligible ? evaluation.Reasons : [], false,
                    row.Decision.CreatedAt, row.Decision.CreatedAt, "liked", row.RejectedAt.HasValue ? "passed" : null,
                    null, evaluation.Eligible, evaluation.IsExact,
                    MatchingRanking.ValueForMoney(row.Property), MatchingRanking.Prepare(row.Search, sellerPerspective: kind == "property").Specificity,
                    evaluation.MatchDetails, row.Decision.Id, LikeRefundPolicy.Deadline(row.Decision),
                    rank == 2, row.Decision.Charged, row.Decision.RefundedAt,
                    row.Decision.RecipientSeenAt <= position.Snapshot ? row.Decision.RecipientSeenAt : null,
                    row.RejectedAt, rank == 1 ? "rejected" : rank == 2 ? "expired" : "pending",
                    row.Decision.Id, row.Decision.CreatedAt, row.ReplyId, row.RejectedAt, row.RejectedAt.HasValue ? false : null);
            }).ToArray();
            var nextCursor = hasMore ? position.Encode(selected[^1].Decision.CreatedAt, selected[^1].Decision.Id, ordering == "date" ? 0 : DisplayRank(selected[^1], position.Snapshot)) : null;
            await snapshot.CommitAsync(cancellationToken);
            return Results.Ok(new { active = (object)new { kind, id }, items, total, offset = page.Offset, limit = page.Limit,
                hasMore, nextCursor, snapshotAt = position.Snapshot, sort = ordering });
        });
        return api;
    }
}
