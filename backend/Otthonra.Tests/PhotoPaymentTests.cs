using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class PhotoPaymentTests
{
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>()
        .UseMySql("Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
    private static (User Owner, Property Property, PhotoPurchase Purchase, PaymentOrder Order) Fixture()
    {
        var owner = new User { Credits = 5, PhotoWalletEnabled = false };
        var property = new Property { OwnerId = owner.Id };
        var purchase = PhotoPurchases.Reserve(property, owner, 2, Guid.NewGuid(), new DateTime(2026, 8, 1, 0, 0, 0, DateTimeKind.Utc));
        purchase.PaymentMethod = "card";
        var order = Order(owner, purchase);
        return (owner, property, purchase, order);
    }
    private static PaymentOrder Order(User owner, PhotoPurchase purchase) => new() {
        UserId = owner.Id, Purpose = "photo", PhotoPurchaseId = purchase.Id, Credits = purchase.CreditsRequired,
        AmountMinor = purchase.AmountMinor, Currency = purchase.Currency
    };
    private static JsonElement Session(PaymentOrder order, PhotoPurchase purchase, Action<Dictionary<string, object>>? change = null)
    {
        var value = new Dictionary<string, object> {
            ["id"] = order.StripeSessionId ?? "cs_photo_test", ["mode"] = "payment", ["status"] = "complete", ["payment_status"] = "paid",
            ["client_reference_id"] = order.Id.ToString(), ["currency"] = order.Currency, ["amount_total"] = order.AmountMinor,
            ["metadata"] = new Dictionary<string, object> { ["orderId"] = order.Id.ToString(), ["userId"] = order.UserId.ToString(),
                ["purpose"] = "photo", ["photoPurchaseId"] = purchase.Id.ToString(), ["propertyId"] = purchase.PropertyId.ToString() }
        };
        change?.Invoke(value); using var document = JsonSerializer.SerializeToDocument(value);return document.RootElement.Clone();
    }
    private static string Sign(byte[] body, string secret, DateTimeOffset now) {
        var timestamp = now.ToUnixTimeSeconds(); var bytes = Encoding.UTF8.GetBytes(timestamp + ".").Concat(body).ToArray();
        return $"t={timestamp},v1={Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), bytes))}";
    }
    [Fact]
    public async Task VerifiedPhotoPaymentPurchasesAndRedeemsCreditsOnceWithoutSpendingStarterCredits()
    {
        using var db = Context(); var (owner, property, purchase, order) = Fixture();
        var originalIds = PropertyPhotoTerms.Read(property).Select(slot => slot.Id).ToArray();
        var session = Session(order, purchase);var now = new DateTime(2026, 8, 31, 12, 0, 0, DateTimeKind.Utc);
        var raw = JsonSerializer.SerializeToUtf8Bytes(new { type = "checkout.session.completed", data = new { @object = session } });
        Assert.True(Payments.VerifySignature(raw, Sign(raw, "photo-webhook-test", new DateTimeOffset(now)), "photo-webhook-test", new DateTimeOffset(now)));
        Assert.True(await Payments.ApplyPhotoPaymentLockedAsync(db, owner, property, purchase, order, session, now));
        Assert.Equal(5, owner.Credits);Assert.True(owner.PhotoWalletEnabled);Assert.Equal("active", purchase.Status);
        Assert.Equal(now, purchase.ActivatedAt);Assert.Equal("credited", order.Status);Assert.Equal(now, order.CreditedAt);
        var slots = PropertyPhotoTerms.Read(property);Assert.Equal(originalIds, slots.Select(slot => slot.Id));
        Assert.All(slots, slot => { Assert.Null(slot.Url);Assert.Equal(now.AddMonths(6), slot.ExpiresAt); });
        var entries = db.CreditEntries.Local.ToArray();Assert.Equal(2, entries.Length);
        Assert.Equal(2, Assert.Single(entries, entry => entry.Id == order.Id).Amount);
        Assert.Equal(-2, Assert.Single(entries, entry => entry.Id == purchase.Id).Amount);
        Assert.False(await Payments.ApplyPhotoPaymentLockedAsync(db, owner, property, purchase, order, session, now.AddDays(1)));
        Assert.Equal(2, db.CreditEntries.Local.Count);Assert.Equal(5, owner.Credits);Assert.Equal(now, purchase.ActivatedAt);
        Assert.All(PropertyPhotoTerms.Read(property), slot => Assert.Equal(now.AddMonths(6), slot.ExpiresAt));
    }
    [Fact]
    public async Task SignedButMismatchedAmountOwnerPurchasePropertyCurrencyAndSessionNeverActivateOrCredit()
    {
        using var db = Context();var (owner, property, purchase, order) = Fixture();order.StripeSessionId = "cs_expected";
        var before = property.PhotoSlotsJson;var now = DateTime.UtcNow;
        var changes = new Action<Dictionary<string, object>>[] {
            value => value["amount_total"] = order.AmountMinor + 1,
            value => value["currency"] = "eur", value => value["id"] = "cs_wrong",
            value => value["client_reference_id"] = Guid.NewGuid().ToString(), value => value["mode"] = "setup",
            value => value["payment_status"] = "unpaid",
            value => ((Dictionary<string, object>)value["metadata"])["orderId"] = Guid.NewGuid().ToString(),
            value => ((Dictionary<string, object>)value["metadata"])["userId"] = Guid.NewGuid().ToString(),
            value => ((Dictionary<string, object>)value["metadata"])["photoPurchaseId"] = Guid.NewGuid().ToString(),
            value => ((Dictionary<string, object>)value["metadata"])["propertyId"] = Guid.NewGuid().ToString(),
            value => ((Dictionary<string, object>)value["metadata"])["purpose"] = "credits"
        };
        foreach (var change in changes) {
            var session = Session(order, purchase, change);var bytes = JsonSerializer.SerializeToUtf8Bytes(session);var timestamp = new DateTimeOffset(now);
            Assert.True(Payments.VerifySignature(bytes, Sign(bytes, "test-secret", timestamp), "test-secret", timestamp));
            Assert.False(Payments.PhotoSessionMatches(session, order, purchase));
            Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => Payments.ApplyPhotoPaymentLockedAsync(db, owner, property, purchase, order, session, now))).Status);
        }
        Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => Payments.ApplyPhotoPaymentLockedAsync(db,
            new User { Credits = 99 }, property, purchase, order, Session(order, purchase), now))).Status);
        Assert.Equal(5, owner.Credits);Assert.False(owner.PhotoWalletEnabled);Assert.Equal(before, property.PhotoSlotsJson);
        Assert.Equal("pending", order.Status);Assert.Equal("pending", purchase.Status);Assert.Empty(db.CreditEntries.Local);
    }
    [Fact]
    public async Task ProviderFailureAndRetryReuseTheOrderIdempotencyKeyAndServerPriceWithoutDatabaseOrExternalCalls()
    {
        var (_, property, purchase, order) = Fixture();var requests = new List<(string Key, Dictionary<string, string> Fields)>();
        using var transport = new Transport(async request => {
            var form = (await request.Content!.ReadAsStringAsync()).Split('&').Select(part => part.Split('=', 2))
                .ToDictionary(part => WebUtility.UrlDecode(part[0]), part => WebUtility.UrlDecode(part[1]));
            requests.Add((Assert.Single(request.Headers.GetValues("Idempotency-Key")), form));
            return requests.Count == 1 ? new HttpResponseMessage(HttpStatusCode.ServiceUnavailable) : new HttpResponseMessage(HttpStatusCode.OK) {
                Content = new StringContent("{\"id\":\"cs_retry\",\"url\":\"https://checkout.stripe.com/c/pay/cs_retry\"}") };
        });
        Assert.Equal(502, (await Assert.ThrowsAsync<ApiException>(() => Payments.CreatePhotoCheckoutAsync(order, property.Id,
            "sk_test_fake", "https://example.test/#onboarding", "https://example.test/#onboarding", transport))).Status);
        var result = await Payments.CreatePhotoCheckoutAsync(order, property.Id, "sk_test_fake", "https://example.test/#onboarding", "https://example.test/#onboarding", transport);
        Assert.Equal("cs_retry", result.Id);Assert.Equal(requests[0].Key, requests[1].Key);
        Assert.Equal("otthonra-order-" + order.Id.ToString("N"), requests[0].Key);
        Assert.Equal(CreditPricing.AmountMinor(2).ToString(), requests[1].Fields["line_items[0][price_data][unit_amount]"]);
        Assert.Equal(purchase.Id.ToString(), requests[1].Fields["metadata[photoPurchaseId]"]);
        Assert.Equal(property.Id.ToString(), requests[1].Fields["metadata[propertyId]"]);
        Assert.Equal(order.UserId.ToString(), requests[1].Fields["metadata[userId]"]);
        Assert.Contains("fényképhely", requests[1].Fields["line_items[0][price_data][product_data][name]"]);
        Assert.DoesNotContain(" kredit", requests[1].Fields["line_items[0][price_data][product_data][name]"]);
        Assert.Equal("pending", order.Status);Assert.Equal("pending", purchase.Status);
    }
    [Fact]
    public async Task VerifiedExpiryAllowsANewAttemptAndLateLegitimateSecondPaymentCreditsWithoutSecondRedemption()
    {
        using var db = Context();var (owner, property, purchase, oldOrder) = Fixture();oldOrder.StripeSessionId = "cs_old";
        var expiry = Session(oldOrder, purchase, value => { value["status"] = "expired";value["payment_status"] = "unpaid"; });
        Assert.True(Payments.ExpirePhotoPaymentLocked(oldOrder, purchase, expiry));Assert.Equal("expired", oldOrder.Status);
        Assert.False(Payments.ExpirePhotoPaymentLocked(oldOrder, purchase, expiry));Assert.Equal("pending", purchase.Status);
        Assert.Null(purchase.ActivatedAt);Assert.False(owner.PhotoWalletEnabled);Assert.Equal(5, owner.Credits);
        var next = Order(owner, purchase);next.StripeSessionId = "cs_new";
        var now = new DateTime(2026, 9, 2, 0, 0, 0, DateTimeKind.Utc);
        Assert.True(await Payments.ApplyPhotoPaymentLockedAsync(db, owner, property, purchase, next, Session(next, purchase), now));
        var activeSlots = property.PhotoSlotsJson;
        Assert.True(await Payments.ApplyPhotoPaymentLockedAsync(db, owner, property, purchase, oldOrder, Session(oldOrder, purchase), now.AddDays(1)));
        Assert.Equal(7, owner.Credits);Assert.Equal(3, db.CreditEntries.Local.Count);Assert.Single(db.CreditEntries.Local, entry => entry.Amount < 0);
        Assert.Equal(activeSlots, property.PhotoSlotsJson);Assert.Equal(now, purchase.ActivatedAt);
        Assert.False(await Payments.ApplyPhotoPaymentLockedAsync(db, owner, property, purchase, oldOrder, Session(oldOrder, purchase), now.AddDays(2)));
        Assert.Equal(7, owner.Credits);Assert.Equal(3, db.CreditEntries.Local.Count);
    }
    private sealed class Transport(Func<HttpRequestMessage, Task<HttpResponseMessage>> respond) : HttpMessageHandler, IHttpClientFactory
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => respond(request);
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);
    }
}
