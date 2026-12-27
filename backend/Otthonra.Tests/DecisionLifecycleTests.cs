using Otthonra.Api;
using Xunit;
namespace Otthonra.Tests;
public sealed class DecisionLifecycleTests
{
    private static readonly DateTime Now = new(2030, 1, 15, 12, 0, 0, DateTimeKind.Utc);
    private static Decision Row(bool liked, DateTime at) => new() { Liked = liked, CreatedAt = at };

    [Fact]
    public void ReconsiderationUsesTheRequestDeadlineRatherThanTheOlderRejection()
    {
        var rejected = Row(false, Now.AddDays(-40)); var incoming = Row(true, Now.AddDays(-13));
        DecisionLifecycle.ValidateChange(rejected, incoming, "accept", Now);
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(rejected, incoming, "release", Now));
        Assert.False(rejected.Liked); Assert.Null(rejected.RetiredAt);
    }

    [Fact]
    public void ExactDeadlineAllowsReleaseAndResendButNoLongerReconsideration()
    {
        var rejected = Row(false, Now.AddDays(-3)); var incoming = Row(true, Now.AddDays(-14));
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(rejected, incoming, "accept", Now));
        DecisionLifecycle.ValidateChange(rejected, incoming, "release", Now);
        DecisionLifecycle.ValidateChange(incoming, null, "resend", Now);
    }

    [Fact]
    public void RejectedSenderMustWaitForTheRecipientToReleaseTheRejection()
    {
        var request = Row(true, Now.AddDays(-30));
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(request, Row(false, Now.AddDays(-1)), "resend", Now));
        DecisionLifecycle.ValidateChange(request, null, "resend", Now);
        Assert.Equal(Now.AddDays(-30), request.CreatedAt);
    }

    [Fact]
    public void DiscoveryRejectionWithoutAnIncomingRequestCanBeReleasedImmediately()
    {
        var source = Row(false, Now); DecisionLifecycle.ValidateChange(source, null, "release", Now);
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(source, null, "accept", Now));
        Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(source, null, "resend", Now));
    }

    [Fact]
    public void RetiredVersionsCannotBeChangedAgain()
    {
        var source = Row(false, Now.AddDays(-1)); source.RetiredAt = Now;
        foreach (var action in new[] { "accept", "release", "resend" })
            Assert.Throws<ApiException>(() => DecisionLifecycle.ValidateChange(source, Row(true, Now.AddDays(-1)), action, Now));
    }
}
