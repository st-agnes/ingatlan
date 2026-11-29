using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Otthonra.Api;

// The same probe source is published against the pinned baseline and candidate.
// No web host, database, Google credentials or external provider is used here.
if (args.Length != 2 || args[0] != "--output")
    throw new ArgumentException("Usage: Otthonra.StreetIndexBenchmarks --output FILE");

static long CollectedHeap()
{
    GC.Collect();
    GC.WaitForPendingFinalizers();
    GC.Collect();
    return GC.GetTotalMemory(forceFullCollection: true);
}

static double CpuMs()
{
    using var process = Process.GetCurrentProcess();
    return process.TotalProcessorTime.TotalMilliseconds;
}

static long WorkingSet()
{
    using var process = Process.GetCurrentProcess();
    return process.WorkingSet64;
}

var beforeHeap = CollectedHeap();
var beforeAllocated = GC.GetTotalAllocatedBytes(precise: true);
var beforeCpu = CpuMs();
var timer = Stopwatch.StartNew();
var streets = StreetCatalog.All;
var count = streets.Count;
var version = StreetCatalog.DatasetVersion;
var loadMs = timer.Elapsed.TotalMilliseconds;
var cpuMs = CpuMs() - beforeCpu;
var allocated = GC.GetTotalAllocatedBytes(precise: true) - beforeAllocated;
var uncollectedWorkingSet = WorkingSet();
var retainedHeap = CollectedHeap();
var collectedWorkingSet = WorkingSet();
if (count != 123354 || version != "e397f60ecfbbd8c0708137d9f87e19bb3f6634917a3cab7b594f6c1d1ff7a0a7")
    throw new InvalidOperationException("The benchmark must use the pinned full street catalogue.");

var corpus = new List<Query>
{
    new("Kossuth", null, 12), new("Petőfi", null, 12), new("Rakoczi", null, 12),
    new("Budapest V Nádor", null, 25), new("5 Budapest Nador", null, 12),
    new("Debrecen Hatvan", null, 12), new("Hatvan Debrecen", null, 12),
    new("Kossuth", "city:Debrecen", 25), new("Nádor", "district:Budapest:5", 25),
    new("4025", null, 12), new("József Attila", null, 12), new("Attila József", null, 12),
    new("Szent István", null, 1), new("Széchenyi", null, 25),
    new("NEVETEZNEMLETEZOKOZTERULET", null, 12), new("", null, 12)
};
var ordered = streets.OrderBy(x => x.Id, StringComparer.Ordinal).ToArray();
for (var sample = 0; sample < 64; sample++)
{
    var street = ordered[(int)((long)sample * (ordered.Length - 1) / 63)];
    corpus.Add(new(street.StreetName + " " + street.City, null, 12));
    corpus.Add(new(street.City + " " + street.StreetName, null, 25));
    corpus.Add(new(street.Name, "city:" + street.City, 12));
    corpus.Add(new(street.Aliases.FirstOrDefault() ?? street.StreetName, "city:" + street.City, 25));
}

using var resultsDigest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
static void Append(IncrementalHash digest, string value)
{
    var bytes = Encoding.UTF8.GetBytes(value);
    digest.AppendData(BitConverter.GetBytes(bytes.Length));
    digest.AppendData(bytes);
}
// Hash ordered results, not just counts. The baseline and candidate must return
// exactly the same IDs in the same order for every query and limit.
foreach (var query in corpus)
{
    Append(resultsDigest, JsonSerializer.Serialize(query));
    foreach (var street in StreetCatalog.Search(query.Text, query.Limit, query.LocationId))
        Append(resultsDigest, street.Id);
    Append(resultsDigest, "end-query");
}
var resultHash = Convert.ToHexString(resultsDigest.GetHashAndReset()).ToLowerInvariant();
using var catalogDigest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
foreach (var street in ordered)
    Append(catalogDigest, JsonSerializer.Serialize(street));
var catalogHash = Convert.ToHexString(catalogDigest.GetHashAndReset()).ToLowerInvariant();

// Search every corpus item once above before timing. This is a warmed in-process
// workload, not a claim about HTTP or concurrent-user capacity.
var warmCpuBefore = CpuMs();
var warmAllocatedBefore = GC.GetTotalAllocatedBytes(precise: true);
var latencies = new List<double>();
var warmTimer = Stopwatch.StartNew();
long resultCount = 0;
while (warmTimer.Elapsed < TimeSpan.FromSeconds(5) && latencies.Count < 100000)
{
    var query = corpus[latencies.Count % corpus.Count];
    var began = Stopwatch.GetTimestamp();
    resultCount += StreetCatalog.Search(query.Text, query.Limit, query.LocationId).Length;
    latencies.Add(Stopwatch.GetElapsedTime(began).TotalMilliseconds);
}
var warmMs = warmTimer.Elapsed.TotalMilliseconds;
var warmCpu = CpuMs() - warmCpuBefore;
var warmAllocated = GC.GetTotalAllocatedBytes(precise: true) - warmAllocatedBefore;
latencies.Sort();
double Percentile(double fraction) => latencies[Math.Clamp((int)Math.Ceiling(latencies.Count * fraction) - 1, 0, latencies.Count - 1)];

var report = new
{
    schemaVersion = 1,
    runtime = Environment.Version.ToString(),
    count,
    datasetVersion = version,
    catalogueHash = catalogHash,
    queryCount = corpus.Count,
    resultHash,
    cold = new
    {
        loadMs,
        cpuMs,
        allocatedBytes = allocated,
        heapBeforeBytes = beforeHeap,
        heapAfterCollectionBytes = retainedHeap,
        retainedHeapDeltaBytes = retainedHeap - beforeHeap,
        workingSetBeforeCollectionBytes = uncollectedWorkingSet,
        workingSetAfterCollectionBytes = collectedWorkingSet
    },
    warm = new
    {
        elapsedMs = warmMs,
        cpuMs = warmCpu,
        operations = latencies.Count,
        operationsPerSecond = latencies.Count / (warmMs / 1000),
        latencyP50Ms = Percentile(0.5),
        latencyP95Ms = Percentile(0.95),
        latencyP99Ms = Percentile(0.99),
        allocatedBytes = warmAllocated,
        resultCount
    }
};
await File.WriteAllTextAsync(args[1], JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }));
Console.WriteLine(string.Create(CultureInfo.InvariantCulture,
    $"Catalogue {count}: load {loadMs:F1} ms; retained heap {(retainedHeap - beforeHeap) / 1048576.0:F1} MiB; warm searches {report.warm.operationsPerSecond:F0}/s."));

internal sealed record Query(string Text, string? LocationId, int Limit);
