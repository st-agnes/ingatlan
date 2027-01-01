using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Text.Json.Serialization;
using System.Xml;
using System.Xml.Linq;

namespace Otthonra.Api;

/// <summary>Server-only credentials. A missing/disabled configuration never enables local storage.</summary>
public sealed record PropertyImageSettings(bool Enabled = false, string? Endpoint = null, string? Bucket = null,
    string? PublicBaseUrl = null, [property: JsonIgnore] string? AccessKeyId = null, [property: JsonIgnore] string? SecretAccessKey = null)
{
    public static PropertyImageSettings From(IConfiguration configuration) => new(
        bool.TryParse(configuration["PropertyImages:Enabled"], out var enabled) && enabled,
        configuration["PropertyImages:Endpoint"]?.Trim().TrimEnd('/'), configuration["PropertyImages:Bucket"]?.Trim(),
        configuration["PropertyImages:PublicBaseUrl"]?.Trim().TrimEnd('/'), configuration["PropertyImages:AccessKeyId"]?.Trim(),
        configuration["PropertyImages:SecretAccessKey"]?.Trim());

    public void Validate()
    {
        if (!Enabled || !Uri.TryCreate(Endpoint, UriKind.Absolute, out var endpoint)
            || endpoint.Scheme != "https" || !endpoint.IsDefaultPort || endpoint.AbsolutePath != "/"
            || endpoint.Query.Length > 0 || endpoint.Fragment.Length > 0 || endpoint.UserInfo.Length > 0
            || !Regex.IsMatch(endpoint.Host, @"^[a-f0-9]{32}(?:\.eu)?\.r2\.cloudflarestorage\.com$", RegexOptions.CultureInvariant)
            || Bucket is null || !Regex.IsMatch(Bucket, @"^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$", RegexOptions.CultureInvariant)
            || PublicBaseUrl is null || PublicBaseUrl.Length > 512 || PublicBaseUrl.Any(c => c is < '!' or > '~')
            || !Uri.TryCreate(PublicBaseUrl, UriKind.Absolute, out var publicUrl)
            || publicUrl.Scheme != "https" || !publicUrl.IsDefaultPort || publicUrl.UserInfo.Length > 0
            || publicUrl.Query.Length > 0 || publicUrl.Fragment.Length > 0 || Uri.CheckHostName(publicUrl.Host) != UriHostNameType.Dns
            || publicUrl.Host == "localhost" || publicUrl.Host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase)
            || !Credential(AccessKeyId, 16, 128) || !Credential(SecretAccessKey, 16, 256))
            throw new ApiException(503, "A képfeltöltés még nincs megfelelően beállítva. Kérjük, próbáld később.");
    }
    private static bool Credential(string? value, int minimum, int maximum) => value is not null
        && value.Length >= minimum && value.Length <= maximum && value.All(c => c is >= '!' and <= '~');

    // Records normally print every property, including credentials. Never make that the default log representation.
    public override string ToString() => $"PropertyImageSettings {{ Enabled = {Enabled} }}";
}

public sealed record PhotoVariantUrls(string Gallery, string Thumbnail, string Preview);

/// <summary>Only sanitized derivatives are sent to the configured R2 bucket; object identities are opaque.</summary>
public sealed class R2PhotoStorage(IHttpClientFactory clients, PropertyImageSettings settings, TimeProvider clock)
{
    public const string HttpClientName = "property-r2-images";
    private static readonly string[] Variants = ["gallery.webp", "thumb.webp", "preview.jpg"];
    public static readonly TimeSpan UploadLifetime = TimeSpan.FromMinutes(5);
    private static readonly SemaphoreSlim HeadGate = new(3, 3);
    public void EnsureConfigured() => settings.Validate();
    public PhotoVariantUrls Urls(Guid assetId)
    {
        EnsureConfigured(); ValidateId(assetId);
        var root = settings.PublicBaseUrl!.TrimEnd('/') + "/" + Prefix(assetId);
        return new(root + Variants[0], root + Variants[1], root + Variants[2]);
    }
    /// <summary>Presigns only the immutable manifest: clients cannot change content type, checksum or overwrite an object.</summary>
    public PhotoUploadTarget[] Presign(Guid assetId, PhotoUploadVariant[] variants, DateTime expiresAt)
    {
        EnsureConfigured(); ValidateId(assetId);
        var now = clock.GetUtcNow();
        // SigV4 timestamps have whole-second precision. Round the absolute deadline down,
        // so a subsecond paid-slot expiry can never authorize a later write.
        var signedAt = new DateTime(now.UtcDateTime.Ticks - now.UtcDateTime.Ticks % TimeSpan.TicksPerSecond, DateTimeKind.Utc);
        var seconds = (int)Math.Floor((expiresAt - signedAt).TotalSeconds);
        if (seconds is < 1 or > 301) throw new ApiException(409, "A feltöltési engedély lejárt. Próbáld újra.");
        var stamp = now.UtcDateTime.ToString("yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture);
        var date = stamp[..8]; var scope = date + "/auto/s3/aws4_request";
        return variants.Select(variant => {
            var checksum = Convert.ToBase64String(Convert.FromHexString(variant.Sha256));
            const string signed = "content-length;content-type;host;if-none-match;x-amz-checksum-sha256";
            var parameters = new Dictionary<string, string> {
                ["X-Amz-Algorithm"] = "AWS4-HMAC-SHA256", ["X-Amz-Credential"] = settings.AccessKeyId + "/" + scope,
                ["X-Amz-Date"] = stamp, ["X-Amz-Expires"] = seconds.ToString(CultureInfo.InvariantCulture), ["X-Amz-SignedHeaders"] = signed
            };
            var query = string.Join('&', parameters.OrderBy(pair => pair.Key, StringComparer.Ordinal)
                .Select(pair => Uri.EscapeDataString(pair.Key) + "=" + Uri.EscapeDataString(pair.Value)));
            var uri = new Uri(settings.Endpoint!.TrimEnd('/') + "/" + settings.Bucket + "/" + Prefix(assetId) + variant.Name);
            var headers = $"content-length:{variant.Bytes.ToString(CultureInfo.InvariantCulture)}\ncontent-type:{variant.ContentType}\nhost:{uri.Host}\nif-none-match:*\nx-amz-checksum-sha256:{checksum}\n";
            var canonical = "PUT\n" + uri.AbsolutePath + "\n" + query + "\n" + headers + "\n" + signed + "\nUNSIGNED-PAYLOAD";
            var toSign = "AWS4-HMAC-SHA256\n" + stamp + "\n" + scope + "\n" + Hex(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));
            var key = Hmac(Encoding.UTF8.GetBytes("AWS4" + settings.SecretAccessKey), date);
            key = Hmac(Hmac(Hmac(key, "auto"), "s3"), "aws4_request");
            return new PhotoUploadTarget(variant.Name, uri.AbsoluteUri + "?" + query + "&X-Amz-Signature=" + Hex(Hmac(key, toSign)),
                new Dictionary<string, string> { ["Content-Type"] = variant.ContentType, ["If-None-Match"] = "*", ["x-amz-checksum-sha256"] = checksum });
        }).ToArray();
    }
    /// <summary>Verify bounded metadata only; no uploaded image body reaches the API.</summary>
    public async Task VerifyAsync(Guid assetId, PhotoUploadVariant[] variants, CancellationToken cancellationToken = default)
    {
        EnsureConfigured(); ValidateId(assetId);
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        budget.CancelAfter(TimeSpan.FromSeconds(45));
        try
        {
            foreach (var variant in variants)
            {
                await HeadGate.WaitAsync(budget.Token);
                try
                {
                    using var request = new HttpRequestMessage(HttpMethod.Head,
                        settings.Endpoint!.TrimEnd('/') + "/" + settings.Bucket + "/" + Prefix(assetId) + variant.Name);
                    request.Headers.TryAddWithoutValidation("x-amz-checksum-mode", "ENABLED");
                    Sign(request, [], clock.GetUtcNow());
                    using var response = await clients.CreateClient(HttpClientName).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, budget.Token);
                    if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests) throw Unavailable();
                    if (response.StatusCode == HttpStatusCode.NotFound) throw new ApiException(409, "A kép feltöltése még nem teljes. Próbáld újra.");
                    if (!response.IsSuccessStatusCode) throw Failure();
                    var checksum = response.Headers.TryGetValues("x-amz-checksum-sha256", out var values) ? values.SingleOrDefault() : null;
                    if (response.Content.Headers.ContentLength != variant.Bytes
                        || response.Content.Headers.ContentType?.MediaType != variant.ContentType
                        || checksum != Convert.ToBase64String(Convert.FromHexString(variant.Sha256)))
                        throw new ApiException(409, "A feltöltött kép nem egyezik az engedélyezett képpel. Válaszd ki újra.");
                }
                finally { HeadGate.Release(); }
            }
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { throw Unavailable(); }
        catch (OperationCanceledException) { throw new OperationCanceledException(cancellationToken); }
        catch (Exception error) when (error is HttpRequestException or IOException or InvalidOperationException) { throw Failure(); }
    }
    /// <summary>
    /// Deployment-only reading of an already owned gallery object. The caller
    /// supplies an opaque asset ID, never a URL, bucket, path or redirect target.
    /// </summary>
    public async Task<byte[]?> GetGalleryAsync(Guid assetId, CancellationToken cancellationToken = default)
    {
        EnsureConfigured(); ValidateId(assetId);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        using var request = new HttpRequestMessage(HttpMethod.Get,
            settings.Endpoint!.TrimEnd('/') + "/" + settings.Bucket + "/" + Prefix(assetId) + Variants[0]);
        Sign(request, [], clock.GetUtcNow());
        try
        {
            using var response = await clients.CreateClient(HttpClientName).SendAsync(request,
                HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if (response.StatusCode == HttpStatusCode.NotFound) return null;
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests)
                throw Unavailable();
            if (!response.IsSuccessStatusCode || response.Content.Headers.ContentLength > PropertyImageProcessor.MaximumFileBytes)
                throw Failure();
            await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
            using var bytes = new MemoryStream();
            var buffer = new byte[64 * 1024];
            while (true)
            {
                var read = await stream.ReadAsync(buffer, timeout.Token);
                if (read == 0) break;
                if (bytes.Length + read > PropertyImageProcessor.MaximumFileBytes) throw Failure();
                bytes.Write(buffer, 0, read);
            }
            return bytes.ToArray();
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { throw Unavailable(); }
        catch (OperationCanceledException) { throw new OperationCanceledException(cancellationToken); }
        catch (Exception error) when (error is HttpRequestException or IOException or InvalidOperationException)
        {
            throw Failure();
        }
    }
    public async Task DeleteAsync(Guid assetId, CancellationToken cancellationToken = default)
    {
        EnsureConfigured(); ValidateId(assetId);
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        budget.CancelAfter(TimeSpan.FromSeconds(45));
        ApiException? failure = null;
        foreach (var variant in Variants)
        {
            try { await SendAsync(HttpMethod.Delete, assetId, variant, null, null, budget.Token, cancellationToken); }
            catch (ApiException error) { failure ??= error; }
        }
        if (failure is not null) throw failure;
    }
    /// <summary>
    /// Awaited TEST-reset housekeeping, including objects whose old SQL receipt
    /// was already lost. Never enumerates outside the application's fixed prefix
    /// or deletes an unknown filename. A cutoff also protects post-reset uploads.
    /// </summary>
    public async Task DeleteTestDeploymentPhotosAsync(DeploymentSettings deployment, DateTime before,
        CancellationToken cancellationToken = default)
    {
        // A seed flag or an accidentally shared production bucket cannot grant
        // permission to sweep storage. The normal single-asset API is unchanged.
        if (!deployment.IsTest || deployment.Name != "test" || settings.Bucket?.EndsWith("-dev", StringComparison.Ordinal) != true
            || before.Kind != DateTimeKind.Utc)
            throw new InvalidOperationException("Disposable photo cleanup requires an explicit TEST deployment and a DEV bucket.");
        EnsureConfigured();
        string? continuation = null;
        var visited = new HashSet<string>(StringComparer.Ordinal);
        do
        {
            var parameters = new Dictionary<string, string> {
                ["list-type"] = "2", ["max-keys"] = "1000", ["prefix"] = "property-photos/", ["encoding-type"] = "url"
            };
            if (continuation is not null) parameters["continuation-token"] = continuation;
            var query = string.Join('&', parameters.OrderBy(pair => pair.Key, StringComparer.Ordinal)
                .Select(pair => Uri.EscapeDataString(pair.Key) + "=" + Uri.EscapeDataString(pair.Value)));
            var page = await StorageXmlAsync(HttpMethod.Get, query, null, cancellationToken);
            if (page.Name.LocalName != "ListBucketResult") throw Failure();
            var ns = page.Name.Namespace;
            var contents = page.Elements(ns + "Contents").ToArray();
            if (contents.Length > 1000) throw Failure();
            var keys = new List<string>(contents.Length);
            foreach (var item in contents)
            {
                var encoded = item.Element(ns + "Key")?.Value;
                var modified = item.Element(ns + "LastModified")?.Value;
                if (encoded is null || !DateTimeOffset.TryParse(modified, CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeUniversal, out var changed)) throw Failure();
                var key = Uri.UnescapeDataString(encoded);
                // R2 timestamps have second precision. Strictly earlier seconds
                // avoid classifying a fresh upload in the cutoff second as old.
                var cutoff = new DateTime(before.Ticks - before.Ticks % TimeSpan.TicksPerSecond, DateTimeKind.Utc);
                if (changed.UtcDateTime < cutoff && Regex.IsMatch(key,
                    @"\Aproperty-photos/[a-f0-9]{32}/(?:gallery\.webp|thumb\.webp|preview\.jpg)\z", RegexOptions.CultureInvariant))
                    keys.Add(key);
            }
            var truncated = page.Element(ns + "IsTruncated")?.Value;
            if (truncated is not ("true" or "false")) throw Failure();
            continuation = truncated == "true" ? page.Element(ns + "NextContinuationToken")?.Value : null;
            if (truncated == "true" && (string.IsNullOrEmpty(continuation) || continuation.Length > 4096 || !visited.Add(continuation)))
                throw Failure();
            if (keys.Count > 0)
            {
                XNamespace s3 = "http://s3.amazonaws.com/doc/2006-03-01/";
                var body = Encoding.UTF8.GetBytes(new XElement(s3 + "Delete", keys.Distinct(StringComparer.Ordinal)
                    .Select(key => new XElement(s3 + "Object", new XElement(s3 + "Key", key))),
                    new XElement(s3 + "Quiet", "true")).ToString(SaveOptions.DisableFormatting));
                var result = await StorageXmlAsync(HttpMethod.Post, "delete=", body, cancellationToken);
                // S3 can report per-key errors in an otherwise successful HTTP
                // 200. Leave the durable reset marker pending in that case.
                if (result.Name.LocalName != "DeleteResult" || result.Descendants().Any(element => element.Name.LocalName == "Error"))
                    throw Failure();
            }
        } while (continuation is not null);
    }
    private async Task<XElement> StorageXmlAsync(HttpMethod method, string query, byte[]? body, CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        using var request = new HttpRequestMessage(method, settings.Endpoint!.TrimEnd('/') + "/" + settings.Bucket + "?" + query);
        if (body is not null)
        {
            request.Content = new ByteArrayContent(body);
            request.Content.Headers.ContentType = new("application/xml");
            request.Content.Headers.ContentMD5 = MD5.HashData(body); // Required integrity header for the S3 DeleteObjects API.
        }
        Sign(request, body ?? [], clock.GetUtcNow());
        try
        {
            using var response = await clients.CreateClient(HttpClientName).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests)
                throw Unavailable();
            if (!response.IsSuccessStatusCode || response.Content.Headers.ContentLength > 4 * 1024 * 1024) throw Failure();
            await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
            using var bytes = new MemoryStream();
            var buffer = new byte[16 * 1024];
            while (true)
            {
                var read = await stream.ReadAsync(buffer, timeout.Token);
                if (read == 0) break;
                if (bytes.Length + read > 4 * 1024 * 1024) throw Failure();
                bytes.Write(buffer, 0, read);
            }
            bytes.Position = 0;
            using var xml = XmlReader.Create(bytes, new XmlReaderSettings { Async = true, DtdProcessing = DtdProcessing.Prohibit,
                XmlResolver = null, MaxCharactersInDocument = 4 * 1024 * 1024 });
            return (await XDocument.LoadAsync(xml, LoadOptions.None, timeout.Token)).Root ?? throw Failure();
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { throw Unavailable(); }
        catch (OperationCanceledException) { throw new OperationCanceledException(cancellationToken); }
        catch (Exception error) when (error is HttpRequestException or IOException or InvalidOperationException or XmlException or UriFormatException)
        {
            throw Failure();
        }
    }
    private static string Prefix(Guid id) => "property-photos/" + id.ToString("N") + "/";
    private static void ValidateId(Guid id)
    {
        if (id == Guid.Empty) throw new ApiException(400, "Érvénytelen képazonosító.");
    }
    private async Task SendAsync(HttpMethod method, Guid id, string variant, byte[]? body, string? contentType,
        CancellationToken budgetToken, CancellationToken callerToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(budgetToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        using var request = new HttpRequestMessage(method, settings.Endpoint!.TrimEnd('/') + "/" + settings.Bucket + "/" + Prefix(id) + variant);
        if (body is not null)
        {
            request.Content = new ByteArrayContent(body);
            request.Content.Headers.ContentType = new(contentType!);
            request.Headers.CacheControl = new() { Public = true, MaxAge = TimeSpan.FromDays(365) };
            request.Headers.TryAddWithoutValidation("Cache-Control", "immutable");
        }
        Sign(request, body ?? [], clock.GetUtcNow());
        try
        {
            using var response = await clients.CreateClient(HttpClientName).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if (response.IsSuccessStatusCode || method == HttpMethod.Delete && response.StatusCode == HttpStatusCode.NotFound) return;
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests)
                throw Unavailable();
            throw Failure();
        }
        catch (OperationCanceledException) when (!callerToken.IsCancellationRequested) { throw Unavailable(); }
        catch (OperationCanceledException) { throw new OperationCanceledException(callerToken); }
        catch (Exception error) when (error is HttpRequestException or IOException or InvalidOperationException)
        {
            // Neither provider response bodies nor transport exceptions (which may contain request/credential data) escape.
            throw Failure();
        }
    }
    private void Sign(HttpRequestMessage request, byte[] body, DateTimeOffset now)
    {
        var stamp = now.UtcDateTime.ToString("yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture);
        var date = stamp[..8]; var payloadHash = Hex(SHA256.HashData(body));
        var host = request.RequestUri!.Host;
        request.Headers.Host = host;
        request.Headers.TryAddWithoutValidation("x-amz-date", stamp);
        request.Headers.TryAddWithoutValidation("x-amz-content-sha256", payloadHash);
        var checksumMode = request.Headers.Contains("x-amz-checksum-mode");
        var signed = checksumMode ? "host;x-amz-checksum-mode;x-amz-content-sha256;x-amz-date" : "host;x-amz-content-sha256;x-amz-date";
        var headers = $"host:{host}\n" + (checksumMode ? "x-amz-checksum-mode:ENABLED\n" : "")
            + $"x-amz-content-sha256:{payloadHash}\nx-amz-date:{stamp}\n";
        // All query parameters are constructed and sorted by the storage client;
        // retaining their encoded representation is required for ListObjectsV2.
        var canonical = request.Method.Method + "\n" + request.RequestUri.AbsolutePath + "\n" + request.RequestUri.Query.TrimStart('?')
            + "\n" + headers + "\n" + signed + "\n" + payloadHash;
        var scope = date + "/auto/s3/aws4_request";
        var toSign = "AWS4-HMAC-SHA256\n" + stamp + "\n" + scope + "\n" + Hex(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));
        var key = Hmac(Encoding.UTF8.GetBytes("AWS4" + settings.SecretAccessKey), date);
        key = Hmac(key, "auto"); key = Hmac(key, "s3"); key = Hmac(key, "aws4_request");
        request.Headers.TryAddWithoutValidation("Authorization", "AWS4-HMAC-SHA256 Credential=" + settings.AccessKeyId + "/" + scope
            + ", SignedHeaders=" + signed + ", Signature=" + Hex(Hmac(key, toSign)));
    }
    private static byte[] Hmac(byte[] key, string value) => HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(value));
    private static string Hex(byte[] value) => Convert.ToHexString(value).ToLowerInvariant();
    private static ApiException Unavailable() => new(503, "A képtár átmenetileg nem érhető el. Kérjük, próbáld később.");
    private static ApiException Failure() => new(502, "A kép mentése vagy törlése nem sikerült. Kérjük, próbáld újra később.");
}
