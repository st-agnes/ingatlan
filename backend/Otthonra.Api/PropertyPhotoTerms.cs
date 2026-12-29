using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

/// <summary>Paid rights are distinct from the ordered image list. Their identities survive rearranging/replacing images.</summary>
public sealed record PaidPhotoSlot(Guid Id, string? Url, DateTime ExpiresAt, bool ExpiryNotified = false);
public sealed record PhotoSlotDto(Guid Id, string? Url, DateTime ExpiresAt, bool Expired, bool IsFree = false);
public sealed class PhotoRenewalReceipt
{
    public Guid OwnerId { get; set; }
    public Guid RequestId { get; set; }
    public Guid PropertyId { get; set; }
    public Guid SlotId { get; set; }
    public DateTime ExpiresAt { get; set; }
    public DateTime CreatedAt { get; set; }
}
public sealed record PhotoRenewInput(Guid RequestId);

public static class PropertyPhotoTerms
{
    public const string Version = "20261214-expiring-photo-slots";
    public const int Free = 10, PaidMaximum = 100, Maximum = Free + PaidMaximum;
    public const int GlobalDueBatchSize = 100, OwnerDueBatchSize = 20;
    public static readonly TimeSpan Grace = TimeSpan.FromDays(14);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static PaidPhotoSlot[] Read(Property property)
    {
        if (string.IsNullOrWhiteSpace(property.PhotoSlotsJson)) return [];
        if (property.PhotoSlotsJson.Length > 131072) throw new InvalidOperationException("Invalid paid photo metadata.");
        var slots = JsonSerializer.Deserialize<PaidPhotoSlot[]>(property.PhotoSlotsJson, Json) ?? [];
        if (slots.Length > PaidMaximum || slots.Any(s => s.Id == Guid.Empty || s.ExpiresAt == default || s.Url is { Length: > 2000 })
            || slots.Select(s => s.Id).Distinct().Count() != slots.Length
            || slots.Where(s => s.Url is not null).Select(s => s.Url).Distinct(StringComparer.Ordinal).Count() != slots.Count(s => s.Url is not null))
            throw new InvalidOperationException("Invalid paid photo metadata.");
        return slots.Select(s => s with { ExpiresAt = DateTime.SpecifyKind(s.ExpiresAt, DateTimeKind.Utc) }).ToArray();
    }
    public static void Write(Property property, IEnumerable<PaidPhotoSlot> value)
    {
        var slots = value.ToArray();
        property.PhotoSlotsJson = JsonSerializer.Serialize(slots, Json);
        property.PhotoWorkAt = slots.Select(s => (DateTime?)(s.ExpiryNotified ? s.ExpiresAt + Grace : s.ExpiresAt)).Min();
    }
    public static PhotoSlotDto[] OwnedSlots(Property property, DateTime now) => Read(property)
        .Select(s => new PhotoSlotDto(s.Id, s.Url, s.ExpiresAt, s.ExpiresAt <= now)).ToArray();
    public static int Capacity(Property property, DateTime now) => Free + Read(property).Count(s => s.ExpiresAt > now);
    public static int ExpiredCount(Property property, DateTime now) => Read(property).Count(s => s.Url is not null && s.ExpiresAt <= now);
    public static int Available(Property property, DateTime now)
    {
        var slots = Read(property); var images = Dto.Strings(property.ImagesJson).ToHashSet(StringComparer.Ordinal);
        var paid = slots.Where(s => s.Url is not null).Select(s => s.Url!).ToHashSet(StringComparer.Ordinal);
        return Math.Max(0, Free - images.Count(url => !paid.Contains(url))) + slots.Count(s => s.ExpiresAt > now && (s.Url is null || !images.Contains(s.Url)));
    }
    public static string[] VisibleImages(Property property, DateTime? at = null)
    {
        try
        {
            var now = at ?? DateTime.UtcNow;
            var hidden = Read(property).Where(s => s.ExpiresAt <= now && s.Url is not null).Select(s => s.Url!).ToHashSet(StringComparer.Ordinal);
            return PublicListings.Images(property.ImagesJson).Where(url => !hidden.Contains(url)).ToArray();
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { return []; }
    }
    public static DateTime? NextExpiry(Property property, DateTime? at = null) => Read(property)
        .Where(s => s.ExpiresAt > (at ?? DateTime.UtcNow)).Select(s => (DateTime?)s.ExpiresAt).Min();

    /// <summary>Pure bounded allocation; invoke under the owner/property locks in the same transaction as the property save.</summary>
    public static int Assign(Property property, User owner, int? requestedCapacity, AppDb db, DateTime now, int? approvedCredits = null)
    {
        var urls = Dto.Strings(property.ImagesJson);
        if (urls.Length > Maximum || urls.Distinct(StringComparer.Ordinal).Count() != urls.Length)
            throw new ApiException(400, "Legfeljebb 10 ingyenes és 100 fizetett, különböző fénykép adható meg.");
        if (requestedCapacity is < Free or > Maximum) throw new ApiException(400, "Érvénytelen fényképhely-keret.");
        var supplied = urls.ToHashSet(StringComparer.Ordinal);
        var slots = Read(property).Select(s => s.Url is not null && !supplied.Contains(s.Url) ? s with { Url = null } : s)
            .Where(s => s.Url is not null || s.ExpiresAt > now).ToList();
        var paidUrls = slots.Where(s => s.Url is not null).Select(s => s.Url!).ToHashSet(StringComparer.Ordinal);
        var unassigned = urls.Where(url => !paidUrls.Contains(url)).Skip(Free).ToArray();
        var empty = slots.Where(s => s.ExpiresAt > now && s.Url is null).ToArray();
        var activeCount = slots.Count(s => s.ExpiresAt > now);
        var needed = Math.Max(0, unassigned.Length - empty.Length);
        // Capacity alone is a bound, not consent to spend: a previously live
        // empty slot may expire while uploading. An explicit budget can also
        // purchase the requested empty rights before the first photo uploads.
        if (needed > 0 && requestedCapacity is null) throw new ApiException(400, "A fizetett fényképekhez hagyd jóvá a kreditfelhasználást.");
        var requested = Math.Max(activeCount, (requestedCapacity ?? (Free + activeCount)) - Free);
        if (needed > requested - activeCount) throw new ApiException(400, "A kiválasztott fényképekhez szükséges új képhelyeket hagyd jóvá.");
        if (approvedCredits is < 0 or > PaidMaximum) throw new ApiException(400, "Érvénytelen fényképfeltöltési kreditkeret.");
        var buy = Math.Max(needed, Math.Min(requested - activeCount, approvedCredits ?? 0));
        if (buy > (approvedCredits ?? 0)) throw new ApiException(409, "A fényképhelyek időközben változtak. Ellenőrizd és hagyd jóvá a fizetett képek árát.");
        if (slots.Count + buy > PaidMaximum) throw new ApiException(400, "Legfeljebb 100 fizetett fényképhelyed lehet ennél az ingatlannál.");
        if (owner.Credits < buy) throw new ApiException(402, "Nincs elegendő kredited a fizetett fényképekhez.");
        var toAssign = new Queue<string>(unassigned);
        for (var index = 0; index < slots.Count && toAssign.Count > 0; index++)
            if (slots[index].ExpiresAt > now && slots[index].Url is null) slots[index] = slots[index] with { Url = toAssign.Dequeue() };
        for (var index = 0; index < buy; index++) slots.Add(new(Guid.NewGuid(), toAssign.Count > 0 ? toAssign.Dequeue() : null, now.AddMonths(6)));
        if (buy > 0)
        {
            owner.Credits -= buy;
            db.CreditEntries.Add(new CreditEntry { UserId = owner.Id, Amount = -buy, CreatedAt = now,
                Description = $"{buy} fizetett fényképhely, fél évre" });
        }
        Write(property, slots);
        return buy;
    }
    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<Property>().HasIndex(p => new { p.PhotoWorkAt, p.Id });
        builder.Entity<Property>().HasIndex(p => new { p.OwnerId, p.PhotoWorkAt, p.Id });
        builder.Entity<PhotoRenewalReceipt>().ToTable("PhotoRenewalReceipts").HasKey(r => new { r.OwnerId, r.RequestId });
        builder.Entity<PhotoRenewalReceipt>().HasOne<User>().WithMany().HasForeignKey(r => r.OwnerId).OnDelete(DeleteBehavior.Restrict);
        builder.Entity<PhotoRenewalReceipt>().HasOne<Property>().WithMany().HasForeignKey(r => r.PropertyId).OnDelete(DeleteBehavior.Restrict);
    }
    public static void Map(RouteGroupBuilder api)
    {
        api.MapPost("/properties/{id:guid}/photo-slots/{slotId:guid}/renew", async (Guid id, Guid slotId, PhotoRenewInput input,
            AppDb db, System.Security.Claims.ClaimsPrincipal principal, TimeProvider clock, CancellationToken ct) =>
            Results.Ok(await RenewAsync(db, principal.UserId(), id, slotId, input.RequestId, clock.GetUtcNow().UtcDateTime, ct)))
            .RequireRateLimiting("property-write");
    }
    public static async Task<object> RenewAsync(AppDb db, Guid uid, Guid propertyId, Guid slotId, Guid requestId, DateTime now, CancellationToken ct)
    {
        // Receipt rows use MySQL datetime(6); the JSON metadata and first response
        // must use exactly the same boundary as subsequent database-backed replays.
        now = NotificationVisits.Normalize(now);
        if (requestId == Guid.Empty) throw new ApiException(400, "Hiányzó újravásárlási azonosító.");
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var owner = (await ActivityNotifications.LockUsersAsync(db, [uid], ct)).Single();
        var property = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={propertyId} FOR UPDATE").ToListAsync(ct))
            .SingleOrDefault(p => p.OwnerId == uid && !p.Archived) ?? throw new ApiException(404, "Az ingatlan nem található.");
        var previous = await db.Set<PhotoRenewalReceipt>().SingleOrDefaultAsync(r => r.OwnerId == uid && r.RequestId == requestId, ct);
        var slots = Read(property).ToList();
        if (previous is not null)
        {
            if (previous.PropertyId != propertyId || previous.SlotId != slotId) throw new ApiException(409, "Az azonosító már másik képhez tartozik.");
            await tx.CommitAsync(ct);
            return new { property = Dto.Property(property, true, owner.AccountType, ownerGivenName: owner.FirstName), owner.Credits, charged = 1,
                slot = new PhotoSlotDto(slotId, slots.SingleOrDefault(s => s.Id == slotId)?.Url, previous.ExpiresAt, previous.ExpiresAt <= now) };
        }
        await ProcessLockedAsync(db, property, now, ct);
        slots = Read(property).ToList();
        var index = slots.FindIndex(s => s.Id == slotId);
        if (index < 0 || slots[index].Url is null || slots[index].ExpiresAt + Grace <= now) throw new ApiException(404, "Ez a lejárt fénykép már nem vásárolható újra.");
        if (slots[index].ExpiresAt > now) throw new ApiException(409, "Ez a fényképhely még érvényes.");
        if (owner.Credits < 1) throw new ApiException(402, "Nincs elegendő kredited a fénykép újravásárlásához.");
        owner.Credits--;
        var renewed = slots[index] with { ExpiresAt = now.AddMonths(6), ExpiryNotified = false }; slots[index] = renewed;
        Write(property, slots);
        db.CreditEntries.Add(new CreditEntry { UserId = uid, Amount = -1, CreatedAt = now, Description = "Lejárt fénykép újravásárlása, fél évre" });
        db.Set<PhotoRenewalReceipt>().Add(new() { OwnerId = uid, RequestId = requestId, PropertyId = propertyId, SlotId = slotId,
            ExpiresAt = renewed.ExpiresAt, CreatedAt = now });
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
        return new { property = Dto.Property(property, true, owner.AccountType, ownerGivenName: owner.FirstName), owner.Credits, charged = 1,
            slot = new PhotoSlotDto(renewed.Id, renewed.Url, renewed.ExpiresAt, false) };
    }
    /// <summary>Indexed bounded catch-up. The same owner/property lock order as writes prevents renewal/purge races.</summary>
    public static async Task<int> ProcessDueAsync(AppDb db, DateTime now, Guid? ownerId = null, CancellationToken cancellationToken = default)
    {
        var query = db.Properties.AsNoTracking().Where(p => p.PhotoWorkAt <= now);
        if (ownerId.HasValue) query = query.Where(p => p.OwnerId == ownerId.Value);
        var due = await query.OrderBy(p => p.PhotoWorkAt).ThenBy(p => p.Id).Take(ownerId.HasValue ? OwnerDueBatchSize : GlobalDueBatchSize)
            .Select(p => new { p.Id, p.OwnerId }).ToListAsync(cancellationToken);
        var processed = 0;
        foreach (var candidate in due)
        {
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            _ = await ActivityNotifications.LockUsersAsync(db, [candidate.OwnerId], cancellationToken);
            var property = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={candidate.Id} FOR UPDATE")
                .ToListAsync(cancellationToken)).SingleOrDefault();
            if (property is not null && property.PhotoWorkAt <= now)
            {
                // A context may already track an owner's entity from the caller.
                await db.Entry(property).ReloadAsync(cancellationToken);
                await ProcessLockedAsync(db, property, now, cancellationToken);
                await db.SaveChangesAsync(cancellationToken); processed++;
            }
            await tx.CommitAsync(cancellationToken);
        }
        return processed;
    }
    private static async Task ProcessLockedAsync(AppDb db, Property property, DateTime now, CancellationToken ct)
    {
        var slots = Read(property).ToList();
        var newlyExpired = slots.Where(s => s.Url is not null && s.ExpiresAt <= now && !s.ExpiryNotified).ToArray();
        foreach (var group in newlyExpired.GroupBy(s => s.ExpiresAt))
        {
            var key = "photo_expired:" + property.Id.ToString("D") + ":" + group.Key.Ticks;
            if (!db.UserNotifications.Local.Any(n => n.UserId == property.OwnerId && n.EventKey == key)
                && !await db.UserNotifications.AnyAsync(n => n.UserId == property.OwnerId && n.EventKey == key, ct))
                db.UserNotifications.Add(new UserNotification { UserId = property.OwnerId, Kind = "photo_expired", EventKey = key,
                    EntityKind = "property", EntityId = property.Id, PropertyId = property.Id, CreatedAt = now,
                    Text = $"A(z) „{PublicProfile.Title(property.Title, "Ingatlan") }” hirdetésed {group.Count()} fizetett fényképe lejárt. Két héten belül képenként 1 kreditért újravásárolhatod őket." });
        }
        var purgedUrls = slots.Where(s => s.Url is not null && s.ExpiresAt + Grace <= now).Select(s => s.Url!).ToArray();
        if (purgedUrls.Length > 0)
        {
            property.ImagesJson = JsonSerializer.Serialize(Dto.Strings(property.ImagesJson).Where(url => !purgedUrls.Contains(url, StringComparer.Ordinal)));
            var assets = await db.PropertyPhotoAssets.Where(a => a.PropertyId == property.Id && purgedUrls.Contains(a.Url)).ToListAsync(ct);
            foreach (var asset in assets) { asset.PropertyId = null; asset.ExpiresAt = now; }
        }
        Write(property, slots.Where(s => s.ExpiresAt > now || s.Url is not null && s.ExpiresAt + Grace > now)
            .Select(s => s.ExpiresAt <= now ? s with { ExpiryNotified = true } : s));
    }

}
