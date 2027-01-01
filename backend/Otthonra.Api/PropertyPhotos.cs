using System.Data;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using MySqlConnector;
using System.Security.Cryptography;
using System.Text;

namespace Otthonra.Api;

public sealed class PropertyPhotoAsset
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid OwnerId { get; set; }
    public Guid RequestId { get; set; }
    public Guid? PropertyId { get; set; }
    [JsonIgnore] public Guid? UploadPropertyId { get; set; }
    [JsonIgnore] public string? UploadManifestJson { get; set; }
    [JsonIgnore] public string? UploadRight { get; set; }
    [JsonIgnore] public DateTime? UploadExpiresAt { get; set; }
    [JsonIgnore] public DateTime? UploadBoundAt { get; set; }
    [JsonIgnore] public DateTime? CancelledAt { get; set; }
    public string Sha256 { get; set; } = "";
    // Private detection data. Older or low-information photos deliberately have
    // no perceptual fingerprint; upload receipts never include these columns.
    [JsonIgnore] public int? FingerprintVersion { get; set; }
    [JsonIgnore] public ulong? DifferenceHash { get; set; }
    [JsonIgnore] public ulong? AverageHash { get; set; }
    [JsonIgnore] public ushort? FingerprintBand0 { get; set; }
    [JsonIgnore] public ushort? FingerprintBand1 { get; set; }
    [JsonIgnore] public ushort? FingerprintBand2 { get; set; }
    [JsonIgnore] public ushort? FingerprintBand3 { get; set; }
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

}

public sealed record PropertyPhotoAttachmentInput(string[]? Images);
public sealed record PhotoUploadVariant(string Name, string ContentType, long Bytes, string Sha256);
public sealed record PhotoUploadFingerprint(int Version, string DifferenceHash, string AverageHash);
public sealed record PhotoUploadInput(Guid RequestId, string SourceSha256, int Width, int Height,
    PhotoUploadFingerprint? Fingerprint, string[] RetainedImages, PhotoUploadVariant[] Variants);
public sealed record PhotoUploadAction(Guid RequestId);
public sealed record PhotoUploadTarget(string Name, string Url, Dictionary<string, string> Headers);

/// <summary>TEST resets hold these same locks; never issue a URL for a row outside their garbage snapshot.</summary>
public sealed class PropertyPhotoUploadResetGate(bool enabled)
{
    public async Task<object> ReserveAsync(AppDb db, Guid uid, Guid propertyId, PhotoUploadInput input,
        R2PhotoStorage storage, DateTime now, CancellationToken ct)
    {
        if (!enabled) return await PropertyPhotos.ReserveAsync(db, uid, propertyId, input, storage, now, ct);
        var settings = new MySqlConnectionStringBuilder(db.Database.GetConnectionString()
            ?? throw new InvalidOperationException("The photo database is not configured.")) { Pooling = false };
        // A dedicated unpooled session releases every advisory lock even when a caller is cancelled.
        await using var guard = new MySqlConnection(settings.ConnectionString);
        await guard.OpenAsync(ct);
        var deploymentLock = "otthonra-deployment-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(settings.Database)))[..24];
        foreach (var name in new[] { deploymentLock, TestDataSeed.LockName(settings.Database) })
        {
            await using var command = guard.CreateCommand(); command.CommandText = "SELECT GET_LOCK(@name,0)";
            command.Parameters.AddWithValue("@name", name);
            if (Convert.ToInt32(await command.ExecuteScalarAsync(ct)) != 1)
                throw new ApiException(429, "A tesztadatok frissítése folyamatban van. Próbáld újra rövidesen.");
        }
        return await PropertyPhotos.ReserveAsync(db, uid, propertyId, input, storage, now, ct);
    }
}

public static class PropertyPhotos
{
    public static readonly TimeSpan StagingLifetime = TimeSpan.FromDays(7);
    public const string Version = "20270108-direct-r2-photo-uploads";
    public static readonly TimeSpan ReservationLifetime = TimeSpan.FromMinutes(20);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    public static void Configure(ModelBuilder b)
    {
        PropertyPhotoTerms.Configure(b);
        b.Entity<PropertyPhotoAsset>().ToTable("PropertyPhotoAssets");
        b.Entity<PropertyPhotoAsset>().HasIndex(a => new { a.OwnerId, a.RequestId }).IsUnique();
        b.Entity<PropertyPhotoAsset>().HasIndex(a => a.Url).IsUnique();
        b.Entity<PropertyPhotoAsset>().HasIndex(a => new { a.UploadPropertyId, a.ExpiresAt });
        b.Entity<PropertyPhotoAsset>().Property(a => a.UploadManifestJson).HasColumnType("longtext");
        b.Entity<PropertyPhotoAsset>().HasOne<Property>().WithMany().HasForeignKey(a => a.UploadPropertyId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<PropertyPhotoAsset>().HasIndex(a => new { a.Status, a.ExpiresAt });
        b.Entity<PropertyPhotoAsset>().HasIndex(a => new { a.PropertyId, a.ExpiresAt });
        for (var band = 0; band < 4; band++)
            b.Entity<PropertyPhotoAsset>().HasIndex(nameof(PropertyPhotoAsset.FingerprintVersion),
                $"FingerprintBand{band}", nameof(PropertyPhotoAsset.PropertyId))
                .HasDatabaseName($"IX_PropertyPhotoAssets_DuplicateBand{band}");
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
        b.Entity<PropertyPhotoAsset>().Property(a => a.UploadRight).HasMaxLength(40).UseCollation("ascii_bin").HasCharSet("ascii");
    }
    public static IServiceCollection AddPropertyPhotos(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddSingleton(PropertyImageSettings.From(configuration));
        services.AddSingleton(new PropertyPhotoUploadResetGate(string.Equals(configuration["Deployment:Environment"]?.Trim(), "test", StringComparison.OrdinalIgnoreCase)));
        services.AddSingleton<PropertyImageProcessor>();
        services.AddSingleton<R2PhotoStorage>();
        services.AddSingleton<PropertyPhotoCleanup>();
        services.AddHttpClient(R2PhotoStorage.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(45))
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
        return services;
    }
    public static RouteGroupBuilder MapPropertyPhotos(this RouteGroupBuilder api)
    {
        api.MapPost("/properties/{id:guid}/photo-uploads", async (Guid id, PhotoUploadInput input, AppDb db,
            ClaimsPrincipal principal, R2PhotoStorage storage, PropertyPhotoUploadResetGate resetGate, TimeProvider clock, CancellationToken ct) =>
            Results.Ok(await resetGate.ReserveAsync(db, principal.UserId(), id, input, storage, clock.GetUtcNow().UtcDateTime, ct)))
            .RequireRateLimiting("photo-upload");
        api.MapPost("/properties/{id:guid}/photo-uploads/{assetId:guid}/complete", async (Guid id, Guid assetId,
            PhotoUploadAction input, AppDb db, ClaimsPrincipal principal, R2PhotoStorage storage, TimeProvider clock, CancellationToken ct) =>
            Results.Ok(await CompleteAsync(db, principal.UserId(), id, assetId, input.RequestId, storage, clock, ct)))
            .RequireRateLimiting("photo-upload");
        api.MapDelete("/properties/{id:guid}/photo-uploads/{assetId:guid}", async (Guid id, Guid assetId,
            [Microsoft.AspNetCore.Mvc.FromBody] PhotoUploadAction input, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken ct) =>
        {
            await CancelAsync(db, principal.UserId(), id, assetId, input.RequestId, clock.GetUtcNow().UtcDateTime, ct);
            return Results.NoContent();
        }).RequireRateLimiting("photo-upload");
        PropertyPhotoTerms.Map(api);
        return api;
    }

    public static PhotoUploadInput ValidateUpload(PhotoUploadInput input)
    {
        static bool Hash(string? value, int length) => value is not null && value.Length == length && value.All(Uri.IsHexDigit);
        if (input.RequestId == Guid.Empty || !Hash(input.SourceSha256, 64) || input.Width is < 1 or > 1920 || input.Height is < 1 or > 1920
            || input.RetainedImages is null || input.RetainedImages.Length > PropertyPhotoTerms.Maximum
            || input.RetainedImages.Any(url => string.IsNullOrEmpty(url) || url.Length > 2000)
            || input.RetainedImages.Distinct(StringComparer.Ordinal).Count() != input.RetainedImages.Length
            || input.Variants is not { Length: 3 }) throw new ApiException(400, "Érvénytelen képfeltöltési jegyzék.");
        var expected = new Dictionary<string, string>(StringComparer.Ordinal) { ["gallery.webp"] = "image/webp", ["thumb.webp"] = "image/webp", ["preview.jpg"] = "image/jpeg" };
        if (input.Variants.Any(v => v is null || !expected.TryGetValue(v.Name ?? "", out var type) || type != v.ContentType
            || v.Bytes is < 1 or > 15 * 1024 * 1024 || !Hash(v.Sha256, 64))
            || input.Variants.Select(v => v.Name).Distinct(StringComparer.Ordinal).Count() != 3
            || input.Variants.Sum(v => v.Bytes) > 20 * 1024 * 1024)
            throw new ApiException(400, "Érvénytelen képfeltöltési változatok.");
        var fingerprint = input.Fingerprint;
        if (fingerprint is not null && (fingerprint.Version != PropertyImageFingerprint.CurrentVersion
            || !Hash(fingerprint.DifferenceHash, 16) || !Hash(fingerprint.AverageHash, 16)))
            throw new ApiException(400, "Érvénytelen képujjlenyomat.");
        return input with { SourceSha256 = input.SourceSha256.ToLowerInvariant(),
            RetainedImages = input.RetainedImages.Order(StringComparer.Ordinal).ToArray(),
            Variants = input.Variants.OrderBy(v => v.Name, StringComparer.Ordinal).Select(v => v with { Sha256 = v.Sha256.ToLowerInvariant() }).ToArray(),
            Fingerprint = fingerprint is null ? null : fingerprint with { DifferenceHash = fingerprint.DifferenceHash.ToLowerInvariant(), AverageHash = fingerprint.AverageHash.ToLowerInvariant() } };
    }
    private static async Task<(User Owner, Property Property)> LockUploadAsync(AppDb db, Guid uid, Guid propertyId, CancellationToken ct)
    {
        var owner = (await ActivityNotifications.LockUsersAsync(db, [uid], ct)).SingleOrDefault()
            ?? throw new ApiException(404, "A felhasználó nem található.");
        await db.Entry(owner).ReloadAsync(ct);
        if (owner.EmailVerifiedAt is null) throw new ApiException(403, "Előbb erősítsd meg az e-mail-címedet.");
        var property = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={propertyId} FOR UPDATE").ToListAsync(ct))
            .SingleOrDefault(p => p.OwnerId == uid && !p.Archived) ?? throw new ApiException(404, "Az ingatlan nem található.");
        await db.Entry(property).ReloadAsync(ct);
        if (property.OwnerId != uid || property.Archived) throw new ApiException(404, "Az ingatlan nem található.");
        return (owner, property);
    }
    private static async Task EnsureActiveAsync(AppDb db, Property property, CancellationToken ct)
    {
        if (await db.Set<PhotoPurchase>().AnyAsync(p => p.PropertyId == property.Id && p.Status == "pending", ct)
            || PropertyPhotoTerms.Read(property).Any(s => s.ExpiresAt is null))
            throw new ApiException(409, "Előbb fizesd ki a függőben lévő képhelyvásárlást.");
    }
    private static string PaidRight(Guid id) => "paid:" + id.ToString("N");
    private static bool ActiveRight(Property property, string? right, DateTime now) => right is not null &&
        (right.StartsWith("free:", StringComparison.Ordinal) && int.TryParse(right.AsSpan(5), out var index) && index is >= 0 and < PropertyPhotoTerms.Free
        || PropertyPhotoTerms.Read(property).Any(s => s.ExpiresAt > now && PaidRight(s.Id) == right));

    public static async Task<object> ReserveAsync(AppDb db, Guid uid, Guid propertyId, PhotoUploadInput supplied,
        R2PhotoStorage storage, DateTime now, CancellationToken ct = default)
    {
        var input = ValidateUpload(supplied); var manifest = JsonSerializer.Serialize(input, Json);
        storage.EnsureConfigured(); now = NotificationVisits.Normalize(now);
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var (_, property) = await LockUploadAsync(db, uid, propertyId, ct);
        var asset = await db.PropertyPhotoAssets.SingleOrDefaultAsync(a => a.OwnerId == uid && a.RequestId == input.RequestId, ct);
        if (asset is not null)
        {
            await db.Entry(asset).ReloadAsync(ct);
            if (asset.UploadPropertyId != propertyId || asset.UploadManifestJson != manifest)
                throw new ApiException(409, "Ez a feltöltési azonosító már másik képhez tartozik.");
            if (asset.CancelledAt is not null || asset.Status is "deleting" or "expired") throw new ApiException(409, "Ez a feltöltés már nem használható. Válaszd ki újra a képet.");
            if (asset.Status == "ready")
            {
                if (asset.PropertyId is null && asset.ExpiresAt <= now) throw new ApiException(409, "Ez a feltöltés lejárt. Válaszd ki újra a képet.");
                await tx.CommitAsync(ct); return UploadReceipt(asset);
            }
        }
        await EnsureActiveAsync(db, property, ct);
        var claims = await db.PropertyPhotoAssets.Where(a => a.OwnerId == uid && a.UploadPropertyId == propertyId && a.Id != (asset == null ? Guid.Empty : asset.Id)
            && a.CancelledAt == null && (a.Status == "uploading" || a.Status == "ready")
            && (a.PropertyId != null || a.UploadManifestJson != null && a.UploadBoundAt == null && a.ExpiresAt > now)).ToListAsync(ct);
        // Pre-direct-upload receipts remain usable, but only their verified owner may retain them.
        // Scope them on first admission; omitted legacy receipts never hold an independent reservation.
        var legacy = await db.PropertyPhotoAssets.Where(a => input.RetainedImages.Contains(a.Url) && a.OwnerId == uid && a.Status == "ready"
            && a.CancelledAt == null && a.PropertyId == null && a.UploadManifestJson == null && a.ExpiresAt > now
            && (a.UploadPropertyId == null || a.UploadPropertyId == propertyId)).ToListAsync(ct);
        var current = Dto.Strings(property.ImagesJson).ToHashSet(StringComparer.Ordinal);
        if (input.RetainedImages.Any(url => !current.Contains(url) && !claims.Any(a => a.Url == url && a.Status == "ready" && a.PropertyId == null) && !legacy.Any(a => a.Url == url)))
            throw new ApiException(409, "A megtartott fényképek listája időközben megváltozott.");
        var retained = input.RetainedImages.ToHashSet(StringComparer.Ordinal);
        var paid = PropertyPhotoTerms.Read(property);
        var paidUrls = paid.Where(s => s.Url is not null).Select(s => s.Url!).ToHashSet(StringComparer.Ordinal);
        var occupied = claims.Where(a => a.PropertyId == null || retained.Contains(a.Url)).Select(a => a.UploadRight!).Where(r => r is not null).ToHashSet(StringComparer.Ordinal);
        foreach (var slot in paid.Where(s => s.Url is not null && retained.Contains(s.Url))) occupied.Add(PaidRight(slot.Id));
        // Bound free rights are stable once assigned. Older images fill the remaining indices deterministically.
        var freeCurrent = Dto.Strings(property.ImagesJson).Where(url => !paidUrls.Contains(url)).Order(StringComparer.Ordinal).ToArray();
        var freeMap = new Dictionary<string, string>(StringComparer.Ordinal);
        var assigned = new HashSet<string>(StringComparer.Ordinal);
        foreach (var url in freeCurrent)
        {
            var right = claims.FirstOrDefault(a => a.Url == url)?.UploadRight;
            if (right?.StartsWith("free:", StringComparison.Ordinal) == true && assigned.Add(right)) freeMap[url] = right;
        }
        foreach (var url in freeCurrent.Where(url => !freeMap.ContainsKey(url)))
        {
            var right = Enumerable.Range(0, PropertyPhotoTerms.Free).Select(i => "free:" + i).FirstOrDefault(r => !assigned.Contains(r));
            if (right is null) throw new ApiException(409, "A fényképhelyek megváltoztak.");
            assigned.Add(right); freeMap[url] = right;
        }
        foreach (var entry in freeMap.Where(pair => retained.Contains(pair.Key))) occupied.Add(entry.Value);
        var rights = Enumerable.Range(0, PropertyPhotoTerms.Free).Select(i => "free:" + i)
            .Concat(paid.Where(s => s.ExpiresAt > now).Select(s => PaidRight(s.Id))).ToArray();
        foreach (var previous in legacy.OrderBy(a => a.Url, StringComparer.Ordinal))
        {
            var right = previous.UploadRight;
            if (right is null || right == asset?.UploadRight || !rights.Contains(right, StringComparer.Ordinal) || occupied.Contains(right))
                right = rights.FirstOrDefault(candidate => !occupied.Contains(candidate) && candidate != asset?.UploadRight);
            if (right is null) throw new ApiException(409, "Nincs elég aktív fényképhely a korábban feltöltött képekhez.");
            previous.UploadPropertyId = propertyId; previous.UploadRight = right; occupied.Add(right);
        }
        var selected = asset?.UploadRight;
        if (selected is not null && (!rights.Contains(selected, StringComparer.Ordinal) || occupied.Contains(selected)))
            throw new ApiException(409, "A lefoglalt fényképhely időközben megváltozott. Válaszd ki újra a képet.");
        selected ??= rights.FirstOrDefault(r => !occupied.Contains(r));
        if (selected is null) throw new ApiException(409, "Nincs szabad, aktív fényképhely. Távolíts el egy képet, vagy vásárolj képhelyet.");
        if (asset is null)
        {
            asset = new PropertyPhotoAsset { OwnerId = uid, RequestId = input.RequestId, UploadPropertyId = propertyId,
                Sha256 = input.SourceSha256, UploadManifestJson = manifest, Width = input.Width, Height = input.Height, CreatedAt = now };
            asset.Url = storage.Urls(asset.Id).Gallery;
            var feature = input.Fingerprint;
            // Client evidence is untrusted observational data; derive the private bands here.
            ApplyFingerprint(asset, feature is null ? null : new PropertyImageFingerprint(
                Convert.ToUInt64(feature.DifferenceHash, 16), Convert.ToUInt64(feature.AverageHash, 16)));
            db.PropertyPhotoAssets.Add(asset);
        }
        asset.UploadRight = selected; asset.Status = "uploading";
        var uploadExpiresAt = now + R2PhotoStorage.UploadLifetime;
        var paidDeadline = paid.SingleOrDefault(slot => PaidRight(slot.Id) == selected)?.ExpiresAt;
        asset.UploadExpiresAt = paidDeadline.HasValue && paidDeadline.Value < uploadExpiresAt ? paidDeadline.Value : uploadExpiresAt;
        asset.ExpiresAt = now + ReservationLifetime;
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
        return UploadReceipt(asset, storage.Presign(asset.Id, input.Variants, asset.UploadExpiresAt.Value));
    }
    private static async Task<PropertyPhotoAsset> FindUploadAsync(AppDb db, Guid uid, Guid propertyId, Guid assetId, Guid requestId, CancellationToken ct)
    {
        if (requestId == Guid.Empty) throw new ApiException(400, "Hiányzó feltöltési azonosító.");
        var asset = await db.PropertyPhotoAssets.SingleOrDefaultAsync(a => a.Id == assetId && a.OwnerId == uid && a.UploadPropertyId == propertyId && a.RequestId == requestId, ct)
            ?? throw new ApiException(404, "A feltöltés nem található.");
        await db.Entry(asset).ReloadAsync(ct);
        return asset;
    }
    public static async Task<object> CompleteAsync(AppDb db, Guid uid, Guid propertyId, Guid assetId, Guid requestId,
        R2PhotoStorage storage, TimeProvider clock, CancellationToken ct = default)
    {
        PropertyPhotoAsset asset;
        await using (var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
        {
            var (_, property) = await LockUploadAsync(db, uid, propertyId, ct);
            asset = await FindUploadAsync(db, uid, propertyId, assetId, requestId, ct);
            if (asset.CancelledAt is not null || asset.Status is "deleting" or "expired") throw new ApiException(409, "A feltöltés már nem használható.");
            if (asset.Status == "ready")
            {
                if (asset.PropertyId is null && asset.ExpiresAt <= clock.GetUtcNow().UtcDateTime) throw new ApiException(409, "Ez a feltöltés lejárt. Válaszd ki újra a képet.");
                await tx.CommitAsync(ct); return UploadReceipt(asset);
            }
            await EnsureActiveAsync(db, property, ct);
            if (asset.ExpiresAt <= clock.GetUtcNow().UtcDateTime || !ActiveRight(property, asset.UploadRight, clock.GetUtcNow().UtcDateTime))
                throw new ApiException(409, "A feltöltési engedély lejárt. Próbáld újra.");
            await tx.CommitAsync(ct);
        }
        var manifest = JsonSerializer.Deserialize<PhotoUploadInput>(asset.UploadManifestJson!, Json)!;
        await storage.VerifyAsync(asset.Id, manifest.Variants, ct);
        await using (var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
        {
            var (_, property) = await LockUploadAsync(db, uid, propertyId, ct);
            asset = await FindUploadAsync(db, uid, propertyId, assetId, requestId, ct);
            var now = clock.GetUtcNow().UtcDateTime;
            if (asset.CancelledAt is not null || asset.Status is "deleting" or "expired" || asset.ExpiresAt <= now)
                throw new ApiException(409, "A feltöltés időközben lejárt.");
            if (asset.Status == "ready") { await tx.CommitAsync(ct); return UploadReceipt(asset); }
            await EnsureActiveAsync(db, property, ct);
            if (!ActiveRight(property, asset.UploadRight, now)) throw new ApiException(409, "A fényképhely időközben lejárt.");
            asset.Status = "ready"; asset.ExpiresAt = now + StagingLifetime;
            await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
        }
        return UploadReceipt(asset);
    }
    public static async Task CancelAsync(AppDb db, Guid uid, Guid propertyId, Guid assetId, Guid requestId, DateTime now, CancellationToken ct = default)
    {
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        _ = await LockUploadAsync(db, uid, propertyId, ct);
        var asset = await FindUploadAsync(db, uid, propertyId, assetId, requestId, ct);
        if (asset.PropertyId is not null) throw new ApiException(409, "A mentett fényképet az ingatlan adatlapján távolítsd el.");
        if (asset.CancelledAt is null)
        {
            asset.CancelledAt = now; asset.Status = "deleting"; asset.ExpiresAt = asset.UploadExpiresAt > now ? asset.UploadExpiresAt : now;
            await QueueGarbageAsync(db, asset.Id, asset.UploadExpiresAt > now ? asset.UploadExpiresAt.Value : now, ct);
            await db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);
    }
    public static object UploadReceipt(PropertyPhotoAsset asset, PhotoUploadTarget[]? uploads = null) => new {
        asset.Id, propertyId = asset.UploadPropertyId, status = asset.Status == "ready" ? "ready" : "uploading", url = asset.Url,
        thumbnailUrl = asset.Url.Replace("/gallery.webp", "/thumb.webp", StringComparison.Ordinal),
        previewUrl = asset.Url.Replace("/gallery.webp", "/preview.jpg", StringComparison.Ordinal), asset.Width, asset.Height,
        expiresAt = asset.UploadExpiresAt, uploads = uploads ?? [] };
    public static object Receipt(PropertyPhotoAsset asset) => new { asset.Id, url = asset.Url,
        thumbnailUrl = asset.Url.Replace("/gallery.webp", "/thumb.webp", StringComparison.Ordinal),
        previewUrl = asset.Url.Replace("/gallery.webp", "/preview.jpg", StringComparison.Ordinal), asset.Width, asset.Height };
    public static void ApplyFingerprint(PropertyPhotoAsset asset, PropertyImageFingerprint? fingerprint)
    {
        // A completed low-information image has a version but no hashes. Null
        // version is reserved for old assets still awaiting the deployment pass.
        asset.FingerprintVersion = PropertyImageFingerprint.CurrentVersion;
        asset.DifferenceHash = fingerprint?.DifferenceHash;
        asset.AverageHash = fingerprint?.AverageHash;
        asset.FingerprintBand0 = fingerprint?.Band0;
        asset.FingerprintBand1 = fingerprint?.Band1;
        asset.FingerprintBand2 = fingerprint?.Band2;
        asset.FingerprintBand3 = fingerprint?.Band3;
    }
    /// <summary>
    /// Resumable deployment-only pass over existing ready, bound R2 images.
    /// A sixty-four-row keyset page and sequential bounded object reads keep
    /// retained memory independent of catalogue size. Arbitrary legacy image
    /// URLs are never fetched; an unavailable provider leaves the pass resumable.
    /// </summary>
    public static async Task<bool> BackfillFingerprintsAsync(AppDb db, R2PhotoStorage storage,
        PropertyImageProcessor processor, CancellationToken cancellationToken = default)
    {
        var after = Guid.Empty;
        var changed = false;
        var invalidated = false;
        while (true)
        {
            var page = await db.PropertyPhotoAssets.FromSqlInterpolated($"""
                SELECT * FROM `PropertyPhotoAssets`
                WHERE `Id` > {after} AND `Status` = 'ready' AND `PropertyId` IS NOT NULL AND `FingerprintVersion` IS NULL
                ORDER BY `Id` LIMIT 64
                """).AsNoTracking().ToListAsync(cancellationToken);
            if (page.Count == 0) return changed;
            storage.EnsureConfigured();
            foreach (var asset in page)
            {
                cancellationToken.ThrowIfCancellationRequested();
                after = asset.Id;
                // Checking the recorded public URL is only an ownership/scope
                // guard. The GET itself always constructs the private fixed key.
                if (!StringComparer.Ordinal.Equals(asset.Url, storage.Urls(asset.Id).Gallery)) continue;
                // Invalidate before the first trusted read/update. If the job
                // stops after its final image, retry must still compare the new
                // evidence. Unsupported legacy URLs alone do not force a scan.
                if (!invalidated)
                {
                    await db.Set<PropertyDuplicateBackfill>().ExecuteDeleteAsync(cancellationToken);
                    invalidated = true;
                }
                var encoded = await storage.GetGalleryAsync(asset.Id, cancellationToken);
                PropertyImageFingerprint? fingerprint = null;
                if (encoded is not null)
                {
                    using var stream = new MemoryStream(encoded, writable: false);
                    fingerprint = await processor.CreateFingerprintAsync(stream, cancellationToken);
                }
                var target = asset.PropertyId;
                var updated = await db.PropertyPhotoAssets.Where(row => row.Id == asset.Id && row.PropertyId == target
                    && row.Status == "ready" && row.FingerprintVersion == null)
                    .ExecuteUpdateAsync(set => set
                        .SetProperty(row => row.FingerprintVersion, (int?)PropertyImageFingerprint.CurrentVersion)
                        .SetProperty(row => row.DifferenceHash, fingerprint == null ? null : (ulong?)fingerprint.DifferenceHash)
                        .SetProperty(row => row.AverageHash, fingerprint == null ? null : (ulong?)fingerprint.AverageHash)
                        .SetProperty(row => row.FingerprintBand0, fingerprint == null ? null : (ushort?)fingerprint.Band0)
                        .SetProperty(row => row.FingerprintBand1, fingerprint == null ? null : (ushort?)fingerprint.Band1)
                        .SetProperty(row => row.FingerprintBand2, fingerprint == null ? null : (ushort?)fingerprint.Band2)
                        .SetProperty(row => row.FingerprintBand3, fingerprint == null ? null : (ushort?)fingerprint.Band3), cancellationToken);
                changed |= updated > 0;
            }
        }
    }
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
    public static Task BindAsync(AppDb db, Property property, PropertyInput input, User owner, PropertyImageSettings settings, DateTime now, CancellationToken ct) =>
        BindImagesAsync(db, property, owner, settings, now, ct, input.PhotoCapacity, input.PhotoPurchaseCredits);

    public static async Task BindImagesAsync(AppDb db, Property property, User owner, PropertyImageSettings settings, DateTime now, CancellationToken ct,
        int? requestedCapacity = null, int? approvedCredits = 0)
    {
        var urls = Dto.Strings(property.ImagesJson);
        var assets = await db.PropertyPhotoAssets.Where(a => urls.Contains(a.Url) || a.PropertyId == property.Id).ToListAsync(ct);
        var supplied = urls.ToHashSet(StringComparer.Ordinal);
        var known = assets.Select(a => a.Url).ToHashSet(StringComparer.Ordinal);
        var publicBase = settings.PublicBaseUrl ?? "";
        if (publicBase.Length > 0 && urls.Any(url => Managed(url, publicBase) && !known.Contains(url)))
            throw new ApiException(400, "A feltöltött kép nem található. Töltsd fel újra.");
        var newlyBound = assets.Where(a => supplied.Contains(a.Url) && a.PropertyId is null).Select(a => a.Id).ToHashSet();
        foreach (var asset in assets)
        {
            if (supplied.Contains(asset.Url))
            {
                if (asset.OwnerId != owner.Id || asset.Status != "ready" || asset.PropertyId.HasValue && asset.PropertyId != property.Id
                    || asset.UploadPropertyId.HasValue && asset.UploadPropertyId != property.Id || asset.CancelledAt is not null
                    || asset.PropertyId == null && asset.ExpiresAt <= now)
                    throw new ApiException(403, "Ez a feltöltött kép nem használható ennél az ingatlannál.");
                asset.PropertyId = property.Id; asset.ExpiresAt = null;
                if (asset.UploadPropertyId is not null) asset.UploadBoundAt ??= now;
            }
            else if (asset.PropertyId == property.Id) { asset.PropertyId = null; asset.ExpiresAt = now + StagingLifetime; }
        }
        // Reserved paid rights keep their original identity and deadline when replacing a full editor list.
        var slots = PropertyPhotoTerms.Read(property).ToList();
        var incoming = assets.Where(a => supplied.Contains(a.Url) && a.UploadRight is not null).ToArray();
        if (incoming.Select(a => a.UploadRight).Distinct(StringComparer.Ordinal).Count() != incoming.Length)
            throw new ApiException(409, "Ugyanazt a fényképhelyet több kép nem használhatja.");
        foreach (var asset in incoming.Where(a => a.UploadRight!.StartsWith("paid:", StringComparison.Ordinal)))
        {
            var index = slots.FindIndex(slot => PaidRight(slot.Id) == asset.UploadRight);
            if (index < 0 || newlyBound.Contains(asset.Id) && (slots[index].ExpiresAt <= now || slots[index].ExpiresAt is null)
                || slots[index].Url is not null && slots[index].Url != asset.Url && supplied.Contains(slots[index].Url!))
                throw new ApiException(409, "A lefoglalt fizetett fényképhely már nem használható.");
            slots[index] = slots[index] with { Url = asset.Url };
        }
        PropertyPhotoTerms.Write(property, slots);
        PropertyPhotoTerms.Assign(property, owner, requestedCapacity, db, now, approvedCredits);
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
                await db.PropertyPhotoAssets.Where(a => a.Id == item.AssetId && a.PropertyId == null && a.CancelledAt != null)
                    .ExecuteUpdateAsync(set => set.SetProperty(a => a.Status, "expired").SetProperty(a => a.ExpiresAt, (DateTime?)null), ct);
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
                    if (asset is null || asset.PropertyId != null || asset.ExpiresAt > now || asset.UploadExpiresAt >= now
                        || asset.Status == "processing" && asset.LeaseExpiresAt > now) continue;
                    asset.Status = "deleting"; await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
                }
                await storage.DeleteAsync(candidate.Id, ct); // Remote work is outside all account/property transactions.
                await db.PropertyPhotoAssets.Where(a => a.Id == candidate.Id && a.PropertyId == null && a.Status == "deleting" && a.UploadPropertyId != null)
                    .ExecuteUpdateAsync(set => set.SetProperty(a => a.Status, "expired").SetProperty(a => a.ExpiresAt, (DateTime?)null), ct);
                await db.PropertyPhotoAssets.Where(a => a.Id == candidate.Id && a.PropertyId == null && a.Status == "deleting" && a.UploadPropertyId == null).ExecuteDeleteAsync(ct);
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
