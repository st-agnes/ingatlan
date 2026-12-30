using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Otthonra.Api;

namespace Otthonra.Benchmarks;

/// <summary>Fresh-process measurements of the production catalogue, without starting the API or touching a database.</summary>
internal static class Program
{
    private const int QueryRepetitions = 5;
    private static readonly QuerySpec[] Queries =
    [
        new("debrecen-hatvan", "Hatvan", "city:Debrecen"),
        new("budapest-v-nador", "Nádor", "district:Budapest:5"),
        new("szeged-kossuth", "Kossuth", "city:Szeged"),
        new("global-common-prefix", "K", null),
        new("global-common-name", "Kossuth", null),
        new("global-city-first", "Debrecen Hatvan", null),
        new("global-postcode-first", "4025 Hatvan", null),
        new("global-missing", "benchmarknemletezoutca94827", null)
    ];

    private static int Main(string[] args)
    {
        if (args.Length != 1 || args[0] != "catalog")
        {
            Console.Error.WriteLine("Usage: dotnet Otthonra.Benchmarks.dll catalog");
            return 2;
        }

        try
        {
            using var process = Process.GetCurrentProcess();
            // Stabilize measurement plumbing before taking the baseline. The catalogue has not been accessed yet.
            _ = Snapshot(process);
            _ = GC.GetTotalAllocatedBytes(precise: true);
            Collect();
            var beforeLoad = Snapshot(process);
            var allocatedBefore = GC.GetTotalAllocatedBytes(precise: true);
            var cpuBefore = process.TotalProcessorTime;
            var watch = Stopwatch.StartNew();
            var count = StreetCatalog.All.Count;
            var version = StreetCatalog.DatasetVersion;
            watch.Stop();
            process.Refresh();
            var loadCpuDurationMs = (process.TotalProcessorTime - cpuBefore).TotalMilliseconds;
            var allocatedBytesDelta = GC.GetTotalAllocatedBytes(precise: true) - allocatedBefore;
            var afterLoad = Snapshot(process);

            var collectionWatch = Stopwatch.StartNew();
            Collect();
            collectionWatch.Stop();
            var afterCollection = Snapshot(process);

            // These local calls are sanity/relative measurements, not an HTTP throughput or Cloud SQL latency test.
            var queryResults = Queries.Select(MeasureQuery).ToArray();
            var afterQueries = Snapshot(process);
            var report = new
            {
                schemaVersion = 1,
                mode = "catalog",
                implementation = "production-StreetCatalog",
                dataset = new { count, version },
                runtime = new
                {
                    framework = RuntimeInformation.FrameworkDescription,
                    architecture = RuntimeInformation.ProcessArchitecture.ToString(),
                    processorCount = Environment.ProcessorCount,
                    serverGc = System.Runtime.GCSettings.IsServerGC,
                    cgroupMemoryLimitBytes = ReadLimit("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"),
                    cgroupCpuLimit = ReadCpuLimit()
                },
                loadDurationMs = watch.Elapsed.TotalMilliseconds,
                loadCpuDurationMs,
                allocatedBytesDelta,
                forcedCollectionDurationMs = collectionWatch.Elapsed.TotalMilliseconds,
                memory = new { beforeLoad, afterLoad, afterCollection, afterQueries },
                queryRepetitions = QueryRepetitions,
                queryResults
            };
            Console.WriteLine(JsonSerializer.Serialize(report, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
            return 0;
        }
        catch (Exception error)
        {
            // This worker reads only public embedded catalogue data. No configuration, credentials or connection strings are read.
            Console.Error.WriteLine($"Catalogue measurement failed: {error.GetType().Name}: {error.Message}");
            return 1;
        }
    }

    private static QueryMeasurement MeasureQuery(QuerySpec query)
    {
        const int limit = 12;
        var warmup = StreetCatalog.Search(query.Text, limit, query.LocationId);
        var checksum = Checksum(warmup);
        var durations = new double[QueryRepetitions];
        var allocated = new long[QueryRepetitions];
        for (var index = 0; index < QueryRepetitions; index++)
        {
            var allocationBefore = GC.GetAllocatedBytesForCurrentThread();
            var started = Stopwatch.GetTimestamp();
            var results = StreetCatalog.Search(query.Text, limit, query.LocationId);
            var elapsed = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
            allocated[index] = GC.GetAllocatedBytesForCurrentThread() - allocationBefore;
            durations[index] = elapsed;
            if (results.Length > limit || Checksum(results) != checksum)
                throw new InvalidOperationException("The production street search returned unstable or unbounded results.");
        }
        return new(query.Name, query.Text, query.LocationId, limit, warmup.Length, checksum, durations, allocated);
    }

    private static string Checksum(IEnumerable<PostalStreet> results) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join("\n", results.Select(street => street.Id)))));

    private static void Collect()
    {
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Forced, blocking: true, compacting: false);
        GC.WaitForPendingFinalizers();
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Forced, blocking: true, compacting: false);
    }

    private static MemorySnapshot Snapshot(Process process)
    {
        process.Refresh();
        var info = GC.GetGCMemoryInfo();
        return new(process.WorkingSet64, process.PrivateMemorySize64, process.PeakWorkingSet64,
            GC.GetTotalMemory(forceFullCollection: false), info.HeapSizeBytes, info.FragmentedBytes,
            GC.CollectionCount(0), GC.CollectionCount(1), GC.CollectionCount(2),
            ReadProcKilobytes("VmRSS"), ReadProcKilobytes("VmHWM"),
            ReadNumber("/sys/fs/cgroup/memory.current", "/sys/fs/cgroup/memory/memory.usage_in_bytes"),
            ReadNumber("/sys/fs/cgroup/memory.peak", "/sys/fs/cgroup/memory/memory.max_usage_in_bytes"));
    }

    private static long? ReadProcKilobytes(string field)
    {
        try
        {
            var line = File.ReadLines("/proc/self/status").FirstOrDefault(value => value.StartsWith(field + ":", StringComparison.Ordinal));
            if (line is null) return null;
            var values = line[(field.Length + 1)..].Split(' ', StringSplitOptions.RemoveEmptyEntries);
            return values.Length == 2 && values[1] == "kB" && long.TryParse(values[0], CultureInfo.InvariantCulture, out var size)
                ? checked(size * 1024) : null;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or OverflowException) { return null; }
    }

    private static long? ReadNumber(params string[] paths)
    {
        foreach (var path in paths)
        {
            try
            {
                if (long.TryParse(File.ReadAllText(path).Trim(), CultureInfo.InvariantCulture, out var value) && value >= 0) return value;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        }
        return null;
    }

    private static long? ReadLimit(params string[] paths)
    {
        var value = ReadNumber(paths);
        return value is > 0 and < (1L << 60) ? value : null;
    }

    private static double? ReadCpuLimit()
    {
        try
        {
            var values = File.ReadAllText("/sys/fs/cgroup/cpu.max").Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (values.Length == 2 && double.TryParse(values[0], CultureInfo.InvariantCulture, out var quota)
                && double.TryParse(values[1], CultureInfo.InvariantCulture, out var period) && quota > 0 && period > 0)
                return quota / period;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        var v1Quota = ReadNumber("/sys/fs/cgroup/cpu/cpu.cfs_quota_us");
        var v1Period = ReadNumber("/sys/fs/cgroup/cpu/cpu.cfs_period_us");
        return v1Quota > 0 && v1Period > 0 ? (double)v1Quota.Value / v1Period.Value : null;
    }

    private sealed record QuerySpec(string Name, string Text, string? LocationId);
    private sealed record QueryMeasurement(string Name, string Query, string? LocationId, int Limit, int ResultCount,
        string ResultIdsSha256, double[] DurationSamplesMs, long[] AllocatedBytesSamples);
    private sealed record MemorySnapshot(long WorkingSetBytes, long PrivateMemoryBytes, long PeakWorkingSetBytes,
        long ManagedHeapBytes, long GcHeapSizeBytes, long FragmentedBytes, int Gen0Collections, int Gen1Collections,
        int Gen2Collections, long? LinuxRssBytes, long? LinuxPeakRssBytes, long? CgroupMemoryCurrentBytes,
        long? CgroupMemoryPeakBytes);
}
