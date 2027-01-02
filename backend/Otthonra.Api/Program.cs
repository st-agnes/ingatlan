using System.Data;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using System.Threading.RateLimiting;
using System.Runtime.InteropServices;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Otthonra.Api;

// The deployment job never constructs a web host, validates a JWT key, maps
// endpoints or starts hosted refund workers.
if (args.Contains("--initialize-database", StringComparer.Ordinal))
{
    var command = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings {
        Args = args.Where(value => value != "--initialize-database").ToArray(),
        EnvironmentName = Environment.GetEnvironmentVariable("DOTNET_ENVIRONMENT") ?? Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT")
    });
    using var cancellation = new CancellationTokenSource();
    ConsoleCancelEventHandler cancel = (_, e) => { e.Cancel = true; cancellation.Cancel(); };
    Console.CancelKeyPress += cancel;
    using var termination = OperatingSystem.IsWindows() ? null : PosixSignalRegistration.Create(PosixSignal.SIGTERM, context => { context.Cancel = true; cancellation.Cancel(); });
    try
    {
        var isDevelopment = command.Environment.IsDevelopment();
        var target = DeploymentSettings.From(command.Configuration, command.Environment.EnvironmentName);
        var settings = DatabaseDeploymentSettings.From(command.Configuration, target, isDevelopment)
            ?? throw new InvalidOperationException("The initialization command requires deployment initialization mode.");
        var sql = command.Configuration.GetConnectionString("MySql") ?? throw new InvalidOperationException("The initialization command requires a database connection.");
        command.Services.AddSingleton(TimeProvider.System);
        command.Services.AddPropertyPhotos(command.Configuration);
        using var initializationHost = command.Build();
        var imageSettings = initializationHost.Services.GetRequiredService<PropertyImageSettings>();
        await using var proxy = await DeploymentSqlProxy.StartAsync(command.Configuration, sql, cancellation.Token);
        await DatabaseDeployment.InitializeAsync(sql, settings, target, isDevelopment, cancellation.Token,
            preparePhotoFingerprints: async (db, ct) =>
            {
                if (imageSettings.Enabled && await PropertyPhotos.BackfillFingerprintsAsync(db,
                    initializationHost.Services.GetRequiredService<R2PhotoStorage>(),
                    initializationHost.Services.GetRequiredService<PropertyImageProcessor>(), ct))
                    await db.Set<PropertyDuplicateBackfill>().ExecuteDeleteAsync(ct);
            }, resetTestPhotos: imageSettings.Enabled
                ? (before, ct) => initializationHost.Services.GetRequiredService<R2PhotoStorage>().DeleteTestDeploymentPhotosAsync(target, before, ct)
                : null);
        Console.WriteLine("Database deployment initialization completed.");
    }
    catch (Exception error)
    {
        // Raw provider exceptions can contain server/account information. The
        // controlled job reports its phase/category without publishing secrets.
        Console.Error.WriteLine($"Database deployment initialization failed ({error.GetType().Name}).");
        Environment.ExitCode = 1;
    }
    finally { Console.CancelKeyPress -= cancel; }
    return;
}

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddPropertyPhotos(builder.Configuration);
var development = builder.Environment.IsDevelopment();
var deployment = DeploymentSettings.From(builder.Configuration, builder.Environment.EnvironmentName);
var connection = builder.Configuration.GetConnectionString("MySql") ?? (development ? "Server=localhost;Port=3306;Database=otthonra;User=otthonra;Password=local-only-change-me" : throw new InvalidOperationException("ConnectionStrings__MySql is required."));
var databaseDeployment = DatabaseDeploymentSettings.From(builder.Configuration, deployment, development);
DatabaseInitializationReceipt? initializationReceipt = null;
if (databaseDeployment is not null)
{
    var revision = builder.Configuration["K_REVISION"];
    if (!string.IsNullOrEmpty(revision) && revision != databaseDeployment.DeploymentId)
        throw new InvalidOperationException("The serving revision differs from its initialized database deployment identity.");
    initializationReceipt = await DatabaseDeployment.VerifyAsync(connection, databaseDeployment);
}
var signingKey = builder.Configuration["Jwt:Key"] ?? (development ? "otthonra-development-only-signing-key-change-before-production" : "");
if (signingKey.Length < 32 || (!development && signingKey.Contains("development-only"))) throw new InvalidOperationException("Jwt__Key must be a private random key of at least 32 characters.");
const string issuer = "otthonra-api";
builder.Services.AddTransactionalEmail(builder.Configuration, deployment, development, signingKey);
builder.Services.AddDbContext<AppDb>(o => o.UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))));
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o => { o.Events = new JwtBearerEvents { OnTokenValidated = AccountEmail.ValidateSessionAsync }; o.TokenValidationParameters = new TokenValidationParameters
{
    ValidateIssuerSigningKey = true, IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(signingKey)),
    ValidateIssuer = true, ValidIssuer = issuer, ValidateAudience = true, ValidAudience = "otthonra-clients", ValidateLifetime = true, ClockSkew = TimeSpan.FromSeconds(30)
}; });
builder.Services.AddAuthorization(options => {
    options.DefaultPolicy = new Microsoft.AspNetCore.Authorization.AuthorizationPolicyBuilder().RequireAuthenticatedUser()
        .RequireClaim("server_email_verified", "true").RequireAssertion(context => context.User.FindFirstValue("scope") != "email-verification").Build();
    options.AddPolicy("EmailChallenge", policy => policy.RequireAuthenticatedUser());
});
builder.Services.AddApiResponseCompression();
builder.Services.AddLikeRefunds(builder.Configuration);
builder.Services.AddTestEmailScenarios(builder.Configuration, deployment, development, databaseDeployment);
builder.Services.AddSellerFeedback();
builder.Services.AddPublicLanding(builder.Configuration);
builder.Services.AddSingleton(SeoSettings.From(builder.Configuration, deployment));
builder.Services.AddPublicSitemaps();
builder.Services.AddPropertyGeocoding(builder.Configuration, builder.Environment);
// Bulk integration flows use an explicitly enabled, reserved-address synthetic
// provider. Real Google writes retain their independent, lower request budget.
var propertyWriteLimit = builder.Configuration.GetValue<bool>("Geocoding:EnableTestGeocoder")
    && (development || deployment.IsTest) ? 120 : 30;
builder.Services.AddHttpClient("stripe", c => c.Timeout = TimeSpan.FromSeconds(20));
var origins = builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? [];
builder.Services.AddCors(o => o.AddDefaultPolicy(p => { if (origins.Length > 0) p.WithOrigins(origins).AllowAnyHeader().AllowAnyMethod(); else if (development) p.WithOrigins("http://localhost:8080", "http://localhost:5173").AllowAnyHeader().AllowAnyMethod(); }));
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddPolicy("email-code", context => RateLimitPartition.GetFixedWindowLimiter(context.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    o.AddPolicy("auth", context => RateLimitPartition.GetFixedWindowLimiter(context.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    o.AddPolicy("property-location", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = propertyWriteLimit, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    o.AddPolicy("property-write", context => RateLimitPartition.GetFixedWindowLimiter(
        context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = propertyWriteLimit, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    o.AddPolicy("photo-upload", context => RateLimitPartition.GetFixedWindowLimiter(
        context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 240, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
});
var app = builder.Build();
app.Use(async (context, next) =>
{
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["Cache-Control"] = "no-store";
    // API, private and error responses are never search documents. Only the
    // explicitly enabled production public-HTML endpoints override this default.
    context.Response.Headers["X-Robots-Tag"] = PublicSeo.ExcludedRobots;
    try { await next(); }
    catch (ApiException e) { context.Response.StatusCode = e.Status; if (e.Code is null) await context.Response.WriteAsJsonAsync(new { message = e.Message }); else await context.Response.WriteAsJsonAsync(new { message = e.Message, code = e.Code }); }
    catch (DbUpdateException e) { app.Logger.LogWarning(e, "Database write rejected"); context.Response.StatusCode = 409; await context.Response.WriteAsJsonAsync(new { message = "Az adat közben megváltozott, vagy már létezik. Frissítsd az oldalt, és próbáld újra." }); }
});
app.UseCors();
app.UseWhen(ApiResponseCompression.IsEligible, branch => branch.UseResponseCompression());
app.UseAuthentication();
app.UseRateLimiter();
app.UseAuthorization();

// Initialize schemas explicitly. Disposable fixtures require both a test deployment and its separate opt-in flag.
string? testDataVersion = initializationReceipt?.TestDataVersion;
if (databaseDeployment is null && builder.Configuration.GetValue<bool>("Database:Initialize"))
{
    await using var scope = app.Services.CreateAsyncScope();
    var db = scope.ServiceProvider.GetRequiredService<AppDb>();
    db.SuppressEmailCapture = true;
    await db.Database.EnsureCreatedAsync();
    await MatchingGeography.EnsureSchemaAsync(db);
    await SchemaUpgrade.ApplyAsync(db, discardUnlocatedProperties: deployment.IsTest && builder.Configuration.GetValue<bool>("Database:SeedTestFixtures"),
        repairSyntheticPropertyAttributes: deployment.IsTest && builder.Configuration.GetValue<bool>("Database:SeedTestFixtures")
            || development && builder.Configuration.GetValue<bool>("Database:SeedDemo"),
        repairSyntheticSearchRooms: deployment.IsTest && builder.Configuration.GetValue<bool>("Database:SeedTestFixtures")
            || development && builder.Configuration.GetValue<bool>("Database:SeedDemo"));
    await NeighborhoodData.InitializeAsync(db);
    await MatchingGeography.InitializeAsync(db);
    await StreetData.InitializeAsync(db);
    if (deployment.IsTest && builder.Configuration.GetValue<bool>("Database:SeedTestFixtures"))
    {
        await TestDataSeed.RunAsync(db, deployment, builder.Configuration["K_REVISION"], resetPhotos:
            app.Services.GetRequiredService<PropertyImageSettings>().Enabled
                ? (before, ct) => app.Services.GetRequiredService<R2PhotoStorage>().DeleteTestDeploymentPhotosAsync(deployment, before, ct)
                : null);
        testDataVersion = TestDataSeed.CatalogVersion;
    }
    else if (development && builder.Configuration.GetValue<bool>("Database:SeedDemo")) await Seed.Run(db);
    // Disposable local/CI resets clear mapped rows, including the publication clock.
    await DiscoveryAlerts.EnsureSchemaAsync(db);
    if (deployment.IsTest && builder.Configuration.GetValue<bool>("Database:SeedTestFixtures"))
        await TestEmailScenarios.EnsureSchemaAsync(db);
    await ActivityNotificationBackfill.RunAsync(db, deployment.IsTest ? builder.Configuration["K_REVISION"] ?? TestDataSeed.CatalogVersion : "existing");
    if (app.Services.GetRequiredService<PropertyImageSettings>().Enabled && await PropertyPhotos.BackfillFingerprintsAsync(db,
        app.Services.GetRequiredService<R2PhotoStorage>(), app.Services.GetRequiredService<PropertyImageProcessor>()))
        await db.Set<PropertyDuplicateBackfill>().ExecuteDeleteAsync();
    await PropertyDuplicates.BackfillAsync(db, DateTime.UtcNow);
}
app.MapLikeRefunds();
app.MapTestEmailScenarios();
app.MapPublicLanding();
app.MapPublicListings();
app.MapPublicSeoListings();
app.MapPublicSitemaps();
app.MapListingContextEndpoints();
app.MapListingProfileOptionsEndpoints();
app.MapGet("/api/locations", (string? q, int? limit, string? kind) => Results.Ok(new { items = LocationCatalog.Search(q, limit ?? 8, kind) }));
app.MapGet("/api/streets", (string? q, int? limit, string? locationId) => Results.Ok(new {
    items = StreetCatalog.Search(q, limit ?? 12, locationId).Select(LocationCatalog.FromStreet)
}));
app.MapPost("/api/property-address/validate", async (PropertyAddressInput input, AppDb db, IPropertyGeocoder geocoder,
    PropertyAddressVerification verification, ClaimsPrincipal principal, CancellationToken cancellationToken) =>
{
    var verifiedOwner = principal.FindFirstValue("server_email_verified") == "true" && principal.FindFirstValue("scope") != "email-verification"
        && Guid.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var ownerId) ? (Guid?)ownerId : null;
    return Results.Ok(await PropertyAddressValidation.ValidateAsync(input, db, geocoder, verification, verifiedOwner, cancellationToken));
}).RequireRateLimiting("property-location");
app.MapGet("/api/health", async Task<IResult> (CancellationToken cancellationToken) =>
{
    try
    {
        var receipt = databaseDeployment is null ? null : await DatabaseDeployment.VerifyAsync(connection, databaseDeployment, cancellationToken);
        if (databaseDeployment is null && !await DatabaseDeployment.CanConnectAsync(connection, cancellationToken))
            return Results.Json(new { status = "database-unavailable", deployment = deployment.Name }, statusCode: 503);
        return Results.Ok(new { status = "ready", deployment = deployment.Name, testCreditsEnabled = deployment.AllowDemoTopup,
            testDataVersion = receipt?.TestDataVersion ?? testDataVersion, initializationDeploymentId = receipt?.DeploymentId,
            neighborhoodCount = NeighborhoodCatalog.ExpectedCount, neighborhoodDatasetVersion = NeighborhoodCatalog.ExpectedSourceSha256,
            streetCount = StreetCatalog.ExpectedCount, streetDatasetVersion = StreetCatalog.ExpectedDatasetVersion });
    }
    catch (InvalidOperationException)
    {
        return Results.Json(new { status = "initialization-unavailable", deployment = deployment.Name }, statusCode: 503);
    }
});

object Session(User user) => app.Services.GetRequiredService<AccountSessions>().Create(user, app.Services.GetRequiredService<EmailSettings>());
var auth = app.MapGroup("/api/auth").RequireRateLimiting("auth");
auth.MapPost("/register", async (RegisterInput input, AppDb db, EmailSettings settings, EmailSecrets secrets, EmailDeliveryService delivery, CancellationToken ct) =>
{
    Rules.Password(input.Password);
    var phone = Rules.Phone(input.Phone);
    var names = UserNames.Input(input.FirstName, input.LastName, input.Name);
    var email = Rules.Email(input.Email);
    AccountEmail.ValidateNewAddress(email);
    if (await db.Users.AnyAsync(x => x.Email == email)) throw new ApiException(409, "Ezzel az e-mail-címmel már létezik fiók.");
    var user = new User { PhotoWalletEnabled = false, FirstName = names.FirstName, LastName = names.LastName, Email = email, Phone = phone, PasswordHash = Passwords.Hash(input.Password), AccountType = AccountTypes.RegistrationType(input.AccountType) };
    await using var transaction = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, ct);
    db.Users.Add(user); await AccountEmail.QueueAsync(db, user, AccountEmail.VerificationPurpose, settings, secrets, DateTime.UtcNow, ct);
    await db.SaveChangesAsync(ct); await transaction.CommitAsync(ct);
    await delivery.RunAsync(ct, user.Id); return Results.Ok(Session(user));
});
auth.MapPost("/login", async (LoginInput input, AppDb db, EmailSettings settings, EmailSecrets secrets, EmailDeliveryService delivery, CancellationToken ct) =>
{
    var email = Rules.Email(input.Email);
    if (input.Password is null || input.Password.Length > 128) throw new ApiException(401, "Hibás e-mail-cím vagy jelszó.");
    var user = await db.Users.SingleOrDefaultAsync(x => x.Email == email);
    if (user is null || !Passwords.Verify(input.Password, user.PasswordHash)) throw new ApiException(401, "Hibás e-mail-cím vagy jelszó.");
    if (user.EmailVerifiedAt is null)
    {
        await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, ct);
        user = await AccountEmail.LockUserAsync(db, user.Id, ct);
        if (!Passwords.Verify(input.Password, user.PasswordHash)) throw new ApiException(401, "Hibás e-mail-cím vagy jelszó.");
        await AccountEmail.QueueAsync(db, user, AccountEmail.VerificationPurpose, settings, secrets, DateTime.UtcNow, ct);
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct); await delivery.RunAsync(ct, user.Id);
    }
    return Results.Ok(Session(user));
});
var api = app.MapGroup("/api").RequireAuthorization();
app.MapAccountEmail(auth, api);
api.MapNotifications();
api.MapDiscoveryAlertEndpoints();
// Explicitly opted-in disposable integration checks; absent from normal TEST and production deployments.
if (deployment.IsTest && builder.Configuration.GetValue<bool>("Tests:EnableDiscoveryChecks"))
    api.MapPost("/test/activity/discovery-alerts/run", async (DiscoveryAlertService alerts, CancellationToken ct) =>
        Results.Ok(new { emitted = await alerts.RunAsync(ct) }));
api.MapPropertyPhotos();
PhotoPurchases.Map(api);
api.MapSellerFeedback();
if (deployment.IsTest && builder.Configuration.GetValue<bool>("Database:SeedTestFixtures")) api.MapFeedbackTestScenario();
api.MapGet("/me", async (AppDb db, ClaimsPrincipal principal, LikeRefundService refunds, TimeProvider clock, CancellationToken cancellationToken) =>
{
    var userId = principal.UserId();
    await refunds.RunAsync(userId, cancellationToken);
    await PropertyPhotoTerms.ProcessDueAsync(db, clock.GetUtcNow().UtcDateTime, userId, cancellationToken);
    var user = await CurrentUser(db, principal);
    var unreadNotificationCount = await db.UserNotifications.CountAsync(item => item.UserId == userId && item.ReadAt == null, cancellationToken);
    var newNotificationCount = await NotificationVisits.Since(db.UserNotifications.AsNoTracking(), userId, user.NotificationLastVisitAt).CountAsync(cancellationToken);
    var profileActivity = await ProfileActivity.GetAsync(db, userId, cancellationToken);
    var pendingIncomingLikeCount = profileActivity.FirstOrDefault(profile => profile.Kind == user.ActiveKind && profile.Id == user.ActiveEntityId)?.PendingIncomingLikeCount ?? 0;
    return Results.Ok(Dto.Profile(user, unreadNotificationCount, newNotificationCount, pendingIncomingLikeCount, profileActivity));
});
api.MapPut("/me", async (ProfileInput input, AppDb db, ClaimsPrincipal principal, EmailSettings settings, EmailSecrets secrets, EmailDeliveryService delivery, CancellationToken ct) =>
{
    await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, ct);
    var user = await AccountEmail.LockUserAsync(db, principal.UserId(), ct); var email = Rules.Email(input.Email); var phone = Rules.Phone(input.Phone);
    if (await db.Users.AnyAsync(x => x.Id != user.Id && x.Email == email)) throw new ApiException(409, "Ez az e-mail-cím már foglalt.");
    UserNames.Apply(user, UserNames.Input(input.FirstName, input.LastName, input.Name));
    var changed = user.Email != email;
    if (changed) AccountEmail.ValidateNewAddress(email);
    user.Email = email; user.Phone = phone;
    if (changed)
    {
        user.EmailVerifiedAt = null; await AccountEmail.InvalidateAsync(db, user.Id, DateTime.UtcNow, ct);
        await AccountEmail.QueueAsync(db, user, AccountEmail.VerificationPurpose, settings, secrets, DateTime.UtcNow, ct);
    }
    await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
    if (changed) await delivery.RunAsync(ct, user.Id);
    return Results.Ok(Dto.Profile(user));
});
api.MapGet("/me/entities", async (bool? includeDecisions, AppDb db, ClaimsPrincipal principal, LikeRefundService refunds, CancellationToken cancellationToken) =>
{
    var decisionsIncluded = includeDecisions is not false;
    // Lean workspace reads accompany /me, which owns balance/refund catch-up.
    // Standalone/default history reads retain their existing durable catch-up.
    if (decisionsIncluded) await refunds.RunAsync(principal.UserId(), cancellationToken);
    var user = await CurrentUser(db, principal);
    var properties = await db.Properties.AsNoTracking().Where(x => x.OwnerId == user.Id && !x.Archived).OrderByDescending(x => x.CreatedAt).ToListAsync();
    var searches = await db.SearchRequests.AsNoTracking().Where(x => x.OwnerId == user.Id && !x.Archived).OrderByDescending(x => x.CreatedAt).ToListAsync();
    object[] decisions = [];
    if (decisionsIncluded)
    {
        var decisionRows = await (from d in db.Decisions.AsNoTracking()
            join p in db.Properties.AsNoTracking() on d.PropertyId equals p.Id
            join s in db.SearchRequests.AsNoTracking() on d.SearchRequestId equals s.Id
            where d.ActorUserId == user.Id
            orderby d.CreatedAt descending
            select new { Decision = d, Property = p, Search = s }).ToListAsync(cancellationToken);
        var ownerProfiles = await OwnerProfiles(db, decisionRows.SelectMany(row => new[] { row.Property.OwnerId, row.Search.OwnerId }));
        decisions = decisionRows.Select(row => (object)new {
            row.Decision.Id, row.Decision.ActorKind,
            actorId = row.Decision.ActorKind == "property" ? row.Decision.PropertyId : row.Decision.SearchRequestId,
            row.Decision.PropertyId, searchId = row.Decision.SearchRequestId, row.Decision.SearchRequestId,
            row.Decision.Liked, row.Decision.Charged, row.Decision.RefundedAt, row.Decision.CreatedAt,
            property = Dto.Property(row.Property, ownerAccountType: ownerProfiles[row.Property.OwnerId].AccountType, ownerGivenName: ownerProfiles[row.Property.OwnerId].FirstName), search = Dto.Search(row.Search, ownerProfiles[row.Search.OwnerId].AccountType, ownerGivenName: ownerProfiles[row.Search.OwnerId].FirstName, own: row.Search.OwnerId == user.Id)
        }).ToArray();
    }
    var reports = await db.UserReports.AsNoTracking().Where(report => report.ReporterId == user.Id)
        .Select(report => new { report.ReportedUserId, report.EntityKind, report.EntityId, report.Reason }).ToListAsync(cancellationToken);
    var reportedOwnerIds = reports.Select(report => report.ReportedUserId).Distinct().ToArray();
    var reportedEntities = reports.Select(report => new { report.EntityKind, report.EntityId, report.Reason }).ToArray();
    var discoveryAlerts = await DiscoveryAlerts.SnapshotEnabledAsync(db, user.Id, properties.Select(item => item.Id).ToArray(), searches.Select(item => item.Id).ToArray(), cancellationToken);
    return Results.Ok(new { properties = properties.Select(p => Dto.Property(p, true, user.AccountType, ownerGivenName: user.FirstName, discoveryAlertsEnabled: discoveryAlerts.Contains(("property", p.Id)))), searchRequests = searches.Select(s => Dto.Search(s, user.AccountType, own: true, ownerGivenName: user.FirstName, discoveryAlertsEnabled: discoveryAlerts.Contains(("search", s.Id)))), decisions, decisionsIncluded, reportedOwnerIds, reportedEntities, active = user.ActiveKind is null ? null : new { kind = user.ActiveKind, id = user.ActiveEntityId } });
});
api.MapPut("/me/active", async (ActiveInput input, AppDb db, ClaimsPrincipal principal) =>
{
    var user = await CurrentUser(db, principal); var kind = input.Kind?.ToLowerInvariant();
    var owned = kind == "property" ? await db.Properties.AnyAsync(x => x.Id == input.Id && x.OwnerId == user.Id && !x.Archived) : kind == "search" && await db.SearchRequests.AnyAsync(x => x.Id == input.Id && x.OwnerId == user.Id && !x.Archived);
    if (!owned) throw new ApiException(404, "Az entitás nem található vagy nem aktiválható.");
    user.ActiveKind = kind; user.ActiveEntityId = input.Id; await db.SaveChangesAsync(); return Results.Ok(new { kind, id = input.Id });
});
api.MapGet("/properties", async (AppDb db, ClaimsPrincipal principal) => { var user = await CurrentUser(db, principal); var items = await db.Properties.AsNoTracking().Where(x => x.OwnerId == user.Id && !x.Archived).ToListAsync(); return Results.Ok(items.Select(p => Dto.Property(p, true, user.AccountType, ownerGivenName: user.FirstName))); });
// Legacy browser saves may have lost the creation response. Wait behind the
// original owner's transaction before authoritatively returning its receipt.
api.MapGet("/properties/creation-receipts/{requestId:guid}", async Task<IResult> (Guid requestId, AppDb db, ClaimsPrincipal principal, CancellationToken cancellationToken) =>
{
    EntityCreation.ValidateRequestId(requestId);
    await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
    var owner = (await ActivityNotifications.LockUsersAsync(db, [principal.UserId()], cancellationToken)).SingleOrDefault()
        ?? throw new ApiException(401, "A fiók nem található.");
    var previous = await db.Properties.AsNoTracking().SingleOrDefaultAsync(property => property.OwnerId == owner.Id
        && property.CreationRequestId == requestId, cancellationToken);
    await tx.CommitAsync(cancellationToken);
    return previous is null ? Results.NotFound(new { message = "A létrehozott ingatlan nem található." })
        : Results.Ok(Dto.Property(previous, true, owner.AccountType, ownerGivenName: owner.FirstName));
});
api.MapPost("/properties", async (PropertyInput input, AppDb db, ClaimsPrincipal principal, PropertyGeocodingService geocoding, TimeProvider clock, CancellationToken cancellationToken) =>
{
    await using var creation = await EntityCreation.BeginAsync(db, principal.UserId(), input, cancellationToken);
    var owner = creation.Owner;
    if (creation.RequestId.HasValue)
    {
        // Archived rows retain the receipt: replaying an old browser draft must
        // never recreate a profile its owner already archived.
        var previous = await db.Properties.SingleOrDefaultAsync(record => record.OwnerId == owner.Id
            && record.CreationRequestId == creation.RequestId, cancellationToken);
        if (previous is not null)
        {
            EntityCreation.VerifyPropertyReplay(previous, input, creation.RequestHash);
            await creation.CommitAsync(cancellationToken);
            return Results.Ok(Dto.Property(previous, true, owner.AccountType, ownerGivenName: owner.FirstName));
        }
    }
    var p = new Property { OwnerId = owner.Id, CreationRequestId = creation.RequestId, CreationRequestHash = creation.RequestHash, CreationRequestHashVersion = 2 };
    Rules.Apply(p, input);
    if (p.NoPostalAddress) await PropertyMapLocation.ValidateTownAsync(db, p.LocationId, p.Latitude, p.Longitude, cancellationToken);
    await geocoding.UpdateVerifiedAsync(p, input.AddressValidation, input.CreationRequestId, cancellationToken);
    await AssignNeighborhoods(db, p, cancellationToken);
    await PropertyDuplicates.AcquireAsync(db, cancellationToken);
    db.Properties.Add(p);
    var now = clock.GetUtcNow().UtcDateTime;
    await PropertyPhotos.BindAsync(db, p, input, owner, app.Services.GetRequiredService<PropertyImageSettings>(), now, cancellationToken);
    await PhotoPurchases.ReserveAsync(db, p, owner, input.PhotoCapacity, input.PhotoPurchaseCredits, creation.RequestId ?? Guid.NewGuid(), now, cancellationToken);
    await db.SaveChangesAsync(cancellationToken);
    await PropertyDuplicates.DetectAsync(db, p, now, cancellationToken);
    await creation.CommitAsync(cancellationToken);
    return Results.Created($"/api/properties/{p.Id}", Dto.Property(p, true, owner.AccountType, ownerGivenName: owner.FirstName));
}).RequireRateLimiting("property-write");
api.MapPut("/properties/{id:guid}", async (Guid id, PropertyInput input, AppDb db, ClaimsPrincipal principal, PropertyGeocodingService geocoding, TimeProvider clock, CancellationToken cancellationToken) =>
{
    var uid = principal.UserId();
    var previous = await db.Properties.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id && x.OwnerId == uid && !x.Archived, cancellationToken) ?? throw new ApiException(404, "Az ingatlan nem található.");
    var proposed = new Property();
    db.Entry(proposed).CurrentValues.SetValues(previous);
    Rules.Apply(proposed, input);
    // Refuse an already exhausted allowance before a potentially billed geocoding call.
    // This is only a preflight: the authoritative check follows under the row locks.
    await PropertyParameterEdits.AssertAvailableAsync(db, previous, proposed, clock.GetUtcNow().UtcDateTime, cancellationToken);
    if (proposed.NoPostalAddress) await PropertyMapLocation.ValidateTownAsync(db, proposed.LocationId, proposed.Latitude, proposed.Longitude, cancellationToken);
    await geocoding.UpdateVerifiedAsync(proposed, input.AddressValidation, null, cancellationToken);
    await AssignNeighborhoods(db, proposed, cancellationToken);
    await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
    var owner = (await ActivityNotifications.LockUsersAsync(db, [uid], cancellationToken)).Single();
    await PropertyDuplicates.AcquireAsync(db, cancellationToken);
    var p = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id` = {id} FOR UPDATE").ToListAsync(cancellationToken))
        .SingleOrDefault(row => row.OwnerId == uid && !row.Archived) ?? throw new ApiException(404, "Az ingatlan nem található.");
    var now = clock.GetUtcNow().UtcDateTime;
    proposed.Paused = p.Paused; // A stale ordinary editor cannot resume a concurrently paused listing.
    if (proposed.Archived) await ListingPause.RejectPendingAsync(db, uid, "property", id, now, cancellationToken);
    var materialChange = await PropertyParameterEdits.EnforceAndRecordAsync(db, p, proposed, now, cancellationToken);
    var photosChanged = !Dto.Strings(p.ImagesJson).Order(StringComparer.Ordinal)
        .SequenceEqual(Dto.Strings(proposed.ImagesJson).Order(StringComparer.Ordinal));
    var photoTerms = p.PhotoSlotsJson;
    var photoWorkAt = p.PhotoWorkAt;
    var createdAt = p.CreatedAt;
    var creationRequestId = p.CreationRequestId;
    var creationRequestHash = p.CreationRequestHash;
    var creationRequestHashVersion = p.CreationRequestHashVersion;
    var publicListingKey = p.PublicListingKey;
    db.Entry(p).CurrentValues.SetValues(proposed);
    p.NeighborhoodIdsJson = proposed.NeighborhoodIdsJson;
    p.PhotoSlotsJson = photoTerms;
    p.PhotoWorkAt = photoWorkAt;
    p.CreatedAt = createdAt;
    p.CreationRequestId = creationRequestId;
    p.CreationRequestHash = creationRequestHash;
    p.CreationRequestHashVersion = creationRequestHashVersion;
    p.PublicListingKey = publicListingKey;
    await PropertyPhotos.BindAsync(db, p, input, owner, app.Services.GetRequiredService<PropertyImageSettings>(), now, cancellationToken);
    await PhotoPurchases.ReserveAsync(db, p, owner, input.PhotoCapacity, input.PhotoPurchaseCredits, Guid.NewGuid(), now, cancellationToken);
    // Address, coordinates and memberships are one value, even when a concurrent
    // editor changed the row while this request was waiting on the provider.
    foreach (var field in new[] { nameof(Property.NoPostalAddress), nameof(Property.StreetId), nameof(Property.HouseNumber), nameof(Property.PostalCode),
        nameof(Property.City), nameof(Property.District), nameof(Property.LocationId), nameof(Property.Address),
        nameof(Property.Position), nameof(Property.GeocodedAt), nameof(Property.GeocodingProvider),
        nameof(Property.GeocodingPlaceId), nameof(Property.GeocodingQuality), nameof(Property.GeocodingAddressKey) }) db.Entry(p).Property(field).IsModified = true;
    await ClearArchivedActive(db, uid, p.Id, p.Archived); await db.SaveChangesAsync(cancellationToken);
    if (materialChange || photosChanged) await PropertyDuplicates.DetectAsync(db, p, now, cancellationToken);
    await transaction.CommitAsync(cancellationToken);
    return Results.Ok(Dto.Property(p, true, owner.AccountType, ownerGivenName: owner.FirstName));
}).RequireRateLimiting("property-write");
// A resumed upload must not replay old property parameters over newer edits.
api.MapPut("/properties/{id:guid}/photos", async (Guid id, PropertyPhotoAttachmentInput input, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken cancellationToken) =>
{
    if (input.Images is null) throw new ApiException(400, "Add meg a fényképek listáját.");
    var images = Rules.ValidateImages(input.Images);var uid = principal.UserId();
    await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
    var owner = (await ActivityNotifications.LockUsersAsync(db, [uid], cancellationToken)).Single();
    await PropertyDuplicates.AcquireAsync(db, cancellationToken);
    var property = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id`={id} FOR UPDATE").ToListAsync(cancellationToken))
        .SingleOrDefault(p => p.OwnerId == uid && !p.Archived) ?? throw new ApiException(404, "Az ingatlan nem található.");
    var changed = !Dto.Strings(property.ImagesJson).Order(StringComparer.Ordinal).SequenceEqual(Dto.Strings(images).Order(StringComparer.Ordinal));
    property.ImagesJson = images;var now = clock.GetUtcNow().UtcDateTime;
    await PropertyPhotos.BindImagesAsync(db, property, owner, app.Services.GetRequiredService<PropertyImageSettings>(), now, cancellationToken);
    await db.SaveChangesAsync(cancellationToken);
    if (changed) await PropertyDuplicates.DetectAsync(db, property, now, cancellationToken);
    await tx.CommitAsync(cancellationToken);
    return Results.Ok(Dto.Property(property, true, owner.AccountType, ownerGivenName: owner.FirstName));
}).RequireRateLimiting("property-write");
api.MapDelete("/properties/{id:guid}", async (Guid id, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken ct) =>
{
    await ListingPause.ChangeAsync(db, principal.UserId(), "property", id, false, true, clock.GetUtcNow().UtcDateTime, ct);
    return Results.NoContent();
});
api.MapGet("/searches", async (AppDb db, ClaimsPrincipal principal) => { var user = await CurrentUser(db, principal); var items = await db.SearchRequests.AsNoTracking().Where(x => x.OwnerId == user.Id && !x.Archived).ToListAsync(); return Results.Ok(items.Select(s => Dto.Search(s, user.AccountType, own: true, ownerGivenName: user.FirstName))); });
api.MapPost("/searches", async (SearchInput input, AppDb db, ClaimsPrincipal principal, CancellationToken cancellationToken) =>
{
    await using var creation = await EntityCreation.BeginAsync(db, principal.UserId(), input, cancellationToken);
    var owner = creation.Owner;
    if (creation.RequestId.HasValue)
    {
        var previous = await db.SearchRequests.SingleOrDefaultAsync(record => record.OwnerId == owner.Id
            && record.CreationRequestId == creation.RequestId, cancellationToken);
        if (previous is not null)
        {
            EntityCreation.VerifyReplay(previous.CreationRequestHash, creation.RequestHash);
            await creation.CommitAsync(cancellationToken);
            return Results.Ok(Dto.Search(previous, owner.AccountType, own: true, ownerGivenName: owner.FirstName));
        }
    }
    var s = new SearchRequest { OwnerId = owner.Id, CreationRequestId = creation.RequestId, CreationRequestHash = creation.RequestHash };
    Rules.Apply(s, input);
    db.SearchRequests.Add(s); await db.SaveChangesAsync(cancellationToken);
    await creation.CommitAsync(cancellationToken);
    return Results.Created($"/api/searches/{s.Id}", Dto.Search(s, owner.AccountType, own: true, ownerGivenName: owner.FirstName));
});
api.MapPut("/searches/{id:guid}", async (Guid id, SearchInput input, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken ct) =>
{
    var uid = principal.UserId();
    await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
    var owner = (await ActivityNotifications.LockUsersAsync(db, [uid], ct)).Single();
    var s = (await db.SearchRequests.FromSqlInterpolated($"SELECT * FROM `SearchRequests` WHERE `Id`={id} FOR UPDATE").ToListAsync(ct))
        .SingleOrDefault(row => row.OwnerId == uid && !row.Archived) ?? throw new ApiException(404, "A keresés nem található.");
    if (input.Archived) await ListingPause.RejectPendingAsync(db, uid, "search", id, clock.GetUtcNow().UtcDateTime, ct);
    Rules.Apply(s, input);
    await ClearArchivedActive(db, uid, id, s.Archived); await db.SaveChangesAsync(ct);
    await tx.CommitAsync(ct);
    return Results.Ok(Dto.Search(s, owner.AccountType, own: true, ownerGivenName: owner.FirstName));
});
api.MapDelete("/searches/{id:guid}", async (Guid id, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken ct) =>
{
    await ListingPause.ChangeAsync(db, principal.UserId(), "search", id, false, true, clock.GetUtcNow().UtcDateTime, ct);
    return Results.NoContent();
});
api.MapListingPause();
api.MapGet("/feed", async (bool? includeApproximate, bool? reviewRejected, string? cursor, AppDb db, ClaimsPrincipal principal, CancellationToken cancellationToken) =>
{
    var user = await CurrentUser(db, principal);
    return Results.Ok(await RecommendationFeed.GetAsync(db, user, includeApproximate ?? false, cancellationToken, reviewRejected ?? false, cursor));
});
api.MapOutgoingRequests();
api.MapGet("/incoming-likes", async (int? offset, int? limit, string? cursor, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken cancellationToken) =>
{
    var page = ListingProfileOptions.Page(offset, limit);
    var now = NotificationVisits.Normalize(clock.GetUtcNow().UtcDateTime);
    await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, cancellationToken);
    var user = await CurrentUser(db, principal);
    var kind = user.ActiveKind;
    var activeId = user.ActiveEntityId;
    var ownsActive = kind == "property"
        ? await db.Properties.AsNoTracking().AnyAsync(p => p.Id == activeId && p.OwnerId == user.Id && !p.Archived)
        : kind == "search" && await db.SearchRequests.AsNoTracking().AnyAsync(s => s.Id == activeId && s.OwnerId == user.Id && !s.Archived);
    if (!ownsActive && cursor is not null) throw new ApiException(409, "A lista aktív profilja időközben megváltozott.");
    if (!ownsActive)
        return Results.Ok(new { active = (object?)null, items = Array.Empty<IncomingLikeItem>(), total = 0,
            offset = page.Offset, limit = page.Limit, hasMore = false, likeCost = 0, nextCursor = (string?)null, snapshotAt = now });
    var position = ListingPageCursor.Read(cursor, "incoming", user.Id, kind!, activeId!.Value, now);
    var incoming = IncomingLikes.Listed(db, user, position.Snapshot).Where(row => row.Decision.CreatedAt <= position.Snapshot);
    var total = await incoming.CountAsync(cancellationToken);
    var after = cursor is null ? incoming : IncomingLikes.AfterListed(incoming, position);
    var rows = await IncomingLikes.OrderedListed(after, position.Snapshot).Skip(cursor is null ? page.Offset : 0)
        .Take(page.Limit + 1).ToListAsync(cancellationToken);
    var hasMore = rows.Count > page.Limit;
    if (hasMore) rows.RemoveAt(rows.Count - 1);
    var evaluations = await MatchingPairEvaluation.EvaluateManyAsync(db,
        rows.Select(row => (row.Property, row.Search)), sellerPerspective: kind == "property", cancellationToken: cancellationToken);
    var items = rows.Select(row => {
        var prepared = MatchingRanking.Prepare(row.Search, sellerPerspective: kind == "property");
        var evaluation = evaluations[(row.Property.Id, row.Search.Id)];
        var compatible = evaluation.Eligible;
        return new IncomingLikeItem(Dto.Property(row.Property, ownerAccountType: row.PropertyOwnerType, ownerGivenName: row.PropertyOwnerFirstName),
            Dto.Search(row.Search, row.SearchOwnerType, ownerGivenName: row.SearchOwnerFirstName, own: kind == "search"), row.Property.Id, row.Search.Id,
            compatible ? evaluation.Score : 0,
            compatible ? evaluation.Reasons : [], true, row.Decision.CreatedAt,
            row.OwnDecision is null ? null : "passed", null, compatible,
            evaluation.IsExact, MatchingRanking.ValueForMoney(row.Property), prepared.Specificity,
            evaluation.MatchDetails, row.Decision.Id, row.Decision.RecipientSeenAt,
            LikeRefundPolicy.Deadline(row.Decision), IncomingLikes.IsExpired(row.Decision, now),
            row.OwnDecision?.Id, row.OwnDecision?.CreatedAt, row.Decision.Id, row.Decision.CreatedAt, true,
            row.OwnDecision is not null ? "rejected" : IncomingLikes.IsExpired(row.Decision, now) ? "expired" : row.Property.Paused || row.Search.Paused ? "inactive" : "pending",
            row.OwnDecision?.CreatedAt);
    }).ToArray();
    var nextCursor = hasMore ? position.Encode(rows[^1].Decision.CreatedAt, rows[^1].Decision.Id,
        IncomingLikes.DisplayRank(rows[^1], position.Snapshot)) : null;
    await snapshot.CommitAsync(cancellationToken);
    return Results.Ok(new { active = (object)new { kind, id = activeId }, items, total,
        offset = page.Offset, limit = page.Limit, hasMore, nextCursor, snapshotAt = position.Snapshot,
        likeCost = AccountTypes.LikeCost(user.AccountType, kind) });
});
api.MapPost("/incoming-likes/seen", async (IncomingSeenInput input, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken cancellationToken) =>
{
    var uid = principal.UserId();
    var displayed = IncomingLikeViews.DisplayedIds(input.DecisionIds);
    await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
    var user = (await ActivityNotifications.LockUsersAsync(db, [uid], cancellationToken)).Single();
    IncomingLikeViews.ValidateActive(input, user);
    var live = input.Kind == "property"
        ? await db.Properties.AnyAsync(row => row.Id == input.Id && row.OwnerId == uid && !row.Archived, cancellationToken)
        : await db.SearchRequests.AnyAsync(row => row.Id == input.Id && row.OwnerId == uid && !row.Archived, cancellationToken);
    if (!live) throw new ApiException(409, "A megjelenített profil már nem aktív.");
    // At most500 scalar IDs, never cards. Locking this recipient serializes
    // decisions/matches and activation; a separate conditional update avoids
    // MySQL's target-table restriction on the pending query's self-subqueries.
    Guid[] eligible = displayed.Length == 0 ? [] : await IncomingLikeViews.PendingDisplayed(db, user, displayed, clock.GetUtcNow().UtcDateTime)
        .Select(row => row.Decision.Id).ToArrayAsync(cancellationToken);
    var now = clock.GetUtcNow().UtcDateTime;
    if (eligible.Length > 0) await db.Decisions.Where(row => eligible.Contains(row.Id) && row.RecipientSeenAt == null)
        .ExecuteUpdateAsync(setters => setters.SetProperty(row => row.RecipientSeenAt, now), cancellationToken);
    IncomingSeenReceipt[] items = eligible.Length == 0 ? [] : await db.Decisions.AsNoTracking().Where(row => eligible.Contains(row.Id))
        .OrderBy(row => row.Id).Select(row => new IncomingSeenReceipt(row.Id, row.RecipientSeenAt)).ToArrayAsync(cancellationToken);
    var unseen = await IncomingLikes.ValidUnseen(IncomingLikes.Awaiting(db, user), now).CountAsync(cancellationToken);
    await tx.CommitAsync(cancellationToken);
    return Results.Ok(new { items, activity = new DecisionActivityReceipt(input.Kind, input.Id, UnseenIncomingLikeCount: unseen) });
});
api.MapDecisionLifecycle();
api.MapGet("/matches", async (bool? activeOnly, string? messageMode, string? matchId, bool? paged, int? limit, string? cursor,
    AppDb db, ClaimsPrincipal principal, HttpContext http, TimeProvider clock, CancellationToken cancellationToken) =>
{
    var uid = principal.UserId();
    var mode = (messageMode ?? (http.Request.Query.ContainsKey("messageMode") ? "" : paged == true ? "none" : "full")).Trim().ToLowerInvariant();
    if (mode is not ("none" or "latest" or "full")) throw new ApiException(400, "Érvénytelen beszélgetésnézet.");
    if (paged == true && (mode != "none" || matchId is not null) || paged != true && cursor is not null)
        throw new ApiException(400, "Érvénytelen párosításlista-lapozás.");
    var page = paged == true ? ListingProfileOptions.Page(0, limit) : (Offset: 0, Limit: 50);
    var now = NotificationVisits.Normalize(clock.GetUtcNow().UtcDateTime);
    await using var snapshot = paged == true ? await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, cancellationToken) : null;
    ListingPageCursor? position = null;
    string? pageKind = null; Guid? pageProfile = null;
    var exactMatch = http.Request.Query.ContainsKey("matchId");
    var requestedMatch = Guid.Empty;
    // A malformed/stale route is an unavailable conversation, not an inbox read.
    if (exactMatch && (!Guid.TryParse(matchId, out requestedMatch) || requestedMatch == Guid.Empty))
        return Results.Ok(Array.Empty<object>());
    var matchingRows = db.Matches.AsNoTracking();
    if (exactMatch) matchingRows = matchingRows.Where(match => match.Id == requestedMatch);
    if (activeOnly == true || paged == true)
    {
        var active = await db.Users.AsNoTracking().Where(user => user.Id == uid)
            .Select(user => new { user.ActiveKind, user.ActiveEntityId }).SingleAsync(cancellationToken);
        if (active.ActiveEntityId is not Guid activeId || active.ActiveKind is not ("property" or "search"))
        {
            if (paged == true && cursor is not null) throw new ApiException(409, "A lista aktív profilja időközben megváltozott.");
            return paged == true ? Results.Ok(new { active = (object?)null, items = Array.Empty<object>(), total = 0,
                hasMore = false, nextCursor = (string?)null, snapshotAt = now }) : Results.Ok(Array.Empty<object>());
        }
        if (paged == true)
        {
            var live = active.ActiveKind == "property"
                ? await db.Properties.AnyAsync(row => row.Id == activeId && row.OwnerId == uid && !row.Archived, cancellationToken)
                : await db.SearchRequests.AnyAsync(row => row.Id == activeId && row.OwnerId == uid && !row.Archived, cancellationToken);
            if (!live)
            {
                if (cursor is not null) throw new ApiException(409, "A lista aktív profilja időközben megváltozott.");
                return Results.Ok(new { active = (object?)null, items = Array.Empty<object>(), total = 0,
                    hasMore = false, nextCursor = (string?)null, snapshotAt = now });
            }
            pageKind = active.ActiveKind; pageProfile = activeId;
            position = ListingPageCursor.Read(cursor, "matches", uid, pageKind, activeId, now);
            matchingRows = matchingRows.Where(match => match.CreatedAt <= position.Snapshot);
        }
        matchingRows = active.ActiveKind == "property"
            ? matchingRows.Where(match => match.PropertyId == activeId)
            : matchingRows.Where(match => match.SearchRequestId == activeId);
    }
    // Scope before materializing cards. The default deliberately remains
    // account-wide so archived/other-profile conversations stay accessible.
    var ownedMatches = matchingRows.Where(match => db.Properties.Any(property => property.Id == match.PropertyId && property.OwnerId == uid)
        || db.SearchRequests.Any(search => search.Id == match.SearchRequestId && search.OwnerId == uid));
    var total = paged == true ? await ownedMatches.CountAsync(cancellationToken) : 0;
    if (paged == true && cursor is not null) ownedMatches = MatchViews.After(ownedMatches, position!);
    var orderedMatches = ownedMatches.OrderByDescending(match => match.CreatedAt).ThenByDescending(match => match.Id);
    var selectedMatches = paged == true ? orderedMatches.Take(page.Limit + 1) : orderedMatches;
    var rows = await (from m in selectedMatches join p in db.Properties.AsNoTracking() on m.PropertyId equals p.Id
        join s in db.SearchRequests.AsNoTracking() on m.SearchRequestId equals s.Id
        orderby m.CreatedAt descending, m.Id descending select new { Match = m, Property = p, Search = s }).ToListAsync(cancellationToken);
    var hasMore = paged == true && rows.Count > page.Limit;
    if (hasMore) rows.RemoveAt(rows.Count - 1);
    var ownerProfiles = await OwnerProfiles(db, rows.SelectMany(row => new[] { row.Property.OwnerId, row.Search.OwnerId }));
    // Matches may span several owned profiles. Evaluate only these authorized
    // pairs in canonical perspective groups; geography is batched, never read
    // once per card or approximated from the redacted public property DTO.
    var scoringSearches = rows.Select(row => row.Search).DistinctBy(search => search.Id).ToDictionary(search => search.Id);
    var sellerEvaluations = await MatchingPairEvaluation.EvaluateManyAsync(db,
        rows.Where(row => row.Property.OwnerId == uid).Select(row => (row.Property, Search: scoringSearches[row.Search.Id])),
        sellerPerspective: true, includeReasons: false, cancellationToken: cancellationToken);
    var buyerEvaluations = await MatchingPairEvaluation.EvaluateManyAsync(db,
        rows.Where(row => row.Property.OwnerId != uid).Select(row => (row.Property, Search: scoringSearches[row.Search.Id])),
        sellerPerspective: false, includeReasons: false, cancellationToken: cancellationToken);
    var matchIds = rows.Select(row => row.Match.Id).ToArray();
    var unreadCounts = matchIds.Length == 0 ? new Dictionary<Guid, int>()
        : await ConversationMessages.UnreadInMatches(db.Messages.AsNoTracking(), matchIds, uid)
            .GroupBy(message => message.MatchId).Select(group => new { MatchId = group.Key, Count = group.Count() })
            .ToDictionaryAsync(group => group.MatchId, group => group.Count, cancellationToken);
    var partnerIds = rows.Select(row => row.Property.OwnerId == uid ? row.Search.OwnerId : row.Property.OwnerId).Distinct().ToArray();
    var contacts = partnerIds.Length == 0 ? new Dictionary<Guid, ListingConnectionContact>()
        : (await db.Users.AsNoTracking().Where(user => partnerIds.Contains(user.Id))
            .Select(user => new { user.Id, user.FirstName, user.LastName, user.Email, user.Phone, user.AccountType })
            .ToListAsync(cancellationToken)).ToDictionary(user => user.Id,
                user => new ListingConnectionContact(user.Id, UserNames.Display(user.FirstName, user.LastName), user.Email, user.Phone, user.AccountType));
    List<Message> messages = matchIds.Length == 0 || mode != "full" ? []
        : await db.Messages.AsNoTracking().Where(message => matchIds.Contains(message.MatchId))
            .OrderBy(message => message.MatchId).ThenBy(message => message.CreatedAt).ThenBy(message => message.Id)
            .ToListAsync(cancellationToken);
    var histories = messages.GroupBy(message => message.MatchId).ToDictionary(group => group.Key, group => group.ToArray());
    var latest = matchIds.Length == 0 || mode != "latest" ? new Dictionary<Guid, Message>()
        : (await ConversationMessages.LatestInMatches(db.Messages.AsNoTracking(), matchIds).ToListAsync(cancellationToken))
            .ToDictionary(message => message.MatchId);
    var results = new List<object>();
    foreach (var row in rows)
    {
        var partnerId = row.Property.OwnerId == uid ? row.Search.OwnerId : row.Property.OwnerId;
        var evaluation = (row.Property.OwnerId == uid ? sellerEvaluations : buyerEvaluations)[(row.Property.Id, row.Search.Id)];
        results.Add(Dto.Match(row.Match, row.Property, row.Search, uid, contacts[partnerId],
            ownerProfiles[row.Property.OwnerId], ownerProfiles[row.Search.OwnerId], evaluation,
            unreadCounts.GetValueOrDefault(row.Match.Id), mode == "full" ? histories.GetValueOrDefault(row.Match.Id) ?? [] : null,
            includeLastMessage: mode == "latest", lastMessage: latest.GetValueOrDefault(row.Match.Id)));
    }
    if (snapshot is not null) await snapshot.CommitAsync(cancellationToken);
    return paged == true ? Results.Ok(new { active = (object)new { kind = pageKind, id = pageProfile }, items = results,
        total, hasMore, nextCursor = hasMore ? position!.Encode(rows[^1].Match.CreatedAt, rows[^1].Match.Id) : null,
        snapshotAt = position!.Snapshot }) : Results.Ok(results);
});
api.MapPost("/matches/seen", async (MatchSeenInput input, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken cancellationToken) =>
{
    var uid = principal.UserId();
    var displayedIds = MatchViews.DisplayedIds(input.MatchIds);
    if (displayedIds.Length == 0) return Results.Ok(new { items = Array.Empty<MatchSeenReceipt>() });
    var seenAt = clock.GetUtcNow().UtcDateTime;
    // Atomic null guards preserve the first receipt under retries/concurrent
    // tabs; each side is scoped independently to this account's ownership.
    await MatchViews.UnseenOwnedSide(db, uid, displayedIds, "property")
        .ExecuteUpdateAsync(setters => setters.SetProperty(match => match.SellerSeenAt, seenAt), cancellationToken);
    await MatchViews.UnseenOwnedSide(db, uid, displayedIds, "search")
        .ExecuteUpdateAsync(setters => setters.SetProperty(match => match.BuyerSeenAt, seenAt), cancellationToken);
    var items = await (from match in db.Matches.AsNoTracking()
        join property in db.Properties.AsNoTracking() on match.PropertyId equals property.Id
        join search in db.SearchRequests.AsNoTracking() on match.SearchRequestId equals search.Id
        where displayedIds.Contains(match.Id) && (property.OwnerId == uid || search.OwnerId == uid)
        orderby match.Id
        select new MatchSeenReceipt(match.Id, property.OwnerId == uid ? match.SellerSeenAt : match.BuyerSeenAt))
        .ToArrayAsync(cancellationToken);
    return Results.Ok(new { items });
});
api.MapPost("/matches/{id:guid}/messages", async (Guid id, MessageInput input, AppDb db, ClaimsPrincipal principal, CancellationToken cancellationToken) =>
{
    var uid = principal.UserId();
    var owners = await (from m in db.Matches.AsNoTracking() join p in db.Properties.AsNoTracking() on m.PropertyId equals p.Id
        join s in db.SearchRequests.AsNoTracking() on m.SearchRequestId equals s.Id
        where m.Id == id && (p.OwnerId == uid || s.OwnerId == uid)
        select new { SellerId = p.OwnerId, BuyerId = s.OwnerId }).SingleOrDefaultAsync(cancellationToken)
        ?? throw new ApiException(404, "A párosítás nem található.");
    await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
    _ = await ActivityNotifications.LockUsersAsync(db, new[] { owners.SellerId, owners.BuyerId }, cancellationToken);
    // Recheck after waiting for account locks: a scoped TEST reset may have removed the match.
    // Track the authorized post-lock pair once; the notification save pipeline
    // can reuse these exact entities instead of fetching all three again.
    _ = await (from m in db.Matches.AsTracking() join p in db.Properties.AsTracking() on m.PropertyId equals p.Id
        join s in db.SearchRequests.AsTracking() on m.SearchRequestId equals s.Id
        where m.Id == id && p.OwnerId == owners.SellerId && s.OwnerId == owners.BuyerId
        select new { Match = m, Property = p, Search = s }).SingleOrDefaultAsync(cancellationToken)
        ?? throw new ApiException(404, "A párosítás nem található.");
    var message = new Message { MatchId = id, SenderId = uid, Text = Rules.Required(input.Text, "üzenet", 4000) };
    message.CreatedAt = NotificationVisits.Normalize(message.CreatedAt);
    db.Messages.Add(message); await db.SaveChangesAsync(cancellationToken); await transaction.CommitAsync(cancellationToken);
    return Results.Created($"/api/matches/{id}/messages/{message.Id}", Dto.Message(message));
});
api.MapPost("/matches/{id:guid}/messages/read", async (Guid id, MessageReadInput input, AppDb db, ClaimsPrincipal principal, CancellationToken cancellationToken) =>
{
    var uid = principal.UserId();
    if (!await ConversationMessages.OwnedMatches(db, uid).AnyAsync(match => match.Id == id, cancellationToken))
        throw new ApiException(404, "A párosítás nem található.");
    var displayedIds = ConversationMessages.DisplayedIds(input.MessageIds);
    if (displayedIds.Length > 0)
    {
        // The atomic predicate both preserves the first receipt and leaves a
        // concurrent incoming message unread unless that exact ID was displayed.
        var readAt = DateTime.UtcNow;
        await ConversationMessages.DisplayedUnread(db.Messages, id, uid, displayedIds)
            .ExecuteUpdateAsync(setters => setters.SetProperty(message => message.ReadAt, readAt), cancellationToken);
    }
    var unread = await ConversationMessages.Unread(db.Messages.AsNoTracking(), id, uid).CountAsync(cancellationToken);
    return Results.Ok(new { matchId = id, unread });
});
api.MapPost("/reports", async Task<IResult> (ReportInput input, AppDb db, ClaimsPrincipal principal) =>
{
    var receipt = await AccountReports.CreateAsync(db, principal.UserId(), input);
    return receipt.AlreadyReported ? Results.Ok(receipt) : Results.Json(receipt, statusCode: 201);
});
api.MapPost("/listings/{kind}/{key}/reports", async Task<IResult>
    (string kind, string key, ReportListingInput input, AppDb db, ClaimsPrincipal principal, CancellationToken cancellationToken) =>
{
    var receipt = await AccountReports.CreateForListingAsync(db, principal.UserId(), kind, key, input.Reason, cancellationToken);
    return receipt.AlreadyReported ? Results.Ok(receipt) : Results.Json(receipt, statusCode: 201);
});
api.MapGet("/credits/ledger", async (AppDb db, ClaimsPrincipal principal, LikeRefundService refunds, CancellationToken cancellationToken) =>
{
    var uid = principal.UserId();
    await refunds.RunAsync(uid, cancellationToken);
    return Results.Ok(await db.CreditEntries.AsNoTracking().Where(x => x.UserId == uid).OrderByDescending(x => x.CreatedAt)
        .Select(x => new { x.Id, x.Amount, x.Description, x.CreatedAt, x.RefundedDecisionId, x.FeedbackPackageId, x.RefundedFeedbackPackageId,
            kind = x.RefundedFeedbackPackageId != null ? "feedback_refund" : x.FeedbackPackageId != null ? "feedback_package"
                : x.RefundedDecisionId != null ? "like_refund" : x.DecisionId != null ? "like_charge" : "other" }).ToListAsync(cancellationToken));
});
if (deployment.AllowDemoTopup)
{
    api.MapPost("/credits/demo-topup", async (TopupInput input, AppDb db, ClaimsPrincipal principal, CancellationToken cancellationToken) =>
    {
        if (input.Amount is not (20 or 50 or 100 or 250)) throw new ApiException(400, "Válassz 20, 50, 100 vagy 250 tesztkreditet.");
        var uid = principal.UserId(); await using var tx = await db.Database.BeginTransactionAsync();
        var user = (await db.Users.FromSqlInterpolated($"SELECT * FROM `Users` WHERE `Id` = {uid} FOR UPDATE").ToListAsync()).SingleOrDefault() ?? throw new ApiException(401, "A fiók nem található.");
        if (user.Credits > 1_000_000 - input.Amount) throw new ApiException(400, "Elérted a tesztegyenleg felső korlátját.");
        var entry = new CreditEntry { UserId = uid, Amount = input.Amount, Description = deployment.TopupDescription };
        // The inline receipt must describe the value persisted by DATETIME(6),
        // including the credit notification created from this same timestamp.
        entry.CreatedAt = NotificationVisits.Normalize(entry.CreatedAt);
        user.Credits += input.Amount; db.CreditEntries.Add(entry);
        await db.SaveChangesAsync(cancellationToken);
        var notice = db.ChangeTracker.Entries<UserNotification>().Select(record => record.Entity)
            .SingleOrDefault(record => record.UserId == uid && record.Kind == "credit_added"
                && record.EventKey == "credit_added:" + entry.Id.ToString("D"));
        await tx.CommitAsync(cancellationToken);
        return Results.Ok(new { credits = user.Credits,
            entry = new { entry.Id, entry.Amount, entry.Description, entry.CreatedAt, entry.RefundedDecisionId,
                entry.FeedbackPackageId, entry.RefundedFeedbackPackageId, kind = "other" },
            notification = notice is null ? null : NotificationItem.From(notice) });
    });
}
app.MapPayments();
app.Run();

static async Task AssignNeighborhoods(AppDb db, Property property, CancellationToken cancellationToken)
{
    var ids = await NeighborhoodData.ComputeMembershipAsync(db, property.Latitude!.Value, property.Longitude!.Value, cancellationToken);
    property.NeighborhoodIdsJson = System.Text.Json.JsonSerializer.Serialize(ids);
}
static async Task<User> CurrentUser(AppDb db, ClaimsPrincipal principal) => await db.Users.SingleOrDefaultAsync(x => x.Id == principal.UserId()) ?? throw new ApiException(401, "A fiók nem található.");
static async Task ClearArchivedActive(AppDb db, Guid uid, Guid entityId, bool archived)
{
    if (!archived) return;
    var user = await db.Users.SingleAsync(x => x.Id == uid);
    if (user.ActiveEntityId == entityId) { user.ActiveEntityId = null; user.ActiveKind = null; }
}
static async Task<Dictionary<Guid, PublicOwnerSummary>> OwnerProfiles(AppDb db, IEnumerable<Guid> ownerIds)
{
    var ids = ownerIds.Distinct().ToArray();
    if (ids.Length == 0) return new Dictionary<Guid, PublicOwnerSummary>();
    var rows = await db.Users.AsNoTracking().Where(user => ids.Contains(user.Id))
        .Select(user => new { user.Id, user.AccountType, user.FirstName }).ToListAsync();
    return rows.ToDictionary(user => user.Id, user => new PublicOwnerSummary(user.AccountType, user.FirstName));
}
public sealed record PublicOwnerSummary(string AccountType, string FirstName);
public record FeedItem(object Property, object SearchRequest, Guid PropertyId, Guid SearchRequestId, int CompatibilityScore,
    string[] Reasons, bool LikedYou, bool IsExact = true, decimal ValueForMoney = 0, int SearchSpecificity = 0, MatchCriterion[]? MatchDetails = null,
    Guid? IncomingDecisionId = null, DateTime? IncomingSeenAt = null, DateTime? ExpiresAt = null, bool IsExpired = false,
    DateTime? LikedAt = null, Guid? MyDecisionId = null, DateTime? MyDecisionAt = null, string? MyDecision = null,
    Guid? OppositeDecisionId = null, DateTime? OppositeDecisionAt = null, bool? OppositeDecisionLiked = null);
public record IncomingLikeItem(object Property, object SearchRequest, Guid PropertyId, Guid SearchRequestId,
    int CompatibilityScore, string[] Reasons, bool LikedYou, DateTime LikedAt, string? MyDecision, Guid? MatchId, bool Compatible,
    bool IsExact = true, decimal ValueForMoney = 0, int SearchSpecificity = 0, MatchCriterion[]? MatchDetails = null,
    Guid? IncomingDecisionId = null, DateTime? IncomingSeenAt = null, DateTime? ExpiresAt = null, bool IsExpired = false,
    Guid? MyDecisionId = null, DateTime? MyDecisionAt = null, Guid? OppositeDecisionId = null, DateTime? OppositeDecisionAt = null,
    bool? OppositeDecisionLiked = null, string? Status = null, DateTime? RejectedAt = null);
public partial class Program { }
