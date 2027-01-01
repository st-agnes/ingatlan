using System.Data;
using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using MySqlConnector;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

[Collection(HostedFixturePlanCollection.Name)]
public sealed class PropertyPhotoUploadConcurrencyTests
{
    private static PropertyImageSettings Settings() => new(true,
        "https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com", "photos-dev", "https://photos.example.test",
        "test-access-key-123456", "test-secret-key-1234567890");
    private static AppDb Context(string connection) => new(new DbContextOptionsBuilder<AppDb>().UseMySql(connection,
        new MySqlServerVersion(new Version(8, 4, 0))).Options);
    private static Property PhotoProperty(User owner, string title = "Teszt") => new() { OwnerId = owner.Id, Title = title,
        City = "Debrecen", LocationId = "city:Debrecen", StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = "1",
        Latitude = 47.53, Longitude = 21.62, Price = 60_000_000, Area = 60, Rooms = 3, Floor = 2, BuildingFloors = 5,
        Condition = "Jó", Building = "Tégla", HeatingType = "Gázkazán" };
    private static PhotoUploadInput Input(string[]? retained = null, Guid? requestId = null) => new(requestId ?? Guid.NewGuid(), new string('a', 64), 100, 50,
        new(1, "0123456789abcdef", "fedcba9876543210"), retained ?? [],
        [new("gallery.webp", "image/webp", 100, new string('b', 64)), new("thumb.webp", "image/webp", 20, new string('c', 64)), new("preview.jpg", "image/jpeg", 50, new string('d', 64))]);
    private static JsonElement Json(object value) => JsonSerializer.SerializeToElement(value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
    private sealed class UploadClock(DateTime now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(now, TimeSpan.Zero);
    }
    private sealed class Heads : HttpMessageHandler, IHttpClientFactory
    {
        public int Calls;
        public bool MissingPreview;
        public Func<Task>? AfterPreview;
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Head, request.Method); Assert.Null(request.Content); Interlocked.Increment(ref Calls);
            var variant = Input().Variants.Single(v => request.RequestUri!.AbsolutePath.EndsWith('/' + v.Name, StringComparison.Ordinal));
            if (MissingPreview && variant.Name == "preview.jpg") return new HttpResponseMessage(HttpStatusCode.NotFound);
            var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([]) };
            response.Content.Headers.ContentLength = variant.Bytes; response.Content.Headers.ContentType = new(variant.ContentType);
            response.Headers.TryAddWithoutValidation("x-amz-checksum-sha256", Convert.ToBase64String(Convert.FromHexString(variant.Sha256)));
            if (variant.Name == "preview.jpg" && AfterPreview is { } after) { AfterPreview = null; await after(); }
            return response;
        }
    }

    [Fact]
    public async Task OnlyPropertyScopedJsonRoutesExistAndMultipartUploadCannotBypassReservation()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Services.AddDbContext<AppDb>(options => options.UseMySql("Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))));
        builder.Services.AddSingleton(TimeProvider.System); builder.Services.AddSingleton(new PropertyPhotoUploadResetGate(false));
        using var heads = new Heads(); builder.Services.AddSingleton(new R2PhotoStorage(heads, Settings(), TimeProvider.System));
        await using var app = builder.Build(); app.MapGroup("/api").MapPropertyPhotos();
        var routes = ((IEndpointRouteBuilder)app).DataSources.SelectMany(s => s.Endpoints).OfType<RouteEndpoint>().Select(e => e.RoutePattern.RawText).ToArray();
        Assert.DoesNotContain("/api/property-photos", routes);
        Assert.Contains("/api/properties/{id:guid}/photo-uploads", routes);
        Assert.Contains("/api/properties/{id:guid}/photo-uploads/{assetId:guid}/complete", routes);
    }

    [Fact]
    public void ManifestValidationNormalizesOnlyImmutableMetadataAndKeepsFeaturesPrivate()
    {
        var input = Input(["https://old.test/b.jpg", "https://old.test/a.jpg"]);
        var valid = PropertyPhotos.ValidateUpload(input with { SourceSha256 = input.SourceSha256.ToUpperInvariant(), Variants = input.Variants.Reverse().ToArray() });
        Assert.Equal(input.SourceSha256, valid.SourceSha256); Assert.Equal("gallery.webp", valid.Variants[0].Name);
        Assert.Equal("https://old.test/a.jpg", valid.RetainedImages[0]);
        Assert.Equal(400, Assert.Throws<ApiException>(() => PropertyPhotos.ValidateUpload(input with { RequestId = Guid.Empty })).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => PropertyPhotos.ValidateUpload(input with { Width = 1921 })).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => PropertyPhotos.ValidateUpload(input with { Fingerprint = new(2, "0123456789abcdef", "0123456789abcdef") })).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => PropertyPhotos.ValidateUpload(input with { Variants = [input.Variants[0], input.Variants[0], input.Variants[2]] })).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => PropertyPhotos.ValidateUpload(input with { Variants = input.Variants.Select(v => v with { ContentType = "image/png" }).ToArray() })).Status);
        var asset = new PropertyPhotoAsset { UploadManifestJson = "private", UploadRight = "free:0", UploadPropertyId = Guid.NewGuid() };
        PropertyPhotos.ApplyFingerprint(asset, new(0x0123456789abcdef, 0xfedcba9876543210));
        Assert.Equal((ushort)0xcdef, asset.FingerprintBand0); Assert.Equal((ushort)0x0123, asset.FingerprintBand3);
        var receipt = Json(PropertyPhotos.UploadReceipt(asset));
        Assert.False(receipt.TryGetProperty("fingerprint", out _)); Assert.False(receipt.TryGetProperty("uploadManifestJson", out _));
        Assert.DoesNotContain("private", JsonSerializer.Serialize(asset));
    }

    [MySqlCachingSha2Fact]
    [Trait("Layer", "Database")]
    public async Task RealMySqlReservationsAuthorizeBeforePresigningAndConcurrentClaimsCannotOversubscribe()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__MySql")!;
        Assert.Equal("otthonra_ci", new MySqlConnectionStringBuilder(connection).Database);
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(2)); var ct = deadline.Token;
        await using var setup = Context(connection); await setup.Database.EnsureCreatedAsync(ct); await SchemaUpgrade.ApplyAsync(setup, ct);
        var now = DateTime.UtcNow; var owner = new User { Email = "direct-photo-" + Guid.NewGuid().ToString("N") + "@example.test", FirstName = "Anna", EmailVerifiedAt = now, Credits = 25 };
        var foreign = new User { Email = "direct-photo-" + Guid.NewGuid().ToString("N") + "@example.test", FirstName = "Péter", EmailVerifiedAt = now };
        var unverified = new User { Email = "direct-photo-" + Guid.NewGuid().ToString("N") + "@example.test", FirstName = "Éva" };
        var property = PhotoProperty(owner);
        var other = PhotoProperty(owner, "Másik");
        var unverifiedProperty = PhotoProperty(unverified, "Nem megerősített");
        using var heads = new Heads(); var storage = new R2PhotoStorage(heads, Settings(), TimeProvider.System);
        try
        {
            setup.AddRange(owner, foreign, unverified, property, other, unverifiedProperty); await setup.SaveChangesAsync(ct);
            async Task<int> Denied(Guid uid, Guid pid)
            {
                await using var db = Context(connection);
                return (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.ReserveAsync(db, uid, pid, Input(), storage, now, ct))).Status;
            }
            Assert.Equal(404, await Denied(foreign.Id, property.Id)); Assert.Equal(404, await Denied(owner.Id, Guid.NewGuid()));
            Assert.Equal(403, await Denied(unverified.Id, unverifiedProperty.Id)); Assert.Equal(0, heads.Calls);
            await using (var reset = new MySqlConnection(connection))
            {
                await reset.OpenAsync(ct); await using var command = reset.CreateCommand();
                command.CommandText = "SELECT GET_LOCK(@name,0)"; command.Parameters.AddWithValue("@name", TestDataSeed.LockName(reset.Database));
                Assert.Equal(1, Convert.ToInt32(await command.ExecuteScalarAsync(ct)));
                try
                {
                    await using var guarded = Context(connection);
                    Assert.Equal(429, (await Assert.ThrowsAsync<ApiException>(() => new PropertyPhotoUploadResetGate(true).ReserveAsync(guarded, owner.Id, property.Id, Input(), storage, now, ct))).Status);
                    Assert.Empty(await setup.PropertyPhotoAssets.Where(a => a.OwnerId == owner.Id).ToArrayAsync(ct));
                }
                finally { command.CommandText = "SELECT RELEASE_LOCK(@name)"; await command.ExecuteScalarAsync(ct); }
            }
            // Legacy ready receipts are retained under the verified owner lock, without uploading or decoding again.
            unverified.EmailVerifiedAt = now;
            var legacyOther = PhotoProperty(unverified, "Régi képek másik ingatlan");
            var legacy = Enumerable.Range(0, 9).Select(_ => new PropertyPhotoAsset { OwnerId = unverified.Id, RequestId = Guid.NewGuid(),
                Status = "ready", Sha256 = new string('a', 64), ExpiresAt = now.AddDays(7) }).ToArray();
            foreach (var previous in legacy) previous.Url = storage.Urls(previous.Id).Gallery;
            setup.Properties.Add(legacyOther); setup.PropertyPhotoAssets.AddRange(legacy); await setup.SaveChangesAsync(ct);
            var legacyUrls = legacy.Select(a => a.Url).ToArray();
            await using (var admitLegacy = Context(connection))
                Assert.Equal(3, Json(await PropertyPhotos.ReserveAsync(admitLegacy, unverified.Id, unverifiedProperty.Id, Input(legacyUrls), storage, now, ct)).GetProperty("uploads").GetArrayLength());
            await using (var noEleventh = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.ReserveAsync(noEleventh, unverified.Id, unverifiedProperty.Id, Input(legacyUrls), storage, now, ct))).Status);
            await using (var wrongLegacyScope = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.ReserveAsync(wrongLegacyScope, unverified.Id, legacyOther.Id, Input(legacyUrls), storage, now, ct))).Status);
            await using (var wrongLegacyOwner = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.ReserveAsync(wrongLegacyOwner, owner.Id, other.Id, Input(legacyUrls), storage, now, ct))).Status);
            // Omitting an old receipt releases its occupancy; legacy clients have no cancellation metadata.
            await using (var omittedLegacy = Context(connection)) await PropertyPhotos.ReserveAsync(omittedLegacy, unverified.Id, unverifiedProperty.Id, Input(), storage, now, ct);
            var ordered = Enumerable.Range(0, 10).Select(i => "https://legacy.example.test/order-" + i + ".jpg").ToArray();
            legacyOther.ImagesJson = JsonSerializer.Serialize(ordered); await setup.SaveChangesAsync(ct);
            var orderedInput = Input(ordered.Skip(1).ToArray()); Guid orderedId;
            await using (var orderedReserve = Context(connection)) orderedId = Json(await PropertyPhotos.ReserveAsync(orderedReserve, unverified.Id, legacyOther.Id, orderedInput, storage, now, ct)).GetProperty("id").GetGuid();
            legacyOther.ImagesJson = JsonSerializer.Serialize(ordered.Reverse()); await setup.SaveChangesAsync(ct);
            await using (var reorderedRetry = Context(connection)) Assert.Equal(orderedId, Json(await PropertyPhotos.ReserveAsync(reorderedRetry, unverified.Id, legacyOther.Id, orderedInput, storage, now, ct)).GetProperty("id").GetGuid());
            Assert.Equal(0, heads.Calls);
            var attempts = await Task.WhenAll(Enumerable.Range(0, 14).Select(async _ => {
                await using var db = Context(connection);
                try { return (Receipt: Json(await PropertyPhotos.ReserveAsync(db, owner.Id, property.Id, Input(), storage, now, ct)), Status: 200); }
                catch (ApiException error) { return (Receipt: default(JsonElement), Status: error.Status); }
            }));
            Assert.Equal(10, attempts.Count(a => a.Status == 200)); Assert.Equal(4, attempts.Count(a => a.Status == 409));
            var reserved = await setup.PropertyPhotoAssets.AsNoTracking().Where(a => a.OwnerId == owner.Id).ToArrayAsync(ct);
            Assert.Equal(10, reserved.Length); Assert.Equal(10, reserved.Select(a => a.UploadRight).Distinct().Count()); Assert.All(reserved, a => Assert.Null(a.PropertyId));
            Assert.All(attempts.Where(a => a.Status == 200), result => Assert.Equal(3, result.Receipt.GetProperty("uploads").GetArrayLength()));
            Assert.Equal(0, heads.Calls); Assert.Equal(25, (await setup.Users.AsNoTracking().SingleAsync(u => u.Id == owner.Id, ct)).Credits);
            var first = reserved[0]; var original = JsonSerializer.Deserialize<PhotoUploadInput>(first.UploadManifestJson!, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
            await using (var retry = Context(connection))
            {
                var receipt = Json(await PropertyPhotos.ReserveAsync(retry, owner.Id, property.Id, original, storage, now.AddSeconds(1), ct));
                Assert.Equal(first.Id, receipt.GetProperty("id").GetGuid());
            }
            await using (var remint = Context(connection))
            {
                var later = now.AddMinutes(6); var refreshedStorage = new R2PhotoStorage(heads, Settings(), new UploadClock(later));
                var receipt = Json(await PropertyPhotos.ReserveAsync(remint, owner.Id, property.Id, original, refreshedStorage, later, ct));
                Assert.Equal(first.Id, receipt.GetProperty("id").GetGuid());
                Assert.True(receipt.GetProperty("expiresAt").GetDateTime() > first.UploadExpiresAt);
                Assert.Equal(3, receipt.GetProperty("uploads").GetArrayLength());
            }
            await using (var changed = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.ReserveAsync(changed, owner.Id, property.Id, original with { SourceSha256 = new string('e', 64) }, storage, now, ct))).Status);
            await using (var wrongProperty = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.ReserveAsync(wrongProperty, owner.Id, other.Id, original, storage, now, ct))).Status);
            await using (var cancelled = Context(connection)) await PropertyPhotos.CancelAsync(cancelled, owner.Id, property.Id, first.Id, first.RequestId, now, ct);
            await using (var replacement = Context(connection))
                await PropertyPhotos.ReserveAsync(replacement, owner.Id, property.Id, Input(), storage, now, ct);
            await using (var replayCancel = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.ReserveAsync(replayCancel, owner.Id, property.Id, original, storage, now, ct))).Status);
            Assert.Equal(0, heads.Calls);
        }
        finally
        {
            var ids = await setup.PropertyPhotoAssets.Where(a => a.OwnerId == owner.Id || a.OwnerId == unverified.Id).Select(a => a.Id).ToArrayAsync(ct);
            foreach (var id in ids) await setup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `__PropertyPhotoGarbage` WHERE `AssetId`={id}", ct);
            await setup.PropertyPhotoAssets.Where(a => a.OwnerId == owner.Id || a.OwnerId == unverified.Id).ExecuteDeleteAsync(ct);
            await setup.Set<DiscoveryAlertChange>().Where(row => row.PropertyId != null
                && setup.Properties.Any(p => p.Id == row.PropertyId && (p.OwnerId == owner.Id || p.OwnerId == unverified.Id))).ExecuteDeleteAsync(ct);
            await setup.PropertyNeighborhoods.Where(row => setup.Properties.Any(p => p.Id == row.PropertyId && (p.OwnerId == owner.Id || p.OwnerId == unverified.Id))).ExecuteDeleteAsync(ct);
            await setup.Properties.Where(p => p.OwnerId == owner.Id || p.OwnerId == unverified.Id).ExecuteDeleteAsync(ct);
            await setup.Users.Where(u => u.Id == owner.Id || u.Id == foreign.Id || u.Id == unverified.Id).ExecuteDeleteAsync(ct);
        }
    }

    [MySqlCachingSha2Fact]
    [Trait("Layer", "Database")]
    public async Task RealMySqlCompletionSupportsPartialRetryLostAcknowledgementAndFullPaidReplacementWithoutRenewing()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__MySql")!;
        Assert.Equal("otthonra_ci", new MySqlConnectionStringBuilder(connection).Database);
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(2)); var ct = deadline.Token;
        await using var setup = Context(connection); await setup.Database.EnsureCreatedAsync(ct); await SchemaUpgrade.ApplyAsync(setup, ct);
        var now = DateTime.UtcNow; var owner = new User { Email = "direct-complete-" + Guid.NewGuid().ToString("N") + "@example.test", FirstName = "Anna", EmailVerifiedAt = now, Credits = 25 };
        var property = PhotoProperty(owner);
        var free = Enumerable.Range(0, 10).Select(i => "https://legacy.example.test/" + i + ".jpg").ToArray();
        var oldPaid = "https://legacy.example.test/paid.jpg"; var slot = new PaidPhotoSlot(Guid.NewGuid(), oldPaid, now.AddMinutes(4));
        property.ImagesJson = JsonSerializer.Serialize(free.Append(oldPaid)); PropertyPhotoTerms.Write(property, [slot]);
        using var heads = new Heads { MissingPreview = true }; var storage = new R2PhotoStorage(heads, Settings(), TimeProvider.System);
        try
        {
            setup.AddRange(owner, property); await setup.SaveChangesAsync(ct); var input = Input(free);
            Guid assetId;
            await using (var reserve = Context(connection))
            {
                var receipt = Json(await PropertyPhotos.ReserveAsync(reserve, owner.Id, property.Id, input, storage, now, ct));
                assetId = receipt.GetProperty("id").GetGuid(); Assert.Equal(slot.ExpiresAt, receipt.GetProperty("expiresAt").GetDateTime());
            }
            await using (var remint = Context(connection))
            {
                var later = now.AddSeconds(30); var refreshed = new R2PhotoStorage(heads, Settings(), new UploadClock(later));
                var receipt = Json(await PropertyPhotos.ReserveAsync(remint, owner.Id, property.Id, input, refreshed, later, ct));
                Assert.Equal(assetId, receipt.GetProperty("id").GetGuid()); Assert.Equal(slot.ExpiresAt, receipt.GetProperty("expiresAt").GetDateTime());
            }
            var staged = await setup.PropertyPhotoAssets.AsNoTracking().SingleAsync(a => a.Id == assetId, ct);
            Assert.Equal("paid:" + slot.Id.ToString("N"), staged.UploadRight); Assert.Null(staged.PropertyId);
            await using (var competing = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.ReserveAsync(competing, owner.Id, property.Id, Input(free), storage, now, ct))).Status);
            await using (var partial = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.CompleteAsync(partial, owner.Id, property.Id, assetId, input.RequestId, storage, TimeProvider.System, ct))).Status);
            Assert.Equal("uploading", (await setup.PropertyPhotoAssets.AsNoTracking().SingleAsync(a => a.Id == assetId, ct)).Status);
            heads.MissingPreview = false;
            await using (var complete = Context(connection)) Assert.Equal("ready", Json(await PropertyPhotos.CompleteAsync(complete, owner.Id, property.Id, assetId, input.RequestId, storage, TimeProvider.System, ct)).GetProperty("status").GetString());
            var verifiedHeads = heads.Calls;
            await using (var replay = Context(connection))
            {
                Assert.Equal("ready", Json(await PropertyPhotos.CompleteAsync(replay, owner.Id, property.Id, assetId, input.RequestId, storage, TimeProvider.System, ct)).GetProperty("status").GetString());
                Assert.Equal(0, Json(await PropertyPhotos.ReserveAsync(replay, owner.Id, property.Id, input, storage, now, ct)).GetProperty("uploads").GetArrayLength());
            }
            Assert.Equal(verifiedHeads, heads.Calls);
            Assert.Equal(property.ImagesJson, (await setup.Properties.AsNoTracking().SingleAsync(p => p.Id == property.Id, ct)).ImagesJson);
            await using (var scopeGuard = Context(connection))
            {
                var otherProperty = new Property { OwnerId = owner.Id, ImagesJson = JsonSerializer.Serialize(new[] { staged.Url }) };
                Assert.Equal(403, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.BindImagesAsync(scopeGuard, otherProperty, owner, Settings(), now, ct))).Status);
            }
            await using (var bind = Context(connection))
            {
                await using var tx = await bind.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
                var lockedOwner = (await ActivityNotifications.LockUsersAsync(bind, [owner.Id], ct)).Single();
                var row = (await bind.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={property.Id} FOR UPDATE").ToListAsync(ct)).Single();
                row.ImagesJson = JsonSerializer.Serialize(free.Append(staged.Url));
                await PropertyPhotos.BindImagesAsync(bind, row, lockedOwner, Settings(), now, ct); await bind.SaveChangesAsync(ct); await tx.CommitAsync(ct);
                var paid = Assert.Single(PropertyPhotoTerms.Read(row)); Assert.Equal(slot.Id, paid.Id); Assert.Equal(slot.ExpiresAt, paid.ExpiresAt); Assert.Equal(staged.Url, paid.Url);
            }
            Assert.Equal(property.ImagesJson, (await setup.Properties.AsNoTracking().SingleAsync(p => p.Id == property.Id, ct)).ImagesJson.Replace(staged.Url, oldPaid, StringComparison.Ordinal));
            Assert.Equal(25, (await setup.Users.AsNoTracking().SingleAsync(u => u.Id == owner.Id, ct)).Credits);
            Assert.Empty(await setup.CreditEntries.Where(e => e.UserId == owner.Id).ToArrayAsync(ct));
            await using (var cancelBound = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.CancelAsync(cancelBound, owner.Id, property.Id, assetId, input.RequestId, now, ct))).Status);
            var racedInput = Input(free); Guid racedId;
            await using (var reserveRace = Context(connection)) racedId = Json(await PropertyPhotos.ReserveAsync(reserveRace, owner.Id, property.Id, racedInput, storage, now, ct)).GetProperty("id").GetGuid();
            heads.AfterPreview = async () =>
            {
                await using var winner = Context(connection);
                await PropertyPhotos.CompleteAsync(winner, owner.Id, property.Id, racedId, racedInput.RequestId, storage, TimeProvider.System, ct);
                await using var tx = await winner.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
                var lockedOwner = (await ActivityNotifications.LockUsersAsync(winner, [owner.Id], ct)).Single();
                var row = (await winner.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={property.Id} FOR UPDATE").ToListAsync(ct)).Single();
                row.ImagesJson = JsonSerializer.Serialize(free.Append(storage.Urls(racedId).Gallery));
                await PropertyPhotos.BindImagesAsync(winner, row, lockedOwner, Settings(), now, ct); await winner.SaveChangesAsync(ct); await tx.CommitAsync(ct);
            };
            await using (var raced = Context(connection)) await PropertyPhotos.CompleteAsync(raced, owner.Id, property.Id, racedId, racedInput.RequestId, storage, TimeProvider.System, ct);
            var boundWinner = await setup.PropertyPhotoAssets.AsNoTracking().SingleAsync(a => a.Id == racedId, ct);
            Assert.Equal(property.Id, boundWinner.PropertyId); Assert.Null(boundWinner.ExpiresAt); verifiedHeads = heads.Calls;
            await setup.Entry(property).ReloadAsync(ct);
            PropertyPhotoTerms.Write(property, PropertyPhotoTerms.Read(property).Select(s => s with { ExpiresAt = now.AddSeconds(-1) }));
            await setup.SaveChangesAsync(ct);
            await using (var expired = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.ReserveAsync(expired, owner.Id, property.Id, Input(free), storage, now, ct))).Status);
            // Inactive paid places and a pending purchase grant no URL, even while free places could otherwise be replaced.
            var pending = PhotoPurchases.Reserve(property, owner, 1, Guid.NewGuid(), now); setup.Set<PhotoPurchase>().Add(pending); await setup.SaveChangesAsync(ct);
            await using (var blocked = Context(connection))
                Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.ReserveAsync(blocked, owner.Id, property.Id, Input(), storage, now, ct))).Status);
            Assert.Equal(verifiedHeads, heads.Calls);
        }
        finally
        {
            await setup.PropertyPhotoAssets.Where(a => a.OwnerId == owner.Id).ExecuteDeleteAsync(ct);
            await setup.Set<PhotoPurchase>().Where(p => p.OwnerId == owner.Id).ExecuteDeleteAsync(ct);
            await setup.Set<DiscoveryAlertChange>().Where(row => row.PropertyId != null
                && setup.Properties.Any(p => p.Id == row.PropertyId && p.OwnerId == owner.Id)).ExecuteDeleteAsync(ct);
            await setup.PropertyNeighborhoods.Where(row => setup.Properties.Any(p => p.Id == row.PropertyId && p.OwnerId == owner.Id)).ExecuteDeleteAsync(ct);
            await setup.Properties.Where(p => p.OwnerId == owner.Id).ExecuteDeleteAsync(ct);
            await setup.Users.Where(u => u.Id == owner.Id).ExecuteDeleteAsync(ct);
        }
    }
}
