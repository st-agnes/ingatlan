using System.Text.Json;
using System.Text.Json.Serialization;

namespace Otthonra.Api;

/// <summary>Prices come from the same packaged source that generates the browser module.</summary>
public static class CreditPricing
{
    private sealed record Settings(
        [property: JsonPropertyName("currency")] string Currency,
        [property: JsonPropertyName("creditUnitPriceHuf")] int UnitPriceHuf,
        [property: JsonPropertyName("packageCredits")] int[] PackageCredits);

    private static readonly Settings Config = Load();
    public static int UnitPriceHuf => Config.UnitPriceHuf;
    public static string Currency => Config.Currency.ToLowerInvariant();
    public static IReadOnlyList<int> PackageAmounts { get; } = Array.AsReadOnly(Config.PackageCredits);

    public static long AmountHuf(int credits)
    {
        if (credits < 0) throw new ArgumentOutOfRangeException(nameof(credits));
        return checked((long)credits * UnitPriceHuf);
    }

    // Stripe HUF card charges use two decimal minor units, unlike HUF payouts.
    public static long AmountMinor(int credits) => checked(AmountHuf(credits) * 100);

    public static bool TryPackageAmountMinor(int credits, out long amountMinor)
    {
        if (!PackageAmounts.Contains(credits)) { amountMinor = 0; return false; }
        amountMinor = AmountMinor(credits);
        return true;
    }

    private static Settings Load()
    {
        using var stream = typeof(CreditPricing).Assembly.GetManifestResourceStream("Otthonra.Api.CreditPricing.json")
            ?? throw new InvalidOperationException("The canonical credit pricing resource is missing.");
        var value = JsonSerializer.Deserialize<Settings>(stream)
            ?? throw new InvalidOperationException("The canonical credit pricing resource is invalid.");
        if (value.Currency != "HUF" || value.UnitPriceHuf is < 1 or > 1_000_000
            || value.PackageCredits is null || value.PackageCredits.Length is < 1 or > 10
            || value.PackageCredits.Any(amount => amount is < 1 or > 10_000)
            || value.PackageCredits.Distinct().Count() != value.PackageCredits.Length)
            throw new InvalidOperationException("The canonical credit pricing resource is invalid.");
        return value;
    }
}
