using System.Globalization;
using System.IO.Compression;
using Otthonra.StreetIndex;
using System.Text.Json;

namespace Otthonra.Api;

public sealed record PostalStreet(string Id, string City, string? District, string Name, string Type,
    string StreetName, string Label, string[] PostalCodes, string[] Aliases);

/// <summary>Local postal street identities. Addresses and geocoding remain property specific.</summary>
public static class StreetCatalog
{
    public const int ExpectedCount = 123354;
    public const string ExpectedSourceSha256 = "e6ce188aa0c01399eb31ea8385cebce94292af0890d8d72a663fd5d41f0005ca";
    public const string ExpectedDatasetVersion = "e397f60ecfbbd8c0708137d9f87e19bb3f6634917a3cab7b594f6c1d1ff7a0a7";
    internal const string ResourceName = "Otthonra.Api.Streets.json.gz";
    private static readonly string[] Romans = StreetSearchText.Romans;
    private const string IndexResourceName = "Otthonra.Api.Streets.index.bin";
    private sealed record Catalogue(PostalStreet[] Streets, HashSet<string> Cities, StreetIndexData Index);
    private static readonly Lazy<Catalogue> Data = new(Load);
    public static IReadOnlyList<PostalStreet> All => Data.Value.Streets;
    public static string DatasetVersion => Data.Value.Index.Version;
    public static PostalStreet? Get(string? id)
    {
        if (id is null) return null;
        var data = Data.Value; var indexes = data.Index.ById; var low = 0; var high = indexes.Length;
        while (low < high)
        {
            var middle = low + (high - low) / 2;
            var candidate = data.Streets[indexes[middle]];
            var order = string.CompareOrdinal(candidate.Id, id);
            if (order == 0) return candidate;
            if (order < 0) low = middle + 1; else high = middle;
        }
        return null;
    }

    internal static Stream OpenRuntimeStream()
    {
        var stream = typeof(StreetCatalog).Assembly.GetManifestResourceStream(ResourceName)
            ?? throw new InvalidOperationException("The embedded postal street catalogue is missing.");
        return new GZipStream(stream, CompressionMode.Decompress);
    }

    private static Catalogue Load() => StartupDiagnostics.Process.Measure("catalog.streets.load", LoadCore);

    private static Catalogue LoadCore()
    {
        using var parsingTiming = StartupDiagnostics.Process.BeginPhase("catalog.streets.parse");
        using var stream = typeof(StreetCatalog).Assembly.GetManifestResourceStream(IndexResourceName)
            ?? throw new InvalidOperationException("The embedded prebuilt postal street index is missing.");
        var index = StreetIndexFormat.Read(stream, ExpectedCount, ExpectedSourceSha256, ExpectedDatasetVersion);
        parsingTiming.Complete();
        using var indexingTiming = StartupDiagnostics.Process.BeginPhase("catalog.streets.index");
        // Keys, words and ordering are already prepared by the build tool. The
        // shared string table avoids recreating normalized copies per street.
        var strings = index.Strings;
        var streets = new PostalStreet[index.Streets.Length];
        for (var i = 0; i < streets.Length; i++)
        {
            var row = index.Streets[i];
            streets[i] = new PostalStreet(strings[row.Id], strings[row.City], row.District < 0 ? null : strings[row.District],
                strings[row.Name], strings[row.Type], strings[row.StreetName], strings[row.Label],
                Array.ConvertAll(row.PostalCodes, id => strings[id]), Array.ConvertAll(row.Aliases, id => strings[id]));
        }
        var cities = index.Cities.Select(id => strings[id]).ToHashSet(StringComparer.Ordinal);
        // Source rows are needed only for decoding. Retain integer search arrays
        // and shared strings, rather than a second copy of the street records.
        index = index with { Streets = [] };
        indexingTiming.Complete();
        StartupDiagnostics.Process.Measure("catalog.streets.sort", () => { });
        return new Catalogue(streets, cities, index);
    }

    internal static void ValidateHeader(JsonElement header)
    {
        if (header.GetProperty("schemaVersion").GetInt32() != 1
            || header.GetProperty("count").GetInt32() != ExpectedCount
            || header.GetProperty("sourceSha256").GetString() is not { Length: 64 } hash
            || hash.Any(c => !"0123456789abcdef".Contains(c))
            || hash != ExpectedSourceSha256
            || header.GetProperty("datasetVersion").GetString() is not { Length: 64 } version
            || version.Any(c => !"0123456789abcdef".Contains(c))
            || version != ExpectedDatasetVersion)
            throw new InvalidOperationException("The postal street dataset version or count is invalid.");
    }

    internal static PostalStreet ParseRow(JsonElement row) => new(
        row.GetProperty("id").GetString()!, row.GetProperty("city").GetString()!,
        row.GetProperty("district").ValueKind == JsonValueKind.Null ? null : row.GetProperty("district").GetString(),
        row.GetProperty("name").GetString()!, row.GetProperty("type").GetString()!,
        row.GetProperty("streetName").GetString()!, row.GetProperty("label").GetString()!,
        row.GetProperty("postalCodes").EnumerateArray().Select(x => x.GetString()!).ToArray(),
        row.GetProperty("aliases").EnumerateArray().Select(x => x.GetString()!).ToArray());

    private static string Text(string? value) => StreetSearchText.Text(value);
    private static string StreetKey(string? value) => StreetSearchText.StreetKey(value);
    private static int? DistrictNumber(string? value) => StreetSearchText.DistrictNumber(value);

    /// <summary>Exact scoped identity only; this never changes address text or geocoding.</summary>
    public static PostalStreet? ResolveProperty(Property property, string? requestedStreetId = null)
    {
        var city = Text(property.City);
        var streetKey = StreetKey(property.Street);
        var district = string.IsNullOrWhiteSpace(property.District) ? null : DistrictNumber(property.District);
        var validDistrict = string.IsNullOrWhiteSpace(property.District) || district.HasValue;
        string? locationCity = null;
        var validLocation = true;
        if (!string.IsNullOrWhiteSpace(property.LocationId))
        {
            if (property.LocationId.StartsWith("city:", StringComparison.Ordinal)) locationCity = property.LocationId[5..];
            else if (property.LocationId.StartsWith("district:Budapest:", StringComparison.Ordinal)
                && int.TryParse(property.LocationId[18..], NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number is >= 1 and <= 23
                && property.LocationId == "district:Budapest:" + number.ToString(CultureInfo.InvariantCulture))
            {
                locationCity = "Budapest";
                validDistrict = validDistrict && (!district.HasValue || district == number);
                district = number;
            }
            else validLocation = false;
        }
        var postal = property.PostalCode?.Trim() ?? "";
        bool InScope(PostalStreet candidate) => Text(candidate.City) == city && validDistrict && validLocation
            && (locationCity is null || candidate.City == locationCity)
            && (!district.HasValue || candidate.District is not null && DistrictNumber(candidate.District) == district)
            && (postal.Length == 0 || candidate.PostalCodes.Contains(postal, StringComparer.Ordinal));
        if (requestedStreetId is not null)
        {
            var selected = Get(requestedStreetId);
            if (selected is null || !InScope(selected) || !selected.Aliases.Append(selected.StreetName).Any(name => StreetKey(name) == streetKey))
                throw new ApiException(400, "A kiválasztott közterület nem egyezik az ingatlan címével.");
            return selected;
        }
        if (city.Length == 0 || streetKey.Length == 0 || !validDistrict || !validLocation) return null;
        var data = Data.Value; var names = data.Index.ByName; var key = city + "\0" + streetKey;
        var low = 0; var high = names.Length; NameEntry? found = null;
        while (low < high)
        {
            var middle = low + (high - low) / 2;
            var order = string.CompareOrdinal(data.Index.Strings[names[middle].Key], key);
            if (order == 0) { found = names[middle]; break; }
            if (order < 0) low = middle + 1; else high = middle;
        }
        if (found is not NameEntry entry) return null;
        var matches = Enumerable.Range(entry.Start, entry.Count).Select(i => data.Streets[data.Index.NameStreets[i]])
            .Where(InScope).Take(2).ToArray();
        return matches.Length == 1 ? matches[0] : null;
    }

    public static PostalStreet[] Search(string? query, int limit = 12, string? locationId = null)
    {
        if ((query?.Length ?? 0) > 200) throw new ApiException(400, "A közterület keresőszövege legfeljebb 200 karakter lehet.");
        var data = Data.Value;
        string? city = null;
        string? district = null;
        if (locationId is not null)
        {
            if (locationId.StartsWith("city:", StringComparison.Ordinal) && data.Cities.Contains(locationId[5..])) city = locationId[5..];
            else if (locationId.StartsWith("district:Budapest:", StringComparison.Ordinal)
                && int.TryParse(locationId[18..], NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number is >= 1 and <= 23
                && locationId == "district:Budapest:" + number.ToString(CultureInfo.InvariantCulture))
            { city = "Budapest"; district = Romans[number - 1] + "."; }
            else throw new ApiException(400, "A közterülethez egy konkrét települést vagy budapesti kerületet válassz.");
        }
        var text = Text(query);
        if (text.Length == 0) return [];
        var words = text.Split(' ');
        var candidates = new HashSet<int>();
        AddPrefix(data.Index.NameFirst, data.Index.Strings, words[0], candidates);
        AddPrefix(data.Index.CityFirst, data.Index.Strings, words[0], candidates);
        limit = Math.Clamp(limit, 1, 25);
        return candidates.Where(index => (city is null || data.Streets[index].City == city)
                && (district is null || data.Streets[index].District == district) && MatchesWords(data.Index, index, words))
            .OrderBy(index => data.Index.Strings[data.Index.SearchNames[index]] == text ? 0
                : data.Index.Strings[data.Index.SearchNames[index]].StartsWith(text, StringComparison.Ordinal) ? 1 : 2)
            .ThenBy(index => data.Streets[index].Label, StringComparer.Ordinal).ThenBy(index => data.Streets[index].Id, StringComparer.Ordinal)
            .Take(limit).Select(index => data.Streets[index]).ToArray();
    }

    private static bool MatchesWords(StreetIndexData data, int street, string[] words)
    {
        foreach (var word in words)
        {
            var found = false;
            for (var i = data.WordOffsets[street]; i < data.WordOffsets[street + 1]; i++)
                if (data.Strings[data.Words[i]].StartsWith(word, StringComparison.Ordinal)) { found = true; break; }
            if (!found) return false;
        }
        return true;
    }

    private static void AddPrefix(IndexEntry[] rows, string[] strings, string prefix, HashSet<int> candidates)
    {
        var low = 0;
        var high = rows.Length;
        while (low < high)
        {
            var middle = low + (high - low) / 2;
            if (StringComparer.Ordinal.Compare(strings[rows[middle].Key], prefix) < 0) low = middle + 1;
            else high = middle;
        }
        for (var index = low; index < rows.Length && strings[rows[index].Key].StartsWith(prefix, StringComparison.Ordinal); index++)
            candidates.Add(rows[index].Street);
    }
}
