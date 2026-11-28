using System.Globalization;
using System.Text;
using System.Text.Json;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class StartupDiagnosticsTests
{
    private const string RunId = "a41ed566222b46c8ac4192f050994aba";
    private const string PrivateMessage = "Password=never-log-this; address=private-address; token=private-token";

    private static JsonElement[] Records(StringWriter writer) => writer.ToString()
        .Split('\n', StringSplitOptions.RemoveEmptyEntries)
        .Select(line => JsonDocument.Parse(line).RootElement.Clone()).ToArray();

    [Fact]
    public async Task DisabledDiagnosticsExecuteOperationsWithoutWritingOrTakingOverFailures()
    {
        var writer = new StringWriter(CultureInfo.InvariantCulture);
        var diagnostics = new StartupDiagnostics(false, writer, RunId);
        var calls = 0;
        diagnostics.Mark("not-an-enabled-phase");
        diagnostics.Measure("not-an-enabled-phase", () => calls++);
        Assert.Equal(17, diagnostics.Measure("not-an-enabled-phase", () => 17));
        await diagnostics.MeasureAsync("not-an-enabled-phase", () => { calls++; return Task.CompletedTask; });
        Assert.Equal(29, await diagnostics.MeasureAsync("not-an-enabled-phase", () => Task.FromResult(29)));
        using (diagnostics.BeginPhase("not-an-enabled-phase")) calls++;
        Assert.Equal(3, calls);
        Assert.Empty(writer.ToString());
        Assert.False(diagnostics.Enabled);
    }

    [Fact]
    public void SuccessfulOperationHasCorrelatedSingleLineStartAndEndAndUsefulNonnegativeCounters()
    {
        var writer = new StringWriter(CultureInfo.InvariantCulture);
        var diagnostics = new StartupDiagnostics(true, writer, RunId);
        Assert.Equal(41, diagnostics.Measure("database.streets", () => 41));
        var records = Records(writer);
        Assert.Equal(2, records.Length);
        Assert.Equal("start", records[0].GetProperty("event").GetString());
        Assert.Equal("end", records[1].GetProperty("event").GetString());
        foreach (var record in records)
        {
            Assert.Equal(StartupDiagnostics.DiagnosticName, record.GetProperty("diagnostic").GetString());
            Assert.Equal(RunId, record.GetProperty("runId").GetString());
            Assert.Equal("database.streets", record.GetProperty("phase").GetString());
            Assert.Equal("INFO", record.GetProperty("severity").GetString());
            Assert.True(DateTimeOffset.TryParse(record.GetProperty("timestamp").GetString(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var timestamp));
            Assert.Equal(TimeSpan.Zero, timestamp.Offset);
            foreach (var key in new[] { "elapsedMs", "managedMemoryBytes", "allocatedBytes", "gen0Collections", "gen1Collections", "gen2Collections" })
                Assert.True(record.GetProperty(key).GetDouble() >= 0, key);
        }
        Assert.Equal(JsonValueKind.Null, records[0].GetProperty("durationMs").ValueKind);
        Assert.True(records[1].GetProperty("durationMs").GetDouble() >= 0);
        Assert.True(records[1].GetProperty("elapsedMs").GetDouble() >= records[0].GetProperty("elapsedMs").GetDouble());
        var cpu = records[1].GetProperty("cpuDurationMs");
        Assert.True(cpu.ValueKind == JsonValueKind.Null || cpu.GetDouble() >= 0);
    }

    [Fact]
    public void OriginalSynchronousExceptionIsPreservedAndItsPrivateMessageNeverEntersLogs()
    {
        var writer = new StringWriter(CultureInfo.InvariantCulture);
        var diagnostics = new StartupDiagnostics(true, writer, RunId);
        var expected = new InvalidOperationException(PrivateMessage);
        Action operation = () => throw expected;
        var actual = Assert.Throws<InvalidOperationException>(() => diagnostics.Measure("database.schema-upgrade", operation));
        Assert.Same(expected, actual);
        var records = Records(writer);
        Assert.Equal(new[] { "start", "failed" }, records.Select(record => record.GetProperty("event").GetString()).ToArray());
        Assert.Equal("ERROR", records[1].GetProperty("severity").GetString());
        Assert.Equal(nameof(InvalidOperationException), records[1].GetProperty("errorType").GetString());
        Assert.DoesNotContain(PrivateMessage, writer.ToString());
        Assert.DoesNotContain("never-log-this", writer.ToString());
        Assert.DoesNotContain("private-address", writer.ToString());
        Assert.DoesNotContain("private-token", writer.ToString());
    }

    [Fact]
    public async Task AsyncOperationsKeepTheirValueAndOriginalException()
    {
        var writer = new StringWriter(CultureInfo.InvariantCulture);
        var diagnostics = new StartupDiagnostics(true, writer, RunId);
        Assert.Equal(42, await diagnostics.MeasureAsync("database.neighborhoods", () => Task.FromResult(42)));
        var expected = new InvalidOperationException(PrivateMessage);
        var actual = await Assert.ThrowsAsync<InvalidOperationException>(() => diagnostics.MeasureAsync("database.matching-geography", () => Task.FromException(expected)));
        Assert.Same(expected, actual);
        Assert.Equal(new[] { "start", "end", "start", "failed" }, Records(writer).Select(record => record.GetProperty("event").GetString()).ToArray());
        Assert.DoesNotContain(PrivateMessage, writer.ToString());
    }

    [Fact]
    public async Task CancellationRemainsCancellationAndDoesNotBecomeSuccessfulTiming()
    {
        var writer = new StringWriter(CultureInfo.InvariantCulture);
        var diagnostics = new StartupDiagnostics(true, writer, RunId);
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        var expected = new OperationCanceledException(PrivateMessage, cancellation.Token);
        var actual = await Assert.ThrowsAsync<OperationCanceledException>(() => diagnostics.MeasureAsync("database.notifications", () => Task.FromException(expected)));
        Assert.Same(expected, actual);
        Assert.Equal(cancellation.Token, actual.CancellationToken);
        Assert.Equal("failed", Records(writer).Last().GetProperty("event").GetString());
        Assert.DoesNotContain(PrivateMessage, writer.ToString());
    }

    [Fact]
    public async Task UnavailableOutputCannotChangeOperationResultsOrExceptions()
    {
        var diagnostics = new StartupDiagnostics(true, new UnavailableWriter(), RunId);
        diagnostics.Mark("process.main-enter");
        Assert.Equal(3, diagnostics.Measure("host.create-builder", () => 3));
        Assert.Equal(4, await diagnostics.MeasureAsync("database.streets", () => Task.FromResult(4)));
        var expected = new InvalidOperationException(PrivateMessage);
        Action operation = () => throw expected;
        Assert.Same(expected, Assert.Throws<InvalidOperationException>(() => diagnostics.Measure("host.build", operation)));
    }

    [Fact]
    public void PhaseScopesEmitOneTerminalRecordAndAbandonedScopeIsNotSuccessful()
    {
        var writer = new StringWriter(CultureInfo.InvariantCulture);
        var diagnostics = new StartupDiagnostics(true, writer, RunId);
        using (var phase = diagnostics.BeginPhase("catalog.streets.parse")) { phase.Complete(); phase.Complete(); }
        using (diagnostics.BeginPhase("catalog.streets.index")) { }
        var records = Records(writer);
        Assert.Equal(new[] { "start", "end", "start", "failed" }, records.Select(record => record.GetProperty("event").GetString()).ToArray());
    }

    [Fact]
    public void LifecycleMarkersAndNestedPhasesShareOneProcessRunWithoutLeakingDynamicLabels()
    {
        var writer = new StringWriter(CultureInfo.InvariantCulture);
        var diagnostics = new StartupDiagnostics(true, writer, RunId);
        diagnostics.Mark("process.main-enter");
        diagnostics.Measure("database.initialize", () => diagnostics.Measure("database.streets", () => { }));
        diagnostics.Mark("host.started");
        Assert.All(Records(writer), record => Assert.Equal(RunId, record.GetProperty("runId").GetString()));
        Assert.Equal("mark", Records(writer).Last().GetProperty("event").GetString());
        Assert.Throws<ArgumentException>(() => diagnostics.Mark(PrivateMessage));
        Assert.Throws<ArgumentException>(() => diagnostics.BeginPhase("database.street:private-address"));
        Assert.Throws<ArgumentException>(() => new StartupDiagnostics(true, writer, PrivateMessage));
        Assert.DoesNotContain(PrivateMessage, writer.ToString());
        Assert.True(StartupDiagnostics.IsKnownPhase("catalog.streets.sort"));
        Assert.False(StartupDiagnostics.IsKnownPhase(PrivateMessage));
    }

    private sealed class UnavailableWriter : TextWriter
    {
        public override Encoding Encoding => System.Text.Encoding.UTF8;
        public override void WriteLine(string? value) => throw new IOException("Private stdout failure");
    }
}
