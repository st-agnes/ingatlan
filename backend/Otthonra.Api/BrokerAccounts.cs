using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

/// <summary>Registration-only account identity and server-controlled decision pricing.</summary>
public static class AccountTypes
{
    public const string Private = "private";
    public const string Agent = "agent";
    public const string SuspectedAgentReason = "suspected_agent";

    public static string RegistrationType(string? value)
    {
        if (value is null) return Private; // Preserve older registration clients.
        var type = value.Trim().ToLowerInvariant();
        if (type is not (Private or Agent)) throw new ApiException(400, "Válassz a magánszemély és az ingatlanközvetítő fióktípus közül.");
        return type;
    }

    public static string PublicType(string? value) => value == Agent ? Agent : Private;
    public static int LikeCost(string accountType, string? kind) => kind switch
    {
        "property" => Rules.SellerLikeCost,
        "search" when accountType == Agent => Rules.AgentSearchLikeCost,
        _ => 0
    };

    public static bool CanInteract(string? firstType, string? secondType) =>
        PublicType(firstType) != Agent || PublicType(secondType) != Agent;

    public static int DecisionCost(string accountType, string? kind, bool liked) => liked ? LikeCost(accountType, kind) : 0;

    public static void ValidateReportTarget(Guid reporterId, Guid reportedUserId, string accountType, string? reason = null)
    {
        if (reporterId == reportedUserId) throw new ApiException(400, "A saját fiókodat nem jelentheted.");
        if (ReportReasons.Normalize(reason) == SuspectedAgentReason && accountType == Agent)
            throw new ApiException(400, "Ez a fiók már ingatlanközvetítőként szerepel.");
    }
}

public static class ReportReasons
{
    public const string MisleadingContent = "misleading_content";
    public const string OtherViolation = "other_violation";
    public const string NoLongerCurrent = "no_longer_current";
    public const string DuplicateListing = "duplicate_listing";
    public static readonly string[] Values = [AccountTypes.SuspectedAgentReason, MisleadingContent, NoLongerCurrent, DuplicateListing, OtherViolation];
    public static string Normalize(string? reason)
    {
        if (reason is null) return AccountTypes.SuspectedAgentReason;
        var value = reason.Trim().ToLowerInvariant();
        if (!Values.Contains(value)) throw new ApiException(400, "Érvénytelen jelentési ok.");
        return value;
    }
}

public static class IncomingLikes
{
    public static bool IsExpired(Decision decision, DateTime now) => LikeRefundPolicy.Deadline(decision) <= now;
    public static int DisplayRank(Decision decision, DateTime snapshot) => IsExpired(decision, snapshot) ? 2
        : decision.RecipientSeenAt is { } seen && seen < snapshot ? 1 : 0;
    public static IQueryable<IncomingLikeRow> ValidUnseen(IQueryable<IncomingLikeRow> query, DateTime now)
    {
        var cutoff = now.AddDays(-LikeRefundPolicy.ResponseDays);
        return query.Where(row => row.Decision.RecipientSeenAt == null && row.Decision.CreatedAt > cutoff);
    }
    public static IOrderedQueryable<IncomingLikeRow> Ordered(IQueryable<IncomingLikeRow> query, DateTime snapshot)
    {
        var cutoff = snapshot.AddDays(-LikeRefundPolicy.ResponseDays);
        return query.OrderBy(row => row.Decision.CreatedAt <= cutoff ? 2 : row.Decision.RecipientSeenAt != null && row.Decision.RecipientSeenAt < snapshot ? 1 : 0)
            .ThenByDescending(row => row.Decision.CreatedAt).ThenByDescending(row => row.Decision.Id);
    }
    public static IQueryable<IncomingLikeRow> After(IQueryable<IncomingLikeRow> query, ListingPageCursor cursor)
    {
        var cutoff = cursor.Snapshot.AddDays(-LikeRefundPolicy.ResponseDays);
        var lastId = cursor.Last.ToString("D");
        return query.Where(row =>
            (row.Decision.CreatedAt <= cutoff ? 2 : row.Decision.RecipientSeenAt != null && row.Decision.RecipientSeenAt < cursor.Snapshot ? 1 : 0) > cursor.Rank
            || (row.Decision.CreatedAt <= cutoff ? 2 : row.Decision.RecipientSeenAt != null && row.Decision.RecipientSeenAt < cursor.Snapshot ? 1 : 0) == cursor.Rank
                && (row.Decision.CreatedAt < cursor.Created || row.Decision.CreatedAt == cursor.Created
                    && string.Compare(row.Decision.Id.ToString(), lastId) < 0));
    }
    // Both the navigation badge and the paged list use this same pending-only
    // query. CountAsync keeps it in SQL without loading cards or geography.
    public static IQueryable<IncomingLikeRow> Awaiting(AppDb db, User user)
    {
        var kind = user.ActiveKind;
        var activeId = user.ActiveEntityId;
        return AwaitingProfiles(db, user.Id, kind).Where(row =>
            kind == "property" && row.Property.Id == activeId
            || kind == "search" && row.Search.Id == activeId);
    }

    // All profile badges share every pending/actor/account guard with the
    // active-profile list; only the selected-profile constraint is omitted.
    public static IQueryable<IncomingLikeRow> AwaitingProfiles(AppDb db, Guid ownerId, string? kind)
        => AwaitingAll(db, kind).Where(row => kind == "property" && row.Property.OwnerId == ownerId
            || kind == "search" && row.Search.OwnerId == ownerId);

    public static IQueryable<IncomingLikeRow> AwaitingAll(AppDb db, string? kind)
    {
        var opposite = kind == "property" ? "search" : "property";
        var connections = PublicListingConnections.Pairs(db.Matches.AsNoTracking(),
            db.Properties.AsNoTracking(), db.SearchRequests.AsNoTracking());
        return from decision in db.Decisions.AsNoTracking()
            join property in db.Properties.AsNoTracking() on decision.PropertyId equals property.Id
            join search in db.SearchRequests.AsNoTracking() on decision.SearchRequestId equals search.Id
            join propertyOwner in db.Users.AsNoTracking() on property.OwnerId equals propertyOwner.Id
            join searchOwner in db.Users.AsNoTracking() on search.OwnerId equals searchOwner.Id
            where decision.Liked && decision.ActorKind == opposite
                && decision.ActorUserId == (opposite == "property" ? property.OwnerId : search.OwnerId)
                && property.OwnerId != search.OwnerId && !property.Archived && !search.Archived && !property.Paused && !search.Paused
                && !(propertyOwner.AccountType == AccountTypes.Agent && searchOwner.AccountType == AccountTypes.Agent)
                && !db.Decisions.Any(own => own.PropertyId == property.Id && own.SearchRequestId == search.Id
                    && own.ActorKind == kind && own.ActorUserId == (kind == "property" ? property.OwnerId : search.OwnerId))
                && !connections.Any(connected =>
                    connected.Match.PropertyId == property.Id && connected.Search.OwnerId == search.OwnerId
                    || connected.Match.SearchRequestId == search.Id && connected.Property.OwnerId == property.OwnerId)
            select new IncomingLikeRow {
                Decision = decision, Property = property, Search = search,
                PropertyOwnerType = propertyOwner.AccountType, SearchOwnerType = searchOwner.AccountType,
                PropertyOwnerFirstName = propertyOwner.FirstName, SearchOwnerFirstName = searchOwner.FirstName
            };
    }


    /// <summary>Displayed history includes current rejected replies without changing pending badges.</summary>
    public static IQueryable<IncomingLikeRow> Listed(AppDb db, User user, DateTime snapshot) =>
        ListedAll(db, user.ActiveKind).Where(row =>
            (user.ActiveKind == "property" && row.Property.Id == user.ActiveEntityId && row.Property.OwnerId == user.Id
            || user.ActiveKind == "search" && row.Search.Id == user.ActiveEntityId && row.Search.OwnerId == user.Id)
            && (row.OwnDecision == null || row.OwnDecision.CreatedAt <= snapshot));
    public static int DisplayRank(IncomingLikeRow row, DateTime snapshot) => row.OwnDecision != null ? 3 : IsExpired(row.Decision, snapshot) ? 2 : row.Property.Paused || row.Search.Paused ? 4 : DisplayRank(row.Decision, snapshot);
    public static IOrderedQueryable<IncomingLikeRow> OrderedListed(IQueryable<IncomingLikeRow> query, DateTime snapshot)
    {
        var cutoff = snapshot.AddDays(-LikeRefundPolicy.ResponseDays);
        return query.OrderBy(row => row.OwnDecision != null ? 3 : row.Decision.CreatedAt <= cutoff ? 2 : row.Property.Paused || row.Search.Paused ? 4
            : row.Decision.RecipientSeenAt != null && row.Decision.RecipientSeenAt < snapshot ? 1 : 0)
            .ThenByDescending(row => row.Decision.CreatedAt).ThenByDescending(row => row.Decision.Id);
    }
    public static IQueryable<IncomingLikeRow> AfterListed(IQueryable<IncomingLikeRow> query, ListingPageCursor cursor)
    {
        var cutoff = cursor.Snapshot.AddDays(-LikeRefundPolicy.ResponseDays); var lastId = cursor.Last.ToString("D");
        return query.Where(row =>
            (row.OwnDecision != null ? 3 : row.Decision.CreatedAt <= cutoff ? 2 : row.Property.Paused || row.Search.Paused ? 4 : row.Decision.RecipientSeenAt != null && row.Decision.RecipientSeenAt < cursor.Snapshot ? 1 : 0) > cursor.Rank
            || (row.OwnDecision != null ? 3 : row.Decision.CreatedAt <= cutoff ? 2 : row.Property.Paused || row.Search.Paused ? 4 : row.Decision.RecipientSeenAt != null && row.Decision.RecipientSeenAt < cursor.Snapshot ? 1 : 0) == cursor.Rank
                && (row.Decision.CreatedAt < cursor.Created || row.Decision.CreatedAt == cursor.Created
                    && string.Compare(row.Decision.Id.ToString(), lastId) < 0));
    }

    public static IQueryable<IncomingLikeRow> ListedAll(AppDb db, string? kind)
    {
        var opposite = kind == "property" ? "search" : "property";
        var connections = PublicListingConnections.Pairs(db.Matches.AsNoTracking(),
            db.Properties.AsNoTracking(), db.SearchRequests.AsNoTracking());
        return from decision in db.Decisions.AsNoTracking()
            join property in db.Properties.AsNoTracking() on decision.PropertyId equals property.Id
            join search in db.SearchRequests.AsNoTracking() on decision.SearchRequestId equals search.Id
            join propertyOwner in db.Users.AsNoTracking() on property.OwnerId equals propertyOwner.Id
            join searchOwner in db.Users.AsNoTracking() on search.OwnerId equals searchOwner.Id
            join own in db.Decisions.AsNoTracking().Where(row => row.ActorKind == kind)
                on new { decision.PropertyId, decision.SearchRequestId } equals new { own.PropertyId, own.SearchRequestId } into replies
            from own in replies.DefaultIfEmpty()
            where decision.Liked && decision.ActorKind == opposite
                && decision.ActorUserId == (opposite == "property" ? property.OwnerId : search.OwnerId)
                && property.OwnerId != search.OwnerId && !property.Archived && !search.Archived
                && !(propertyOwner.AccountType == AccountTypes.Agent && searchOwner.AccountType == AccountTypes.Agent)
                && (own == null || !own.Liked)
                && !connections.Any(connected =>
                    connected.Match.PropertyId == property.Id && connected.Search.OwnerId == search.OwnerId
                    || connected.Match.SearchRequestId == search.Id && connected.Property.OwnerId == property.OwnerId)
            select new IncomingLikeRow {
                Decision = decision, OwnDecision = own, Property = property, Search = search,
                PropertyOwnerType = propertyOwner.AccountType, SearchOwnerType = searchOwner.AccountType,
                PropertyOwnerFirstName = propertyOwner.FirstName, SearchOwnerFirstName = searchOwner.FirstName
            };
    }

    public static (int Offset, int Limit) Page(int? offset, int? limit)
    {
        var start = offset ?? 0; var count = limit ?? 50;
        if (start < 0 || start > 1_000_000 || count < 1 || count > 100)
            throw new ApiException(400, "Érvénytelen lapozási beállítás.");
        return (start, count);
    }
}

/// <summary>Opaque, owner/profile-scoped keyset state. It contains no contact or listing payload.</summary>
public sealed record ListingPageCursor(int Version, string List, Guid Owner, string Kind, Guid Profile,
    DateTime Snapshot, DateTime Created, Guid Last, int Rank = 0)
{
    public static ListingPageCursor Read(string? value, string list, Guid owner, string kind, Guid profile, DateTime now)
    {
        now = NotificationVisits.Normalize(now);
        if (value is null) return new(1, list, owner, kind, profile, now, now, Guid.Empty);
        if (value.Length is < 1 or > 768) throw Invalid();
        ListingPageCursor? cursor;
        try
        {
            var encoded = value.Replace('-', '+').Replace('_', '/');
            encoded = encoded.PadRight((encoded.Length + 3) / 4 * 4, '=');
            cursor = JsonSerializer.Deserialize<ListingPageCursor>(Convert.FromBase64String(encoded), new JsonSerializerOptions { MaxDepth = 4 });
        }
        catch (Exception error) when (error is JsonException or FormatException or ArgumentException) { throw Invalid(); }
        if (cursor is null || cursor.Version != 1 || cursor.List != list || cursor.Owner != owner || cursor.Kind != kind || cursor.Profile != profile)
            throw new ApiException(409, "A lista aktív profilja időközben megváltozott. Nyisd meg újra a listát.");
        if (cursor.Snapshot.Kind != DateTimeKind.Utc || cursor.Created.Kind != DateTimeKind.Utc || cursor.Snapshot > now
            || cursor.Snapshot < now.AddDays(-1) || cursor.Created > cursor.Snapshot || cursor.Created < DateTime.UnixEpoch
            || cursor.Last == Guid.Empty || cursor.Rank is < 0 or > 4) throw Invalid();
        return cursor;
    }
    public string Encode(DateTime created, Guid last, int rank = 0) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(
        this with { Created = NotificationVisits.Normalize(created), Last = last, Rank = rank })).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    private static ApiException Invalid() => new(400, "Érvénytelen vagy lejárt lapozási azonosító. Nyisd meg újra a listát.");
}

public sealed class IncomingLikeRow
{
    public required Decision Decision { get; init; }
    public Decision? OwnDecision { get; init; }
    public required Property Property { get; init; }
    public required SearchRequest Search { get; init; }
    public required string PropertyOwnerType { get; init; }
    public required string SearchOwnerType { get; init; }
    public required string PropertyOwnerFirstName { get; init; }
    public required string SearchOwnerFirstName { get; init; }
}

public record ReportReceipt(Guid Id, bool Reported, Guid ReportedOwnerId, bool AlreadyReported,
    string EntityKind = "", Guid EntityId = default, string Reason = AccountTypes.SuspectedAgentReason);

public static class AccountReports
{
    public static async Task<ReportReceipt> CreateForListingAsync(AppDb db, Guid reporterId, string kind, string key,
        string? reason, CancellationToken cancellationToken = default)
    {
        if (!PublicListings.ValidKey(kind, key)) throw new ApiException(404, "A jelentett hirdetés nem található.");
        // Public pages carry only opaque listing keys. Resolve one indexed row;
        // all report authorization and duplicate handling stays in the shared path.
        var entityId = kind == "property"
            ? await db.Properties.AsNoTracking().Where(entity => entity.PublicListingKey == key && !entity.Archived).Select(entity => (Guid?)entity.Id).SingleOrDefaultAsync(cancellationToken)
            : await db.SearchRequests.AsNoTracking().Where(entity => entity.PublicListingKey == key && !entity.Archived).Select(entity => (Guid?)entity.Id).SingleOrDefaultAsync(cancellationToken);
        if (!entityId.HasValue) throw new ApiException(404, "A jelentett hirdetés nem található.");
        return await CreateAsync(db, reporterId, new ReportInput(kind, entityId.Value, reason), cancellationToken);
    }

    public static async Task<ReportReceipt> CreateAsync(AppDb db, Guid reporterId, ReportInput input,
        CancellationToken cancellationToken = default)
    {
        if (input.EntityKind is not ("property" or "search")) throw new ApiException(400, "Érvénytelen profiltípus.");
        var reason = ReportReasons.Normalize(input.Reason);
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
        var ownerId = input.EntityKind == "property"
            ? await db.Properties.AsNoTracking().Where(entity => entity.Id == input.EntityId && !entity.Archived).Select(entity => (Guid?)entity.OwnerId).SingleOrDefaultAsync(cancellationToken)
            : await db.SearchRequests.AsNoTracking().Where(entity => entity.Id == input.EntityId && !entity.Archived).Select(entity => (Guid?)entity.OwnerId).SingleOrDefaultAsync(cancellationToken);
        if (!ownerId.HasValue) throw new ApiException(404, "A jelentett profil nem található.");
        // Lock both user FK rows in a stable order. This serializes duplicate
        // reports and avoids reciprocal A-reports-B/B-reports-A FK deadlocks.
        var users = await db.Users.FromSqlInterpolated($"SELECT * FROM `Users` WHERE `Id` = {reporterId} OR `Id` = {ownerId.Value} ORDER BY `Id` FOR UPDATE").ToListAsync(cancellationToken);
        var reporter = users.SingleOrDefault(user => user.Id == reporterId)
            ?? throw new ApiException(401, "A fiók nem található.");
        var owner = users.SingleOrDefault(user => user.Id == ownerId.Value)
            ?? throw new ApiException(404, "A jelentett profil nem található.");
        AccountTypes.ValidateReportTarget(reporter.Id, owner.Id, owner.AccountType, reason);
        var previous = await db.UserReports.SingleOrDefaultAsync(report => report.ReporterId == reporter.Id && report.EntityKind == input.EntityKind
            && report.EntityId == input.EntityId && report.Reason == reason, cancellationToken);
        if (previous is not null)
        {
            await transaction.CommitAsync(cancellationToken);
            return new(previous.Id, true, owner.Id, true, previous.EntityKind, previous.EntityId, previous.Reason);
        }
        var report = new UserReport { ReporterId = reporter.Id, ReportedUserId = owner.Id, EntityKind = input.EntityKind, EntityId = input.EntityId, Reason = reason };
        db.UserReports.Add(report);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return new(report.Id, true, owner.Id, false, report.EntityKind, report.EntityId, report.Reason);
    }
}
