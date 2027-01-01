using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Primitives;
using MySqlConnector;
using Otthonra.Api;
using SkiaSharp;
using Xunit;

namespace Otthonra.Tests;

[Collection(HostedFixturePlanCollection.Name)]
public sealed class PropertyPhotoUploadConcurrencyTests
{
    private static PropertyImageSettings Settings() => new(true,
        "https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com", "photos-dev", "https://photos.example.test",
        "test-access-key-123456", "test-secret-key-1234567890");
    private static TaskCompletionSource Signal() => new(TaskCreationOptions.RunContinuationsAsynchronously);

    private sealed class NoOpRedactor : IPhotoContactRedactor
    {
        public void Redact(SKBitmap image, CancellationToken cancellationToken) => cancellationToken.ThrowIfCancellationRequested();
    }

    private sealed class Puts : HttpMessageHandler, IHttpClientFactory
    {
        private int calls;
        public int Calls => Volatile.Read(ref calls);
        public TaskCompletionSource Entered { get; } = Signal();
        public TaskCompletionSource Release { get; } = Signal();
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Put, request.Method);
            if (Interlocked.Increment(ref calls) == 3) Entered.TrySetResult();
            await Release.Task.WaitAsync(cancellationToken);
            return new(HttpStatusCode.OK);
        }
    }

    private sealed class HeldForm : IFormFeature
    {
        private readonly TaskCompletionSource<IFormCollection> result = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int reads;
        public int Reads => Volatile.Read(ref reads);
        public TaskCompletionSource Entered { get; } = Signal();
        public bool HasFormContentType => true;
        public IFormCollection? Form { get; set; }
        public IFormCollection ReadForm() => throw new InvalidOperationException("Only the asynchronous multipart path is expected.");
        public async Task<IFormCollection> ReadFormAsync(CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref reads); Entered.TrySetResult();
            return await result.Task.WaitAsync(cancellationToken);
        }
        public void Release(IFormCollection? form = null) => result.TrySetResult(form ?? new FormCollection(new Dictionary<string, StringValues>()));
    }

    private static WebApplication Application(Puts puts, string? connection = null)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production", ContentRootPath = AppContext.BaseDirectory });
        builder.Services.AddDbContext<AppDb>(options => options.UseMySql(connection ?? "Server=localhost;Database=model_only;User=test;Password=test",
            new MySqlServerVersion(new Version(8, 4, 0))));
        builder.Services.AddSingleton<TimeProvider>(TimeProvider.System);
        builder.Services.AddSingleton(new PropertyImageProcessor(new NoOpRedactor()));
        builder.Services.AddSingleton(new R2PhotoStorage(puts, Settings(), TimeProvider.System));
        var app = builder.Build(); app.MapGroup("/api").MapPropertyPhotos(); return app;
    }

    private static async Task<DefaultHttpContext> Upload(WebApplication app, HeldForm form, Guid? owner = null, CancellationToken cancellationToken = default)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var endpoint = ((IEndpointRouteBuilder)app).DataSources.SelectMany(source => source.Endpoints).OfType<RouteEndpoint>()
            .Single(endpoint => endpoint.RoutePattern.RawText == "/api/property-photos");
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider, RequestAborted = cancellationToken };
        context.Request.Method = "POST"; context.Request.Path = "/api/property-photos";
        context.Request.ContentType = "multipart/form-data; boundary=test";
        context.Features.Set<IFormFeature>(form);
        context.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, (owner ?? Guid.NewGuid()).ToString())], "Test"));
        context.Response.Body = new MemoryStream();
        await endpoint.RequestDelegate!(context);
        return context;
    }

    private static async Task Observe(Task task)
    {
        try { await task; }
        catch (ApiException) { }
        catch (OperationCanceledException) { }
    }

    [Fact]
    public async Task TwoRequestsEnterBeforeBodyReadsAndTheThirdIsRejectedWithoutReadingItsBody()
    {
        using var puts = new Puts(); await using var app = Application(puts);
        using var firstCaller = new CancellationTokenSource(); using var secondCaller = new CancellationTokenSource();
        var firstForm = new HeldForm(); var secondForm = new HeldForm(); var rejectedForm = new HeldForm(); rejectedForm.Release();
        var first = Upload(app, firstForm, cancellationToken: firstCaller.Token);
        var second = Upload(app, secondForm, cancellationToken: secondCaller.Token);
        try
        {
            await Task.WhenAll(firstForm.Entered.Task, secondForm.Entered.Task).WaitAsync(TimeSpan.FromSeconds(5));
            var rejected = await Assert.ThrowsAsync<ApiException>(() => Upload(app, rejectedForm));
            Assert.Equal(429, rejected.Status); Assert.Equal(0, rejectedForm.Reads);
            firstCaller.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => first);
            var replacement = new HeldForm(); replacement.Release();
            Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => Upload(app, replacement))).Status);
            Assert.Equal(1, replacement.Reads); Assert.False(second.IsCompleted); Assert.Equal(0, puts.Calls);
        }
        finally
        {
            firstCaller.Cancel(); secondCaller.Cancel(); firstForm.Release(); secondForm.Release();
            await Task.WhenAll(Observe(first), Observe(second));
        }
    }

    private static HeldForm FileForm(Guid requestId, byte[] bytes)
    {
        var files = new FormFileCollection { new FormFile(new MemoryStream(bytes, writable: false), 0, bytes.Length, "file", "scene.png")
            { Headers = new HeaderDictionary(), ContentType = "image/png" } };
        var form = new HeldForm();
        form.Release(new FormCollection(new Dictionary<string, StringValues> { ["requestId"] = requestId.ToString() }, files));
        return form;
    }

    [MySqlCachingSha2Fact]
    [Trait("Layer", "Database")]
    public async Task PendingDuplicateKeepsItsLeaseAndExactByteIdentityWhileTheFirstUploadWaitsForR2()
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__MySql")!;
        Assert.Equal("otthonra_ci", new MySqlConnectionStringBuilder(connection).Database);
        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(2)); var ct = deadline.Token;
        using var puts = new Puts(); await using var app = Application(puts, connection);
        await using var setup = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql(connection,
            new MySqlServerVersion(new Version(8, 4, 0))).Options);
        await setup.Database.EnsureCreatedAsync(ct);
        var owner = new User { Email = "photo-pipeline-" + Guid.NewGuid().ToString("N") + "@example.test", Name = "Teszt Anna" };
        setup.Users.Add(owner); await setup.SaveChangesAsync(ct);
        using var bitmap = new SKBitmap(24, 16); bitmap.Erase(SKColors.CornflowerBlue);
        using var image = SKImage.FromBitmap(bitmap); using var encoded = image.Encode(SKEncodedImageFormat.Png, 100);
        var bytes = encoded.ToArray(); var requestId = Guid.NewGuid();
        var pending = Upload(app, FileForm(requestId, bytes), owner.Id, ct);
        try
        {
            await puts.Entered.Task.WaitAsync(TimeSpan.FromSeconds(10), ct);
            var before = await setup.PropertyPhotoAssets.AsNoTracking().SingleAsync(asset => asset.OwnerId == owner.Id, ct);
            Assert.Equal("processing", before.Status); Assert.NotNull(before.LeaseId);
            Assert.Equal(Convert.ToHexString(SHA256.HashData(bytes)), before.Sha256);
            var duplicate = await Assert.ThrowsAsync<ApiException>(() => Upload(app, FileForm(requestId, bytes), owner.Id, ct));
            Assert.Equal(429, duplicate.Status); Assert.Equal(3, puts.Calls);
            var changed = bytes.ToArray(); changed[^1] ^= 1;
            var conflict = await Assert.ThrowsAsync<ApiException>(() => Upload(app, FileForm(requestId, changed), owner.Id, ct));
            Assert.Equal(409, conflict.Status); Assert.Equal(3, puts.Calls);
            var stillPending = await setup.PropertyPhotoAssets.AsNoTracking().SingleAsync(asset => asset.Id == before.Id, ct);
            Assert.Equal(before.LeaseId, stillPending.LeaseId); Assert.Equal(before.LeaseExpiresAt, stillPending.LeaseExpiresAt);
            puts.Release.TrySetResult(); await pending;
            var replay = await Upload(app, FileForm(requestId, bytes), owner.Id, ct);
            replay.Response.Body.Position = 0;
            using var receipt = await JsonDocument.ParseAsync(replay.Response.Body, cancellationToken: ct);
            Assert.Equal(before.Id, receipt.RootElement.GetProperty("id").GetGuid()); Assert.Equal(3, puts.Calls);
            var ready = await setup.PropertyPhotoAssets.AsNoTracking().SingleAsync(asset => asset.Id == before.Id, ct);
            Assert.Equal("ready", ready.Status); Assert.Null(ready.LeaseId); Assert.Null(ready.LeaseExpiresAt);
        }
        finally
        {
            puts.Release.TrySetResult(); await Observe(pending);
            await setup.PropertyPhotoAssets.Where(asset => asset.OwnerId == owner.Id).ExecuteDeleteAsync(ct);
            await setup.Users.Where(user => user.Id == owner.Id).ExecuteDeleteAsync(ct);
        }
    }
}
