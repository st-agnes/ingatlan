using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class PrebuiltStreetCatalogParityTests
{
    private sealed record QueryCase(string? Query, int Limit = 12, string? LocationId = null);
    private static readonly string[] Romans = ["I.", "II.", "III.", "IV.", "V.", "VI.", "VII.", "VIII.", "IX.", "X.", "XI.", "XII.", "XIII.", "XIV.", "XV.", "XVI.", "XVII.", "XVIII.", "XIX.", "XX.", "XXI.", "XXII.", "XXIII."];

    [Fact]
    public void EveryOriginalStreetRetainsItsIdentityMetadataPostcodesAndAliases()
    {
        var expected = LegacyStreetCatalogReference.All;
        var actual = StreetCatalog.All;
        Assert.Equal(123354, actual.Count);
        Assert.Equal(LegacyStreetCatalogReference.DatasetVersion, StreetCatalog.DatasetVersion);
        Assert.Equal(expected.Count, actual.Count);
        for (var index = 0; index < expected.Count; index++)
        {
            var left = expected[index];
            var right = actual[index];
            Assert.Equal((left.Id, left.City, left.District, left.Name, left.Type, left.StreetName, left.Label),
                (right.Id, right.City, right.District, right.Name, right.Type, right.StreetName, right.Label));
            Assert.Equal(left.PostalCodes, right.PostalCodes);
            Assert.Equal(left.Aliases, right.Aliases);
            Assert.Same(right, StreetCatalog.Get(left.Id));
        }
    }

    [Fact]
    public void IndexedSearchReturnsExactlyThePreviousOrderedResultsAcrossNationwideQueries()
    {
        var cases = QueryCorpus().Distinct().ToArray();
        Assert.True(cases.Length >= 300, "The parity corpus must exercise the actual nationwide catalogue, not a few synthetic rows.");
        foreach (var item in cases)
        {
            var expected = LegacyStreetCatalogReference.Search(item.Query, item.Limit, item.LocationId).Select(row => row.Id).ToArray();
            var actual = StreetCatalog.Search(item.Query, item.Limit, item.LocationId).Select(row => row.Id).ToArray();
            Assert.True(expected.SequenceEqual(actual, StringComparer.Ordinal),
                $"Ordered street search changed for query '{item.Query}', limit {item.Limit}, scope '{item.LocationId}'. Expected [{string.Join(",", expected)}], got [{string.Join(",", actual)}].");
        }
    }

    [Fact]
    public void ScopedAddressResolutionRetainsThePreviousAmbiguityAndAliasSemantics()
    {
        var samples = LegacyStreetCatalogReference.All.Where((_, index) => index % 997 == 0)
            .Concat(LegacyStreetCatalogReference.All.Where(row => row.Aliases.Any(alias => alias != row.StreetName)).Take(30))
            .Concat(LegacyStreetCatalogReference.All.Where(row => row.PostalCodes.Length > 1).Take(30))
            .DistinctBy(row => row.Id);
        foreach (var street in samples)
        {
            var names = street.Aliases.Append(street.StreetName).Distinct(StringComparer.Ordinal);
            foreach (var name in names)
            {
                var property = PropertyAt(street, name);
                Assert.Equal(LegacyStreetCatalogReference.ResolveProperty(property)?.Id, StreetCatalog.ResolveProperty(property)?.Id);
                Assert.Equal(LegacyStreetCatalogReference.ResolveProperty(property, street.Id)?.Id, StreetCatalog.ResolveProperty(property, street.Id)?.Id);
                property.Street = Rules.Normalize(name);
                Assert.Equal(LegacyStreetCatalogReference.ResolveProperty(property)?.Id, StreetCatalog.ResolveProperty(property)?.Id);
            }
            var unscoped = PropertyAt(street, street.StreetName);
            unscoped.District = "";
            unscoped.PostalCode = "";
            unscoped.LocationId = "city:" + street.City;
            Assert.Equal(LegacyStreetCatalogReference.ResolveProperty(unscoped)?.Id, StreetCatalog.ResolveProperty(unscoped)?.Id);
        }
    }

    [Fact]
    public void InvalidQueriesAndScopesKeepThePreviousValidationBehavior()
    {
        foreach (var item in new[]
        {
            new QueryCase(new string('x', 201)),
            new QueryCase("Kossuth", 12, "city:Debrceen"),
            new QueryCase("Kossuth", 12, "district:Budapest:05"),
            new QueryCase("Kossuth", 12, "district:Budapest:24"),
            new QueryCase("Kossuth", 12, "area:Debrecen"),
            new QueryCase("Kossuth", 12, "neighborhood:unknown"),
            new QueryCase("", 12, "city:unknown")
        })
        {
            var before = Assert.Throws<ApiException>(() => LegacyStreetCatalogReference.Search(item.Query, item.Limit, item.LocationId));
            var after = Assert.Throws<ApiException>(() => StreetCatalog.Search(item.Query, item.Limit, item.LocationId));
            Assert.Equal(before.Status, after.Status);
            Assert.Equal(before.Message, after.Message);
        }
    }

    private static IEnumerable<QueryCase> QueryCorpus()
    {
        foreach (var query in new string?[] { null, "", "   ", ".-", "K", "Ko", "Kossuth", "Petőfi", "PETOFI", "Szent", "Budapest", "Debrecen", "Szeged", "Őr", "őűáé", "NincsIlyenKözterületAzOrszágban" })
            yield return new QueryCase(query);
        foreach (var limit in new[] { int.MinValue, 0, 1, 2, 12, 25, 1000, int.MaxValue })
            yield return new QueryCase("Kossuth", limit);
        foreach (var street in LegacyStreetCatalogReference.All.Where((_, index) => index % 2333 == 0))
        {
            var scope = Scope(street);
            yield return new QueryCase(street.Name, 25);
            yield return new QueryCase(street.Name, 25, scope);
            yield return new QueryCase(street.City + " " + street.StreetName, 12);
            yield return new QueryCase(street.StreetName + " " + street.City, 12);
            yield return new QueryCase(Rules.Normalize(street.Name + " " + street.City), 25);
            yield return new QueryCase(street.PostalCodes[0] + " " + street.Name, 25);
            foreach (var word in street.Name.Split(' ', StringSplitOptions.RemoveEmptyEntries).TakeLast(1))
                yield return new QueryCase(word[..Math.Min(4, word.Length)], 25, scope);
        }
        foreach (var street in LegacyStreetCatalogReference.All.Where(row => row.Aliases.Any(alias => alias != row.StreetName)).Take(30))
            foreach (var alias in street.Aliases.Where(alias => alias != street.StreetName))
                yield return new QueryCase(alias, 25, Scope(street));
        foreach (var district in Romans.Select((roman, index) => (Roman: roman, Number: index + 1)))
        {
            var street = LegacyStreetCatalogReference.All.First(row => row.City == "Budapest" && row.District == district.Roman);
            yield return new QueryCase(street.Name, 25, "district:Budapest:" + district.Number);
            yield return new QueryCase(district.Number + " Budapest " + street.Name, 25);
            yield return new QueryCase(district.Roman + " Budapest " + street.Name, 25);
        }
    }

    private static string Scope(PostalStreet street) => street.District is null ? "city:" + street.City : "district:Budapest:" + (Array.IndexOf(Romans, street.District) + 1);
    private static Property PropertyAt(PostalStreet street, string name) => new()
    {
        City = street.City,
        District = street.District ?? "",
        LocationId = Scope(street),
        Street = name,
        HouseNumber = "12/A",
        PostalCode = street.PostalCodes[0]
    };
}
