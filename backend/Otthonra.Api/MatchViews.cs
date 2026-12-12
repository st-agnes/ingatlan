namespace Otthonra.Api;

public sealed record MatchSeenReceipt(Guid Id, DateTime? SeenAt);

/// <summary>Explicit, per-recipient first-view receipts, independent of messages and notifications.</summary>
public static class MatchViews
{
    public const int MaximumSeenIds = 500;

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
