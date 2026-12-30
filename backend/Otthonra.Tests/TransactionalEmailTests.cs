using System.IdentityModel.Tokens.Jwt;
using System.Security.Cryptography;
using System.Text.Json;
using Amazon;
using Amazon.Runtime;
using Amazon.SimpleEmailV2;
using Amazon.SimpleEmailV2.Model;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class TransactionalEmailTests
{
    private static readonly EmailSecrets Secrets = new("private-test-key-purpose-separation-0123456789");
    private static EmailSettings Settings() => new(true, "eu-central-1", "noreply@lakaspiac.com", "lakáspiac.com", "https://lakaspiac.com/", "key", "secret", true, ["owner@example.com"]);
    private static EmailSettings DevSettings(string? recipient = "dev-inbox@example.com", string environment = "test", bool development = false, bool capture = false)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
            ["Deployment:Environment"] = environment, ["Email:Enabled"] = "true", ["Email:Region"] = "eu-central-1",
            ["Email:FromAddress"] = "noreply@lakaspiac.com", ["Email:FromName"] = "lakáspiac.com", ["Email:PublicOrigin"] = "https://lakaspiac.com/",
            ["Email:AccessKeyId"] = "key", ["Email:SecretAccessKey"] = "secret", ["Email:AllowedRecipients"] = "dev-inbox@example.com",
            ["Email:DevRecipient"] = recipient, ["Tests:EnableEmailChecks"] = capture ? "true" : "false", ["Tests:EmailCaptureKey"] = new('k', 32)
        }).Build();
        return EmailSettings.From(config, DeploymentSettings.From(config, development ? "Development" : "Production"), development);
    }
    [Fact]
    public void DevRecipientRedirectsOnlyExplicitTestDeploymentsAndPreservesOrdinaryProductionRecipients()
    {
        var test = DevSettings(" DEV-INBOX@EXAMPLE.COM ");
        Assert.True(test.Ready);
        foreach (var original in new[] { "aktivitas-kereso@otthonra.local", "aktivitas-elado@otthonra.local", "new-account@other.example.com" })
        {
            Assert.True(test.Allows(original)); Assert.Equal("dev-inbox@example.com", test.DeliveryRecipient(original));
        }
        Assert.False(test.Allows("not an email"));
        Assert.False((test with { Enabled = false }).Allows("aktivitas-kereso@otthonra.local"));
        var production = DevSettings(environment: "production");
        Assert.True(production.Ready); Assert.Null(production.DevRecipient);
        Assert.True(production.Allows("new-account@other.example.com"));
        Assert.Equal("new-account@other.example.com", production.DeliveryRecipient("new-account@other.example.com"));
        Assert.False(production.Allows("aktivitas-kereso@otthonra.local"));
        var local = DevSettings(environment: "development", development: true);
        Assert.True(local.Ready); Assert.Null(local.DevRecipient);
        Assert.Equal("owner@example.com", local.DeliveryRecipient("owner@example.com"));
        Assert.False(local.Allows("owner@example.com"));
        var unchanged = DevSettings(recipient: null);
        Assert.True(unchanged.Allows("dev-inbox@example.com")); Assert.False(unchanged.Allows("aktivitas-kereso@otthonra.local"));
    }
    [Fact]
    public async Task DevRecipientCannotSendToInvalidReservedOrUnallowlistedDestinations()
    {
        using var sdk = new RecordingSes();
        var message = new OutgoingEmail(Guid.NewGuid(), "dev-inbox@example.com", "Subject", "Text", "<p>Text</p>");
        foreach (var recipient in new[] { "", "bad address", "other@example.com", "owner@otthonra.local", "owner@example.test", "owner@a.invalid", "owner@a.example" })
        {
            var settings = DevSettings(recipient);
            Assert.False(settings.Ready); Assert.False(settings.Allows(message.Recipient));
            using var transport = new SesEmailTransport(settings, sdk);
            await Assert.ThrowsAsync<InvalidOperationException>(() => transport.SendAsync(message, default));
        }
        var emptyList = DevSettings() with { AllowedRecipients = [] };
        Assert.False(emptyList.Ready); Assert.False(emptyList.Allows(message.Recipient));
        foreach (var recipient in new[] { "owner@otthonra.local", "owner@example.test", "owner@a.invalid", "owner@a.example" })
        {
            var settings = DevSettings(recipient) with { AllowedRecipients = [recipient] };
            Assert.False(settings.Ready); Assert.False(settings.Allows(message.Recipient));
            using var transport = new SesEmailTransport(settings, sdk);
            await Assert.ThrowsAsync<InvalidOperationException>(() => transport.SendAsync(message, default));
        }
        Assert.Equal(0, sdk.Count);
    }
    [Fact]
    public async Task DevSesDestinationChangesForEveryCategoryWhileLogicalAccountsAndCodesStaySeparate()
    {
        var settings = DevSettings(); using var sdk = new RecordingSes(); using var transport = new SesEmailTransport(settings, sdk);
        var now = DateTime.UtcNow;
        foreach (var email in new[] { "aktivitas-kereso@otthonra.local", "aktivitas-elado@otthonra.local" })
        {
            var user = new User { Email = email };
            foreach (var category in new[] { "verify", "reset", "contact", "match", "message", "discovery", "activity" })
            {
                var code = email.StartsWith("aktivitas-kereso", StringComparison.Ordinal) ? "123456" : "654321";
                var row = new EmailOutboxItem { UserId = user.Id, Recipient = email, Category = category, NotificationId = Guid.NewGuid(),
                    ProtectedToken = category is "verify" or "reset" ? Secrets.Protect(category == "verify" ? code : EmailSecrets.NewToken(), "account-token") : null };
                var mail = EmailDeliveryService.Compose(user, [row], settings, Secrets, now);
                await transport.SendAsync(mail, default);
                Assert.Equal(email, user.Email); Assert.Equal(email, row.Recipient); Assert.Equal(email, mail.Recipient);
                Assert.Equal("dev-inbox@example.com", Assert.Single(sdk.Request!.Destination.ToAddresses));
                Assert.Empty(sdk.Request.Destination.CcAddresses ?? []); Assert.Empty(sdk.Request.Destination.BccAddresses ?? []);
                if (category == "verify")
                {
                    Assert.Equal("Verifying it's you", sdk.Request.Content.Simple.Subject.Data);
                    Assert.DoesNotContain(code, sdk.Request.Content.Simple.Body.Text.Data);
                    Assert.Equal(code, Secrets.Unprotect(row.ProtectedToken!, "account-token"));
                }
            }
        }
        Assert.Equal(14, sdk.Count);
        using var production = new SesEmailTransport(DevSettings(environment: "production"), sdk);
        await production.SendAsync(new(Guid.NewGuid(), "actual-recipient@example.com", "Subject", "Text", "<p>Text</p>"), default);
        Assert.Equal("actual-recipient@example.com", Assert.Single(sdk.Request!.Destination.ToAddresses));
    }
    [Fact]
    public async Task DevRecipientNeverTurnsGuardedCaptureIntoAnExternalSesSend()
    {
        var settings = DevSettings(capture: true); using var sdk = new RecordingSes(); using var transport = new SesEmailTransport(settings, sdk);
        var message = new OutgoingEmail(Guid.NewGuid(), "aktivitas-kereso@otthonra.local", "Subject", "Text", "<p>Text</p>");
        Assert.True(settings.Capture); Assert.True(settings.Ready); Assert.True(settings.Allows(message.Recipient));
        Assert.Equal(message.Recipient, settings.DeliveryRecipient(message.Recipient));
        Assert.StartsWith("capture-", await transport.SendAsync(message, default)); Assert.Equal(0, sdk.Count);
    }
    [Fact]
    public void LiveDeliveryRequiresTrustedOriginCredentialsAndExplicitTestRecipient()
    {
        var settings = Settings(); Assert.True(settings.Ready); Assert.True(settings.Allows("owner@example.com"));
        Assert.False(settings.Allows("other@example.com"));
        foreach (var address in new[] { "owner@otthonra.local", "owner@example.test", "owner@a.invalid", "owner@a.example" }) Assert.False((settings with { Test = false }).Allows(address));
        foreach (var origin in new[] { "https://evil@example.com/", "https://lakaspiac.com/path", "https://lakaspiac.com/?x=1", "https://lakaspiac.com/#x", "http://lakaspiac.com/", "http://localhost/" })
            Assert.False((settings with { PublicOrigin = origin }).Ready);
        Assert.True((settings with { Development = true, PublicOrigin = "http://localhost:3000/" }).Ready);
        Assert.False((settings with { Enabled = false }).Ready); Assert.False((settings with { SecretAccessKey = "" }).Ready);
        Assert.False((settings with { AllowedRecipients = [] }).Ready);
        foreach (var address in new[] { "árvíz@example.com", "owner@példa.hu" })
        {
            Assert.False(EmailSettings.ValidAddress(address)); Assert.False((settings with { FromAddress = address }).Ready);
            Assert.Equal(400, Assert.Throws<ApiException>(() => AccountEmail.ValidateNewAddress(address)).Status);
        }
        AccountEmail.ValidateNewAddress("owner@xn--plda-bpa.hu");
    }
    [Fact]
    public void CaptureCannotBeEnabledInOrdinaryProductionOrWithoutSeparateLongSecret()
    {
        var data = new Dictionary<string, string?> { ["Tests:EnableEmailChecks"] = "true", ["Tests:EmailCaptureKey"] = new('k', 32) };
        var config = new ConfigurationBuilder().AddInMemoryCollection(data).Build();
        Assert.False(EmailSettings.From(config, new("production", false, false), false).Capture);
        Assert.True(EmailSettings.From(config, new("test", true, true), false).Capture);
        data["Tests:EmailCaptureKey"] = "short";
        Assert.False(EmailSettings.From(new ConfigurationBuilder().AddInMemoryCollection(data).Build(), new("test", true, true), false).Capture);
    }
    [Fact]
    public void AccountTokensAndCodesArePurposeSeparatedStableAndNotRecoverableFromLookupHash()
    {
        var raw = EmailSecrets.NewToken(); Assert.Matches("^[a-f0-9]{64}$", raw); Assert.NotEqual(raw, EmailSecrets.Hash(raw));
        var encrypted = Secrets.Protect(raw, "account-token"); Assert.DoesNotContain(raw, encrypted); Assert.Matches("^[A-Za-z0-9_-]+$", encrypted);
        Assert.Equal(raw, new EmailSecrets("private-test-key-purpose-separation-0123456789").Unprotect(encrypted, "account-token"));
        Assert.ThrowsAny<CryptographicException>(() => Secrets.Unprotect(encrypted, "unsubscribe"));
        Assert.ThrowsAny<CryptographicException>(() => new EmailSecrets("different-key").Unprotect(encrypted, "account-token"));
        var id = Guid.NewGuid(); Assert.NotEqual(Secrets.CodeHash(id, "nonce", "123456"), Secrets.CodeHash(Guid.NewGuid(), "nonce", "123456"));
        Assert.NotEqual(Secrets.CodeHash(id, "nonce", "123456"), Secrets.CodeHash(id, "other", "123456"));
        Assert.Matches("^[0-9]{6}$", EmailSecrets.NewCode());
    }
    [Fact]
    public void PendingSessionIsExplicitAndVerificationProducesDistinctFullScope()
    {
        var user = new User { Email = "owner@example.com" }; var sessions = new AccountSessions(new('k', 64));
        var pending = JsonSerializer.SerializeToElement(sessions.Create(user, Settings())); Assert.True(pending.GetProperty("verificationRequired").GetBoolean());
        var token = new JwtSecurityTokenHandler().ReadJwtToken(pending.GetProperty("accessToken").GetString());
        Assert.Equal("email-verification", token.Claims.Single(claim => claim.Type == "scope").Value);
        user.EmailVerifiedAt = DateTime.UtcNow; user.AuthVersion = 2;
        var full = JsonSerializer.SerializeToElement(sessions.Create(user, Settings())); Assert.False(full.GetProperty("verificationRequired").GetBoolean());
        token = new JwtSecurityTokenHandler().ReadJwtToken(full.GetProperty("accessToken").GetString());
        Assert.Equal("full", token.Claims.Single(claim => claim.Type == "scope").Value); Assert.Equal("2", token.Claims.Single(claim => claim.Type == "sv").Value);
    }
    [Fact]
    public void DevVerificationProbeReplaysTheUploadedContentExceptLogosForDifferentAccountsAndCodes()
    {
        var now = DateTime.UtcNow;
        foreach (var code in new[] { "000001", "000002" })
        {
            var user = new User { Email = "account-" + code + "@example.com" };
            var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "verify", ProtectedToken = Secrets.Protect(code, "account-token") };
            var protectedToken = row.ProtectedToken;
            var mail = EmailDeliveryService.Compose(user, [row], DevSettings(), Secrets, now);
            // Frozen hashes are from the decoded user-uploaded EML, including
            // its original CRLFs, historical code, greeting, links and illustration;
            // only the two logo elements are replaced with our wordmark.
            Assert.Equal("Verifying it's you", mail.Subject);
            Assert.Equal("d8b4576b374d6a946f53ea648ad91aaa1a52b0d5f6b4a09bd042b006b454f5f8", Digest(mail.Text));
            Assert.Equal("147ddc72448111448b9aedea81b2a208880af1220e5d74ed027189d547e3c534", Digest(mail.Html));
            Assert.DoesNotContain(code, mail.Text); Assert.DoesNotContain(code, mail.Html);
            Assert.Equal(row.Id, mail.Id); Assert.Equal(user.Email, mail.Recipient);
            Assert.Equal(user.Email, row.Recipient); Assert.Equal(protectedToken, row.ProtectedToken);
            Assert.Equal(code, Secrets.Unprotect(row.ProtectedToken!, "account-token"));
        }
        static string Digest(string value) => Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(value))).ToLowerInvariant();
    }
    [Theory]
    [InlineData("production", false, false, "dev-inbox@example.com")]
    [InlineData("production", true, false, "dev-inbox@example.com")]
    [InlineData("test", false, true, "dev-inbox@example.com")]
    [InlineData("test", false, false, null)]
    public void VerificationProbeLeavesProductionLocalCaptureAndUnredirectedMailUnchanged(string environment, bool development, bool capture, string? recipient)
    {
        var user = new User { Email = "owner@example.com" };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "verify", ProtectedToken = Secrets.Protect("123456", "account-token") };
        var mail = EmailDeliveryService.Compose(user, [row], DevSettings(recipient, environment, development, capture), Secrets, DateTime.UtcNow);
        Assert.Equal("lakáspiac.com – Erősítsd meg az e-mail-címedet", mail.Subject);
        Assert.Contains("\n\n123456", mail.Text); Assert.Contains("123456", mail.Html);
        Assert.DoesNotContain("Atlassian", mail.Text); Assert.DoesNotContain("Atlassian", mail.Html);
    }
    [Theory]
    [InlineData("reset")]
    [InlineData("contact")]
    [InlineData("match")]
    [InlineData("message")]
    [InlineData("discovery")]
    [InlineData("activity")]
    public void DevVerificationProbeDoesNotChangeOtherMailCategories(string category)
    {
        var user = new User { Email = "owner@example.com" };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = category, NotificationId = Guid.NewGuid(), ProtectedToken = category == "reset" ? Secrets.Protect(EmailSecrets.NewToken(), "account-token") : null };
        var mail = EmailDeliveryService.Compose(user, [row], DevSettings(), Secrets, DateTime.UtcNow);
        Assert.Equal("lakáspiac.com – " + TransactionalEmail.Subject(category), mail.Subject);
        Assert.DoesNotContain("Atlassian", mail.Text); Assert.DoesNotContain("Atlassian", mail.Html);
    }
    [Fact]
    public void VerificationMailContainsOnlyCodeWhileResetAndNotificationUseTrustedOwnLinks()
    {
        var user = new User { Email = "owner@example.com" }; var now = DateTime.UtcNow;
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "verify", ProtectedToken = Secrets.Protect("123456", "account-token") };
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, now);
        Assert.Contains("\n\n123456", mail.Text); Assert.Contains("123456", mail.Html); Assert.Contains("monospace", mail.Html); Assert.DoesNotContain("másol", mail.Html, StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("<a", mail.Html); Assert.DoesNotContain("http", mail.Text);
        row.Category = "reset"; var raw = EmailSecrets.NewToken(); row.ProtectedToken = Secrets.Protect(raw, "account-token");
        mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, now); Assert.Contains("https://lakaspiac.com/#reset-password?token=" + raw, mail.Text);
        row.Category = "message"; row.NotificationId = Guid.NewGuid();
        mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, now); Assert.Contains("#notifications?notification=" + row.NotificationId, mail.Text);
        Assert.DoesNotContain(user.Email, mail.Subject); Assert.DoesNotContain(raw, mail.Text);
        var unsubscribe = AccountEmail.UnsubscribeToken(user, "message", Secrets, now);
        Assert.Equal(user.Id, AccountEmail.DecodeUnsubscribe(unsubscribe, Secrets, now).UserId);
        Assert.Throws<ApiException>(() => AccountEmail.DecodeUnsubscribe(unsubscribe, Secrets, now.AddDays(91)));
    }
    [Fact]
    public async Task OfficialSesTransportSendsUtf8HtmlAndPlainTextAndNeverSendsSuppressedRecipient()
    {
        using var sdk = new RecordingSes(); using var transport = new SesEmailTransport(Settings(), sdk);
        var message = new OutgoingEmail(Guid.NewGuid(), "owner@example.com", "Magyar tárgy", "Árvíztűrő", "<p>Árvíztűrő</p>");
        Assert.Equal("provider-ack", await transport.SendAsync(message, default));
        Assert.Equal("UTF-8", sdk.Request!.Content.Simple.Subject.Charset); Assert.Equal(message.Text, sdk.Request.Content.Simple.Body.Text.Data);
        Assert.Equal(message.Html, sdk.Request.Content.Simple.Body.Html.Data); Assert.Equal(message.Id.ToString("N"), sdk.Request.EmailTags.Single().Value);
        static string DecodeName(string header) => string.Concat(System.Text.RegularExpressions.Regex.Matches(header, @"=\?UTF-8\?B\?([^?]+)\?=")
            .Select(match => System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(match.Groups[1].Value))));
        Assert.All(sdk.Request.FromEmailAddress, character => Assert.True(character <= 127));
        Assert.Equal(Settings().FromName, DecodeName(sdk.Request.FromEmailAddress));
        Assert.Equal(Settings().FromAddress, new System.Net.Mail.MailAddress(sdk.Request.FromEmailAddress).Address);
        using var longName = new SesEmailTransport(Settings() with { FromName = new string('Ő', 80) }, sdk);
        await longName.SendAsync(message, default);
        Assert.Equal(new string('Ő', 80), DecodeName(sdk.Request.FromEmailAddress));
        Assert.All(sdk.Request.FromEmailAddress.Split(' ').Where(part => part.StartsWith("=?")), part => Assert.True(part.Length <= 75));
        await Assert.ThrowsAsync<InvalidOperationException>(() => transport.SendAsync(message with { Recipient = "not-allowed@example.com" }, default)); Assert.Equal(2, sdk.Count);
    }
    private sealed class RecordingSes() : AmazonSimpleEmailServiceV2Client(new BasicAWSCredentials("fake", "fake"), RegionEndpoint.EUCentral1)
    {
        public SendEmailRequest? Request; public int Count;
        public override Task<SendEmailResponse> SendEmailAsync(SendEmailRequest request, CancellationToken cancellationToken = default)
        { Request = request; Count++; return Task.FromResult(new SendEmailResponse { MessageId = "provider-ack" }); }
    }
    [Fact]
    public void SchemaKeepsHashesOutboxLeasesAndUserPreferencesIndexedWithoutPlaintextCodes()
    {
        using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql("Server=localhost;Database=model;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
        var model = db.Database.GenerateCreateScript(); Assert.Contains("CREATE TABLE `EmailTokens`", model); Assert.Contains("CREATE TABLE `EmailOutbox`", model);
        Assert.Contains("CREATE TABLE `EmailDeliveryStates`", model); Assert.Contains("`EmailVerifiedAt` datetime(6) NULL", model); Assert.DoesNotContain("`Code`", model);
        Assert.Contains(db.Model.FindEntityType(typeof(EmailOutboxItem))!.GetIndexes(), index => index.IsUnique && index.Properties.Select(property => property.Name).SequenceEqual(new[] { "UserId", "EventKey" }));
        var prefs = new EmailPreferences(false, true, false, true, false); var user = new User(); prefs.Apply(user); Assert.Equal(prefs, EmailPreferences.For(user));
        Assert.False(prefs.Allows("message")); Assert.False(prefs.Allows("verify"));
    }

    // Invoked from an existing real MySQL fact; no extra matrix/job or duplicated setup.
    internal static async Task CheckDatabaseAsync(string connection, CancellationToken ct)
    {
        var options = new DbContextOptionsBuilder<AppDb>().UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))).Options;
        var settings = Settings() with { Capture = true }; var secrets = Secrets;
        var owner = new User { Email = "mail-" + Guid.NewGuid().ToString("N") + "@example.test", FirstName = "Email", PasswordHash = Passwords.Hash("abcdef"), EmailVerifiedAt = DateTime.UtcNow };
        var ids = new List<Guid>();
        AppDb Context() => new(options, settings);
        try
        {
            await using (var db = Context()) { db.Users.Add(owner); await db.SaveChangesAsync(ct); }
            // A rolled-back source event must not leave a deliverable outbox row.
            Guid rollbackId;
            await using (var db = Context())
            {
                await using var tx = await db.Database.BeginTransactionAsync(ct);
                var note = new UserNotification { UserId = owner.Id, Kind = "discovery_available", EventKey = "email-rollback:" + Guid.NewGuid(), CreatedAt = DateTime.UtcNow }; rollbackId = note.Id;
                db.UserNotifications.Add(note); await db.SaveChangesAsync(ct); Assert.Single(db.Set<EmailOutboxItem>().Local); await tx.RollbackAsync(ct);
            }
            await using (var db = Context()) Assert.False(await db.Set<EmailOutboxItem>().AnyAsync(row => row.NotificationId == rollbackId, ct));
            await using (var db = Context())
            {
                foreach (var number in Enumerable.Range(0, 3))
                {
                    var note = new UserNotification { UserId = owner.Id, Kind = "discovery_available", EventKey = "email-source:" + Guid.NewGuid(), CreatedAt = DateTime.UtcNow }; ids.Add(note.Id); db.UserNotifications.Add(note);
                }
                await db.SaveChangesAsync(ct); Assert.Equal(3, await db.Set<EmailOutboxItem>().CountAsync(row => row.UserId == owner.Id, ct));
                await db.Set<EmailOutboxItem>().Where(row => row.UserId == owner.Id).ExecuteUpdateAsync(setters => setters.SetProperty(row => row.AvailableAt, DateTime.UtcNow.AddSeconds(-1)), ct);
            }
            var transport = new RecordingTransport(); var services = new ServiceCollection().AddLogging().AddSingleton(settings).AddSingleton(secrets).AddSingleton(TimeProvider.System)
                .AddSingleton<ITransactionalEmailTransport>(transport).AddDbContext<AppDb>(builder => builder.UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0)))).AddSingleton<EmailDeliveryService>().BuildServiceProvider();
            await using (services)
            {
                var first = services.GetRequiredService<EmailDeliveryService>();
                var second = ActivatorUtilities.CreateInstance<EmailDeliveryService>(services);
                await Task.WhenAll(first.RunAsync(ct), second.RunAsync(ct)); Assert.Equal(1, transport.Count);
            }
            await using (var db = Context()) Assert.Equal(3, await db.Set<EmailOutboxItem>().CountAsync(row => row.UserId == owner.Id && row.Status == "sent", ct));
            // Five wrong attempts consume the challenge; a later challenge succeeds once only.
            owner.EmailVerifiedAt = null;
            await using (var db = Context())
            {
                await using var tx = await db.Database.BeginTransactionAsync(ct); var user = await AccountEmail.LockUserAsync(db, owner.Id, ct); user.EmailVerifiedAt = null;
                await AccountEmail.QueueAsync(db, user, "verify", settings, secrets, DateTime.UtcNow.AddMinutes(-2), ct); await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
            }
            string code;
            await using (var db = Context()) code = secrets.Unprotect((await db.Set<EmailOutboxItem>().SingleAsync(row => row.UserId == owner.Id && row.Category == "verify", ct)).ProtectedToken!, "account-token");
            var wrong = code == "000000" ? "111111" : "000000";
            for (var attempt = 0; attempt < 5; attempt++) { await using var db = Context(); await Assert.ThrowsAsync<ApiException>(() => AccountEmail.VerifyCodeAsync(db, owner.Id, wrong, secrets, ct)); }
            await using (var db = Context()) { await Assert.ThrowsAsync<ApiException>(() => AccountEmail.VerifyCodeAsync(db, owner.Id, code, secrets, ct)); }
            await using (var db = Context())
            {
                await using var tx = await db.Database.BeginTransactionAsync(ct); var user = await AccountEmail.LockUserAsync(db, owner.Id, ct);
                await AccountEmail.QueueAsync(db, user, "verify", settings, secrets, DateTime.UtcNow, ct); await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
                var latest = await db.Set<EmailOutboxItem>().Where(row => row.UserId == owner.Id && row.Category == "verify").OrderByDescending(row => row.CreatedAt).FirstAsync(ct);
                code = secrets.Unprotect(latest.ProtectedToken!, "account-token");
            }
            await using (var retryServices = new ServiceCollection().AddLogging().AddSingleton(settings).AddSingleton(secrets).AddSingleton(TimeProvider.System)
                .AddSingleton<ITransactionalEmailTransport>(transport).AddDbContext<AppDb>(builder => builder.UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))))
                .AddSingleton<EmailDeliveryService>().BuildServiceProvider())
                await retryServices.GetRequiredService<EmailDeliveryService>().RunAsync(ct, owner.Id);
            Assert.Equal(2, transport.Count); // One grouped discovery email, then the current OTP, never its superseded code.
            await using (var db = Context())
            {
                var challenges = await db.Set<EmailOutboxItem>().Where(row => row.UserId == owner.Id && row.Category == "verify").OrderBy(row => row.CreatedAt).ToArrayAsync(ct);
                Assert.Equal("suppressed", challenges[0].Status); Assert.Equal("sent", challenges[1].Status);
                Assert.NotNull((await AccountEmail.VerifyCodeAsync(db, owner.Id, code, secrets, ct)).EmailVerifiedAt);
            }
            await using (var db = Context())
            {
                var acknowledged = await AccountEmail.VerifyCodeAsync(db, owner.Id, code, secrets, ct);
                Assert.NotNull(acknowledged.EmailVerifiedAt);
                Assert.False(await db.Set<EmailToken>().AnyAsync(row => row.UserId == owner.Id && row.Purpose == "verify" && row.ConsumedAt == null, ct));
            }
        }
        finally
        {
            await using var db = Context(); await db.Set<EmailOutboxItem>().Where(row => row.UserId == owner.Id).ExecuteDeleteAsync(ct);
            await db.Set<EmailToken>().Where(row => row.UserId == owner.Id).ExecuteDeleteAsync(ct); await db.Set<EmailDeliveryState>().Where(row => row.UserId == owner.Id).ExecuteDeleteAsync(ct);
            await db.UserNotifications.Where(row => row.UserId == owner.Id).ExecuteDeleteAsync(ct); await db.Users.Where(row => row.Id == owner.Id).ExecuteDeleteAsync(ct);
        }
    }
    private sealed class RecordingTransport : ITransactionalEmailTransport
    {
        public int Count;
        public async Task<string> SendAsync(OutgoingEmail message, CancellationToken ct) { Interlocked.Increment(ref Count); await Task.Delay(50, ct); return "fake-ack"; }
    }
}
