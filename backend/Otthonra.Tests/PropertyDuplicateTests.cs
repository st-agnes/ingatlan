using System.Data;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MySqlConnector;
using Otthonra.Api;
using SkiaSharp;
using Xunit;

namespace Otthonra.Tests;

public sealed class PropertyDuplicateTests
{
    private static readonly DateTime Now = new(2026, 12, 18, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DuplicatePhotoFingerprint FirstPhoto = new(0x0f0f0f0f0f0f0f0fUL, 0x3333333333333333UL, 1200, 800);
    private static readonly DuplicatePhotoFingerprint SecondPhoto = new(0xf0f0f0f0f0f0f0f0UL, 0xccccccccccccccccUL, 1500, 1000);
    private static DuplicatePropertyFacts Home() => new(Guid.NewGuid(), Now, "street:aae22ff8e2d0fa698c0291dc", "1/C",
        "Lakás", 60m, 3m, 2m, false, null, "Jó", "Tégla", DateTime.UtcNow.Year - 20, 5, false);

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
        await TransactionalEmailTests.CheckDatabaseAsync(connection!, ct);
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

            // TEST deployments replace application data before the deployment
            // pass. Keep real legacy assets here so the signed-read migration,
            // nullable unsigned hashes and resumable SQL updates are exercised.
            var imageSettings = new PropertyImageSettings(true,
                "https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com", "photos-dev", "https://photos.example.test",
                "test-access-key-123456", "test-secret-key-1234567890");
            var legacyRich = LegacyAsset(second); var legacyFlat = LegacyAsset(second);
            var legacyMissing = LegacyAsset(third); var untrusted = LegacyAsset(third);
            var richBytes = LegacyImage(); var flatBytes = LegacyImage(flat: true);
            var bodies = new Dictionary<Guid, byte[]?> { [legacyRich.Id] = richBytes, [legacyFlat.Id] = flatBytes, [legacyMissing.Id] = null };
            using var reads = new LegacyPhotoReadTransport(bodies);
            var storage = new R2PhotoStorage(reads, imageSettings, TimeProvider.System);
            foreach (var asset in new[] { legacyRich, legacyFlat, legacyMissing }) asset.Url = storage.Urls(asset.Id).Gallery;
            untrusted.Url = "https://unrelated.example.test/private/never-fetch.webp";
            setup.PropertyPhotoAssets.AddRange(legacyRich, legacyFlat, legacyMissing, untrusted);
            await setup.SaveChangesAsync(ct);
            using var richStream = new MemoryStream(richBytes);
            var processor = new PropertyImageProcessor();
            var expectedFingerprint = (await processor.ProcessAsync(richStream, ct)).Fingerprint;
            Assert.NotNull(expectedFingerprint);
            await using (var migration = Context())
            {
                Assert.True(await PropertyPhotos.BackfillFingerprintsAsync(migration, storage, processor, ct));
                Assert.Equal(3, reads.Calls);
                Assert.False(await migration.Set<PropertyDuplicateBackfill>().AnyAsync(ct));
                var fingerprinted = await migration.PropertyPhotoAssets.AsNoTracking().SingleAsync(row => row.Id == legacyRich.Id, ct);
                Assert.Equal(PropertyImageFingerprint.CurrentVersion, fingerprinted.FingerprintVersion);
                Assert.Equal(expectedFingerprint.DifferenceHash, fingerprinted.DifferenceHash);
                Assert.Equal(expectedFingerprint.AverageHash, fingerprinted.AverageHash);
                Assert.Equal(expectedFingerprint.Band0, fingerprinted.FingerprintBand0);
                Assert.Equal(expectedFingerprint.Band1, fingerprinted.FingerprintBand1);
                Assert.Equal(expectedFingerprint.Band2, fingerprinted.FingerprintBand2);
                Assert.Equal(expectedFingerprint.Band3, fingerprinted.FingerprintBand3);
                foreach (var id in new[] { legacyFlat.Id, legacyMissing.Id })
                {
                    var noEvidence = await migration.PropertyPhotoAssets.AsNoTracking().SingleAsync(row => row.Id == id, ct);
                    Assert.Equal(PropertyImageFingerprint.CurrentVersion, noEvidence.FingerprintVersion);
                    Assert.Null(noEvidence.DifferenceHash); Assert.Null(noEvidence.AverageHash);
                    Assert.Null(noEvidence.FingerprintBand0); Assert.Null(noEvidence.FingerprintBand1);
                    Assert.Null(noEvidence.FingerprintBand2); Assert.Null(noEvidence.FingerprintBand3);
                }
                Assert.Null((await migration.PropertyPhotoAssets.AsNoTracking().SingleAsync(row => row.Id == untrusted.Id, ct)).FingerprintVersion);
                // A successfully completed duplicate pass must survive a repeat
                // photo pass when only unsupported legacy URLs remain.
                migration.Set<PropertyDuplicateBackfill>().Add(new PropertyDuplicateBackfill { Id = 1,
                    AlgorithmVersion = PropertyDuplicates.Version, CompletedAt = now, LastPropertyId = checkpoint.LastPropertyId });
                await migration.SaveChangesAsync(ct);
                Assert.False(await PropertyPhotos.BackfillFingerprintsAsync(migration, storage, processor, ct));
                Assert.Equal(3, reads.Calls);
                Assert.Equal(now, (await migration.Set<PropertyDuplicateBackfill>().AsNoTracking().SingleAsync(ct)).CompletedAt);

                // Provider failure does not mark the remaining asset complete;
                // retrying resumes its fingerprint without reading old images.
                var retry = LegacyAsset(third); retry.Url = storage.Urls(retry.Id).Gallery;
                migration.PropertyPhotoAssets.Add(retry); await migration.SaveChangesAsync(ct);
                bodies[retry.Id] = richBytes; reads.NextStatus = HttpStatusCode.Forbidden;
                var failed = await Assert.ThrowsAsync<ApiException>(() => PropertyPhotos.BackfillFingerprintsAsync(migration, storage, processor, ct));
                Assert.Equal(503, failed.Status);
                Assert.Null((await migration.PropertyPhotoAssets.AsNoTracking().SingleAsync(row => row.Id == retry.Id, ct)).FingerprintVersion);
                Assert.False(await migration.Set<PropertyDuplicateBackfill>().AnyAsync(ct));
                Assert.True(await PropertyPhotos.BackfillFingerprintsAsync(migration, storage, processor, ct));
                Assert.Equal(5, reads.Calls);
                Assert.Equal(expectedFingerprint.DifferenceHash,
                    (await migration.PropertyPhotoAssets.AsNoTracking().SingleAsync(row => row.Id == retry.Id, ct)).DifferenceHash);
            }
        }
        finally
        {
            await using var cleanup = Context(); var ids = all.Select(property => property.Id).ToArray(); var userIds = owners.Select(owner => owner.Id).ToArray();
            // Scoped evidence cleanup leaves no FK references to disposable facts.
            await cleanup.Set<DiscoveryAlertChange>().Where(row => row.PropertyId != null && ids.Contains(row.PropertyId.Value)).ExecuteDeleteAsync();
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
        PropertyPhotoAsset LegacyAsset(Property property) => new() { PropertyId = property.Id, OwnerId = property.OwnerId,
            RequestId = Guid.NewGuid(), Sha256 = new string('b', 64), Status = "ready", Width = 576, Height = 512 };
    }

    private static byte[] LegacyImage(bool flat = false)
    {
        using var bitmap = new SKBitmap(576, 512); using var canvas = new SKCanvas(bitmap);
        canvas.Clear(SKColors.Beige);
        if (!flat)
        {
            using var paint = new SKPaint { IsAntialias = false };
            for (var y = 0; y < 8; y++)
            for (var x = 0; x < 8; x++)
            {
                paint.Color = (x * 3 + y * 5 + x * y) % 7 < 3 ? new SKColor(216, 225, 203) : new SKColor(39, 49, 61);
                canvas.DrawRect(x * 72, y * 64, 72, 64, paint);
            }
        }
        using var image = SKImage.FromBitmap(bitmap); using var encoded = image.Encode(SKEncodedImageFormat.Webp, 82);
        return encoded.ToArray();
    }

    private sealed class LegacyPhotoReadTransport(Dictionary<Guid, byte[]?> bodies) : HttpMessageHandler, IHttpClientFactory
    {
        public int Calls { get; private set; }
        public HttpStatusCode? NextStatus { get; set; }
        public HttpClient CreateClient(string name)
        {
            Assert.Equal(R2PhotoStorage.HttpClientName, name);
            return new(this, disposeHandler: false);
        }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested(); Calls++;
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal("0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com", request.RequestUri!.Host);
            var parts = request.RequestUri.AbsolutePath.Split('/');
            Assert.Equal(new[] { "", "photos-dev", "property-photos" }, parts[..3]);
            Assert.Equal("gallery.webp", parts[4]);
            var id = Guid.ParseExact(parts[3], "N");
            Assert.True(bodies.ContainsKey(id), "Only explicitly configured owned legacy images may be downloaded.");
            Assert.Contains("AWS4-HMAC-SHA256", request.Headers.GetValues("Authorization").Single());
            if (NextStatus is { } failure)
            {
                NextStatus = null;
                return Task.FromResult(new HttpResponseMessage(failure) { Content = new StringContent("PRIVATE_PROVIDER_CANARY") });
            }
            return Task.FromResult(bodies[id] is { } bytes
                ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(bytes) }
                : new HttpResponseMessage(HttpStatusCode.NotFound));
        }
    }
}
