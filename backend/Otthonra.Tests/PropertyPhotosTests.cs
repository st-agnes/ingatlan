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
    public void BillingOnlyDebitsTheDeltaAndCannotPartiallyApplyAnUnaffordableExpansion()
    {
        using var db = Context(); var owner = new User { Credits = 25 }; var property = new Property { OwnerId = owner.Id };
        property.ImagesJson = JsonSerializer.Serialize(Enumerable.Range(0, 11).Select(i => $"https://photos.example.test/{i}.webp"));
        Assert.Equal(1, PropertyPhotoCapacity.Apply(property, owner, 11, db));
        Assert.Equal(11, property.PhotoCapacity); Assert.Equal(24, owner.Credits);
        Assert.Equal(0, PropertyPhotoCapacity.Apply(property, owner, 11, db));
        property.ImagesJson = JsonSerializer.Serialize(Enumerable.Range(0, 16).Select(i => $"https://photos.example.test/{i}.webp"));
        Assert.Equal(5, PropertyPhotoCapacity.Apply(property, owner, 16, db));
        Assert.Equal(16, property.PhotoCapacity); Assert.Equal(19, owner.Credits);
        Assert.Equal(-6, db.CreditEntries.Local.Sum(e => e.Amount)); Assert.Equal(2, db.CreditEntries.Local.Count);
        property.ImagesJson = JsonSerializer.Serialize(Enumerable.Range(0, 40).Select(i => $"https://photos.example.test/{i}.webp"));
        Assert.Equal(402, Assert.Throws<ApiException>(() => PropertyPhotoCapacity.Apply(property, owner, 40, db)).Status);
        Assert.Equal(16, property.PhotoCapacity); Assert.Equal(19, owner.Credits);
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
        var owner = new User { Credits = 100, Email = "photos-" + Guid.NewGuid().ToString("N") + "@example.test", Name = "Teszt Anna" };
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
            await storage.PutAsync(asset.Id, new("webp"u8.ToArray(), "thumb"u8.ToArray(), "jpeg"u8.ToArray(), 100, 50), ct);
            Assert.Equal(3, transport.Operations.Count); // No credential or actual network dependency.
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
            await Save(25, asset.Url); await Save(25, asset.Url);
            await using (var verify = Context(connection))
            {
                Assert.Equal(85, (await verify.Users.SingleAsync(u => u.Id == owner.Id, ct)).Credits);
                Assert.Equal(25, (await verify.Properties.SingleAsync(p => p.Id == property.Id, ct)).PhotoCapacity);
                Assert.Equal(2, await verify.CreditEntries.CountAsync(e => e.UserId == owner.Id, ct));
                Assert.Equal(25, Dto.Strings((await verify.Properties.SingleAsync(p => p.Id == property.Id, ct)).ImagesJson).Length);
                Assert.Contains(asset.Url, Dto.Strings((await verify.Properties.SingleAsync(p => p.Id == property.Id, ct)).ImagesJson));
            }
            // Simulate an old instance completing a PUT after a reset cleanup
            // finished its DELETEs but before that cleanup removes the receipt.
            await setup.Database.ExecuteSqlRawAsync("CREATE TABLE IF NOT EXISTS `__PropertyPhotoGarbage` (`AssetId` char(36) COLLATE ascii_general_ci NOT NULL PRIMARY KEY, `CreatedAt` datetime(6) NOT NULL, `Generation` bigint NOT NULL DEFAULT 0)", ct);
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
            await cleanup.PropertyPhotoAssets.Where(a => a.OwnerId == owner.Id || a.OwnerId == foreign.Id).ExecuteDeleteAsync(ct);
            await cleanup.CreditEntries.Where(e => e.UserId == owner.Id).ExecuteDeleteAsync(ct);
            await cleanup.PropertyNeighborhoods.Where(n => n.PropertyId == property.Id).ExecuteDeleteAsync(ct);
            await cleanup.Properties.Where(p => p.Id == property.Id).ExecuteDeleteAsync(ct);
            await cleanup.Users.Where(u => u.Id == owner.Id || u.Id == foreign.Id).ExecuteDeleteAsync(ct);
        }
    }
}
