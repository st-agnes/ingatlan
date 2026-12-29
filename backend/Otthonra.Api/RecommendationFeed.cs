using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record RecommendationActive(string Kind, Guid Id);
public sealed record RecommendationResponse(RecommendationActive? Active, FeedItem[] Items, bool HasApproximate,
    bool RequiresApproximateConsent, string Stage, int SellerLikeCost, int LikeCost,
    bool HasJudged = false, bool HasRejected = false, bool ReviewRejected = false, string? NextCursor = null);

/// <summary>
/// MySQL filters, scores and orders the complete eligible candidate set. Only
/// the selected top fifty IDs/ranking values are read; full cards and detailed
/// explanations are fetched for those IDs in the same consistent snapshot.
/// </summary>
public static class RecommendationFeed
{
    public const int PageSize = 50;
    public const int MinimumScore = 20;

    public static async Task<RecommendationResponse> GetAsync(AppDb db, User user, bool includeApproximate = false,
        CancellationToken cancellationToken = default, bool reviewRejected = false, string? cursor = null)
    {
        if (db.Database.CurrentTransaction is not null)
            return await BuildAsync(db,user,cancellationToken,reviewRejected,cursor);
        await using var snapshot = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,cancellationToken);
        var result = await BuildAsync(db,user,cancellationToken,reviewRejected,cursor);
        await snapshot.CommitAsync(cancellationToken);
        return result;
    }

    private static async Task<RecommendationResponse> BuildAsync(AppDb db, User user, CancellationToken cancellationToken, bool reviewRejected, string? cursor)
    {
        var active=await ActiveAsync(db,user,cancellationToken);
        if(active.Property is null && active.Search is null)
            return new(null,[],false,false,"empty",Rules.SellerLikeCost,0);
        var buyer=active.Search is not null;
        if (active.Property?.Paused == true || active.Search?.Paused == true)
            return new(new(buyer ? "search" : "property", buyer ? active.Search!.Id : active.Property!.Id), [], false, false,
                "paused", Rules.SellerLikeCost, AccountTypes.LikeCost(user.AccountType, user.ActiveKind));
        if (!reviewRejected && !string.IsNullOrEmpty(cursor)) throw new ApiException(400, "A lapozó csak az elutasított találatokhoz használható.");
        var position = DecodeReviewCursor(cursor, user);
        var reviewSnapshot = position?.Snapshot ?? NotificationVisits.Normalize(DateTime.UtcNow);
        var exactPhase = position?.Exact != false;
        RecommendationSql.RankedPair[] selected = exactPhase
            ? await RecommendationSql.SelectAsync(db,user,active.Property,active.Search,exact:true,cancellationToken,reviewRejected,position,reviewSnapshot)
            : [];
        var stage=selected.Length>0?"exact":"empty";
        // Exact pages never rank or scan partial candidates. Once the exact
        // phase is exhausted, continue automatically with the same bounded
        // partial query; legacy includeApproximate flags no longer gate it.
        if(selected.Length==0)
        {
            selected=await RecommendationSql.SelectAsync(db,user,active.Property,active.Search,exact:false,cancellationToken,reviewRejected,
                exactPhase ? null : position,reviewSnapshot);
            if(selected.Length>0)stage="approximate";
        }
        var hasApproximate=stage=="approximate";
        var items=await CardsAsync(db,selected,buyer,cancellationToken);
        var hasJudged = false; var hasRejected = false;
        if (selected.Length == 0)
        {
            var judgments = db.Decisions.AsNoTracking().Where(row => row.ActorUserId == user.Id
                && row.ActorKind == user.ActiveKind && (buyer ? row.SearchRequestId == active.Search!.Id : row.PropertyId == active.Property!.Id));
            hasJudged = await judgments.AnyAsync(cancellationToken);
            hasRejected = hasJudged && await judgments.AnyAsync(row => !row.Liked, cancellationToken);
        }
        return new(new(buyer?"search":"property",buyer?active.Search!.Id:active.Property!.Id),items,
            hasApproximate,false,stage,Rules.SellerLikeCost,
            AccountTypes.LikeCost(user.AccountType,user.ActiveKind),hasJudged,hasRejected,reviewRejected,
            reviewRejected && selected.Length > 0 && (stage == "exact" || selected.Length == PageSize)
                ? EncodeReviewCursor(user, selected[^1], reviewSnapshot) : null);
    }

    private sealed record ReviewCursor(Guid UserId, string Kind, Guid ActiveId, RecommendationSql.ReviewAfter Position);
    private static RecommendationSql.ReviewAfter? DecodeReviewCursor(string? cursor, User user)
    {
        if (string.IsNullOrEmpty(cursor)) return null;
        if (cursor.Length > 2048) throw new ApiException(400, "Érvénytelen lapozó.");
        try
        {
            var padded = cursor.Replace('-', '+').Replace('_', '/');
            padded = padded.PadRight((padded.Length + 3) / 4 * 4, '=');
            var parsed = JsonSerializer.Deserialize<ReviewCursor>(Convert.FromBase64String(padded));
            if (parsed is null || parsed.Position is null || parsed.UserId != user.Id || parsed.Kind != user.ActiveKind
                || parsed.ActiveId != user.ActiveEntityId || parsed.Position.Score is < MinimumScore or > 100
                || parsed.Position.PropertyId == Guid.Empty || parsed.Position.SearchRequestId == Guid.Empty)
                throw new ApiException(400, "A lapozó már nem ehhez a profilhoz tartozik.");
            return parsed.Position;
        }
        catch (Exception error) when (error is JsonException or FormatException or ArgumentException)
        { throw new ApiException(400, "Érvénytelen lapozó."); }
    }
    private static string EncodeReviewCursor(User user, RecommendationSql.RankedPair last, DateTime snapshot)
    {
        var position = new RecommendationSql.ReviewAfter(snapshot, last.IsExact, last.Score, last.LikedYou,
            last.ValueForMoney, last.Specificity, last.PropertyId, last.SearchRequestId);
        return Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(new ReviewCursor(user.Id, user.ActiveKind!, user.ActiveEntityId!.Value, position)))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    public static async Task<bool> HasExactUnseenAsync(AppDb db, User user, CancellationToken cancellationToken=default)
    {
        var active=await ActiveAsync(db,user,cancellationToken);
        return (active.Property is not null || active.Search is not null)
            && await RecommendationSql.ExistsAsync(db,user,active.Property,active.Search,exact:true,cancellationToken);
    }

    /// <summary>Parameterized final-ranking SQL for diagnostics/tests, without reading the database.</summary>
    public static string CandidateQuerySql(AppDb db, User user, Property? property=null, SearchRequest? search=null) =>
        RecommendationSql.Build(user,property,search).Text;

    private static async Task<(Property? Property,SearchRequest? Search)> ActiveAsync(AppDb db,User user,CancellationToken cancellationToken)
    {
        if(user.ActiveKind=="search")return(null,await db.SearchRequests.AsNoTracking().SingleOrDefaultAsync(search=>
            search.Id==user.ActiveEntityId&&search.OwnerId==user.Id&&!search.Archived,cancellationToken));
        if(user.ActiveKind=="property")return(await db.Properties.AsNoTracking().SingleOrDefaultAsync(property=>
            property.Id==user.ActiveEntityId&&property.OwnerId==user.Id&&!property.Archived,cancellationToken),null);
        return(null,null);
    }

    private static async Task<FeedItem[]> CardsAsync(AppDb db,RecommendationSql.RankedPair[] candidates,bool buyer,CancellationToken cancellationToken)
    {
        if(candidates.Length==0)return [];
        var propertyIds=candidates.Select(candidate=>candidate.PropertyId).Distinct().ToArray();
        var searchIds=candidates.Select(candidate=>candidate.SearchRequestId).Distinct().ToArray();
        var properties=await db.Properties.AsNoTracking().Where(property=>propertyIds.Contains(property.Id)).ToDictionaryAsync(property=>property.Id,cancellationToken);
        var searches=await db.SearchRequests.AsNoTracking().Where(search=>searchIds.Contains(search.Id)).ToDictionaryAsync(search=>search.Id,cancellationToken);
        var ownerIds=properties.Values.Select(property=>property.OwnerId).Concat(searches.Values.Select(search=>search.OwnerId)).Distinct().ToArray();
        var owners=await db.Users.AsNoTracking().Where(owner=>ownerIds.Contains(owner.Id))
            .Select(owner=>new{owner.Id,owner.FirstName,owner.AccountType}).ToDictionaryAsync(owner=>owner.Id,cancellationToken);
        // Only the final card pairs need request metadata. One bounded read
        // supplies the exact original deadline without per-card/API lookups.
        var oppositeKind=buyer?"property":"search";
        var decisions=await db.Decisions.AsNoTracking().Where(decision=>
            propertyIds.Contains(decision.PropertyId)&&searchIds.Contains(decision.SearchRequestId))
            .Select(decision=>new{decision.Id,decision.PropertyId,decision.SearchRequestId,decision.ActorKind,decision.ActorUserId,
                decision.Liked,decision.CreatedAt,decision.RecipientSeenAt}).ToListAsync(cancellationToken);
        var incomingByPair=decisions.Where(decision=>decision.ActorKind==oppositeKind&&decision.ActorUserId==(buyer
            ?properties[decision.PropertyId].OwnerId:searches[decision.SearchRequestId].OwnerId))
            .ToDictionary(decision=>(decision.PropertyId,decision.SearchRequestId));
        var ownByPair=decisions.Where(decision=>decision.ActorKind!=oppositeKind)
            .ToDictionary(decision=>(decision.PropertyId,decision.SearchRequestId));
        var now=DateTime.UtcNow;
        var prepared=searches.Values.ToDictionary(search=>search.Id,search=>MatchingRanking.Prepare(search,sellerPerspective:!buyer));
        return candidates.Select(candidate=>{
            var property=properties[candidate.PropertyId];var search=searches[candidate.SearchRequestId];
            var seller=owners[property.OwnerId];var seeker=owners[search.OwnerId];
            var evaluation=MatchingRanking.Evaluate(property,prepared[search.Id],locationDistanceKm:candidate.LocationDistanceKm);
            var opposite=incomingByPair.GetValueOrDefault((property.Id,search.Id));
            var own=ownByPair.GetValueOrDefault((property.Id,search.Id));
            var incoming=opposite?.Liked==true?opposite:null;
            var deadline=incoming?.CreatedAt.AddDays(LikeRefundPolicy.ResponseDays);
            return new FeedItem(Dto.Property(property,!buyer,seller.AccountType,ownerGivenName:seller.FirstName),
                Dto.Search(search,seeker.AccountType,own:buyer,ownerGivenName:seeker.FirstName),property.Id,search.Id,
                candidate.Score,evaluation.Reasons,candidate.LikedYou,candidate.IsExact,candidate.ValueForMoney,candidate.Specificity,evaluation.MatchDetails,
                incoming?.Id,incoming?.RecipientSeenAt,deadline,deadline.HasValue&&deadline<=now,incoming?.CreatedAt,
                own?.Id,own?.CreatedAt,own is null?null:own.Liked?"liked":"passed",opposite?.Id,opposite?.CreatedAt,opposite?.Liked);
        }).ToArray();
    }
}
