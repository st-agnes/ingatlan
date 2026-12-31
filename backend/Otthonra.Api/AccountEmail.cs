using System.Data;
using System.Net;
using System.IdentityModel.Tokens.Jwt;
using System.Text;
using Microsoft.IdentityModel.Tokens;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed class AccountSessions(string signingKey)
{
    public object Create(User user, EmailSettings settings)
    {
        var pending = user.EmailVerifiedAt is null;
        var token = new JwtSecurityToken("otthonra-api", "otthonra-clients",
            [new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()), new Claim("sv", user.AuthVersion.ToString(System.Globalization.CultureInfo.InvariantCulture)),
             new Claim("scope", pending ? "email-verification" : "full")], expires: DateTime.UtcNow.AddHours(pending ? 1 : 12),
            signingCredentials: new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(signingKey)), SecurityAlgorithms.HmacSha256));
        return new { accessToken = new JwtSecurityTokenHandler().WriteToken(token), expiresIn = pending ? 3600 : 43200,
            user = Dto.Profile(user), verified = !pending, verificationRequired = pending, deliveryAvailable = settings.Ready };
    }
}
public sealed record EmailCodeInput(string? Code);
public sealed record EmailAddressInput(string? Email);
public sealed record EmailTokenInput(string? Token);
public sealed record ResetEmailPasswordInput(string? Token, string? Password);
public sealed record EmailPreferencesInput(EmailPreferences? Preferences);
public sealed record EmailUnsubscribePayload(Guid UserId, string Email, string Category, DateTime ExpiresAt,
    string? ProfileKind = null, Guid? ProfileId = null);
public sealed record EmailVerificationLinkPayload(Guid UserId, string Email, string ChallengeHash, DateTime ExpiresAt);

public static class AccountEmail
{
    public static void ValidateNewAddress(string email)
    {
        if (!EmailSettings.ValidAddress(email)) throw new ApiException(400, "Ékezet nélküli e-mail-címet adj meg, mert erre a címre nem tudunk megerősítő kódot küldeni.");
    }
    public const string VerificationPurpose = "verify";
    public const string ResetPurpose = "reset";
    public static object Settings(User user, EmailSettings settings) => new { user.Email, emailVerified = user.EmailVerifiedAt is not null,
        deliveryAvailable = settings.Ready, preferences = EmailPreferences.For(user) };
    public static object Accepted(EmailSettings settings) => new {
        message = "Ha az e-mail-címhez tartozik fiók, elküldjük a szükséges tudnivalókat.", deliveryAvailable = settings.Ready };

    public static void MapAccountEmail(this WebApplication app, RouteGroupBuilder auth, RouteGroupBuilder api)
    {
        if (app.Services.GetRequiredService<EmailSettings>().Capture)
            app.MapGet("/api/auth/test/email-code", async (string? purpose, HttpContext context, AppDb db, ClaimsPrincipal principal, IConfiguration config, EmailSecrets secrets, CancellationToken ct) =>
            {
                var expected = config["Tests:EmailCaptureKey"] ?? "";
                var provided = context.Request.Headers["X-Email-Capture-Key"].ToString();
                if (context.Connection.RemoteIpAddress is not { } address || !IPAddress.IsLoopback(address)
                    || !CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(provided))) return Results.NotFound();
                var kind = purpose == ResetPurpose ? ResetPurpose : VerificationPurpose; var uid = principal.UserId();
                var now = DateTime.UtcNow;
                var token = await db.Set<EmailToken>().AsNoTracking().Where(row => row.UserId == uid && row.Purpose == kind && row.ConsumedAt == null && row.ExpiresAt > now)
                    .OrderByDescending(row => row.CreatedAt).FirstOrDefaultAsync(ct);
                var key = token is null ? "" : "account:" + token.Hash;
                var message = await db.Set<EmailOutboxItem>().AsNoTracking().SingleOrDefaultAsync(row => row.UserId == uid && row.EventKey == key, ct);
                if (message?.ProtectedToken is null) return Results.NotFound();
                var raw = secrets.Unprotect(message.ProtectedToken, "account-token");
                return Results.Ok(new { code = kind == VerificationPurpose ? raw : null, token = kind == ResetPurpose ? raw : null });
            }).RequireAuthorization("EmailChallenge");
        api.MapGet("/email/settings", async (AppDb db, ClaimsPrincipal principal, EmailSettings settings, CancellationToken ct) =>
            Results.Ok(Settings(await db.Users.SingleAsync(user => user.Id == principal.UserId(), ct), settings)));
        api.MapPut("/email/settings", async (EmailPreferencesInput input, AppDb db, ClaimsPrincipal principal, EmailSettings settings, CancellationToken ct) =>
        {
            if (input.Preferences is null) throw new ApiException(400, "Add meg az e-mail-értesítések beállításait.");
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
            var user = await LockUserAsync(db, principal.UserId(), ct);
            input.Preferences.Apply(user); await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
            return Results.Ok(Settings(user, settings));
        });
        app.MapGet("/api/auth/verification-status", async (AppDb db, ClaimsPrincipal principal, EmailSettings settings, CancellationToken ct) =>
        {
            var user = await db.Users.AsNoTracking().SingleAsync(row => row.Id == principal.UserId(), ct);
            return Results.Ok(new { user.Email, emailVerified = user.EmailVerifiedAt is not null, verificationRequired = user.EmailVerifiedAt is null, deliveryAvailable = settings.Ready });
        }).RequireAuthorization("EmailChallenge");
        app.MapPost("/api/auth/resend-verification", async (AppDb db, ClaimsPrincipal principal, EmailSettings settings, EmailSecrets secrets, EmailDeliveryService delivery, CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
            var user = await LockUserAsync(db, principal.UserId(), ct);
            if (user.EmailVerifiedAt is null) await QueueAsync(db, user, VerificationPurpose, settings, secrets, DateTime.UtcNow, ct);
            await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
            await delivery.RunAsync(ct, user.Id); return Results.Accepted(value: Accepted(settings));
        }).RequireAuthorization("EmailChallenge").RequireRateLimiting("email-code");
        auth.MapPost("/forgot-password", async (EmailAddressInput input, AppDb db, EmailSettings settings, EmailSecrets secrets, EmailDeliveryService delivery, CancellationToken ct) =>
        {
            // Deliberately the same outcome for absent, malformed, suppressed and existing recipients.
            var email = input.Email?.Trim().ToLowerInvariant() ?? "";
            if (EmailSettings.ValidAddress(email))
            {
                var id = await db.Users.AsNoTracking().Where(user => user.Email == email).Select(user => (Guid?)user.Id).SingleOrDefaultAsync(ct);
                if (id is not null)
                {
                    await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
                    var user = await LockUserAsync(db, id.Value, ct);
                    if (user.Email == email) await QueueAsync(db, user, ResetPurpose, settings, secrets, DateTime.UtcNow, ct);
                    await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
                    await delivery.RunAsync(ct, user.Id);
                }
            }
            return Results.Accepted(value: Accepted(settings));
        });
        app.MapPost("/api/auth/verify-email", async (EmailCodeInput input, AppDb db, ClaimsPrincipal principal, EmailSettings settings, EmailSecrets secrets, AccountSessions sessions, CancellationToken ct) =>
        {
            var user = await VerifyCodeAsync(db, principal.UserId(), input.Code, secrets, ct);
            return Results.Ok(sessions.Create(user, settings));
        }).RequireAuthorization("EmailChallenge").RequireRateLimiting("email-code");
        app.MapPost("/api/auth/verify-email-link", async (EmailTokenInput input, AppDb db, ClaimsPrincipal principal, EmailSettings settings, EmailSecrets secrets, AccountSessions sessions, CancellationToken ct) =>
        {
            var user = await VerifyLinkAsync(db, principal.UserId(), input.Token, secrets, ct);
            return Results.Ok(sessions.Create(user, settings));
        }).RequireAuthorization("EmailChallenge").RequireRateLimiting("email-code");
        auth.MapPost("/reset-password", async (ResetEmailPasswordInput input, AppDb db, CancellationToken ct) =>
        {
            Rules.Password(input.Password!); await ConsumeAsync(db, input.Token, ResetPurpose, input.Password, ct);
            return Results.Ok(new { reset = true });
        });
        app.MapPost("/api/email/unsubscribe", async (EmailTokenInput input, AppDb db, EmailSecrets secrets, CancellationToken ct) =>
        {
            await UnsubscribeAsync(db, input.Token, secrets, DateTime.UtcNow, ct);
            return Results.Ok(new { unsubscribed = true });
        }).RequireRateLimiting("auth");
    }

    // Called while the source user transaction is open; delivery is always a separate operation.
    public static async Task QueueAsync(AppDb db, User user, string purpose, EmailSettings settings, EmailSecrets secrets, DateTime now, CancellationToken ct)
    {
        if (!settings.Allows(user.Email)) return;
        if (purpose is not VerificationPurpose and not ResetPurpose) throw new ArgumentOutOfRangeException(nameof(purpose));
        if (await db.Set<EmailToken>().AnyAsync(token => token.UserId == user.Id && token.Purpose == purpose && token.Email == user.Email && token.CreatedAt > now.AddMinutes(-1), ct)) return;
        if (await db.Set<EmailToken>().CountAsync(token => token.UserId == user.Id && token.Purpose == purpose && token.CreatedAt > now.AddHours(-1), ct) >= 5) return;
        await db.Set<EmailToken>().Where(token => token.UserId == user.Id && token.Purpose == purpose && token.ConsumedAt == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(token => token.ConsumedAt, now), ct);
        var raw = purpose == VerificationPurpose ? EmailSecrets.NewCode() : EmailSecrets.NewToken();
        var nonce = purpose == VerificationPurpose ? Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant() : null;
        var hash = purpose == VerificationPurpose ? secrets.CodeHash(user.Id, nonce!, raw) : EmailSecrets.Hash(raw);
        db.Set<EmailToken>().Add(new() { Hash = hash, Nonce = nonce, UserId = user.Id, Email = user.Email, Purpose = purpose, CreatedAt = now,
            ExpiresAt = now.AddMinutes(purpose == ResetPurpose ? 30 : 15) });
        db.Set<EmailOutboxItem>().Add(new() { UserId = user.Id, Recipient = user.Email, EventKey = "account:" + hash,
            Category = purpose, ProtectedToken = secrets.Protect(raw, "account-token"), CreatedAt = now, AvailableAt = now });
    }
    public static async Task InvalidateAsync(AppDb db, Guid userId, DateTime now, CancellationToken ct) =>
        await db.Set<EmailToken>().Where(token => token.UserId == userId && token.ConsumedAt == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(token => token.ConsumedAt, now), ct);
    public static async Task ConsumeAsync(AppDb db, string? raw, string purpose, string? password, CancellationToken ct)
    {
        if (raw is null || raw.Length != 64 || raw.Any(c => !Uri.IsHexDigit(c))) throw InvalidToken();
        var hash = EmailSecrets.Hash(raw);
        var owner = await db.Set<EmailToken>().AsNoTracking().Where(token => token.Hash == hash).Select(token => (Guid?)token.UserId).SingleOrDefaultAsync(ct);
        if (owner is null) throw InvalidToken();
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var user = await LockUserAsync(db, owner.Value, ct);
        var token = (await db.Set<EmailToken>().FromSqlInterpolated($"SELECT * FROM `EmailTokens` WHERE `Hash` = {hash} FOR UPDATE").ToListAsync(ct)).SingleOrDefault();
        var now = DateTime.UtcNow;
        if (token is null || token.Purpose != purpose || token.ConsumedAt is not null || token.ExpiresAt <= now || token.Email != user.Email) throw InvalidToken();
        token.ConsumedAt = now;
        if (purpose == ResetPurpose)
        {
            user.PasswordHash = Passwords.Hash(password!); user.AuthVersion = checked(user.AuthVersion + 1);
            await InvalidateAsync(db, user.Id, now, ct);
        }
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
    }
    public static async Task<User> VerifyCodeAsync(AppDb db, Guid userId, string? code, EmailSecrets secrets, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var user = await LockUserAsync(db, userId, ct);
        // A lost successful response must not strand an authenticated pending session.
        // This only acknowledges this same user's durable proof; no code is reused.
        if (user.EmailVerifiedAt is not null) { await tx.CommitAsync(ct); return user; }
        var now = DateTime.UtcNow;
        var token = await db.Set<EmailToken>().Where(row => row.UserId == userId && row.Purpose == VerificationPurpose && row.Email == user.Email && row.ConsumedAt == null)
            .OrderByDescending(row => row.CreatedAt).FirstOrDefaultAsync(ct);
        if (token is null || token.ExpiresAt <= now || token.Attempts >= 5) throw InvalidCode();
        token.Attempts++;
        var matches = code is not null && code.Length == 6 && code.All(c => c is >= '0' and <= '9') && token.Nonce is not null
            && CryptographicOperations.FixedTimeEquals(Convert.FromHexString(token.Hash), Convert.FromHexString(secrets.CodeHash(userId, token.Nonce, code)));
        if (!matches)
        {
            if (token.Attempts >= 5) token.ConsumedAt = now;
            await db.SaveChangesAsync(ct); await tx.CommitAsync(ct); throw InvalidCode();
        }
        await CompleteVerificationAsync(db, user, token, now, ct);
        await tx.CommitAsync(ct); return user;
    }
    public static string VerificationLink(User user, EmailOutboxItem row, EmailSettings settings, EmailSecrets secrets)
    {
        if (!Uri.TryCreate(settings.PublicOrigin, UriKind.Absolute, out var origin) || origin.UserInfo != "" || origin.Query != "" || origin.Fragment != ""
            || origin.AbsolutePath != "/" || !(origin.Scheme == "https" || settings.Development && origin.Scheme == "http" && origin.IsLoopback))
            throw new InvalidOperationException("Verification links require a trusted public origin.");
        const string prefix = "account:";
        if (row.Category != VerificationPurpose || row.UserId != user.Id || row.Recipient != user.Email || !row.EventKey.StartsWith(prefix, StringComparison.Ordinal)
            || !ValidChallengeHash(row.EventKey[prefix.Length..])) throw InvalidToken();
        var payload = new EmailVerificationLinkPayload(user.Id, user.Email, row.EventKey[prefix.Length..], row.CreatedAt.AddMinutes(15));
        return origin.AbsoluteUri + "#verify-email?token=" + Uri.EscapeDataString(secrets.Protect(JsonSerializer.Serialize(payload), "verification-link"));
    }
    public static EmailVerificationLinkPayload DecodeVerificationLink(string? value, EmailSecrets secrets, DateTime now)
    {
        try
        {
            if (value is null || value.Length is < 32 or > 1024 || value.Any(c => !(c is >= 'A' and <= 'Z' or >= 'a' and <= 'z' or >= '0' and <= '9' or '_' or '-')))
                throw InvalidToken();
            var payload = JsonSerializer.Deserialize<EmailVerificationLinkPayload>(secrets.Unprotect(value, "verification-link"));
            if (payload is null || payload.UserId == Guid.Empty || payload.Email is null || !EmailSettings.ValidAddress(payload.Email)
                || !ValidChallengeHash(payload.ChallengeHash) || payload.ExpiresAt <= now) throw InvalidToken();
            return payload;
        }
        catch (Exception error) when (error is CryptographicException or FormatException or JsonException or ArgumentException) { throw InvalidToken(); }
    }
    public static async Task<User> VerifyLinkAsync(AppDb db, Guid userId, string? value, EmailSecrets secrets, CancellationToken ct)
    {
        var payload = DecodeVerificationLink(value, secrets, DateTime.UtcNow);
        // A link proves only this challenge in the already authenticated account.
        if (payload.UserId != userId) throw InvalidToken();
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var user = await LockUserAsync(db, userId, ct);
        var now = DateTime.UtcNow;
        if (user.EmailVerifiedAt is not null || user.Email != payload.Email || payload.ExpiresAt <= now) throw InvalidToken();
        var token = await db.Set<EmailToken>().Where(row => row.UserId == userId && row.Purpose == VerificationPurpose && row.Email == user.Email && row.ConsumedAt == null)
            .OrderByDescending(row => row.CreatedAt).FirstOrDefaultAsync(ct);
        if (token is null || token.Hash != payload.ChallengeHash || token.ExpiresAt != payload.ExpiresAt || token.ExpiresAt <= now || token.Attempts >= 5) throw InvalidToken();
        await CompleteVerificationAsync(db, user, token, now, ct);
        await tx.CommitAsync(ct); return user;
    }
    private static bool ValidChallengeHash(string? value) => value is { Length: 64 } && value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');
    private static async Task CompleteVerificationAsync(AppDb db, User user, EmailToken token, DateTime now, CancellationToken ct)
    {
        // Keep the pending session valid for a lost-response retry, as in code verification.
        token.ConsumedAt = now; user.EmailVerifiedAt = now;
        await db.SaveChangesAsync(ct);
    }
    private static ApiException InvalidCode() => new(400, "A megerősítő kód hibás vagy lejárt. Ellenőrizd a kódot, vagy kérj újat.");
    public static async Task<User> LockUserAsync(AppDb db, Guid id, CancellationToken ct)
    {
        var tracked = db.ChangeTracker.Entries<User>().Any(entry => entry.Entity.Id == id);
        var user = (await db.Users.FromSqlInterpolated($"SELECT * FROM `Users` WHERE `Id` = {id} FOR UPDATE").ToListAsync(ct)).SingleOrDefault()
            ?? throw new ApiException(401, "A munkameneted lejárt. Jelentkezz be újra.");
        if (tracked) await db.Entry(user).ReloadAsync(ct);
        return user;
    }
    public static async Task ValidateSessionAsync(TokenValidatedContext context)
    {
        var value = context.Principal?.FindFirstValue("sv");
        if (value is not null && (!int.TryParse(value, out var parsed) || parsed < 0)) { context.Fail("Invalid session version."); return; }
        if (!Guid.TryParse(context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier), out var id)) { context.Fail("Invalid session."); return; }
        var version = value is null ? 0 : int.Parse(value, System.Globalization.CultureInfo.InvariantCulture);
        var db = context.HttpContext.RequestServices.GetRequiredService<AppDb>();
        var current = await db.Users.AsNoTracking().Where(user => user.Id == id).Select(user => new { user.AuthVersion, Verified = user.EmailVerifiedAt != null }).SingleOrDefaultAsync(context.HttpContext.RequestAborted);
        if (current is null || current.AuthVersion != version) { context.Fail("Session revoked."); return; }
        if (context.Principal?.Identity is ClaimsIdentity identity) identity.AddClaim(new Claim("server_email_verified", current.Verified ? "true" : "false"));
    }
    public static string UnsubscribeToken(User user, string category, EmailSecrets secrets, DateTime now, UserNotification? notification = null)
    {
        var profile = category == "discovery" ? TransactionalEmail.DiscoveryProfile(notification) : null;
        if (category == "discovery" && (profile is null || notification?.UserId != user.Id)) throw InvalidToken();
        return secrets.Protect(JsonSerializer.Serialize(new EmailUnsubscribePayload(user.Id, user.Email, category, now.AddDays(90), profile?.Kind, profile?.Id)), "unsubscribe");
    }
    public static EmailUnsubscribePayload DecodeUnsubscribe(string? value, EmailSecrets secrets, DateTime now)
    {
        try
        {
            if (value is null || value.Length is < 32 or > 1024) throw InvalidToken();
            var payload = JsonSerializer.Deserialize<EmailUnsubscribePayload>(secrets.Unprotect(value, "unsubscribe"));
            if (payload is null || payload.UserId == Guid.Empty || payload.Email is null || !EmailSettings.ValidAddress(payload.Email)
                || payload.ExpiresAt <= now || !new[] { "contact", "match", "message", "discovery", "activity" }.Contains(payload.Category)) throw InvalidToken();
            if (payload.Category == "discovery")
            {
                if (payload.ProfileKind is null && payload.ProfileId is null)
                    throw new ApiException(400, "Ez a régi leiratkozási hivatkozás már nem használható. Az új találatok értesítéseit az adott profil csengő ikonjánál kapcsolhatod ki.");
                if (payload.ProfileKind is not ("property" or "search") || payload.ProfileId is null || payload.ProfileId == Guid.Empty) throw InvalidToken();
            }
            else if (payload.ProfileKind is not null || payload.ProfileId is not null) throw InvalidToken();
            return payload;
        }
        catch (Exception error) when (error is CryptographicException or FormatException or JsonException or ArgumentException) { throw InvalidToken(); }
    }
    public static async Task UnsubscribeAsync(AppDb db, string? value, EmailSecrets secrets, DateTime now, CancellationToken ct = default)
    {
        var payload = DecodeUnsubscribe(value, secrets, now);
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var user = await LockUserAsync(db, payload.UserId, ct);
        if (user.Email != payload.Email) throw InvalidToken();
        if (payload.Category == "discovery")
        {
            var id = payload.ProfileId!.Value;
            var owned = payload.ProfileKind == "property"
                ? await db.Properties.AsNoTracking().AnyAsync(row => row.Id == id && row.OwnerId == user.Id, ct)
                : await db.SearchRequests.AsNoTracking().AnyAsync(row => row.Id == id && row.OwnerId == user.Id, ct);
            if (!owned) throw InvalidToken();
            var subscription = await DiscoveryAlerts.SubscriptionQuery(db, user.Id, payload.ProfileKind!, id).SingleOrDefaultAsync(ct);
            if (subscription is null) throw InvalidToken();
            subscription.Enabled = false;
        }
        else Disable(user, payload.Category);
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
    }
    private static void Disable(User user, string category)
    {
        switch (category) { case "contact": user.EmailContactRequests = false; break; case "match": user.EmailMatches = false; break;
            case "message": user.EmailMessages = false; break; case "activity": user.EmailAccountActivity = false; break;
            default: throw InvalidToken(); }
    }
    private static ApiException InvalidToken() => new(400, "Ez a hivatkozás érvénytelen vagy lejárt. Kérj újat.");
}
