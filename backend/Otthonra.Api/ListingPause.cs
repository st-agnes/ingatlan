using System.Data;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record ListingPauseInput(bool? Paused);

/// <summary>Owner publication controls, serialized with ordinary pair decisions.</summary>
public static class ListingPause
{
    public const string Version = "20270106-paused-listings";
    public static RouteGroupBuilder MapListingPause(this RouteGroupBuilder api)
    {
        foreach (var kind in new[] { "property", "search" })
        {
            var listingKind = kind;
            var path = kind == "property" ? "/properties/{id:guid}/pause" : "/searches/{id:guid}/pause";
            api.MapGet(path, async (Guid id, AppDb db, ClaimsPrincipal principal, CancellationToken ct) =>
            {
                var ownerId = principal.UserId();
                var paused = listingKind == "property"
                    ? await db.Properties.AsNoTracking().Where(row => row.Id == id && row.OwnerId == ownerId && !row.Archived).Select(row => (bool?)row.Paused).SingleOrDefaultAsync(ct)
                    : await db.SearchRequests.AsNoTracking().Where(row => row.Id == id && row.OwnerId == ownerId && !row.Archived).Select(row => (bool?)row.Paused).SingleOrDefaultAsync(ct);
                if (paused is null) throw new ApiException(404, "A hirdetés nem található.");
                return Results.Ok(new { kind = listingKind, id, paused = paused.Value, pendingIncomingCount = await Pending(db, ownerId, listingKind, id, DateTime.UtcNow).CountAsync(ct) });
            });
            api.MapPost(path, async Task<IResult> (Guid id, ListingPauseInput input, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken ct) =>
            {
                if (input.Paused is not bool paused) throw new ApiException(400, "Add meg, hogy szüneteltetni vagy újraaktiválni szeretnéd a hirdetést.");
                return Results.Ok(await ChangeAsync(db, principal.UserId(), listingKind, id, paused, false, clock.GetUtcNow().UtcDateTime, ct));
            });
        }
        return api;
    }

    public static IQueryable<IncomingLikeRow> Pending(AppDb db, Guid ownerId, string kind, Guid id, DateTime now)
    {
        var cutoff = now.AddDays(-LikeRefundPolicy.ResponseDays);
        // ListedAll intentionally retains an inactive sender's request. Pausing
        // its recipient rejects that request too, not only currently actionable ones.
        return IncomingLikes.ListedAll(db, kind).Where(row => row.OwnDecision == null && row.Decision.CreatedAt > cutoff
            && (kind == "property" ? row.Property.Id == id && row.Property.OwnerId == ownerId : row.Search.Id == id && row.Search.OwnerId == ownerId));
    }

    public static async Task<object> ChangeAsync(AppDb db, Guid ownerId, string kind, Guid id, bool paused, bool archive,
        DateTime now, CancellationToken ct = default)
    {
        if (kind is not ("property" or "search")) throw new ApiException(400, "Érvénytelen profiltípus.");
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        // Every pair decision locks both owners before its profile rows. Holding
        // this owner therefore fences all current/new incoming decisions without
        // acquiring counterpart accounts out of their established lock order.
        var owner = (await ActivityNotifications.LockUsersAsync(db, [ownerId], ct)).Single();
        if (archive && kind == "property") await PropertyDuplicates.AcquireAsync(db, ct);
        Property? property = null; SearchRequest? search = null;
        if (kind == "property") property = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={id} FOR UPDATE").ToListAsync(ct))
            .SingleOrDefault(row => row.OwnerId == ownerId && (archive || !row.Archived));
        else search = (await db.SearchRequests.FromSqlInterpolated($"SELECT * FROM `SearchRequests` WHERE `Id`={id} FOR UPDATE").ToListAsync(ct))
            .SingleOrDefault(row => row.OwnerId == ownerId && (archive || !row.Archived));
        if (property is null && search is null) throw new ApiException(404, "A hirdetés nem található.");
        now = NotificationVisits.Normalize(now);
        var rejected = paused || archive ? await RejectPendingAsync(db, ownerId, kind, id, now, ct) : 0;
        if (property is not null) { property.Paused = paused; if (archive) property.Archived = true; }
        else { search!.Paused = paused; if (archive) search.Archived = true; }
        if (archive && owner.ActiveEntityId == id && owner.ActiveKind == kind) { owner.ActiveKind = null; owner.ActiveEntityId = null; }
        await db.SaveChangesAsync(ct);
        var pendingIncomingCount = await Pending(db, ownerId, kind, id, now).CountAsync(ct);
        var entity = property is not null ? Dto.Property(property, true, owner.AccountType, ownerGivenName: owner.FirstName)
            : Dto.Search(search!, owner.AccountType, own: true, ownerGivenName: owner.FirstName);
        await tx.CommitAsync(ct);
        return new { kind, id, paused, pendingIncomingCount, rejectedIncomingCount = rejected, entity };
    }
    public static async Task<int> RejectPendingAsync(AppDb db, Guid ownerId, string kind, Guid id, DateTime now, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Publication changes require the owner/profile transaction.");
        var rejected = 0;
        while (true)
        {
            var batch = await Pending(db, ownerId, kind, id, now).OrderBy(row => row.Decision.Id)
                .Select(row => new { row.Decision.PropertyId, row.Decision.SearchRequestId }).Take(500).ToArrayAsync(ct);
            if (batch.Length == 0) return rejected;
            var replies = batch.Select(pair => new Decision { ActorUserId = ownerId, ActorKind = kind,
                PropertyId = pair.PropertyId, SearchRequestId = pair.SearchRequestId, Liked = false, Charged = 0, CreatedAt = now }).ToArray();
            db.Decisions.AddRange(replies);
            await db.SaveChangesAsync(ct);
            foreach (var reply in replies) db.Entry(reply).State = EntityState.Detached;
            rejected += batch.Length;
        }
    }

}
