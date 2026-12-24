using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using Riffbook.Api.Data;

namespace Riffbook.Api.Library;

/// <summary>What reading a file found. Either <see cref="Error"/> is set, or the rest is.</summary>
public sealed record TabReading
{
    /// <summary>Why the file was refused, worded for the person who uploaded it.</summary>
    public string? Error { get; init; }

    public TabFormat Format { get; init; }
    public string Title { get; init; } = "";
    public string Artist { get; init; } = "";
    public string Instruments { get; init; } = "";
    public string Tunings { get; init; } = "";

    /// <summary>The score exported again as GP7, only when the file had embedded audio.</summary>
    public byte[]? WithoutAudio { get; init; }
}

/// <summary>
/// Reads uploaded files in a separate process with a time and memory limit. A few bytes of
/// alphaTex can ask for a billion notes, and .NET can neither stop such a parse nor survive
/// running out of memory or stack, so a hostile file must not be parsed inside the API.
/// </summary>
public sealed class TabReader(IConfiguration configuration, ILogger<TabReader> logger)
{
    public const string Command = "read-tab";

    private const string TooDemanding = "The file takes too much time or memory to read.";
    private const long HeapLimitBytes = 256 * 1024 * 1024;

    // The host has 512 MB of memory, so files are read one at a time.
    private readonly SemaphoreSlim oneAtATime = new(1);

    public async Task<TabReading> ReadAsync(string fileName, byte[] bytes, CancellationToken cancel)
    {
        await oneAtATime.WaitAsync(cancel);
        try
        {
            return await RunAsync(fileName, bytes, cancel);
        }
        finally
        {
            oneAtATime.Release();
        }
    }

    private async Task<TabReading> RunAsync(string fileName, byte[] bytes, CancellationToken cancel)
    {
        // Generous, because the free host gives the API a tenth of a processor.
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        limit.CancelAfter(TimeSpan.FromSeconds(configuration.GetValue("TabReadTimeoutSeconds", 30.0)));

        using var process = Process.Start(StartInfo(fileName))!;
        try
        {
            var output = ReadAllAsync(process.StandardOutput.BaseStream, limit.Token);
            try
            {
                await process.StandardInput.BaseStream.WriteAsync(bytes, limit.Token);
                process.StandardInput.Close();
            }
            catch (IOException)
            {
                // The reader ended early; its exit code tells the rest.
            }

            var json = await output;
            await process.WaitForExitAsync(limit.Token);
            if (process.ExitCode == 0)
            {
                return JsonSerializer.Deserialize<TabReading>(json)!;
            }

            logger.LogWarning("Reading an upload ended with exit code {ExitCode}", process.ExitCode);
            return new() { Error = TooDemanding };
        }
        catch (OperationCanceledException) when (!cancel.IsCancellationRequested)
        {
            logger.LogWarning("Reading an upload was stopped at the time limit");
            return new() { Error = TooDemanding };
        }
        finally
        {
            Kill(process);
        }
    }

    private static ProcessStartInfo StartInfo(string fileName)
    {
        // <dotnet>/shared/Microsoft.NETCore.App/<version>/ holds the running runtime.
        var dotnet = Path.GetFullPath(Path.Combine(RuntimeEnvironment.GetRuntimeDirectory(), "../../../dotnet"));
        var start = new ProcessStartInfo(dotnet, [typeof(TabReader).Assembly.Location, Command, fileName])
        {
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
        };

        // Starts from nothing, so the reader never holds the API's secrets.
        start.Environment.Clear();
        start.Environment["DOTNET_GCHeapHardLimit"] = HeapLimitBytes.ToString("x");
        start.Environment["DOTNET_gcServer"] = "0";
        start.Environment["DOTNET_EnableDiagnostics"] = "0";
        start.Environment["DOTNET_SYSTEM_GLOBALIZATION_INVARIANT"] = "1";
        return start;
    }

    private static async Task<byte[]> ReadAllAsync(Stream stream, CancellationToken cancel)
    {
        using var copy = new MemoryStream();
        await stream.CopyToAsync(copy, cancel);
        return copy.ToArray();
    }

    private static void Kill(Process process)
    {
        try
        {
            process.Kill();
        }
        catch (Exception error) when (error is InvalidOperationException or Win32Exception)
        {
            // It has already ended.
        }
    }
}
