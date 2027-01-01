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
    private static PhotoUploadVariant[] Photo() => [new("gallery.webp", "image/webp", 7, new string('a', 64)),
        new("thumb.webp", "image/webp", 5, new string('b', 64)), new("preview.jpg", "image/jpeg", 7, new string('c', 64))];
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

    [Fact]
    public void PresignedPutsFixTheObjectMimeChecksumAndConditionalWriteWithoutSendingBytes()
    {
        using var requests = new Requests(); var clock = new Clock(); var storage = new R2PhotoStorage(requests, Settings(), clock);
        var targets = storage.Presign(Asset, Photo(), clock.GetUtcNow().UtcDateTime.AddMinutes(5));
        Assert.Equal(3, targets.Length); Assert.Empty(requests.Items);
        // Independent AWS SigV4 vector including the signed length and conditional/checksum headers.
        Assert.EndsWith("&X-Amz-Signature=227b23c58778eba7ca3a30fb4fe641f87bb02b1fda56f8976e3b883dd2975f2e", targets.Single(t => t.Name == "gallery.webp").Url);
        foreach (var target in targets)
        {
            var variant = Photo().Single(v => v.Name == target.Name);
            var uri = new Uri(target.Url);
            Assert.Equal(Endpoint + "/photos-dev/property-photos/" + Asset.ToString("N") + "/" + variant.Name, uri.GetLeftPart(UriPartial.Path));
            Assert.Contains("X-Amz-Expires=300", uri.Query);
            Assert.Contains("X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost%3Bif-none-match%3Bx-amz-checksum-sha256", uri.Query);
            Assert.DoesNotContain(Settings().SecretAccessKey!, target.Url);
            Assert.Equal("*", target.Headers["If-None-Match"]); Assert.Equal(variant.ContentType, target.Headers["Content-Type"]);
            Assert.Equal(Convert.ToBase64String(Convert.FromHexString(variant.Sha256)), target.Headers["x-amz-checksum-sha256"]);
        }
        Assert.Equal("https://photos.example.test/property-photos/" + Asset.ToString("N") + "/gallery.webp", storage.Urls(Asset).Gallery);
    }

    private sealed class SubsecondClock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new DateTimeOffset(2026, 12, 14, 12, 34, 56, TimeSpan.Zero).AddMilliseconds(100);
    }
    [Fact]
    public void PresignedDeadlineRoundsDownAndCannotOutliveASubsecondPaidExpiry()
    {
        using var requests = new Requests(); var clock = new SubsecondClock(); var storage = new R2PhotoStorage(requests, Settings(), clock);
        var targets = storage.Presign(Asset, Photo(), clock.GetUtcNow().UtcDateTime.AddMilliseconds(1500));
        Assert.All(targets, target => Assert.Contains("X-Amz-Expires=1&", target.Url));
        Assert.Equal(409, Assert.Throws<ApiException>(() => storage.Presign(Asset, Photo(), clock.GetUtcNow().UtcDateTime.AddMilliseconds(600))).Status);
        Assert.Empty(requests.Items);
    }

    private static HttpResponseMessage Head(PhotoUploadVariant variant, long? bytes = null, string? contentType = null, string? checksum = null)
    {
        var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([]) };
        response.Content.Headers.ContentLength = bytes ?? variant.Bytes;
        response.Content.Headers.ContentType = new(contentType ?? variant.ContentType);
        response.Headers.TryAddWithoutValidation("x-amz-checksum-sha256", checksum ?? Convert.ToBase64String(Convert.FromHexString(variant.Sha256)));
        return response;
    }

    [Fact]
    public async Task CompletionReadsOnlySignedHeadsAndChecksAllThreeObjectManifests()
    {
        var variants = Photo(); using var requests = new Requests(response: index => Head(variants[index - 1]));
        await new R2PhotoStorage(requests, Settings(), new Clock()).VerifyAsync(Asset, variants);
        Assert.Equal(3, requests.Items.Count);
        Assert.All(requests.Items, item => { Assert.Equal("HEAD", item.Method); Assert.Empty(item.Body);
            Assert.Contains("host;x-amz-checksum-mode;x-amz-content-sha256;x-amz-date", item.Authorization); });
    }

    private sealed class HeldHeads : HttpMessageHandler, IHttpClientFactory
    {
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int Calls, Active, MaximumActive;
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Head, request.Method); Interlocked.Increment(ref Calls);
            var active = Interlocked.Increment(ref Active); int previous;
            do { previous = Volatile.Read(ref MaximumActive); }
            while (active > previous && Interlocked.CompareExchange(ref MaximumActive, active, previous) != previous);
            if (active == 3) Entered.TrySetResult();
            try
            {
                await Release.Task.WaitAsync(cancellationToken);
                return Head(Photo().Single(v => request.RequestUri!.AbsolutePath.EndsWith('/' + v.Name, StringComparison.Ordinal)));
            }
            finally { Interlocked.Decrement(ref Active); }
        }
    }

    [Fact]
    public async Task CompletionSharesThreeHeadConnectionsAndCancellationDoesNotCancelOtherPhotos()
    {
        using var requests = new HeldHeads();
        var first = Enumerable.Range(0, 3).Select(_ => new R2PhotoStorage(requests, Settings(), new Clock()).VerifyAsync(Guid.NewGuid(), Photo())).ToArray();
        try
        {
            await requests.Entered.Task.WaitAsync(TimeSpan.FromSeconds(5));
            using var caller = new CancellationTokenSource();
            var waiting = new R2PhotoStorage(requests, Settings(), new Clock()).VerifyAsync(Guid.NewGuid(), Photo(), caller.Token);
            caller.Cancel();
            Assert.Equal(caller.Token, (await Assert.ThrowsAnyAsync<OperationCanceledException>(() => waiting)).CancellationToken);
            Assert.Equal(3, requests.Calls); Assert.All(first, task => Assert.False(task.IsCompleted));
        }
        finally { requests.Release.TrySetResult(); await Task.WhenAll(first); }
        Assert.Equal(9, requests.Calls); Assert.Equal(3, requests.MaximumActive); Assert.Equal(0, requests.Active);
    }

    [Theory]
    [InlineData("bytes")] [InlineData("mime")] [InlineData("checksum")]
    public async Task CompletionRejectsEveryMetadataMismatchWithoutDownloadingObjects(string mismatch)
    {
        var variant = Photo()[0]; using var requests = new Requests(response: _ => Head(variant,
            mismatch == "bytes" ? variant.Bytes + 1 : null, mismatch == "mime" ? "image/png" : null, mismatch == "checksum" ? "invalid" : null));
        Assert.Equal(409, (await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(requests, Settings(), new Clock()).VerifyAsync(Asset, Photo()))).Status);
        Assert.Single(requests.Items);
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
        var error = await Assert.ThrowsAsync<ApiException>(() => storage.VerifyAsync(Asset, Photo()));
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
            var error = await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(requests, settings, new Clock()).VerifyAsync(Asset, Photo()));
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
        Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => storage.VerifyAsync(Guid.Empty, Photo()))).Status);
        Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => storage.DeleteAsync(Guid.Empty))).Status);
        Assert.Throws<ApiException>(() => storage.Urls(Guid.Empty)); Assert.Empty(requests.Items);
    }

    [Theory]
    [InlineData(400, 502)] [InlineData(401, 503)] [InlineData(403, 503)] [InlineData(429, 503)] [InlineData(500, 502)]
    public async Task ProviderFailuresAreSanitizedAndNeverExposeTheDestinationOrCredentials(int status, int expected)
    {
        using var requests = new Requests(_ => (HttpStatusCode)status);
        var error = await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(requests, Settings(), new Clock()).VerifyAsync(Asset, Photo()));
        Assert.Equal(expected, error.Status); Assert.Null(error.InnerException);
        Assert.DoesNotContain("cloudflarestorage", error.Message); Assert.DoesNotContain(Settings().AccessKeyId!, error.Message);
        Assert.DoesNotContain(Settings().SecretAccessKey!, error.Message); Assert.Single(requests.Items);
    }

    [Fact]
    public async Task TransportExceptionBodiesCannotEscapeAsInnerExceptions()
    {
        const string privateDetail = "http://private/ Authorization=SECRET";
        using var requests = new Requests(failure: new HttpRequestException(privateDetail));
        var error = await Assert.ThrowsAsync<ApiException>(() => new R2PhotoStorage(requests, Settings(), new Clock()).VerifyAsync(Asset, Photo()));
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
        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new R2PhotoStorage(requests, Settings(), new Clock()).VerifyAsync(Asset, Photo(), stop.Token));
        Assert.Equal(stop.Token, error.CancellationToken); Assert.Empty(requests.Items);
    }
}
