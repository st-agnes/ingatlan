using System.Data;
using System.Globalization;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

// Orders are server-priced and credited only after an authenticated Stripe event.
public sealed class PaymentOrder
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public string Purpose { get; set; } = "credits";
    public Guid? PhotoPurchaseId { get; set; }
    public string? CheckoutUrl { get; set; }
    public int Credits { get; set; }
    public long AmountMinor { get; set; }
    public string Currency { get; set; } = "huf";
    public string? StripeSessionId { get; set; }
    public string Status { get; set; } = "pending";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? CreditedAt { get; set; }
}
public record CheckoutInput(int Amount);
public record PhotoCheckoutInput(Guid RequestId);
public sealed record StripeCheckoutSession(string Id, string Url);

public static class Payments
{
    private const long MaximumWebhookBytes = 256 * 1024;

    public static void Configure(ModelBuilder b)
    {
        b.Entity<PaymentOrder>().ToTable("PaymentOrders");
        b.Entity<PaymentOrder>().Property(x => x.Purpose).HasMaxLength(32).HasDefaultValue("credits");
        b.Entity<PaymentOrder>().Property(x => x.CheckoutUrl).HasMaxLength(2048);
        b.Entity<PaymentOrder>().HasIndex(x => x.PhotoPurchaseId).HasDatabaseName("IXPaymentOrdersPhotoPurchaseId");
        b.Entity<PaymentOrder>().HasOne<PhotoPurchase>().WithMany().HasForeignKey(x => x.PhotoPurchaseId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<PaymentOrder>().HasIndex(x => x.StripeSessionId).IsUnique();
        b.Entity<PaymentOrder>().HasIndex(x => new { x.UserId, x.CreatedAt });
        b.Entity<PaymentOrder>().HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
    }

    public static void MapPayments(this WebApplication app)
    {
        app.MapPost("/api/credits/checkout", async Task<IResult> (CheckoutInput input, ClaimsPrincipal principal, AppDb db, IConfiguration config, IHttpClientFactory clients, CancellationToken cancellationToken) =>
        {
            if (!CreditPricing.TryPackageAmountMinor(input.Amount, out var price)) throw new ApiException(400, $"Válassz {string.Join(", ", CreditPricing.PackageAmounts)} kredites csomagot.");
            var secret = config["Stripe:SecretKey"];
            var success = config["Stripe:SuccessUrl"];
            var cancel = config["Stripe:CancelUrl"];
            if (string.IsNullOrWhiteSpace(secret) || !ReturnUrl(success, app.Environment.IsDevelopment()) || !ReturnUrl(cancel, app.Environment.IsDevelopment()))
                throw new ApiException(503, "A bankkártyás fizetés még nincs beállítva. Kérjük, próbáld később.");
            var userId = principal.UserId();
            if (!await db.Users.AnyAsync(u => u.Id == userId, cancellationToken)) throw new ApiException(401, "A fiók nem található.");
            var order = new PaymentOrder { UserId = userId, Credits = input.Amount, AmountMinor = price, Currency = CreditPricing.Currency };
            db.Set<PaymentOrder>().Add(order);
            await db.SaveChangesAsync(cancellationToken);
            using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.stripe.com/v1/checkout/sessions");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secret);
            request.Headers.Add("Idempotency-Key", "otthonra-order-" + order.Id.ToString("N"));
            request.Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["mode"] = "payment",
                ["payment_method_types[0]"] = "card",
                ["success_url"] = success!,
                ["cancel_url"] = cancel!,
                ["client_reference_id"] = order.Id.ToString(),
                ["metadata[orderId]"] = order.Id.ToString(),
                ["metadata[userId]"] = userId.ToString(),
                ["line_items[0][quantity]"] = "1",
                ["line_items[0][price_data][currency]"] = order.Currency,
                ["line_items[0][price_data][unit_amount]"] = price.ToString(CultureInfo.InvariantCulture),
                ["line_items[0][price_data][product_data][name]"] = $"lakáspiac.com – {input.Amount} kredit"
            });
            HttpResponseMessage response;
            try { response = await clients.CreateClient("stripe").SendAsync(request, cancellationToken); }
            catch (HttpRequestException) { throw new ApiException(502, "A fizetési szolgáltató jelenleg nem érhető el. Próbáld később."); }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { throw new ApiException(502, "A fizetési szolgáltató nem válaszolt időben. Próbáld később."); }
            using (response)
            {
                if (!response.IsSuccessStatusCode) throw new ApiException(502, "A fizetési szolgáltató nem tudta elindítani a vásárlást. Próbáld később.");
                using var result = ParseStripeResponse(await response.Content.ReadAsStringAsync(cancellationToken));
                var session = result.RootElement;
                var sessionId = String(session, "id");
                var url = String(session, "url");
                if (string.IsNullOrWhiteSpace(sessionId) || !Uri.TryCreate(url, UriKind.Absolute, out var checkoutUri) || checkoutUri.Scheme != "https" || checkoutUri.Host != "checkout.stripe.com")
                    throw new ApiException(502, "A fizetési szolgáltató érvénytelen választ küldött.");
                order.StripeSessionId = sessionId;
                await db.SaveChangesAsync(cancellationToken);
                return Results.Ok(new { orderId = order.Id, checkoutUrl = url });
            }
        }).RequireAuthorization();

        app.MapPost("/api/properties/{propertyId:guid}/photo-purchases/{purchaseId:guid}/checkout",
            async (Guid propertyId, Guid purchaseId, PhotoCheckoutInput input, ClaimsPrincipal principal, AppDb db,
                IConfiguration config, IHttpClientFactory clients, CancellationToken ct) =>
                await PhotoCheckoutAsync(db, principal.UserId(), propertyId, purchaseId, input.RequestId, config, clients, app.Environment.IsDevelopment(), ct))
            .RequireAuthorization();

        app.MapPost("/api/payments/stripe/webhook", async Task<IResult> (HttpRequest request, AppDb db, IConfiguration config, CancellationToken cancellationToken) =>
        {
            var webhookSecret = config["Stripe:WebhookSecret"];
            if (string.IsNullOrWhiteSpace(webhookSecret)) throw new ApiException(503, "A fizetési webhook nincs beállítva.");
            if (request.ContentLength > MaximumWebhookBytes) return Results.StatusCode(413);
            await using var buffer = new MemoryStream();
            var chunk = new byte[8192];
            int read;
            while ((read = await request.Body.ReadAsync(chunk.AsMemory(), cancellationToken)) > 0)
            {
                if (buffer.Length + read > MaximumWebhookBytes) return Results.StatusCode(413);
                await buffer.WriteAsync(chunk.AsMemory(0, read), cancellationToken);
            }
            var raw = buffer.ToArray();
            if (!VerifySignature(raw, request.Headers["Stripe-Signature"].ToString(), webhookSecret, DateTimeOffset.UtcNow))
                return Results.BadRequest(new { message = "Érvénytelen fizetési aláírás." });
            JsonDocument document;
            try { document = JsonDocument.Parse(raw); }
            catch (JsonException) { return Results.BadRequest(new { message = "Érvénytelen JSON." }); }
            using (document)
            {
                var evt = document.RootElement;
                var eventType = String(evt, "type");
                if (eventType is not ("checkout.session.completed" or "checkout.session.async_payment_succeeded" or "checkout.session.expired")) return Results.Ok(new { received = true });
                var expiredPhotoSession = eventType == "checkout.session.expired";
                if (!evt.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object || !data.TryGetProperty("object", out var session)) return Results.BadRequest();
                if (!expiredPhotoSession && String(session, "payment_status") != "paid") return Results.Ok(new { received = true });
                if (!session.TryGetProperty("metadata", out var metadata) || metadata.ValueKind != JsonValueKind.Object || !Guid.TryParse(String(metadata, "orderId"), out var orderId)) return Results.Ok(new { received = true });
                var sessionId = String(session, "id");
                if (string.IsNullOrWhiteSpace(sessionId)) return Results.BadRequest();
                // Photo redemptions lock the owner, property and purchase before
                // their order, matching wallet activation. Credit-only orders keep
                // their existing independent receipt path.
                var purpose = await db.Set<PaymentOrder>().AsNoTracking().Where(row => row.Id == orderId)
                    .Select(row => row.Purpose).SingleOrDefaultAsync(cancellationToken);
                if (purpose == "photo") return await ConfirmPhotoPaymentAsync(db, orderId, session, DateTime.UtcNow, cancellationToken, expiredPhotoSession);
                if (expiredPhotoSession) return Results.Ok(new { received = true });
                if (purpose is not null && purpose != "credits") return Results.BadRequest(new { message = "Ismeretlen fizetési cél." });
                await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
                var order = (await db.Set<PaymentOrder>().FromSqlInterpolated($"SELECT * FROM `PaymentOrders` WHERE `Id` = {orderId} FOR UPDATE").ToListAsync(cancellationToken)).SingleOrDefault();
                if (order is null) return Results.BadRequest(new { message = "Ismeretlen fizetési rendelés." });
                if ((order.StripeSessionId is not null && order.StripeSessionId != sessionId) || String(session, "client_reference_id") != order.Id.ToString() || String(metadata, "userId") != order.UserId.ToString() || String(session, "currency") != order.Currency || !session.TryGetProperty("amount_total", out var amount) || amount.ValueKind != JsonValueKind.Number || !amount.TryGetInt64(out var paidAmount) || paidAmount != order.AmountMinor)
                    return Results.BadRequest(new { message = "A fizetési rendelés adatai nem egyeznek." });
                if (order.Status == "credited") { await tx.CommitAsync(cancellationToken); return Results.Ok(new { received = true }); }
                var user = (await db.Users.FromSqlInterpolated($"SELECT * FROM `Users` WHERE `Id` = {order.UserId} FOR UPDATE").ToListAsync(cancellationToken)).SingleOrDefault();
                if (user is null) throw new ApiException(409, "A fizető fiókja nem található.");
                if (user.Credits > int.MaxValue - order.Credits) throw new ApiException(409, "A kreditegyenleg elérte a felső korlátot.");
                user.Credits += order.Credits;
                order.StripeSessionId = sessionId;
                order.Status = "credited";
                order.CreditedAt = DateTime.UtcNow;
                // Reusing order ID as ledger ID gives a second uniqueness barrier.
                db.CreditEntries.Add(new CreditEntry { Id = order.Id, UserId = user.Id, Amount = order.Credits, Description = $"Bankkártyás vásárlás – {order.Credits} kredit" });
                await db.SaveChangesAsync(cancellationToken);
                await tx.CommitAsync(cancellationToken);
                return Results.Ok(new { received = true });
            }
        });
    }

    public static async Task<IResult> PhotoCheckoutAsync(AppDb db, Guid ownerId, Guid propertyId, Guid purchaseId,
        Guid requestId, IConfiguration config, IHttpClientFactory clients, bool development, CancellationToken ct = default)
    {
        if (requestId == Guid.Empty) throw new ApiException(400, "Érvénytelen fizetési azonosító.");
        var secret = config["Stripe:SecretKey"];
        var success = PhotoReturnUrl(config["Stripe:PhotoSuccessUrl"] ?? config["Stripe:SuccessUrl"], development);
        var cancel = PhotoReturnUrl(config["Stripe:PhotoCancelUrl"] ?? config["Stripe:CancelUrl"], development);
        if (string.IsNullOrWhiteSpace(secret) || success is null || cancel is null)
            throw new ApiException(503, "A bankkártyás fizetés még nincs beállítva. Próbáld később.");
        PaymentOrder order;
        await using (var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
        {
            var (_, _, purchase) = await PhotoPurchases.LockAsync(db, ownerId, propertyId, purchaseId, ct);
            var previousOrder = (await db.Set<PaymentOrder>().FromSqlInterpolated(
                $"SELECT * FROM `PaymentOrders` WHERE `PhotoPurchaseId` = {purchaseId} AND `Status` IN ('pending','credited') ORDER BY `CreatedAt` DESC LIMIT 1 FOR UPDATE").ToListAsync(ct)).SingleOrDefault();
            if (purchase.Status == "active")
            {
                await tx.CommitAsync(ct);
                return Results.Ok(new { orderId = (Guid?)previousOrder?.Id, purchaseId, paid = true, checkoutUrl = (string?)null });
            }
            order = previousOrder ?? new PaymentOrder { UserId = ownerId, Purpose = "photo", PhotoPurchaseId = purchase.Id,
                Credits = purchase.CreditsRequired, AmountMinor = purchase.AmountMinor, Currency = purchase.Currency };
            if (purchase.Status != "pending" || purchase.PaymentMethod is not (null or "card"))
                throw new ApiException(409, "Ehhez a fényképvásárláshoz már másik fizetési módot választottál.");
            if (order.UserId != ownerId || order.Purpose != "photo" || order.PhotoPurchaseId != purchase.Id
                || order.Credits != purchase.CreditsRequired || order.AmountMinor != purchase.AmountMinor || order.Currency != purchase.Currency)
                throw new ApiException(409, "A fizetési rendelés adatai eltérnek a fényképvásárlástól.");
            // Choose the method before contacting Stripe. A competing wallet
            // redemption cannot charge this same purchase in the meantime.
            purchase.PaymentMethod = "card";
            if (db.Entry(order).State == EntityState.Detached) db.Set<PaymentOrder>().Add(order);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        if (order.CheckoutUrl is not null) return Results.Ok(new { orderId = order.Id, purchaseId, checkoutUrl = order.CheckoutUrl });
        // No database transaction or lock survives this provider call.
        var checkout = await CreatePhotoCheckoutAsync(order, propertyId, secret!, success, cancel, clients, ct);
        // A callback may activate the purchase during the HTTP call. Re-read
        // fresh tracked rows under locks instead of retaining the old snapshot.
        db.ChangeTracker.Clear();
        await using (var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct))
        {
            await PhotoPurchases.LockAsync(db, ownerId, propertyId, purchaseId, ct);
            var current = (await db.Set<PaymentOrder>().FromSqlInterpolated(
                $"SELECT * FROM `PaymentOrders` WHERE `Id` = {order.Id} FOR UPDATE").ToListAsync(ct)).Single();
            if (current.StripeSessionId is not null && current.StripeSessionId != checkout.Id)
                throw new ApiException(502, "A fizetési szolgáltató eltérő fizetési azonosítót küldött.");
            if (current.Status == "expired") throw new ApiException(409, "Ez a fizetési munkamenet már lejárt. Indítsd újra a fizetést.");
            if (current.Status == "credited")
            {
                await tx.CommitAsync(ct);
                return Results.Ok(new { orderId = current.Id, purchaseId, paid = true, checkoutUrl = (string?)null });
            }
            current.StripeSessionId = checkout.Id; current.CheckoutUrl = checkout.Url;
            await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
        }
        return Results.Ok(new { orderId = order.Id, purchaseId, checkoutUrl = checkout.Url });
    }

    public static async Task<StripeCheckoutSession> CreatePhotoCheckoutAsync(PaymentOrder order, Guid propertyId,
        string secret, string success, string cancel, IHttpClientFactory clients, CancellationToken ct = default)
    {
        if (order.Purpose != "photo" || !order.PhotoPurchaseId.HasValue || order.Credits is < 1 or > PropertyPhotoTerms.PaidMaximum
            || order.AmountMinor <= 0 || order.Currency != CreditPricing.Currency)
            throw new ApiException(409, "Érvénytelen fénykép-fizetési rendelés.");
        using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.stripe.com/v1/checkout/sessions");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secret);
        request.Headers.Add("Idempotency-Key", "otthonra-order-" + order.Id.ToString("N"));
        request.Content = new FormUrlEncodedContent(new Dictionary<string, string> {
            ["mode"] = "payment", ["payment_method_types[0]"] = "card", ["success_url"] = success,
            ["cancel_url"] = cancel, ["client_reference_id"] = order.Id.ToString(),
            ["metadata[orderId]"] = order.Id.ToString(), ["metadata[userId]"] = order.UserId.ToString(),
            ["metadata[purpose]"] = "photo", ["metadata[photoPurchaseId]"] = order.PhotoPurchaseId.Value.ToString(),
            ["metadata[propertyId]"] = propertyId.ToString(), ["line_items[0][quantity]"] = "1",
            ["line_items[0][price_data][currency]"] = order.Currency,
            ["line_items[0][price_data][unit_amount]"] = order.AmountMinor.ToString(CultureInfo.InvariantCulture),
            ["line_items[0][price_data][product_data][name]"] = $"lakáspiac.com – {order.Credits} fényképhely fél évre"
        });
        HttpResponseMessage response;
        try { response = await clients.CreateClient("stripe").SendAsync(request, ct); }
        catch (HttpRequestException) { throw new ApiException(502, "A fizetési szolgáltató jelenleg nem érhető el. Próbáld később."); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { throw new ApiException(502, "A fizetési szolgáltató nem válaszolt időben. Próbáld később."); }
        using (response)
        {
            if (!response.IsSuccessStatusCode) throw new ApiException(502, "A fizetési szolgáltató nem tudta elindítani a vásárlást. Próbáld később.");
            using var document = ParseStripeResponse(await response.Content.ReadAsStringAsync(ct));
            var id = String(document.RootElement, "id"); var url = String(document.RootElement, "url");
            if (string.IsNullOrWhiteSpace(id) || id.Length > 255 || url is null || url.Length > 2048
                || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != "https" || uri.Host != "checkout.stripe.com" || uri.UserInfo.Length > 0)
                throw new ApiException(502, "A fizetési szolgáltató érvénytelen választ küldött.");
            return new(id, url);
        }
    }

    public static bool PhotoSessionMatches(JsonElement session, PaymentOrder order, PhotoPurchase purchase, bool requirePaid = true)
    {
        if (session.ValueKind != JsonValueKind.Object || order.Purpose != "photo" || order.PhotoPurchaseId != purchase.Id || order.UserId != purchase.OwnerId
            || order.Credits is < 1 or > PropertyPhotoTerms.PaidMaximum || order.Credits != purchase.Quantity || order.Credits != purchase.CreditsRequired || order.AmountMinor != purchase.AmountMinor || order.Currency != purchase.Currency
            || !session.TryGetProperty("metadata", out var metadata) || metadata.ValueKind != JsonValueKind.Object) return false;
        var sessionId = String(session, "id");
        return !string.IsNullOrWhiteSpace(sessionId) && sessionId.Length <= 255
            && (order.StripeSessionId is null || order.StripeSessionId == sessionId)
            && String(session, "mode") == "payment" && (!requirePaid || String(session, "payment_status") == "paid")
            && String(session, "client_reference_id") == order.Id.ToString()
            && String(metadata, "orderId") == order.Id.ToString() && String(metadata, "userId") == order.UserId.ToString()
            && String(metadata, "purpose") == "photo" && String(metadata, "photoPurchaseId") == purchase.Id.ToString()
            && String(metadata, "propertyId") == purchase.PropertyId.ToString() && String(session, "currency") == order.Currency
            && session.TryGetProperty("amount_total", out var amount) && amount.ValueKind == JsonValueKind.Number
            && amount.TryGetInt64(out var paid) && paid == order.AmountMinor;
    }

    public static async Task<bool> ApplyPhotoPaymentLockedAsync(AppDb db, User owner, Property property,
        PhotoPurchase purchase, PaymentOrder order, JsonElement session, DateTime now, CancellationToken ct = default)
    {
        if (!PhotoSessionMatches(session, order, purchase) || owner.Id != order.UserId || property.Id != purchase.PropertyId
            || property.OwnerId != owner.Id || purchase.PaymentMethod != "card")
            throw new ApiException(400, "A fizetési rendelés adatai nem egyeznek.");
        if (order.Status == "credited")
        {
            if (purchase.Status != "active") throw new ApiException(409, "A korábbi fizetés visszaigazolása hiányos.");
            return false;
        }
        if (order.Status is not ("pending" or "expired") || purchase.Status is not ("pending" or "active")) throw new ApiException(409, "A vásárlás már másik módon teljesült.");
        if (order.Credits <= 0 || order.Credits != purchase.CreditsRequired)
            throw new ApiException(409, "Érvénytelen kreditmennyiség.");
        // The card buys the full credit amount and immediately redeems it.
        // Keep both immutable ledger entries, without spending starter credits
        // or overflowing a transient intermediate balance.
        var redeem = purchase.Status == "pending";
        var balance = checked((long)owner.Credits + order.Credits - (redeem ? purchase.CreditsRequired : 0));
        if (balance is < 0 or > int.MaxValue) throw new ApiException(409, "A kreditegyenleg elérte a felső korlátot.");
        if (redeem) await PhotoPurchases.ActivateLockedAsync(db, owner, property, purchase, now, "card", ct);
        owner.Credits = (int)balance; owner.PhotoWalletEnabled = true;
        db.CreditEntries.Add(new CreditEntry { Id = order.Id, UserId = owner.Id, Amount = order.Credits,
            Description = $"Bankkártyás vásárlás – {order.Credits} kredit fényképhelyekhez", CreatedAt = now });
        // An exceptional second genuinely paid attempt still buys credits,
        // but never redeems this purchase or extends its expiry a second time.
        if (redeem) db.CreditEntries.Add(new CreditEntry { Id = purchase.Id, UserId = owner.Id, Amount = -purchase.CreditsRequired,
            Description = $"{purchase.CreditsRequired} fizetett fényképhely, fél évre", CreatedAt = now });
        order.StripeSessionId = String(session, "id"); order.Status = "credited"; order.CreditedAt = now;
        return true;
    }

    public static bool ExpirePhotoPaymentLocked(PaymentOrder order, PhotoPurchase purchase, JsonElement session)
    {
        if (!PhotoSessionMatches(session, order, purchase, requirePaid: false) || String(session, "status") != "expired"
            || String(session, "payment_status") == "paid" || purchase.PaymentMethod != "card")
            throw new ApiException(400, "A lejárt fizetési rendelés adatai nem egyeznek.");
        if (order.Status != "pending") return false;
        order.StripeSessionId = String(session, "id"); order.Status = "expired"; order.CheckoutUrl = null;
        return true;
    }

    private static async Task<IResult> ConfirmPhotoPaymentAsync(AppDb db, Guid orderId, JsonElement session, DateTime now, CancellationToken ct, bool expired = false)
    {
        var snapshot = await db.Set<PaymentOrder>().AsNoTracking().SingleOrDefaultAsync(row => row.Id == orderId, ct);
        if (snapshot is null) return Results.BadRequest(new { message = "Ismeretlen fizetési rendelés." });
        if (snapshot.PhotoPurchaseId is not Guid purchaseId) return Results.BadRequest(new { message = "A fényképvásárlás azonosítója hiányzik." });
        var propertyId = await db.Set<PhotoPurchase>().AsNoTracking().Where(row => row.Id == purchaseId && row.OwnerId == snapshot.UserId)
            .Select(row => (Guid?)row.PropertyId).SingleOrDefaultAsync(ct);
        if (!propertyId.HasValue) return Results.BadRequest(new { message = "Ismeretlen fényképvásárlás." });
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var (owner, property, purchase) = await PhotoPurchases.LockAsync(db, snapshot.UserId, propertyId.Value, purchaseId, ct, includeArchived: true);
        var order = (await db.Set<PaymentOrder>().FromSqlInterpolated(
            $"SELECT * FROM `PaymentOrders` WHERE `Id` = {orderId} FOR UPDATE").ToListAsync(ct)).Single();
        if (expired) ExpirePhotoPaymentLocked(order, purchase, session);
        else await ApplyPhotoPaymentLockedAsync(db, owner, property, purchase, order, session, now, ct);
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
        return Results.Ok(new { received = true });
    }

    private static string? PhotoReturnUrl(string? configured, bool development)
    {
        if (!ReturnUrl(configured, development)) return null;
        return new UriBuilder(configured!) { Fragment = "onboarding" }.Uri.AbsoluteUri;
    }

    public static bool VerifySignature(byte[] body, string header, string secret, DateTimeOffset now)
    {
        var fields = header.Split(',').Select(p => p.Split('=', 2)).Where(p => p.Length == 2).ToArray();
        var timestamp = fields.FirstOrDefault(p => p[0] == "t")?[1];
        var current = now.ToUnixTimeSeconds();
        if (!long.TryParse(timestamp, NumberStyles.None, CultureInfo.InvariantCulture, out var seconds) || seconds < current - 300 || seconds > current + 300) return false;
        var prefix = Encoding.UTF8.GetBytes(timestamp + ".");
        var signed = new byte[prefix.Length + body.Length];
        prefix.CopyTo(signed, 0); body.CopyTo(signed, prefix.Length);
        var expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), signed);
        foreach (var candidate in fields.Where(p => p[0] == "v1"))
        {
            try { if (CryptographicOperations.FixedTimeEquals(expected, Convert.FromHexString(candidate[1]))) return true; }
            catch (FormatException) { }
        }
        return false;
    }
    private static JsonDocument ParseStripeResponse(string body)
    {
        try { return JsonDocument.Parse(body); }
        catch (JsonException) { throw new ApiException(502, "A fizetési szolgáltató érvénytelen választ küldött."); }
    }
    private static string? String(JsonElement value, string name) => value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() : null;
    private static bool ReturnUrl(string? value, bool development) => Uri.TryCreate(value, UriKind.Absolute, out var uri) && (uri.Scheme == "https" || development && uri.Scheme == "http" && uri.IsLoopback) && string.IsNullOrEmpty(uri.UserInfo);
}
