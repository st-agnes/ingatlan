using System.Data;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public static class LikeRefundPolicy
{
    public const int ResponseDays = 14;
    public const int WarningHours = 24;
    public static DateTime Deadline(Decision decision) => decision.CreatedAt.AddDays(ResponseDays);

    // A delayed job must still refund a late reply; both likes and passes are replies.
    public static bool IsDue(Decision decision, DateTime now, DateTime? repliedAt) =>
        decision.Liked && decision.Charged > 0 && decision.RefundedAt is null
        && now >= Deadline(decision)
        && (!decision.RecipientSeenAt.HasValue || decision.RecipientSeenAt.Value > Deadline(decision))
        && (!repliedAt.HasValue || repliedAt.Value > Deadline(decision));

    public static bool ShouldWarn(Decision decision, DateTime now, DateTime? repliedAt) =>
        decision.Liked && decision.RefundedAt is null && repliedAt is null
        && now >= Deadline(decision).AddHours(-WarningHours) && now < Deadline(decision);

    public static IQueryable<Decision> DueRefunds(AppDb db, DateTime now, Guid? userId = null)
    {
        var cutoff = now.AddDays(-ResponseDays);
        var query = db.Decisions.IgnoreQueryFilters().AsNoTracking().Where(decision => decision.Liked && decision.Charged > 0
            && decision.RefundedAt == null && decision.CreatedAt <= cutoff
            && (decision.RecipientSeenAt == null || decision.RecipientSeenAt > decision.CreatedAt.AddDays(ResponseDays))
            && !db.Decisions.IgnoreQueryFilters().Any(reply => reply.PropertyId == decision.PropertyId
                && reply.SearchRequestId == decision.SearchRequestId && reply.ActorKind != decision.ActorKind
                && reply.CreatedAt <= decision.CreatedAt.AddDays(ResponseDays)
                && (reply.RetiredAt == null || reply.RetiredAt >= decision.CreatedAt)));
        return userId.HasValue ? query.Where(decision => decision.ActorUserId == userId.Value) : query;
    }

    public static IQueryable<Decision> ExpiringRequests(AppDb db, DateTime now, Guid? recipientId = null)
    {
        var earliest = now.AddDays(-ResponseDays);
        var latest = earliest.AddHours(WarningHours);
        IQueryable<Decision> Side(string kind) => IncomingLikes.AwaitingAll(db, kind)
            .Where(row => row.Decision.CreatedAt > earliest && row.Decision.CreatedAt <= latest && row.Decision.RefundedAt == null
                && (!recipientId.HasValue || (kind == "property" ? row.Property.OwnerId : row.Search.OwnerId) == recipientId.Value)
                && !db.UserNotifications.Any(notification => notification.UserId == (kind == "property" ? row.Property.OwnerId : row.Search.OwnerId)
                    && notification.EventKey == "incoming_expiring:" + row.Decision.Id.ToString().ToLower()))
            .Select(row => row.Decision);
        return Side("property").Concat(Side("search"));
    }
}

/// <summary>Durable, replay-safe refunds. Every call uses fresh contexts and database locks.</summary>
public sealed class LikeRefundService(IServiceScopeFactory scopes, TimeProvider clock, ILogger<LikeRefundService> logger, FeedbackRefundService? feedbackRefunds = null)
{
    public const int BatchSize = 500;

    public async Task<int> RunAsync(Guid? userId = null, CancellationToken cancellationToken = default)
    {
        if (feedbackRefunds is not null) await feedbackRefunds.RunAsync(userId, cancellationToken);
        var now = clock.GetUtcNow().UtcDateTime;
        List<Guid> candidates;
        await using (var scope = scopes.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            var query = LikeRefundPolicy.DueRefunds(db, now, userId);
            candidates = await query.OrderBy(decision => decision.CreatedAt).ThenBy(decision => decision.Id)
                .Select(decision => decision.Id).Take(BatchSize).ToListAsync(cancellationToken);
        }
        var refunded = 0;
        foreach (var id in candidates)
        {
            try { if (await RefundOneAsync(id, now, cancellationToken)) refunded++; }
            catch (OverflowException error)
            {
                // Its transaction rolls back; an exceptional balance must not block other users.
                logger.LogError(error, "Refund for decision {DecisionId} exceeds the credit balance range; continuing the batch.", id);
            }
        }
        List<Guid> expiring;
        await using (var scope = scopes.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            expiring = await LikeRefundPolicy.ExpiringRequests(db, clock.GetUtcNow().UtcDateTime, userId)
                .OrderBy(decision => decision.CreatedAt).ThenBy(decision => decision.Id)
                .Select(decision => decision.Id).Take(BatchSize).ToListAsync(cancellationToken);
        }
        foreach (var id in expiring) await WarnOneAsync(id, cancellationToken);
        return refunded;
    }

    public async Task<bool> RefundOneAsync(Guid decisionId, DateTime now, CancellationToken cancellationToken = default)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        var candidate = await db.Decisions.IgnoreQueryFilters().AsNoTracking().SingleOrDefaultAsync(decision => decision.Id == decisionId, cancellationToken);
        if (candidate is null || !LikeRefundPolicy.IsDue(candidate, now, null)) return false;
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
        var pair = await LockPairAsync(db, candidate, cancellationToken);
        if (pair is null) return false;
        var user = pair.Value.Users.Single(row => row.Id == candidate.ActorUserId);
        var original = await db.Decisions.IgnoreQueryFilters().SingleOrDefaultAsync(decision => decision.Id == decisionId, cancellationToken);
        if (original is null) return false; // A scoped test reset already removed this decision.
        var repliedAt = await db.Decisions.IgnoreQueryFilters().AsNoTracking().Where(reply => reply.PropertyId == original.PropertyId
                && reply.SearchRequestId == original.SearchRequestId && reply.ActorKind != original.ActorKind
                && (reply.RetiredAt == null || reply.RetiredAt >= original.CreatedAt))
            .Select(reply => (DateTime?)reply.CreatedAt).MinAsync(cancellationToken);
        if (!LikeRefundPolicy.IsDue(original, now, repliedAt)) return false;
        // The immutable original charge remains attached to its unique DecisionId;
        // the separate unique refund key prevents duplicate positive ledger entries.
        original.RefundedAt = now;
        user.Credits = checked(user.Credits + original.Charged);
        var text = $"Visszakaptál {original.Charged} kreditet, mert kapcsolatfelvételi kérelmedet 14 napon belül nem nézték meg és nem válaszolták meg.";
        db.CreditEntries.Add(new CreditEntry {
            UserId = user.Id, Amount = original.Charged, Description = "14 napja megválaszolatlan kedvelés visszatérítése",
            RefundedDecisionId = original.Id, CreatedAt = now
        });
        db.UserNotifications.Add(new UserNotification {
            UserId = user.Id, DecisionId = original.Id, Amount = original.Charged, Text = text, CreatedAt = now
        });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    private async Task<bool> WarnOneAsync(Guid decisionId, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        var candidate = await db.Decisions.IgnoreQueryFilters().AsNoTracking().SingleOrDefaultAsync(row => row.Id == decisionId, ct);
        if (candidate is null || !LikeRefundPolicy.ShouldWarn(candidate, clock.GetUtcNow().UtcDateTime, null)) return false;
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var pair = await LockPairAsync(db, candidate, ct);
        if (pair is null) return false;
        var (_, property, search) = pair.Value;
        var recipient = candidate.ActorKind == "property" ? search.OwnerId : property.OwnerId;
        var recipientKind = candidate.ActorKind == "property" ? "search" : "property";
        var now = clock.GetUtcNow().UtcDateTime;
        // Recheck the canonical pending guards under both account/pair locks.
        // Replies, archival and established connections may change while queued.
        var pending = await IncomingLikes.AwaitingProfiles(db, recipient, recipientKind)
            .Select(row => row.Decision).SingleOrDefaultAsync(row => row.Id == decisionId, ct);
        if (pending is null || !LikeRefundPolicy.ShouldWarn(pending, now, null)) return false;
        var item = ActivityNotifications.IncomingExpiring(pending, property, search, now);
        if (await db.UserNotifications.AnyAsync(row => row.UserId == item.UserId && row.EventKey == item.EventKey, ct)) return false;
        db.UserNotifications.Add(item);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return true;
    }

    private static async Task<(User[] Users, Property Property, SearchRequest Search)?> LockPairAsync(AppDb db, Decision candidate, CancellationToken ct)
    {
        var owners = await (from property in db.Properties.AsNoTracking()
            from search in db.SearchRequests.AsNoTracking()
            where property.Id == candidate.PropertyId && search.Id == candidate.SearchRequestId
            select new { PropertyOwner = property.OwnerId, SearchOwner = search.OwnerId }).SingleOrDefaultAsync(ct);
        if (owners is null) return null;
        // Same order as /decisions: all accounts, then property and search.
        // Sender-only locking can deadlock with a recipient receipt or reply.
        var users = await ActivityNotifications.LockUsersAsync(db, [candidate.ActorUserId, owners.PropertyOwner, owners.SearchOwner], ct);
        var propertyRow = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id` = {candidate.PropertyId} FOR UPDATE").ToListAsync(ct)).SingleOrDefault();
        var searchRow = (await db.SearchRequests.FromSqlInterpolated($"SELECT * FROM `SearchRequests` WHERE `Id` = {candidate.SearchRequestId} FOR UPDATE").ToListAsync(ct)).SingleOrDefault();
        if (propertyRow is null || searchRow is null || propertyRow.OwnerId != owners.PropertyOwner || searchRow.OwnerId != owners.SearchOwner
            || !(candidate.ActorKind == "property" && candidate.ActorUserId == propertyRow.OwnerId
                || candidate.ActorKind == "search" && candidate.ActorUserId == searchRow.OwnerId)) return null;
        return (users, propertyRow, searchRow);
    }
}

public sealed class LikeRefundWorker(IServiceScopeFactory scopes, ILogger<LikeRefundWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Cloud Scheduler is the durable trigger when Cloud Run scales to zero;
        // this worker and authenticated reads are additional catch-up paths.
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(5));
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<LikeRefundService>().RunAsync(cancellationToken: stoppingToken);
                await scope.ServiceProvider.GetRequiredService<PropertyPhotoCleanup>().RunAsync(stoppingToken);
                await scope.ServiceProvider.GetRequiredService<DiscoveryAlertService>().RunAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception error) { logger.LogError(error, "Could not process overdue like refunds; a later invocation will retry."); }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
