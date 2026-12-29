using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

/// <summary>Robot-only, bounded XML documents. Normal page requests never read these queries.</summary>
public static partial class PublicSitemaps
{
    public const int PageSize = 10_000;
    // Two kinds plus the static document must fit one 50,000-entry sitemap index.
    public const int MaximumPage = 24_999;
    public const int MaximumUrls = 50_000;
    public const int MaximumXmlBytes = 50 * 1024 * 1024;
    private static readonly XNamespace Namespace = "http://www.sitemaps.org/schemas/sitemap/0.9";

    [GeneratedRegex("^(properties|searches)-([1-9][0-9]{0,4})\\z", RegexOptions.CultureInvariant)]
    private static partial Regex ChunkName();

    public static IServiceCollection AddPublicSitemaps(this IServiceCollection services)
    {
        services.AddSingleton<PublicSitemapCache>();
        return services;
    }

    public static IEndpointRouteBuilder MapPublicSitemaps(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapMethods("/sitemap.xml", [HttpMethods.Get, HttpMethods.Head], async Task<IResult>
            (SeoSettings seo, AppDb db, PublicSitemapCache cache, HttpContext context, CancellationToken cancellationToken) =>
        {
            if (!seo.Indexable) return Disabled(context);
            var counts = await Counts(db, cache, cancellationToken);
            var xml = await cache.GetAsync($"index:{counts.Properties}:{counts.Searches}",
                _ => Task.FromResult<string?>(Index(seo, counts.Properties, counts.Searches)), cancellationToken);
            return Document(context, xml);
        }).AllowAnonymous();

        endpoints.MapMethods("/sitemaps/static.xml", [HttpMethods.Get, HttpMethods.Head], (SeoSettings seo, HttpContext context) =>
            seo.Indexable ? Document(context, UrlSet(seo, ["/", "/eladoknak/", "/otthonkeresoknek/"])) : Disabled(context))
            .AllowAnonymous();

        endpoints.MapMethods("/sitemaps/{name}.xml", [HttpMethods.Get, HttpMethods.Head], async Task<IResult>
            (string name, SeoSettings seo, AppDb db, PublicSitemapCache cache, HttpContext context, CancellationToken cancellationToken) =>
        {
            // Neither invalid page names nor dev requests may reach the database.
            if (!seo.Indexable || !TryChunk(name, out var kind, out var page)) return Disabled(context);
            var counts = await Counts(db, cache, cancellationToken);
            if (page > PageCount(kind == "property" ? counts.Properties : counts.Searches)) return Disabled(context);
            var xml = await cache.GetAsync(name, async token =>
            {
                string[] paths;
                var skip = checked((page - 1) * PageSize);
                if (kind == "property")
                {
                    var rows = await PropertyRows(db).OrderBy(row => row.Key).Skip(skip).Take(PageSize).ToArrayAsync(token);
                    paths = rows.Where(row => PublicListings.ValidKey(kind, row.Key)
                            && LocationCatalog.Get(row.LocationId)?.Kind is "city" or "district")
                        .Select(row => PublicSeo.Path(kind, row.Key)).ToArray();
                }
                else
                {
                    var keys = await SearchRows(db).OrderBy(key => key).Skip(skip).Take(PageSize).ToArrayAsync(token);
                    paths = keys.Where(key => PublicListings.ValidKey(kind, key)).Select(key => PublicSeo.Path(kind, key)).ToArray();
                }
                return paths.Length == 0 ? null : UrlSet(seo, paths);
            }, cancellationToken);
            return Document(context, xml);
        }).AllowAnonymous();
        return endpoints;
    }

    // Canonical write validation and deployment backfills establish these
    // location identities. The remaining small property projection also rejects
    // a corrupt unknown identity before emitting its URL. Private budgets,
    // addresses, images and spatial columns are never selected.
    public static IQueryable<SitemapPropertyRow> PropertyRows(AppDb db) =>
        db.Properties.AsNoTracking().IgnoreAutoIncludes()
            .Where(property => !property.Archived && !property.Paused && property.Price > 0 && property.Area > 0 && property.Rooms >= 0
                && property.PublicListingKey != null && property.PublicListingKey.Length == 73
                && property.PublicListingKey.StartsWith("property-")
                && (property.LocationId.StartsWith("city:") || property.LocationId.StartsWith("district:"))
                && db.Users.Any(owner => owner.Id == property.OwnerId))
            .Select(property => new SitemapPropertyRow { Key = property.PublicListingKey!, LocationId = property.LocationId });

    public static IQueryable<string> SearchRows(AppDb db) =>
        db.SearchRequests.AsNoTracking().IgnoreAutoIncludes()
            .Where(search => !search.Archived && !search.Paused && search.PublicListingKey != null && search.PublicListingKey.Length == 71
                && search.PublicListingKey.StartsWith("search-")
                && db.Users.Any(owner => owner.Id == search.OwnerId)
                && db.SearchLocations.Any(location => location.SearchRequestId == search.Id))
            .Select(search => search.PublicListingKey!);

    public sealed record SitemapPropertyRow
    {
        public string Key { get; init; } = "";
        public string LocationId { get; init; } = "";
    }

    private static async Task<(long Properties, long Searches)> Counts(AppDb db, PublicSitemapCache cache, CancellationToken cancellationToken)
    {
        var counts = await cache.GetAsync("counts", async token =>
        {
            // Do not parallelize queries on a scoped EF context. Cache only the
            // two counts, never all listing keys. This also rejects nonexistent
            // large page offsets without another scan for each requested page.
            var properties = await PropertyRows(db).LongCountAsync(token);
            var searches = await SearchRows(db).LongCountAsync(token);
            return properties.ToString(CultureInfo.InvariantCulture) + ":" + searches.ToString(CultureInfo.InvariantCulture);
        }, cancellationToken);
        var parts = counts!.Split(':');
        return (long.Parse(parts[0], CultureInfo.InvariantCulture), long.Parse(parts[1], CultureInfo.InvariantCulture));
    }

    public static bool TryChunk(string name, out string kind, out int page)
    {
        kind = ""; page = 0;
        if (name.Length > 20) return false;
        var match = ChunkName().Match(name);
        if (!match.Success || !int.TryParse(match.Groups[2].Value, NumberStyles.None, CultureInfo.InvariantCulture, out page)
            || page > MaximumPage) return false;
        kind = match.Groups[1].Value == "properties" ? "property" : "search";
        return true;
    }

    public static int PageCount(long rows)
    {
        if (rows < 0 || rows > (long)MaximumPage * PageSize)
            throw new InvalidOperationException("The sitemap index needs another level of partitioning.");
        return (int)((rows + PageSize - 1) / PageSize);
    }

    public static string Index(SeoSettings seo, long properties, long searches)
    {
        var paths = new List<string> { "/sitemaps/static.xml" };
        for (var page = 1; page <= PageCount(properties); page++) paths.Add($"/sitemaps/properties-{page}.xml");
        for (var page = 1; page <= PageCount(searches); page++) paths.Add($"/sitemaps/searches-{page}.xml");
        return Xml("sitemapindex", "sitemap", seo, paths);
    }

    public static string UrlSet(SeoSettings seo, IEnumerable<string> paths) => Xml("urlset", "url", seo, paths);

    private static string Xml(string root, string item, SeoSettings seo, IEnumerable<string> paths)
    {
        if (!seo.Indexable || seo.PublicOrigin is null) throw new InvalidOperationException("Sitemaps require an explicitly configured production origin.");
        var entries = paths.Take(MaximumUrls + 1).ToArray();
        if (entries.Length > MaximumUrls) throw new InvalidOperationException("A sitemap cannot contain more than 50,000 URLs.");
        // No misleading lastmod: the schema has creation dates but no reliable
        // last-content-modification date. Escaping is delegated to the XML writer.
        var xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" + new XElement(Namespace + root,
            entries.Select(path => new XElement(Namespace + item, new XElement(Namespace + "loc", seo.Absolute(path)))))
            .ToString(SaveOptions.DisableFormatting);
        if (Encoding.UTF8.GetByteCount(xml) > MaximumXmlBytes) throw new InvalidOperationException("The sitemap exceeds its uncompressed size limit.");
        return xml;
    }

    private static IResult Disabled(HttpContext context)
    {
        context.Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        context.Response.Headers.CacheControl = "no-store";
        return Results.NotFound();
    }

    private static IResult Document(HttpContext context, string? xml)
    {
        // The sitemap document itself is not a search result. This does not
        // prevent the robot from processing the URLs contained in its XML.
        context.Response.Headers["X-Robots-Tag"] = "noindex";
        if (xml is null) return Disabled(context);
        context.Response.Headers.CacheControl = "public, max-age=300";
        return Results.Text(xml, "application/xml; charset=utf-8", Encoding.UTF8);
    }
}

/// <summary>Per-instance, size-limited single-flight cache; never detaches a scoped DB query.</summary>
public sealed class PublicSitemapCache
{
    public const int MaximumEntries = 32;
    public const int MaximumCharacters = 8 * 1024 * 1024; // At most roughly 16 MiB UTF-16 payload.
    private readonly Dictionary<string, Entry> entries = new(StringComparer.Ordinal);
    private readonly SemaphoreSlim pending = new(1, 1);
    private readonly TimeProvider clock;
    private readonly object sync = new();
    private int characters;
    private sealed record Entry(string? Xml, DateTimeOffset Expires);

    public PublicSitemapCache() : this(TimeProvider.System) { }
    public PublicSitemapCache(TimeProvider clock) => this.clock = clock;
    public int Count { get { lock (sync) return entries.Count; } }
    public int CachedCharacters { get { lock (sync) return characters; } }

    public async Task<string?> GetAsync(string key, Func<CancellationToken, Task<string?>> create, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (sync) if (Fresh(key, out var existing)) return existing;
        await pending.WaitAsync(cancellationToken);
        try
        {
            lock (sync) if (Fresh(key, out var existing)) return existing;
            var xml = await create(cancellationToken);
            cancellationToken.ThrowIfCancellationRequested();
            lock (sync)
            {
                foreach (var old in entries.Where(item => item.Value.Expires <= clock.GetUtcNow()).Select(item => item.Key).ToArray()) Remove(old);
                if (xml?.Length > MaximumCharacters) return xml; // Serve a legal large chunk without retaining it.
                while (entries.Count >= MaximumEntries || characters + (xml?.Length ?? 0) > MaximumCharacters) Remove(entries.Keys.First());
                if (entries.ContainsKey(key)) Remove(key);
                entries.Add(key, new(xml, clock.GetUtcNow().Add(xml is null ? TimeSpan.FromSeconds(30) : TimeSpan.FromMinutes(5))));
                characters += xml?.Length ?? 0;
            }
            return xml;
        }
        finally { pending.Release(); }
    }

    private bool Fresh(string key, out string? xml)
    {
        if (entries.TryGetValue(key, out var entry) && entry.Expires > clock.GetUtcNow()) { xml = entry.Xml; return true; }
        xml = null; return false;
    }
    private void Remove(string key)
    {
        if (entries.Remove(key, out var entry)) characters -= entry.Xml?.Length ?? 0;
    }
}
