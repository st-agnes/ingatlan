using System.Data;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record ListingProfileOption(ListingActiveSummary Profile, int Score, bool IsExact,
    bool Compatible, bool IsActive, bool AlreadyConnected = false, MatchCriterion[]? MatchDetails = null);
public sealed record ListingProfileOptionsPage(string Kind, ListingProfileOption[] Items, int Total,
    int Offset, int Limit, bool HasMore, string? UnavailableReason = null, int UnfilteredTotal = 0);
public sealed record ListingEntrySummary(string Kind, ListingProfileOption? Active, ListingProfileOption[] Alternatives,
    int Total, ListingConnection? Connection = null, string? UnavailableReason = null);

/// <summary>Read-only, owner-scoped profile choices for one public counterpart.</summary>
public static class ListingProfileOptions
{
    public const int MaximumQueryLength = 120;

    public static string Query(string? value)
    {
        var query = value?.Trim() ?? "";
        if (query.Length > MaximumQueryLength)
            throw new ApiException(400, "A cím szerinti keresés legfeljebb 120 karakter lehet.");
        return query;
    }

    public static IQueryable<Property> OwnedProperties(AppDb db, Guid userId, string? q = null)
    {
        var query = Query(q);
        var owned = db.Properties.AsNoTracking().Where(row => row.OwnerId == userId && !row.Archived);
        return query.Length == 0 ? owned : owned.Where(row => row.Title.Contains(query));
    }

    public static IQueryable<SearchRequest> OwnedSearches(AppDb db, Guid userId, string? q = null)
    {
        var query = Query(q);
        var owned = db.SearchRequests.AsNoTracking().Where(row => row.OwnerId == userId && !row.Archived);
        return query.Length == 0 ? owned : owned.Where(row => row.Title.Contains(query));
    }

    public static (int Offset, int Limit) Page(int? offset, int? limit)
    {
        var start = offset ?? 0; var count = limit ?? 50;
        if (start is < 0 or > 1_000_000 || count is < 1 or > 50)
            throw new ApiException(400, "Érvénytelen lapozási beállítás.");
        return (start, count);
    }

    public static IEndpointRouteBuilder MapListingProfileOptionsEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/listings/{kind}/{key}/profiles", async Task<IResult>
            (string kind, string key, int? offset, int? limit, string? q, bool? rank, AppDb db, ClaimsPrincipal principal,
                HttpContext context, CancellationToken cancellationToken) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            if (!PublicListings.ValidKey(kind, key)) return Results.NotFound();
            var page = Page(offset, limit);
            var query = Query(q);
            var opposite = kind == "property" ? "search" : "property";
            await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, cancellationToken);
            var user = await db.Users.AsNoTracking().SingleAsync(row => row.Id == principal.UserId(), cancellationToken);
            Property? targetProperty = null; SearchRequest? targetSearch = null; User? targetOwner;
            if (kind == "property")
            {
                targetProperty = await db.Properties.AsNoTracking().SingleOrDefaultAsync(row => row.PublicListingKey == key && !row.Archived, cancellationToken);
                targetOwner = targetProperty is null ? null : await db.Users.AsNoTracking().SingleOrDefaultAsync(row => row.Id == targetProperty.OwnerId, cancellationToken);
                if (targetProperty is null || targetOwner is null || PublicListings.Property(targetProperty, targetOwner.AccountType, ownerGivenName: targetOwner.FirstName) is null) return Results.NotFound();
            }
            else
            {
                targetSearch = await db.SearchRequests.AsNoTracking().SingleOrDefaultAsync(row => row.PublicListingKey == key && !row.Archived, cancellationToken);
                targetOwner = targetSearch is null ? null : await db.Users.AsNoTracking().SingleOrDefaultAsync(row => row.Id == targetSearch.OwnerId, cancellationToken);
                if (targetSearch is null || targetOwner is null || PublicListings.Search(targetSearch, targetOwner.AccountType, ownerGivenName: targetOwner.FirstName) is null) return Results.NotFound();
            }
            ListingProfileOptionsPage Empty(string reason) => new(opposite, [], 0, page.Offset, page.Limit, false, reason);
            if (targetOwner.Id == user.Id) return Results.Ok(Empty("own_listing"));
            if (!AccountTypes.CanInteract(user.AccountType, targetOwner.AccountType)) return Results.Ok(Empty("agent_pair_forbidden"));

            if (rank == true)
            {
                var totalRanked = kind == "property" ? await OwnedSearches(db, user.Id, query).CountAsync(cancellationToken)
                    : await OwnedProperties(db, user.Id, query).CountAsync(cancellationToken);
                var all = query.Length == 0 ? totalRanked : kind == "property"
                    ? await OwnedSearches(db, user.Id).CountAsync(cancellationToken) : await OwnedProperties(db, user.Id).CountAsync(cancellationToken);
                var ranked = await RecommendationSql.SelectOwnedProfilesAsync(db, user, targetProperty, targetSearch,
                    new(page.Offset, page.Limit, query), cancellationToken);
                var options = await RankedOptionsAsync(db, user, targetProperty, targetSearch, ranked, cancellationToken);
                await snapshot.CommitAsync(cancellationToken);
                return Results.Ok(new ListingProfileOptionsPage(opposite, options, totalRanked, page.Offset, page.Limit,
                    page.Offset + options.Length < totalRanked, UnfilteredTotal: all));
            }

            int total; int unfilteredTotal; ListingProfileOption[] items;
            if (kind == "property")
            {
                var owned = OwnedSearches(db, user.Id, query);
                total = await owned.CountAsync(cancellationToken);
                unfilteredTotal = query.Length == 0 ? total : await OwnedSearches(db, user.Id).CountAsync(cancellationToken);
                var rows = await owned.OrderByDescending(row => user.ActiveKind == "search" && row.Id == user.ActiveEntityId)
                    .ThenBy(row => row.Title).ThenBy(row => row.Id).Skip(page.Offset).Take(page.Limit).ToArrayAsync(cancellationToken);
                var evaluated = await MatchingPairEvaluation.EvaluateManyAsync(db,
                    rows.Select(row => (Property: targetProperty!, Search: row)), includeReasons: false,
                    cancellationToken: cancellationToken);
                items = rows.Select(row => Option(PublicListingContext.ActiveSummary(null, row)!,
                    evaluated[(targetProperty!.Id, row.Id)], user.ActiveKind, user.ActiveEntityId)).ToArray();
            }
            else
            {
                var owned = OwnedProperties(db, user.Id, query);
                total = await owned.CountAsync(cancellationToken);
                unfilteredTotal = query.Length == 0 ? total : await OwnedProperties(db, user.Id).CountAsync(cancellationToken);
                var rows = await owned.OrderByDescending(row => user.ActiveKind == "property" && row.Id == user.ActiveEntityId)
                    .ThenBy(row => row.Title).ThenBy(row => row.Id).Skip(page.Offset).Take(page.Limit).ToArrayAsync(cancellationToken);
                var evaluated = await MatchingPairEvaluation.EvaluateManyAsync(db,
                    rows.Select(row => (Property: row, Search: targetSearch!)), sellerPerspective: true,
                    includeReasons: false, cancellationToken: cancellationToken);
                items = rows.Select(row => Option(PublicListingContext.ActiveSummary(row, null)!,
                    evaluated[(row.Id, targetSearch!.Id)], user.ActiveKind, user.ActiveEntityId)).ToArray();
            }
            await snapshot.CommitAsync(cancellationToken);
            return Results.Ok(new ListingProfileOptionsPage(opposite, items, total, page.Offset, page.Limit,
                page.Offset + items.Length < total, UnfilteredTotal: unfilteredTotal));
        }).RequireAuthorization();
        endpoints.MapGet("/api/listings/{kind}/{key}/entry", async Task<IResult>
            (string kind, string key, bool? forDecision, AppDb db, ClaimsPrincipal principal, HttpContext context, CancellationToken cancellationToken) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            if (!PublicListings.ValidKey(kind, key)) return Results.NotFound();
            await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, cancellationToken);
            var user = await db.Users.AsNoTracking().SingleAsync(row => row.Id == principal.UserId(), cancellationToken);
            Property? property = null; SearchRequest? search = null; User? owner;
            if (kind == "property")
            {
                property = await db.Properties.AsNoTracking().SingleOrDefaultAsync(row => row.PublicListingKey == key && !row.Archived, cancellationToken);
                owner = property is null ? null : await db.Users.AsNoTracking().SingleOrDefaultAsync(row => row.Id == property.OwnerId, cancellationToken);
                if (property is null || owner is null || PublicListings.Property(property, owner.AccountType, ownerGivenName: owner.FirstName) is null) return Results.NotFound();
            }
            else
            {
                search = await db.SearchRequests.AsNoTracking().SingleOrDefaultAsync(row => row.PublicListingKey == key && !row.Archived, cancellationToken);
                owner = search is null ? null : await db.Users.AsNoTracking().SingleOrDefaultAsync(row => row.Id == search.OwnerId, cancellationToken);
                if (search is null || owner is null || PublicListings.Search(search, owner.AccountType, ownerGivenName: owner.FirstName) is null) return Results.NotFound();
            }
            var opposite = kind == "property" ? "search" : "property";
            if (owner.Id == user.Id) return Results.Ok(new ListingEntrySummary(opposite, null, [], 0, UnavailableReason: "own_listing"));
            // Existing conversations stay available after an account policy or
            // active-profile change; only the viewed matched listing grants
            // this account-wide contact gate, never its other owner's listings.
            var connectionRow = await PublicListingConnections.ForListing(db.Matches.AsNoTracking(), db.Properties.AsNoTracking(),
                db.SearchRequests.AsNoTracking(), db.Users.AsNoTracking(), user.Id, kind, property?.Id ?? search!.Id)
                .FirstOrDefaultAsync(cancellationToken);
            if (connectionRow is not null)
                return Results.Ok(new ListingEntrySummary(opposite, null, [], 0, PublicListingConnections.From(connectionRow)));
            if (!AccountTypes.CanInteract(user.AccountType, owner.AccountType))
                return Results.Ok(new ListingEntrySummary(opposite, null, [], 0, UnavailableReason: "agent_pair_forbidden"));
            var total = kind == "property" ? await OwnedSearches(db, user.Id).CountAsync(cancellationToken)
                : await OwnedProperties(db, user.Id).CountAsync(cancellationToken);
            RecommendationSql.RankedOwnedProfile[] ranked = total == 0 ? [] : await RecommendationSql.SelectOwnedProfilesAsync(db, user, property, search,
                new(Summary: true, ForDecision: forDecision == true), cancellationToken);
            var options = await RankedOptionsAsync(db, user, property, search, ranked, cancellationToken);
            await snapshot.CommitAsync(cancellationToken);
            return Results.Ok(new ListingEntrySummary(opposite, options.SingleOrDefault(row => row.IsActive),
                options.Where(row => !row.IsActive).ToArray(), total));
        }).RequireAuthorization();
        return endpoints;
    }

    private static async Task<ListingProfileOption[]> RankedOptionsAsync(AppDb db, User user,
        Property? targetProperty, SearchRequest? targetSearch, RecommendationSql.RankedOwnedProfile[] ranked,
        CancellationToken cancellationToken)
    {
        if (ranked.Length == 0) return [];
        var ids = ranked.Select(row => row.Id).ToArray();
        var properties = targetProperty is null ? await OwnedProperties(db, user.Id).Where(row => ids.Contains(row.Id))
            .ToDictionaryAsync(row => row.Id, cancellationToken) : new Dictionary<Guid, Property>();
        var searches = targetSearch is null ? await OwnedSearches(db, user.Id).Where(row => ids.Contains(row.Id))
            .ToDictionaryAsync(row => row.Id, cancellationToken) : new Dictionary<Guid, SearchRequest>();
        // The global selector already computed original-polygon distances.
        // Format criteria for these at most50 chosen pairs without issuing the
        // same geographic query again or loading the remaining profile bodies.
        var prepared = new Dictionary<Guid, CompiledSearch>();
        return ranked.Select(row => {
            var profile = targetProperty is not null ? PublicListingContext.ActiveSummary(null, searches[row.Id])!
                : PublicListingContext.ActiveSummary(properties[row.Id], null)!;
            var search = targetSearch ?? searches[row.Id];
            if (!prepared.TryGetValue(search.Id, out var criteria))
                prepared.Add(search.Id, criteria = MatchingRanking.Prepare(search, sellerPerspective: targetSearch is not null));
            var evaluation = MatchingRanking.Evaluate(targetProperty ?? properties[row.Id], criteria, locationDistanceKm: row.LocationDistanceKm);
            return new ListingProfileOption(profile, row.Score, row.IsExact, row.Compatible,
                profile.Kind == user.ActiveKind && profile.Id == user.ActiveEntityId, row.AlreadyConnected, evaluation.MatchDetails);
        }).ToArray();
    }

    public static ListingProfileOption Option(ListingActiveSummary profile, MatchEvaluation evaluation,
        string? activeKind, Guid? activeId) => new(profile, evaluation.Eligible ? evaluation.Score : 0,
            evaluation.Eligible && evaluation.IsExact, evaluation.Eligible,
            profile.Kind == activeKind && profile.Id == activeId);
}
