using System.Globalization;
using System.Text;

namespace Otthonra.StreetIndex;

/// <summary>The same ordinal search keys are used by the build tool and live queries.</summary>
public static class StreetSearchText
{
    public static readonly string[] Romans = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI", "XXII", "XXIII"];

    public static string Text(string? value)
    {
        var normalized = string.Concat((value ?? "").Normalize(NormalizationForm.FormD)
            .Where(c => CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)).ToUpperInvariant().Trim();
        return string.Join(' ', new string(normalized.Select(c => char.IsLetterOrDigit(c) ? c : ' ').ToArray())
            .Split(' ', StringSplitOptions.RemoveEmptyEntries));
    }

    public static string StreetKey(string? value)
    {
        var key = Text(value);
        return key == "U" ? "UTCA" : key.EndsWith(" U", StringComparison.Ordinal) ? key[..^1] + "UTCA" : key;
    }

    public static int? DistrictNumber(string? value)
    {
        var clean = Text(value).Replace("BUDAPEST", "", StringComparison.Ordinal).Replace("KERULET", "", StringComparison.Ordinal).Trim();
        if (int.TryParse(clean, NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number is >= 1 and <= 23) return number;
        var index = Array.IndexOf(Romans, clean);
        return index < 0 ? null : index + 1;
    }
}
