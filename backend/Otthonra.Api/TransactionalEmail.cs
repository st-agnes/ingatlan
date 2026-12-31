using System.Net;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using Amazon;
using Amazon.Runtime;
using Amazon.SimpleEmailV2;
using Amazon.SimpleEmailV2.Model;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.WebUtilities;

namespace Otthonra.Api;

public sealed record EmailSettings(bool Enabled, string Region, string FromAddress, string FromName, string PublicOrigin,
    string AccessKeyId, string SecretAccessKey, bool Test, string[] AllowedRecipients, bool Development = false, bool Capture = false,
    string? DevRecipient = null)
{
    private bool RedirectTestMail => Test && !Capture && DevRecipient is not null;
    private bool ValidDevRecipient => DevRecipient is not null && ValidAddress(DevRecipient) && !Reserved(DevRecipient)
        && AllowedRecipients.Contains(DevRecipient, StringComparer.OrdinalIgnoreCase);
    public bool Ready => Capture || Enabled && ValidAddress(FromAddress) && !Reserved(FromAddress) && Uri.TryCreate(PublicOrigin, UriKind.Absolute, out var uri)
        && uri.UserInfo == "" && uri.Query == "" && uri.Fragment == "" && uri.AbsolutePath == "/"
        && (uri.Scheme == "https" || Development && uri.Scheme == "http" && uri.IsLoopback)
        && !string.IsNullOrWhiteSpace(AccessKeyId) && !string.IsNullOrWhiteSpace(SecretAccessKey)
        && System.Text.RegularExpressions.Regex.IsMatch(Region, "^[a-z]{2}(?:-gov)?-[a-z]+-[0-9]+$")
        && (!Test || AllowedRecipients.Length > 0) && (!RedirectTestMail || ValidDevRecipient);
    public static EmailSettings From(IConfiguration config, DeploymentSettings deployment, bool development)
    {
        var capture = deployment.IsTest && config.GetValue<bool>("Tests:EnableEmailChecks") && (config["Tests:EmailCaptureKey"]?.Length ?? 0) >= 32;
        return new(
        config.GetValue<bool>("Email:Enabled") || capture, config["Email:Region"] ?? "eu-central-1", config["Email:FromAddress"]?.Trim() ?? "",
        (config["Email:FromName"] ?? "lakáspiac.com").Replace("\r", "").Replace("\n", ""), config["Email:PublicOrigin"]?.Trim().TrimEnd('/') + "/",
        config["Email:AccessKeyId"] ?? "", config["Email:SecretAccessKey"] ?? "", deployment.IsTest || development,
        (config["Email:AllowedRecipients"] ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Concat(config.GetSection("Email:AllowedRecipients").GetChildren().Select(value => value.Value ?? ""))
            .Select(value => value.ToLowerInvariant()).Where(ValidAddress).Distinct(StringComparer.Ordinal).ToArray(), development, capture,
        deployment.IsTest ? config["Email:DevRecipient"]?.Trim().ToLowerInvariant() : null);
    }
    public bool Allows(string recipient) => Enabled && ValidAddress(recipient) && (Capture || (RedirectTestMail ? ValidDevRecipient
        : !Reserved(recipient) && (!Test || AllowedRecipients.Contains(recipient, StringComparer.OrdinalIgnoreCase))));
    // Keep account/token/outbox ownership tied to the original address. Only the
    // SES destination changes, and only for an explicitly marked TEST deployment.
    public string DeliveryRecipient(string recipient) => RedirectTestMail ? DevRecipient! : recipient;
    public static bool ValidAddress(string address) => address.Length <= 255 && !address.Any(c => c > 127 || char.IsControl(c) || char.IsWhiteSpace(c))
        && MailAddress.TryCreate(address, out var parsed) && parsed.Address == address && parsed.DisplayName.Length == 0;
    public static bool Reserved(string address) => new[] { ".local", ".test", ".invalid", ".example" }.Any(suffix => address.EndsWith(suffix, StringComparison.OrdinalIgnoreCase));
}

public sealed class EmailToken
{
    public string Hash { get; set; } = "";
    public Guid UserId { get; set; }
    public string Purpose { get; set; } = "";
    public string Email { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public DateTime ExpiresAt { get; set; }
    public DateTime? ConsumedAt { get; set; }
    public string? Nonce { get; set; }
    public int Attempts { get; set; }
}
public sealed class EmailOutboxItem
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid? NotificationId { get; set; }
    public string EventKey { get; set; } = "";
    public string Category { get; set; } = "";
    public string Recipient { get; set; } = "";
    public string? ProtectedToken { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime AvailableAt { get; set; }
    public string Status { get; set; } = "queued";
    public int Attempts { get; set; }
    public Guid? LeaseId { get; set; }
    public DateTime? LeaseUntil { get; set; }
    public DateTime? SentAt { get; set; }
    public string? ProviderMessageId { get; set; }
    public string? LastErrorCode { get; set; }
}
public sealed record EmailPreferences(bool ContactRequests = true, bool Matches = true, bool Messages = true, bool AccountActivity = true)
{
    public static EmailPreferences For(User user) => new(user.EmailContactRequests, user.EmailMatches, user.EmailMessages, user.EmailAccountActivity);
    public bool Allows(string category) => category switch { "contact" => ContactRequests, "match" => Matches, "message" => Messages, "activity" => AccountActivity, _ => false };
    public void Apply(User user) { user.EmailContactRequests = ContactRequests; user.EmailMatches = Matches; user.EmailMessages = Messages; user.EmailAccountActivity = AccountActivity; }
}

/// <summary>Stable authenticated encryption for queued secrets; token lookup stores only a hash.</summary>
public sealed class EmailSecrets(string signingKey)
{
    private byte[] Key(string purpose) => HMACSHA256.HashData(Encoding.UTF8.GetBytes(signingKey), Encoding.UTF8.GetBytes("otthonra-email-v1:" + purpose));
    public static string NewToken() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
    public static string NewCode() => RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", System.Globalization.CultureInfo.InvariantCulture);
    public string CodeHash(Guid userId, string nonce, string code) => Convert.ToHexString(HMACSHA256.HashData(Key("verification-code"), Encoding.UTF8.GetBytes(userId.ToString("N") + ":" + nonce + ":" + code))).ToLowerInvariant();
    public static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();
    public string Protect(string value, string purpose)
    {
        var nonce = RandomNumberGenerator.GetBytes(12); var plain = Encoding.UTF8.GetBytes(value); var cipher = new byte[plain.Length]; var tag = new byte[16];
        using var aes = new AesGcm(Key(purpose), 16); aes.Encrypt(nonce, plain, cipher, tag, Encoding.UTF8.GetBytes(purpose));
        return WebEncoders.Base64UrlEncode(nonce.Concat(tag).Concat(cipher).ToArray());
    }
    public string Unprotect(string value, string purpose)
    {
        if (value.Length > 4096) throw new CryptographicException();
        var data = WebEncoders.Base64UrlDecode(value); if (data.Length < 28) throw new CryptographicException();
        var plain = new byte[data.Length - 28];using var aes = new AesGcm(Key(purpose), 16);
        aes.Decrypt(data.AsSpan(0, 12), data.AsSpan(28), data.AsSpan(12, 16), plain, Encoding.UTF8.GetBytes(purpose));
        return Encoding.UTF8.GetString(plain);
    }
}
public sealed record OutgoingEmail(Guid Id, string Recipient, string Subject, string Text, string Html);
public interface ITransactionalEmailTransport { Task<string> SendAsync(OutgoingEmail message, CancellationToken ct); }
public sealed class SesEmailTransport : ITransactionalEmailTransport, IDisposable
{
    private readonly EmailSettings settings;
    private readonly IAmazonSimpleEmailServiceV2? client;
    private readonly bool ownsClient;
    public SesEmailTransport(EmailSettings settings, IAmazonSimpleEmailServiceV2? client = null)
    {
        this.settings = settings; this.client = client;
        if (client is null && settings.Ready && !settings.Capture) { this.client = new AmazonSimpleEmailServiceV2Client(new BasicAWSCredentials(settings.AccessKeyId, settings.SecretAccessKey), RegionEndpoint.GetBySystemName(settings.Region)); ownsClient = true; }
    }
    public async Task<string> SendAsync(OutgoingEmail message, CancellationToken ct)
    {
        if (settings.Capture) return "capture-" + message.Id.ToString("N");
        if (!settings.Ready || client is null || !settings.Allows(message.Recipient)) throw new InvalidOperationException("Email delivery is unavailable.");
        var result = await client.SendEmailAsync(new SendEmailRequest {
            FromEmailAddress = SenderAddress(settings.FromAddress, settings.FromName),
            Destination = new Destination { ToAddresses = [settings.DeliveryRecipient(message.Recipient)] },
            Content = new EmailContent { Simple = new Amazon.SimpleEmailV2.Model.Message {
                Subject = new Content { Charset = "UTF-8", Data = message.Subject },
                Body = new Body { Text = new Content { Charset = "UTF-8", Data = message.Text }, Html = new Content { Charset = "UTF-8", Data = message.Html } } } },
            EmailTags = [new MessageTag { Name = "otthonra-email", Value = message.Id.ToString("N") }]
        }, ct);
        return result.MessageId ?? throw new InvalidOperationException("Email acknowledgement is unavailable.");
    }
    private static string SenderAddress(string address, string name)
    {
        if (name.All(character => character <= 127)) return new MailAddress(address, name).ToString();
        // SES does not support SMTPUTF8. RFC2047 encodes only the friendly name;
        // split at Unicode scalar boundaries and keep each encoded-word <=75chars.
        var words = new List<string>(); var part = new StringBuilder(); var bytes = 0;
        void Flush() { if (part.Length == 0) return; words.Add("=?UTF-8?B?" + Convert.ToBase64String(Encoding.UTF8.GetBytes(part.ToString())) + "?="); part.Clear(); bytes = 0; }
        foreach (var rune in name.EnumerateRunes())
        {
            if (bytes + rune.Utf8SequenceLength > 45) Flush();
            part.Append(rune.ToString()); bytes += rune.Utf8SequenceLength;
        }
        Flush(); return string.Join(" ", words) + " <" + address + ">";
    }
    public void Dispose() { if (ownsClient) client?.Dispose(); }
}

public static class TransactionalEmail
{
    public const string Version = "20270107-ses-transactional-email";
    public static IServiceCollection AddTransactionalEmail(this IServiceCollection services, IConfiguration config, DeploymentSettings deployment, bool development, string signingKey)
    {
        services.AddSingleton(EmailSettings.From(config, deployment, development));
        services.AddSingleton(new EmailSecrets(signingKey));
        services.AddSingleton(new AccountSessions(signingKey));
        services.AddSingleton<ITransactionalEmailTransport, SesEmailTransport>();
        services.AddSingleton<EmailDeliveryService>(); services.AddHostedService<EmailDeliveryWorker>();
        return services;
    }
    public static void Configure(ModelBuilder b)
    {
        b.Entity<EmailDeliveryState>().ToTable("EmailDeliveryStates");
        b.Entity<EmailDeliveryState>().HasKey(row => new { row.UserId, row.Category });
        b.Entity<EmailDeliveryState>().Property(row => row.Category).HasMaxLength(20);
        b.Entity<EmailDeliveryState>().HasOne<User>().WithMany().HasForeignKey(row => row.UserId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<EmailToken>().ToTable("EmailTokens"); b.Entity<EmailToken>().HasKey(row => row.Hash);
        b.Entity<EmailToken>().Property(row => row.Hash).HasMaxLength(64).HasCharSet("ascii").UseCollation("ascii_bin");
        b.Entity<EmailToken>().Property(row => row.Nonce).HasMaxLength(32);
        b.Entity<EmailToken>().Property(row => row.Purpose).HasMaxLength(20); b.Entity<EmailToken>().Property(row => row.Email).HasMaxLength(255);
        b.Entity<EmailToken>().HasIndex(row => new { row.UserId, row.Purpose, row.CreatedAt }); b.Entity<EmailToken>().HasIndex(row => row.ExpiresAt);
        b.Entity<EmailToken>().HasOne<User>().WithMany().HasForeignKey(row => row.UserId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<EmailOutboxItem>().ToTable("EmailOutbox"); b.Entity<EmailOutboxItem>().Property(row => row.EventKey).HasMaxLength(200).HasCharSet("ascii").UseCollation("ascii_bin");
        b.Entity<EmailOutboxItem>().Property(row => row.Category).HasMaxLength(20); b.Entity<EmailOutboxItem>().Property(row => row.Recipient).HasMaxLength(255);
        b.Entity<EmailOutboxItem>().Property(row => row.Status).HasMaxLength(20); b.Entity<EmailOutboxItem>().Property(row => row.ProtectedToken).HasMaxLength(2048);
        b.Entity<EmailOutboxItem>().Property(row => row.ProviderMessageId).HasMaxLength(255); b.Entity<EmailOutboxItem>().Property(row => row.LastErrorCode).HasMaxLength(60);
        b.Entity<EmailOutboxItem>().HasIndex(row => new { row.UserId, row.EventKey }).IsUnique();
        b.Entity<EmailOutboxItem>().HasIndex(row => new { row.Status, row.AvailableAt, row.LeaseUntil });
        b.Entity<EmailOutboxItem>().HasIndex(row => new { row.UserId, row.Category, row.CreatedAt });
        b.Entity<EmailOutboxItem>().HasOne<User>().WithMany().HasForeignKey(row => row.UserId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<EmailOutboxItem>().HasOne<UserNotification>().WithMany().HasForeignKey(row => row.NotificationId).OnDelete(DeleteBehavior.Restrict);
        foreach (var name in new[] { nameof(User.EmailContactRequests), nameof(User.EmailMatches), nameof(User.EmailMessages), nameof(User.EmailDiscovery), nameof(User.EmailAccountActivity) })
            b.Entity<User>().Property<bool>(name).HasDefaultValue(true).HasSentinel(true);
    }
    public static string? Category(string kind) => kind switch {
        "incoming_like" or "incoming_expiring" => "contact", "match_created" => "match", "message_received" => "message", "discovery_available" => "discovery",
        "photo_expired" or "credit_added" or "like_refund" or "feedback_received" or "feedback_completed" or "feedback_expired" or "feedback_refund" => "activity", _ => null
    };
    public static async Task CaptureAsync(AppDb db, CancellationToken ct)
    {
        if (db.SuppressEmailCapture || db.EmailSettings?.Enabled != true) return;
        var addedLikes = db.ChangeTracker.Entries<Decision>().Where(row => row.State == EntityState.Added
            && row.Entity.Liked && row.Entity.RetiredAt == null).Select(row => row.Entity).ToArray();
        var events = db.ChangeTracker.Entries<UserNotification>().Where(row => row.State == EntityState.Added && row.Entity.CreatedAt >= DateTime.UtcNow.AddMinutes(-5))
            .Select(row => row.Entity).Where(row => Category(row.Kind) is not null && !ActivityNotifications.IsMatchInitiatorEmail(row, addedLikes)).ToArray();
        if (events.Length == 0) return;
        var ids = events.Select(row => row.UserId).Distinct().ToArray();
        var users = await db.Users.AsNoTracking().Where(row => ids.Contains(row.Id)).ToDictionaryAsync(row => row.Id, ct);
        foreach (var item in events)
        {
            if (!users.TryGetValue(item.UserId, out var user) || user.EmailVerifiedAt is null || !db.EmailSettings.Allows(user.Email)) continue;
            var category = Category(item.Kind)!;
            if (category == "discovery" ? !await DiscoveryEnabledAsync(db, item, ct) : !EmailPreferences.For(user).Allows(category)) continue;
            var eventKey = await TestEmailScenarios.CaptureEventKeyAsync(db, item, ct) ?? "notification:" + item.Id.ToString("N");
            if (db.Set<EmailOutboxItem>().Local.Any(row => row.UserId == user.Id && row.EventKey == eventKey)) continue;
            var now = NotificationVisits.Normalize(DateTime.UtcNow);
            db.Set<EmailOutboxItem>().Add(new() { UserId = user.Id, NotificationId = item.Id, Recipient = user.Email, Category = category,
                EventKey = eventKey, CreatedAt = now,
                AvailableAt = eventKey.StartsWith(TestEmailScenarios.OutboxMarker, StringComparison.Ordinal) ? now.AddDays(1)
                    : category == "message" ? now.AddMinutes(5) : category == "discovery" ? now.AddHours(23) : now });
        }
    }
    public static (string Kind, Guid Id)? DiscoveryProfile(UserNotification? notification)
    {
        if (notification?.Kind != "discovery_available" || notification.EntityId is not { } id || id == Guid.Empty) return null;
        return notification.EntityKind switch {
            "property" when notification.SearchRequestId is null && (notification.PropertyId is null || notification.PropertyId == id) => ("property", id),
            "search" when notification.PropertyId is null && (notification.SearchRequestId is null || notification.SearchRequestId == id) => ("search", id),
            _ => null
        };
    }
    // The profile bell is the only discovery consent. Check it again at delivery
    // so disabling it also suppresses email already waiting in the outbox.
    public static async Task<bool> DiscoveryEnabledAsync(AppDb db, UserNotification notification, CancellationToken ct)
    {
        if (DiscoveryProfile(notification) is not { } profile) return false;
        var userId = notification.UserId; var id = profile.Id;
        return await db.Set<DiscoveryAlertSubscription>().AsNoTracking().AnyAsync(row => row.UserId == userId && row.Enabled
            && (profile.Kind == "property"
                ? row.PropertyId == id && row.SearchRequestId == null && db.Properties.Any(p => p.Id == id && p.OwnerId == userId && !p.Archived && !p.Paused)
                : row.SearchRequestId == id && row.PropertyId == null && db.SearchRequests.Any(s => s.Id == id && s.OwnerId == userId && !s.Archived && !s.Paused)), ct);
    }
    public static string Subject(string category, UserNotification? notification = null, string? counterpartGivenName = null)
    {
        var givenName = PublicProfile.GivenName(counterpartGivenName);
        var name = givenName.Length == 0 ? "Valaki" : givenName;
        var kind = notification is not null && Category(notification.Kind) == category ? notification.Kind : null;
        return kind switch {
            "incoming_like" => name + " szeretné felvenni veled a kapcsolatot",
            "incoming_expiring" => name + " kapcsolatfelvételi kérelme 24 órán belül lejár!",
            "match_created" => "Kölcsönös az érdeklődés! " + name + " és te most már felvehetitek a kapcsolatot.",
            "message_received" => name + " üzenetet küldött neked",
            "discovery_available" when notification!.EntityKind == "search" => "Új ingatlanok várnak rád",
            "discovery_available" when notification!.EntityKind == "property" => "Új potenciális vevőket találtunk az ingatlanodhoz",
            "photo_expired" => "A hirdetésed képei lejártak - újítsd meg őket, míg nem késő!",
            "credit_added" => "A fiókodban krediteket írtunk jóvá",
            "like_refund" or "feedback_refund" => "Kredit-visszatérítést kaptál",
            "feedback_received" => "Visszajelzés érkezett az ingatlanodra",
            "feedback_completed" or "feedback_expired" => "Visszajelzés-csomagod lezárult",
            _ => category switch { "verify" => "Erősítsd meg az e-mail-címedet", "reset" => "Új jelszó beállítása", "contact" => "Új kapcsolatfelvételi kérelem", "match" => "Kölcsönös az érdeklődés!", "message" => "Új üzeneted érkezett", "discovery" => "Új ajánlások várnak rád", _ => "Új értesítésed érkezett" }
        };
    }
}
