using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class R2PhotoStorageTests
{
    private const string Endpoint = "https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com";
    private static readonly Guid Asset = Guid.Parse("00000000-0000-0000-0000-000000000001");
    private static PropertyImageSettings Settings() => new(true, Endpoint, "photos-dev", "https://photos.example.test",
        "test-access-key-123456", "test-secret-key-1234567890");
    private static ProcessedPhoto Photo() => new("gallery"u8.ToArray(), "thumb"u8.ToArray(), "preview"u8.ToArray(), 100, 50);
    private sealed class Clock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(2026, 12, 14, 12, 34, 56, TimeSpan.Zero);
    }
    private sealed record Captured(string Method, Uri Uri, string Authorization, string PayloadHash, string Stamp,
        string? ContentType, byte[] Body, string CacheControl);
    private sealed class Requests(Func<int, HttpStatusCode>? status = null, Exception? failure = null) : HttpMessageHandler, IHttpClientFactory
    {
        public List<Captured> Items { get; } = [];
        public HttpClient CreateClient(string name)
        {
            Assert.Equal(R2PhotoStorage.HttpClientName, name);
            return new(this, disposeHandler: false);
        }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Items.Add(new(request.Method.Method, request.RequestUri!, request.Headers.GetValues("Authorization").Single(),
                request.Headers.GetValues("x-amz-content-sha256").Single(), request.Headers.GetValues("x-amz-date").Single(),
                request.Content?.Headers.ContentType?.MediaType, request.Content is null ? [] : await request.Content.ReadAsByteArrayAsync(cancellationToken),
                request.Headers.CacheControl?.ToString() ?? ""));
            if (failure is not null) throw failure;
            return new(status?.Invoke(Items.Count) ?? HttpStatusCode.OK);
        }
    }

    [Fact]
    public async Task PutUploadsOnlyThreeNamedDerivativesWithIndependentHashesAndTheGoldenR2Signature()
    {
        using var requests = new Requests(); var storage = new R2PhotoStorage(requests, Settings(), new Clock());
        await storage.PutAsync(Asset, Photo());
        Assert.Equal(3, requests.Items.Count);
        var names = new[] { "gallery.webp", "thumb.webp", "preview.jpg" };
        var payloads = new[] { "gallery", "thumb", "preview" };
        for (var i = 0; i < names.Length; i++)
        {
            var item = requests.Items[i];
            Assert.Equal("PUT", item.Method);
            Assert.Equal(Endpoint + "/photos-dev/property-photos/" + Asset.ToString("N") + "/" + names[i], item.Uri.AbsoluteUri);
            Assert.Equal(Encoding.UTF8.GetBytes(payloads[i]), item.Body);
            Assert.Equal(Convert.ToHexString(SHA256.HashData(item.Body)).ToLowerInvariant(), item.PayloadHash);
            Assert.Equal(i == 2 ? "image/jpeg" : "image/webp", item.ContentType);
            Assert.Equal("20261214T123456Z", item.Stamp); Assert.Contains("max-age=31536000", item.CacheControl);
            Assert.Contains("immutable", item.CacheControl);
            Assert.DoesNotContain("test-secret", item.Authorization);
        }
        // Independent AWS SigV4 vector: canonical PUT URI, empty query, host/hash/date headers, region auto/service s3.
        Assert.Equal("AWS4-HMAC-SHA256 Credential=test-access-key-123456/20261214/auto/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=384424586d1183cee72dac8ba6d72257682040da8215a20c27a3c4329e0b0389",
            requests.Items[0].Authorization);
        var urls = storage.Urls(Asset);
        Assert.Equal("https://photos.example.test/property-photos/" + Asset.ToString("N") + "/gallery.webp", urls.Gallery);
        Assert.EndsWith("/thumb.webp", urls.Thumbnail); Assert.EndsWith("/preview.jpg", urls.Preview);
    }

    [Theory]
    [InlineData("http://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com")]
    [InlineData("https://attacker.example.test")]
    [InlineData("https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com/path")]
    [InlineData("https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com?secret=x")]
    [InlineData("https://user@0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com")]
    [InlineData("https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com:8443")]
    public async Task InvalidStorageDestinationsNeverReceiveCredentialsOrAnyHttpRequest(string endpoint)
    {
        using var requests = new Requests();
        var storage = new R2PhotoStorage(requests, Settings() with { Endpoint = endpoint }, new Clock());
        var error = await Assert.ThrowsAsync<ApiException>(() => storage.PutAsync(Asset, Photo()));
        Assert.Equal(503, error.Status); Assert.Empty(requests.Items); Assert.Null(error.InnerException);
        Assert.DoesNotContain(endpoint, error.Message);
    }

    [Fact]
    public async Task DisabledOrIncompleteConfigurationAndInvalidPublicUrlsFailClosed()
    {
        using var requests = new Requests();
        foreach (var settings in new[] { new PropertyImageSettings(), Settings() with { Enabled = false },
            Settings() with { SecretAccessKey = "" }, Settings() with { Bucket = "../another" },
            Settings() with { PublicBaseUrl = "http://photos.example.test" }, Settings() with { PublicBaseUrl = "https://photos.example.test?q=x" },
            Settings() with { PublicBaseUrl = "https://photos.example.test/á" }, Settings() with { PublicBaseUrl = "https://photos.example.test/" + new string('x', 512) } })
        {
            var error = await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(requests, settings, new Clock()).PutAsync(Asset, Photo()));
            Assert.Equal(503, error.Status);
        }
        Assert.Empty(requests.Items);
        Assert.DoesNotContain(Settings().SecretAccessKey!, Settings().ToString());
        Assert.DoesNotContain(Settings().AccessKeyId!, Settings().ToString());
        var serialized = JsonSerializer.Serialize(Settings());
        Assert.DoesNotContain(Settings().AccessKeyId!, serialized); Assert.DoesNotContain(Settings().SecretAccessKey!, serialized);
    }

    [Fact]
    public void ConfigurationUsesTheServerOnlySectionAndIsDisabledByDefault()
    {
        Assert.False(PropertyImageSettings.From(new ConfigurationBuilder().Build()).Enabled);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
            ["PropertyImages:Enabled"] = "true", ["PropertyImages:Endpoint"] = Endpoint + "/", ["PropertyImages:Bucket"] = "photos-dev",
            ["PropertyImages:PublicBaseUrl"] = "https://photos.example.test/", ["PropertyImages:AccessKeyId"] = Settings().AccessKeyId,
            ["PropertyImages:SecretAccessKey"] = Settings().SecretAccessKey
        }).Build();
        var settings = PropertyImageSettings.From(config); settings.Validate();
        Assert.Equal(Settings(), settings);
    }

    [Fact]
    public async Task EmptyAssetIdentifiersAreRejectedBeforeAnyStorageOperation()
    {
        using var requests = new Requests(); var storage = new R2PhotoStorage(requests, Settings(), new Clock());
        Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => storage.PutAsync(Guid.Empty, Photo()))).Status);
        Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => storage.DeleteAsync(Guid.Empty))).Status);
        Assert.Throws<ApiException>(() => storage.Urls(Guid.Empty)); Assert.Empty(requests.Items);
    }

    [Theory]
    [InlineData(400, 502)] [InlineData(401, 503)] [InlineData(403, 503)] [InlineData(429, 503)] [InlineData(500, 502)]
    public async Task ProviderFailuresAreSanitizedAndNeverExposeTheDestinationOrCredentials(int status, int expected)
    {
        using var requests = new Requests(_ => (HttpStatusCode)status);
        var error = await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Asset, Photo()));
        Assert.Equal(expected, error.Status); Assert.Null(error.InnerException);
        Assert.DoesNotContain("cloudflarestorage", error.Message); Assert.DoesNotContain(Settings().AccessKeyId!, error.Message);
        Assert.DoesNotContain(Settings().SecretAccessKey!, error.Message); Assert.Single(requests.Items);
    }

    [Fact]
    public async Task TransportExceptionBodiesCannotEscapeAsInnerExceptions()
    {
        const string privateDetail = "http://private/ Authorization=SECRET";
        using var requests = new Requests(failure: new HttpRequestException(privateDetail));
        var error = await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Asset, Photo()));
        Assert.Equal(502, error.Status); Assert.Null(error.InnerException); Assert.DoesNotContain(privateDetail, error.ToString());
    }

    [Fact]
    public async Task DeleteAcceptsMissingObjectsAndAttemptsAllVariantsAfterOneFailure()
    {
        using var missing = new Requests(_ => HttpStatusCode.NotFound);
        await new R2PhotoStorage(missing, Settings(), new Clock()).DeleteAsync(Asset);
        Assert.Equal(3, missing.Items.Count);
        Assert.All(missing.Items, item => { Assert.Equal("DELETE", item.Method); Assert.Empty(item.Body); Assert.Null(item.ContentType); });
        using var failed = new Requests(index => index == 1 ? HttpStatusCode.InternalServerError : HttpStatusCode.NotFound);
        Assert.Equal(502, (await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(failed, Settings(), new Clock()).DeleteAsync(Asset))).Status);
        Assert.Equal(3, failed.Items.Count);
    }

    [Fact]
    public async Task CallerCancellationIsPreserved()
    {
        using var requests = new Requests(); using var stop = new CancellationTokenSource(); stop.Cancel();
        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Asset, Photo(), stop.Token));
        Assert.Equal(stop.Token, error.CancellationToken); Assert.Empty(requests.Items);
    }
}
