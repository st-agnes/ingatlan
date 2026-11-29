using System.Diagnostics;
using System.Text.Json;
using DiagnosticsProcess = System.Diagnostics.Process;

namespace Otthonra.Api;

/// <summary>Opt-in process-start timings. Records contain fixed phase names and counters, never application inputs.</summary>
public sealed class StartupDiagnostics
{
    public const string EnvironmentVariable = "OTTHONRA_STARTUP_DIAGNOSTICS";
    public const string DiagnosticName = "otthonra-startup-v1";
    private static readonly HashSet<string> KnownPhases = new(StringComparer.Ordinal)
    {
        "process.main-enter", "host.create-builder", "host.configure-services", "host.build", "host.map-endpoints",
        "host.starting", "host.started", "host.stopping", "host.stopped", "database.initialize",
        "database.deployment-check", "database.ensure-created", "database.matching-schema", "database.schema-upgrade", "database.neighborhoods",
        "database.matching-geography", "database.streets", "database.test-fixtures", "database.demo-seed",
        "database.notifications", "catalog.streets.load", "catalog.streets.parse", "catalog.streets.index",
        "catalog.streets.sort", "request.health", "request.login", "request.other"
    };

    // Evaluate only this explicit opt-in, before WebApplication creates the host.
    // A deployment or application configuration object is never serialized here.
    public static StartupDiagnostics Process { get; } = new(string.Equals(
        Environment.GetEnvironmentVariable(EnvironmentVariable), "true", StringComparison.OrdinalIgnoreCase));

    private readonly TextWriter writer;
    private readonly object gate = new();
    private readonly long origin = Stopwatch.GetTimestamp();
    private readonly string runId;
    public bool Enabled { get; }

    public StartupDiagnostics(bool enabled, TextWriter? writer = null, string? runId = null)
    {
        Enabled = enabled;
        this.writer = writer ?? Console.Out;
        if (runId is not null && !Guid.TryParseExact(runId, "N", out _))
            throw new ArgumentException("A diagnostic run ID must be a GUID in N format.", nameof(runId));
        this.runId = runId ?? Guid.NewGuid().ToString("N");
    }

    public static bool IsKnownPhase(string phase) => KnownPhases.Contains(phase);

    public void Mark(string phase)
    {
        if (!Enabled) return;
        ValidatePhase(phase);
        Write(phase, "mark", null, null, null);
    }

    public PhaseMeasurement BeginPhase(string phase)
    {
        if (!Enabled) return PhaseMeasurement.Disabled;
        ValidatePhase(phase);
        var measurement = new PhaseMeasurement(this, phase, Stopwatch.GetTimestamp(), CpuMilliseconds());
        Write(phase, "start", null, null, null);
        return measurement;
    }

    public T Measure<T>(string phase, Func<T> operation)
    {
        if (!Enabled) return operation();
        using var measurement = BeginPhase(phase);
        try
        {
            var result = operation();
            measurement.Complete();
            return result;
        }
        catch (Exception error) { measurement.Fail(error); throw; }
    }

    public void Measure(string phase, Action operation) => Measure(phase, () => { operation(); return true; });

    public async Task MeasureAsync(string phase, Func<Task> operation)
    {
        if (!Enabled) { await operation(); return; }
        using var measurement = BeginPhase(phase);
        try { await operation(); measurement.Complete(); }
        catch (Exception error) { measurement.Fail(error); throw; }
    }

    public async Task<T> MeasureAsync<T>(string phase, Func<Task<T>> operation)
    {
        if (!Enabled) return await operation();
        using var measurement = BeginPhase(phase);
        try { var result = await operation(); measurement.Complete(); return result; }
        catch (Exception error) { measurement.Fail(error); throw; }
    }

    private static void ValidatePhase(string phase)
    {
        if (!IsKnownPhase(phase)) throw new ArgumentException("Unknown startup diagnostic phase.", nameof(phase));
    }

    private static double? CpuMilliseconds()
    {
        try { using var process = DiagnosticsProcess.GetCurrentProcess(); return process.TotalProcessorTime.TotalMilliseconds; }
        catch (Exception error) when (error is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException) { return null; }
    }

    private void Write(string phase, string state, long? began, double? cpuBegan, string? errorType)
    {
        // Diagnostics must not change an initializer's outcome if stdout or a
        // platform counter becomes unavailable. Do not emit the logging error,
        // an initializer exception message, stack trace, SQL or configuration.
        try
        {
            double? cpu = null;
            long? workingSet = null;
            try
            {
                using var process = DiagnosticsProcess.GetCurrentProcess();
                workingSet = process.WorkingSet64;
                cpu = process.TotalProcessorTime.TotalMilliseconds;
            }
            catch (Exception error) when (error is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException) { }
            var record = new
            {
                severity = state == "failed" ? "ERROR" : "INFO",
                message = "Otthonra startup diagnostic",
                diagnostic = DiagnosticName,
                timestamp = DateTimeOffset.UtcNow.ToString("O"),
                runId,
                phase,
                @event = state,
                elapsedMs = Stopwatch.GetElapsedTime(origin).TotalMilliseconds,
                durationMs = began.HasValue ? (double?)Stopwatch.GetElapsedTime(began.Value).TotalMilliseconds : null,
                cpuDurationMs = cpu.HasValue && cpuBegan.HasValue ? (double?)Math.Max(0, cpu.Value - cpuBegan.Value) : null,
                cpuTotalMs = cpu,
                memoryWorkingSetBytes = workingSet,
                managedMemoryBytes = GC.GetTotalMemory(forceFullCollection: false),
                allocatedBytes = GC.GetTotalAllocatedBytes(precise: false),
                gen0Collections = GC.CollectionCount(0),
                gen1Collections = GC.CollectionCount(1),
                gen2Collections = GC.CollectionCount(2),
                errorType
            };
            var line = JsonSerializer.Serialize(record);
            lock (gate) writer.WriteLine(line);
        }
        catch (Exception error) when (error is not OutOfMemoryException) { }
    }

    public sealed class PhaseMeasurement : IDisposable
    {
        internal static readonly PhaseMeasurement Disabled = new();
        private readonly StartupDiagnostics? owner;
        private readonly string phase = "";
        private readonly long began;
        private readonly double? cpuBegan;
        private int closed;
        private PhaseMeasurement() { }
        internal PhaseMeasurement(StartupDiagnostics owner, string phase, long began, double? cpuBegan)
        { this.owner = owner; this.phase = phase; this.began = began; this.cpuBegan = cpuBegan; }

        public void Complete() => Close("end", null);
        public void Fail(Exception error) => Close("failed", error.GetType().Name);
        private void Close(string state, string? errorType)
        {
            if (owner is null || Interlocked.Exchange(ref closed, 1) != 0) return;
            owner.Write(phase, state, began, cpuBegan, errorType);
        }

        // A scope abandoned by an exception is not a successful phase. An
        // enclosing Measure records the exception type while preserving it.
        public void Dispose() => Close("failed", null);
    }
}
