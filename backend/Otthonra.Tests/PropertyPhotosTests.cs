using System.Data;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using MySqlConnector;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

[Collection(HostedFixturePlanCollection.Name)]
public sealed class PropertyPhotosTests
{
    private static PropertyInput Input(int? capacity = null) => new("Teszt", "Debrecen", null, null, null, "", "Lakás",
        60_000_000, 60, 3, 2, "Jó", "Tégla", false, false, [], HeatingType: "Gázkazán", PhotoCapacity: capacity, PhotoPurchaseCredits: capacity.HasValue ? Math.Max(0, capacity.Value - 10) : null);
    private static AppDb Context(string connection = "Server=localhost;Database=model_only;User=test;Password=test") =>
        new(new DbContextOptionsBuilder<AppDb>().UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))).Options);
    private static PropertyImageSettings Settings() => new(true,
        "https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com", "photos-dev", "https://photos.example.test",
        "test-access-key-123456", "test-secret-key-1234567890");
    private sealed class Transport : HttpMessageHandler, IHttpClientFactory
    {
        public List<string> Operations { get; } = [];
        public Func<CancellationToken, Task>? AfterDelete { get; set; }
        public Action<CancellationToken>? BeforeDelete { get; set; }
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Operations.Add(request.Method + " " + request.RequestUri!.AbsolutePath);
            if (request.Method == HttpMethod.Delete) BeforeDelete?.Invoke(cancellationToken);
            if (request.Method == HttpMethod.Delete && request.RequestUri.AbsolutePath.EndsWith("/preview.jpg", StringComparison.Ordinal) && AfterDelete is not null)
                await AfterDelete(cancellationToken);
            return new HttpResponseMessage(HttpStatusCode.OK);
        }
    }

    private sealed class ManualBudgetClock : TimeProvider
    {
        private readonly List<BudgetTimer> timers = [];
        public TimeSpan? LastDueTime { get; private set; }
        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            LastDueTime = dueTime;
            var timer = new BudgetTimer(callback, state); timers.Add(timer); return timer;
        }
        public void Expire() { foreach (var timer in timers.ToArray()) timer.Fire(); }
        private sealed class BudgetTimer(TimerCallback callback, object? state) : ITimer
        {
            private bool disposed;
            public bool Change(TimeSpan dueTime, TimeSpan period) => !disposed;
            public void Dispose() => disposed = true;
            public ValueTask DisposeAsync() { Dispose(); return ValueTask.CompletedTask; }
            public void Fire() { if (disposed) return; disposed = true; callback(state); }
        }
    }

    [Theory]
    [InlineData(10, null, 10)] [InlineData(10, 10, 10)] [InlineData(10, 11, 11)]
    [InlineData(10, 19, 19)] [InlineData(10, 20, 20)] [InlineData(20, 21, 21)] [InlineData(20, 110, 110)]
    public void CapacityHasNoPackRoundingAndRetainsExistingLiveRights(int current, int? requested, int expected)
        => Assert.Equal(expected, PropertyPhotoCapacity.Resolve(current, requested));

    [Theory]
    [InlineData(10, -1)] [InlineData(10, 0)] [InlineData(20, 9)] [InlineData(30, 111)] [InlineData(10, 201)]
    public void PaidCapacityRejectsInvalidBounds(int current, int requested)
        => Assert.Equal(400, Assert.Throws<ApiException>(() => PropertyPhotoCapacity.Resolve(current, requested)).Status);

    [Fact]
    public void AttachmentCannotPurchaseOrSpendCreditsBeforeASeparatePayment()
    {
        using var db = Context(); var owner = new User { Credits = 25 }; var property = new Property { OwnerId = owner.Id };
        property.ImagesJson = JsonSerializer.Serialize(Enumerable.Range(0, 11).Select(i => $"https://photos.example.test/{i}.webp"));
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, 11, db, DateTime.UtcNow, 1)).Status);
        Assert.Equal(10, property.PhotoCapacity); Assert.Equal(25, owner.Credits); Assert.Empty(db.CreditEntries.Local);
    }

    [Fact]
    public void CapacityIsOwnerOnlyAndTheNewOptionalInputDoesNotChangeOldReceiptHashes()
    {
        var property = new Property { PhotoCapacity = 25 };
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        Assert.Equal(25, JsonSerializer.SerializeToElement(Dto.Property(property, true), options).GetProperty("photoCapacity").GetInt32());
        Assert.False(JsonSerializer.SerializeToElement(Dto.Property(property), options).TryGetProperty("photoCapacity", out _));
        Assert.False(JsonSerializer.SerializeToElement(Dto.Property(property, true, includeOwnedLocationDetails: false), options).TryGetProperty("photoCapacity", out _));
        var input = Input(); var json = JsonSerializer.SerializeToElement(input);
        Assert.False(json.TryGetProperty("PhotoCapacity", out _));
        Assert.Equal(EntityCreation.RequestHash(input), EntityCreation.RequestHash(input with { PhotoCapacity = null }));
        Assert.NotEqual(EntityCreation.RequestHash(input), EntityCreation.RequestHash(input with { PhotoCapacity = 20 }));
        var urls = Enumerable.Range(0, 110).Select(i => $"https://photos.example.test/{i}.webp").ToArray();
        Assert.Equal(110, PublicListings.Images(JsonSerializer.Serialize(urls)).Length);
    }

    [Fact]
    public void SchemaKeepsOpaqueOwnedUploadReceiptsAndIndexedExpiringRights()
    {
        using var db = Context(); var asset = db.Model.FindEntityType(typeof(PropertyPhotoAsset))!;
        Assert.Contains(asset.GetIndexes(), index => index.IsUnique && index.Properties.Select(p => p.Name).SequenceEqual(new[] { "OwnerId", "RequestId" }));
        Assert.Contains(asset.GetForeignKeys(), key => key.Properties.Single().Name == "OwnerId" && key.DeleteBehavior == DeleteBehavior.Restrict);
        Assert.Contains(asset.GetForeignKeys(), key => key.Properties.Single().Name == "PropertyId" && key.DeleteBehavior == DeleteBehavior.Restrict);
        Assert.Null(db.Model.FindEntityType(typeof(Property))!.FindProperty("PhotoCapacity"));
        Assert.NotNull(db.Model.FindEntityType(typeof(Property))!.FindProperty("PhotoSlotsJson"));
        Assert.Contains(db.Model.FindEntityType(typeof(Property))!.GetIndexes(), index => index.Properties.Select(p => p.Name).SequenceEqual(new[] { "PhotoWorkAt", "Id" }));
        var order = TestDataSeed.DeletionOrder(db.Model);
        Assert.True(order.ToList().IndexOf("PropertyPhotoAssets") < order.ToList().IndexOf("Properties"));
        Assert.True(order.ToList().IndexOf("PropertyPhotoAssets") < order.ToList().IndexOf("Users"));
    }

    [MySqlCachingSha2Fact]
    [Trait("Layer", "Database")]
    public async Task RealMySqlSerializesCapacityChargesAndAssetOwnershipWhileR2UsesAnInMemoryTransport()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__MySql")!;
        Assert.Equal("otthonra_ci", new MySqlConnectionStringBuilder(connection).Database);
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(2)); var ct = deadline.Token;
        var owner = new User { PhotoWalletEnabled = false, Credits = 100, Email = "photos-" + Guid.NewGuid().ToString("N") + "@example.test", Name = "Teszt Anna" };
        var foreign = new User { Email = "photos-" + Guid.NewGuid().ToString("N") + "@example.test", Name = "Teszt Péter" };
        var property = new Property { OwnerId = owner.Id, Title = "Képes ingatlan", City = "Debrecen", LocationId = "city:Debrecen", StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = "1",
            Latitude = 47.53, Longitude = 21.62, Price = 60_000_000, Area = 60, Rooms = 3, Floor = 2, BuildingFloors = 5, Condition = "Jó", Building = "Tégla", HeatingType = "Gázkazán" };
        using var transport = new Transport(); var settings = Settings(); var storage = new R2PhotoStorage(transport, settings, TimeProvider.System);
        var asset = new PropertyPhotoAsset { OwnerId = owner.Id, RequestId = Guid.NewGuid(), Sha256 = new string('a', 64), Status = "ready", Width = 100, Height = 50,
            ExpiresAt = DateTime.UtcNow.AddDays(7) };
        asset.Url = storage.Urls(asset.Id).Gallery;
        var stolen = new PropertyPhotoAsset { OwnerId = foreign.Id, RequestId = Guid.NewGuid(), Sha256 = new string('b', 64), Status = "ready",
            ExpiresAt = DateTime.UtcNow.AddDays(7) };
        stolen.Url = storage.Urls(stolen.Id).Gallery;
        await using var setup = Context(connection); await setup.Database.EnsureCreatedAsync(ct);
        try
        {
            setup.AddRange(owner, foreign, property, asset, stolen); await setup.SaveChangesAsync(ct);
            Assert.Empty(transport.Operations); // Reservation/binding never carries image bytes through the API.
            async Task Save(int capacity, string url)
            {
                await using var db = Context(connection);
                await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
                var user = (await ActivityNotifications.LockUsersAsync(db, [owner.Id], ct)).Single();
                var row = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={property.Id} FOR UPDATE").ToListAsync(ct)).Single();
                row.ImagesJson = JsonSerializer.Serialize(Enumerable.Range(0, capacity - 1).Select(i => $"https://legacy.example.test/{i}.webp").Append(url));
                await PropertyPhotos.BindAsync(db, row, Input(capacity), user, settings, DateTime.UtcNow, ct);
                await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
            }
            async Task ReserveAndPay(int capacity)
            {
                Guid purchaseId;
                await using (var reserve = Context(connection))
                {
                    await using var tx = await reserve.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
                    var user = (await ActivityNotifications.LockUsersAsync(reserve, [owner.Id], ct)).Single();
                    var row = (await reserve.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={property.Id} FOR UPDATE").ToListAsync(ct)).Single();
                    var purchase = await PhotoPurchases.ReserveAsync(reserve, row, user, capacity, capacity - 10, Guid.NewGuid(), DateTime.UtcNow, ct);
                    Assert.NotNull(purchase);purchaseId = purchase.Id;
                    await reserve.SaveChangesAsync(ct);await tx.CommitAsync(ct);
                }
                if (capacity == 20)
                {
                    await using var denied = Context(connection);
                    Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PhotoPurchases.PayCreditsAsync(denied, owner.Id, property.Id, purchaseId, Guid.NewGuid(), DateTime.UtcNow, ct))).Status);
                    Assert.Equal(100, (await denied.Users.AsNoTracking().SingleAsync(u => u.Id == owner.Id, ct)).Credits);
                    Assert.Equal("pending", (await denied.Set<PhotoPurchase>().AsNoTracking().SingleAsync(p => p.Id == purchaseId, ct)).Status);
                    Assert.Empty(await denied.CreditEntries.Where(e => e.UserId == owner.Id).ToArrayAsync(ct));
                    // Only the disposable fixture is switched to the existing-user policy for the independent wallet concurrency proof.
                    await setup.Database.ExecuteSqlInterpolatedAsync($"UPDATE Users SET PhotoWalletEnabled=TRUE WHERE Id={owner.Id}", ct);
                }
                await Task.WhenAll(Enumerable.Range(0, 8).Select(async _ => {
                    await using var pay = Context(connection);
                    await PhotoPurchases.PayCreditsAsync(pay, owner.Id, property.Id, purchaseId, Guid.NewGuid(), DateTime.UtcNow, ct);
                }));
            }
            await ReserveAndPay(20);
            await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Save(20, asset.Url)));
            await using (var verify = Context(connection))
            {
                Assert.Equal(90, (await verify.Users.SingleAsync(u => u.Id == owner.Id, ct)).Credits);
                Assert.Equal(20, (await verify.Properties.SingleAsync(p => p.Id == property.Id, ct)).PhotoCapacity);
                Assert.Equal(property.Id, (await verify.PropertyPhotoAssets.SingleAsync(a => a.Id == asset.Id, ct)).PropertyId);
                Assert.Equal(-10, await verify.CreditEntries.Where(e => e.UserId == owner.Id).SumAsync(e => e.Amount, ct));
                Assert.Equal(1, await verify.CreditEntries.CountAsync(e => e.UserId == owner.Id, ct));
            }
            Assert.Equal(403, (await Assert.ThrowsAsync<ApiException>(() => Save(25, stolen.Url))).Status);
            Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => Save(25, storage.Urls(Guid.NewGuid()).Gallery))).Status);
            await ReserveAndPay(25);await Save(25, asset.Url); await Save(25, asset.Url);
            await using (var verify = Context(connection))
            {
                Assert.Equal(85, (await verify.Users.SingleAsync(u => u.Id == owner.Id, ct)).Credits);
                Assert.Equal(25, (await verify.Properties.SingleAsync(p => p.Id == property.Id, ct)).PhotoCapacity);
                Assert.Equal(2, await verify.CreditEntries.CountAsync(e => e.UserId == owner.Id, ct));
                Assert.Equal(25, Dto.Strings((await verify.Properties.SingleAsync(p => p.Id == property.Id, ct)).ImagesJson).Length);
                Assert.Contains(asset.Url, Dto.Strings((await verify.Properties.SingleAsync(p => p.Id == property.Id, ct)).ImagesJson));
            }
            // The first direct-card photo purchase buys and redeems the full
            // credit amount atomically, retaining this user's prior balance.
            Guid cardPurchaseId; Guid cardOrderId; Guid reservedSlotId;
            var cardAt = NotificationVisits.Normalize(DateTime.UtcNow);
            await using (var reserve = Context(connection))
            {
                await using var tx = await reserve.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
                var user = (await ActivityNotifications.LockUsersAsync(reserve, [owner.Id], ct)).Single();user.PhotoWalletEnabled = false;
                var row = (await reserve.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={property.Id} FOR UPDATE").ToListAsync(ct)).Single();
                var purchase = PhotoPurchases.Reserve(row, user, 1, Guid.NewGuid(), cardAt);purchase.PaymentMethod = "card";
                cardPurchaseId = purchase.Id;reservedSlotId = PropertyPhotoTerms.Read(row).Single(slot => slot.PurchaseId == purchase.Id).Id;
                var order = new PaymentOrder { UserId = user.Id, Purpose = "photo", PhotoPurchaseId = purchase.Id, Credits = 1,
                    AmountMinor = purchase.AmountMinor, Currency = purchase.Currency, StripeSessionId = "cs_disposable_photo" };
                cardOrderId = order.Id;reserve.AddRange(purchase, order);await reserve.SaveChangesAsync(ct);await tx.CommitAsync(ct);
            }
            var paidSession = JsonSerializer.SerializeToElement(new { id = "cs_disposable_photo", mode = "payment", payment_status = "paid",
                client_reference_id = cardOrderId.ToString(), currency = CreditPricing.Currency, amount_total = CreditPricing.AmountMinor(1),
                metadata = new { orderId = cardOrderId.ToString(), userId = owner.Id.ToString(), purpose = "photo", photoPurchaseId = cardPurchaseId.ToString(), propertyId = property.Id.ToString() } });
            async Task<bool> ConfirmCard(bool rollback = false)
            {
                await using var pay = Context(connection);await using var tx = await pay.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
                var (user, row, purchase) = await PhotoPurchases.LockAsync(pay, owner.Id, property.Id, cardPurchaseId, ct);
                var order = (await pay.Set<PaymentOrder>().FromSqlInterpolated($"SELECT * FROM `PaymentOrders` WHERE `Id`={cardOrderId} FOR UPDATE").ToListAsync(ct)).Single();
                var changed = await Payments.ApplyPhotoPaymentLockedAsync(pay, user, row, purchase, order, paidSession, cardAt, ct);
                await pay.SaveChangesAsync(ct);if (rollback) await tx.RollbackAsync(ct);else await tx.CommitAsync(ct);return changed;
            }
            Assert.True(await ConfirmCard(rollback: true));
            await using (var rolledBack = Context(connection))
            {
                var user = await rolledBack.Users.SingleAsync(u => u.Id == owner.Id, ct);Assert.Equal(85, user.Credits);Assert.False(user.PhotoWalletEnabled);
                Assert.Equal("pending", (await rolledBack.Set<PhotoPurchase>().SingleAsync(p => p.Id == cardPurchaseId, ct)).Status);
                Assert.Null(PropertyPhotoTerms.Read(await rolledBack.Properties.SingleAsync(p => p.Id == property.Id, ct)).Single(slot => slot.Id == reservedSlotId).ExpiresAt);
                Assert.False(await rolledBack.CreditEntries.AnyAsync(entry => entry.Id == cardOrderId || entry.Id == cardPurchaseId, ct));
            }
            var confirmations = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => ConfirmCard()));Assert.Single(confirmations.Where(changed => changed));
            await using (var confirmed = Context(connection))
            {
                var user = await confirmed.Users.SingleAsync(u => u.Id == owner.Id, ct);Assert.Equal(85, user.Credits);Assert.True(user.PhotoWalletEnabled);
                var ledger = await confirmed.CreditEntries.Where(entry => entry.Id == cardOrderId || entry.Id == cardPurchaseId).ToArrayAsync(ct);
                Assert.Equal(2, ledger.Length);Assert.Equal(0, ledger.Sum(entry => entry.Amount));Assert.Contains(ledger, entry => entry.Id == cardOrderId && entry.Amount == 1);Assert.Contains(ledger, entry => entry.Id == cardPurchaseId && entry.Amount == -1);
                Assert.Equal(cardAt.AddMonths(6), PropertyPhotoTerms.Read(await confirmed.Properties.SingleAsync(p => p.Id == property.Id, ct)).Single(slot => slot.Id == reservedSlotId).ExpiresAt);
            }
            // Simulate an old instance completing a PUT after a reset cleanup
            // finished its DELETEs but before that cleanup removes the receipt.
            await setup.Database.ExecuteSqlRawAsync("CREATE TABLE IF NOT EXISTS `__PropertyPhotoGarbage` (`AssetId` char(36) COLLATE ascii_general_ci NOT NULL PRIMARY KEY, `CreatedAt` datetime(6) NOT NULL, `Generation` bigint NOT NULL DEFAULT 0)", ct);
            async Task Sweep()
            {
                using var services = new ServiceCollection().AddDbContext<AppDb>(options => options.UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0)))).BuildServiceProvider();
                await new PropertyPhotoCleanup(services.GetRequiredService<IServiceScopeFactory>(), storage, settings, TimeProvider.System,
                    NullLogger<PropertyPhotoCleanup>.Instance).RunAsync(ct);
            }
            // A saved removal retains a seven-day staging lease, then removes
            // the actual three R2 objects before discarding their SQL receipt.
            await using (var remove = Context(connection))
            {
                var user = await remove.Users.SingleAsync(u => u.Id == owner.Id, ct);
                var row = await remove.Properties.SingleAsync(p => p.Id == property.Id, ct);
                row.ImagesJson = JsonSerializer.Serialize(Dto.Strings(row.ImagesJson).Where(url => url != asset.Url));
                await PropertyPhotos.BindAsync(remove, row, Input(25), user, settings, DateTime.UtcNow, ct);
                await remove.SaveChangesAsync(ct);
            }
            transport.Operations.Clear(); await Sweep(); Assert.Empty(transport.Operations);
            await using (var staged = Context(connection))
            {
                var unbound = await staged.PropertyPhotoAssets.SingleAsync(a => a.Id == asset.Id, ct);
                Assert.Null(unbound.PropertyId); Assert.True(unbound.ExpiresAt > DateTime.UtcNow.AddDays(6));
                unbound.ExpiresAt = DateTime.UtcNow.AddSeconds(-1); await staged.SaveChangesAsync(ct);
            }
            await Sweep();
            Assert.Equal(3, transport.Operations.Count); Assert.All(transport.Operations, operation => Assert.StartsWith("DELETE ", operation));
            Assert.False(await setup.PropertyPhotoAssets.AsNoTracking().AnyAsync(a => a.Id == asset.Id, ct));
            // Expiry+14 days uses the same physical-delete path without an
            // additional seven-day delay, including all derivative sizes.
            var overdue = new PropertyPhotoAsset { OwnerId = owner.Id, PropertyId = property.Id, RequestId = Guid.NewGuid(),
                Sha256 = new string('c', 64), Status = "ready", Width = 100, Height = 50 };
            overdue.Url = storage.Urls(overdue.Id).Gallery;
            await using (var expiry = Context(connection))
            {
                var row = await expiry.Properties.SingleAsync(p => p.Id == property.Id, ct);
                row.ImagesJson = JsonSerializer.Serialize(new[] { overdue.Url });
                PropertyPhotoTerms.Write(row, [new PaidPhotoSlot(Guid.NewGuid(), overdue.Url, DateTime.UtcNow.AddDays(-15))]);
                expiry.PropertyPhotoAssets.Add(overdue); await expiry.SaveChangesAsync(ct);
            }
            transport.Operations.Clear(); await Sweep();
            Assert.Equal(3, transport.Operations.Count);
            Assert.All(transport.Operations, operation => Assert.Contains(overdue.Id.ToString("N"), operation));
            Assert.False(await setup.PropertyPhotoAssets.AsNoTracking().AnyAsync(a => a.Id == overdue.Id, ct));
            Assert.Empty(Dto.Strings((await setup.Properties.AsNoTracking().SingleAsync(p => p.Id == property.Id, ct)).ImagesJson));
            var orphan = Guid.NewGuid();
            await PropertyPhotos.QueueGarbageAsync(setup, orphan, DateTime.UtcNow.AddMinutes(-10), ct);
            transport.AfterDelete = async token => {
                await using var requeue = Context(connection);
                await PropertyPhotos.QueueGarbageAsync(requeue, orphan, DateTime.UtcNow, token);
            };
            using (var services = new ServiceCollection().AddDbContext<AppDb>(options => options.UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0)))).BuildServiceProvider())
                await new PropertyPhotoCleanup(services.GetRequiredService<IServiceScopeFactory>(), storage, settings, TimeProvider.System,
                    NullLogger<PropertyPhotoCleanup>.Instance).RunAsync(ct);
            Assert.Equal(1L, await setup.Database.SqlQuery<long>($"SELECT `Generation` AS `Value` FROM `__PropertyPhotoGarbage` WHERE `AssetId`={orphan}").SingleAsync(ct));
            await setup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `__PropertyPhotoGarbage` WHERE `AssetId`={orphan}", ct);
            // Expire the injected time provider's timer deterministically rather
            // than adding any real 30-second delay to the suite.
            var boundedOrphan = Guid.NewGuid(); await PropertyPhotos.QueueGarbageAsync(setup, boundedOrphan, DateTime.UtcNow.AddMinutes(-10), ct);
            var budgetClock = new ManualBudgetClock(); transport.AfterDelete = null;
            transport.BeforeDelete = token => { budgetClock.Expire(); token.ThrowIfCancellationRequested(); };
            using (var services = new ServiceCollection().AddDbContext<AppDb>(options => options.UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0)))).BuildServiceProvider())
                await new PropertyPhotoCleanup(services.GetRequiredService<IServiceScopeFactory>(), storage, settings, budgetClock,
                    NullLogger<PropertyPhotoCleanup>.Instance).RunAsync(ct);
            Assert.Equal(TimeSpan.FromSeconds(30), budgetClock.LastDueTime!.Value);
            Assert.Equal(1L, await setup.Database.SqlQuery<long>($"SELECT COUNT(*) AS `Value` FROM `__PropertyPhotoGarbage` WHERE `AssetId`={boundedOrphan}").SingleAsync(ct));
            // Caller cancellation still propagates; it is not mistaken for the
            // internal housekeeping budget and never deletes its durable receipt.
            using var caller = CancellationTokenSource.CreateLinkedTokenSource(ct);
            transport.BeforeDelete = token => { caller.Cancel(); token.ThrowIfCancellationRequested(); };
            using (var services = new ServiceCollection().AddDbContext<AppDb>(options => options.UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0)))).BuildServiceProvider())
                await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new PropertyPhotoCleanup(services.GetRequiredService<IServiceScopeFactory>(), storage, settings, TimeProvider.System,
                    NullLogger<PropertyPhotoCleanup>.Instance).RunAsync(caller.Token));
            await setup.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `__PropertyPhotoGarbage` WHERE `AssetId`={boundedOrphan}", ct);
        }
        finally
        {
            await using var cleanup = Context(connection);
            await cleanup.Set<DiscoveryAlertChange>().Where(row => row.PropertyId == property.Id).ExecuteDeleteAsync(ct);
            await cleanup.PropertyPhotoAssets.Where(a => a.OwnerId == owner.Id || a.OwnerId == foreign.Id).ExecuteDeleteAsync(ct);
            await cleanup.UserNotifications.Where(n => n.UserId == owner.Id || n.UserId == foreign.Id).ExecuteDeleteAsync(ct);
            await cleanup.CreditEntries.Where(e => e.UserId == owner.Id).ExecuteDeleteAsync(ct);
            await cleanup.PropertyNeighborhoods.Where(n => n.PropertyId == property.Id).ExecuteDeleteAsync(ct);
            await cleanup.Set<PaymentOrder>().Where(p => p.UserId == owner.Id).ExecuteDeleteAsync(ct);
            await cleanup.Set<PhotoPurchase>().Where(p => p.OwnerId == owner.Id).ExecuteDeleteAsync(ct);
            await cleanup.Properties.Where(p => p.Id == property.Id).ExecuteDeleteAsync(ct);
            await cleanup.Users.Where(u => u.Id == owner.Id || u.Id == foreign.Id).ExecuteDeleteAsync(ct);
        }
        await VerifyResetPhotoCleanupResumption(connection, ct);
    }

    private static async Task VerifyResetPhotoCleanupResumption(string connection, CancellationToken ct)
    {
        await using var db = Context(connection);
        await db.Database.ExecuteSqlRawAsync("CREATE TABLE IF NOT EXISTS `__OtthonraSchemaVersions` (`Version` varchar(80) NOT NULL PRIMARY KEY, `AppliedAt` datetime(6) NOT NULL)", ct);
        await db.Database.ExecuteSqlRawAsync("CREATE TABLE IF NOT EXISTS `__OtthonraTestSeeds` (`RevisionId` varchar(200) NOT NULL PRIMARY KEY, `Version` varchar(80) NOT NULL, `AppliedAt` datetime(6) NOT NULL) ENGINE=InnoDB", ct);
        await db.Database.ExecuteSqlRawAsync("CREATE TABLE IF NOT EXISTS `__OtthonraTestPhotoCleanup` (`Id` tinyint NOT NULL PRIMARY KEY, `RevisionId` varchar(200) NOT NULL, `Before` datetime(6) NOT NULL, `CompletedAt` datetime(6) NULL) ENGINE=InnoDB", ct);
        // A reused disposable database may already have a valid latest-reset
        // marker. Keep its exact timestamps in a connection-local snapshot.
        await db.Database.OpenConnectionAsync(ct);
        await db.Database.ExecuteSqlRawAsync("CREATE TEMPORARY TABLE `CiPhotoCleanupSnapshot` AS SELECT * FROM `__OtthonraTestPhotoCleanup` WHERE `Id`=1", ct);
        var revision = "ci-photo-" + Guid.NewGuid().ToString("N"); var old = revision + "-old";
        var before = new DateTime(2026, 12, 14, 12, 0, 0, DateTimeKind.Utc);
        var sentinel = new User { Email = "reset-photo-" + Guid.NewGuid().ToString("N") + "@example.test", FirstName = "Megőrzendő", Credits = 71 };
        var deployment = new DeploymentSettings("test", true, false);
        try
        {
            db.Users.Add(sentinel); await db.SaveChangesAsync(ct);
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO `__OtthonraTestSeeds` (`RevisionId`,`Version`,`AppliedAt`) VALUES ({revision},{TestDataSeed.CatalogVersion},{before}),({old},{TestDataSeed.CatalogVersion},{before})", ct);
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO `__OtthonraTestPhotoCleanup` (`Id`,`RevisionId`,`Before`,`CompletedAt`) VALUES (1,{revision},{before},NULL) ON DUPLICATE KEY UPDATE `RevisionId`=VALUES(`RevisionId`),`Before`=VALUES(`Before`),`CompletedAt`=NULL", ct);
            // Reconstruct the durable boundary after a successful SQL reset and
            // a failed remote sweep. Retry must resume rather than reset again.
            await Assert.ThrowsAsync<ApiException>(() => TestDataSeed.RunAsync(db, deployment, revision, ct,
                (_, _) => throw new ApiException(503, "Tesztelt R2-hiba.")));
            Assert.Equal(1L, await db.Database.SqlQuery<long>($"SELECT COUNT(*) AS `Value` FROM `__OtthonraTestPhotoCleanup` WHERE `Id`=1 AND `CompletedAt` IS NULL").SingleAsync(ct));
            await Assert.ThrowsAsync<InvalidOperationException>(() => TestDataSeed.RunAsync(db, deployment, revision, ct));
            var calls = 0;
            async Task<bool> Retry()
            {
                await using var retry = Context(connection);
                return await TestDataSeed.RunAsync(retry, deployment, revision, ct, async (cutoff, token) => {
                    Assert.Equal(DateTimeKind.Utc, cutoff.Kind); Assert.Equal(before, cutoff);
                    Interlocked.Increment(ref calls); await Task.Yield(); token.ThrowIfCancellationRequested();
                });
            }
            Assert.All(await Task.WhenAll(Retry(), Retry()), reset => Assert.False(reset));
            Assert.Equal(1, calls);
            Assert.False(await TestDataSeed.RunAsync(db, deployment, revision, ct,
                (_, _) => throw new InvalidOperationException("Completed reset must never sweep again.")));
            // Even a pending latest marker cannot make a completed older
            // revision sweep uploads from the current revision.
            await db.Database.ExecuteSqlRawAsync("UPDATE `__OtthonraTestPhotoCleanup` SET `CompletedAt`=NULL WHERE `Id`=1", ct);
            Assert.False(await TestDataSeed.RunAsync(db, deployment, old, ct,
                (_, _) => throw new InvalidOperationException("Old reset must not sweep the current revision.")));
            var preserved = await db.Users.AsNoTracking().SingleAsync(user => user.Id == sentinel.Id, ct);
            Assert.Equal("Megőrzendő", preserved.FirstName); Assert.Equal(71, preserved.Credits);
        }
        finally
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `__OtthonraTestPhotoCleanup` WHERE `RevisionId`={revision}", ct);
            await db.Database.ExecuteSqlRawAsync("INSERT IGNORE INTO `__OtthonraTestPhotoCleanup` SELECT * FROM `CiPhotoCleanupSnapshot`", ct);
            await db.Database.ExecuteSqlRawAsync("DROP TEMPORARY TABLE `CiPhotoCleanupSnapshot`", ct);
            await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `__OtthonraTestSeeds` WHERE `RevisionId`={revision} OR `RevisionId`={old}", ct);
            await db.Users.Where(user => user.Id == sentinel.Id).ExecuteDeleteAsync(ct);
        }
    }
    private sealed class PhotoClock(DateTime now) : TimeProvider
    {
        public DateTime Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => new(Now, TimeSpan.Zero);
    }

    [MySqlCachingSha2Fact]
    [Trait("Layer", "Database")]
    public async Task DirectUploadCancellationWaitsForSignedExpiryAndGarbageRemovesLateWritesWithoutReusingReceipts()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__MySql")!;
        Assert.Equal("otthonra_ci", new MySqlConnectionStringBuilder(connection).Database);
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(2)); var ct = deadline.Token;
        await using var db = Context(connection); await db.Database.EnsureCreatedAsync(ct); await SchemaUpgrade.ApplyAsync(db, ct);
        var now = NotificationVisits.Normalize(DateTime.UtcNow); var clock = new PhotoClock(now);
        var owner = new User { Email = "direct-cleanup-" + Guid.NewGuid().ToString("N") + "@example.test", FirstName = "Anna", EmailVerifiedAt = now };
        var property = new Property { OwnerId = owner.Id, Title = "Teszt", City = "Debrecen", LocationId = "city:Debrecen",
            StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = "1", Latitude = 47.53, Longitude = 21.62,
            Price = 60_000_000, Area = 60, Rooms = 3, Floor = 2, BuildingFloors = 5, Condition = "Jó", Building = "Tégla", HeatingType = "Gázkazán" };
        using var transport = new Transport(); var settings = Settings(); var storage = new R2PhotoStorage(transport, settings, clock);
        var asset = new PropertyPhotoAsset { OwnerId = owner.Id, UploadPropertyId = property.Id, RequestId = Guid.NewGuid(),
            Status = "uploading", UploadRight = "free:0", UploadManifestJson = "{}", UploadExpiresAt = now.AddMinutes(5), ExpiresAt = now.AddMinutes(20), Sha256 = new string('a', 64) };
        asset.Url = storage.Urls(asset.Id).Gallery;
        var services = new ServiceCollection(); services.AddDbContext<AppDb>(options => options.UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))));
        await using var provider = services.BuildServiceProvider();
        var cleanup = new PropertyPhotoCleanup(provider.GetRequiredService<IServiceScopeFactory>(), storage, settings, clock, NullLogger<PropertyPhotoCleanup>.Instance);
        try
        {
            db.AddRange(owner, property, asset); await db.SaveChangesAsync(ct);
            await using (var cancel = Context(connection)) await PropertyPhotos.CancelAsync(cancel, owner.Id, property.Id, asset.Id, asset.RequestId, now, ct);
            await cleanup.RunAsync(ct); Assert.Empty(transport.Operations);
            clock.Now = now.AddMinutes(6); await cleanup.RunAsync(ct);
            Assert.Equal(3, transport.Operations.Count);
            var tombstone = await db.PropertyPhotoAssets.AsNoTracking().SingleAsync(a => a.Id == asset.Id, ct);
            Assert.Equal("expired", tombstone.Status); Assert.Null(tombstone.ExpiresAt); Assert.Equal(asset.RequestId, tombstone.RequestId);
            Assert.Equal(1L, await db.Database.SqlQuery<long>($"SELECT COUNT(*) AS `Value` FROM `__PropertyPhotoGarbage` WHERE `AssetId`={asset.Id}").SingleAsync(ct));
            // A writer admitted just before signed expiry may complete after the first delete.
            // The durable receipt forces another delete beyond the expiry safety delay.
            clock.Now = now.AddMinutes(11); await cleanup.RunAsync(ct); Assert.Equal(6, transport.Operations.Count);
            Assert.Equal(0L, await db.Database.SqlQuery<long>($"SELECT COUNT(*) AS `Value` FROM `__PropertyPhotoGarbage` WHERE `AssetId`={asset.Id}").SingleAsync(ct));
            await using var replay = Context(connection);
            Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.CompleteAsync(replay, owner.Id, property.Id, asset.Id, asset.RequestId, storage, clock, ct))).Status);
            Assert.Equal(6, transport.Operations.Count);
        }
        finally
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM `__PropertyPhotoGarbage` WHERE `AssetId`={asset.Id}", ct);
            await db.PropertyPhotoAssets.Where(a => a.OwnerId == owner.Id).ExecuteDeleteAsync(ct);
            await db.Set<DiscoveryAlertChange>().Where(row => row.PropertyId == property.Id).ExecuteDeleteAsync(ct);
            await db.PropertyNeighborhoods.Where(row => row.PropertyId == property.Id).ExecuteDeleteAsync(ct);
            await db.Properties.Where(p => p.OwnerId == owner.Id).ExecuteDeleteAsync(ct);
            await db.Users.Where(u => u.Id == owner.Id).ExecuteDeleteAsync(ct);
        }
    }

}
