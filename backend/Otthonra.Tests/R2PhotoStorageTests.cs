using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Xml.Linq;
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
        string? ContentType, byte[] Body, string CacheControl, byte[]? ContentMd5);
    private sealed class Requests(Func<int, HttpStatusCode>? status = null, Exception? failure = null,
        Func<int, HttpResponseMessage>? response = null) : HttpMessageHandler, IHttpClientFactory
    {
        private readonly object itemsGate = new();
        public List<Captured> Items { get; } = [];
        public HttpClient CreateClient(string name)
        {
            Assert.Equal(R2PhotoStorage.HttpClientName, name);
            return new(this, disposeHandler: false);
        }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var item = new Captured(request.Method.Method, request.RequestUri!, request.Headers.GetValues("Authorization").Single(),
                request.Headers.GetValues("x-amz-content-sha256").Single(), request.Headers.GetValues("x-amz-date").Single(),
                request.Content?.Headers.ContentType?.MediaType, request.Content is null ? [] : await request.Content.ReadAsByteArrayAsync(cancellationToken),
                request.Headers.CacheControl?.ToString() ?? "", request.Content?.Headers.ContentMD5);
            int number;
            lock (itemsGate) { Items.Add(item); number = Items.Count; }
            if (failure is not null) throw failure;
            return response?.Invoke(number) ?? new(status?.Invoke(number) ?? HttpStatusCode.OK);
        }
    }

    private sealed class ConcurrentPuts(Func<int, CancellationToken, Task<HttpResponseMessage>> response) : HttpMessageHandler, IHttpClientFactory
    {
        private int calls, active, maximumActive;
        public int Calls => Volatile.Read(ref calls);
        public int Active => Volatile.Read(ref active);
        public int MaximumActive => Volatile.Read(ref maximumActive);
        public HttpClient CreateClient(string name)
        {
            Assert.Equal(R2PhotoStorage.HttpClientName, name);
            return new(this, disposeHandler: false);
        }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Put, request.Method);
            var number = Interlocked.Increment(ref calls);
            var current = Interlocked.Increment(ref active);
            int previous;
            do { previous = Volatile.Read(ref maximumActive); }
            while (current > previous && Interlocked.CompareExchange(ref maximumActive, current, previous) != previous);
            try { return await response(number, cancellationToken); }
            finally { Interlocked.Decrement(ref active); }
        }
    }

    private static TaskCompletionSource Signal() => new(TaskCreationOptions.RunContinuationsAsynchronously);

    [Fact]
    public async Task PutOverlapsDerivativesWithOneThreeConnectionLimitAcrossStorageInstances()
    {
        var entered = Signal(); var release = Signal();
        using var requests = new ConcurrentPuts(async (number, token) => {
            if (number == 3) entered.TrySetResult();
            await release.Task.WaitAsync(token);
            return new(HttpStatusCode.OK);
        });
        var first = new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Asset, Photo());
        var second = new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Guid.NewGuid(), Photo());
        try
        {
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.Equal(3, requests.Calls); Assert.Equal(3, requests.Active);
            Assert.False(first.IsCompleted); Assert.False(second.IsCompleted);
        }
        finally { release.TrySetResult(); await Task.WhenAll(first, second); }
        Assert.Equal(6, requests.Calls); Assert.Equal(3, requests.MaximumActive); Assert.Equal(0, requests.Active);
    }

    [Fact]
    public async Task CancellationWhileWaitingForTheSharedPutLimitDoesNotStartWritesOrCancelAnotherPhoto()
    {
        var entered = Signal(); var release = Signal();
        using var requests = new ConcurrentPuts(async (number, token) => {
            if (number == 3) entered.TrySetResult();
            await release.Task.WaitAsync(token);
            return new(HttpStatusCode.OK);
        });
        var first = new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Asset, Photo());
        using var caller = new CancellationTokenSource();
        try
        {
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(5));
            var waiting = new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Guid.NewGuid(), Photo(), caller.Token);
            caller.Cancel();
            var failure = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => waiting);
            Assert.Equal(caller.Token, failure.CancellationToken);
            Assert.Equal(3, requests.Calls); Assert.Equal(3, requests.Active); Assert.False(first.IsCompleted);
        }
        finally { release.TrySetResult(); await first; }
        await new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Guid.NewGuid(), Photo());
        Assert.Equal(6, requests.Calls); Assert.Equal(3, requests.MaximumActive); Assert.Equal(0, requests.Active);
    }

    [Fact]
    public async Task PutFailureCancelsAndDrainsSiblingsBeforeReturningItsSanitizedError()
    {
        var entered = Signal(); var fail = Signal(); var cancelled = Signal(); var cleanup = Signal(); var cancellations = 0;
        using var requests = new ConcurrentPuts(async (number, token) => {
            if (number == 3) entered.TrySetResult();
            if (number == 1) { await fail.Task; return new(HttpStatusCode.BadRequest); }
            try { await Task.Delay(Timeout.InfiniteTimeSpan, token); }
            catch (OperationCanceledException)
            {
                if (Interlocked.Increment(ref cancellations) == 2) cancelled.TrySetResult();
                // Simulate transport cleanup that outlives cancellation. The
                // upload must not allow a retry to race these old writers.
                await cleanup.Task;
                throw;
            }
            return new(HttpStatusCode.OK);
        });
        var pending = new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Asset, Photo());
        ApiException? failure = null;
        try
        {
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(5)); fail.TrySetResult();
            await cancelled.Task.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.False(pending.IsCompleted); Assert.Equal(2, requests.Active);
        }
        finally
        {
            fail.TrySetResult(); cleanup.TrySetResult();
            failure = await Assert.ThrowsAsync<ApiException>(() => pending);
        }
        Assert.NotNull(failure); Assert.Equal(502, failure.Status); Assert.Null(failure.InnerException);
        Assert.DoesNotContain("cloudflarestorage", failure.Message); Assert.Equal(0, requests.Active);
        using var retry = new Requests();
        await new R2PhotoStorage(retry, Settings(), new Clock()).PutAsync(Asset, Photo());
        Assert.Equal(3, retry.Items.Count);
    }

    [Fact]
    public async Task CallerCancellationDrainsAllWritersAndPreservesTheCallerToken()
    {
        var entered = Signal(); var cancelled = Signal(); var cleanup = Signal(); var cancellations = 0;
        using var caller = new CancellationTokenSource();
        using var requests = new ConcurrentPuts(async (number, token) => {
            if (number == 3) entered.TrySetResult();
            try { await Task.Delay(Timeout.InfiniteTimeSpan, token); }
            catch (OperationCanceledException)
            {
                if (Interlocked.Increment(ref cancellations) == 3) cancelled.TrySetResult();
                await cleanup.Task;
                throw;
            }
            return new(HttpStatusCode.OK);
        });
        var pending = new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Asset, Photo(), caller.Token);
        OperationCanceledException? failure = null;
        try
        {
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(5)); caller.Cancel();
            await cancelled.Task.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.False(pending.IsCompleted); Assert.Equal(3, requests.Active);
        }
        finally
        {
            caller.Cancel(); cleanup.TrySetResult();
            failure = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending);
        }
        Assert.NotNull(failure); Assert.Equal(caller.Token, failure.CancellationToken); Assert.Equal(0, requests.Active);
        using var retry = new Requests();
        await new R2PhotoStorage(retry, Settings(), new Clock()).PutAsync(Asset, Photo());
        Assert.Equal(3, retry.Items.Count);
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
            var item = Assert.Single(requests.Items, item => item.Uri.AbsolutePath.EndsWith("/" + names[i], StringComparison.Ordinal));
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
            Assert.Single(requests.Items, item => item.Uri.AbsolutePath.EndsWith("/gallery.webp", StringComparison.Ordinal)).Authorization);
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

    private static HttpResponseMessage Xml(string value) => new(HttpStatusCode.OK) { Content = new StringContent(value, Encoding.UTF8, "application/xml") };
    private static string Page((string Key, string Modified)[] objects, string? next = null) => new XElement("ListBucketResult",
        objects.Select(item => new XElement("Contents", new XElement("Key", Uri.EscapeDataString(item.Key)),
            new XElement("LastModified", item.Modified))), new XElement("IsTruncated", next is null ? "false" : "true"),
        next is null ? null : new XElement("NextContinuationToken", next)).ToString(SaveOptions.DisableFormatting);

    [Fact]
    public async Task TestResetSweepsOrphansInBoundedPagesWithSignedQueriesAndBatchIntegrityWithoutTouchingOtherObjects()
    {
        var old = "2026-12-13T10:00:00Z";
        var root = "property-photos/" + Asset.ToString("N") + "/";
        var other = "property-photos/" + Guid.NewGuid().ToString("N") + "/thumb.webp";
        using var requests = new Requests(response: index => index switch {
            1 => Xml(Page([(root + "gallery.webp", old), (root + "preview.jpg", old),
                (root + "thumb.webp", "2026-12-14T12:34:56Z"), // cutoff second: protect a fresh concurrent upload
                (root + "secret.txt", old), ("other-prefix/" + Asset.ToString("N") + "/gallery.webp", old)], "cursor+/=%")),
            2 => Xml("<DeleteResult xmlns='http://s3.amazonaws.com/doc/2006-03-01/'/>"),
            3 => Xml(Page([(other, old)])),
            4 => Xml("<DeleteResult/>"),
            _ => throw new InvalidOperationException("Unexpected request.")
        });
        await new R2PhotoStorage(requests, Settings(), new Clock()).DeleteTestDeploymentPhotosAsync(new("test", true, false),
            new Clock().GetUtcNow().UtcDateTime);
        Assert.Equal(4, requests.Items.Count);
        var first = requests.Items[0];
        Assert.Equal("GET", first.Method);
        Assert.Equal("?encoding-type=url&list-type=2&max-keys=1000&prefix=property-photos%2F", first.Uri.Query);
        // Independent AWS SigV4 vector for the canonical, URL-encoded list query.
        Assert.EndsWith("Signature=f2261c4dbb02bae7ad72dbdeb017f804c9430241c67db7dd4bae89110d910b1a", first.Authorization);
        Assert.StartsWith("?continuation-token=cursor%2B%2F%3D%25&", requests.Items[2].Uri.Query);
        Assert.NotEqual(first.Authorization, requests.Items[2].Authorization); // query is part of the signature
        var deleted = new List<string>();
        foreach (var item in requests.Items.Where(item => item.Method == "POST"))
        {
            Assert.Equal("?delete=", item.Uri.Query); Assert.Equal("application/xml", item.ContentType);
            Assert.Equal(MD5.HashData(item.Body), item.ContentMd5);
            var document = XDocument.Parse(Encoding.UTF8.GetString(item.Body));
            deleted.AddRange(document.Descendants().Where(element => element.Name.LocalName == "Key").Select(element => element.Value));
        }
        Assert.Equal(new[] { root + "gallery.webp", root + "preview.jpg", other }, deleted);
    }

    [Theory]
    [InlineData("production", false, "photos-dev")]
    [InlineData("production", true, "photos-dev")]
    [InlineData("test", false, "photos-dev")]
    [InlineData("development", false, "photos-dev")]
    [InlineData("test", true, "photos-production")]
    public async Task SweepRequiresBothAnExplicitTestCapabilityAndADevBucketBeforeAnyRequest(string name, bool isTest, string bucket)
    {
        using var requests = new Requests();
        await Assert.ThrowsAsync<InvalidOperationException>(() => new R2PhotoStorage(requests, Settings() with { Bucket = bucket }, new Clock())
            .DeleteTestDeploymentPhotosAsync(new(name, isTest, false), new Clock().GetUtcNow().UtcDateTime));
        Assert.Empty(requests.Items);
    }

    [Fact]
    public async Task SuccessfulHttpWithAnIndividualBatchFailureDoesNotFinishTheSweep()
    {
        using var requests = new Requests(response: index => index == 1
            ? Xml(Page([("property-photos/" + Asset.ToString("N") + "/gallery.webp", "2026-12-13T10:00:00Z")]))
            : Xml("<DeleteResult><Error><Code>AccessDenied</Code><Message>private-provider-detail</Message></Error></DeleteResult>"));
        var error = await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(requests, Settings(), new Clock())
            .DeleteTestDeploymentPhotosAsync(new("test", true, false), new Clock().GetUtcNow().UtcDateTime));
        Assert.Equal(502, error.Status); Assert.DoesNotContain("private-provider-detail", error.ToString());
        Assert.Equal(2, requests.Items.Count);
    }

    [Theory]
    [InlineData("<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>")]
    [InlineData("<ListBucketResult><IsTruncated>invalid</IsTruncated></ListBucketResult>")]
    [InlineData("<!DOCTYPE x [<!ENTITY x SYSTEM 'file:///private'>]><ListBucketResult>&x;</ListBucketResult>")]
    [InlineData("<Error><Message>private-provider-detail</Message></Error>")]
    [InlineData("not XML")]
    public async Task InvalidOrUnsafeListingsFailClosedWithoutDeletingAnything(string body)
    {
        using var requests = new Requests(response: _ => Xml(body));
        var error = await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(requests, Settings(), new Clock())
            .DeleteTestDeploymentPhotosAsync(new("test", true, false), new Clock().GetUtcNow().UtcDateTime));
        Assert.Equal(502, error.Status); Assert.Null(error.InnerException); Assert.Single(requests.Items);
        Assert.DoesNotContain("private-provider-detail", error.ToString());
    }

    [Fact]
    public async Task RepeatedPageTokensCannotLoopForeverAndProviderRejectionIsNotAnEmptyBucket()
    {
        using var repeating = new Requests(response: _ => Xml(Page([], "same-token")));
        Assert.Equal(502, (await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(repeating, Settings(), new Clock())
            .DeleteTestDeploymentPhotosAsync(new("test", true, false), new Clock().GetUtcNow().UtcDateTime))).Status);
        Assert.Equal(2, repeating.Items.Count);
        using var forbidden = new Requests(_ => HttpStatusCode.Forbidden);
        Assert.Equal(503, (await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(forbidden, Settings(), new Clock())
            .DeleteTestDeploymentPhotosAsync(new("test", true, false), new Clock().GetUtcNow().UtcDateTime))).Status);
        Assert.Single(forbidden.Items);
    }

    [Fact]
    public async Task CallerCancellationIsPreserved()
    {
        using var requests = new Requests(); using var stop = new CancellationTokenSource(); stop.Cancel();
        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new R2PhotoStorage(requests, Settings(), new Clock()).PutAsync(Asset, Photo(), stop.Token));
        Assert.Equal(stop.Token, error.CancellationToken); Assert.Empty(requests.Items);
    }
}
