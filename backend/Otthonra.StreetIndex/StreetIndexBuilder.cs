using System.Globalization;
using System.Text.Json;

namespace Otthonra.StreetIndex;

/// <summary>Build-only work: validate the source and prepare all normalized, sorted search keys.</summary>
public static class StreetIndexBuilder
{
    public const int ExpectedCount = 123354;
    public const string ExpectedSourceSha256 = "e6ce188aa0c01399eb31ea8385cebce94292af0890d8d72a663fd5d41f0005ca";
    public const string ExpectedDatasetVersion = "e397f60ecfbbd8c0708137d9f87e19bb3f6634917a3cab7b594f6c1d1ff7a0a7";
    private sealed record SourceStreet(string Id, string City, string? District, string Name, string Type,
        string StreetName, string Label, string[] PostalCodes, string[] Aliases);

    public static StreetIndexData Build(Stream postalJson, Stream settlementsJson)
    {
        using var cityDocument = JsonDocument.Parse(settlementsJson);
        var cities = cityDocument.RootElement.GetProperty("settlements").EnumerateArray().Select(x => x.GetString()!)
            .ToHashSet(StringComparer.Ordinal);
        var streets = new List<SourceStreet>(ExpectedCount);
        var byId = new HashSet<string>(StringComparer.Ordinal);
        var headerSeen = false;
        var enumerator = JsonSerializer.DeserializeAsyncEnumerable<JsonElement>(postalJson).GetAsyncEnumerator();
        try
        {
            while (enumerator.MoveNextAsync().AsTask().GetAwaiter().GetResult())
            {
                var element = enumerator.Current;
                if (!headerSeen)
                {
                    if (element.GetProperty("schemaVersion").GetInt32() != 1
                        || element.GetProperty("count").GetInt32() != ExpectedCount
                        || element.GetProperty("sourceSha256").GetString() != ExpectedSourceSha256
                        || element.GetProperty("datasetVersion").GetString() != ExpectedDatasetVersion)
                        throw new InvalidDataException("The source postal street dataset version or count is invalid.");
                    headerSeen = true; continue;
                }
                var street = new SourceStreet(element.GetProperty("id").GetString()!, element.GetProperty("city").GetString()!,
                    element.GetProperty("district").ValueKind == JsonValueKind.Null ? null : element.GetProperty("district").GetString(),
                    element.GetProperty("name").GetString()!, element.GetProperty("type").GetString()!,
                    element.GetProperty("streetName").GetString()!, element.GetProperty("label").GetString()!,
                    element.GetProperty("postalCodes").EnumerateArray().Select(x => x.GetString()!).ToArray(),
                    element.GetProperty("aliases").EnumerateArray().Select(x => x.GetString()!).ToArray());
                if (!cities.Contains(street.City) || !ValidId(street.Id)
                    || string.IsNullOrWhiteSpace(street.Name) || street.Name.Length > 255 || street.Type.Length > 128
                    || string.IsNullOrWhiteSpace(street.StreetName) || street.StreetName.Length > 384
                    || string.IsNullOrWhiteSpace(street.Label) || street.Label.Length > 600
                    || street.District is not null && (street.City != "Budapest" || !StreetSearchText.Romans.Any(roman => street.District == roman + "."))
                    || street.PostalCodes.Length == 0 || street.PostalCodes.Any(x => x.Length != 4 || x.Any(c => c is < '0' or > '9'))
                    || street.PostalCodes.Distinct(StringComparer.Ordinal).Count() != street.PostalCodes.Length
                    || street.Aliases.Any(x => string.IsNullOrWhiteSpace(x) || x.Length > 384)
                    || !byId.Add(street.Id))
                    throw new InvalidDataException("The postal street catalogue contains invalid or duplicate metadata.");
                streets.Add(street);
                if (streets.Count > ExpectedCount) throw new InvalidDataException("The postal street catalogue has too many rows.");
            }
        }
        finally { enumerator.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
        if (!headerSeen || streets.Count != ExpectedCount) throw new InvalidDataException("The postal street catalogue is incomplete.");

        var strings = new List<string>();
        var stringIds = new Dictionary<string, int>(StringComparer.Ordinal);
        int Id(string value)
        {
            if (stringIds.TryGetValue(value, out var id)) return id;
            id = strings.Count; strings.Add(value); stringIds.Add(value, id); return id;
        }
        var indexed = new IndexedStreet[streets.Count];
        var searchNames = new int[streets.Count];
        var offsets = new int[streets.Count + 1];
        var words = new List<int>();
        var byName = new Dictionary<string, List<int>>(StringComparer.Ordinal);
        var nameFirst = new List<IndexEntry>(streets.Count * 3);
        var cityFirst = new List<IndexEntry>(streets.Count * 2);
        // Keep municipality-only choices valid, including towns with no street matches for a query.
        var cityIds = cities.Order(StringComparer.Ordinal).Select(Id).ToArray();
        for (var index = 0; index < streets.Count; index++)
        {
            var street = streets[index];
            indexed[index] = new IndexedStreet(Id(street.Id), Id(street.City), street.District is null ? -1 : Id(street.District),
                Id(street.Name), Id(street.Type), Id(street.StreetName), Id(street.Label), street.PostalCodes.Select(Id).ToArray(), street.Aliases.Select(Id).ToArray());
            var names = street.Aliases.Append(street.StreetName).Select(StreetSearchText.Text).Distinct(StringComparer.Ordinal).ToArray();
            foreach (var name in street.Aliases.Append(street.StreetName).Select(StreetSearchText.StreetKey).Distinct(StringComparer.Ordinal))
            {
                var key = StreetSearchText.Text(street.City) + "\0" + name;
                if (!byName.TryGetValue(key, out var entries)) byName[key] = entries = [];
                entries.Add(index);
            }
            var city = StreetSearchText.Text(street.City);
            var district = street.District is null ? "" : StreetSearchText.Text(street.District) + " " + StreetSearchText.DistrictNumber(street.District)?.ToString(CultureInfo.InvariantCulture);
            searchNames[index] = Id(StreetSearchText.Text(street.StreetName));
            offsets[index] = words.Count;
            words.AddRange(names.Append(city).Append(district).Concat(street.PostalCodes)
                .SelectMany(x => x.Split(' ', StringSplitOptions.RemoveEmptyEntries)).Distinct(StringComparer.Ordinal).Select(Id));
            foreach (var name in names)
            {
                var parts = name.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                for (var position = 0; position < parts.Length; position++)
                    nameFirst.Add(new IndexEntry(Id(string.Join(' ', parts.Skip(position)) + " " + city), index));
            }
            cityFirst.Add(new IndexEntry(Id(city + " " + strings[searchNames[index]]), index));
            if (street.District is not null)
            {
                cityFirst.Add(new IndexEntry(Id(StreetSearchText.Text(street.District) + " " + city + " " + strings[searchNames[index]]), index));
                cityFirst.Add(new IndexEntry(Id(StreetSearchText.DistrictNumber(street.District)!.Value.ToString(CultureInfo.InvariantCulture) + " " + city + " " + strings[searchNames[index]]), index));
            }
            foreach (var postal in street.PostalCodes) cityFirst.Add(new IndexEntry(Id(postal + " " + strings[searchNames[index]]), index));
        }
        offsets[^1] = words.Count;
        IndexEntry[] Sorted(List<IndexEntry> rows)
        {
            rows.Sort((left, right) => {
                var order = string.CompareOrdinal(strings[left.Key], strings[right.Key]);
                return order == 0 ? left.Street.CompareTo(right.Street) : order;
            });
            return rows.ToArray();
        }
        var nameRows = new List<NameEntry>(byName.Count); var nameStreets = new List<int>();
        foreach (var pair in byName.OrderBy(x => x.Key, StringComparer.Ordinal))
        {
            nameRows.Add(new NameEntry(Id(pair.Key), nameStreets.Count, pair.Value.Count)); nameStreets.AddRange(pair.Value);
        }
        var ids = Enumerable.Range(0, streets.Count).OrderBy(i => streets[i].Id, StringComparer.Ordinal).ToArray();
        return new StreetIndexData(ExpectedDatasetVersion, ExpectedSourceSha256, strings.ToArray(), indexed, cityIds,
            searchNames, offsets, words.ToArray(), Sorted(nameFirst), Sorted(cityFirst), nameRows.ToArray(), nameStreets.ToArray(), ids);
    }

    private static bool ValidId(string id) => id.Length == 31 && id.StartsWith("street:", StringComparison.Ordinal)
        && !id.Skip(7).Any(c => !"0123456789abcdef".Contains(c));
}
