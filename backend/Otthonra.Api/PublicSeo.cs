using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace Otthonra.Api;

/// <summary>Indexing is a separate production capability, never inferred from a request host.</summary>
public sealed record SeoSettings(Uri? PublicOrigin, bool Indexable)
{
    public static SeoSettings From(IConfiguration configuration, DeploymentSettings deployment)
    {
        var configured = configuration["Seo:PublicOrigin"]?.Trim();
        Uri? origin = null;
        if (!string.IsNullOrEmpty(configured))
        {
            if (!Uri.TryCreate(configured, UriKind.Absolute, out origin) || origin.Scheme != "https"
                || !origin.IsDefaultPort || origin.HostNameType != UriHostNameType.Dns
                || origin.UserInfo.Length != 0 || origin.AbsolutePath != "/" || origin.Query.Length != 0 || origin.Fragment.Length != 0)
                throw new InvalidOperationException("Seo:PublicOrigin must be an explicit HTTPS site origin.");
            origin = new Uri(origin.GetLeftPart(UriPartial.Authority) + "/");
        }
        var requested = configuration.GetValue<bool>("Seo:IndexingEnabled");
        // A mistaken opt-in on a TEST deployment must never expose it to search.
        var indexable = requested && deployment.Name == "production" && !deployment.IsTest;
        if (indexable && (origin is null || !ProductionHost(origin.Host)))
            throw new InvalidOperationException("Production search indexing requires the final public domain.");
        return new(origin, indexable);
    }

    private static bool ProductionHost(string host)
    {
        host = host.ToLowerInvariant();
        return host.Contains('.') && !new[] { "web.app", "firebaseapp.com", "run.app", "localhost", "local", "test", "invalid" }
            .Any(suffix => host == suffix || host.EndsWith("." + suffix, StringComparison.Ordinal))
            && !new[] { "dev", "test", "staging", "preview" }.Contains(host.Split('.')[0], StringComparer.Ordinal);
    }

    public string? Absolute(string path)
    {
        if (!path.StartsWith('/') || path.StartsWith("//", StringComparison.Ordinal) || path.Contains('\\') || path.Any(char.IsControl))
            throw new ArgumentException("Use a root-relative public path.", nameof(path));
        return PublicOrigin is null ? null : new Uri(PublicOrigin, path).AbsoluteUri;
    }
}

/// <summary>Initial HTML for public listings, built only from the anonymous whitelist.</summary>
public static class PublicSeo
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);
    private static readonly CultureInfo Hungarian = CultureInfo.GetCultureInfo("hu-HU");
    public const string ExcludedRobots = "noindex, nofollow";
    public const string IncludedRobots = "index, follow, max-image-preview:large";

    public static string Path(string kind, string key)
    {
        if (!PublicListings.ValidKey(kind, key)) throw new ArgumentException("Invalid public listing identity.");
        return (kind == "property" ? "/ingatlan/" : "/kereses/") + key;
    }

    public static IEndpointRouteBuilder MapPublicSeoListings(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapMethods("/ingatlan/{key}", [HttpMethods.Get, HttpMethods.Head],
            (string key, AppDb db, SeoSettings settings, HttpContext context, CancellationToken token) => Read("property", key, db, settings, context, token)).AllowAnonymous();
        endpoints.MapMethods("/kereses/{key}", [HttpMethods.Get, HttpMethods.Head],
            (string key, AppDb db, SeoSettings settings, HttpContext context, CancellationToken token) => Read("search", key, db, settings, context, token)).AllowAnonymous();
        return endpoints;
    }

    private static async Task<IResult> Read(string kind, string key, AppDb db, SeoSettings settings, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        var detail = await PublicListings.FindAsync(kind, key, db, token);
        context.Response.Headers["X-Robots-Tag"] = detail is not null && settings.Indexable ? IncludedRobots : ExcludedRobots;
        return Results.Content(detail is null ? MissingPage() : Page(detail, settings, context.RequestServices.GetRequiredService<PropertyImageSettings>()), "text/html; charset=utf-8", Encoding.UTF8,
            detail is null ? StatusCodes.Status404NotFound : StatusCodes.Status200OK);
    }

    public static string Page(PublicListingDetail detail, SeoSettings settings, PropertyImageSettings? photos = null)
    {
        var property = detail.Kind == "property";
        var item = JsonSerializer.SerializeToElement(detail.Listing, WebJson);
        var title = detail.Title + " | lakáspiac.com";
        var location = Places(item, property);
        var summary = property ? Number(item, "price", " Ft") : Range(item, "minPrice", "maxPrice", " Ft");
        var description = Short(string.Join(" · ", new[] { detail.Title, location, summary, Text(item, "description") }.Where(Present)), 180);
        var canonical = settings.Absolute(Path(detail.Kind, detail.SourceKey));
        var images = Strings(item, "images");
        var robots = settings.Indexable ? IncludedRobots : ExcludedRobots;
        var head = new StringBuilder();
        head.Append(Meta("description", description)).Append(Meta("robots", robots))
            .Append(PropertyMeta("og:type", "website")).Append(PropertyMeta("og:site_name", "lakáspiac.com"))
            .Append(PropertyMeta("og:locale", "hu_HU")).Append(PropertyMeta("og:title", title))
            .Append(PropertyMeta("og:description", description)).Append(Meta("twitter:card", images.Length > 0 ? "summary_large_image" : "summary"))
            .Append(Meta("twitter:title", title)).Append(Meta("twitter:description", description));
        if (canonical is not null) head.Append("<link rel=\"canonical\" href=\"").Append(E(canonical)).Append("\">").Append(PropertyMeta("og:url", canonical));
        if (images.FirstOrDefault() is { } image) head.Append(PropertyMeta("og:image", PropertyPhotos.Variant(image, "preview.jpg", photos))).Append(PropertyMeta("og:image:alt", detail.Title));
        var schema = new Dictionary<string, object?> { ["@context"] = "https://schema.org", ["@type"] = "WebPage",
            ["name"] = detail.Title, ["description"] = description, ["inLanguage"] = "hu-HU" };
        if (canonical is not null) schema["url"] = canonical;
        if (images.FirstOrDefault() is { } schemaImage) schema["primaryImageOfPage"] = new Dictionary<string, object> { ["@type"] = "ImageObject", ["contentUrl"] = schemaImage };
        // The default JSON encoder escapes HTML delimiters, including a hostile
        // closing script tag. No entity, prefill, contact or private budget is serialized.
        head.Append("<script type=\"application/ld+json\">").Append(JsonSerializer.Serialize(schema, WebJson)).Append("</script>");
        var body = new StringBuilder("<div class=\"landing public-listing-page\"><header class=\"landing-header public-listing-header\"><a class=\"brand\" href=\"/\"><span class=\"brand-name\">lakáspiac<span class=\"brand-dot\">.com</span></span></a><nav aria-label=\"Navigáció\"><a class=\"btn btn-dark\" href=\"/#login\">Bejelentkezés</a></nav></header><main id=\"public-listing\" class=\"public-listing-main\"><header class=\"public-listing-heading\">");
        if (Flag(item, "paused")) body.Replace("class=\"public-listing-main\"", "class=\"public-listing-main is-paused\"");
        body.Append("<span class=\"public-listing-kind\">").Append(property ? "Eladó ingatlan" : "Keresés").Append("</span>");
        if (Flag(item, "paused")) body.Append("<p class=\"public-listing-paused-label\" role=\"status\">Ez a hirdetés jelenleg szünetel.</p>");
        body.Append("<h1>").Append(E(detail.Title)).Append("</h1>")
            .Append("<p class=\"public-listing-place\">").Append(E(location)).Append("</p>");
        var address = Text(item, "address");
        if (property && Present(address)) body.Append("<p class=\"public-listing-address\">").Append(E(address)).Append("</p>");
        body.Append("<p class=\"public-listing-author\">").Append(E(detail.OwnerFirstName)).Append(" · ")
            .Append(detail.OwnerAccountType == AccountTypes.Agent ? "Ingatlanközvetítő" : "Magánszemély").Append("</p>");
        if (Present(summary)) body.Append("<p class=\"public-listing-price\">").Append(E(summary)).Append("</p>");
        body.Append("</header>");
        if (images.Length > 0)
        {
            // Keep the first render bounded while the browser loads the full
            // gallery from the public projection and attaches its lightbox.
            var visible = Math.Min(images.Length, 5);
            body.Append("<section class=\"public-listing-gallery\" aria-label=\"Az ingatlan képei\"><div class=\"property-photo-collage\" data-photo-count=\"")
                .Append(visible).Append("\" role=\"group\" aria-label=\"Az ingatlan képei\">");
            for (var index = 0; index < visible; index++)
            {
                body.Append("<a class=\"property-photo-tile").Append(index == 0 ? " is-primary" : "").Append("\" href=\"").Append(E(images[index]))
                    .Append("\" target=\"_blank\" rel=\"noopener noreferrer\"><img src=\"").Append(E(PropertyPhotos.Variant(images[index], "thumb.webp", photos)))
                    .Append("\" alt=\"").Append(E(detail.Title)).Append(" – ").Append(index + 1).Append(". kép\" decoding=\"async\"")
                    .Append(index > 0 ? " loading=\"lazy\"" : "").Append(">");
                if (index == visible - 1 && images.Length > visible)
                    body.Append("<span class=\"property-photo-more\" aria-hidden=\"true\">+").Append(images.Length - visible).Append("</span>");
                body.Append("</a>");
            }
            body.Append("</div></section>");
        }
        body.Append("<section class=\"public-listing-specification\"><h2>").Append(property ? "Az ingatlan adatai" : "A keresés feltételei").Append("</h2><dl class=\"public-listing-facts\">")
            .Append(property ? PropertyFacts(item) : SearchFacts(item)).Append("</dl></section>");
        var adDescription = Text(item, "description");
        if (Present(adDescription)) body.Append("<section class=\"public-listing-description\"><h2>").Append(property ? "Leírás" : "További elképzelések")
            .Append("</h2><p style=\"white-space:pre-line\">").Append(E(adDescription)).Append("</p></section>");
        body.Append("<nav class=\"public-listing-actions\" aria-label=\"Következő lépés\"><a class=\"btn btn-dark\" href=\"")
            .Append(property ? "/otthonkeresoknek/" : "/eladoknak/").Append("\">").Append(property ? "Ilyen otthont keresek" : "Ilyen ingatlanom van")
            .Append("</a>").Append(property ? "" : "<a class=\"btn btn-outline\" href=\"/otthonkeresoknek/\">Én is ilyet keresek</a>")
            .Append("</nav></main></div>");
        return Shell(title, head.ToString(), body.ToString());
    }

    public static string MissingPage() => Shell("A hirdetés nem található | lakáspiac.com", Meta("robots", ExcludedRobots),
        "<main class=\"public-listing-main\"><h1>A hirdetés nem található</h1><p>Lehet, hogy a hirdető már eltávolította vagy archiválta.</p><a class=\"btn btn-dark\" href=\"/\">Főoldal</a></main>");

    private static string Shell(string title, string metadata, string body) => "<!DOCTYPE html><html lang=\"hu\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"theme-color\" content=\"#fbfaf7\"><title>" + E(title) + "</title>" + metadata
        + "<link rel=\"stylesheet\" href=\"/style.css\"><link rel=\"stylesheet\" href=\"/public-listings.css\"><link rel=\"stylesheet\" href=\"/landing-carousel.css\"><link rel=\"stylesheet\" href=\"/property-photo-gallery.css\"><link rel=\"stylesheet\" href=\"/property-photo-editor.css\"><link rel=\"stylesheet\" href=\"/photo-upload-progress.css\"><link rel=\"stylesheet\" href=\"/campaign-pages.css\"><script src=\"/runtime-config.js\"></script><script type=\"module\" src=\"/app.js\"></script></head><body><div id=\"app\">" + body
        + "</div><div id=\"modal-root\"></div><div id=\"toast\" role=\"status\" aria-live=\"polite\"></div></body></html>";

    private static string PropertyFacts(JsonElement item) => LandAttributes.IsLand(Text(item, "type")) ? LandPropertyFacts(item) : Fact("Ingatlan típusa", Text(item, "type")) + Fact("Városrész", Text(item, "neighborhood"))
        + Fact("Irányár", Number(item, "price", " Ft")) + Fact("Alapterület", Number(item, "area", " m²")) + Fact("Szobák", RoomLabel(item))
        + Fact("Telekméret", Number(item, "lotArea", " m²"))
        + Fact("Állapot", Text(item, "condition")) + Fact("Emelet", Floor(item)) + Fact("Az épület emeleteinek száma", Number(item, "buildingFloors"))
        + Fact("Tetőtéri ingatlan", YesNo(item, "isAttic")) + Fact("Építés éve", ConstructionYearLabel(item)) + Fact("Kilátás", Text(item, "view"))
        + Fact("Falazat", Text(item, "building")) + Fact("Belmagasság", Text(item, "ceilingHeight")) + Fact("Fűtés típusa", Text(item, "heatingType"))
        + Fact("Erkély", YesNo(item, "balcony")) + Fact("Lift", Text(item, "type") == "Ház" ? null : YesNo(item, "elevator")) + Fact("Légkondi", YesNo(item, "airConditioning"))
        + Fact("Saját kert", YesNo(item, "privateGarden")) + Fact("Szigetelés", YesNo(item, "insulated")) + Fact("Napelem", YesNo(item, "solarPanels"))
        + Fact("Energetikai tanúsítvány", Present(Text(item, "energyRating")) ? Text(item, "energyRating") + (Text(item, "energyRatingScheme") == "2023" ? "" : " (korábbi besorolás)") : null)
        + Fact("Parkolóhely", string.Join(", ", Strings(item, "parkingTypes")));

    private static string SearchFacts(JsonElement item) => LandAttributes.IsLand(Text(item, "type")) ? LandSearchFacts(item) : Fact("Ingatlan típusa", Text(item, "type"))
        + Fact("Árkeret", Range(item, "minPrice", "maxPrice", " Ft")) + Fact("Alapterület", Range(item, "minArea", "maxArea", " m²"))
        + Fact("Szobaszám", Range(item, "minRooms", "maxRooms", " szoba")) + Fact("Állapot", string.Join(", ", Strings(item, "conditions")))
        + Fact("Emelet", SearchFloors(item)) + Fact("Földszint és szuterén kizárva", Required(item, "excludeGroundFloorAndBelow"))
        + Fact("Zárószint kizárva", Required(item, "excludeTopFloor")) + Fact("Tetőtér kizárva", Text(item, "atticPreference") == "exclude" ? "Igen" : null)
        + Fact("Lift", Flag(item, "elevator") ? "Szükséges" : null) + Fact("Építés éve", string.Join(", ", Strings(item, "constructionAges")))
        + Fact("Kilátás", string.Join(", ", Strings(item, "views"))) + Fact("Falazat", string.Join(", ", Strings(item, "buildings")))
        + Fact("Belmagasság", Text(item, "ceilingHeight")) + Fact("Fűtés típusa", string.Join(", ", Strings(item, "heatingTypes")))
        + Fact("Minimum energetikai besorolás", Text(item, "minEnergyRating")) + Fact("Erkély", Required(item, "balcony"))
        + Fact("Légkondi", Required(item, "airConditioning")) + Fact("Saját kert", Required(item, "privateGarden"))
        + Fact("Költözés", Text(item, "moveIn")) + Fact("Finanszírozás", Text(item, "financing"));

    private static string LandPropertyFacts(JsonElement item) => Fact("Ingatlan típusa", Text(item, "type"))
        + Fact("Irányár", Number(item, "price", " Ft")) + Fact("Telekméret", Number(item, "area", " m²"))
        + Fact("Telek típusa", Text(item, "landType")) + Fact("Telek fekvése", Text(item, "landPosition"))
        + Fact("Övezeti besorolás", Text(item, "landZone")) + Fact("Maximális beépíthetőség", Number(item, "maxBuildability", "%"))
        + Fact("Maximális építménymagasság", Number(item, "maxBuildingHeight", " m"))
        + LandUtilities(item, false);
    private static string LandSearchFacts(JsonElement item) => Fact("Ingatlan típusa", Text(item, "type"))
        + Fact("Árkeret", Range(item, "minPrice", "maxPrice", " Ft")) + Fact("Telekméret", Range(item, "minArea", "maxArea", " m²"))
        + Fact("Telek típusa", string.Join(", ", Strings(item, "landTypes")))
        + Fact("Telek fekvése", string.Join(", ", Strings(item, "landPositions")))
        + Fact("Övezeti besorolás", string.Join(", ", Strings(item, "landZones")))
        + Fact("Minimum beépíthetőség", Number(item, "minBuildability", "%"))
        + Fact("Minimum építménymagasság", Number(item, "minBuildingHeight", " m"))
        + LandUtilities(item, true) + Fact("Finanszírozás", Text(item, "financing"));
    private static string LandUtilities(JsonElement item, bool search) => string.Concat(new[] {
        ("Villany", "landElectricity"), ("Víz", "landWater"), ("Gáz", "landGas"), ("Csatorna", "landSewer")
    }.Select(field => Fact(field.Item1, search ? string.Join(", ", Strings(item, field.Item2 + "Options").Select(LandAttributes.UtilityLabel))
        : Present(Text(item, field.Item2)) ? LandAttributes.UtilityLabel(Text(item, field.Item2)) : null)));

    private static string Places(JsonElement item, bool property) => property ? string.Join(" · ", new[] { Text(item, "location"), Text(item, "neighborhood") }.Where(Present))
        : item.TryGetProperty("locations", out var locations) && locations.ValueKind == JsonValueKind.Array
            ? string.Join(", ", locations.EnumerateArray().Select(value => Text(value, "label")).Where(Present)) : "";
    private static string Fact(string label, string? value) => Present(value) ? "<div class=\"public-listing-fact\"><dt>" + E(label) + "</dt><dd>" + E(value) + "</dd></div>" : "";
    private static string? Required(JsonElement item, string name) => Flag(item, name) ? "Igen" : null;
    private static string? YesNo(JsonElement item, string name) => item.TryGetProperty(name, out var value) && value.ValueKind is JsonValueKind.True or JsonValueKind.False ? value.GetBoolean() ? "Van" : "Nincs" : null;
    private static bool Flag(JsonElement item, string name) => item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.True;
    private static string? Text(JsonElement item, string name) => item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    private static string[] Strings(JsonElement item, string name) => item.TryGetProperty(name, out var values) && values.ValueKind == JsonValueKind.Array
        ? values.EnumerateArray().Where(value => value.ValueKind == JsonValueKind.String).Select(value => value.GetString()!).ToArray() : [];
    private static string? Number(JsonElement item, string name, string suffix = "") => item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetDecimal(out var number) ? number.ToString("0.##", Hungarian) + suffix : null;
    private static string? ConstructionYearLabel(JsonElement item)
    {
        if (!item.TryGetProperty("constructionYear", out var value) || value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var year)) return null;
        return ConstructionYears.Label(year, item.TryGetProperty("constructionYearExact", out var exact) && exact.ValueKind == JsonValueKind.True);
    }
    private static string? RoomLabel(JsonElement item)
    {
        var whole = Number(item, "wholeRooms"); var half = Number(item, "halfRooms");
        if (whole is null || half is null) return Number(item, "rooms", " szoba");
        return half == "0" ? whole + " szoba" : whole == "0" ? half + " fél szoba" : whole + " egész + " + half + " fél szoba";
    }
    private static string? Range(JsonElement item, string minimum, string maximum, string unit)
    {
        var min = Number(item, minimum); var max = Number(item, maximum);
        return min is not null && max is not null ? min + "–" + max + unit : min is not null ? "Legalább " + min + unit : max is not null ? "Legfeljebb " + max + unit : null;
    }
    private static string? Floor(JsonElement item) => item.TryGetProperty("floor", out var floor) && floor.ValueKind == JsonValueKind.Number && floor.TryGetDecimal(out var number)
        ? Flag(item, "floorIsUpperRange") ? "9 vagy afölötti" : Floor(number) : null;
    private static string Floor(decimal value) => value == .5m ? "Magasföldszint" : value == 0 ? "Földszint" : value == -1 ? "Szuterén" : value.ToString("0.##", Hungarian) + ". emelet";
    private static string? SearchFloors(JsonElement item)
    {
        List<string> selected = item.TryGetProperty("floors", out var values) && values.ValueKind == JsonValueKind.Array
            ? values.EnumerateArray().Where(value => value.ValueKind == JsonValueKind.Number).Select(value => value.GetDecimal() >= 8 ? "8 vagy afölötti" : Floor(value.GetDecimal())).ToList() : [];
        if (Text(item, "atticPreference") == "only") selected.Add("Tetőtér");
        return selected.Count > 0 ? string.Join(", ", selected) : null;
    }
    private static string Short(string value, int maximum) => value.Length <= maximum ? value : value[..(maximum - 1)].TrimEnd() + "…";
    private static bool Present(string? value) => !string.IsNullOrWhiteSpace(value);
    private static string E(string? value) => HtmlEncoder.Default.Encode(value ?? "");
    private static string Meta(string name, string content) => "<meta name=\"" + E(name) + "\" content=\"" + E(content) + "\">";
    private static string PropertyMeta(string name, string content) => "<meta property=\"" + E(name) + "\" content=\"" + E(content) + "\">";
}
