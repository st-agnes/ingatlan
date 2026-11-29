using System.Diagnostics;
using System.Net;
using MySqlConnector;

namespace Otthonra.Api;

/// <summary>A job-owned local proxy. Serving revisions continue to use their existing sidecar.</summary>
public sealed class DeploymentSqlProxy : IAsyncDisposable
{
    public const string Executable = "/usr/local/bin/cloud-sql-proxy";
    public const string ConnectionName = "ingatlan-513620:europe-west1:otthonra-mysql-dev";
    private readonly Process process;
    private readonly Task stdout, stderr;
    private DeploymentSqlProxy(Process process)
    {
        this.process = process;
        stdout = Drain(process.StandardOutput); stderr = Drain(process.StandardError);
    }

    public static string[] Arguments(IConfiguration configuration, string connectionString)
    {
        MySqlConnectionStringBuilder sql;
        try { sql = new(connectionString); }
        catch (ArgumentException) { throw new InvalidOperationException("The initialization proxy requires a valid local SQL connection."); }
        if (configuration["Database:SqlConnectionName"] != ConnectionName || sql.Server != "127.0.0.1" || sql.Port != 3306
            || sql.ConnectionProtocol != MySqlConnectionProtocol.Sockets)
            throw new InvalidOperationException("The initialization proxy is restricted to the named TEST database over loopback TCP.");
        return ["--address=127.0.0.1", "--port=3306", "--structured-logs", "--health-check", "--http-address=127.0.0.1", "--http-port=9090", "--lazy-refresh", ConnectionName];
    }

    public static async Task<DeploymentSqlProxy?> StartAsync(IConfiguration configuration, string connectionString, CancellationToken cancellationToken = default)
    {
        if (!configuration.GetValue<bool>("Database:StartSqlProxy")) return null;
        var arguments = Arguments(configuration, connectionString);
        var start = new ProcessStartInfo(Executable) { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true };
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        Process child;
        try { child = Process.Start(start) ?? throw new InvalidOperationException(); }
        catch { throw new InvalidOperationException("The initialization SQL proxy could not start."); }
        var proxy = new DeploymentSqlProxy(child);
        try
        {
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            deadline.CancelAfter(TimeSpan.FromSeconds(30));
            using var client = new HttpClient(new SocketsHttpHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(1) };
            while (true)
            {
                deadline.Token.ThrowIfCancellationRequested();
                if (child.HasExited) throw new InvalidOperationException("The initialization SQL proxy exited before it became ready.");
                try
                {
                    using var response = await client.GetAsync("http://127.0.0.1:9090/readiness", HttpCompletionOption.ResponseHeadersRead, deadline.Token);
                    if (response.StatusCode == HttpStatusCode.OK) return proxy;
                }
                catch (HttpRequestException) { }
                catch (OperationCanceledException) when (!deadline.IsCancellationRequested) { }
                await Task.Delay(250, deadline.Token);
            }
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            await proxy.DisposeAsync();
            throw new InvalidOperationException("The initialization SQL proxy did not become ready within 30 seconds.");
        }
        catch
        {
            await proxy.DisposeAsync(); throw;
        }
    }

    private static async Task Drain(StreamReader stream)
    {
        // Do not retain/log raw child output or allow its pipe to block the proxy.
        var buffer = new char[4096];
        try { while (await stream.ReadAsync(buffer.AsMemory()) > 0) { } }
        catch (IOException) { }
        catch (ObjectDisposedException) { }
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            if (!process.HasExited) process.Kill(entireProcessTree: true);
            await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(5));
            await Task.WhenAll(stdout, stderr).WaitAsync(TimeSpan.FromSeconds(2));
        }
        catch (InvalidOperationException) { }
        catch (TimeoutException) { }
        finally { process.Dispose(); }
    }
}
