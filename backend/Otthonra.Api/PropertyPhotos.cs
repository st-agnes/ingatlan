using System.Data;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed class PropertyPhotoAsset
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid OwnerId { get; set; }
    public Guid RequestId { get; set; }
    public Guid? PropertyId { get; set; }
    public string Sha256 { get; set; } = "";
    public string Url { get; set; } = "";
    public string Status { get; set; } = "pending";
    public int Width { get; set; }
    public int Height { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ExpiresAt { get; set; }
    public Guid? LeaseId { get; set; }
    public DateTime? LeaseExpiresAt { get; set; }
}
public static class PropertyPhotoCapacity
{
    public const int Base = PropertyPhotoTerms.Free, Maximum = PropertyPhotoTerms.Maximum;
    public static int Resolve(int current, int? requested)
    {
        if (requested is < Base or > Maximum || current < Base || current > Maximum)
            throw new ApiException(400, "Legfeljebb 10 ingyenes és 100 fizetett képhely adható meg.");
        return Math.Max(current, requested ?? current);
    }
    public static int Apply(Property property, User owner, int? requested, AppDb db) =>
        PropertyPhotoTerms.Assign(property, owner, requested, db, DateTime.UtcNow, Math.Max(0, (requested ?? property.PhotoCapacity) - property.PhotoCapacity));
}

public static class PropertyPhotos
{
    public static readonly TimeSpan StagingLifetime = TimeSpan.FromDays(7);
    private static readonly SemaphoreSlim UploadGate = new(1, 1);
    public static void Configure(ModelBuilder b)
    {
        PropertyPhotoTerms.Configure(b);
        b.Entity<PropertyPhotoAsset>().ToTable("PropertyPhotoAssets");
        b.Entity<PropertyPhotoAsset>().HasIndex(a => new { a.OwnerId, a.RequestId }).IsUnique();
        b.Entity<PropertyPhotoAsset>().HasIndex(a => a.Url).IsUnique();
        b.Entity<PropertyPhotoAsset>().HasIndex(a => new { a.Status, a.ExpiresAt });
        b.Entity<PropertyPhotoAsset>().HasIndex(a => new { a.PropertyId, a.ExpiresAt });
        b.Entity<PropertyPhotoAsset>().HasOne<User>().WithMany().HasForeignKey(a => a.OwnerId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<PropertyPhotoAsset>().HasOne<Property>().WithMany().HasForeignKey(a => a.PropertyId).OnDelete(DeleteBehavior.Restrict);
        // The global string setup runs after Configure; the explicit lengths are
        // reapplied by ConfigureLengths at the end of OnModelCreating.
    }
    public static void ConfigureLengths(ModelBuilder b)
    {
        b.Entity<PropertyPhotoAsset>().Property(a => a.Url).HasMaxLength(700).UseCollation("ascii_bin").HasCharSet("ascii");
        b.Entity<PropertyPhotoAsset>().Property(a => a.Sha256).HasMaxLength(64).UseCollation("ascii_bin").HasCharSet("ascii");
        b.Entity<PropertyPhotoAsset>().Property(a => a.Status).HasMaxLength(20);
    }
    public static IServiceCollection AddPropertyPhotos(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddSingleton(PropertyImageSettings.From(configuration));
        services.AddSingleton<PropertyImageProcessor>();
        services.AddSingleton<R2PhotoStorage>();
        services.AddSingleton<PropertyPhotoCleanup>();
        services.AddHttpClient(R2PhotoStorage.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(45))
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
        return services;
    }
    public static RouteGroupBuilder MapPropertyPhotos(this RouteGroupBuilder api)
    {
        api.MapPost("/property-photos", async (HttpRequest request, AppDb db, ClaimsPrincipal principal,
            PropertyImageProcessor processor, R2PhotoStorage storage, TimeProvider clock, CancellationToken ct) =>
        {
            storage.EnsureConfigured();
            if (!request.HasFormContentType) throw new ApiException(400, "Válassz egy JPEG-, PNG- vagy WebP-képet.");
            if (request.ContentLength > PropertyImageProcessor.MaximumFileBytes + 65536) throw new ApiException(413, "A kép legfeljebb 15 MiB lehet.");
            // Reject rather than queue unbounded 15-MiB request bodies on a small serverless instance.
            if (!await UploadGate.WaitAsync(0, ct)) throw new ApiException(429, "Egy másik kép feldolgozása folyamatban van. Próbáld újra rövidesen.");
            Guid? processingAssetId = null;
            var leaseId = Guid.NewGuid();
            try
            {
                var limit = request.HttpContext.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>();
                if (limit is not null && !limit.IsReadOnly) limit.MaxRequestBodySize = PropertyImageProcessor.MaximumFileBytes + 65536;
                var form = await request.ReadFormAsync(ct);
                if (form.Files.Count != 1 || !Guid.TryParse(form["requestId"], out var requestId) || requestId == Guid.Empty)
                    throw new ApiException(400, "Érvénytelen képfeltöltés vagy feltöltési azonosító.");
                var file = form.Files.GetFile("file");
                if (file is null || file.Length <= 0 || file.Length > PropertyImageProcessor.MaximumFileBytes) throw new ApiException(413, "A kép legfeljebb 15 MiB lehet.");
                await using var bytes = new MemoryStream();
                await using (var stream = file.OpenReadStream()) await stream.CopyToAsync(bytes, ct);
                var sha = Convert.ToHexString(SHA256.HashData(bytes.GetBuffer().AsSpan(0, (int)bytes.Length)));
                var uid = principal.UserId(); var now = clock.GetUtcNow().UtcDateTime;
                PropertyPhotoAsset asset;
                await using (var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
                {
                    _ = await ActivityNotifications.LockUsersAsync(db, [uid], ct);
                    asset = await db.PropertyPhotoAssets.SingleOrDefaultAsync(a => a.OwnerId == uid && a.RequestId == requestId, ct)
                        ?? new PropertyPhotoAsset { OwnerId = uid, RequestId = requestId, Sha256 = sha, CreatedAt = now, ExpiresAt = now + StagingLifetime };
                    if (asset.Sha256 != sha) throw new ApiException(409, "Ezzel az azonosítóval már másik képet töltöttél fel.");
                    if (asset.Status == "deleting" || asset.PropertyId == null && asset.ExpiresAt <= now)
                        throw new ApiException(409, "Ez a feltöltés lejárt. Válaszd ki újra a képet.");
                    if (asset.Status == "processing" && asset.LeaseExpiresAt > now)
                        throw new ApiException(429, "A kép feltöltése folyamatban van. Próbáld újra rövidesen.");
                    if (asset.Status != "ready")
                    {
                        if (await db.PropertyPhotoAssets.CountAsync(a => a.OwnerId == uid && a.PropertyId == null, ct) >= 300 && db.Entry(asset).State == EntityState.Detached)
                            throw new ApiException(429, "Túl sok mentésre váró képed van. Mentsd az ingatlan adatlapját, majd folytasd.");
                        if (db.Entry(asset).State == EntityState.Detached) { asset.Url = storage.Urls(asset.Id).Gallery; db.PropertyPhotoAssets.Add(asset); }
                        asset.Status = "processing"; asset.LeaseId = leaseId; asset.LeaseExpiresAt = now.AddMinutes(2);
                        asset.ExpiresAt = now + StagingLifetime;
                        await db.SaveChangesAsync(ct);
                    }
                    await tx.CommitAsync(ct);
                }
                processingAssetId = asset.Id;
                if (asset.Status == "ready") return Results.Ok(Receipt(asset));
                bytes.Position = 0;
                var processed = await processor.ProcessAsync(bytes, ct);
                await storage.PutAsync(asset.Id, processed, ct);
                await using (var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
                {
                    _ = await ActivityNotifications.LockUsersAsync(db, [uid], ct);
                    await db.Entry(asset).ReloadAsync(ct);
                    if (db.Entry(asset).State == EntityState.Detached)
                    {
                        await QueueGarbageAsync(db, asset.Id, clock.GetUtcNow().UtcDateTime, ct);
                        await tx.CommitAsync(ct);
                        throw new ApiException(409, "A feltöltés lejárt. Válaszd ki újra a képet.");
                    }
                    if (asset.Status != "processing" || asset.LeaseId != leaseId || asset.LeaseExpiresAt <= clock.GetUtcNow().UtcDateTime)
                        throw new ApiException(409, "A feltöltés időközben megváltozott. Próbáld újra rövidesen.");
                    asset.Width = processed.Width; asset.Height = processed.Height; asset.Status = "ready";
                    asset.LeaseId = null; asset.LeaseExpiresAt = null;
                    await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
                }
                return Results.Ok(Receipt(asset));
            }
            catch
            {
                // Request cancellation must not strand the caller's UUID behind
                // a lease. A bounded independent SQL operation permits an immediate
                // retry while retaining any partial objects for the same safe key.
                if (processingAssetId is { } interrupted)
                {
                    using var recovery = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                    try
                    {
                        await db.PropertyPhotoAssets.Where(a => a.Id == interrupted && a.LeaseId == leaseId && a.Status == "processing")
                            .ExecuteUpdateAsync(set => set.SetProperty(a => a.Status, "pending").SetProperty(a => a.LeaseId, (Guid?)null)
                                .SetProperty(a => a.LeaseExpiresAt, (DateTime?)null), recovery.Token);
                        var status = await db.PropertyPhotoAssets.AsNoTracking().Where(a => a.Id == interrupted).Select(a => a.Status).SingleOrDefaultAsync(recovery.Token);
                        if (status is null or "deleting")
                            await QueueGarbageAsync(db, interrupted, clock.GetUtcNow().UtcDateTime, recovery.Token);
                    }
                    catch (Exception) { /* The durable lease/TTL and reset garbage receipt allow a later retry. */ }
                }
                throw;
            }
            finally { UploadGate.Release(); }
        }).RequireRateLimiting("photo-upload").DisableAntiforgery();
        PropertyPhotoTerms.Map(api);
        return api;
    }
    public static object Receipt(PropertyPhotoAsset asset) => new { asset.Id, url = asset.Url,
        thumbnailUrl = asset.Url.Replace("/gallery.webp", "/thumb.webp", StringComparison.Ordinal),
        previewUrl = asset.Url.Replace("/gallery.webp", "/preview.jpg", StringComparison.Ordinal), asset.Width, asset.Height };
    public static Task<int> QueueGarbageAsync(AppDb db, Guid id, DateTime now, CancellationToken ct = default) =>
        db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO `__PropertyPhotoGarbage` (`AssetId`,`CreatedAt`) VALUES ({id},{now}) ON DUPLICATE KEY UPDATE `Generation`=`Generation`+1,`CreatedAt`=VALUES(`CreatedAt`)", ct);
    public static string Variant(string url, string variant, PropertyImageSettings? settings)
    {
        if (variant is not ("thumb.webp" or "preview.jpg") || string.IsNullOrEmpty(settings?.PublicBaseUrl)) return url;
        var prefix = settings.PublicBaseUrl.TrimEnd('/') + "/property-photos/";
        if (!url.StartsWith(prefix, StringComparison.Ordinal)) return url;
        var suffix = url[prefix.Length..];
        return suffix.Length == 45 && suffix.EndsWith("/gallery.webp", StringComparison.Ordinal)
            && Guid.TryParseExact(suffix[..32], "N", out _) ? url[..^"gallery.webp".Length] + variant : url;
    }
    private static bool Managed(string url, string publicBase) => Uri.TryCreate(publicBase.TrimEnd('/') + "/", UriKind.Absolute, out var root)
        && Uri.TryCreate(url, UriKind.Absolute, out var candidate) && candidate.Scheme == root.Scheme
        && candidate.Host.Equals(root.Host, StringComparison.OrdinalIgnoreCase) && candidate.Port == root.Port
        && Uri.UnescapeDataString(candidate.AbsolutePath).StartsWith(Uri.UnescapeDataString(root.AbsolutePath) + "property-photos/", StringComparison.Ordinal);

    /// <summary>Runs under the owner/property locks, inside the property's billing transaction. No network calls.</summary>
    public static async Task BindAsync(AppDb db, Property property, PropertyInput input, User owner, PropertyImageSettings settings, DateTime now, CancellationToken ct)
    {
        var urls = Dto.Strings(property.ImagesJson);
        var assets = await db.PropertyPhotoAssets.Where(a => urls.Contains(a.Url) || a.PropertyId == property.Id).ToListAsync(ct);
        var supplied = urls.ToHashSet(StringComparer.Ordinal);
        var known = assets.Select(a => a.Url).ToHashSet(StringComparer.Ordinal);
        var publicBase = settings.PublicBaseUrl ?? "";
        if (publicBase.Length > 0 && urls.Any(url => Managed(url, publicBase) && !known.Contains(url)))
            throw new ApiException(400, "A feltöltött kép nem található. Töltsd fel újra.");
        foreach (var asset in assets)
        {
            if (supplied.Contains(asset.Url))
            {
                if (asset.OwnerId != owner.Id || asset.Status != "ready" || asset.PropertyId.HasValue && asset.PropertyId != property.Id
                    || asset.PropertyId == null && asset.ExpiresAt <= now)
                    throw new ApiException(403, "Ez a feltöltött kép nem használható ennél az ingatlannál.");
                asset.PropertyId = property.Id; asset.ExpiresAt = null;
            }
            else if (asset.PropertyId == property.Id) { asset.PropertyId = null; asset.ExpiresAt = now + StagingLifetime; }
        }
        PropertyPhotoTerms.Assign(property, owner, input.PhotoCapacity, db, now, input.PhotoPurchaseCredits);
    }
}

/// <summary>Reuses the existing periodic worker/scheduler, with a bounded resumable batch and no new cloud resource.</summary>
public sealed class PropertyPhotoCleanup(IServiceScopeFactory scopes, R2PhotoStorage storage, PropertyImageSettings settings,
    TimeProvider clock, ILogger<PropertyPhotoCleanup> logger)
{
    public const int MaximumCleanupBatchSize = 100;
    public static readonly TimeSpan RemoteWorkBudget = TimeSpan.FromSeconds(30);
    public async Task RunAsync(CancellationToken ct = default)
    {
        await using var scope = scopes.CreateAsyncScope(); var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        await PropertyPhotoTerms.ProcessDueAsync(db, clock.GetUtcNow().UtcDateTime, cancellationToken: ct);
        if (!settings.Enabled) return;
        storage.EnsureConfigured();
        using var timeout = new CancellationTokenSource(RemoteWorkBudget, clock);
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct, timeout.Token);
        try { await RemoveRemoteAsync(db, budget.Token); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested && timeout.IsCancellationRequested)
        {
            // Durable deleting statuses and generation receipts survive a short
            // invocation; a subsequent scheduler tick resumes idempotently.
            logger.LogInformation("Property photo cleanup reached its time budget and will continue later.");
        }
    }
    private async Task RemoveRemoteAsync(AppDb db, CancellationToken ct)
    {
        // The native queue survives a disposable TEST reset, unlike the owner-
        // constrained asset catalogue. Never fetch application data from it.
        // A reset may queue an object while the old instance is still completing
        // its bounded upload. Wait beyond that upload lease before removing it.
        var garbageBefore = clock.GetUtcNow().UtcDateTime.AddMinutes(-5);
        var garbage = await db.Database.SqlQuery<PropertyPhotoGarbage>($"SELECT `AssetId`,`Generation` FROM `__PropertyPhotoGarbage` WHERE `CreatedAt` <= {garbageBefore} ORDER BY `CreatedAt`,`AssetId` LIMIT {MaximumCleanupBatchSize}").ToListAsync(ct);
        foreach (var item in garbage)
        {
            try
            {
                await storage.DeleteAsync(item.AssetId, ct);
                await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `__PropertyPhotoGarbage` WHERE `AssetId`={item.AssetId} AND `Generation`={item.Generation}", ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception) { logger.LogWarning("A reset property photo cleanup will be retried."); }
        }
        var now = clock.GetUtcNow().UtcDateTime;
        var candidates = await db.PropertyPhotoAssets.AsNoTracking().Where(a => a.PropertyId == null && a.ExpiresAt <= now)
            .OrderBy(a => a.ExpiresAt).ThenBy(a => a.Id).Select(a => new { a.Id, a.OwnerId }).Take(MaximumCleanupBatchSize).ToListAsync(ct);
        foreach (var candidate in candidates)
        {
            try
            {
                await using (var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
                {
                    _ = await ActivityNotifications.LockUsersAsync(db, [candidate.OwnerId], ct);
                    var asset = await db.PropertyPhotoAssets.SingleOrDefaultAsync(a => a.Id == candidate.Id, ct);
                    if (asset is null || asset.PropertyId != null || asset.ExpiresAt > now || asset.Status == "processing" && asset.LeaseExpiresAt > now) continue;
                    asset.Status = "deleting"; await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
                }
                await storage.DeleteAsync(candidate.Id, ct); // Remote work is outside all account/property transactions.
                await db.PropertyPhotoAssets.Where(a => a.Id == candidate.Id && a.PropertyId == null && a.Status == "deleting").ExecuteDeleteAsync(ct);
                db.ChangeTracker.Clear();
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception) { db.ChangeTracker.Clear(); logger.LogWarning("A staged property photo cleanup will be retried."); }
        }
    }
}
public sealed class PropertyPhotoGarbage
{
    public Guid AssetId { get; set; }
    public long Generation { get; set; }
}
