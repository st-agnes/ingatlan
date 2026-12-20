using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MySqlConnector;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class PropertyDuplicateTests
{
    private static readonly DateTime Now = new(2026, 12, 18, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DuplicatePhotoFingerprint FirstPhoto = new(0x0f0f0f0f0f0f0f0fUL, 0x3333333333333333UL, 1200, 800);
    private static readonly DuplicatePhotoFingerprint SecondPhoto = new(0xf0f0f0f0f0f0f0f0UL, 0xccccccccccccccccUL, 1500, 1000);
    private static DuplicatePropertyFacts Home() => new(Guid.NewGuid(), Now, "street:aae22ff8e2d0fa698c0291dc", "1/C",
        "Lakás", 60m, 3m, 2m, false, null, "Jó", "Tégla", "10-30 év közötti", 5, false);

    [Fact]
    public void SameBuildingIsNotSufficientAndDifferentKnownFloorsAreNotTheSameFlat()
    {
        var first = Home(); var second = Home();
        Assert.Null(PropertyDuplicates.Compare(first, second with { Floor = 3m }, [], []));
        Assert.Null(PropertyDuplicates.Compare(first, second with { Area = 100m }, [], []));
        Assert.Null(PropertyDuplicates.Compare(first, second with { Floor = null }, [], []));
        Assert.Null(PropertyDuplicates.Compare(first, second with { FloorIsUpperRange = true }, [], []));
        Assert.Null(PropertyDuplicates.Compare(first, second with { Rooms = 5m }, [], []));
        Assert.Null(PropertyDuplicates.Compare(first, second with { Type = "Ház" }, [], []));
        Assert.Null(PropertyDuplicates.Compare(first, first, [FirstPhoto], [FirstPhoto]));
    }

    [Fact]
    public void MatchingAddressAndDimensionsCreateOnlySuspectedEvidenceWithoutPhotos()
    {
        var evidence = PropertyDuplicates.Compare(Home(), Home(), [], []);
        Assert.NotNull(evidence); Assert.Equal("suspected", evidence.Kind);
        Assert.True(evidence.SameAddress); Assert.True(evidence.SameFloor); Assert.Equal(0, evidence.MatchingPhotos);
        Assert.Equal(5, evidence.AdditionalAgreements);
    }

    [Fact]
    public void AddressHouseSuffixAndStreetIdentityRemainDistinct()
    {
        var first = Home(); var second = Home();
        Assert.Null(PropertyDuplicates.Compare(first, second with { HouseNumber = "1/B" }, [], []));
        Assert.Null(PropertyDuplicates.Compare(first, second with { HouseNumber = "1" }, [], []));
        Assert.Null(PropertyDuplicates.Compare(first, second with { StreetId = "street:000000000000000000000000" }, [], []));
        var property = new Property { Id = first.Id, HouseNumber = " 1.c. ", StreetId = first.StreetId };
        Assert.Equal("1/C", PropertyDuplicates.Facts(property).HouseNumber);
    }

    [Fact]
    public void SeveralMatchingPhotosAlsoFindCopiesWithAChangedAddress()
    {
        var first = Home(); var second = Home() with { StreetId = "street:000000000000000000000000", HouseNumber = "20" };
        Assert.Null(PropertyDuplicates.Compare(first, second, [FirstPhoto], [FirstPhoto]));
        var suspected = PropertyDuplicates.Compare(first, second, [FirstPhoto, SecondPhoto], [SecondPhoto, FirstPhoto]);
        Assert.NotNull(suspected); Assert.Equal("suspected", suspected.Kind); Assert.False(suspected.SameAddress);
        Assert.Equal(2, suspected.MatchingPhotos);
        var strong = PropertyDuplicates.Compare(first, Home(), [FirstPhoto, SecondPhoto], [SecondPhoto, FirstPhoto]);
        Assert.NotNull(strong); Assert.Equal("strong", strong.Kind);
        var changedFloor = PropertyDuplicates.Compare(first, Home() with { Floor = 3m }, [FirstPhoto, SecondPhoto], [FirstPhoto, SecondPhoto]);
        Assert.NotNull(changedFloor); Assert.Equal("suspected", changedFloor.Kind); Assert.True(changedFloor.ConflictingFloor);
    }

    [Fact]
    public void RepeatedOrSlightlyEditedPhotosCannotManufactureSeveralIndependentMatches()
    {
        var variant = FirstPhoto with { DifferenceHash = FirstPhoto.DifferenceHash ^ 1UL, AverageHash = FirstPhoto.AverageHash ^ 1UL };
        Assert.Equal(1, PropertyDuplicates.MatchingPhotos([FirstPhoto, FirstPhoto, variant], [variant, FirstPhoto, FirstPhoto]));
        Assert.Null(PropertyDuplicates.Compare(Home(), Home() with { HouseNumber = "20" },
            [FirstPhoto, variant, FirstPhoto], [variant, FirstPhoto, variant]));
    }

    [Fact]
    public void FingerprintsUseBothHashesAndAspectAndHaveConservativeBounds()
    {
        Assert.True(PropertyDuplicates.SimilarPhoto(FirstPhoto, FirstPhoto with { Width = 600, Height = 400 }));
        Assert.True(PropertyDuplicates.SimilarPhoto(FirstPhoto, FirstPhoto with { DifferenceHash = FirstPhoto.DifferenceHash ^ 7UL }));
        Assert.False(PropertyDuplicates.SimilarPhoto(FirstPhoto, FirstPhoto with { DifferenceHash = FirstPhoto.DifferenceHash ^ 15UL }));
        Assert.False(PropertyDuplicates.SimilarPhoto(FirstPhoto, FirstPhoto with { AverageHash = FirstPhoto.AverageHash ^ 127UL }));
        Assert.False(PropertyDuplicates.SimilarPhoto(FirstPhoto, FirstPhoto with { Width = 800, Height = 1200 }));
        Assert.False(PropertyDuplicates.SimilarPhoto(FirstPhoto, FirstPhoto with { Width = 0 }));
    }

    [Fact]
    public void OriginalMeansEarliestCreationWithStableTieBreakNotWhoWasDetectedFirst()
    {
        var first = Home() with { Id = Guid.Parse("ffffffff-ffff-ffff-ffff-ffffffffffff"), CreatedAt = Now.AddDays(-1) };
        var second = Home() with { Id = Guid.Parse("00000000-0000-0000-0000-000000000001") };
        Assert.Equal((first.Id, second.Id), PropertyDuplicates.OrderedPair(second, first));
        Assert.Equal((second.Id, first.Id), PropertyDuplicates.OrderedPair(first with { CreatedAt = Now }, second));
    }

    [Fact]
    public void HousesUsePlotEvidenceButNotAnInventedApartmentFloor()
    {
        var first = Home() with { Type = "Ház", Floor = null, LotArea = 500m };
        var second = Home() with { Type = "Ház", Floor = null, LotArea = 520m };
        Assert.NotNull(PropertyDuplicates.Compare(first, second, [], []));
        Assert.Null(PropertyDuplicates.Compare(first, second with { LotArea = 1000m }, [], []));
        var plot = first with { Type = "Telek", Area = 500m, Rooms = 0m, LotArea = null };
        Assert.NotNull(PropertyDuplicates.Compare(plot, plot with { Id = Guid.NewGuid() }, [], []));
    }
}

[Collection(HostedFixturePlanCollection.Name)]
public sealed class PropertyDuplicateDatabaseTests
{
    [MySqlCachingSha2Fact]
    [Trait("Layer", "Database")]
    public async Task PrivateDuplicateLinksAreConcurrentMonotonicPagedAndDeploymentBackfillIsResumable()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__MySql");
        Assert.False(string.IsNullOrWhiteSpace(connection));
        Assert.Equal("otthonra_ci", new MySqlConnectionStringBuilder(connection).Database);
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(2)); var ct = deadline.Token;
        AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(connection!, new MySqlServerVersion(new Version(8, 4, 0))).Options);
        var now = new DateTime(2026, 12, 18, 12, 0, 0, DateTimeKind.Utc);
        var owners = Enumerable.Range(0, 3).Select(index => new User { Email = "duplicate-" + Guid.NewGuid().ToString("N") + "@example.test",
            Name = "Teszt", AccountType = index == 1 ? AccountTypes.Agent : AccountTypes.Private }).ToArray();
        Property Home(User owner, DateTime created, decimal floor = 2m) => new() { OwnerId = owner.Id, Title = "Duplikációs integrációs példa",
            City = "Debrecen", LocationId = "city:Debrecen", StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = "1",
            Latitude = 47.53, Longitude = 21.62, Price = 60_000_000m, Area = 60m, Rooms = 3m,
            Condition = "Jó", Building = "Tégla", Floor = floor, BuildingFloors = 5, CreatedAt = created };
        var first = Home(owners[0], now.AddDays(-2)); var second = Home(owners[1], now.AddDays(-1));
        var third = Home(owners[2], now);
        var all = new List<Property> { first, second, third };
        await using var setup = Context(); await setup.Database.EnsureCreatedAsync(ct);
        try
        {
            setup.Users.AddRange(owners); await setup.SaveChangesAsync(ct);
            async Task Publish(Property property)
            {
                await using var db = Context(); await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
                _ = await ActivityNotifications.LockUsersAsync(db, [property.OwnerId], ct);
                await PropertyDuplicates.AcquireAsync(db, ct);
                db.Properties.Add(property); await db.SaveChangesAsync(ct);
                await PropertyDuplicates.DetectAsync(db, property, now, ct); await transaction.CommitAsync(ct);
            }
            await Task.WhenAll(Publish(first), Publish(second));
            PropertyDuplicateLink original;
            await using (var verify = Context())
            {
                original = await verify.Set<PropertyDuplicateLink>().AsNoTracking().SingleAsync(row => row.OriginalPropertyId == first.Id && row.DuplicatePropertyId == second.Id, ct);
                Assert.Equal("suspected", original.Kind);
                Assert.DoesNotContain("duplicate", JsonSerializer.Serialize(Dto.Property(first, true)), StringComparison.OrdinalIgnoreCase);
                Assert.Equal(0, await verify.UserNotifications.CountAsync(row => owners.Select(owner => owner.Id).Contains(row.UserId), ct));
            }
            // Mutation and archive cannot erase or replace the first observation.
            await using (var change = Context())
            await using (var transaction = await change.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
            {
                await PropertyDuplicates.AcquireAsync(change, ct);
                var row = await change.Properties.SingleAsync(property => property.Id == first.Id, ct);
                row.Area = 200m; row.HouseNumber = "2"; row.Archived = true;
                await change.SaveChangesAsync(ct); await PropertyDuplicates.DetectAsync(change, row, now.AddHours(1), ct);
                await transaction.CommitAsync(ct);
            }
            await using (var verify = Context())
            {
                var unchanged = await verify.Set<PropertyDuplicateLink>().AsNoTracking().SingleAsync(row => row.OriginalPropertyId == first.Id && row.DuplicatePropertyId == second.Id, ct);
                Assert.Equal(original.DetectedAt, unchanged.DetectedAt); Assert.Equal(original.EvidenceJson, unchanged.EvidenceJson);
            }

            // Independent, server-produced fingerprints find the same two scenes
            // even after a different address has been supplied and photos reordered.
            third.HouseNumber = "3";
            var hashes = new[] { new PropertyImageFingerprint(0x0f0f0f0f0f0f0f0fUL, 0x3333333333333333UL),
                new PropertyImageFingerprint(0xf0f0f0f0f0f0f0f0UL, 0xccccccccccccccccUL) };
            var secondPhotos = hashes.Select(hash => Asset(second, hash)).ToArray();
            setup.PropertyPhotoAssets.AddRange(secondPhotos); await setup.SaveChangesAsync(ct);
            await using (var publication = Context())
            await using (var transaction = await publication.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
            {
                await PropertyDuplicates.AcquireAsync(publication, ct);
                publication.Properties.Add(third); publication.PropertyPhotoAssets.AddRange(hashes.Reverse().Select(hash => Asset(third, hash)));
                await publication.SaveChangesAsync(ct); await PropertyDuplicates.DetectAsync(publication, third, now, ct);
                await transaction.CommitAsync(ct);
            }
            await using (var verify = Context())
            {
                var imageEdge = await verify.Set<PropertyDuplicateLink>().AsNoTracking().SingleAsync(row => row.OriginalPropertyId == second.Id && row.DuplicatePropertyId == third.Id, ct);
                Assert.Equal("suspected", imageEdge.Kind); Assert.Contains("\"MatchingPhotos\":2", imageEdge.EvidenceJson);
            }

            // More than one address page: the final candidate must not disappear
            // behind a heuristic candidate cap. Other flats have distinct floors.
            var paged = Enumerable.Range(0, PropertyDuplicates.CandidatePageSize + 1).Select(index =>
            {
                var property = Home(owners[0], now.AddDays(-3), index == PropertyDuplicates.CandidatePageSize ? 2m : index + 3m);
                property.BuildingFloors = 200;
                property.Id = Guid.Parse("10000000-0000-0000-0000-" + (index + 1).ToString("x12")); return property;
            }).ToArray();
            all.AddRange(paged); setup.Properties.AddRange(paged); await setup.SaveChangesAsync(ct);
            await using (var detection = Context())
            await using (var transaction = await detection.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
            {
                await PropertyDuplicates.AcquireAsync(detection, ct);
                var row = await detection.Properties.SingleAsync(property => property.Id == second.Id, ct);
                await PropertyDuplicates.DetectAsync(detection, row, now, ct); await transaction.CommitAsync(ct);
            }
            var lastCandidateId = paged[^1].Id;
            Assert.True(await setup.Set<PropertyDuplicateLink>().AnyAsync(row => row.OriginalPropertyId == lastCandidateId && row.DuplicatePropertyId == second.Id, ct));

            await setup.Set<PropertyDuplicateBackfill>().ExecuteDeleteAsync(ct);
            setup.Set<PropertyDuplicateBackfill>().Add(new PropertyDuplicateBackfill { Id = 1, AlgorithmVersion = PropertyDuplicates.Version,
                LastPropertyId = paged[0].Id.ToString("D") });
            await setup.SaveChangesAsync(ct);
            await PropertyDuplicates.BackfillAsync(setup, now, ct);
            var checkpoint = await setup.Set<PropertyDuplicateBackfill>().AsNoTracking().SingleAsync(ct);
            Assert.NotNull(checkpoint.CompletedAt); Assert.Equal(PropertyDuplicates.Version, checkpoint.AlgorithmVersion);
            Assert.Equal(0, await PropertyDuplicates.BackfillAsync(setup, now.AddDays(1), ct));
            Assert.Equal(checkpoint.CompletedAt, (await setup.Set<PropertyDuplicateBackfill>().AsNoTracking().SingleAsync(ct)).CompletedAt);
        }
        finally
        {
            await using var cleanup = Context(); var ids = all.Select(property => property.Id).ToArray(); var userIds = owners.Select(owner => owner.Id).ToArray();
            // Scoped evidence cleanup leaves no FK references to disposable facts.
            await cleanup.Set<PropertyDuplicateLink>().Where(row => ids.Contains(row.OriginalPropertyId) || ids.Contains(row.DuplicatePropertyId)).ExecuteDeleteAsync();
            await cleanup.PropertyPhotoAssets.Where(row => userIds.Contains(row.OwnerId)).ExecuteDeleteAsync();
            await cleanup.PropertyNeighborhoods.Where(row => ids.Contains(row.PropertyId)).ExecuteDeleteAsync();
            await cleanup.Properties.Where(row => ids.Contains(row.Id)).ExecuteDeleteAsync();
            await cleanup.Users.Where(row => userIds.Contains(row.Id)).ExecuteDeleteAsync();
            await cleanup.Set<PropertyDuplicateBackfill>().ExecuteDeleteAsync();
        }

        PropertyPhotoAsset Asset(Property property, PropertyImageFingerprint hash)
        {
            var asset = new PropertyPhotoAsset { PropertyId = property.Id, OwnerId = property.OwnerId, RequestId = Guid.NewGuid(),
                Sha256 = new string('a', 64), Status = "ready", Width = 1200, Height = 800 };
            asset.Url = "https://images.example.test/" + asset.Id.ToString("N") + "/gallery.webp";
            PropertyPhotos.ApplyFingerprint(asset, hash); return asset;
        }
    }
}
