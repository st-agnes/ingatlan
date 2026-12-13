namespace Otthonra.Api;

/// <summary>Recipient read receipts are independent from account activity notifications.</summary>
public static class ConversationMessages
{
    public const int MaximumReadIds = 500;

    public static Guid[] DisplayedIds(Guid[]? messageIds)
    {
        // A missing snapshot must never mean "everything currently unread".
        if (messageIds is null || messageIds.Length > MaximumReadIds || messageIds.Contains(Guid.Empty))
            throw new ApiException(400, "Legfeljebb 500 megjelenített üzenet azonosítója szükséges.");
        return messageIds.Distinct().ToArray();
    }

    // Keep historical conversations readable after an owned profile is archived,
    // independent of the currently active profile and current matching eligibility.
    public static IQueryable<Match> OwnedMatches(AppDb db, Guid userId) =>
        from match in db.Matches
        join property in db.Properties on match.PropertyId equals property.Id
        join search in db.SearchRequests on match.SearchRequestId equals search.Id
        where property.OwnerId == userId || search.OwnerId == userId
        select match;

    public static IQueryable<Message> Unread(IQueryable<Message> messages, Guid matchId, Guid recipientId) =>
        messages.Where(message => message.MatchId == matchId && message.ReadAt == null && message.SenderId != recipientId);

    public static IQueryable<Message> DisplayedUnread(IQueryable<Message> messages, Guid matchId, Guid recipientId, Guid[] displayedIds) =>
        Unread(messages, matchId, recipientId).Where(message => displayedIds.Contains(message.Id));

    public static IQueryable<Message> UnreadInMatches(IQueryable<Message> messages, Guid[] matchIds, Guid recipientId) =>
        messages.Where(message => matchIds.Contains(message.MatchId) && message.ReadAt == null && message.SenderId != recipientId);

    // Translates to one partitioned top-one SQL query. Never load all histories
    // to select a preview, and make timestamp ties deterministic in the database.
    public static IQueryable<Message> LatestInMatches(IQueryable<Message> messages, Guid[] matchIds) =>
        messages.Where(message => matchIds.Contains(message.MatchId)).GroupBy(message => message.MatchId)
            .Select(group => group.OrderByDescending(message => message.CreatedAt).ThenByDescending(message => message.Id).First());
}
