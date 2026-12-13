using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record ProfileActivityItem(string Kind, Guid Id, int PendingIncomingLikeCount,
    int UnreadMessageCount, int UnseenMatchCount, int UnseenIncomingLikeCount = 0,
    int TotalMatchCount = 0, int ConversationCount = 0);

public sealed class ProfileActivityKey
{
    public required string Kind { get; init; }
    public Guid Id { get; init; }
}

public sealed class ProfileActivityCount
{
    public required string Kind { get; init; }
    public Guid Id { get; init; }
    public int Count { get; init; }
}
public sealed class ProfileIncomingCounts
{
    public required string Kind { get; init; }
    public Guid Id { get; init; }
    public int Pending { get; init; }
    public int Unseen { get; init; }
}
public sealed class ProfileMatchCounts
{
    public required string Kind { get; init; }
    public Guid Id { get; init; }
    public int Total { get; init; }
    public int Unseen { get; init; }
    public int Conversations { get; init; }
}

/// <summary>Compact activity for all live owned profiles, independent of activation.</summary>
public static class ProfileActivity
{
    public static IQueryable<ProfileActivityKey> OwnedProfiles(AppDb db, Guid ownerId) =>
        db.Properties.AsNoTracking().Where(profile => profile.OwnerId == ownerId && !profile.Archived)
            .Select(profile => new ProfileActivityKey { Kind = "property", Id = profile.Id })
        .Concat(db.SearchRequests.AsNoTracking().Where(profile => profile.OwnerId == ownerId && !profile.Archived)
            .Select(profile => new ProfileActivityKey { Kind = "search", Id = profile.Id }));

    public static IQueryable<ProfileActivityCount> PendingIncomingLikes(AppDb db, Guid ownerId) =>
        IncomingLikes.AwaitingProfiles(db, ownerId, "property").GroupBy(row => row.Property.Id)
            .Select(group => new ProfileActivityCount { Kind = "property", Id = group.Key, Count = group.Count() })
        .Concat(IncomingLikes.AwaitingProfiles(db, ownerId, "search").GroupBy(row => row.Search.Id)
            .Select(group => new ProfileActivityCount { Kind = "search", Id = group.Key, Count = group.Count() }));

    public static IQueryable<ProfileIncomingCounts> IncomingCounts(AppDb db, Guid ownerId, DateTime? now = null)
    {
        var cutoff = (now ?? DateTime.UtcNow).AddDays(-LikeRefundPolicy.ResponseDays);
        return IncomingLikes.AwaitingProfiles(db, ownerId, "property").GroupBy(row => row.Property.Id)
            .Select(group => new ProfileIncomingCounts { Kind = "property", Id = group.Key,
                Pending = group.Count(), Unseen = group.Count(row => row.Decision.RecipientSeenAt == null && row.Decision.CreatedAt > cutoff) })
        .Concat(IncomingLikes.AwaitingProfiles(db, ownerId, "search").GroupBy(row => row.Search.Id)
            .Select(group => new ProfileIncomingCounts { Kind = "search", Id = group.Key,
                Pending = group.Count(), Unseen = group.Count(row => row.Decision.RecipientSeenAt == null && row.Decision.CreatedAt > cutoff) }));
    }

    public static IQueryable<ProfileMatchCounts> MatchCounts(AppDb db, Guid ownerId)
    {
        var properties = from match in db.Matches.AsNoTracking()
            join profile in db.Properties.AsNoTracking() on match.PropertyId equals profile.Id
            where profile.OwnerId == ownerId && !profile.Archived
            group match by profile.Id into matches
            select new ProfileMatchCounts { Kind = "property", Id = matches.Key,
                Total = matches.Count(), Unseen = matches.Count(match => match.SellerSeenAt == null),
                Conversations = matches.Count(match => db.Messages.Any(message => message.MatchId == match.Id)) };
        var searches = from match in db.Matches.AsNoTracking()
            join profile in db.SearchRequests.AsNoTracking() on match.SearchRequestId equals profile.Id
            where profile.OwnerId == ownerId && !profile.Archived
            group match by profile.Id into matches
            select new ProfileMatchCounts { Kind = "search", Id = matches.Key,
                Total = matches.Count(), Unseen = matches.Count(match => match.BuyerSeenAt == null),
                Conversations = matches.Count(match => db.Messages.Any(message => message.MatchId == match.Id)) };
        return properties.Concat(searches);
    }

    public static IQueryable<ProfileActivityCount> UnreadMessages(AppDb db, Guid ownerId)
    {
        var received = db.Messages.AsNoTracking().Where(message => message.ReadAt == null && message.SenderId != ownerId);
        var propertyMessages = from message in received
            join match in db.Matches.AsNoTracking() on message.MatchId equals match.Id
            join profile in db.Properties.AsNoTracking() on match.PropertyId equals profile.Id
            where profile.OwnerId == ownerId && !profile.Archived
            group message by profile.Id into messages
            select new ProfileActivityCount { Kind = "property", Id = messages.Key, Count = messages.Count() };
        var searchMessages = from message in received
            join match in db.Matches.AsNoTracking() on message.MatchId equals match.Id
            join profile in db.SearchRequests.AsNoTracking() on match.SearchRequestId equals profile.Id
            where profile.OwnerId == ownerId && !profile.Archived
            group message by profile.Id into messages
            select new ProfileActivityCount { Kind = "search", Id = messages.Key, Count = messages.Count() };
        return propertyMessages.Concat(searchMessages);
    }

    public static IQueryable<ProfileActivityCount> UnseenMatches(AppDb db, Guid ownerId)
    {
        var propertyMatches = from match in db.Matches.AsNoTracking()
            join profile in db.Properties.AsNoTracking() on match.PropertyId equals profile.Id
            where profile.OwnerId == ownerId && !profile.Archived && match.SellerSeenAt == null
            group match by profile.Id into matches
            select new ProfileActivityCount { Kind = "property", Id = matches.Key, Count = matches.Count() };
        var searchMatches = from match in db.Matches.AsNoTracking()
            join profile in db.SearchRequests.AsNoTracking() on match.SearchRequestId equals profile.Id
            where profile.OwnerId == ownerId && !profile.Archived && match.BuyerSeenAt == null
            group match by profile.Id into matches
            select new ProfileActivityCount { Kind = "search", Id = matches.Key, Count = matches.Count() };
        return propertyMatches.Concat(searchMatches);
    }

    public static async Task<ProfileActivityItem[]> GetAsync(AppDb db, Guid ownerId, CancellationToken cancellationToken)
    {
        // Four fixed SQL projections return at most one scalar row per owned
        // live profile per category. No message bodies, cards or geometry load.
        var profiles = await OwnedProfiles(db, ownerId).ToArrayAsync(cancellationToken);
        if (profiles.Length == 0) return [];
        var incoming = await IncomingCounts(db, ownerId).ToArrayAsync(cancellationToken);
        var unread = await UnreadMessages(db, ownerId).ToArrayAsync(cancellationToken);
        var matches = await MatchCounts(db, ownerId).ToArrayAsync(cancellationToken);
        return Compose(profiles, incoming.Select(row => new ProfileActivityCount { Kind = row.Kind, Id = row.Id, Count = row.Pending }), unread,
            matches.Select(row => new ProfileActivityCount { Kind = row.Kind, Id = row.Id, Count = row.Unseen }),
            incoming.Select(row => new ProfileActivityCount { Kind = row.Kind, Id = row.Id, Count = row.Unseen }),
            matches.Select(row => new ProfileActivityCount { Kind = row.Kind, Id = row.Id, Count = row.Total }),
            matches.Select(row => new ProfileActivityCount { Kind = row.Kind, Id = row.Id, Count = row.Conversations }));
    }

    public static ProfileActivityItem[] Compose(IEnumerable<ProfileActivityKey> profiles,
        IEnumerable<ProfileActivityCount> pending, IEnumerable<ProfileActivityCount> unread,
        IEnumerable<ProfileActivityCount> unseen, IEnumerable<ProfileActivityCount>? unseenIncoming = null,
        IEnumerable<ProfileActivityCount>? totalMatches = null, IEnumerable<ProfileActivityCount>? conversations = null)
    {
        var pendingCounts = pending.ToDictionary(row => (row.Kind, row.Id), row => row.Count);
        var unreadCounts = unread.ToDictionary(row => (row.Kind, row.Id), row => row.Count);
        var unseenCounts = unseen.ToDictionary(row => (row.Kind, row.Id), row => row.Count);
        var incomingCounts = (unseenIncoming ?? []).ToDictionary(row => (row.Kind, row.Id), row => row.Count);
        var matchCounts = (totalMatches ?? []).ToDictionary(row => (row.Kind, row.Id), row => row.Count);
        var conversationCounts = (conversations ?? []).ToDictionary(row => (row.Kind, row.Id), row => row.Count);
        return profiles.Select(profile => new ProfileActivityItem(profile.Kind, profile.Id,
            pendingCounts.GetValueOrDefault((profile.Kind, profile.Id)),
            unreadCounts.GetValueOrDefault((profile.Kind, profile.Id)),
            unseenCounts.GetValueOrDefault((profile.Kind, profile.Id)),
            incomingCounts.GetValueOrDefault((profile.Kind, profile.Id)),
            matchCounts.GetValueOrDefault((profile.Kind, profile.Id)),
            conversationCounts.GetValueOrDefault((profile.Kind, profile.Id))))
            .OrderBy(profile => profile.Kind).ThenBy(profile => profile.Id).ToArray();
    }
}
