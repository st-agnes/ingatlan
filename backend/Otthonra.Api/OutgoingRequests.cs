using System.Data;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record OutgoingRequestItem(object Property, object SearchRequest, Guid PropertyId, Guid SearchRequestId,
    int CompatibilityScore, string[] Reasons, bool LikedYou, DateTime SentAt, DateTime LikedAt,
    string MyDecision, string? ReplyDecision, Guid? MatchId, bool Compatible,
    bool IsExact, decimal ValueForMoney, int SearchSpecificity, MatchCriterion[] MatchDetails,
    Guid OutgoingDecisionId, DateTime ExpiresAt, bool IsExpired, int Charged, DateTime? RefundedAt);

/// <summary>Active-profile sent-request history, read directly in bounded SQL pages.</summary>
public static class OutgoingRequests
{
    public static IQueryable<IncomingLikeRow> Sent(AppDb db, User user)
    {
        var kind = user.ActiveKind; var activeId = user.ActiveEntityId;
        return from decision in db.Decisions.AsNoTracking()
            join property in db.Properties.AsNoTracking() on decision.PropertyId equals property.Id
            join search in db.SearchRequests.AsNoTracking() on decision.SearchRequestId equals search.Id
            join propertyOwner in db.Users.AsNoTracking() on property.OwnerId equals propertyOwner.Id
            join searchOwner in db.Users.AsNoTracking() on search.OwnerId equals searchOwner.Id
            where decision.Liked && decision.ActorKind == kind && decision.ActorUserId == user.Id
                && (kind == "property" && property.Id == activeId && property.OwnerId == user.Id
                    || kind == "search" && search.Id == activeId && search.OwnerId == user.Id)
                && property.OwnerId != search.OwnerId && !property.Archived && !search.Archived
                && !(propertyOwner.AccountType == AccountTypes.Agent && searchOwner.AccountType == AccountTypes.Agent)
            select new IncomingLikeRow {
                Decision = decision, Property = property, Search = search,
                PropertyOwnerType = propertyOwner.AccountType, SearchOwnerType = searchOwner.AccountType,
                PropertyOwnerFirstName = propertyOwner.FirstName, SearchOwnerFirstName = searchOwner.FirstName
            };
    }

    public static IOrderedQueryable<IncomingLikeRow> Ordered(IQueryable<IncomingLikeRow> query) =>
        query.OrderByDescending(row => row.Decision.CreatedAt).ThenByDescending(row => row.Decision.Id);

    public static IQueryable<IncomingLikeRow> After(IQueryable<IncomingLikeRow> query, ListingPageCursor position)
    {
        var lastId = position.Last.ToString("D");
        return query.Where(row => row.Decision.CreatedAt < position.Created
            || row.Decision.CreatedAt == position.Created && string.Compare(row.Decision.Id.ToString(), lastId) < 0);
    }

    public static RouteGroupBuilder MapOutgoingRequests(this RouteGroupBuilder api)
    {
        api.MapGet("/outgoing-likes", async (int? offset, int? limit, string? cursor, AppDb db,
            ClaimsPrincipal principal, TimeProvider clock, CancellationToken cancellationToken) =>
        {
            var page = ListingProfileOptions.Page(offset, limit);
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
                offset = page.Offset, limit = page.Limit, hasMore = false, nextCursor = (string?)null, snapshotAt = now });
            var position = ListingPageCursor.Read(cursor, "outgoing", user.Id, kind!, id!.Value, now);
            var sent = Sent(db, user).Where(row => row.Decision.CreatedAt <= position.Snapshot);
            var total = await sent.CountAsync(cancellationToken);
            var remaining = cursor is null ? sent : After(sent, position);
            var selected = await Ordered(remaining).Skip(cursor is null ? page.Offset : 0).Take(page.Limit + 1).ToListAsync(cancellationToken);
            var hasMore = selected.Count > page.Limit;
            if (hasMore) selected.RemoveAt(selected.Count - 1);
            var propertyIds = selected.Select(row => row.Property.Id).Distinct().ToArray();
            var searchIds = selected.Select(row => row.Search.Id).Distinct().ToArray();
            var oppositeKind = kind == "property" ? "search" : "property";
            var replies = await db.Decisions.AsNoTracking().Where(row => propertyIds.Contains(row.PropertyId)
                && searchIds.Contains(row.SearchRequestId) && row.ActorKind == oppositeKind)
                .Select(row => new { row.PropertyId, row.SearchRequestId, row.ActorUserId, row.Liked }).ToListAsync(cancellationToken);
            var replyByPair = replies.ToDictionary(row => (row.PropertyId, row.SearchRequestId));
            var matches = await db.Matches.AsNoTracking().Where(row => propertyIds.Contains(row.PropertyId)
                && searchIds.Contains(row.SearchRequestId)).Select(row => new { row.Id, row.PropertyId, row.SearchRequestId })
                .ToDictionaryAsync(row => (row.PropertyId, row.SearchRequestId), cancellationToken);
            var evaluations = await MatchingPairEvaluation.EvaluateManyAsync(db,
                selected.Select(row => (row.Property, row.Search)), sellerPerspective: kind == "property", cancellationToken: cancellationToken);
            var items = selected.Select(row => {
                var evaluation = evaluations[(row.Property.Id, row.Search.Id)];
                var reply = replyByPair.GetValueOrDefault((row.Property.Id, row.Search.Id));
                var validReply = reply is not null && reply.ActorUserId == (kind == "property" ? row.Search.OwnerId : row.Property.OwnerId);
                var matchId = matches.GetValueOrDefault((row.Property.Id, row.Search.Id))?.Id;
                return new OutgoingRequestItem(
                    Dto.Property(row.Property, ownerAccountType: row.PropertyOwnerType, ownerGivenName: row.PropertyOwnerFirstName),
                    Dto.Search(row.Search, row.SearchOwnerType, own: kind == "search", ownerGivenName: row.SearchOwnerFirstName),
                    row.Property.Id, row.Search.Id, evaluation.Eligible ? evaluation.Score : 0,
                    evaluation.Eligible ? evaluation.Reasons : [], false,
                    row.Decision.CreatedAt, row.Decision.CreatedAt, "liked", validReply ? reply!.Liked ? "liked" : "passed" : null,
                    matchId, evaluation.Eligible, evaluation.IsExact,
                    MatchingRanking.ValueForMoney(row.Property), MatchingRanking.Prepare(row.Search, sellerPerspective: kind == "property").Specificity,
                    evaluation.MatchDetails, row.Decision.Id, LikeRefundPolicy.Deadline(row.Decision),
                    !validReply && !matchId.HasValue && IncomingLikes.IsExpired(row.Decision, now),
                    row.Decision.Charged, row.Decision.RefundedAt);
            }).ToArray();
            var nextCursor = hasMore ? position.Encode(selected[^1].Decision.CreatedAt, selected[^1].Decision.Id) : null;
            await snapshot.CommitAsync(cancellationToken);
            return Results.Ok(new { active = (object)new { kind, id }, items, total, offset = page.Offset, limit = page.Limit,
                hasMore, nextCursor, snapshotAt = position.Snapshot });
        });
        return api;
    }
}
