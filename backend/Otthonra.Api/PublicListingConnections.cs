using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record ListingConnectionContact(Guid Id, string Name, string Email, string Phone, string AccountType);
public sealed record ListingConnectionProfile(Guid Id, string Title, string PublicListingKey);
public sealed record ListingConnection(bool Connected, Guid? MatchId = null, ListingConnectionContact? Contact = null,
    ListingConnectionProfile? Property = null, ListingConnectionProfile? SearchRequest = null, DateTime? SeenAt = null);
public sealed record ListingConnectionRow(Guid MatchId, DateTime CreatedAt,
    Guid PropertyId, string PropertyTitle, string? PropertyKey,
    Guid SearchRequestId, string SearchTitle, string? SearchKey,
    Guid ContactId, string ContactName, string Email, string Phone, string AccountType, DateTime? SeenAt);
public sealed class ListingConnectionPair
{
    public required Match Match { get; init; }
    public required Property Property { get; init; }
    public required SearchRequest Search { get; init; }
}

/// <summary>Existing contact access belongs to the viewed matched pair, independently of the active profile.</summary>
public static class PublicListingConnections
{
    // Ownership is immutable and remains significant after an owned profile is
    // archived. Archiving must not make an established connection repeatable.
    public static IQueryable<ListingConnectionPair> Pairs(IQueryable<Match> matches,
        IQueryable<Property> properties, IQueryable<SearchRequest> searches) =>
        from match in matches
        join property in properties on match.PropertyId equals property.Id
        join search in searches on match.SearchRequestId equals search.Id
        select new ListingConnectionPair { Match = match, Property = property, Search = search };

    public static IQueryable<ListingConnectionPair> PairMatches(IQueryable<Match> matches,
        IQueryable<Property> properties, IQueryable<SearchRequest> searches,
        Guid propertyId, Guid searchRequestId, Guid sellerId, Guid buyerId) =>
        Pairs(matches, properties, searches).Where(row =>
            row.Property.OwnerId == sellerId && row.Search.OwnerId == buyerId
            && (row.Match.PropertyId == propertyId || row.Match.SearchRequestId == searchRequestId));

    public static Task<bool> HasConnectionAsync(AppDb db, Property property, SearchRequest search,
        CancellationToken cancellationToken = default) =>
        PairMatches(db.Matches.AsNoTracking(), db.Properties.AsNoTracking(), db.SearchRequests.AsNoTracking(),
            property.Id, search.Id, property.OwnerId, search.OwnerId).AnyAsync(cancellationToken);

    // The pair is an authenticated, live candidate. This projection may return
    // an older counterpart owned by the same participant: that is the existing
    // connection which blocks a duplicate, not a match for the new pair.
    public static IQueryable<ListingConnectionRow> ForPair(IQueryable<Match> matches, IQueryable<Property> properties,
        IQueryable<SearchRequest> searches, IQueryable<User> users, Guid viewerId,
        Guid propertyId, Guid searchRequestId, Guid sellerId, Guid buyerId) =>
        from row in PairMatches(matches, properties, searches, propertyId, searchRequestId, sellerId, buyerId)
        join contact in users on (row.Property.OwnerId == viewerId ? row.Search.OwnerId : row.Property.OwnerId) equals contact.Id
        where sellerId != buyerId && (viewerId == sellerId || viewerId == buyerId) && contact.Id != viewerId
        orderby (row.Match.PropertyId == propertyId && row.Match.SearchRequestId == searchRequestId) descending,
            row.Match.CreatedAt descending, row.Match.Id descending
        select new ListingConnectionRow(row.Match.Id, row.Match.CreatedAt,
            row.Property.Id, row.Property.Title, row.Property.PublicListingKey,
            row.Search.Id, row.Search.Title, row.Search.PublicListingKey,
            contact.Id, contact.LastName == "" ? contact.FirstName : contact.LastName + " " + contact.FirstName,
            contact.Email, contact.Phone, contact.AccountType,
            row.Property.OwnerId == viewerId ? row.Match.SellerSeenAt : row.Match.BuyerSeenAt);

    public static IEndpointRouteBuilder MapListingConnectionEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/listings/{kind}/{key}/connection", async Task<IResult>
            (string kind, string key, AppDb db, ClaimsPrincipal principal, HttpContext context, CancellationToken cancellationToken) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            if (!PublicListings.ValidKey(kind, key)) return Results.NotFound();
            Guid? listingId = kind == "property"
                ? await db.Properties.AsNoTracking().Where(row => row.PublicListingKey == key && !row.Archived)
                    .Select(row => (Guid?)row.Id).SingleOrDefaultAsync(cancellationToken)
                : await db.SearchRequests.AsNoTracking().Where(row => row.PublicListingKey == key && !row.Archived)
                    .Select(row => (Guid?)row.Id).SingleOrDefaultAsync(cancellationToken);
            if (listingId is null) return Results.NotFound();
            // No recommendations, geometry, message history or mutable active
            // state is needed. Read at most one authorized existing match.
            var row = await ForListing(db.Matches.AsNoTracking(), db.Properties.AsNoTracking(), db.SearchRequests.AsNoTracking(),
                db.Users.AsNoTracking(), principal.UserId(), kind, listingId.Value).FirstOrDefaultAsync(cancellationToken);
            return Results.Ok(From(row));
        }).RequireAuthorization();
        return endpoints;
    }

    public static IQueryable<ListingConnectionRow> ForListing(IQueryable<Match> matches, IQueryable<Property> properties,
        IQueryable<SearchRequest> searches, IQueryable<User> users, Guid viewerId, string kind, Guid listingId)
    {
        // The entity on the viewer's side may be archived: a deletion must not
        // erase an already established conversation. The viewed foreign entity
        // must still be live. Never grant access based on owner identity alone.
        return from match in matches
            join property in properties on match.PropertyId equals property.Id
            join search in searches on match.SearchRequestId equals search.Id
            join contact in users on (kind == "property" ? property.OwnerId : search.OwnerId) equals contact.Id
            where property.OwnerId != search.OwnerId && contact.Id != viewerId
                && (kind == "property" && property.Id == listingId && !property.Archived && search.OwnerId == viewerId
                    || kind == "search" && search.Id == listingId && !search.Archived && property.OwnerId == viewerId)
            orderby match.CreatedAt descending, match.Id descending
            select new ListingConnectionRow(match.Id, match.CreatedAt,
                property.Id, property.Title, property.PublicListingKey, search.Id, search.Title, search.PublicListingKey,
                contact.Id, contact.LastName == "" ? contact.FirstName : contact.LastName + " " + contact.FirstName, contact.Email, contact.Phone, contact.AccountType,
                property.OwnerId == viewerId ? match.SellerSeenAt : match.BuyerSeenAt);
    }

    public static ListingConnection From(ListingConnectionRow? row) => row is null ? new(false) : new(true, row.MatchId,
        new(row.ContactId, row.ContactName, row.Email, row.Phone, row.AccountType),
        new(row.PropertyId, PublicListings.Title(row.PropertyTitle, "Eladó ingatlan"), row.PropertyKey ?? PublicLanding.SourceKey("property", row.PropertyId)),
        new(row.SearchRequestId, PublicListings.Title(row.SearchTitle, "Keresés"), row.SearchKey ?? PublicLanding.SourceKey("search", row.SearchRequestId)), row.SeenAt);
}
