using System.Net;
using System.Text.Json;
using Otthonra.Api;
using SkiaSharp;
using Xunit;

namespace Otthonra.Tests;

public class PropertyImageFingerprintTests
{
    [Theory]
    [InlineData(false)] [InlineData(true)]
    public void BorrowedPixelsKeepTheFrozenVersionOneSamplingAndDoNotRetainMutableScenePixels(bool transparent)
    {
        using var bitmap = new SKBitmap(137, 93);
        for (var y = 0; y < bitmap.Height; y++)
        for (var x = 0; x < bitmap.Width; x++)
        {
            var light = (x / 17 * 3 + y / 12 * 5 + x / 17 * (y / 12)) % 7 < 3;
            var color = light ? new SKColor(216, 225, 203) : new SKColor(39, 49, 61);
            bitmap.SetPixel(x, y, color.WithAlpha(transparent ? (byte)(80 + (x * 3 + y * 5) % 176) : (byte)255));
        }
        var original = bitmap.GetPixel(44, 37);

        var expected = FrozenVersionOne(bitmap);
        Assert.NotNull(expected);
        // The client uses these same raw RGBA scenes. Keep stored version-one
        // hashes compatible across browser software sampling and native backfill.
        Assert.Equal(transparent ? "59bb6addbb66a65b" : "591940000242a259", expected.DifferenceHash.ToString("x16"));
        Assert.Equal(transparent ? "adc93824cb3276e9" : "a9c93800c33252a9", expected.AverageHash.ToString("x16"));
        Assert.Equal(expected, PropertyImageFingerprint.Create(bitmap));
        Assert.Equal(original, bitmap.GetPixel(44, 37));
        Assert.False(bitmap.IsImmutable);
        bitmap.Erase(SKColors.White);
        Assert.Null(PropertyImageFingerprint.Create(bitmap));
    }

    // Frozen pre-optimization reference: keep the original snapshots, two-stage
    // sampling, integer luma and thresholds to protect stored version-one hashes.
    private static PropertyImageFingerprint? FrozenVersionOne(SKBitmap source)
    {
        byte[] Samples(int width, int height)
        {
            using var reduced = Resize(source, 72, 64);
            using var sample = Resize(reduced, width, height);
            return Enumerable.Range(0, width * height).Select(index => {
                var pixel = sample.GetPixel(index % width, index / width);
                return (byte)((299 * pixel.Red + 587 * pixel.Green + 114 * pixel.Blue + 500) / 1000);
            }).ToArray();
        }
        SKBitmap Resize(SKBitmap image, int width, int height)
        {
            var output = new SKBitmap(new SKImageInfo(width, height, SKColorType.Bgra8888, SKAlphaType.Opaque));
            using var canvas = new SKCanvas(output);
            canvas.Clear(SKColors.White);
            canvas.Scale((float)width / image.Width, (float)height / image.Height);
            using var snapshot = SKImage.FromBitmap(image);
            canvas.DrawImage(snapshot, 0, 0, new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.None));
            canvas.Flush();
            return output;
        }
        var differences = Samples(9, 8);
        var averages = Samples(8, 8);
        var mean = averages.Average(value => (double)value);
        var variance = averages.Average(value => (value - mean) * (value - mean));
        if (variance < 144 || averages.Max() - averages.Min() < 40) return null;
        ulong differenceHash = 0, averageHash = 0;
        for (var y = 0; y < 8; y++)
        for (var x = 0; x < 8; x++)
        {
            var bit = y * 8 + x;
            if (differences[y * 9 + x] - differences[y * 9 + x + 1] >= 4) differenceHash |= 1UL << bit;
            if (averages[bit] > mean) averageHash |= 1UL << bit;
        }
        if (System.Numerics.BitOperations.PopCount(differenceHash) is < 4 or > 60
            || System.Numerics.BitOperations.PopCount(averageHash) is < 6 or > 58) return null;
        return new(differenceHash, averageHash);
    }

    private static byte[] Scene(SKEncodedImageFormat format, int width = 576, int height = 512,
        int quality = 95, bool different = false)
    {
        using var bitmap = new SKBitmap(width, height);
        using var canvas = new SKCanvas(bitmap);
        using var paint = new SKPaint { IsAntialias = false };
        for (var y = 0; y < 8; y++)
        for (var x = 0; x < 8; x++)
        {
            var light = ((x * 3 + y * 5 + x * y) % 7 < 3) ^ different;
            paint.Color = light ? new SKColor(216, 225, 203) : new SKColor(39, 49, 61);
            canvas.DrawRect(x * width / 8f, y * height / 8f, width / 8f + 1, height / 8f + 1, paint);
        }
        using var image = SKImage.FromBitmap(bitmap);
        using var data = image.Encode(format, quality);
        return data.ToArray();
    }

    private static async Task<PropertyImageFingerprint?> Fingerprint(byte[] bytes)
    {
        using var stream = new MemoryStream(bytes);
        return await new PropertyImageProcessor().CreateFingerprintAsync(stream);
    }

    [Theory]
    [InlineData(SKEncodedImageFormat.Jpeg, 288, 256, 70)]
    [InlineData(SKEncodedImageFormat.Webp, 864, 768, 65)]
    [InlineData(SKEncodedImageFormat.Png, 1152, 1024, 100)]
    public async Task ServerFingerprintsRecognizeResizedAndRecompressedImages(SKEncodedImageFormat format,
        int width, int height, int quality)
    {
        var first = await Fingerprint(Scene(SKEncodedImageFormat.Png));
        var second = await Fingerprint(Scene(format, width, height, quality));
        Assert.NotNull(first); Assert.NotNull(second);
        Assert.Equal(1, first.Version); Assert.Equal(first.Version, second.Version);
        Assert.InRange(PropertyImageFingerprint.Distance(first.DifferenceHash, second.DifferenceHash), 0, 3);
        Assert.InRange(PropertyImageFingerprint.Distance(first.AverageHash, second.AverageHash), 0, 6);
        Assert.True(first.Band0 == second.Band0 || first.Band1 == second.Band1
            || first.Band2 == second.Band2 || first.Band3 == second.Band3);
    }

    [Fact]
    public async Task DifferentVisualContentDoesNotShareACorroboratingFingerprint()
    {
        var first = await Fingerprint(Scene(SKEncodedImageFormat.Png));
        var other = await Fingerprint(Scene(SKEncodedImageFormat.Png, different: true));
        Assert.NotNull(first); Assert.NotNull(other);
        Assert.True(PropertyImageFingerprint.Distance(first.AverageHash, other.AverageHash) > 6);
    }

    [Fact]
    public async Task FingerprintUsesTheExifCorrectedImageRatherThanTheUnrotatedUpload()
    {
        var jpeg = Scene(SKEncodedImageFormat.Jpeg);
        using var oriented = new MemoryStream();
        oriented.Write(jpeg.AsSpan(0, 2));
        oriented.Write(new byte[] { 0xff, 0xe1, 0, 34 });
        // A minimal little-endian EXIF IFD with orientation 6 (90 degrees).
        oriented.Write(new byte[] { 69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0,
            1, 0, 18, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0 });
        oriented.Write(jpeg.AsSpan(2));
        using var source = SKBitmap.Decode(jpeg);
        using var canonicalPixels = new SKBitmap(source.Height, source.Width);
        for (var y = 0; y < source.Height; y++)
        for (var x = 0; x < source.Width; x++)
            canonicalPixels.SetPixel(source.Height - 1 - y, x, source.GetPixel(x, y));
        using var canonicalImage = SKImage.FromBitmap(canonicalPixels);
        using var canonicalBytes = canonicalImage.Encode(SKEncodedImageFormat.Png, 100);
        var rotated = await Fingerprint(oriented.ToArray());
        var canonical = await Fingerprint(canonicalBytes.ToArray());
        Assert.NotNull(rotated); Assert.NotNull(canonical);
        Assert.InRange(PropertyImageFingerprint.Distance(rotated.DifferenceHash, canonical.DifferenceHash), 0, 3);
        Assert.InRange(PropertyImageFingerprint.Distance(rotated.AverageHash, canonical.AverageHash), 0, 6);
    }

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public async Task FlatOrTransparentPicturesHaveNoPerceptualEvidence(bool transparent)
    {
        using var bitmap = new SKBitmap(128, 128);
        bitmap.Erase(transparent ? SKColors.Transparent : SKColors.Beige);
        using var image = SKImage.FromBitmap(bitmap);
        using var data = image.Encode(SKEncodedImageFormat.Png, 100);
        Assert.Null(await Fingerprint(data.ToArray()));
    }

    [Fact]
    public async Task TinyPicturesHaveNoPerceptualEvidence()
    {
        Assert.Null(await Fingerprint(Scene(SKEncodedImageFormat.Png, 8, 8)));
    }

    [Fact]
    public async Task StoredFingerprintsAreServerPrivateAndAbsentFromReceipts()
    {
        var fingerprint = await Fingerprint(Scene(SKEncodedImageFormat.Png));
        var asset = new PropertyPhotoAsset { Url = "https://photos.example/property-photos/private/gallery.webp" };
        PropertyPhotos.ApplyFingerprint(asset, fingerprint);
        Assert.NotNull(asset.FingerprintVersion); Assert.NotNull(asset.DifferenceHash); Assert.NotNull(asset.AverageHash);
        Assert.Equal(fingerprint!.Band0, asset.FingerprintBand0);
        var json = JsonSerializer.Serialize(PropertyPhotos.Receipt(asset));
        foreach (var privateName in new[] { "Fingerprint", "DifferenceHash", "AverageHash", "Band", "Sha256" })
            Assert.DoesNotContain(privateName, json, StringComparison.OrdinalIgnoreCase);
        PropertyPhotos.ApplyFingerprint(asset, null);
        Assert.Equal(1, asset.FingerprintVersion); Assert.Null(asset.DifferenceHash); Assert.Null(asset.AverageHash);
        Assert.Null(asset.FingerprintBand0); Assert.Null(asset.FingerprintBand1);
        Assert.Null(asset.FingerprintBand2); Assert.Null(asset.FingerprintBand3);
    }

    [Fact]
    public void SixteenBitBandsRetainCandidateRecallForEveryThreeBitChange()
    {
        const ulong value = 0xb52a9c1e74d3068f;
        var original = new PropertyImageFingerprint(value, 0);
        for (var a = 0; a < 64; a++)
        for (var b = a + 1; b < 64; b++)
        for (var c = b + 1; c < 64; c++)
        {
            var changed = new PropertyImageFingerprint(value ^ (1UL << a) ^ (1UL << b) ^ (1UL << c), 0);
            Assert.True(original.Band0 == changed.Band0 || original.Band1 == changed.Band1
                || original.Band2 == changed.Band2 || original.Band3 == changed.Band3);
        }
    }

    private static PropertyImageSettings StorageSettings() => new(true,
        "https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com", "photos-dev", "https://photos.example.test",
        "test-access-key-123456", "test-secret-key-1234567890");

    private sealed class ReadTransport(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler, IHttpClientFactory
    {
        public int Calls { get; private set; }
        public HttpClient CreateClient(string name)
        {
            Assert.Equal(R2PhotoStorage.HttpClientName, name);
            return new(this, disposeHandler: false);
        }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested(); Calls++;
            return Task.FromResult(respond(request));
        }
    }

    [Fact]
    public async Task LegacyFingerprintReadsOnlyTheSignedConfiguredOpaqueGalleryKey()
    {
        var id = Guid.NewGuid(); var expected = Scene(SKEncodedImageFormat.Webp);
        using var transport = new ReadTransport(request =>
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal("/photos-dev/property-photos/" + id.ToString("N") + "/gallery.webp", request.RequestUri!.AbsolutePath);
            Assert.Equal("0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com", request.RequestUri.Host);
            Assert.Contains("AWS4-HMAC-SHA256", request.Headers.GetValues("Authorization").Single());
            Assert.True(request.Headers.Contains("x-amz-date"));
            return new(HttpStatusCode.OK) { Content = new ByteArrayContent(expected) };
        });
        var storage = new R2PhotoStorage(transport, StorageSettings(), TimeProvider.System);
        Assert.Equal(expected, await storage.GetGalleryAsync(id));
        Assert.Equal(1, transport.Calls);
    }

    [Theory]
    [InlineData(HttpStatusCode.Forbidden, 503)]
    [InlineData(HttpStatusCode.TooManyRequests, 503)]
    [InlineData(HttpStatusCode.BadGateway, 502)]
    [InlineData(HttpStatusCode.Redirect, 502)]
    public async Task LegacyFingerprintReadFailuresAreSanitizedAndNeverFollowRedirects(HttpStatusCode status, int expected)
    {
        using var transport = new ReadTransport(request =>
        {
            var response = new HttpResponseMessage(status) { Content = new StringContent("PRIVATE_PROVIDER_CANARY") };
            response.Headers.Location = new Uri("https://unrelated.example.test/private");
            return response;
        });
        var storage = new R2PhotoStorage(transport, StorageSettings(), TimeProvider.System);
        var error = await Assert.ThrowsAsync<ApiException>(() => storage.GetGalleryAsync(Guid.NewGuid()));
        Assert.Equal(expected, error.Status); Assert.Null(error.InnerException);
        Assert.DoesNotContain("PRIVATE_PROVIDER_CANARY", error.Message);
        Assert.DoesNotContain("test-access", error.Message); Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task MissingLegacyGalleryProducesNoFabricatedImageAndOversizedReadsAreBounded()
    {
        using var missing = new ReadTransport(request => new(HttpStatusCode.NotFound));
        Assert.Null(await new R2PhotoStorage(missing, StorageSettings(), TimeProvider.System).GetGalleryAsync(Guid.NewGuid()));
        using var excessive = new ReadTransport(request =>
        {
            var content = new ByteArrayContent([1]);
            content.Headers.ContentLength = PropertyImageProcessor.MaximumFileBytes + 1L;
            return new(HttpStatusCode.OK) { Content = content };
        });
        var error = await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(excessive, StorageSettings(), TimeProvider.System)
            .GetGalleryAsync(Guid.NewGuid()));
        Assert.Equal(502, error.Status);
        using var blocked = new ReadTransport(_ => throw new InvalidOperationException("network must not run"));
        var invalid = StorageSettings() with { Endpoint = "https://untrusted.example.test" };
        Assert.Equal(503, (await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(blocked, invalid, TimeProvider.System)
            .GetGalleryAsync(Guid.NewGuid()))).Status);
        Assert.Equal(0, blocked.Calls);
    }
}
