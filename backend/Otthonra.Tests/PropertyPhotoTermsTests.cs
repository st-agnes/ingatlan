using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MySqlConnector;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

[Collection(HostedFixturePlanCollection.Name)]
public sealed class PropertyPhotoTermsTests
{
    private static AppDb Context(string connection = "Server=localhost;Database=model_only;User=test;Password=test") =>
        new(new DbContextOptionsBuilder<AppDb>().UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))).Options);
    private static string[] Images(int count) => Enumerable.Range(0, count).Select(i => $"https://photos.example.test/{i}.webp").ToArray();
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static Property Property(User owner, string[]? images = null) => new() { OwnerId = owner.Id, Title = "Világos otthonom", City = "Debrecen", LocationId = "city:Debrecen", StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = "1",
        Latitude = 47.53, Longitude = 21.62, Price = 60_000_000, Area = 60, Rooms = 3, Floor = 2, BuildingFloors = 5, Condition = "Jó", Building = "Tégla", HeatingType = "Gázkazán",
        ImagesJson = JsonSerializer.Serialize(images ?? []) };

    [Fact]
    public async Task PaidPlacesStayInactiveUntilPaymentAndStartTheirSixMonthsAtActivation()
    {
        using var db = Context(); var owner = new User { Credits = 5, PhotoWalletEnabled = false }; var property = Property(owner);
        var reservedAt = new DateTime(2026, 8, 1, 12, 0, 0, DateTimeKind.Utc);
        var purchase = PhotoPurchases.Reserve(property, owner, 2, Guid.NewGuid(), reservedAt);
        var slots = PropertyPhotoTerms.Read(property);
        Assert.Equal(2, slots.Length); Assert.All(slots, slot => { Assert.Null(slot.Url); Assert.Null(slot.ExpiresAt); });
        Assert.Equal(10, PropertyPhotoTerms.Capacity(property, reservedAt)); Assert.Equal(10, PropertyPhotoTerms.Available(property, reservedAt));
        Assert.Empty(PropertyPhotoTerms.OwnedSlots(property, reservedAt)); Assert.Null(property.PhotoWorkAt);
        Assert.Equal(5, owner.Credits); Assert.Empty(db.CreditEntries.Local);
        var activatedAt = new DateTime(2026, 8, 31, 12, 0, 0, DateTimeKind.Utc);
        await PhotoPurchases.ActivateLockedAsync(db, owner, property, purchase, activatedAt, "card");
        Assert.True(owner.PhotoWalletEnabled); Assert.Equal("active", purchase.Status); Assert.Equal(activatedAt, purchase.ActivatedAt);
        Assert.Equal(12, PropertyPhotoTerms.Capacity(property, activatedAt));
        var active = PropertyPhotoTerms.Read(property);
        Assert.Equal(slots.Select(slot => slot.Id), active.Select(slot => slot.Id));
        Assert.All(active, slot => Assert.Equal(new DateTime(2027, 2, 28, 12, 0, 0, DateTimeKind.Utc), slot.ExpiresAt));
        await PhotoPurchases.ActivateLockedAsync(db, owner, property, purchase, activatedAt.AddDays(1), "card");
        Assert.Equal(active, PropertyPhotoTerms.Read(property)); Assert.Equal(5, owner.Credits); Assert.Empty(db.CreditEntries.Local);
        property.ImagesJson = JsonSerializer.Serialize(Images(12));
        Assert.Equal(0, PropertyPhotoTerms.Assign(property, owner, 12, db, activatedAt.AddMinutes(1), 0));
        Assert.Equal(active.Select(slot => slot.Id), PropertyPhotoTerms.Read(property).Select(slot => slot.Id));
    }
    [Theory]
    [InlineData(12, null)] [InlineData(12, 0)] [InlineData(12, 2)] [InlineData(null, 2)]
    public void OrdinaryAttachmentNeverPurchasesPlacesEvenWithAnApprovedBudget(int? capacity, int? approved)
    {
        using var db = Context(); var owner = new User { Credits = 5 }; var property = Property(owner); var now = DateTime.UtcNow;
        Assert.Equal(0, PropertyPhotoTerms.Assign(property, owner, capacity, db, now, approved));
        Assert.Equal(5, owner.Credits); Assert.Empty(db.CreditEntries.Local); Assert.Empty(PropertyPhotoTerms.Read(property));
        property.ImagesJson = JsonSerializer.Serialize(Images(11));
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, capacity, db, now, approved)).Status);
        Assert.Equal(5, owner.Credits); Assert.Empty(db.CreditEntries.Local); Assert.Empty(PropertyPhotoTerms.Read(property));
    }
    [Fact]
    public void PendingPlacesArePrivateAndCannotBackAnImageBeforePayment()
    {
        using var db = Context(); var owner = new User { Credits = 0 }; var property = Property(owner); var now = DateTime.UtcNow;
        var purchase = PhotoPurchases.Reserve(property, owner, 2, Guid.NewGuid(), now);
        Assert.Equal(2, purchase.Quantity); Assert.Equal(CreditPricing.AmountMinor(2), purchase.AmountMinor);
        property.ImagesJson = JsonSerializer.Serialize(Images(11));
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, 12, db, now, 2)).Status);
        Assert.Equal(0, owner.Credits); Assert.Empty(db.CreditEntries.Local);
        Assert.All(PropertyPhotoTerms.Read(property), slot => Assert.Null(slot.ExpiresAt));
        var dto = JsonSerializer.SerializeToElement(Dto.Property(property, true), Json);
        Assert.Equal(2, dto.GetProperty("pendingPhotoSlotCount").GetInt32());
        Assert.Equal(purchase.Id, dto.GetProperty("pendingPhotoPurchaseIds")[0].GetGuid()); Assert.Equal(0, dto.GetProperty("photoSlots").GetArrayLength());
        Assert.False(JsonSerializer.SerializeToElement(Dto.Property(property), Json).TryGetProperty("pendingPhotoPurchaseIds", out _));
    }
    [Fact]
    public async Task PurchaseActivationRejectsForeignOwnersAndChangingAnAlreadyChosenPaymentMethod()
    {
        using var db = Context(); var owner = new User { Credits = 25, PhotoWalletEnabled = false };var property = Property(owner);var now = DateTime.UtcNow;
        var purchase = PhotoPurchases.Reserve(property, owner, 2, Guid.NewGuid(), now);purchase.PaymentMethod = "card";
        var before = property.PhotoSlotsJson;
        Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PhotoPurchases.ActivateLockedAsync(db, owner, property, purchase, now, "credits"))).Status);
        Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PhotoPurchases.ActivateLockedAsync(db, new User(), property, purchase, now, "card"))).Status);
        Assert.Equal(before, property.PhotoSlotsJson);Assert.Equal("pending", purchase.Status);Assert.Null(purchase.ActivatedAt);
        Assert.Equal(25, owner.Credits);Assert.False(owner.PhotoWalletEnabled);Assert.Empty(db.CreditEntries.Local);
        var status = JsonSerializer.SerializeToElement(PhotoPurchases.Result(purchase, owner, property), Json).GetProperty("purchase");
        Assert.True(status.GetProperty("cardRequired").GetBoolean());Assert.False(status.GetProperty("creditPaymentAllowed").GetBoolean());
    }
    [Fact]
    public void PurchaseSchemaKeepsOwnerScopedReceiptsAndExistingUsersEligibleWithoutOverridingNewRegistrationFalse()
    {
        using var db = Context();
        Assert.True(new User().PhotoWalletEnabled);
        var flag = db.Model.FindEntityType(typeof(User))!.FindProperty(nameof(User.PhotoWalletEnabled))!;
        Assert.Equal(true, flag.GetDefaultValue());Assert.Equal(Microsoft.EntityFrameworkCore.Metadata.ValueGenerated.Never, flag.ValueGenerated);
        var purchase = db.Model.FindEntityType(typeof(PhotoPurchase))!;
        Assert.Contains(purchase.GetIndexes(), index => index.IsUnique && index.Properties.Select(p => p.Name).SequenceEqual(new[] { "OwnerId", "RequestId" }));
        Assert.All(purchase.GetForeignKeys(), fk => Assert.Equal(DeleteBehavior.Restrict, fk.DeleteBehavior));
        var order = TestDataSeed.DeletionOrder(db.Model).ToList();
        Assert.True(order.IndexOf("PaymentOrders") < order.IndexOf("PhotoPurchases"));Assert.True(order.IndexOf("PhotoPurchases") < order.IndexOf("Properties"));
    }
    [Fact]
    public void ExistingPaidIdentitySurvivesReorderAndAnEmptyPaidRightCanBeReusedUntilExpiry()
    {
        using var db = Context(); var owner = new User { Credits = 8 }; var all = Images(11); var property = Property(owner, all); var now = DateTime.UtcNow;
        PropertyPhotoTerms.Write(property, [new PaidPhotoSlot(Guid.NewGuid(), all[10], now.AddMonths(6))]); var original = Assert.Single(PropertyPhotoTerms.Read(property));
        property.ImagesJson = JsonSerializer.Serialize(all.Reverse());
        Assert.Equal(0, PropertyPhotoTerms.Assign(property, owner, 11, db, now.AddDays(1)));
        Assert.Equal(original, Assert.Single(PropertyPhotoTerms.Read(property)));
        property.ImagesJson = JsonSerializer.Serialize(all.Take(10));
        PropertyPhotoTerms.Assign(property, owner, 11, db, now.AddDays(2));
        Assert.Null(Assert.Single(PropertyPhotoTerms.Read(property)).Url); Assert.Equal(1, PropertyPhotoTerms.Available(property, now.AddDays(2)));
        property.ImagesJson = JsonSerializer.Serialize(all.Take(10).Append("https://photos.example.test/replacement.webp"));
        Assert.Equal(0, PropertyPhotoTerms.Assign(property, owner, 11, db, now.AddDays(3)));
        var replacement = Assert.Single(PropertyPhotoTerms.Read(property)); Assert.Equal(original.Id, replacement.Id); Assert.Equal(original.ExpiresAt, replacement.ExpiresAt);
        Assert.Equal(8, owner.Credits);
    }
    [Fact]
    public void ExpiredImagesAreHiddenEverywherePublicWithoutWaitingForTheCleanupWorker()
    {
        var owner = new User(); var all = Images(11); var property = Property(owner, all); var now = DateTime.UtcNow;
        var paid = new PaidPhotoSlot(Guid.NewGuid(), all[10], now.AddSeconds(-1)); PropertyPhotoTerms.Write(property, [paid]);
        property.ImagesJson = JsonSerializer.Serialize(all.TakeLast(1).Concat(all.Take(10)));
        Assert.DoesNotContain(paid.Url!, PropertyPhotoTerms.VisibleImages(property, now));
        Assert.Equal(11, JsonSerializer.SerializeToElement(Dto.Property(property, true), Json).GetProperty("images").GetArrayLength());
        var foreign = JsonSerializer.SerializeToElement(Dto.Property(property), Json); Assert.Equal(10, foreign.GetProperty("images").GetArrayLength());
        Assert.False(foreign.TryGetProperty("photoSlots", out _));
        var detail = PublicListings.Property(property, "private")!;
        Assert.DoesNotContain(paid.Url!, JsonSerializer.Serialize(detail.Listing));
        Assert.NotEqual(paid.Url, PublicLanding.PropertyTeaser(property, "private")!.Value.Teaser.Image);
        var own = JsonSerializer.SerializeToElement(Dto.Property(property, true), Json); Assert.Equal(1, own.GetProperty("expiredPhotoCount").GetInt32());
        Assert.Equal(10, own.GetProperty("photoCapacity").GetInt32()); Assert.True(own.GetProperty("photoSlots")[0].GetProperty("expired").GetBoolean());
    }
    [Fact]
    public void PaidRightsNeedExplicitApprovalAndUnaffordableOrDuplicateSelectionsDoNotMutateAnything()
    {
        using var db = Context(); var owner = new User { Credits = 0 }; var property = Property(owner, Images(11)); var before = property.PhotoSlotsJson;
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, null, db, DateTime.UtcNow)).Status);
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, 10, db, DateTime.UtcNow)).Status);
        property.ImagesJson = JsonSerializer.Serialize(Images(12));
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, 11, db, DateTime.UtcNow, 1)).Status);
        property.ImagesJson = JsonSerializer.Serialize(Images(11));
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, 11, db, DateTime.UtcNow, 1)).Status);
        Assert.Equal(before, property.PhotoSlotsJson); Assert.Empty(db.CreditEntries.Local);
        property.ImagesJson = JsonSerializer.Serialize(new[] { "https://photos.example.test/a.webp", "https://photos.example.test/a.webp" });
        Assert.Equal(400, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, 10, db, DateTime.UtcNow)).Status);
        property.ImagesJson = JsonSerializer.Serialize(Images(111));
        Assert.Equal(400, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, 110, db, DateTime.UtcNow)).Status);
    }
    [Fact]
    public void ExpiredEmptySlotsDisappearAndExpiredOccupiedSlotsCannotBecomeFreeByReordering()
    {
        using var db = Context(); var owner = new User { Credits = 4 }; var now = DateTime.UtcNow; var all = Images(11); var property = Property(owner, all);
        PropertyPhotoTerms.Write(property, [new(Guid.NewGuid(), all[10], now.AddDays(-1)), new(Guid.NewGuid(), null, now.AddDays(-1))]);
        property.ImagesJson = JsonSerializer.Serialize(all.Reverse());
        Assert.Equal(0, PropertyPhotoTerms.Assign(property, owner, 10, db, now));
        Assert.Single(PropertyPhotoTerms.Read(property)); Assert.Equal(10, PropertyPhotoTerms.VisibleImages(property, now).Length);
        Assert.Equal(4, owner.Credits);
    }
    [Fact]
    public void ExpiryWhileEditingNeverTurnsAFreeReplacementOrAnUnchangedImageIntoAnUnapprovedPurchase()
    {
        using var db = Context(); var owner = new User { Credits = 9 }; var now = DateTime.UtcNow; var all = Images(11);
        var property = Property(owner, all);
        PropertyPhotoTerms.Write(property, [new(Guid.NewGuid(), all[10], now.AddSeconds(-1))]);
        Assert.Equal(0, PropertyPhotoTerms.Assign(property, owner, 11, db, now, 0));
        Assert.Equal(9, owner.Credits); Assert.Empty(db.CreditEntries.Local);
        PropertyPhotoTerms.Write(property, [new(Guid.NewGuid(), null, now.AddSeconds(-1))]);
        var before = property.PhotoSlotsJson;
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, 11, db, now, 0)).Status);
        Assert.Equal(before, property.PhotoSlotsJson); Assert.Equal(9, owner.Credits); Assert.Empty(db.CreditEntries.Local);
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, 11, db, now)).Status);
        Assert.Equal(409, Assert.Throws<ApiException>(() => PropertyPhotoTerms.Assign(property, owner, 11, db, now, 1)).Status);
        Assert.Equal(9, owner.Credits);
    }
    [MySqlCachingSha2Fact]
    [Trait("Layer", "Database")]
    public async Task RealMySqlExpiresRenewsAndPurgesPaidPhotosExactlyOnce()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__MySql")!;
        Assert.Equal("otthonra_ci", new MySqlConnectionStringBuilder(connection).Database);
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(2)); var ct = deadline.Token;
        var owner = new User { Credits = 2, Email = "terms-" + Guid.NewGuid().ToString("N") + "@example.test", Name = "Teszt Anna" };
        var stranger = new User { Credits = 8, Email = "terms-" + Guid.NewGuid().ToString("N") + "@example.test", Name = "Teszt Péter" };
        var now = DateTime.UtcNow; var all = Images(12); var property = Property(owner, all);
        var expired = new PaidPhotoSlot(Guid.NewGuid(), all[10], now.AddHours(-1));
        var empty = new PaidPhotoSlot(Guid.NewGuid(), null, now.AddHours(-1));
        var old = new PaidPhotoSlot(Guid.NewGuid(), all[11], now.AddDays(-15));
        PropertyPhotoTerms.Write(property, [expired, empty, old]);
        await using var setup = Context(connection); await setup.Database.EnsureCreatedAsync(ct);
        var legacyScalarAdded = false;
        try
        {
            setup.AddRange(owner, stranger, property); await setup.SaveChangesAsync(ct);
            async Task Sweep()
            { await using var db = Context(connection); await PropertyPhotoTerms.ProcessDueAsync(db, now, owner.Id, ct); }
            await Task.WhenAll(Sweep(), Sweep(), Sweep());
            await using (var verify = Context(connection))
            {
                var saved = await verify.Properties.SingleAsync(p => p.Id == property.Id, ct);
                Assert.Single(PropertyPhotoTerms.Read(saved)); Assert.Equal(11, Dto.Strings(saved.ImagesJson).Length);
                Assert.Equal(10, PropertyPhotoTerms.VisibleImages(saved, now).Length);
                Assert.Equal(2, await verify.UserNotifications.CountAsync(n => n.UserId == owner.Id && n.Kind == "photo_expired", ct));
                Assert.Equal("photos", ActivityNotifications.Target(await verify.UserNotifications.FirstAsync(n => n.UserId == owner.Id, ct))!.Page);
            }
            await using (var foreign = Context(connection)) Assert.Equal(404, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotoTerms.RenewAsync(foreign, stranger.Id, property.Id, expired.Id, Guid.NewGuid(), now, ct))).Status);
            var request = Guid.NewGuid();
            var renewalExpiries = new System.Collections.Concurrent.ConcurrentBag<string>();
            async Task Renew()
            {
                await using var db = Context(connection);
                var receipt = await PropertyPhotoTerms.RenewAsync(db, owner.Id, property.Id, expired.Id, request, now.AddTicks(7), ct);
                renewalExpiries.Add(JsonSerializer.SerializeToElement(receipt, Json).GetProperty("slot").GetProperty("expiresAt").GetString()!);
            }
            await Task.WhenAll(Renew(), Renew(), Renew());
            Assert.Single(renewalExpiries.Distinct());
            await using (var verify = Context(connection))
            {
                Assert.Equal(1, (await verify.Users.SingleAsync(u => u.Id == owner.Id, ct)).Credits);
                Assert.Equal(1, await verify.Set<PhotoRenewalReceipt>().CountAsync(r => r.OwnerId == owner.Id, ct));
                Assert.Equal(-1, await verify.CreditEntries.Where(c => c.UserId == owner.Id).SumAsync(c => c.Amount, ct));
                var saved = await verify.Properties.SingleAsync(p => p.Id == property.Id, ct); Assert.Equal(11, PropertyPhotoTerms.VisibleImages(saved, now).Length);
                Assert.Equal(NotificationVisits.Normalize(now.AddTicks(7)).AddMonths(6), Assert.Single(PropertyPhotoTerms.Read(saved)).ExpiresAt);
            }
            // A different request cannot extend an already live term, nor charge the owner twice.
            await using (var duplicate = Context(connection)) Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotoTerms.RenewAsync(duplicate, owner.Id, property.Id, expired.Id, Guid.NewGuid(), now, ct))).Status);
            await using (var reused = Context(connection)) Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotoTerms.RenewAsync(reused, owner.Id, property.Id, old.Id, request, now, ct))).Status);
            await using (var late = Context(connection)) Assert.Equal(404, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotoTerms.RenewAsync(late, owner.Id, property.Id, old.Id, Guid.NewGuid(), now, ct))).Status);
            await using (var drained = Context(connection))
            {
                var user = await drained.Users.SingleAsync(u => u.Id == owner.Id, ct); user.Credits = 0;
                var saved = await drained.Properties.SingleAsync(p => p.Id == property.Id, ct);
                PropertyPhotoTerms.Write(saved, [new(expired.Id, all[10], now.AddMinutes(-1))]);
                await drained.SaveChangesAsync(ct);
            }
            await using (var emptyBalance = Context(connection)) Assert.Equal(402, (await Assert.ThrowsAsync<ApiException>(() => PropertyPhotoTerms.RenewAsync(emptyBalance, owner.Id, property.Id, expired.Id, Guid.NewGuid(), now, ct))).Status);
            await using (var verify = Context(connection))
            {
                Assert.Equal(0, (await verify.Users.SingleAsync(u => u.Id == owner.Id, ct)).Credits);
                Assert.Equal(1, await verify.Set<PhotoRenewalReceipt>().CountAsync(r => r.OwnerId == owner.Id, ct));
                Assert.Equal(1, await verify.CreditEntries.CountAsync(c => c.UserId == owner.Id, ct));
                Assert.True(Assert.Single(PropertyPhotoTerms.Read(await verify.Properties.SingleAsync(p => p.Id == property.Id, ct))).ExpiresAt <= now);
            }

            // Reproduce the immediately preceding PR88 schema, not merely an
            // initial-release schema without either representation.
            var legacyProperty = Property(owner, Images(12)); setup.Properties.Add(legacyProperty); await setup.SaveChangesAsync(ct);
            await setup.Database.ExecuteSqlRawAsync("ALTER TABLE `Properties` ADD COLUMN `PhotoCapacity` int NOT NULL DEFAULT 10", ct); legacyScalarAdded = true;
            await setup.Database.ExecuteSqlInterpolatedAsync($"UPDATE `Properties` SET `PhotoCapacity`=12 WHERE `Id`={legacyProperty.Id}", ct);
            string firstTerms;
            await using (var migration = Context(connection))
            {
                await MatchingGeography.EnsureSchemaAsync(migration, ct);
                await SchemaUpgrade.ApplyAsync(migration, ct);
                legacyScalarAdded = false;
                var saved = await migration.Properties.AsNoTracking().SingleAsync(p => p.Id == legacyProperty.Id, ct);
                var rights = PropertyPhotoTerms.Read(saved); Assert.Equal(2, rights.Length); Assert.All(rights, slot => Assert.True(slot.ExpiresAt > now.AddMonths(6).AddMinutes(-1)));
                Assert.Equal(12, Dto.Strings(saved.ImagesJson).Length); firstTerms = saved.PhotoSlotsJson;
                Assert.Equal(0L, await migration.Database.SqlQuery<long>($"SELECT COUNT(*) AS `Value` FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='PhotoCapacity'").SingleAsync(ct));
                await SchemaUpgrade.ApplyAsync(migration, ct);
                Assert.Equal(firstTerms, (await migration.Properties.AsNoTracking().SingleAsync(p => p.Id == legacyProperty.Id, ct)).PhotoSlotsJson);
                Assert.Equal(0, (await migration.Users.AsNoTracking().SingleAsync(u => u.Id == owner.Id, ct)).Credits);
            }
        }
        finally
        {
            await using var cleanup = Context(connection);
            if (legacyScalarAdded) await cleanup.Database.ExecuteSqlRawAsync("ALTER TABLE `Properties` DROP COLUMN `PhotoCapacity`", ct);
            await cleanup.Set<PhotoRenewalReceipt>().Where(r => r.OwnerId == owner.Id).ExecuteDeleteAsync(ct);
            await cleanup.UserNotifications.Where(n => n.UserId == owner.Id).ExecuteDeleteAsync(ct);
            await cleanup.CreditEntries.Where(e => e.UserId == owner.Id).ExecuteDeleteAsync(ct);
            await cleanup.PropertyNeighborhoods.Where(n => cleanup.Properties.Where(p => p.OwnerId == owner.Id).Select(p => p.Id).Contains(n.PropertyId)).ExecuteDeleteAsync(ct);
            await cleanup.Set<DiscoveryAlertChange>().Where(row => row.PropertyId != null
                && cleanup.Properties.Any(property => property.Id == row.PropertyId && property.OwnerId == owner.Id)).ExecuteDeleteAsync(ct);
            await cleanup.Properties.Where(p => p.OwnerId == owner.Id).ExecuteDeleteAsync(ct);
            await cleanup.Users.Where(u => u.Id == owner.Id || u.Id == stranger.Id).ExecuteDeleteAsync(ct);
        }
    }
}
