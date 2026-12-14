using Otthonra.Api;
using Xunit;

public class CreditPricingTests
{
    [Fact]
    public void EmbeddedCanonicalPriceProducesUniformHufAndStripeAmounts()
    {
        Assert.Equal(250, CreditPricing.UnitPriceHuf);
        Assert.Equal("huf", CreditPricing.Currency);
        Assert.Equal(new[] {20, 60, 150}, CreditPricing.PackageAmounts);
        foreach (var (credits, huf) in new[] {(20, 5000L), (60, 15000L), (150, 37500L)})
        {
            Assert.Equal(huf, CreditPricing.AmountHuf(credits));
            Assert.True(CreditPricing.TryPackageAmountMinor(credits, out var minor));
            Assert.Equal(huf * 100, minor);
        }
        Assert.Equal(25000, CreditPricing.AmountMinor(1));
        Assert.Equal(0, CreditPricing.AmountHuf(0));
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(50)]
    [InlineData(100)]
    [InlineData(250)]
    [InlineData(int.MaxValue)]
    public void UnlistedCheckoutAmountsNeverBecomeValidPackages(int amount)
    {
        Assert.False(CreditPricing.TryPackageAmountMinor(amount, out var minor));
        Assert.Equal(0, minor);
    }

    [Fact]
    public void MoneyArithmeticRejectsNegativeCreditsAndKeepsLargeValidValuesExact()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => CreditPricing.AmountHuf(-1));
        Assert.Throws<ArgumentOutOfRangeException>(() => CreditPricing.AmountMinor(-1));
        Assert.Equal((long)int.MaxValue * 250 * 100, CreditPricing.AmountMinor(int.MaxValue));
    }
}
