using System.Xml.Linq;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class PublicSitemapTests
{
    private static readonly SeoSettings Production = new(new Uri("https://otthonra.example/"), true);
    private static readonly XNamespace Namespace = "http://www.sitemaps.org/schemas/sitemap/0.9";

    [Theory]
    [InlineData("properties-1", "property", 1)]
    [InlineData("searches-24999", "search", 24999)]
    public void ChunkNamesAreCanonicalAndBounded(string name, string kind, int page)
    {
        Assert.True(PublicSitemaps.TryChunk(name, out var actualKind, out var actualPage));
        Assert.Equal(kind, actualKind); Assert.Equal(page, actualPage);
    }

    [Theory]
    [InlineData("properties-0")]
    [InlineData("properties-01")]
    [InlineData("properties--1")]
    [InlineData("properties-25000")]
    [InlineData("properties-999999999999999999999")]
    [InlineData("searches-1/other")]
    [InlineData("Properties-1")]
    [InlineData("properties-1\n")]
    [InlineData("static")]
    public void InvalidNamesFailBeforeAQueryCanBeConstructed(string name) => Assert.False(PublicSitemaps.TryChunk(name, out _, out _));

    [Theory]
    [InlineData(0, 0)]
    [InlineData(1, 1)]
    [InlineData(10000, 1)]
    [InlineData(10001, 2)]
    [InlineData(249990000, 24999)]
    public void PartitioningHasNoEmptyTrailingPage(long rows, int pages) => Assert.Equal(pages, PublicSitemaps.PageCount(rows));

    [Fact]
    public void IndexPointsToBothKindsAndTheSeparateStaticDocument()
    {
        var document = XDocument.Parse(PublicSitemaps.Index(Production, 10001, 1));
        Assert.Equal(Namespace + "sitemapindex", document.Root!.Name);
        Assert.Equal(new[] {
            "https://otthonra.example/sitemaps/static.xml",
            "https://otthonra.example/sitemaps/properties-1.xml",
            "https://otthonra.example/sitemaps/properties-2.xml",
            "https://otthonra.example/sitemaps/searches-1.xml"
        }, document.Descendants(Namespace + "loc").Select(element => element.Value));
        Assert.Empty(document.Descendants(Namespace + "lastmod"));
        Assert.Throws<InvalidOperationException>(() => PublicSitemaps.PageCount(-1));
        Assert.Throws<InvalidOperationException>(() => PublicSitemaps.PageCount(249990001));
        Assert.Throws<InvalidOperationException>(() => PublicSitemaps.Index(new(null, false), 1, 1));
    }

    [Fact]
    public void PublicXmlContainsOnlyAbsoluteUrlsAndNoInventedModificationTimes()
    {
        var paths = Enumerable.Range(0, PublicSitemaps.PageSize).Select(index => "/ingatlan/property-" + index.ToString("x64"));
        var xml = PublicSitemaps.UrlSet(Production, paths);
        var document = XDocument.Parse(xml);
        Assert.StartsWith("<?xml version=\"1.0\" encoding=\"UTF-8\"?>", xml);
        Assert.Equal(Namespace + "urlset", document.Root!.Name);
        Assert.Equal(PublicSitemaps.PageSize, document.Root.Elements().Count());
        Assert.All(document.Root.Elements(), entry => Assert.Single(entry.Elements()));
        Assert.All(document.Descendants(Namespace + "loc"), entry => Assert.StartsWith("https://otthonra.example/ingatlan/property-", entry.Value));
        Assert.Empty(document.Descendants(Namespace + "lastmod"));
        Assert.Throws<InvalidOperationException>(() => PublicSitemaps.UrlSet(Production, Enumerable.Repeat("/", PublicSitemaps.MaximumUrls + 1)));
        var escaped = PublicSitemaps.UrlSet(Production, ["/eladoknak/?a=1&b=2"]);
        Assert.Contains("a=1&amp;b=2", escaped);
        Assert.Equal("https://otthonra.example/eladoknak/?a=1&b=2", XDocument.Parse(escaped).Descendants(Namespace + "loc").Single().Value);
    }

    [Fact]
    public void QueriesSelectBoundedKeysWithoutHydratingPrivateFieldsOrGeometry()
    {
        using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
        var properties = PublicSitemaps.PropertyRows(db).OrderBy(row => row.Key).Skip(10000).Take(PublicSitemaps.PageSize).ToQueryString();
        var searches = PublicSitemaps.SearchRows(db).OrderBy(key => key).Take(PublicSitemaps.PageSize).ToQueryString();
        foreach (var sql in new[] { properties, searches })
        {
            Assert.Contains("LIMIT", sql);
            Assert.Contains("Archived", sql);
            Assert.Contains("EXISTS", sql);
            foreach (var privateColumn in new[] { "Phone", "Email", "Position", "Description", "ImagesJson", "MaxPrice", "PublicMaxPrice", "NeighborhoodId", "FirstName" })
                Assert.DoesNotContain("`" + privateColumn + "`", sql);
        }
        Assert.Contains("OFFSET", properties);
        Assert.Contains("SearchLocations", searches);
        Assert.DoesNotContain("JOIN", properties); // In particular, no auto-included neighborhood collection.
    }

    [Fact]
    public async Task ConcurrentReadersShareOneAwaitedBuildAndExpiryRefreshesIt()
    {
        var clock = new Clock(); var cache = new PublicSitemapCache(clock);
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var builds = 0;
        async Task<string?> Build(CancellationToken token)
        {
            Interlocked.Increment(ref builds); entered.TrySetResult();
            await release.Task.WaitAsync(token); return "<urlset/>";
        }
        var readers = Enumerable.Range(0, 20).Select(_ => cache.GetAsync("page", Build, CancellationToken.None)).ToArray();
        await entered.Task; Assert.Equal(1, builds); release.SetResult();
        Assert.All(await Task.WhenAll(readers), xml => Assert.Equal("<urlset/>", xml));
        Assert.Equal(1, builds);
        clock.Advance(TimeSpan.FromMinutes(5));
        await cache.GetAsync("page", Build, CancellationToken.None);
        Assert.Equal(2, builds);
    }

    [Fact]
    public async Task CanceledBuildsAndWaitersDoNotDetachWorkOrPoisonTheCache()
    {
        var cache = new PublicSitemapCache();
        using var canceled = new CancellationTokenSource(); canceled.Cancel();
        var calls = 0;
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cache.GetAsync("pre-canceled", _ => { calls++; return Task.FromResult<string?>("bad"); }, canceled.Token));
        Assert.Equal(0, calls);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cache.GetAsync("failed", _ => throw new OperationCanceledException(), CancellationToken.None));
        Assert.Equal("fresh", await cache.GetAsync("failed", _ => Task.FromResult<string?>("fresh"), CancellationToken.None));

        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var first = cache.GetAsync("busy", async _ => { entered.SetResult(); await release.Task; return "ready"; }, CancellationToken.None);
        await entered.Task;
        using var waiter = new CancellationTokenSource();
        var second = cache.GetAsync("other", _ => { calls++; return Task.FromResult<string?>("unused"); }, waiter.Token);
        waiter.Cancel(); await Assert.ThrowsAnyAsync<OperationCanceledException>(() => second);
        release.SetResult(); Assert.Equal("ready", await first);
        Assert.Equal(0, calls);
    }

    [Fact]
    public async Task CachedXmlHasBothAnEntryAndMemoryLimitAndShortNegativeExpiry()
    {
        var clock = new Clock(); var cache = new PublicSitemapCache(clock);
        for (var index = 0; index < PublicSitemapCache.MaximumEntries + 1; index++)
            await cache.GetAsync(index.ToString(), _ => Task.FromResult<string?>("small"), CancellationToken.None);
        Assert.Equal(PublicSitemapCache.MaximumEntries, cache.Count);
        var payload = new string('x', PublicSitemapCache.MaximumCharacters / 2 + 1);
        await cache.GetAsync("large-a", _ => Task.FromResult<string?>(payload), CancellationToken.None);
        await cache.GetAsync("large-b", _ => Task.FromResult<string?>(payload), CancellationToken.None);
        Assert.InRange(cache.CachedCharacters, 0, PublicSitemapCache.MaximumCharacters);

        var misses = 0;
        Task<string?> Missing(CancellationToken _) { misses++; return Task.FromResult<string?>(null); }
        await cache.GetAsync("missing", Missing, CancellationToken.None);
        await cache.GetAsync("missing", Missing, CancellationToken.None);
        Assert.Equal(1, misses);
        clock.Advance(TimeSpan.FromSeconds(30));
        await cache.GetAsync("missing", Missing, CancellationToken.None);
        Assert.Equal(2, misses);
    }

    private sealed class Clock : TimeProvider
    {
        private DateTimeOffset now = DateTimeOffset.UnixEpoch;
        public override DateTimeOffset GetUtcNow() => now;
        public void Advance(TimeSpan by) => now += by;
    }
}
