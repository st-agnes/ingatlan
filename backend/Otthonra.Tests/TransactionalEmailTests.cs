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
    private const string DefaultGreeting = "Kedves Felhasználó,\n\n";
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
                    EventKey = "account:" + Secrets.CodeHash(user.Id, "nonce", code), CreatedAt = now,
                    ProtectedToken = category is "verify" or "reset" ? Secrets.Protect(category == "verify" ? code : EmailSecrets.NewToken(), "account-token") : null };
                var mail = EmailDeliveryService.Compose(user, [row], settings, Secrets, now);
                await transport.SendAsync(mail, default);
                Assert.Equal(email, user.Email); Assert.Equal(email, row.Recipient); Assert.Equal(email, mail.Recipient);
                Assert.Equal("dev-inbox@example.com", Assert.Single(sdk.Request!.Destination.ToAddresses));
                Assert.Empty(sdk.Request.Destination.CcAddresses ?? []); Assert.Empty(sdk.Request.Destination.BccAddresses ?? []);
                if (category == "verify") Assert.Contains(code, sdk.Request.Content.Simple.Body.Text.Data);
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
    public void AccountPreferencesHaveFourCategoriesAndNeverReadOrChangeLegacyDiscovery()
    {
        var user = new User { EmailDiscovery = false };
        var prefs = new EmailPreferences(false, true, false, false); prefs.Apply(user);
        Assert.Equal(prefs, EmailPreferences.For(user)); Assert.False(user.EmailDiscovery);
        user.EmailDiscovery = true; Assert.Equal(prefs, EmailPreferences.For(user));
        var json = JsonSerializer.Serialize(EmailPreferences.For(user), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal(new[] { "contactRequests", "matches", "messages", "accountActivity" }, JsonDocument.Parse(json).RootElement.EnumerateObject().Select(property => property.Name));
        var legacyInput = JsonSerializer.Deserialize<EmailPreferences>("{\"contactRequests\":true,\"matches\":false,\"messages\":true,\"accountActivity\":true,\"discovery\":false}", new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        legacyInput.Apply(user); Assert.True(user.EmailDiscovery); Assert.Equal(new EmailPreferences(true, false, true, true), EmailPreferences.For(user));
        Assert.False(prefs.Allows("discovery"));
    }
    [Theory]
    [InlineData("property")]
    [InlineData("search")]
    public void DiscoveryUnsubscribeProofTargetsOnlyTheNotificationProfileAndRejectsLegacyGlobalProof(string kind)
    {
        var user = new User { Email = "owner@example.com", ActiveKind = kind == "property" ? "search" : "property", ActiveEntityId = Guid.NewGuid() };
        var now = DateTime.UtcNow;
        var note = new UserNotification { UserId = user.Id, Kind = "discovery_available", EntityKind = kind, EntityId = Guid.NewGuid() };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "discovery", NotificationId = note.Id };
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, now, note);
        var value = System.Text.RegularExpressions.Regex.Match(mail.Text, @"#email-unsubscribe\?token=([A-Za-z0-9_-]+)").Groups[1].Value;
        var payload = AccountEmail.DecodeUnsubscribe(value, Secrets, now);
        Assert.Equal(user.Id, payload.UserId); Assert.Equal(user.Email, payload.Email); Assert.Equal("discovery", payload.Category);
        Assert.Equal(kind, payload.ProfileKind); Assert.Equal(note.EntityId, payload.ProfileId); Assert.NotEqual(user.ActiveEntityId, payload.ProfileId);
        Assert.ThrowsAny<CryptographicException>(() => Secrets.Unprotect(value, "account-token"));
        Assert.Throws<ApiException>(() => AccountEmail.DecodeUnsubscribe(value, Secrets, now.AddDays(91)));
        Assert.Throws<ApiException>(() => AccountEmail.DecodeUnsubscribe(Secrets.Protect(JsonSerializer.Serialize(payload), "verification-link"), Secrets, now));
        var legacy = Secrets.Protect(JsonSerializer.Serialize(new EmailUnsubscribePayload(user.Id, user.Email, "discovery", now.AddDays(90))), "unsubscribe");
        var error = Assert.Throws<ApiException>(() => AccountEmail.DecodeUnsubscribe(legacy, Secrets, now));
        Assert.Equal(400, error.Status); Assert.Contains("csengő", error.Message);
        foreach (var malformed in new[] { payload with { ProfileKind = "other" }, payload with { ProfileId = Guid.Empty }, payload with { ProfileId = null },
            payload with { Category = "message" }, payload with { UserId = Guid.Empty }, payload with { Email = "invalid" } })
            Assert.Throws<ApiException>(() => AccountEmail.DecodeUnsubscribe(Secrets.Protect(JsonSerializer.Serialize(malformed), "unsubscribe"), Secrets, now));
    }
    [Theory]
    [InlineData("missing")]
    [InlineData("kind")]
    [InlineData("id")]
    [InlineData("property")]
    [InlineData("search")]
    [InlineData("owner")]
    public async Task DiscoveryWithoutAnExactNotificationProfileNeverProducesAnUnsubscribeOrQueriesSubscriptions(string mismatch)
    {
        var user = new User { Email = "owner@example.com" };
        UserNotification? note = new() { UserId = user.Id, Kind = "discovery_available", EntityKind = "search", EntityId = Guid.NewGuid() };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "discovery", NotificationId = note.Id };
        if (mismatch == "missing") note = null;
        else if (mismatch == "kind") note.EntityKind = "other";
        else if (mismatch == "id") note.EntityId = Guid.Empty;
        else if (mismatch == "property") note.PropertyId = note.EntityId;
        else if (mismatch == "search") note.SearchRequestId = Guid.NewGuid();
        else note.UserId = Guid.NewGuid();
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, note);
        Assert.DoesNotContain("#email-unsubscribe", mail.Text); Assert.DoesNotContain("#email-unsubscribe", mail.Html);
        if (mismatch is not ("missing" or "owner"))
        {
            using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql("Server=localhost;Database=model;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
            Assert.False(await TransactionalEmail.DiscoveryEnabledAsync(db, note!, default));
            Assert.Equal(System.Data.ConnectionState.Closed, db.Database.GetDbConnection().State);
        }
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
    public void VerificationMailContainsCodeAndOneTrustedVerificationLinkWhileResetAndNotificationUseOwnLinks()
    {
        var user = new User { Email = "owner@example.com" }; var now = DateTime.UtcNow;
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "verify", CreatedAt = now,
            EventKey = "account:" + Secrets.CodeHash(user.Id, "nonce", "123456"), ProtectedToken = Secrets.Protect("123456", "account-token") };
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, now);
        Assert.Contains("\n\n123456", mail.Text); Assert.Contains("123456", mail.Html); Assert.Contains("monospace", mail.Html); Assert.DoesNotContain("másol", mail.Html, StringComparison.OrdinalIgnoreCase);
        var links = System.Text.RegularExpressions.Regex.Matches(mail.Text, @"https://lakaspiac\.com/#verify-email\?token=([A-Za-z0-9_-]+)");
        var link = Assert.Single(links.Cast<System.Text.RegularExpressions.Match>());
        Assert.Equal(1, System.Text.RegularExpressions.Regex.Matches(mail.Html, "#verify-email\\?token=").Count);
        var hrefs = System.Text.RegularExpressions.Regex.Matches(mail.Html, "<a\\b[^>]*href=\"([^\"]+)\"", System.Text.RegularExpressions.RegexOptions.IgnoreCase)
            .Select(match => System.Net.WebUtility.HtmlDecode(match.Groups[1].Value)).ToArray();
        Assert.Equal(1, hrefs.Count(href => href == link.Value));
        Assert.All(hrefs, href => Assert.Contains(href, new[] { link.Value, Settings().PublicOrigin + "#landing" }));
        Assert.Contains(link.Value, mail.Html); Assert.DoesNotContain("#reset-password", mail.Text); Assert.DoesNotContain("#email-unsubscribe", mail.Text);
        var proof = AccountEmail.DecodeVerificationLink(link.Groups[1].Value, Secrets, now);
        Assert.Equal(user.Id, proof.UserId); Assert.Equal(user.Email, proof.Email); Assert.Equal(row.EventKey[8..], proof.ChallengeHash);
        Assert.Equal(row.CreatedAt.AddMinutes(15), proof.ExpiresAt);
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
    public void VerificationLinkUsesOpaquePurposeSeparatedProofAndOriginalChallengeExpiry()
    {
        var user = new User { Email = "owner@example.com" }; var created = DateTime.UtcNow.AddMinutes(-10);
        var hash = Secrets.CodeHash(user.Id, "nonce", "123456");
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "verify", EventKey = "account:" + hash, CreatedAt = created };
        var link = AccountEmail.VerificationLink(user, row, Settings(), Secrets);
        Assert.StartsWith("https://lakaspiac.com/#verify-email?token=", link);
        var value = new Uri(link).Fragment["#verify-email?token=".Length..];
        Assert.Matches("^[A-Za-z0-9_-]{32,1024}$", value); Assert.DoesNotContain(user.Email, value); Assert.DoesNotContain(hash, value);
        var payload = AccountEmail.DecodeVerificationLink(value, Secrets, created.AddMinutes(14));
        Assert.Equal(user.Id, payload.UserId); Assert.Equal(user.Email, payload.Email); Assert.Equal(hash, payload.ChallengeHash);
        Assert.Equal(created.AddMinutes(15), payload.ExpiresAt);
        Assert.Throws<ApiException>(() => AccountEmail.DecodeVerificationLink(value, Secrets, created.AddMinutes(15)));
        Assert.ThrowsAny<CryptographicException>(() => Secrets.Unprotect(value, "account-token"));
        Assert.ThrowsAny<CryptographicException>(() => Secrets.Unprotect(value, "unsubscribe"));
        var laterLink = AccountEmail.VerificationLink(user, row, Settings(), Secrets);
        var laterValue = new Uri(laterLink).Fragment["#verify-email?token=".Length..];
        Assert.Equal(payload.ExpiresAt, AccountEmail.DecodeVerificationLink(laterValue, Secrets, created.AddMinutes(14)).ExpiresAt);
    }
    [Fact]
    public void VerificationLinkRejectsMalformedTamperedExpiredAndCrossPurposeProofs()
    {
        var now = DateTime.UtcNow;
        var payload = new EmailVerificationLinkPayload(Guid.NewGuid(), "owner@example.com", new('a', 64), now.AddMinutes(15));
        var value = Secrets.Protect(JsonSerializer.Serialize(payload), "verification-link");
        var tampered = (value[0] == 'A' ? "B" : "A") + value[1..];
        foreach (var invalid in new string?[] { null, "", "123456", new('a', 1025), new('+', 64), tampered,
            Secrets.Protect(JsonSerializer.Serialize(payload), "account-token"), Secrets.Protect(JsonSerializer.Serialize(payload), "unsubscribe") })
            Assert.Equal(400, Assert.Throws<ApiException>(() => AccountEmail.DecodeVerificationLink(invalid, Secrets, now)).Status);
        Assert.Equal(400, Assert.Throws<ApiException>(() => AccountEmail.DecodeVerificationLink(value, new EmailSecrets("other-test-secret"), now)).Status);
        foreach (var invalid in new[] { payload with { UserId = Guid.Empty }, payload with { Email = "not an email" },
            payload with { ChallengeHash = "123456" }, payload with { ExpiresAt = now } })
        {
            var proof = Secrets.Protect(JsonSerializer.Serialize(invalid), "verification-link");
            Assert.Equal(400, Assert.Throws<ApiException>(() => AccountEmail.DecodeVerificationLink(proof, Secrets, now)).Status);
        }
    }
    [Theory]
    [InlineData("https://evil@example.com/")]
    [InlineData("https://lakaspiac.com/path")]
    [InlineData("https://lakaspiac.com/?next=evil")]
    [InlineData("https://lakaspiac.com/#other")]
    [InlineData("http://lakaspiac.com/")]
    public void VerificationLinkRejectsUntrustedOriginsEvenWhenCaptureIsEnabled(string origin)
    {
        var user = new User { Email = "owner@example.com" };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "verify", EventKey = "account:" + new string('a', 64), CreatedAt = DateTime.UtcNow };
        Assert.Throws<InvalidOperationException>(() => AccountEmail.VerificationLink(user, row, Settings() with { PublicOrigin = origin, Capture = true }, Secrets));
    }
    [Theory]
    [InlineData("user")]
    [InlineData("email")]
    [InlineData("category")]
    [InlineData("event")]
    public void VerificationLinkRequiresTheSameAccountAddressAndChallengeOutbox(string mismatch)
    {
        var user = new User { Email = "owner@example.com" };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "verify", EventKey = "account:" + new string('a', 64), CreatedAt = DateTime.UtcNow };
        if (mismatch == "user") row.UserId = Guid.NewGuid();
        else if (mismatch == "email") row.Recipient = "other@example.com";
        else if (mismatch == "category") row.Category = "reset";
        else row.EventKey = "account:123456";
        Assert.Equal(400, Assert.Throws<ApiException>(() => AccountEmail.VerificationLink(user, row, Settings(), Secrets)).Status);
    }
    [Theory]
    [InlineData("incoming_like", "contact", null, "Júlia szeretné felvenni veled a kapcsolatot")]
    [InlineData("incoming_expiring", "contact", null, "Júlia kapcsolatfelvételi kérelme 24 órán belül lejár!")]
    [InlineData("match_created", "match", null, "Kölcsönös az érdeklődés! Júlia és te most már felvehetitek a kapcsolatot.")]
    [InlineData("message_received", "message", null, "Júlia üzenetet küldött neked")]
    [InlineData("discovery_available", "discovery", "search", "Új ingatlanok várnak rád")]
    [InlineData("discovery_available", "discovery", "property", "Új potenciális vevőket találtunk az ingatlanodhoz")]
    [InlineData("photo_expired", "activity", "property", "A hirdetésed képei lejártak - újítsd meg őket, míg nem késő!")]
    [InlineData("credit_added", "activity", null, "A fiókodban krediteket írtunk jóvá")]
    [InlineData("like_refund", "activity", null, "Kredit-visszatérítést kaptál")]
    [InlineData("feedback_refund", "activity", "property", "Kredit-visszatérítést kaptál")]
    [InlineData("feedback_received", "activity", "property", "Visszajelzés érkezett az ingatlanodra")]
    [InlineData("feedback_completed", "activity", "property", "Visszajelzés-csomagod lezárult")]
    [InlineData("feedback_expired", "activity", "property", "Visszajelzés-csomagod lezárult")]
    public void NotificationKindsSelectTheirExactSubject(string kind, string category, string? entityKind, string expected)
    {
        var notification = new UserNotification { Kind = kind, EntityKind = entityKind };
        Assert.Equal(category, TransactionalEmail.Category(kind));
        Assert.Equal(expected, TransactionalEmail.Subject(category, notification, "Júlia"));
    }
    [Fact]
    public void PersonalSubjectsUseOnlySanitizedGivenNamesAndNeverNotificationText()
    {
        var notification = new UserNotification { Kind = "message_received", Text = "Titkos teljes név, private@example.com, +36 30 123 4567" };
        var subject = TransactionalEmail.Subject("message", notification, " \r\nAnna-Mária\t \u200bJúlia ");
        Assert.Equal("Anna-Mária Júlia üzenetet küldött neked", subject);
        Assert.DoesNotContain("\r", subject); Assert.DoesNotContain("\n", subject);
        Assert.DoesNotContain("Titkos", subject); Assert.DoesNotContain("private@example.com", subject); Assert.DoesNotContain("123 4567", subject);
        foreach (var name in new string?[] { null, "", " \r\n\t ", "private@example.com", "+36 30 123 4567", "https://example.com", "<b>Júlia</b>", "Júlia\r\nBcc: other@example.com", new('a', 101) })
            Assert.Equal("Valaki üzenetet küldött neked", TransactionalEmail.Subject("message", notification, name));
    }
    [Theory]
    [InlineData("incoming_like", "contact", "Valaki szeretné felvenni veled a kapcsolatot")]
    [InlineData("incoming_expiring", "contact", "Valaki kapcsolatfelvételi kérelme 24 órán belül lejár!")]
    [InlineData("match_created", "match", "Kölcsönös az érdeklődés! Valaki és te most már felvehetitek a kapcsolatot.")]
    [InlineData("message_received", "message", "Valaki üzenetet küldött neked")]
    public void MissingCounterpartGivenNameUsesValakiForEveryPersonalSubject(string kind, string category, string expected)
    {
        Assert.Equal(expected, TransactionalEmail.Subject(category, new UserNotification { Kind = kind }));
    }
    [Fact]
    public void SubjectFallsBackWhenNotificationKindDoesNotBelongToCategoryOrDiscoveryKindIsUnknown()
    {
        Assert.Equal("Új kapcsolatfelvételi kérelem", TransactionalEmail.Subject("contact", new UserNotification { Kind = "message_received" }, "Júlia"));
        Assert.Equal("Új ajánlások várnak rád", TransactionalEmail.Subject("discovery", new UserNotification { Kind = "discovery_available", EntityKind = "other" }));
        Assert.Equal("Új ajánlások várnak rád", TransactionalEmail.Subject("discovery"));
    }
    [Theory]
    [InlineData("verify", "Erősítsd meg az e-mail-címedet")]
    [InlineData("reset", "Új jelszó beállítása")]
    public void AccountSubjectNamesRemainUnchanged(string category, string expected)
    {
        var user = new User { Email = "owner@example.com" };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = category,
            EventKey = "account:" + Secrets.CodeHash(user.Id, "nonce", "123456"), CreatedAt = DateTime.UtcNow,
            ProtectedToken = Secrets.Protect(category == "verify" ? "123456" : EmailSecrets.NewToken(), "account-token") };
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow);
        Assert.Equal("lakáspiac.com – " + expected, mail.Subject);
    }
    [Theory]
    [InlineData("search", "property", "Új ingatlanok várnak rád")]
    [InlineData("property", "search", "Új potenciális vevőket találtunk az ingatlanodhoz")]
    public void DiscoverySubjectUsesNotificationProfileEvenWhenAnotherKindIsActive(string entityKind, string activeKind, string expected)
    {
        var user = new User { Email = "owner@example.com", ActiveKind = activeKind, ActiveEntityId = Guid.NewGuid() };
        var notification = new UserNotification { UserId = user.Id, Kind = "discovery_available", EntityKind = entityKind, EntityId = Guid.NewGuid() };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "discovery", NotificationId = notification.Id };
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification);
        Assert.Equal("lakáspiac.com – " + expected, mail.Subject);
        Assert.Contains("#notifications?notification=" + notification.Id, mail.Text);
        Assert.DoesNotContain(user.ActiveEntityId.ToString()!, mail.Text);
    }
    [Theory]
    [InlineData("missing")]
    [InlineData("notification")]
    [InlineData("user")]
    public void ComposeIgnoresMissingOrUnrelatedNotificationContext(string mismatch)
    {
        var user = new User { Email = "owner@example.com" };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "message", NotificationId = Guid.NewGuid() };
        UserNotification? notification = new() { Id = row.NotificationId!.Value, UserId = user.Id, Kind = "message_received" };
        if (mismatch == "missing") notification = null;
        else if (mismatch == "notification") notification.Id = Guid.NewGuid();
        else notification.UserId = Guid.NewGuid();
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, "Júlia");
        Assert.Equal("lakáspiac.com – Új üzeneted érkezett", mail.Subject);
        Assert.DoesNotContain("Júlia", mail.Subject);
        Assert.Contains("#notifications?notification=" + row.NotificationId, mail.Text);
    }
    [Fact]
    public void DiscoveryBatchSubjectAndLinkStayOnFirstRowAndIgnoreLaterNotificationContext()
    {
        var user = new User { Email = "owner@example.com", ActiveKind = "property" };
        var firstNotification = new UserNotification { UserId = user.Id, Kind = "discovery_available", EntityKind = "search" };
        var laterNotification = new UserNotification { UserId = user.Id, Kind = "discovery_available", EntityKind = "property" };
        var first = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "discovery", NotificationId = firstNotification.Id };
        var later = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "discovery", NotificationId = laterNotification.Id };
        var now = DateTime.UtcNow;
        var mail = EmailDeliveryService.Compose(user, [first, later], Settings(), Secrets, now, firstNotification);
        Assert.Equal("lakáspiac.com – Új ingatlanok várnak rád", mail.Subject);
        Assert.Equal(first.Id, mail.Id); Assert.Equal(first.Recipient, mail.Recipient);
        Assert.Contains("#notifications?notification=" + first.NotificationId, mail.Text);
        Assert.Contains("#notifications?notification=" + first.NotificationId, mail.Html);
        Assert.DoesNotContain(later.NotificationId.ToString()!, mail.Text); Assert.DoesNotContain(later.NotificationId.ToString()!, mail.Html);
        mail = EmailDeliveryService.Compose(user, [first, later], Settings(), Secrets, now, laterNotification);
        Assert.Equal("lakáspiac.com – Új ajánlások várnak rád", mail.Subject);
        Assert.Contains("#notifications?notification=" + first.NotificationId, mail.Text);
        Assert.DoesNotContain(later.NotificationId.ToString()!, mail.Text);
    }
    [Fact]
    public void DiscoveryBatchIncludesEveryDistinctOwnedProfileAndOnlyItsScopedFooterLinks()
    {
        var user = new User { Email = "owner@example.com", ActiveKind = "search", ActiveEntityId = Guid.NewGuid() };
        var propertyId = Guid.NewGuid(); var searchId = Guid.NewGuid();
        UserNotification Note(string kind, Guid id, Guid? recipient = null) => new() { UserId = recipient ?? user.Id,
            Kind = "discovery_available", EntityKind = kind, EntityId = id };
        var property = Note("property", propertyId); var search = Note("search", searchId); var duplicate = Note("property", propertyId);
        var foreign = Note("search", Guid.NewGuid(), Guid.NewGuid()); var mismatched = Note("search", Guid.NewGuid());
        EmailOutboxItem Row(UserNotification note) => new() { UserId = user.Id, Recipient = user.Email, Category = "discovery", NotificationId = note.Id };
        EmailDiscoveryContext Context(UserNotification note, string title) => new(note, new(note.Id, user.Id, "", note.EntityKind!, title,
            PublicLanding.SourceKey(note.EntityKind!, note.EntityId!.Value), "", ""));
        var rows = new[] { Row(property), Row(search), Row(duplicate), Row(foreign), Row(mismatched) };
        var badContext = Context(mismatched, "Unrelated source");
        badContext = badContext with { Context = badContext.Context with { OwnPublicKey = PublicLanding.SourceKey("search", Guid.NewGuid()) } };
        var now = DateTime.UtcNow;
        var mail = EmailDeliveryService.Compose(user, rows, Settings(), Secrets, now, property, discoveryContexts: [
            Context(search, "Keresés & napfény"), Context(duplicate, "Duplicate profile"), Context(foreign, "Foreign profile"), badContext, Context(property, "Kert & lakás") ]);
        Assert.Equal("lakáspiac.com – Új ajánlások várnak rád", mail.Subject);
        Assert.Contains("Kert & lakás című hirdetésedhez új ingatlan-keresők jelentek meg", mail.Text);
        Assert.Contains("Keresés & napfény című keresésedhez új ingatlanok jelentek meg", mail.Text);
        Assert.Contains("#notifications?notification=" + property.Id, mail.Text); Assert.Contains("#notifications?notification=" + search.Id, mail.Text);
        Assert.DoesNotContain(duplicate.Id.ToString(), mail.Text); Assert.DoesNotContain("Duplicate profile", mail.Text);
        Assert.DoesNotContain("Foreign profile", mail.Text); Assert.DoesNotContain("Unrelated source", mail.Text);
        Assert.DoesNotContain(user.ActiveEntityId.ToString()!, mail.Text);
        var footerAt = mail.Html.IndexOf("<table role=\"presentation\"", mail.Html.IndexOf("<p>Üdvözlettel:", StringComparison.Ordinal), StringComparison.Ordinal);
        Assert.DoesNotContain("#email-unsubscribe", mail.Html[..footerAt]);
        Assert.Contains("leiratkozás (" + System.Net.WebUtility.HtmlEncode("Kert & lakás") + ")", mail.Html[footerAt..]);
        Assert.Contains("leiratkozás (" + System.Net.WebUtility.HtmlEncode("Keresés & napfény") + ")", mail.Html[footerAt..]);
        var values = System.Text.RegularExpressions.Regex.Matches(mail.Text, @"#email-unsubscribe\?token=([A-Za-z0-9_-]+)")
            .Select(match => AccountEmail.DecodeUnsubscribe(match.Groups[1].Value, Secrets, now)).ToArray();
        Assert.Equal(2, values.Length);
        Assert.Equal(new[] { ("property", (Guid?)propertyId), ("search", (Guid?)searchId) }, values.Select(value => (value.ProfileKind!, value.ProfileId)));
        Assert.All(values, value => { Assert.Equal(user.Id, value.UserId); Assert.Equal(user.Email, value.Email); Assert.Equal("discovery", value.Category); });
        Assert.Equal(2, System.Text.RegularExpressions.Regex.Matches(mail.Html[footerAt..], @"#email-unsubscribe\?token=").Count);
    }
    [Theory]
    [InlineData("recipient")]
    [InlineData("notification")]
    [InlineData("kind")]
    [InlineData("key")]
    public void DiscoveryBatchIgnoresUnrelatedSourceContextWithoutRenderingItsTitle(string mismatch)
    {
        var user = new User { Email = "owner@example.com" };
        var note = new UserNotification { UserId = user.Id, Kind = "discovery_available", EntityKind = "search", EntityId = Guid.NewGuid() };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "discovery", NotificationId = note.Id };
        var context = new EmailNotificationContext(note.Id, user.Id, "", "search", "Unrelated title", PublicLanding.SourceKey("search", note.EntityId!.Value), "", "");
        context = mismatch switch { "recipient" => context with { RecipientId = Guid.NewGuid() }, "notification" => context with { NotificationId = Guid.NewGuid() },
            "kind" => context with { OwnKind = "property" }, _ => context with { OwnPublicKey = PublicLanding.SourceKey("search", Guid.NewGuid()) } };
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, note, context: context,
            discoveryContexts: [new(note, context)]);
        Assert.DoesNotContain("Unrelated title", mail.Text); Assert.DoesNotContain("Unrelated title", mail.Html);
        Assert.Contains("#notifications?notification=" + note.Id, mail.Text);
    }
    [Fact]
    public void ContactTemplateEscapesTitlesAndScopesPublicListingAndDecisionLinksToItsNotification()
    {
        var user = new User { Email = "owner@example.com" };
        var notification = new UserNotification { UserId = user.Id, Kind = "incoming_like", EntityKind = "property", EntityId = Guid.NewGuid() };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "contact", NotificationId = notification.Id };
        var propertyId = Guid.NewGuid(); var searchId = Guid.NewGuid();
        var ownKey = PublicLanding.SourceKey("property", propertyId); var otherKey = PublicLanding.SourceKey("search", searchId);
        var now = new DateTime(2026, 12, 27, 11, 42, 0, DateTimeKind.Utc);
        var context = new EmailNotificationContext(notification.Id, user.Id, "Júlia", "property", "Kert & \"napfény\"", ownKey,
            "search", otherKey, now.AddMinutes(-7), now.AddDays(15).AddMinutes(-7));
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, now, notification, context: context);
        var baseLink = "https://lakaspiac.com/#notifications?notification=" + notification.Id;
        var ownLink = "https://lakaspiac.com/ingatlan/" + ownKey; var otherLink = "https://lakaspiac.com/kereses/" + otherKey;
        Assert.Contains("Júlia kapcsolatfelvételi kérelmet küldött neked", mail.Text);
        Assert.Contains("Saját hirdetésed: " + ownLink, mail.Text); Assert.Contains("Megtekintem: " + otherLink, mail.Text);
        Assert.StartsWith(DefaultGreeting + "Júlia kapcsolatfelvételi kérelmet küldött neked " + context.OwnTitle + " című", mail.Text);
        Assert.DoesNotContain("„" + context.OwnTitle + "”", mail.Text);
        Assert.Contains("Elfogadom: " + baseLink + "&action=accept", mail.Text);
        Assert.Contains("Elutasítom: " + baseLink + "&action=reject", mail.Text);
        Assert.Contains(System.Net.WebUtility.HtmlEncode(context.OwnTitle), mail.Html); Assert.DoesNotContain(context.OwnTitle, mail.Html);
        Assert.Contains("href=\"" + ownLink + "\"", mail.Html); Assert.Contains("href=\"" + otherLink + "\"", mail.Html);
        var dateTable = System.Text.RegularExpressions.Regex.Match(mail.Html, "<table\\b[^>]*>.*?</table>", System.Text.RegularExpressions.RegexOptions.Singleline).Value;
        Assert.Matches("<tr><td[^>]*>Érkezett: .*?<br>Lejár: .*?</td><td align=\"right\"[^>]*>.*?Megtekintem</a></td></tr>", dateTable);
        Assert.True(mail.Html.IndexOf(dateTable, StringComparison.Ordinal) < mail.Html.IndexOf("&amp;action=accept", StringComparison.Ordinal));
        Assert.DoesNotContain(">" + otherLink + "</a>", mail.Html);
        Assert.Equal(2, System.Text.RegularExpressions.Regex.Matches(mail.Html, System.Text.RegularExpressions.Regex.Escape(otherLink)).Count);
        var accept = System.Net.WebUtility.HtmlEncode(baseLink + "&action=accept");
        var reject = System.Net.WebUtility.HtmlEncode(baseLink + "&action=reject");
        Assert.Matches("<a href=\"" + System.Text.RegularExpressions.Regex.Escape(accept) + "\"[^>]*background:#df743f[^>]*>Elfogadom</a>", mail.Html);
        Assert.Matches("<a href=\"" + System.Text.RegularExpressions.Regex.Escape(reject) + "\"[^>]*background:#f2f3f0[^>]*>"
            + System.Text.RegularExpressions.Regex.Escape(System.Net.WebUtility.HtmlEncode("Elutasítom")) + "</a>", mail.Html);
        Assert.DoesNotContain(propertyId.ToString(), mail.Text); Assert.DoesNotContain(searchId.ToString(), mail.Text);
        var hrefs = System.Text.RegularExpressions.Regex.Matches(mail.Html, "href=\"([^\"]+)\"")
            .Select(match => System.Net.WebUtility.HtmlDecode(match.Groups[1].Value));
        Assert.All(hrefs, href => Assert.StartsWith("https://lakaspiac.com/", href));
        var invalidKey = context with { CounterpartPublicKey = "search-bad\" onclick=\"alert(1)" };
        var fallback = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, now, notification, context: invalidKey);
        Assert.Contains("Megtekintem: " + baseLink, fallback.Text); Assert.DoesNotContain("onclick=", fallback.Html);
    }
    [Fact]
    public void ExpiringContactUsesRequestMinutePrecisionBudapestDstDatesAndTodayWarning()
    {
        var user = new User { Email = "owner@example.com" };
        var arrived = new DateTime(2026, 3, 29, 0, 45, 0, DateTimeKind.Utc);
        var expires = new DateTime(2026, 3, 29, 1, 15, 0, DateTimeKind.Utc);
        var notification = new UserNotification { UserId = user.Id, Kind = "incoming_expiring", EntityKind = "search", CreatedAt = arrived.AddDays(2) };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "contact", NotificationId = notification.Id };
        var context = new EmailNotificationContext(notification.Id, user.Id, "Júlia", "search", "Kertvárosi otthon", PublicLanding.SourceKey("search", Guid.NewGuid()),
            "property", PublicLanding.SourceKey("property", Guid.NewGuid()), arrived, expires);
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, arrived.AddMinutes(20), notification, context: context);
        Assert.Contains("Júlia ma kapcsolatfelvételi kérelmet küldött", mail.Text);
        Assert.Contains("Érkezett: 2026. 03. 29. 01:45", mail.Text); Assert.Contains("Lejár: 2026. 03. 29. 03:15", mail.Text);
        Assert.Contains("Reagálj rá, míg nem késő!", mail.Text);
        Assert.Matches("<strong[^>]*background:#fff0df[^>]*>2026\\. 03\\. 29\\. 03:15</strong>", mail.Html);
        var dates = System.Text.RegularExpressions.Regex.Match(mail.Html, "<table\\b[^>]*>.*?</table>", System.Text.RegularExpressions.RegexOptions.Singleline).Value;
        Assert.DoesNotContain("width=\"100%\"", dates); Assert.DoesNotContain("align=\"right\"", dates);
        var view = System.Text.RegularExpressions.Regex.Match(dates, "<a\\b[^>]*>Megtekintem</a>").Value;
        Assert.NotEmpty(view); Assert.Contains("background:#eef6fa", view); Assert.Contains("border-radius:20px", view);
        Assert.DoesNotContain("2026. 03. 31.", mail.Text);
        var yesterday = context with { RequestCreatedAt = arrived.AddHours(-24).AddMinutes(-1) };
        var later = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, arrived, notification, context: yesterday);
        Assert.Contains("Júlia 1 napja kapcsolatfelvételi kérelmet küldött", later.Text);
    }
    [Theory]
    [InlineData("missing")]
    [InlineData("recipient")]
    [InlineData("kind")]
    [InlineData("later-notification")]
    [InlineData("dates")]
    public void ContactTemplateFallsBackWithoutMatchingFirstSourceRecipientSideAndRequestDates(string mismatch)
    {
        var user = new User { Email = "owner@example.com" }; var now = DateTime.UtcNow;
        var notification = new UserNotification { UserId = user.Id, Kind = "incoming_like", EntityKind = "property" };
        var laterNotification = new UserNotification { UserId = user.Id, Kind = "incoming_like", EntityKind = "property" };
        var first = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "contact", NotificationId = notification.Id };
        var later = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "contact", NotificationId = laterNotification.Id };
        EmailNotificationContext? context = new(notification.Id, user.Id, "Júlia", "property", "Másik hirdetés titkos címe",
            PublicLanding.SourceKey("property", Guid.NewGuid()), "search", PublicLanding.SourceKey("search", Guid.NewGuid()), now.AddDays(-1), now.AddDays(14));
        context = mismatch switch { "missing" => null, "recipient" => context with { RecipientId = Guid.NewGuid() },
            "kind" => context with { OwnKind = "search" }, "later-notification" => context with { NotificationId = laterNotification.Id },
            _ => context with { RequestCreatedAt = null } };
        var mail = EmailDeliveryService.Compose(user, [first, later], Settings(), Secrets, now, notification, context: context);
        Assert.Contains("Új kapcsolatfelvételi kérelmed érkezett. A részleteket a fiókodban találod.", mail.Text);
        Assert.Contains("#notifications?notification=" + notification.Id, mail.Text);
        Assert.DoesNotContain(laterNotification.Id.ToString(), mail.Text); Assert.DoesNotContain("Másik hirdetés titkos címe", mail.Text);
        Assert.DoesNotContain("&action=", mail.Text); Assert.DoesNotContain("Elfogadom", mail.Html); Assert.DoesNotContain("Érkezett:", mail.Text);
    }
    [Theory]
    [InlineData("match_created", "match", 1, "Vegyétek fel a kapcsolatot, és beszéljétek meg a következő lépést!", "Kapcsolatfelvétel")]
    [InlineData("message_received", "message", 1, "Új üzeneted érkezett.", "Megtekintés")]
    [InlineData("message_received", "message", 2, "Új üzeneteid érkeztek.", "Megtekintés")]
    public void MatchAndMessageButtonsPreserveBodyAndOpenFirstSourceMessageIntent(string kind, string category, int count, string body, string label)
    {
        var user = new User { Email = "owner@example.com" };
        var notification = new UserNotification { UserId = user.Id, Kind = kind };
        var first = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = category, NotificationId = notification.Id };
        var later = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = category, NotificationId = Guid.NewGuid() };
        EmailOutboxItem[] rows = count == 1 ? [first] : [first, later];
        var mail = EmailDeliveryService.Compose(user, rows, Settings(), Secrets, DateTime.UtcNow, notification, "Júlia");
        var link = "https://lakaspiac.com/#notifications?notification=" + notification.Id + "&view=messages";
        Assert.StartsWith(DefaultGreeting + body + "\n\n" + label + ": " + link, mail.Text);
        Assert.Contains(System.Net.WebUtility.HtmlEncode(body), mail.Html);
        Assert.Matches("<a href=\"" + System.Text.RegularExpressions.Regex.Escape(System.Net.WebUtility.HtmlEncode(link)) + "\"[^>]*background:#df743f[^>]*>"
            + System.Text.RegularExpressions.Regex.Escape(System.Net.WebUtility.HtmlEncode(label)) + "</a>", mail.Html);
        Assert.DoesNotContain(later.NotificationId.ToString()!, mail.Text); Assert.DoesNotContain("&action=", mail.Text);
        Assert.Contains("#email-unsubscribe?token=", mail.Text);
        Assert.DoesNotContain("olvasatlan", mail.Text, StringComparison.OrdinalIgnoreCase);
    }
    [Theory]
    [InlineData("property")]
    [InlineData("search")]
    public void MatchEmailShowsOwnListingFirstAndTheExactOtherListingBeforeItsConversationButton(string ownKind)
    {
        var user = new User { Email = "owner@example.com", FirstName = "Ágnes", ActiveKind = ownKind == "property" ? "search" : "property", ActiveEntityId = Guid.NewGuid() };
        var propertyId = Guid.NewGuid(); var searchId = Guid.NewGuid();
        var property = new EmailListingPreview("property", "Kert & napfény", PublicLanding.SourceKey("property", propertyId), "Debrecen",
            ["Lakás", "68 000 000 Ft", "62 m²", "3 szoba"], "https://cdn.example.com/photo.jpg");
        var search = new EmailListingPreview("search", "Csendes otthont keresek", PublicLanding.SourceKey("search", searchId), "Debrecen",
            ["Lakás", "Legfeljebb 88 000 000 Ft", "Legalább 45 m²", "Legalább 2 szoba"]);
        var own = ownKind == "property" ? property : search; var other = ownKind == "property" ? search : property;
        var notification = new UserNotification { UserId = user.Id, Kind = "match_created", MatchId = Guid.NewGuid(),
            EntityKind = ownKind, EntityId = ownKind == "property" ? propertyId : searchId, PropertyId = propertyId, SearchRequestId = searchId };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "match", NotificationId = notification.Id };
        var context = new EmailNotificationContext(notification.Id, user.Id, "Bence", ownKind, own.Title, own.PublicKey, other.Kind, other.PublicKey,
            OwnListing: own, CounterpartListing: other);
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, context: context);
        const string heading = "Kölcsönös az érdeklődés! Bence és te most már felvehetitek a kapcsolatot.";
        var introduction = ownKind == "property" ? "Az ingatlanod párba állt Bence keresésével." : "A keresésed párba állt Bence ingatlanával.";
        var ownLink = "https://lakaspiac.com" + PublicSeo.Path(own.Kind, own.PublicKey);
        var otherLink = "https://lakaspiac.com" + PublicSeo.Path(other.Kind, other.PublicKey);
        Assert.Equal("lakáspiac.com – " + heading, mail.Subject);
        Assert.Contains("<h1 style=\"font-size:24px;line-height:1.3;\">" + System.Net.WebUtility.HtmlEncode(heading) + "</h1>", mail.Html);
        Assert.StartsWith("Kedves Ágnes,\n\n" + introduction + "\n\nSaját hirdetésed: " + own.Title, mail.Text);
        Assert.True(mail.Text.IndexOf(ownLink, StringComparison.Ordinal) < mail.Text.IndexOf(otherLink, StringComparison.Ordinal));
        var ownCard = mail.Html.IndexOf("class=\"email-match-card\" href=\"" + ownLink, StringComparison.Ordinal);
        var otherCard = mail.Html.IndexOf("class=\"email-match-card\" href=\"" + otherLink, StringComparison.Ordinal);
        Assert.True(ownCard >= 0 && otherCard > ownCard);
        Assert.Contains("&#128279;", mail.Html); Assert.Contains("&#128269;", mail.Html);
        Assert.Contains("src=\"https://cdn.example.com/photo.jpg\"", mail.Html);
        Assert.Contains(System.Net.WebUtility.HtmlEncode(property.Title), mail.Html);
        Assert.DoesNotContain("<svg", mail.Html); Assert.DoesNotContain("<script", mail.Html);
        Assert.True(otherCard < mail.Html.IndexOf(System.Net.WebUtility.HtmlEncode("Vegyétek fel a kapcsolatot, és beszéljétek meg a következő lépést!"), StringComparison.Ordinal));
        Assert.Contains("Kapcsolatfelvétel: https://lakaspiac.com/#notifications?notification=" + notification.Id + "&view=messages", mail.Text);
        Assert.DoesNotContain(user.ActiveEntityId.ToString()!, mail.Text);
    }
    [Theory]
    [InlineData("missing")]
    [InlineData("kind")]
    [InlineData("key")]
    [InlineData("match")]
    public void MatchCardsDoNotRenderAnUnrelatedOrUnavailablePreview(string mismatch)
    {
        var user = new User { Email = "owner@example.com" };
        var propertyKey = PublicLanding.SourceKey("property", Guid.NewGuid()); var searchKey = PublicLanding.SourceKey("search", Guid.NewGuid());
        var notification = new UserNotification { UserId = user.Id, Kind = "match_created", EntityKind = "property", MatchId = Guid.NewGuid() };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "match", NotificationId = notification.Id };
        EmailListingPreview? unrelated = new("property", "Másik fiók titkos hirdetése", propertyKey, "Titkos helyszín", ["Titkos paraméter"], "https://cdn.example.com/secret.jpg");
        unrelated = mismatch switch { "missing" => null, "kind" => unrelated with { Kind = "search" },
            "key" => unrelated with { PublicKey = PublicLanding.SourceKey("property", Guid.NewGuid()) }, _ => unrelated };
        if (mismatch == "match") notification.MatchId = null;
        var context = new EmailNotificationContext(notification.Id, user.Id, "Bence", "property", "Saját ingatlanom", propertyKey, "search", searchKey,
            OwnListing: unrelated, CounterpartListing: new("search", "Kapcsolódó keresés", searchKey, "Debrecen", ["Lakás"]));
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, context: context);
        Assert.DoesNotContain("Másik fiók", mail.Text); Assert.DoesNotContain("Titkos", mail.Text);
        Assert.DoesNotContain("secret.jpg", mail.Html); Assert.DoesNotContain("Titkos", mail.Html);
        if (mismatch == "match") Assert.DoesNotContain("email-match-pair", mail.Html);
        else Assert.Contains("Ez a hirdetés már nem érhető el.", mail.Text);
        Assert.Contains("&view=messages", mail.Text);
    }
    [Fact]
    public void MatchPropertyPreviewUsesOnlyVisiblePaidPhotosAndCoarseLocation()
    {
        var now = new DateTime(2026, 12, 31, 10, 0, 0, DateTimeKind.Utc);
        const string expired = "https://cdn.example.com/expired.jpg", visible = "https://cdn.example.com/visible.jpg";
        var property = new Property { LocationId = "city:Debrecen", City = "Debrecen", Title = "Eladó lakás", Type = "Lakás",
            Price = 68_000_000m, Area = 62m, Rooms = 3m, WholeRooms = 2, HalfRooms = 2, HouseNumber = "17/C",
            ImagesJson = JsonSerializer.Serialize(new[] { expired, visible, "http://cdn.example.com/insecure.jpg" }) };
        PropertyPhotoTerms.Write(property, [new PaidPhotoSlot(Guid.NewGuid(), expired, now.AddSeconds(-1))]);
        var preview = Assert.IsType<EmailListingPreview>(EmailDeliveryService.PropertyListingPreview(property, now));
        Assert.Equal(visible, preview.ImageUrl); Assert.Equal("Debrecen", preview.Location);
        Assert.DoesNotContain(property.HouseNumber, preview.Location); Assert.Contains("2 egész + 2 fél szoba", preview.Parameters);
        Assert.Equal(PublicLanding.SourceKey("property", property.Id), preview.PublicKey);
        property.Archived = true; Assert.Null(EmailDeliveryService.PropertyListingPreview(property, now));
    }
    [Fact]
    public void MatchSearchPreviewNeverDisclosesTheCounterpartsPrivateMaximum()
    {
        var search = new SearchRequest { LocationIdsJson = JsonSerializer.Serialize(new[] { "city:Debrecen" }), Type = "Lakás", Title = "Lakást keresek",
            MinPrice = 40_000_000m, MaxPrice = 123_456_789m, PublicMaxPrice = 88_000_000m, MinArea = 45m, MaxArea = 80m, MinRooms = 2m, MaxRooms = 4m };
        var other = Assert.IsType<EmailListingPreview>(EmailDeliveryService.SearchListingPreview(search));
        var own = Assert.IsType<EmailListingPreview>(EmailDeliveryService.SearchListingPreview(search, own: true));
        var culture = System.Globalization.CultureInfo.GetCultureInfo("hu-HU");
        var secret = search.MaxPrice.Value.ToString("#,0.##", culture); var advertised = search.PublicMaxPrice.Value.ToString("#,0.##", culture);
        Assert.DoesNotContain(other.Parameters, value => value.Contains(secret, StringComparison.Ordinal));
        Assert.Contains(other.Parameters, value => value.Contains(advertised, StringComparison.Ordinal));
        Assert.Contains(own.Parameters, value => value.Contains(secret, StringComparison.Ordinal));
        Assert.Null(other.ImageUrl); Assert.Equal("Debrecen", other.Location);
        search.Archived = true; Assert.Null(EmailDeliveryService.SearchListingPreview(search));
    }
    [Theory]
    [InlineData("discovery_available", "search", "című keresésedhez új ingatlanok jelentek meg", "Megtekintés")]
    [InlineData("discovery_available", "property", "című hirdetésedhez új ingatlan-keresők jelentek meg a lakáspiac.com-on. Nézd meg, kik keresnek olyan ingatlant, mint a tied, és vedd fel velük a kapcsolatot!", "Megtekintés")]
    [InlineData("feedback_received", "property", "Egy ingatlan-kereső visszajelzést adott", "Megtekintés")]
    [InlineData("feedback_completed", "property", "beérkezett az összes, általad igényelt visszajelzés", "Megtekintés")]
    [InlineData("feedback_expired", "property", "igényelt visszajelzés-csomagod lezárult", "Eredmények megtekintése")]
    public void ProfileNotificationBodiesUseTheirOwnedSourceTitleAndExplicitNotificationButton(string kind, string ownKind, string sentence, string label)
    {
        var user = new User { Email = "owner@example.com", ActiveKind = ownKind == "property" ? "search" : "property", ActiveEntityId = Guid.NewGuid() };
        var notification = new UserNotification { UserId = user.Id, Kind = kind, EntityKind = ownKind,
            EntityId = Guid.NewGuid(), Text = "Titkos üzenetszöveg private@example.com" };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = TransactionalEmail.Category(kind)!, NotificationId = notification.Id };
        var key = PublicLanding.SourceKey(ownKind, notification.EntityId!.Value);
        var context = new EmailNotificationContext(notification.Id, user.Id, "", ownKind, "Kert & napfény", key, "", "",
            RequestedFeedback: 20, ReceivedFeedback: 20, FeedbackExpiresAt: new DateTime(2026, 6, 1, 22, 30, 0, DateTimeKind.Utc));
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, context: context);
        var link = "https://lakaspiac.com/#notifications?notification=" + notification.Id;
        var ownLink = "https://lakaspiac.com" + PublicSeo.Path(ownKind, key);
        Assert.Contains(sentence, mail.Text); Assert.Contains(context.OwnTitle, mail.Text);
        if (kind is "feedback_completed" or "feedback_expired")
        {
            Assert.Contains("visszajelzés-csomagod lezárult.", mail.Text);
            Assert.DoesNotContain("visszajelzés-csomag lejárt", mail.Text);
        }
        Assert.DoesNotContain("„" + context.OwnTitle + "”", mail.Text);
        Assert.DoesNotContain("A " + context.OwnTitle + " című", mail.Text);
        Assert.DoesNotContain("a " + context.OwnTitle + " című", mail.Text);
        Assert.DoesNotContain("A(z) " + context.OwnTitle + " című", mail.Text);
        Assert.DoesNotContain("„<a", mail.Html);
        Assert.Contains(label + ": " + link, mail.Text);
        Assert.Contains("href=\"" + ownLink + "\">" + System.Net.WebUtility.HtmlEncode(context.OwnTitle) + "</a>", mail.Html);
        Assert.Matches("<a href=\"" + System.Text.RegularExpressions.Regex.Escape(link) + "\"[^>]*background:#df743f[^>]*>"
            + System.Text.RegularExpressions.Regex.Escape(System.Net.WebUtility.HtmlEncode(label)) + "</a>", mail.Html);
        Assert.DoesNotContain("private@example.com", mail.Text); Assert.DoesNotContain("Titkos", mail.Html);
        Assert.DoesNotContain(user.ActiveEntityId.ToString()!, mail.Text); Assert.DoesNotContain("&action=", mail.Text);
    }
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    [InlineData(null)]
    public void CreditBodyCallsTheCreditAPurchaseOnlyWhenItsOwnedOrderWasConfirmed(bool? purchased)
    {
        var user = new User { Email = "owner@example.com" };
        var notification = new UserNotification { UserId = user.Id, Kind = "credit_added", Amount = 31 };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "activity", NotificationId = notification.Id };
        var context = new EmailNotificationContext(notification.Id, user.Id, "", "", "", "", "", "",
            CreditedAmount: 31, PurchasedCredits: purchased);
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, context: context);
        if (purchased == true) Assert.StartsWith(DefaultGreeting + "Megvásárolt kreditjeidet jóváírtuk.", mail.Text);
        else
        {
            Assert.StartsWith(DefaultGreeting + "31 kreditet jóváírtunk a fiókodban.", mail.Text);
            Assert.DoesNotContain("Megvásárolt", mail.Text); Assert.DoesNotContain("Megvásárolt", mail.Html);
        }
        Assert.Contains("#notifications?notification=" + notification.Id, mail.Text);
        Assert.DoesNotContain("egyenleged nőtt", mail.Text);
    }
    [Fact]
    public void ExpiredPhotoBodyPreservesFourteenDayGraceAndLinksItsOwnedTitleAndRenewalButton()
    {
        var user = new User { Email = "owner@example.com", ActiveKind = "search", ActiveEntityId = Guid.NewGuid() };
        var propertyId = Guid.NewGuid();
        var notification = new UserNotification { UserId = user.Id, Kind = "photo_expired", EntityKind = "property", EntityId = propertyId, PropertyId = propertyId };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "activity", NotificationId = notification.Id };
        var key = PublicLanding.SourceKey("property", propertyId);
        var context = new EmailNotificationContext(notification.Id, user.Id, "", "property", "Kert & napfény", key, "", "");
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, context: context);
        const string subject = "A hirdetésed képei lejártak - újítsd meg őket, míg nem késő!";
        var body = context.OwnTitle + " című hirdetésed képei lejártak, és 14 napon belül törlésre kerülnek. Ha el akarod kerülni a végleges törlést, újítsd meg a képeidet!";
        var link = "https://lakaspiac.com/#notifications?notification=" + notification.Id;
        Assert.Equal("lakáspiac.com – " + subject, mail.Subject);
        Assert.StartsWith(DefaultGreeting + body + "\n\nKépek megújítása: " + link, mail.Text);
        Assert.Contains("href=\"https://lakaspiac.com/ingatlan/" + key + "\">" + System.Net.WebUtility.HtmlEncode(context.OwnTitle) + "</a>", mail.Html);
        var decodedHtml = System.Net.WebUtility.HtmlDecode(mail.Html);
        Assert.Contains("című hirdetésed képei lejártak, és 14 napon belül törlésre kerülnek.", decodedHtml);
        Assert.Contains("Ha el akarod kerülni a végleges törlést, újítsd meg a képeidet!", decodedHtml);
        Assert.Matches("<a href=\"" + System.Text.RegularExpressions.Regex.Escape(link) + "\"[^>]*background:#df743f[^>]*>"
            + System.Text.RegularExpressions.Regex.Escape(System.Net.WebUtility.HtmlEncode("Képek megújítása")) + "</a>", mail.Html);
        Assert.DoesNotContain(user.ActiveEntityId.ToString()!, mail.Text); Assert.DoesNotContain(propertyId.ToString(), mail.Text);
        Assert.DoesNotContain("1 héten belül", mail.Text); Assert.DoesNotContain("&action=", mail.Text);
    }
    [Theory]
    [InlineData(1)]
    [InlineData(23)]
    [InlineData(250)]
    public void LikeRefundBodyUsesConfirmedInactiveCopyAndExactRefundAmountWithFinanceNotificationLink(int amount)
    {
        var user = new User { Email = "owner@example.com" };
        var notification = new UserNotification { UserId = user.Id, Kind = "like_refund", EntityKind = "search", Amount = amount };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "activity", NotificationId = notification.Id };
        var context = new EmailNotificationContext(notification.Id, user.Id, "", "search", "Saját keresés", PublicLanding.SourceKey("search", Guid.NewGuid()), "", "", CreditedAmount: amount);
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, context: context);
        var body = "Egy kapcsolatfelvételi kérelmed nem ért célt, mert a másik fél inaktívvá vált, ezért "
            + amount.ToString(System.Globalization.CultureInfo.InvariantCulture) + " kreditet visszatérítettünk.";
        var link = "https://lakaspiac.com/#notifications?notification=" + notification.Id;
        Assert.StartsWith(DefaultGreeting + body + "\n\nMegtekintés: " + link, mail.Text);
        Assert.Contains(System.Net.WebUtility.HtmlEncode(body), mail.Html);
        Assert.Matches("<a href=\"" + System.Text.RegularExpressions.Regex.Escape(link) + "\"[^>]*background:#df743f[^>]*>"
            + System.Text.RegularExpressions.Regex.Escape(System.Net.WebUtility.HtmlEncode("Megtekintés")) + "</a>", mail.Html);
        Assert.DoesNotContain("XX kreditet", mail.Text); Assert.DoesNotContain("Saját keresés", mail.Text);
        Assert.DoesNotContain("&action=", mail.Text);
    }
    [Theory]
    [InlineData("missing-amount")]
    [InlineData("zero-amount")]
    [InlineData("wrong-recipient")]
    [InlineData("wrong-source")]
    public void LikeRefundBodyFallsBackWithoutItsConfirmedAmountAndOwnedSource(string mismatch)
    {
        var user = new User { Email = "owner@example.com" };
        var notification = new UserNotification { UserId = user.Id, Kind = "like_refund", EntityKind = "property", Amount = 23 };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "activity", NotificationId = notification.Id };
        var context = new EmailNotificationContext(notification.Id, user.Id, "", "property", "Saját ingatlan", PublicLanding.SourceKey("property", Guid.NewGuid()), "", "", CreditedAmount: 23);
        context = mismatch switch { "missing-amount" => context with { CreditedAmount = null }, "zero-amount" => context with { CreditedAmount = 0 },
            "wrong-recipient" => context with { RecipientId = Guid.NewGuid() }, _ => context with { NotificationId = Guid.NewGuid() } };
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, context: context);
        Assert.StartsWith(DefaultGreeting + "Új rendszerértesítésed érkezett. A részleteket a fiókodban találod.", mail.Text);
        Assert.DoesNotContain("inaktívvá vált", mail.Text); Assert.DoesNotContain("23 kreditet", mail.Text);
        Assert.Contains("#notifications?notification=" + notification.Id, mail.Text);
    }
    [Fact]
    public void FeedbackRefundBodyUsesPackageCutoffAcceptedAnswerCountAndExactRefundAmount()
    {
        var user = new User { Email = "owner@example.com" };
        var processedAt = new DateTime(2030, 1, 15, 12, 0, 0, DateTimeKind.Utc);
        var notification = new UserNotification { UserId = user.Id, Kind = "feedback_refund", EntityKind = "property", Amount = 13, CreatedAt = processedAt };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "activity", NotificationId = notification.Id };
        var key = PublicLanding.SourceKey("property", Guid.NewGuid());
        var context = new EmailNotificationContext(notification.Id, user.Id, "", "property", "Kert & napfény", key, "", "",
            CreditedAmount: 13, RequestedFeedback: 20, ReceivedFeedback: 7,
            FeedbackExpiresAt: new DateTime(2026, 6, 1, 22, 30, 0, DateTimeKind.Utc));
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, processedAt, notification, context: context);
        Assert.Contains("lejáratig (2026. 06. 02.)", mail.Text);
        Assert.StartsWith(DefaultGreeting + context.OwnTitle + " című", mail.Text);
        Assert.Contains("Igényelt visszajelzések: 20\nBeérkezett visszajelzések: 7\nJóváírt kreditek: 13", mail.Text);
        Assert.Contains("Igényelt visszajelzések: <strong>20</strong>", mail.Html);
        Assert.Contains("Beérkezett visszajelzések: <strong>7</strong>", mail.Html);
        Assert.Contains("Jóváírt kreditek: <strong>13</strong>", mail.Html);
        Assert.Contains("href=\"https://lakaspiac.com/ingatlan/" + key + "\">" + System.Net.WebUtility.HtmlEncode(context.OwnTitle) + "</a>", mail.Html);
        Assert.DoesNotContain("2030. 01. 15.", mail.Text);
        Assert.Contains("Megtekintés: https://lakaspiac.com/#notifications?notification=" + notification.Id, mail.Text);
    }
    [Theory]
    [InlineData("missing")]
    [InlineData("recipient")]
    [InlineData("source")]
    [InlineData("side")]
    [InlineData("category")]
    public void ProfileBodyFallsBackWithoutMatchingSourceRecipientSideAndCategory(string mismatch)
    {
        var user = new User { Email = "owner@example.com" };
        var notification = new UserNotification { UserId = user.Id, Kind = "feedback_refund", EntityKind = "property", Amount = 13 };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "activity", NotificationId = notification.Id };
        EmailNotificationContext? context = new(notification.Id, user.Id, "", "property", "Másik tulajdonos hirdetése", PublicLanding.SourceKey("property", Guid.NewGuid()), "", "",
            CreditedAmount: 13, RequestedFeedback: 20, ReceivedFeedback: 7, FeedbackExpiresAt: DateTime.UtcNow.AddDays(-1));
        context = mismatch switch { "missing" => null, "recipient" => context with { RecipientId = Guid.NewGuid() },
            "source" => context with { NotificationId = Guid.NewGuid() }, "side" => context with { OwnKind = "search" }, _ => context };
        if (mismatch == "category") row.Category = "discovery";
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, context: context);
        Assert.DoesNotContain("Másik tulajdonos", mail.Text); Assert.DoesNotContain("Igényelt visszajelzések:", mail.Text);
        Assert.DoesNotContain("Jóváírt kreditek:", mail.Html);
        Assert.Contains("#notifications?notification=" + notification.Id, mail.Text);
    }
    [Theory]
    [InlineData("feedback_completed", "incomplete")]
    [InlineData("feedback_expired", "date")]
    [InlineData("feedback_refund", "date")]
    [InlineData("feedback_refund", "completed")]
    [InlineData("feedback_refund", "credit")]
    public void FeedbackBodyFallsBackWhenItsSourceMetadataCannotSupportTheReceipt(string kind, string missing)
    {
        var user = new User { Email = "owner@example.com" };
        var notification = new UserNotification { UserId = user.Id, Kind = kind, EntityKind = "property" };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "activity", NotificationId = notification.Id };
        var context = new EmailNotificationContext(notification.Id, user.Id, "", "property", "Pontos forrású ingatlan", PublicLanding.SourceKey("property", Guid.NewGuid()), "", "",
            CreditedAmount: 13, RequestedFeedback: 20, ReceivedFeedback: 7, FeedbackExpiresAt: DateTime.UtcNow.AddDays(-1));
        if (missing == "date") context = context with { FeedbackExpiresAt = null };
        else if (missing == "completed") context = context with { ReceivedFeedback = 20 };
        else if (missing == "credit") context = context with { CreditedAmount = null };
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, context: context);
        Assert.StartsWith(DefaultGreeting + "Új rendszerértesítésed érkezett. A részleteket a fiókodban találod.", mail.Text);
        Assert.DoesNotContain(context.OwnTitle, mail.Text); Assert.DoesNotContain("Igényelt visszajelzések:", mail.Text);
    }
    [Fact]
    public void ProfileBodyUsesNotificationFallbackWhenThePublicListingKeyIsInvalid()
    {
        var user = new User { Email = "owner@example.com" };
        var notification = new UserNotification { UserId = user.Id, Kind = "feedback_received", EntityKind = "property" };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "activity", NotificationId = notification.Id };
        var context = new EmailNotificationContext(notification.Id, user.Id, "", "property", "Biztonságos cím", "property-bad\" onclick=\"alert(1)", "", "");
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification, context: context);
        Assert.Contains("href=\"https://lakaspiac.com/#notifications?notification=" + notification.Id + "\">Biztons", mail.Html);
        Assert.DoesNotContain("onclick=", mail.Html); Assert.DoesNotContain("property-bad", mail.Text);
    }
    [Theory]
    [InlineData("verify")]
    [InlineData("reset")]
    [InlineData("contact")]
    [InlineData("match")]
    [InlineData("message")]
    [InlineData("discovery")]
    [InlineData("activity")]
    public void EveryMailKeepsSubjectPrefixGreetingSignatureAndBrandedFooterWithNotificationOnlyUnsubscribe(string category)
    {
        var user = new User { Email = "owner@example.com" };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = category, NotificationId = Guid.NewGuid(),
            EventKey = "account:" + new string('a', 64), CreatedAt = DateTime.UtcNow,
            ProtectedToken = Secrets.Protect(category == "verify" ? "123456" : EmailSecrets.NewToken(), "account-token") };
        var notification = category == "discovery" ? new UserNotification { Id = row.NotificationId!.Value, UserId = user.Id,
            Kind = "discovery_available", EntityKind = "search", EntityId = Guid.NewGuid() } : null;
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow, notification);
        const string signature = "Üdvözlettel:\nA lakáspiac.com csapata";
        Assert.StartsWith(DefaultGreeting, mail.Text);
        var h1 = System.Text.RegularExpressions.Regex.Match(mail.Html, "<h1\\b[^>]*>(.*?)</h1>").Groups[1].Value;
        Assert.Equal(mail.Subject["lakáspiac.com – ".Length..], System.Net.WebUtility.HtmlDecode(h1));
        Assert.DoesNotContain("lakáspiac.com – ", h1);
        Assert.Matches("</h1><p[^>]*>" + System.Text.RegularExpressions.Regex.Escape(System.Net.WebUtility.HtmlEncode("Kedves Felhasználó,")) + "</p>", mail.Html);
        var signatureAt = mail.Html.IndexOf("<p>Üdvözlettel:", StringComparison.Ordinal);
        var footerAt = mail.Html.IndexOf("<table role=\"presentation\"", signatureAt, StringComparison.Ordinal);
        Assert.True(signatureAt >= 0 && footerAt > signatureAt);
        var signatureHtml = mail.Html[signatureAt..footerAt];
        Assert.Matches("A <a href=\"https://lakaspiac.com/#landing\"[^>]*>lakáspiac.com</a> csapata", signatureHtml);
        var footer = mail.Html[footerAt..];
        Assert.Contains("href=\"https://lakaspiac.com/#landing\"", footer);
        Assert.Contains("lakáspiac<span", footer); Assert.Contains(">.com</span>", footer);
        Assert.Contains("Ahol a jó üzlet rád talál.", footer);
        Assert.Contains(signature + "\nhttps://lakaspiac.com/#landing\n\nlakáspiac.com\nAhol a jó üzlet rád talál.", mail.Text);
        Assert.Equal(1, System.Text.RegularExpressions.Regex.Matches(mail.Text, "Üdvözlettel:").Count);
        Assert.Equal(1, System.Text.RegularExpressions.Regex.Matches(mail.Html, "Üdvözlettel:").Count);
        if (category is not ("verify" or "reset"))
        {
            Assert.True(mail.Text.IndexOf("#email-unsubscribe?token=", StringComparison.Ordinal) > mail.Text.IndexOf(signature, StringComparison.Ordinal));
            Assert.DoesNotContain("#email-unsubscribe?token=", mail.Html[..footerAt]);
            Assert.Equal(1, System.Text.RegularExpressions.Regex.Matches(footer, "#email-unsubscribe\\?token=").Count);
            Assert.Matches("<a href=\"[^\"]*#email-unsubscribe\\?token=[^\"]+\" style=\"[^\"]*font-size:12px[^\"]*\">leiratkozás</a>", footer);
            Assert.EndsWith("leiratkozás: " + System.Text.RegularExpressions.Regex.Match(mail.Text, @"https://lakaspiac\.com/#email-unsubscribe\?token=[A-Za-z0-9_-]+").Value, mail.Text);
        }
        else
        {
            Assert.DoesNotContain("#email-unsubscribe?token=", mail.Text); Assert.DoesNotContain("#email-unsubscribe?token=", mail.Html);
            Assert.EndsWith("Ahol a jó üzlet rád talál.", mail.Text);
        }
    }
    [Theory]
    [InlineData("Anna-Mária Júlia", "Anna-Mária Júlia")]
    [InlineData("  Anna-Mária\r\nJúlia  ", "Anna-Mária Júlia")]
    [InlineData("D'Artagnan", "D'Artagnan")]
    [InlineData("Dr. Júlia", "Júlia")]
    [InlineData("", "Felhasználó")]
    [InlineData("private@example.com", "Felhasználó")]
    [InlineData("<b>Anna</b>", "Felhasználó")]
    [InlineData("Júlia\r\nBcc: other@example.com", "Felhasználó")]
    public void GreetingUsesOnlySafeRecipientGivenNameWithNeutralFallback(string firstName, string expected)
    {
        var user = new User { Email = "owner@example.com", FirstName = firstName };
        var row = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "message", NotificationId = Guid.NewGuid() };
        var mail = EmailDeliveryService.Compose(user, [row], Settings(), Secrets, DateTime.UtcNow);
        var greeting = "Kedves " + expected + ",";
        Assert.StartsWith(greeting + "\n\n", mail.Text);
        Assert.Matches("</h1><p[^>]*>" + System.Text.RegularExpressions.Regex.Escape(System.Net.WebUtility.HtmlEncode(greeting)) + "</p>", mail.Html);
        Assert.DoesNotContain("private@example.com", mail.Text); Assert.DoesNotContain("other@example.com", mail.Html);
        Assert.DoesNotContain("<b>Anna</b>", mail.Html); Assert.DoesNotContain("Bcc:", mail.Text);
        Assert.DoesNotContain("\r", mail.Text);
        Assert.DoesNotContain(expected, mail.Subject);
    }
    [Theory]
    [InlineData("missing", 1, "Új üzeneted érkezett.")]
    [InlineData("unrelated", 2, "Új üzeneteid érkeztek.")]
    [InlineData("wrong-category", 1, "Új üzeneted érkezett.")]
    public void MessageFallbackStillHasAnExplicitViewButtonWithoutInventingAMessageTarget(string mismatch, int count, string body)
    {
        var user = new User { Email = "owner@example.com", FirstName = "Anna" };
        var first = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "message", NotificationId = Guid.NewGuid() };
        var later = new EmailOutboxItem { UserId = user.Id, Recipient = user.Email, Category = "message", NotificationId = Guid.NewGuid() };
        UserNotification? notification = mismatch == "missing" ? null : new() {
            Id = mismatch == "unrelated" ? later.NotificationId!.Value : first.NotificationId!.Value,
            UserId = user.Id, Kind = mismatch == "wrong-category" ? "incoming_like" : "message_received" };
        EmailOutboxItem[] rows = count == 1 ? [first] : [first, later];
        var mail = EmailDeliveryService.Compose(user, rows, Settings(), Secrets, DateTime.UtcNow, notification, "Júlia");
        var link = "https://lakaspiac.com/#notifications?notification=" + first.NotificationId;
        Assert.Equal("lakáspiac.com – " + (count > 1 ? "Új üzeneteid érkeztek" : "Új üzeneted érkezett"), mail.Subject);
        Assert.StartsWith("Kedves Anna,\n\n" + body + "\n\nMegtekintés: " + link, mail.Text);
        Assert.Matches("<a href=\"" + System.Text.RegularExpressions.Regex.Escape(link) + "\"[^>]*background:#df743f[^>]*>"
            + System.Text.RegularExpressions.Regex.Escape(System.Net.WebUtility.HtmlEncode("Megtekintés")) + "</a>", mail.Html);
        Assert.DoesNotContain("olvasatlan", mail.Text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("&view=messages", mail.Text); Assert.DoesNotContain("&amp;view=messages", mail.Html);
        Assert.DoesNotContain(later.NotificationId.ToString()!, mail.Text); Assert.DoesNotContain("Júlia", mail.Subject);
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
        var prefs = new EmailPreferences(false, true, false, false); var user = new User(); prefs.Apply(user); Assert.Equal(prefs, EmailPreferences.For(user));
        Assert.False(prefs.Allows("message")); Assert.False(prefs.Allows("verify"));
    }

    private static SearchRequest DiscoverySearch(Guid ownerId, string title, bool archived = false, bool paused = false)
    {
        var search = new SearchRequest { OwnerId = ownerId, Paused = paused };
        Rules.Apply(search, new SearchInput(title, "Debrecen", null, null, "Lakás", null, null, null, null, null, null,
            false, false, null, null, Archived: archived, LocationIds: ["city:Debrecen"]));
        return search;
    }

    // Invoked from an existing real MySQL fact; no extra matrix/job or duplicated setup.
    internal static async Task CheckDatabaseAsync(string connection, CancellationToken ct)
    {
        var options = new DbContextOptionsBuilder<AppDb>().UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))).Options;
        var settings = Settings() with { Capture = true }; var secrets = Secrets;
        var owner = new User { Email = "mail-" + Guid.NewGuid().ToString("N") + "@example.test", FirstName = "Email", PasswordHash = Passwords.Hash("abcdef"), EmailVerifiedAt = DateTime.UtcNow,
            EmailDiscovery = false };
        var profile = DiscoverySearch(owner.Id, "Email discovery profile");
        var subscription = new DiscoveryAlertSubscription { UserId = owner.Id, SearchRequestId = profile.Id, Enabled = true };
        var ids = new List<Guid>();
        AppDb Context() => new(options, settings);
        try
        {
            await using (var db = Context())
            {
                db.Users.Add(owner); db.SearchRequests.Add(profile); await db.SaveChangesAsync(ct);
                db.Set<DiscoveryAlertSubscription>().Add(subscription); await db.SaveChangesAsync(ct);
            }
            // A rolled-back source event must not leave a deliverable outbox row.
            Guid rollbackId;
            await using (var db = Context())
            {
                await using var tx = await db.Database.BeginTransactionAsync(ct);
                var note = DiscoveryAlerts.Notification(subscription, profile.Title, DateTime.UtcNow, Guid.NewGuid()); rollbackId = note.Id;
                db.UserNotifications.Add(note); await db.SaveChangesAsync(ct); Assert.Single(db.Set<EmailOutboxItem>().Local); await tx.RollbackAsync(ct);
            }
            await using (var db = Context()) Assert.False(await db.Set<EmailOutboxItem>().AnyAsync(row => row.NotificationId == rollbackId, ct));
            await using (var db = Context())
            {
                foreach (var number in Enumerable.Range(0, 3))
                {
                    var note = DiscoveryAlerts.Notification(subscription, profile.Title, DateTime.UtcNow, Guid.NewGuid()); ids.Add(note.Id); db.UserNotifications.Add(note);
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
            await CheckVerificationLinkDatabaseAsync(connection, settings, secrets, ct);
            await CheckDiscoverySubscriptionDatabaseAsync(connection, settings, secrets, ct);
        }
        finally
        {
            await using var db = Context(); await db.Set<EmailOutboxItem>().Where(row => row.UserId == owner.Id).ExecuteDeleteAsync(ct);
            await db.Set<EmailToken>().Where(row => row.UserId == owner.Id).ExecuteDeleteAsync(ct); await db.Set<EmailDeliveryState>().Where(row => row.UserId == owner.Id).ExecuteDeleteAsync(ct);
            await db.UserNotifications.Where(row => row.UserId == owner.Id).ExecuteDeleteAsync(ct);
            await db.Set<DiscoveryAlertSubscription>().Where(row => row.Id == subscription.Id).ExecuteDeleteAsync(ct);
            await db.Set<DiscoveryAlertChange>().Where(row => row.SearchRequestId == profile.Id).ExecuteDeleteAsync(ct);
            await db.SearchLocations.Where(row => row.SearchRequestId == profile.Id).ExecuteDeleteAsync(ct);
            await db.SearchRequests.Where(row => row.Id == profile.Id).ExecuteDeleteAsync(ct);
            await db.Users.Where(row => row.Id == owner.Id).ExecuteDeleteAsync(ct);
        }
    }
    private static async Task CheckDiscoverySubscriptionDatabaseAsync(string connection, EmailSettings settings, EmailSecrets secrets, CancellationToken ct)
    {
        var options = new DbContextOptionsBuilder<AppDb>().UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))).Options;
        AppDb Context() => new(options, settings);
        var owner = new User { Email = "mail-discovery-" + Guid.NewGuid().ToString("N") + "@example.test", EmailVerifiedAt = DateTime.UtcNow, EmailDiscovery = false };
        new EmailPreferences(false, false, false, false).Apply(owner);
        var foreignOwner = new User { Email = "mail-foreign-" + Guid.NewGuid().ToString("N") + "@example.test" };
        var users = new[] { owner.Id, foreignOwner.Id };
        var property = new Property { OwnerId = owner.Id, StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = "1", Latitude = 47.53, Longitude = 21.62 };
        Rules.Apply(property, new PropertyInput("Subscribed property", "Debrecen", null, null, null, null, "Lakás", 60_000_000, 60, 3,
            2, "Jó", "Tégla", false, false, [], LocationId: "city:Debrecen", StreetId: "street:aae22ff8e2d0fa698c0291dc", BuildingFloors: 5));
        var search = DiscoverySearch(owner.Id, "Subscribed search");
        var foreign = DiscoverySearch(foreignOwner.Id, "Foreign search");
        var unsubscribed = DiscoverySearch(owner.Id, "No subscription");
        var archived = DiscoverySearch(owner.Id, "Archived search", archived: true);
        var paused = DiscoverySearch(owner.Id, "Paused search", paused: true);
        var searches = new[] { search.Id, foreign.Id, unsubscribed.Id, archived.Id, paused.Id };
        var propertySubscription = new DiscoveryAlertSubscription { UserId = owner.Id, PropertyId = property.Id, Enabled = true };
        var searchSubscription = new DiscoveryAlertSubscription { UserId = owner.Id, SearchRequestId = search.Id, Enabled = true };
        var foreignSubscription = new DiscoveryAlertSubscription { UserId = owner.Id, SearchRequestId = foreign.Id, Enabled = true };
        var archivedSubscription = new DiscoveryAlertSubscription { UserId = owner.Id, SearchRequestId = archived.Id, Enabled = true };
        var pausedSubscription = new DiscoveryAlertSubscription { UserId = owner.Id, SearchRequestId = paused.Id, Enabled = true };
        UserNotification Note(string kind, Guid id) => new() { UserId = owner.Id, Kind = "discovery_available", EntityKind = kind, EntityId = id,
            EventKey = "discovery_available:" + Guid.NewGuid().ToString("D"), CreatedAt = DateTime.UtcNow };
        var propertyNote = Note("property", property.Id); var searchNote = Note("search", search.Id);
        var invalidNotes = new[] { Note("search", foreign.Id), Note("search", unsubscribed.Id), Note("search", archived.Id), Note("search", paused.Id), Note("search", Guid.NewGuid()) };
        var now = DateTime.UtcNow; var transport = new RecordingTransport();
        string Token(UserNotification note) => AccountEmail.UnsubscribeToken(owner, "discovery", secrets, now, note);
        try
        {
            await using (var db = Context())
            {
                db.Users.AddRange(owner, foreignOwner); db.Properties.Add(property); db.SearchRequests.AddRange(search, foreign, unsubscribed, archived, paused);
                await db.SaveChangesAsync(ct);
                db.Set<DiscoveryAlertSubscription>().AddRange(propertySubscription, searchSubscription, foreignSubscription, archivedSubscription, pausedSubscription);
                await db.SaveChangesAsync(ct);
                db.UserNotifications.AddRange([propertyNote, searchNote, .. invalidNotes]); await db.SaveChangesAsync(ct);
                Assert.Equal(2, await db.Set<EmailOutboxItem>().CountAsync(row => row.UserId == owner.Id, ct));
                Assert.False((await db.Users.AsNoTracking().SingleAsync(row => row.Id == owner.Id, ct)).EmailDiscovery);
                // Simulate older queued intents too: current consent and ownership
                // must be checked before transport even when capture predates this rule.
                foreach (var note in invalidNotes)
                    db.Set<EmailOutboxItem>().Add(new() { UserId = owner.Id, Recipient = owner.Email, Category = "discovery", NotificationId = note.Id,
                        EventKey = "legacy-discovery:" + note.Id.ToString("N"), CreatedAt = now, AvailableAt = now.AddSeconds(-1) });
                await db.SaveChangesAsync(ct);
                var account = await db.Users.SingleAsync(row => row.Id == owner.Id, ct);
                new EmailPreferences(true, false, true, false).Apply(account); await db.SaveChangesAsync(ct);
                await db.Set<EmailOutboxItem>().Where(row => row.UserId == owner.Id).ExecuteUpdateAsync(setters => setters.SetProperty(row => row.AvailableAt, now.AddSeconds(-1)), ct);
            }
            var searchToken = Token(searchNote); var propertyToken = Token(propertyNote);
            await using (var db = Context())
            {
                await db.Users.Where(row => row.Id == owner.Id).ExecuteUpdateAsync(setters => setters.SetProperty(row => row.Email, "changed-" + owner.Email), ct);
                Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => AccountEmail.UnsubscribeAsync(db, searchToken, secrets, now, ct))).Status);
                await db.Users.Where(row => row.Id == owner.Id).ExecuteUpdateAsync(setters => setters.SetProperty(row => row.Email, owner.Email), ct);
            }
            foreach (var invalid in invalidNotes.Where(note => note.EntityId != archived.Id && note.EntityId != paused.Id))
            {
                await using var db = Context();
                Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => AccountEmail.UnsubscribeAsync(db, Token(invalid), secrets, now, ct))).Status);
            }
            await using (var db = Context())
            {
                var legacy = secrets.Protect(JsonSerializer.Serialize(new EmailUnsubscribePayload(owner.Id, owner.Email, "discovery", now.AddDays(90))), "unsubscribe");
                Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => AccountEmail.UnsubscribeAsync(db, legacy, secrets, now, ct))).Status);
                await AccountEmail.UnsubscribeAsync(db, searchToken, secrets, now, ct);
                await AccountEmail.UnsubscribeAsync(db, searchToken, secrets, now, ct);
                Assert.False((await db.Set<DiscoveryAlertSubscription>().SingleAsync(row => row.Id == searchSubscription.Id, ct)).Enabled);
                Assert.True((await db.Set<DiscoveryAlertSubscription>().SingleAsync(row => row.Id == propertySubscription.Id, ct)).Enabled);
                Assert.Equal(new EmailPreferences(true, false, true, false), EmailPreferences.For(await db.Users.SingleAsync(row => row.Id == owner.Id, ct)));
            }
            await using var services = new ServiceCollection().AddLogging().AddSingleton(settings).AddSingleton(secrets).AddSingleton(TimeProvider.System)
                .AddSingleton<ITransactionalEmailTransport>(transport).AddDbContext<AppDb>(builder => builder.UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))))
                .AddSingleton<EmailDeliveryService>().BuildServiceProvider();
            var delivery = services.GetRequiredService<EmailDeliveryService>();
            Assert.Equal(1, await delivery.RunAsync(ct)); Assert.Equal(1, transport.Count);
            await using (var db = Context())
            {
                Assert.Equal("sent", (await db.Set<EmailOutboxItem>().SingleAsync(row => row.NotificationId == propertyNote.Id, ct)).Status);
                foreach (var id in invalidNotes.Select(note => note.Id).Append(searchNote.Id))
                    Assert.Equal("suppressed", (await db.Set<EmailOutboxItem>().SingleAsync(row => row.NotificationId == id, ct)).Status);
                var queuedBeforeDisable = Note("property", property.Id); db.UserNotifications.Add(queuedBeforeDisable); await db.SaveChangesAsync(ct);
                Assert.True(await db.Set<EmailOutboxItem>().AnyAsync(row => row.NotificationId == queuedBeforeDisable.Id, ct));
                await AccountEmail.UnsubscribeAsync(db, propertyToken, secrets, now, ct);
                await db.Set<EmailDeliveryState>().Where(row => row.UserId == owner.Id).ExecuteUpdateAsync(setters => setters.SetProperty(row => row.LastSentAt, (DateTime?)null), ct);
                await db.Set<EmailOutboxItem>().Where(row => row.NotificationId == queuedBeforeDisable.Id).ExecuteUpdateAsync(setters => setters.SetProperty(row => row.AvailableAt, now.AddSeconds(-1)), ct);
            }
            Assert.Equal(0, await delivery.RunAsync(ct)); Assert.Equal(1, transport.Count);
            await using (var db = Context())
            {
                Assert.False(await db.Set<EmailOutboxItem>().AnyAsync(row => row.UserId == owner.Id && row.Status == "queued", ct));
                Assert.False((await db.Users.AsNoTracking().SingleAsync(row => row.Id == owner.Id, ct)).EmailDiscovery);
            }
        }
        finally
        {
            await using var db = Context();
            await db.Set<EmailOutboxItem>().Where(row => users.Contains(row.UserId)).ExecuteDeleteAsync(ct);
            await db.Set<EmailDeliveryState>().Where(row => users.Contains(row.UserId)).ExecuteDeleteAsync(ct);
            await db.UserNotifications.Where(row => users.Contains(row.UserId)).ExecuteDeleteAsync(ct);
            await db.Set<DiscoveryAlertSubscription>().Where(row => users.Contains(row.UserId)).ExecuteDeleteAsync(ct);
            await db.Set<DiscoveryAlertChange>().Where(row => row.PropertyId == property.Id || row.SearchRequestId != null && searches.Contains(row.SearchRequestId.Value)).ExecuteDeleteAsync(ct);
            await db.PropertyNeighborhoods.Where(row => row.PropertyId == property.Id).ExecuteDeleteAsync(ct);
            await db.Properties.Where(row => row.Id == property.Id).ExecuteDeleteAsync(ct);
            await db.SearchLocations.Where(row => searches.Contains(row.SearchRequestId)).ExecuteDeleteAsync(ct);
            await db.SearchRequests.Where(row => searches.Contains(row.Id)).ExecuteDeleteAsync(ct);
            await db.Users.Where(row => users.Contains(row.Id)).ExecuteDeleteAsync(ct);
        }
    }
    private static async Task CheckVerificationLinkDatabaseAsync(string connection, EmailSettings settings, EmailSecrets secrets, CancellationToken ct)
    {
        var options = new DbContextOptionsBuilder<AppDb>().UseMySql(connection, new MySqlServerVersion(new Version(8, 4, 0))).Options;
        AppDb Context() => new(options, settings);
        var password = Passwords.Hash("abcdef");
        User PendingUser() => new() { Email = "mail-link-" + Guid.NewGuid().ToString("N") + "@example.test", FirstName = "Email", PasswordHash = password, AuthVersion = 7 };
        var codeOwner = PendingUser(); var linkOwner = PendingUser(); var expiredOwner = PendingUser(); var changedOwner = PendingUser(); var raceOwner = PendingUser();
        var other = PendingUser(); other.EmailVerifiedAt = DateTime.UtcNow;
        var users = new[] { codeOwner, linkOwner, expiredOwner, changedOwner, raceOwner, other }; var ids = users.Select(user => user.Id).ToArray();
        async Task<(string Code, string Value, string Hash)> QueueChallengeAsync(User owner, DateTime createdAt)
        {
            await using var db = Context();
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var user = await AccountEmail.LockUserAsync(db, owner.Id, ct);
            await AccountEmail.QueueAsync(db, user, "verify", settings, secrets, createdAt, ct);
            await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
            var row = await db.Set<EmailOutboxItem>().AsNoTracking().Where(item => item.UserId == owner.Id && item.Category == "verify")
                .OrderByDescending(item => item.CreatedAt).FirstAsync(ct);
            var link = AccountEmail.VerificationLink(user, row, settings, secrets);
            return (secrets.Unprotect(row.ProtectedToken!, "account-token"), new Uri(link).Fragment["#verify-email?token=".Length..], row.EventKey[8..]);
        }
        try
        {
            await using (var db = Context()) { db.Users.AddRange(users); await db.SaveChangesAsync(ct); }
            var original = await QueueChallengeAsync(codeOwner, DateTime.UtcNow.AddMinutes(-4));
            await using (var db = Context())
                Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => AccountEmail.VerifyLinkAsync(db, other.Id, original.Value, secrets, ct))).Status);
            await using (var db = Context())
            {
                var unchanged = await db.Users.AsNoTracking().SingleAsync(user => user.Id == other.Id, ct);
                Assert.NotNull(unchanged.EmailVerifiedAt); Assert.Equal(7, unchanged.AuthVersion); Assert.Equal(other.Email, unchanged.Email);
                Assert.Null((await db.Users.AsNoTracking().SingleAsync(user => user.Id == codeOwner.Id, ct)).EmailVerifiedAt);
                Assert.Null((await db.Set<EmailToken>().AsNoTracking().SingleAsync(row => row.Hash == original.Hash, ct)).ConsumedAt);
            }
            var replacement = await QueueChallengeAsync(codeOwner, DateTime.UtcNow.AddMinutes(-2));
            await using (var db = Context())
                await Assert.ThrowsAsync<ApiException>(() => AccountEmail.VerifyLinkAsync(db, codeOwner.Id, original.Value, secrets, ct));
            await using (var db = Context())
            {
                await AccountEmail.VerifyCodeAsync(db, codeOwner.Id, replacement.Code, secrets, ct);
                Assert.NotNull((await db.Set<EmailToken>().AsNoTracking().SingleAsync(row => row.Hash == replacement.Hash, ct)).ConsumedAt);
            }
            await using (var db = Context())
                await Assert.ThrowsAsync<ApiException>(() => AccountEmail.VerifyLinkAsync(db, codeOwner.Id, replacement.Value, secrets, ct));
            var linkChallenge = await QueueChallengeAsync(linkOwner, DateTime.UtcNow);
            await using (var db = Context())
            {
                var verified = await AccountEmail.VerifyLinkAsync(db, linkOwner.Id, linkChallenge.Value, secrets, ct);
                Assert.NotNull(verified.EmailVerifiedAt); Assert.Equal(7, verified.AuthVersion);
                Assert.NotNull((await db.Set<EmailToken>().AsNoTracking().SingleAsync(row => row.Hash == linkChallenge.Hash, ct)).ConsumedAt);
                var session = JsonSerializer.SerializeToElement(new AccountSessions(new('k', 64)).Create(verified, settings));
                Assert.False(session.GetProperty("verificationRequired").GetBoolean());
                Assert.Equal("full", new JwtSecurityTokenHandler().ReadJwtToken(session.GetProperty("accessToken").GetString()).Claims.Single(claim => claim.Type == "scope").Value);
            }
            await using (var db = Context())
                await Assert.ThrowsAsync<ApiException>(() => AccountEmail.VerifyLinkAsync(db, linkOwner.Id, linkChallenge.Value, secrets, ct));
            // Code retries only acknowledge this same account's already durable verification.
            await using (var db = Context()) Assert.NotNull((await AccountEmail.VerifyCodeAsync(db, linkOwner.Id, linkChallenge.Code, secrets, ct)).EmailVerifiedAt);
            var expired = await QueueChallengeAsync(expiredOwner, DateTime.UtcNow.AddMinutes(-16));
            await using (var db = Context())
                await Assert.ThrowsAsync<ApiException>(() => AccountEmail.VerifyLinkAsync(db, expiredOwner.Id, expired.Value, secrets, ct));
            var changed = await QueueChallengeAsync(changedOwner, DateTime.UtcNow);
            await using (var db = Context())
            {
                var user = await db.Users.SingleAsync(row => row.Id == changedOwner.Id, ct); user.Email = "changed-" + Guid.NewGuid().ToString("N") + "@example.test";
                await db.SaveChangesAsync(ct);
            }
            await using (var db = Context())
                await Assert.ThrowsAsync<ApiException>(() => AccountEmail.VerifyLinkAsync(db, changedOwner.Id, changed.Value, secrets, ct));
            var race = await QueueChallengeAsync(raceOwner, DateTime.UtcNow);
            async Task ConfirmCodeAsync() { await using var db = Context(); await AccountEmail.VerifyCodeAsync(db, raceOwner.Id, race.Code, secrets, ct); }
            async Task ConfirmLinkAsync()
            {
                await using var db = Context();
                try { await AccountEmail.VerifyLinkAsync(db, raceOwner.Id, race.Value, secrets, ct); }
                catch (ApiException error) when (error.Status == 400) { }
            }
            await Task.WhenAll(ConfirmCodeAsync(), ConfirmLinkAsync());
            await using (var db = Context())
            {
                var verified = await db.Users.AsNoTracking().SingleAsync(user => user.Id == raceOwner.Id, ct);
                Assert.NotNull(verified.EmailVerifiedAt); Assert.Equal(7, verified.AuthVersion);
                Assert.NotNull((await db.Set<EmailToken>().AsNoTracking().SingleAsync(row => row.Hash == race.Hash, ct)).ConsumedAt);
                foreach (var owner in new[] { expiredOwner, changedOwner })
                    Assert.Null((await db.Users.AsNoTracking().SingleAsync(user => user.Id == owner.Id, ct)).EmailVerifiedAt);
                Assert.False(await db.Set<EmailToken>().AnyAsync(row => row.UserId == raceOwner.Id && row.ConsumedAt == null, ct));
            }
        }
        finally
        {
            await using var db = Context();
            await db.Set<EmailOutboxItem>().Where(row => ids.Contains(row.UserId)).ExecuteDeleteAsync(ct);
            await db.Set<EmailToken>().Where(row => ids.Contains(row.UserId)).ExecuteDeleteAsync(ct);
            await db.Users.Where(row => ids.Contains(row.Id)).ExecuteDeleteAsync(ct);
        }
    }
    private sealed class RecordingTransport : ITransactionalEmailTransport
    {
        public int Count;
        public async Task<string> SendAsync(OutgoingEmail message, CancellationToken ct) { Interlocked.Increment(ref Count); await Task.Delay(50, ct); return "fake-ack"; }
    }
}
