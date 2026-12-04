using System.Text.RegularExpressions;

namespace Otthonra.Api;

public sealed record UserNameParts(string FirstName, string LastName);

/// <summary>Separate canonical name parts; full names are display values, never duplicate storage.</summary>
public static class UserNames
{
    public static string Display(string? firstName, string? lastName) =>
        string.Join(" ", new[] { lastName?.Trim(), firstName?.Trim() }.Where(value => !string.IsNullOrEmpty(value)));

    public static UserNameParts Input(string? firstName, string? lastName, string? legacyName = null)
    {
        if (firstName is not null || lastName is not null)
            return new(Rules.Required(firstName, "keresztnév", 100), Rules.Optional(lastName, 100));
        var legacy = Rules.Required(legacyName, "keresztnév", 100);
        return SplitLegacy(legacy);
    }

    public static UserNameParts SplitLegacy(string? name)
    {
        var clean = Regex.Replace(name?.Trim() ?? "", @"\s+", " ");
        var split = clean.LastIndexOf(' ');
        return split < 0 ? new(clean, "") : new(clean[(split + 1)..], clean[..split]);
    }

    public static void Apply(User user, UserNameParts name)
    {
        user.FirstName = name.FirstName;
        user.LastName = name.LastName;
    }
}
