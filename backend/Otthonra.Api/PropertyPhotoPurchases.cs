using System.Data;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed class PhotoPurchase
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid OwnerId { get; set; }
    public Guid PropertyId { get; set; }
    public Guid RequestId { get; set; }
    public int Quantity { get; set; }
    public int CreditsRequired { get; set; }
    public long AmountMinor { get; set; }
    public string Currency { get; set; } = "huf";
    public string Status { get; set; } = "pending";
    public string? PaymentMethod { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ActivatedAt { get; set; }
}
public sealed record PhotoPurchasePaymentInput(Guid RequestId);

/// <summary>Property creation reserves inactive rights; only a confirmed payment activates them.</summary>
public static class PhotoPurchases
{
    public const string Version = "20270105-photo-purchase-activation";
    public static void Configure(ModelBuilder b)
    {
        b.Entity<User>().Property(u => u.PhotoWalletEnabled).HasDefaultValue(true).ValueGeneratedNever();
        var entity = b.Entity<PhotoPurchase>();
        entity.ToTable("PhotoPurchases");
        entity.HasIndex(p => new { p.OwnerId, p.RequestId }).IsUnique();
        entity.HasIndex(p => new { p.PropertyId, p.Status });
        entity.Property(p => p.Status).HasMaxLength(20);
        entity.Property(p => p.PaymentMethod).HasMaxLength(20);
        entity.Property(p => p.Currency).HasMaxLength(10);
        entity.HasOne<User>().WithMany().HasForeignKey(p => p.OwnerId).OnDelete(DeleteBehavior.Restrict);
        entity.HasOne<Property>().WithMany().HasForeignKey(p => p.PropertyId).OnDelete(DeleteBehavior.Restrict);
        entity.ToTable(t => t.HasCheckConstraint("CK_PhotoPurchases_Quantity", "`Quantity` BETWEEN 1 AND 100 AND `CreditsRequired`=`Quantity` AND `AmountMinor`>0"));
    }
    public static PhotoPurchase Reserve(Property property, User owner, int quantity, Guid requestId, DateTime now)
    {
        if (property.OwnerId != owner.Id || requestId == Guid.Empty || quantity is < 1 or > PropertyPhotoTerms.PaidMaximum)
            throw new ApiException(400, "Érvénytelen fényképhely-foglalás.");
        var slots = PropertyPhotoTerms.Read(property);
        if (slots.Length + quantity > PropertyPhotoTerms.PaidMaximum) throw new ApiException(400, "Legfeljebb 100 fizetett képhelyed lehet ennél az ingatlannál.");
        var purchase = new PhotoPurchase { OwnerId = owner.Id, PropertyId = property.Id, RequestId = requestId,
            Quantity = quantity, CreditsRequired = quantity, AmountMinor = CreditPricing.AmountMinor(quantity), Currency = CreditPricing.Currency,
            CreatedAt = NotificationVisits.Normalize(now) };
        PropertyPhotoTerms.Write(property, slots.Concat(Enumerable.Range(0, quantity)
            .Select(_ => new PaidPhotoSlot(Guid.NewGuid(), null, null, PurchaseId: purchase.Id))));
        return purchase;
    }
    /// <summary>Called only inside the existing owner/property save transaction.</summary>
    public static async Task<PhotoPurchase?> ReserveAsync(AppDb db, Property property, User owner, int? requestedCapacity,
        int? approvedCredits, Guid requestId, DateTime now, CancellationToken ct = default)
    {
        if (requestedCapacity is < 10 or > PropertyPhotoTerms.Maximum || approvedCredits is < 0 or > PropertyPhotoTerms.PaidMaximum)
            throw new ApiException(400, "Érvénytelen fényképhely-keret.");
        var slots = PropertyPhotoTerms.Read(property);
        var current = slots.Count(s => s.ExpiresAt is null || s.ExpiresAt > now);
        var quantity = Math.Min(Math.Max(0, (requestedCapacity ?? (10 + current)) - 10 - current), approvedCredits ?? 0);
        if (quantity == 0) return null;
        var previous = await db.Set<PhotoPurchase>().SingleOrDefaultAsync(p => p.OwnerId == owner.Id && p.RequestId == requestId, ct);
        if (previous is not null)
        {
            if (previous.PropertyId != property.Id || previous.Quantity != quantity) throw new ApiException(409, "A képhelyfoglalási azonosító már másik vásárláshoz tartozik.");
            return previous;
        }
        var purchase = Reserve(property, owner, quantity, requestId, now);
        db.Set<PhotoPurchase>().Add(purchase);return purchase;
    }
    public static async Task<(User Owner, Property Property, PhotoPurchase Purchase)> LockAsync(AppDb db, Guid ownerId, Guid propertyId, Guid purchaseId, CancellationToken ct = default, bool includeArchived = false)
    {
        var owner = (await ActivityNotifications.LockUsersAsync(db, [ownerId], ct)).SingleOrDefault()
            ?? throw new ApiException(401, "A fiók nem található.");
        var property = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={propertyId} FOR UPDATE").ToListAsync(ct))
            .SingleOrDefault(p => p.OwnerId == ownerId && (includeArchived || !p.Archived)) ?? throw new ApiException(404, "Az ingatlan nem található.");
        var purchase = (await db.Set<PhotoPurchase>().FromSqlInterpolated($"SELECT * FROM `PhotoPurchases` WHERE `Id`={purchaseId} FOR UPDATE").ToListAsync(ct))
            .SingleOrDefault(p => p.OwnerId == ownerId && p.PropertyId == propertyId) ?? throw new ApiException(404, "A képhelyvásárlás nem található.");
        return (owner, property, purchase);
    }
    /// <summary>Pure activation under caller locks. The caller owns balance/ledger and commit.</summary>
    public static Task ActivateLockedAsync(AppDb db, User owner, Property property, PhotoPurchase purchase, DateTime now, string method, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        if (purchase.OwnerId != owner.Id || property.OwnerId != owner.Id || purchase.PropertyId != property.Id || method is not ("credits" or "card"))
            throw new ApiException(409, "A fizetés nem ehhez az ingatlanhoz tartozik.");
        if (purchase.PaymentMethod is not null && purchase.PaymentMethod != method) throw new ApiException(409, "Ehhez a vásárláshoz már másik fizetési módot választottál.");
        if (purchase.Status == "active") return Task.CompletedTask;
        if (purchase.Status != "pending") throw new ApiException(409, "Ez a képhelyvásárlás nem aktiválható.");
        var slots = PropertyPhotoTerms.Read(property);var pending = slots.Where(s => s.PurchaseId == purchase.Id).ToArray();
        if (pending.Length != purchase.Quantity || pending.Any(s => s.ExpiresAt is not null || s.Url is not null))
            throw new ApiException(409, "A képhelyfoglalás adatai megváltoztak.");
        now = NotificationVisits.Normalize(now);
        PropertyPhotoTerms.Write(property, slots.Select(s => s.PurchaseId == purchase.Id ? s with { ExpiresAt = now.AddMonths(6) } : s));
        purchase.Status = "active";purchase.PaymentMethod = method;purchase.ActivatedAt = now;
        if (method == "card") owner.PhotoWalletEnabled = true;
        return Task.CompletedTask;
    }
    public static object Result(PhotoPurchase purchase, User owner, Property property) => new {
        purchase = new { purchase.Id, purchase.PropertyId, purchase.Status, purchase.Quantity, purchase.CreditsRequired, purchase.AmountMinor,
            purchase.Currency, creditPaymentAllowed = owner.PhotoWalletEnabled && purchase.PaymentMethod != "card", cardRequired = !owner.PhotoWalletEnabled,
            purchase.PaymentMethod }, property = Dto.Property(property, true, owner.AccountType, ownerGivenName: owner.FirstName), owner.Credits
    };
    public static async Task<object> GetStatusAsync(AppDb db, Guid ownerId, Guid propertyId, Guid purchaseId, CancellationToken ct = default)
    {
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        var owner = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.Id == ownerId, ct) ?? throw new ApiException(401, "A fiók nem található.");
        var property = await db.Properties.AsNoTracking().SingleOrDefaultAsync(p => p.Id == propertyId && p.OwnerId == ownerId && !p.Archived, ct)
            ?? throw new ApiException(404, "Az ingatlan nem található.");
        var purchase = await db.Set<PhotoPurchase>().AsNoTracking().SingleOrDefaultAsync(p => p.Id == purchaseId && p.PropertyId == propertyId && p.OwnerId == ownerId, ct)
            ?? throw new ApiException(404, "A képhelyvásárlás nem található.");
        var result = Result(purchase, owner, property);await tx.CommitAsync(ct);return result;
    }
    public static async Task<object> PayCreditsAsync(AppDb db, Guid ownerId, Guid propertyId, Guid purchaseId, Guid requestId, DateTime now, CancellationToken ct = default)
    {
        if (requestId == Guid.Empty) throw new ApiException(400, "Hiányzó fizetési azonosító.");
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var (owner, property, purchase) = await LockAsync(db, ownerId, propertyId, purchaseId, ct);
        if (purchase.Status == "active") { await tx.CommitAsync(ct);return Result(purchase, owner, property); }
        if (!owner.PhotoWalletEnabled) throw new ApiException(409, "Az első képhelyvásárlásodat bankkártyával fizesd ki.");
        if (purchase.PaymentMethod == "card") throw new ApiException(409, "A bankkártyás fizetés már folyamatban van.");
        if (owner.Credits < purchase.CreditsRequired) throw new ApiException(402, "Nincs elegendő kredited a fizetett fényképekhez.");
        await ActivateLockedAsync(db, owner, property, purchase, now, "credits", ct);
        owner.Credits -= purchase.CreditsRequired;
        db.CreditEntries.Add(new CreditEntry { Id = purchase.Id, UserId = owner.Id, Amount = -purchase.CreditsRequired,
            CreatedAt = NotificationVisits.Normalize(now), Description = $"{purchase.Quantity} fizetett fényképhely, fél évre" });
        await db.SaveChangesAsync(ct);await tx.CommitAsync(ct);return Result(purchase, owner, property);
    }
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/properties/{id:guid}/photo-purchases/{purchaseId:guid}", async (Guid id, Guid purchaseId, AppDb db, ClaimsPrincipal principal, CancellationToken ct) =>
            Results.Ok(await GetStatusAsync(db, principal.UserId(), id, purchaseId, ct)));
        api.MapPost("/properties/{id:guid}/photo-purchases/{purchaseId:guid}/credits", async (Guid id, Guid purchaseId, PhotoPurchasePaymentInput input, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken ct) =>
            Results.Ok(await PayCreditsAsync(db, principal.UserId(), id, purchaseId, input.RequestId, clock.GetUtcNow().UtcDateTime, ct))).RequireRateLimiting("property-write");
    }
}
