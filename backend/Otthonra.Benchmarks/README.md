# Street catalogue measurement worker

This disposable console process references the actual API assembly and invokes its unchanged `StreetCatalog` implementation. It starts neither the API host nor a database connection and reads no application configuration or credentials.

```sh
dotnet publish backend/Otthonra.Benchmarks/Otthonra.Benchmarks.csproj -c Release -o .local/street-benchmark-worker
dotnet .local/street-benchmark-worker/Otthonra.Benchmarks.dll catalog > .local/street-catalog-measurement.json
```

Each invocation must be a fresh process. It writes one schema-versioned JSON document to stdout and returns a nonzero exit code on a failed measurement. Apply the desired CPU/memory limits to that process/container externally. The report includes the visible cgroup limits when available; a host-run result must not be described as a constrained-container result.

`loadDurationMs` measures the first access to the complete production catalogue and its indexes. It excludes the explicitly timed forced garbage collection. `allocatedBytesDelta` is cumulative allocation during that load, **not** retained memory. Snapshots separate the initial process, post-load transient state and retained state after a forced collection. Working set/RSS, private memory and managed heap are distinct measures and must not be added together. GC heap size/fragmentation describe the last completed collection; `managedHeapBytes` samples the current managed allocation estimate. Peak working set/RSS is the operating system's process lifetime high-water mark. Current and peak cgroup memory, when available, cover the container rather than just the process.

The fixed public query corpus includes town- and district-scoped searches, a broad single-character national prefix, a common national name, city/postcode-first searches and a missing result. One warm-up and five measured searches per query report raw timings, current-thread allocation samples and stable result-ID checksums. These are single-threaded in-process observations; HTTP concurrency, real API startup, database timing and Cloud Run behaviour are separate measurements.

No absolute performance threshold is encoded here. Compare repetitions on the same runner and limits, keep the raw artifacts, and distinguish a newly initialized database from restarting against an already initialized one.
