using System.Text;

namespace Otthonra.Api;

/// <summary>
/// Validates the Hungarian mobile numbering plan, not subscriber ownership or reachability.
/// NMHH national numbering plan, updated 2026-04-08:
/// https://english.nmhh.hu/article/185491/Hungarian_National_Numbering_Plan
/// Keep the browser implementation and shared cases in sync.
/// </summary>
public static class HungarianPhoneNumber
{
    public const string InvalidMessage = "Adj meg érvényes magyar mobiltelefonszámot.";
    public const string RequiredMessage = "A telefonszám megadása kötelező.";

    public static string Normalize(string? value)
    {
        if (value is null) throw new ApiException(400, RequiredMessage);
        var text = value.Trim(' ', '\t', '\r', '\n', '\u00a0', '\u202f');
        if (text.Length == 0) throw new ApiException(400, RequiredMessage);
        if (text.Length > 40 || text[0] == '-' || text[^1] == '-') throw Invalid();

        var compact = new StringBuilder(text.Length);
        var parentheses = false;
        var digitsInParentheses = false;
        var previousDash = false;
        foreach (var character in text)
        {
            if (character is ' ' or '\u00a0' or '\u202f') continue;
            if (character == '(')
            {
                if (parentheses) throw Invalid();
                parentheses = true;
                digitsInParentheses = false;
                continue;
            }
            if (character == ')')
            {
                if (!parentheses || !digitsInParentheses) throw Invalid();
                parentheses = false;
                continue;
            }
            if (character == '-')
            {
                if (previousDash) throw Invalid();
                previousDash = true;
                continue;
            }
            if (character is >= '0' and <= '9')
            {
                compact.Append(character);
                if (parentheses) digitsInParentheses = true;
                previousDash = false;
                continue;
            }
            if (character == '+')
            {
                compact.Append(character);
                previousDash = false;
                continue;
            }
            throw Invalid();
        }
        if (parentheses || previousDash) throw Invalid();

        var national = compact.ToString();
        if (national.StartsWith("+36", StringComparison.Ordinal)) national = national[3..];
        else if (national.StartsWith("0036", StringComparison.Ordinal)) national = national[4..];
        else if (national.StartsWith("06", StringComparison.Ordinal)) national = national[2..];

        if (national.Length != 9 || national[..2] is not ("20" or "30" or "31" or "50" or "70")
            || national.Any(character => character is < '0' or > '9')) throw Invalid();
        return "+36" + national;
    }

    private static ApiException Invalid() => new(400, InvalidMessage);
}
