using System.Net;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Configuration;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class PublicSeoTests
{
    private static SeoSettings Settings(string environment = "production", bool enabled = true, string? origin = "https://otthonra.example.com")
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
            ["Seo:PublicOrigin"] = origin, ["Seo:IndexingEnabled"] = enabled.ToString()
        }).Build();
        return SeoSettings.From(configuration, new DeploymentSettings(environment, environment == "test", false));
    }

    private static Property Home() => new() {
        Id = Guid.Parse("e60e7bce-a7e0-4330-9131-e7ef1b47e0d1"), OwnerId = Guid.NewGuid(),
        Title = "Tágas <otthon> & fény", City = "Debrecen", LocationId = "city:Debrecen", Type = "Lakás",
        Street = "Titkos utca", HouseNumber = "17/B", Address = "Titkos utca 17/B", HideStreet = true, HideHouseNumber = true,
        Latitude = 47.5123456789, Longitude = 21.6123456789, Price = 48_123_456m, Area = 65, Rooms = 2.5m,
        WholeRooms = 2, HalfRooms = 1, Condition = "Jó", Floor = .5m, BuildingFloors = 3,
        Description = "Világos & csendes <terasz>.", ImagesJson = "[\"https://images.example.com/home.jpg?x=1&y=2\"]",
        GeocodingProvider = "private-provider", GeocodingPlaceId = "private-place", CreationRequestHash = "private-receipt"
    };

    private static string BrowserEntryPoint([CallerFilePath] string source = "") => File.ReadAllText(
        System.IO.Path.GetFullPath(System.IO.Path.Combine(System.IO.Path.GetDirectoryName(source)!, "..", "..", "dist", "index.html")));

    [Theory]
    [InlineData("production", true, true)]
    [InlineData("production", false, false)]
    [InlineData("test", true, false)]
    [InlineData("test", false, false)]
    [InlineData("development", true, false)]
    public void IndexingRequiresAnExplicitProductionOptIn(string environment, bool enabled, bool expected)
    {
        Assert.Equal(expected, Settings(environment, enabled).Indexable);
        var disabled = SeoSettings.From(new ConfigurationBuilder().Build(), new DeploymentSettings(environment, environment == "test", false));
        Assert.False(disabled.Indexable); Assert.Null(disabled.PublicOrigin);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("https://otthonra-dev-120611818277.web.app")]
    [InlineData("https://anything.firebaseapp.com")]
    [InlineData("https://service.run.app")]
    [InlineData("https://dev.otthonra.example.com")]
    [InlineData("https://preview.otthonra.example.com")]
    [InlineData("https://otthonra.test")]
    [InlineData("https://localhost")]
    [InlineData("https://127.0.0.1")]
    public void AServiceOrTestHostnameCannotBecomeTheProductionSearchOrigin(string? origin)
        => Assert.Throws<InvalidOperationException>(() => Settings(origin: origin));

    [Theory]
    [InlineData("http://otthonra.example.com")]
    [InlineData("https://otthonra.example.com/listing")]
    [InlineData("https://user:password@otthonra.example.com")]
    [InlineData("https://otthonra.example.com:8443")]
    [InlineData("https://otthonra.example.com/?tracking=true")]
    [InlineData("https://otthonra.example.com/#listing")]
    public void CanonicalOriginsRejectRequestDataAndNonOriginValues(string origin)
        => Assert.Throws<InvalidOperationException>(() => Settings(enabled: false, origin: origin));

    [Fact]
    public void CanonicalPathsUseValidatedOpaqueKeysAndTheConfiguredOriginOnly()
    {
        var key = PublicLanding.SourceKey("property", Home().Id);
        Assert.Equal("/ingatlan/" + key, PublicSeo.Path("property", key));
        Assert.Equal("https://otthonra.example.com/ingatlan/" + key, Settings().Absolute(PublicSeo.Path("property", key)));
        Assert.Throws<ArgumentException>(() => PublicSeo.Path("search", key));
        Assert.Throws<ArgumentException>(() => PublicSeo.Path("property", Guid.NewGuid().ToString()));
        Assert.Throws<ArgumentException>(() => Settings().Absolute("//hostile.example/path"));
        Assert.Throws<ArgumentException>(() => Settings().Absolute("https://hostile.example/path"));
        Assert.Throws<ArgumentException>(() => Settings().Absolute("/\\hostile.example/path"));
    }

    [Fact]
    public void InitialHtmlContainsCurrentPublicFactsAndMetadataWithoutOwnerOnlyData()
    {
        var home = Home(); var detail = PublicListings.Property(home, AccountTypes.Private, ownerGivenName: "Anna")!;
        var html = PublicSeo.Page(detail, Settings()); var text = WebUtility.HtmlDecode(html);
        foreach (var fact in new[] { detail.Title, home.Description, "Anna", "Debrecen", "48123456 Ft", "65 m²", "2 egész + 1 fél szoba", "Magasföldszint", "Jó" }) Assert.Contains(fact, text);
        var roomRows = Regex.Matches(text, @"<dt>(Szobák|Szobaszám|Egész szobák|Fél szobák)</dt><dd>[^<]*</dd>");
        Assert.Single(roomRows);
        Assert.Equal("<dt>Szobák</dt><dd>2 egész + 1 fél szoba</dd>", roomRows[0].Value);
        Assert.DoesNotContain("<otthon>", detail.Title, StringComparison.Ordinal);
        Assert.Contains("<h1>", html); Assert.Contains("property=\"og:title\"", html);
        Assert.DoesNotContain("Vissza a kezdőoldalra", html); Assert.DoesNotContain(">Vissza</", html);
        Assert.Contains("rel=\"canonical\" href=\"https://otthonra.example.com/ingatlan/", html);
        Assert.Contains("name=\"robots\" content=\"index, follow, max-image-preview:large\"", html);
        Assert.Contains("src=\"/runtime-config.js\"", html); Assert.Contains("src=\"/app.js\"", html);
        Assert.Contains("https://images.example.com/home.jpg?x=1&amp;y=2", html);
        foreach (var privateValue in new[] { home.OwnerId.ToString(), home.Id.ToString(), "Titkos utca", "17/B", "47.5123456789", "21.6123456789", "private-provider", "private-place", "private-receipt" }) Assert.DoesNotContain(privateValue, html);
    }

    [Fact]
    public void SearchHtmlUsesOnlyItsDisplayedBudgetAndPublicLocations()
    {
        var search = new SearchRequest {
            Title = "Kertes otthont keresek", Type = "Lakás", City = "Debrecen", LocationIdsJson = "[\"city:Debrecen\",\"city:Hajdúszoboszló\"]",
            MaxPrice = 83_123_456, PublicMaxPrice = 70_123_456, MinArea = 45, MaxArea = 95, MinRooms = 3,
            ConditionsJson = "[\"Jó\"]", BuildingsJson = "[\"Tégla\"]", Balcony = true, AirConditioning = true,
            MinEnergyRating = "C", Description = "Tágas konyhát szeretnénk."
        };
        var detail = PublicListings.Search(search, AccountTypes.Agent, ownerGivenName: "Péter")!;
        var html = PublicSeo.Page(detail, Settings()); var text = WebUtility.HtmlDecode(html);
        foreach (var fact in new[] { search.Title, search.Description, "Debrecen", "Hajdúszoboszló", "70123456 Ft", "45–95 m²", "Tégla", "Ingatlanközvetítő", "Minimum energetikai besorolás" }) Assert.Contains(fact, text);
        Assert.DoesNotContain("83123456", html); Assert.DoesNotContain("publicMaxPrice", html);
        Assert.Contains("/kereses/" + detail.SourceKey, html);
        Assert.Contains("Én is ilyet keresek", text);
    }

    [Fact]
    public void EveryPublicShellLoadsTheSameLocalStylesheetsAsTheBrowserEntryPoint()
    {
        static string[] Stylesheets(string html) => Regex.Matches(html, @"<link\b[^>]*\brel=""stylesheet""[^>]*\bhref=""(?<href>/(?!/)[^""]+)""")
            .Select(match => match.Groups["href"].Value).ToArray();
        var expected = Stylesheets(BrowserEntryPoint());
        foreach (var stylesheet in new[] { "/property-photo-gallery.css", "/property-photo-editor.css", "/campaign-pages.css" }) Assert.Contains(stylesheet, expected);
        var property = PublicListings.Property(Home(), AccountTypes.Private)!;
        var search = PublicListings.Search(new SearchRequest { Title = "Lakást keresek", Type = "Lakás", City = "Debrecen" }, AccountTypes.Private)!;
        foreach (var html in new[] { PublicSeo.Page(property, Settings()), PublicSeo.Page(search, Settings()), PublicSeo.MissingPage() })
            Assert.Equal(expected, Stylesheets(html));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    [InlineData(4)]
    [InlineData(5)]
    [InlineData(6)]
    [InlineData(10)]
    [InlineData(110)]
    public void InitialGalleryUsesBoundedCollageTilesAndPreservesOriginalImageLinks(int imageCount)
    {
        var images = Enumerable.Range(1, imageCount).Select(index => $"https://images.example.com/property-photos/{index:x32}/gallery.webp").ToArray();
        var home = Home(); home.ImagesJson = JsonSerializer.Serialize(images);
        var detail = PublicListings.Property(home, AccountTypes.Private)!;
        var html = PublicSeo.Page(detail, Settings(), new PropertyImageSettings(PublicBaseUrl: "https://images.example.com"));
        var gallery = Regex.Match(html, @"<section class=""public-listing-gallery""[^>]*>(?<gallery>[\s\S]*?)</section>");
        Assert.Equal(imageCount > 0, gallery.Success);
        if (imageCount == 0) return;
        var visible = Math.Min(imageCount, 5); var markup = gallery.Groups["gallery"].Value;
        Assert.Contains($"class=\"property-photo-collage\" data-photo-count=\"{visible}\"", markup);
        Assert.Equal(visible, Regex.Matches(markup, @"<a class=""property-photo-tile(?: is-primary)?""").Count);
        Assert.Single(Regex.Matches(markup, @"\bis-primary\b"));
        for (var index = 0; index < visible; index++)
        {
            Assert.Contains($"href=\"{images[index]}\"", markup);
            Assert.Contains($"src=\"{images[index].Replace("/gallery.webp", "/thumb.webp", StringComparison.Ordinal)}\"", markup);
        }
        if (imageCount > visible) Assert.Contains($"class=\"property-photo-more\" aria-hidden=\"true\">+{imageCount - visible}</span>", markup);
        else Assert.DoesNotContain("property-photo-more", markup);
    }

    [Fact]
    public void HtmlAndJsonLdEscapeHostileTitlesAndDoNotEmitFakeRichResultTypes()
    {
        var home = Home(); home.Title = "Otthon </script><script>alert('x')</script> & fény";
        var detail = PublicListings.Property(home, AccountTypes.Private)!;
        var html = PublicSeo.Page(detail, Settings());
        Assert.DoesNotContain("<script>alert", html);
        Assert.Contains("&lt;", html); Assert.Contains("&amp;", html);
        var start = html.IndexOf("<script type=\"application/ld+json\">", StringComparison.Ordinal) + "<script type=\"application/ld+json\">".Length;
        var finish = html.IndexOf("</script>", start, StringComparison.Ordinal);
        var schema = JsonDocument.Parse(html[start..finish]).RootElement;
        Assert.Equal("WebPage", schema.GetProperty("@type").GetString());
        Assert.Equal(detail.Title, schema.GetProperty("name").GetString());
        Assert.Equal("ImageObject", schema.GetProperty("primaryImageOfPage").GetProperty("@type").GetString());
        Assert.False(schema.TryGetProperty("aggregateRating", out _));
        // The anonymous projection cleans title markup first; the HTML renderer
        // must independently contain it if handed an adversarial public record.
        var hostileHtml = PublicSeo.Page(detail with { Title = home.Title }, Settings());
        Assert.DoesNotContain("<script>alert", hostileHtml);
        var hostileStart = hostileHtml.IndexOf("<script type=\"application/ld+json\">", StringComparison.Ordinal) + "<script type=\"application/ld+json\">".Length;
        var hostileFinish = hostileHtml.IndexOf("</script>", hostileStart, StringComparison.Ordinal);
        var hostileSchema = JsonDocument.Parse(hostileHtml[hostileStart..hostileFinish]).RootElement;
        Assert.Equal(home.Title, hostileSchema.GetProperty("name").GetString());
    }

    [Fact]
    public void DevelopmentAndMissingPagesNeverAdvertiseIndexing()
    {
        var detail = PublicListings.Property(Home(), AccountTypes.Private)!;
        var html = PublicSeo.Page(detail, Settings("test", true, "https://otthonra-dev-120611818277.web.app"));
        Assert.Contains("name=\"robots\" content=\"noindex, nofollow\"", html);
        Assert.Contains("name=\"robots\" content=\"noindex, nofollow\"", PublicSeo.MissingPage());
        Assert.DoesNotContain("rel=\"canonical\"", PublicSeo.MissingPage());
        Assert.DoesNotContain("Vissza a kezdőoldalra", PublicSeo.MissingPage());
        var withoutOrigin = PublicSeo.Page(detail, Settings("test", false, null));
        Assert.DoesNotContain("rel=\"canonical\"", withoutOrigin);
        Assert.DoesNotContain("property=\"og:url\"", withoutOrigin);
    }
}
