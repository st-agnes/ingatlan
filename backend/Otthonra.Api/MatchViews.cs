namespace Otthonra.Api;

public sealed record MatchSeenReceipt(Guid Id, DateTime? SeenAt);
public sealed record IncomingSeenReceipt(Guid Id, DateTime? SeenAt);

/// <summary>First display of still-actionable interest, independent of notifications.</summary>
public static class IncomingLikeViews
{
    public static Guid[] DisplayedIds(Guid[]? ids)
    {
        if (ids is null || ids.Length > MatchViews.MaximumSeenIds || ids.Contains(Guid.Empty))
            throw new ApiException(400, "Legfeljebb 500 megjelenített kérelem azonosítója szükséges.");
        return ids.Distinct().ToArray();
    }

    public static void ValidateActive(IncomingSeenInput input, User user)
    {
        if (input.Kind is not ("property" or "search") || input.Id == Guid.Empty)
            throw new ApiException(400, "A megjelenített kérelmekhez egy saját aktív profil szükséges.");
        if (user.ActiveKind != input.Kind || user.ActiveEntityId != input.Id)
            throw new ApiException(409, "Az aktív profil időközben megváltozott.");
    }

    public static IQueryable<IncomingLikeRow> PendingDisplayed(AppDb db, User user, Guid[] ids, DateTime? snapshot = null) =>
        IncomingLikes.Listed(db, user, snapshot ?? DateTime.UtcNow).Where(row => ids.Contains(row.Decision.Id));
}

/// <summary>Explicit, per-recipient first-view receipts, independent of messages and notifications.</summary>
public static class MatchViews
{
    public const int MaximumSeenIds = 500;
    public static IQueryable<Match> After(IQueryable<Match> query, ListingPageCursor cursor)
    {
        var lastId = cursor.Last.ToString("D");
        return query.Where(row => row.CreatedAt < cursor.Created || row.CreatedAt == cursor.Created
            && string.Compare(row.Id.ToString(), lastId) < 0);
    }

    public static Guid[] DisplayedIds(Guid[]? matchIds)
    {
        if (matchIds is null || matchIds.Length > MaximumSeenIds || matchIds.Contains(Guid.Empty))
            throw new ApiException(400, "Legfeljebb 500 megjelenített kapcsolat azonosítója szükséges.");
        return matchIds.Distinct().ToArray();
    }

    public static IQueryable<Match> OwnedSide(AppDb db, Guid ownerId, Guid[] displayedIds, string kind)
    {
        // Keep account-wide historical authorization. The requested profile's
        // owner and exact displayed IDs constrain each recipient-side update.
        var matches = db.Matches.Where(match => displayedIds.Contains(match.Id));
        return kind == "property"
            ? matches.Where(match => db.Properties.Any(profile => profile.Id == match.PropertyId && profile.OwnerId == ownerId))
            : matches.Where(match => db.SearchRequests.Any(profile => profile.Id == match.SearchRequestId && profile.OwnerId == ownerId));
    }

    public static IQueryable<Match> UnseenOwnedSide(AppDb db, Guid ownerId, Guid[] displayedIds, string kind) =>
        kind == "property"
            ? OwnedSide(db, ownerId, displayedIds, kind).Where(match => match.SellerSeenAt == null)
            : OwnedSide(db, ownerId, displayedIds, kind).Where(match => match.BuyerSeenAt == null);
}
