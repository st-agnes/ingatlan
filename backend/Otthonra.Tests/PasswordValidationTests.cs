using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class PasswordValidationTests
{
    [Theory]
    [InlineData(6)]
    [InlineData(7)]
    [InlineData(9)]
    [InlineData(10)]
    [InlineData(128)]
    public void RegistrationAcceptsPasswordsWithinTheSixTo128CharacterRange(int length)
    {
        Rules.Password(new string('a', length));
    }

    [Theory]
    [InlineData(null)]
    [InlineData(0)]
    [InlineData(5)]
    [InlineData(129)]
    public void RegistrationRejectsMissingShortOrOversizedPasswords(int? length)
    {
        var password = length.HasValue ? new string('a', length.Value) : null;
        var error = Assert.Throws<ApiException>(() => Rules.Password(password));
        Assert.Equal(400, error.Status);
        Assert.Equal("A jelszó 6–128 karakter hosszú legyen.", error.Message);
    }

    [Fact]
    public void SixCharacterPasswordsRemainUsableForAuthentication()
    {
        const string password = "abc123";
        Rules.Password(password);
        var hash = Passwords.Hash(password);
        Assert.True(Passwords.Verify(password, hash));
        Assert.False(Passwords.Verify("abc124", hash));
    }
}
