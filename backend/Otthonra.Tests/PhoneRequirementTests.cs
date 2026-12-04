using System.Text.Json;
using System.Reflection;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class PhoneRequirementTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData(" \t\r\n ")]
    public void RegistrationAndProfilePhoneCannotBeMissingOrWhitespace(string? phone)
    {
        var error = Assert.Throws<ApiException>(() => Rules.Phone(phone));
        Assert.Equal(400, error.Status);
        Assert.Contains("telefonszám", error.Message);
    }

    [Fact]
    public void PhoneNormalizesSupportedInputAndRetainsTheExistingLengthLimit()
    {
        Assert.Equal("+36305550199", Rules.Phone("  +36 30 555 0199  "));
        Assert.Equal("+36305550199", Rules.Phone("+36" + new string(' ', 27) + "30 5550199"));
        Assert.Equal(400, Assert.Throws<ApiException>(() => Rules.Phone(new string('1', 41))).Status);
    }

    public static IEnumerable<object?[]> SharedExamples()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Otthonra.Tests.HungarianPhoneCases.json")
            ?? throw new InvalidOperationException("The shared Hungarian phone cases must be embedded.");
        using var document = JsonDocument.Parse(stream);
        foreach (var example in document.RootElement.EnumerateArray())
            yield return [example.GetProperty("id").GetString(), example.GetProperty("input").GetString(), example.GetProperty("expected").GetString()];
    }

    [Theory]
    [MemberData(nameof(SharedExamples))]
    public void MobileValidationMatchesSharedClientAndApiExamples(string id, string? input, string? expected)
    {
        if (expected is not null)
        {
            Assert.Equal(expected, Rules.Phone(input));
            Assert.Equal(expected, Rules.Phone(expected));
        }
        else
        {
            var error = Assert.Throws<ApiException>(() => Rules.Phone(input));
            Assert.Equal(400, error.Status);
            Assert.Contains("telefonszám", error.Message);
        }
    }

    [Fact]
    public void LegacyUsersWithoutPhoneRemainReadableAndPublicListingsNeverGainContactFields()
    {
        var legacy = new User { Name = "Kovács Anna", Email = "anna@example.test", Phone = "" };
        using var own = JsonDocument.Parse(JsonSerializer.Serialize(Dto.Profile(legacy)));
        Assert.Contains(own.RootElement.EnumerateObject(), field => field.Name.Equals("Phone", StringComparison.OrdinalIgnoreCase) && field.Value.GetString() == "");
        foreach (var item in new[] { Dto.Property(new Property { OwnerId = legacy.Id }, ownerName: legacy.Name), Dto.Search(new SearchRequest { OwnerId = legacy.Id }, ownerName: legacy.Name) })
        {
            using var dto = JsonDocument.Parse(JsonSerializer.Serialize(item));
            Assert.DoesNotContain(dto.RootElement.EnumerateObject(), field => field.Name.Equals("Phone", StringComparison.OrdinalIgnoreCase) || field.Name.Equals("Email", StringComparison.OrdinalIgnoreCase));
        }
    }
}
