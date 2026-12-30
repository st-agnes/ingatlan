using System.Text.Json;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class LikeRefundTests
{
    private static readonly DateTime Created = new(2026, 1, 1, 12, 30, 0, DateTimeKind.Utc);
    private static Decision Paid(int charged = 2) => new() { Liked = true, Charged = charged, CreatedAt = Created };

    [Fact]
    public void AFullFourteenDaysMustElapseBeforeARefundIsDue()
    {
        var decision = Paid();
        var deadline = Created.AddDays(14);
        Assert.Equal(deadline, LikeRefundPolicy.Deadline(decision));
        Assert.False(LikeRefundPolicy.IsDue(decision, deadline.AddTicks(-1), null));
        Assert.True(LikeRefundPolicy.IsDue(decision, deadline, null));
        Assert.True(LikeRefundPolicy.IsDue(decision, deadline.AddDays(100), null));
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(0)]
    public void AReplyAtOrBeforeTheDeadlineSuppressesARefund(int ticksAfterDeadline)
    {
        Assert.False(LikeRefundPolicy.IsDue(Paid(), Created.AddDays(30), Created.AddDays(14).AddTicks(ticksAfterDeadline)));
        Assert.False(LikeRefundPolicy.IsDue(Paid(), Created.AddDays(30), Created.AddDays(-1)));
    }

    [Fact]
    public void ALateReactionDoesNotEraseARefundOwedDuringScaleToZero()
    {
        Assert.True(LikeRefundPolicy.IsDue(Paid(), Created.AddDays(30), Created.AddDays(14).AddTicks(1)));
    }

    [Theory]
    [InlineData(-1, false)]
    [InlineData(0, false)]
    [InlineData(1, true)]
    public void OnlyAnUnseenOrTooLateViewedRequestCanBeRefunded(int seenTicksAfterDeadline, bool expected)
    {
        var decision = Paid(); decision.RecipientSeenAt = LikeRefundPolicy.Deadline(decision).AddTicks(seenTicksAfterDeadline);
        Assert.Equal(expected, LikeRefundPolicy.IsDue(decision, Created.AddDays(30), null));
        if (expected) Assert.True(LikeRefundPolicy.IsDue(decision, Created.AddDays(30), Created.AddDays(20)));
    }

    [Theory]
    [InlineData(false, 0)]
    [InlineData(false, 2)]
    [InlineData(true, 0)]
    [InlineData(true, 2)]
    public void ExpiryWarningsCoverTheLastDayForBothSeenAndUnseenFreeAndPaidRequests(bool seen, int charged)
    {
        var decision = Paid(charged); if (seen) decision.RecipientSeenAt = Created.AddDays(1);
        var deadline = LikeRefundPolicy.Deadline(decision);
        Assert.False(LikeRefundPolicy.ShouldWarn(decision, deadline.AddHours(-24).AddTicks(-1), null));
        Assert.True(LikeRefundPolicy.ShouldWarn(decision, deadline.AddHours(-24), null));
        Assert.True(LikeRefundPolicy.ShouldWarn(decision, deadline.AddTicks(-1), null));
        Assert.False(LikeRefundPolicy.ShouldWarn(decision, deadline, null));
        Assert.False(LikeRefundPolicy.ShouldWarn(decision, deadline.AddDays(1), null));
        Assert.False(LikeRefundPolicy.ShouldWarn(decision, deadline.AddHours(-1), Created.AddDays(2)));
        decision.RefundedAt = Created.AddDays(14);
        Assert.False(LikeRefundPolicy.ShouldWarn(decision, deadline.AddHours(-1), null));
    }

    [Fact]
    public void RefundAndWarningCandidatesRemainBoundedSqlPredicatesWithDifferentOwnerScopes()
    {
        using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
        var user = Guid.NewGuid();
        var due = LikeRefundPolicy.DueRefunds(db, Created.AddDays(15), user).Select(row => row.Id).Take(500).ToQueryString();
        Assert.Contains("`ActorUserId`", due); Assert.Contains(user.ToString(), due);
        Assert.Contains("`RecipientSeenAt`", due); Assert.Contains("NOT EXISTS", due); Assert.Contains("LIMIT", due);
        var warnings = LikeRefundPolicy.ExpiringRequests(db, Created.AddDays(13), user).Select(row => row.Id).Take(500).ToQueryString();
        foreach (var sql in new[] { due, warnings }) foreach (var field in new[] { "Description", "ImagesJson", "PasswordHash", "Email", "Phone", "Text" })
            Assert.DoesNotContain("`" + field + "`", sql);
        foreach (var field in new[] { "`OwnerId`", "`Archived`", "`AccountType`", "`EventKey`", "`UserId`", "NOT EXISTS", "UNION ALL", "incoming_expiring:" })
            Assert.Contains(field, warnings);
        Assert.Contains(user.ToString(), warnings);
        Assert.DoesNotContain("`RecipientSeenAt` IS NULL", warnings); // Seen requests still deserve an expiry reminder.
    }

    [Theory]
    [InlineData(true, 0)]
    [InlineData(false, 0)]
    [InlineData(false, 2)]
    public void FreeLikesAndPassesNeverGenerateCredits(bool liked, int charged)
    {
        var decision = Paid(charged); decision.Liked = liked;
        Assert.False(LikeRefundPolicy.IsDue(decision, Created.AddYears(1), null));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    public void BothPaidRolesQualifyAndARefundedLikeRemainsLiked(int charge)
    {
        var decision = Paid(charge);
        Assert.True(LikeRefundPolicy.IsDue(decision, Created.AddDays(15), null));
        decision.RefundedAt = Created.AddDays(15);
        Assert.False(LikeRefundPolicy.IsDue(decision, Created.AddDays(30), null));
        Assert.True(decision.Liked);
        Assert.Equal(charge, decision.Charged);
    }

    [Fact]
    public void NotificationsExposeOnlyTheirOwnersReceiptFields()
    {
        var row = new UserNotification { UserId = Guid.NewGuid(), DecisionId = Guid.NewGuid(), Amount = 2, Text = "2 kredit visszatérítve" };
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(NotificationItem.From(row)));
        Assert.DoesNotContain(document.RootElement.EnumerateObject(), field => new[] { "userId", "email", "phone", "address" }.Contains(field.Name, StringComparer.OrdinalIgnoreCase));
        Assert.Equal(DateTimeKind.Utc, row.CreatedAt.Kind);
        Assert.Null(row.ReadAt);
        Assert.Contains(document.RootElement.EnumerateObject(), field => field.Name.Equals("DecisionId", StringComparison.OrdinalIgnoreCase) && field.Value.GetGuid() == row.DecisionId);
    }

    [Theory]
    [InlineData("jobs@test.iam.gserviceaccount.com", "true", true)]
    [InlineData("jobs@test.iam.gserviceaccount.com", "false", false)]
    [InlineData("other@test.iam.gserviceaccount.com", "true", false)]
    [InlineData("jobs@test.iam.gserviceaccount.com.evil.example", "true", false)]
    public void SchedulerRequiresTheExactVerifiedServiceAccount(string email, string verified, bool expected)
    {
        var claims = new[] { new Claim("email", email), new Claim("email_verified", verified) };
        Assert.Equal(expected, RefundEndpoints.IsSchedulerIdentity(new ClaimsPrincipal(new ClaimsIdentity(claims, "Google")), "jobs@test.iam.gserviceaccount.com"));
        Assert.False(RefundEndpoints.IsSchedulerIdentity(new ClaimsPrincipal(new ClaimsIdentity(claims)), "jobs@test.iam.gserviceaccount.com"));
    }

    [Fact]
    public void MissingSchedulerConfigurationKeepsTheInternalEndpointDisabled()
    {
        Assert.Null(RefundSchedulerSettings.From(new ConfigurationBuilder().Build()));
        Assert.Null(RefundSchedulerSettings.From(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
            ["Scheduler:Audience"] = "https://test.run.app"
        }).Build()));
    }

    [Theory]
    [InlineData("http://test.run.app", "jobs@test.iam.gserviceaccount.com")]
    [InlineData("https://test.run.app/internal/refunds/run", "jobs@test.iam.gserviceaccount.com")]
    [InlineData("https://test.run.app?override=true", "jobs@test.iam.gserviceaccount.com")]
    [InlineData("https://test.run.app", "person@example.com")]
    public void InvalidSchedulerConfigurationFailsClosed(string audience, string email)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
            ["Scheduler:Audience"] = audience, ["Scheduler:ServiceAccountEmail"] = email
        }).Build();
        Assert.Throws<InvalidOperationException>(() => RefundSchedulerSettings.From(configuration));
    }

    [Fact]
    public void SchedulerAudienceIsTheStableServiceBaseUrl()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
            ["Scheduler:Audience"] = "https://test.run.app/", ["Scheduler:ServiceAccountEmail"] = "jobs@test.iam.gserviceaccount.com"
        }).Build();
        var settings = RefundSchedulerSettings.From(configuration)!;
        Assert.Equal("https://test.run.app", settings.Audience);
        Assert.Equal("jobs@test.iam.gserviceaccount.com", settings.ServiceAccountEmail);
    }

    private const string ScenarioDeployment = "otthonra-api-dev-unit-email-scenarios";
    private const string ScenarioDeployAccount = "otthonra-deploy-dev@test-project.iam.gserviceaccount.com";
    private const string ScenarioRefundAccount = "otthonra-refunds-dev@test-project.iam.gserviceaccount.com";
    private static IConfiguration ScenarioConfiguration(params (string Key, string? Value)[] changes)
    {
        var values = new Dictionary<string, string?> {
            ["Deployment:Environment"] = "test", ["Database:InitializationMode"] = "deployment",
            ["Database:SeedTestFixtures"] = "true", ["Database:DeploymentId"] = ScenarioDeployment,
            ["Database:DeploymentImage"] = "sha256:" + new string('a', 64),
            ["Database:DeploymentRequestedAt"] = "2027-01-08T12:00:00.000000Z", ["K_REVISION"] = ScenarioDeployment,
            ["EmailTestScenarios:Enabled"] = "true", ["EmailTestScenarios:ServiceAccountEmail"] = ScenarioDeployAccount,
            ["Scheduler:Audience"] = "https://test.run.app", ["Scheduler:ServiceAccountEmail"] = ScenarioRefundAccount,
            ["Email:Enabled"] = "true", ["Email:Region"] = "eu-central-1", ["Email:FromAddress"] = "noreply@lakaspiac.com",
            ["Email:PublicOrigin"] = "https://test.web.app/", ["Email:AccessKeyId"] = "unit-key", ["Email:SecretAccessKey"] = "unit-secret",
            ["Email:AllowedRecipients"] = "dev-inbox@example.com", ["Email:DevRecipient"] = "dev-inbox@example.com"
        };
        foreach (var (key, value) in changes) values[key] = value;
        return new ConfigurationBuilder().AddInMemoryCollection(values).Build();
    }
    private static TestEmailScenariosSettings ScenarioSettings(IConfiguration config)
    {
        var deployment = DeploymentSettings.From(config, "Production");
        return TestEmailScenariosSettings.From(config, deployment, EmailSettings.From(config, deployment, false),
            DatabaseDeploymentSettings.From(config, deployment, false));
    }
    private static ClaimsPrincipal GoogleIdentity(string? email, string? verified = "true", bool authenticated = true)
    {
        var claims = new List<Claim>();
        if (email is not null) claims.Add(new("email", email));
        if (verified is not null) claims.Add(new("email_verified", verified));
        return new(new ClaimsIdentity(claims, authenticated ? RefundEndpoints.SchedulerScheme : null));
    }

    [Fact]
    public void DisabledTimedEmailSettingsDoNotRequireMailCredentialsOrAHostedTestRevision()
    {
        var config = new ConfigurationBuilder().Build();
        var deployment = DeploymentSettings.From(config, "Production");
        var result = TestEmailScenariosSettings.From(config, deployment, EmailSettings.From(config, deployment, false), null);
        Assert.False(result.Enabled);
        Assert.False(ScenarioSettings(ScenarioConfiguration(("EmailTestScenarios:Enabled", "false"),
            ("EmailTestScenarios:ServiceAccountEmail", "invalid"), ("Email:Enabled", "false"), ("K_REVISION", null))).Enabled);
    }

    [Fact]
    public void TimedEmailSettingsRequireTheCurrentFixtureRevisionAndAnExplicitTestMailDestination()
    {
        var settings = ScenarioSettings(ScenarioConfiguration());
        Assert.True(settings.Enabled); Assert.Equal(ScenarioDeployAccount, settings.ServiceAccountEmail);
        Assert.Equal(ScenarioDeployment, settings.DeploymentId);
        var capture = ScenarioConfiguration(("Email:Enabled", "false"), ("Email:DevRecipient", null),
            ("Tests:EnableEmailChecks", "true"), ("Tests:EmailCaptureKey", new string('k', 32)));
        Assert.True(ScenarioSettings(capture).Enabled);
    }

    [Theory]
    [InlineData("Deployment:Environment", "production")]
    [InlineData("Deployment:Environment", "development")]
    [InlineData("Database:SeedTestFixtures", "false")]
    [InlineData("K_REVISION", null)]
    [InlineData("K_REVISION", "otthonra-api-dev-newer-revision")]
    [InlineData("EmailTestScenarios:ServiceAccountEmail", null)]
    [InlineData("EmailTestScenarios:ServiceAccountEmail", "person@example.com")]
    [InlineData("EmailTestScenarios:ServiceAccountEmail", "deploy@test.iam.gserviceaccount.com.evil.example")]
    [InlineData("EmailTestScenarios:ServiceAccountEmail", "deploy name@test.iam.gserviceaccount.com")]
    [InlineData("Scheduler:Audience", null)]
    [InlineData("Scheduler:Audience", "http://test.run.app")]
    [InlineData("Scheduler:Audience", "https://test.run.app/internal/refunds/run")]
    [InlineData("Email:Enabled", "false")]
    [InlineData("Email:DevRecipient", null)]
    [InlineData("Email:AllowedRecipients", "other@example.com")]
    public void EnabledTimedEmailConfigurationFailsClosedOutsideItsDeploymentIdentityAndMailBoundary(string key, string? value)
    {
        Assert.Throws<InvalidOperationException>(() => ScenarioSettings(ScenarioConfiguration((key, value))));
    }

    [Fact]
    public void TimedEmailChecksRejectMissingOrNonFixtureDatabaseDeploymentSettings()
    {
        var config = ScenarioConfiguration(); var deployment = DeploymentSettings.From(config, "Production");
        var mail = EmailSettings.From(config, deployment, false);
        var database = DatabaseDeploymentSettings.From(config, deployment, false)!;
        Assert.Throws<InvalidOperationException>(() => TestEmailScenariosSettings.From(config, deployment, mail, null));
        Assert.Throws<InvalidOperationException>(() => TestEmailScenariosSettings.From(config, deployment, mail, database with { SeedTestFixtures = false }));
        Assert.Throws<InvalidOperationException>(() => TestEmailScenariosSettings.From(config, deployment, mail, database with { DeploymentName = "production" }));
    }

    [Theory]
    [InlineData(ScenarioDeployAccount, "true", true, true, true)]
    [InlineData(ScenarioRefundAccount, "true", true, true, false)]
    [InlineData("person@example.com", "true", true, true, false)]
    [InlineData(ScenarioDeployAccount + ".evil.example", "true", true, true, false)]
    [InlineData(ScenarioDeployAccount, "false", true, true, false)]
    [InlineData(ScenarioDeployAccount, "True", true, true, false)]
    [InlineData(ScenarioDeployAccount, null, true, true, false)]
    [InlineData(null, "true", true, true, false)]
    [InlineData(ScenarioDeployAccount, "true", false, true, false)]
    [InlineData(ScenarioDeployAccount, "true", true, false, false)]
    public void TimedEmailIdentityRequiresOnlyTheEnabledExactVerifiedDeploymentAccount(string? email, string? verified,
        bool authenticated, bool enabled, bool expected)
    {
        var settings = new TestEmailScenariosSettings(enabled, ScenarioDeployAccount, ScenarioDeployment);
        Assert.Equal(expected, TestEmailScenarioEndpoints.IsDeploymentIdentity(GoogleIdentity(email, verified, authenticated), settings));
    }

    [Fact]
    public async Task TimedEmailPolicyDoesNotBroadenTheRefundSchedulerOrAcceptOrdinaryApplicationSessions()
    {
        var config = ScenarioConfiguration(); var deployment = DeploymentSettings.From(config, "Production");
        var services = new ServiceCollection(); services.AddLogging(); services.AddLikeRefunds(config);
        services.AddTestEmailScenarios(config, deployment, false, DatabaseDeploymentSettings.From(config, deployment, false));
        await using var provider = services.BuildServiceProvider();
        var policies = provider.GetRequiredService<IOptions<AuthorizationOptions>>().Value;
        var scenario = policies.GetPolicy(TestEmailScenarioEndpoints.Policy)!;
        var refund = policies.GetPolicy(RefundEndpoints.SchedulerPolicy)!;
        Assert.NotSame(scenario, refund);
        Assert.Equal(new[] { RefundEndpoints.SchedulerScheme }, scenario.AuthenticationSchemes);
        Assert.Equal(new[] { RefundEndpoints.SchedulerScheme }, refund.AuthenticationSchemes);
        var auth = provider.GetRequiredService<IAuthorizationService>();
        Assert.True((await auth.AuthorizeAsync(GoogleIdentity(ScenarioDeployAccount), null, scenario)).Succeeded);
        Assert.False((await auth.AuthorizeAsync(GoogleIdentity(ScenarioDeployAccount), null, refund)).Succeeded);
        Assert.False((await auth.AuthorizeAsync(GoogleIdentity(ScenarioRefundAccount), null, scenario)).Succeeded);
        Assert.True((await auth.AuthorizeAsync(GoogleIdentity(ScenarioRefundAccount), null, refund)).Succeeded);
        var user = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
            new Claim("scope", "full"), new Claim("server_email_verified", "true")], "Bearer"));
        Assert.False((await auth.AuthorizeAsync(user, null, scenario)).Succeeded);
        Assert.False((await auth.AuthorizeAsync(GoogleIdentity(ScenarioDeployAccount, authenticated: false), null, scenario)).Succeeded);
        var google = provider.GetRequiredService<IOptionsMonitor<JwtBearerOptions>>().Get(RefundEndpoints.SchedulerScheme);
        Assert.Equal("https://accounts.google.com", google.Authority); Assert.False(google.MapInboundClaims);
        Assert.Equal("https://test.run.app", google.TokenValidationParameters.ValidAudience);
        Assert.True(google.TokenValidationParameters.ValidateLifetime); Assert.True(google.TokenValidationParameters.ValidateIssuerSigningKey);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TimedEmailEndpointsExistOnlyWhenEnabledAndUsePostWithTheirOwnGooglePolicy(bool enabled)
    {
        var config = ScenarioConfiguration(("EmailTestScenarios:Enabled", enabled.ToString()),
            ("Deployment:Environment", enabled ? "test" : "production"));
        var deployment = DeploymentSettings.From(config, "Production");
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production", ContentRootPath = AppContext.BaseDirectory });
        builder.Services.AddLikeRefunds(config);
        builder.Services.AddSingleton<PropertyPhotoCleanup>(); builder.Services.AddSingleton<EmailDeliveryService>();
        builder.Services.AddTestEmailScenarios(config, deployment, false, DatabaseDeploymentSettings.From(config, deployment, false));
        await using var app = builder.Build(); app.MapLikeRefunds(); app.MapTestEmailScenarios();
        var endpoints = ((IEndpointRouteBuilder)app).DataSources.SelectMany(source => source.Endpoints).OfType<RouteEndpoint>().ToArray();
        var timed = endpoints.Where(endpoint => endpoint.RoutePattern.RawText?.StartsWith("/internal/test/email-scenarios/", StringComparison.Ordinal) == true).ToArray();
        var policy = app.Services.GetRequiredService<IOptions<AuthorizationOptions>>().Value.GetPolicy(TestEmailScenarioEndpoints.Policy);
        if (!enabled) { Assert.Empty(timed); Assert.Null(policy); }
        else
        {
            Assert.NotNull(policy);
            Assert.Equal(new[] { TestEmailScenarioEndpoints.ArmPath, TestEmailScenarioEndpoints.ProcessPath }, timed.Select(endpoint => endpoint.RoutePattern.RawText).Order(StringComparer.Ordinal));
            Assert.All(timed, endpoint => {
                Assert.Equal(new[] { "POST" }, endpoint.Metadata.GetMetadata<IHttpMethodMetadata>()!.HttpMethods);
                Assert.Equal(TestEmailScenarioEndpoints.Policy, Assert.Single(endpoint.Metadata.GetOrderedMetadata<IAuthorizeData>()).Policy);
                Assert.Null(endpoint.Metadata.GetMetadata<IAllowAnonymous>());
            });
        }
        var hourly = Assert.Single(endpoints, endpoint => endpoint.RoutePattern.RawText == "/internal/refunds/run");
        Assert.Equal(RefundEndpoints.SchedulerPolicy, Assert.Single(hourly.Metadata.GetOrderedMetadata<IAuthorizeData>()).Policy);
    }

    [Fact]
    public void RefundLedgerAndNotificationHaveIndependentUniqueDecisionKeysAndRestrictForeignKeys()
    {
        var options = new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options;
        using var db = new AppDb(options);
        var ledger = db.Model.FindEntityType(typeof(CreditEntry))!;
        Assert.Contains(ledger.GetIndexes(), index => index.IsUnique && index.Properties.Select(property => property.Name).SequenceEqual(new[] { "DecisionId" }));
        Assert.Contains(ledger.GetIndexes(), index => index.IsUnique && index.Properties.Select(property => property.Name).SequenceEqual(new[] { "RefundedDecisionId" }));
        foreach (var name in new[] { "UserId", "DecisionId", "RefundedDecisionId" })
            Assert.Contains(ledger.GetForeignKeys(), key => key.Properties.Select(property => property.Name).SequenceEqual(new[] { name }));
        Assert.All(ledger.GetForeignKeys(), key => Assert.Equal(DeleteBehavior.Restrict, key.DeleteBehavior));
        var notification = db.Model.FindEntityType(typeof(UserNotification))!;
        Assert.Contains(notification.GetIndexes(), index => index.IsUnique && index.Properties.Select(property => property.Name).SequenceEqual(new[] { "DecisionId" }));
        foreach (var name in new[] { "UserId", "DecisionId" })
            Assert.Contains(notification.GetForeignKeys(), key => key.Properties.Select(property => property.Name).SequenceEqual(new[] { name }));
        Assert.All(notification.GetForeignKeys(), key => Assert.Equal(DeleteBehavior.Restrict, key.DeleteBehavior));
        Assert.True(db.Model.FindEntityType(typeof(Decision))!.FindProperty("RefundedAt")!.IsNullable);
        Assert.Equal("20261108-public-landing-and-like-refunds", SchemaUpgrade.LikeRefundsVersion);
        var sql = db.Database.GenerateCreateScript();
        Assert.Contains("IX_CreditEntries_RefundedDecisionId", sql);
        Assert.Contains("IX_UserNotifications_DecisionId", sql);
        Assert.Contains("IX_Decisions_Liked_RefundedAt_CreatedAt", sql);
    }
}
