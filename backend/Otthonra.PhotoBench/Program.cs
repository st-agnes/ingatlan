using System.Diagnostics;
using System.Globalization;
using System.Runtime;
using System.Runtime.InteropServices;
using System.Text.Json;
using Otthonra.Api;
using SkiaSharp;

return await PhotoBench.RunAsync(args);

// Fixture creation and measurement deliberately run in different processes.
// In particular, creating the legal 40 MP PNG must not inflate measurement RSS.
internal static class PhotoBench
{
    private const string DefaultFont = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
    private const string Usage = "Otthonra.PhotoBench --generate DIR [--font FILE] | --input FILE --mode baseline|ocr [--iterations 5] [--warm-catalog] [--collect-before] [--collect-after]";
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = false };

    public static async Task<int> RunAsync(string[] arguments)
    {
        if (arguments.Length == 1 && arguments[0] is "--help" or "-h")
        {
            Console.WriteLine(Usage);
            return 0;
        }

        Options options;
        try { options = Parse(arguments); }
        catch (ArgumentException)
        {
            Console.Error.WriteLine(Usage);
            return 2;
        }

        try
        {
            if (options.GenerateDirectory is not null)
                Generate(options.GenerateDirectory, options.FontFile);
            else
                await MeasureAsync(options);
            return 0;
        }
        catch (Exception error)
        {
            // Exception messages, image contents and recognized OCR strings are
            // intentionally absent, including when a user supplies their own file.
            Console.WriteLine(JsonSerializer.Serialize(new
            {
                schemaVersion = 1,
                status = "failed",
                operation = options.GenerateDirectory is null ? "measure" : "generate",
                mode = options.GenerateDirectory is null ? options.Mode : null,
                fixture = options.InputFile is null ? null : Path.GetFileName(options.InputFile),
                errorType = error.GetType().Name,
                apiStatus = (error as ApiException)?.Status
            }, JsonOptions));
            return 1;
        }
    }

    private static Options Parse(string[] arguments)
    {
        string? generate = null, input = null;
        var mode = "ocr";
        var iterations = 5;
        var font = DefaultFont;
        var warmCatalog = false;
        var collectBefore = false;
        var collectAfter = false;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        for (var index = 0; index < arguments.Length; index++)
        {
            var argument = arguments[index];
            if (!seen.Add(argument)) throw new ArgumentException();
            string Value()
            {
                if (++index >= arguments.Length || arguments[index].StartsWith("--", StringComparison.Ordinal))
                    throw new ArgumentException();
                return arguments[index];
            }
            switch (argument)
            {
                case "--generate": generate = Value(); break;
                case "--input": input = Value(); break;
                case "--mode": mode = Value(); break;
                case "--iterations":
                    if (!int.TryParse(Value(), NumberStyles.None, CultureInfo.InvariantCulture, out iterations)
                        || iterations is < 1 or > 100) throw new ArgumentException();
                    break;
                case "--font": font = Value(); break;
                case "--warm-catalog": warmCatalog = true; break;
                case "--collect-before": collectBefore = true; break;
                case "--collect-after": collectAfter = true; break;
                default: throw new ArgumentException();
            }
        }
        if ((generate is null) == (input is null) || mode is not ("baseline" or "ocr"))
            throw new ArgumentException();
        if (generate is not null && seen.Overlaps(["--input", "--mode", "--iterations", "--warm-catalog", "--collect-before", "--collect-after"]))
            throw new ArgumentException();
        if (input is not null && seen.Contains("--font")) throw new ArgumentException();
        return new Options(generate, input, mode, iterations, warmCatalog, font, collectBefore, collectAfter);
    }

    private static async Task MeasureAsync(Options options)
    {
        var processTimer = Stopwatch.StartNew();
        using var process = Process.GetCurrentProcess();
        var cgroup = FindCgroup();
        var entryMemory = Snapshot(process, cgroup);
        // Read a previously generated fixture: no large bitmap is created here.
        var file = new FileInfo(options.InputFile!);
        if (file.Length is <= 0 or > PropertyImageProcessor.MaximumFileBytes)
            throw new ArgumentException();
        var encoded = await File.ReadAllBytesAsync(file.FullName);
        var input = DescribeInput(encoded);

        double? catalogLoadMs = null;
        if (options.WarmCatalog)
        {
            var began = Stopwatch.GetTimestamp();
            if (StreetCatalog.Get("street:aae22ff8e2d0fa698c0291dc") is null)
                throw new InvalidOperationException();
            catalogLoadMs = Stopwatch.GetElapsedTime(began).TotalMilliseconds;
        }
        if (options.CollectBefore) Collect();

        var processor = options.Mode == "baseline"
            ? new PropertyImageProcessor(new NoOpPhotoContactRedactor())
            : new PropertyImageProcessor();
        var before = Snapshot(process, cgroup);
        var observations = new List<Iteration>(options.Iterations);
        for (var index = 0; index < options.Iterations; index++)
            observations.Add(await MeasureIterationAsync(processor, encoded, index, process));
        var after = Snapshot(process, cgroup);
        // No collection occurs between iterations. This optional final collection
        // has its own metric and is outside all latency/CPU/allocation samples.
        MemorySnapshot? afterCollection = null;
        if (options.CollectAfter)
        {
            Collect();
            afterCollection = Snapshot(process, cgroup);
        }

        var warm = observations.Skip(1).Select(value => value.ElapsedMs).Order().ToArray();
        var ocr = DescribeOcr(options.Mode == "ocr");
        var runtime = new
        {
            framework = RuntimeInformation.FrameworkDescription,
            version = Environment.Version.ToString(),
            os = RuntimeInformation.OSDescription,
            processArchitecture = RuntimeInformation.ProcessArchitecture.ToString(),
            osArchitecture = RuntimeInformation.OSArchitecture.ToString(),
            logicalProcessorCount = Environment.ProcessorCount,
            is64BitProcess = Environment.Is64BitProcess,
            serverGc = GCSettings.IsServerGC,
            gcLatencyMode = GCSettings.LatencyMode.ToString(),
            gcAvailableMemoryBytes = GC.GetGCMemoryInfo().TotalAvailableMemoryBytes,
            skiaSharpVersion = typeof(SKBitmap).Assembly.GetName().Version?.ToString(),
            apiVersion = typeof(PropertyImageProcessor).Assembly.GetName().Version?.ToString(),
            ompThreadLimit = Environment.GetEnvironmentVariable("OMP_THREAD_LIMIT"),
            ompNumThreads = Environment.GetEnvironmentVariable("OMP_NUM_THREADS"),
            dotnetProcessorCount = Environment.GetEnvironmentVariable("DOTNET_PROCESSOR_COUNT")
        };
        ThreadPool.GetMinThreads(out var minWorkers, out var minIo);
        ThreadPool.GetMaxThreads(out var maxWorkers, out var maxIo);
        ThreadPool.GetAvailableThreads(out var availableWorkers, out var availableIo);
        var final = Snapshot(process, cgroup);
        Console.WriteLine(JsonSerializer.Serialize(new
        {
            schemaVersion = 1,
            status = "ok",
            benchmark = "property-photo-contact-redaction",
            mode = options.Mode,
            fixture = file.Name,
            iterations = options.Iterations,
            scope = new
            {
                includes = "PropertyImageProcessor: decode, orientation, fingerprint, optional native OCR/blur, gallery WebP, thumbnail WebP and preview JPEG",
                excludes = "HTTP, web host, database, object storage and complete live API resident memory",
                firstCall = "Fresh-process first processor call; input read/dimension inspection and optional catalogue preload occur before this timer",
                processPeak = "Actual high-water mark spanning process startup, input preparation, optional catalogue load and processing; fixtures were generated separately",
                forcedGcBetweenIterations = false,
                collectedBefore = options.CollectBefore,
                collectedAfter = options.CollectAfter
            },
            input,
            catalog = new { warmed = options.WarmCatalog, loadMs = catalogLoadMs, count = options.WarmCatalog ? StreetCatalog.ExpectedCount : (int?)null },
            runtime,
            ocr,
            process = new
            {
                id = Environment.ProcessId,
                observedWallMs = processTimer.Elapsed.TotalMilliseconds,
                entryThreadCount = entryMemory.ThreadCount,
                beforeThreadCount = before.ThreadCount,
                afterThreadCount = after.ThreadCount,
                finalThreadCount = final.ThreadCount,
                threadPool = new { minWorkers, minIo, maxWorkers, maxIo, availableWorkers, availableIo }
            },
            timing = new
            {
                firstColdLatencyMs = observations[0].ElapsedMs,
                warmSamples = warm.Length,
                warmMedianMs = Median(warm),
                warmP95Ms = Percentile(warm, .95),
                warmP95Method = "nearest-rank over iterations after the first",
                totalProcessingCpuMs = observations.Sum(value => value.CpuMs),
                firstProcessingCpuMs = observations[0].CpuMs,
                warmProcessingCpuMs = observations.Skip(1).Sum(value => value.CpuMs)
            },
            memory = new
            {
                entry = entryMemory,
                before,
                after,
                afterCollection,
                actualProcessPeakWorkingSet64Bytes = final.ProcessPeakWorkingSet64Bytes,
                linuxVmHwmBytes = final.LinuxVmHwmBytes,
                cgroupMemoryPeakBytes = final.CgroupMemoryPeakBytes,
                managedProcessingAllocatedBytes = observations.Sum(value => value.ManagedAllocatedBytes),
                cgroupVersion = cgroup.Version,
                cgroupMemoryLimit = ReadText(cgroup.Limit),
                cgroupCpuLimit = ReadText(cgroup.CpuLimit),
                cgroupCpuPeriod = ReadText(cgroup.CpuPeriod)
            },
            samples = observations
        }, JsonOptions));
        GC.KeepAlive(encoded);
    }

    private static async Task<Iteration> MeasureIterationAsync(PropertyImageProcessor processor, byte[] encoded, int index, Process process)
    {
        using var stream = new MemoryStream(encoded, writable: false);
        process.Refresh();
        var rssBefore = process.WorkingSet64;
        var gen0 = GC.CollectionCount(0);
        var gen1 = GC.CollectionCount(1);
        var gen2 = GC.CollectionCount(2);
        var allocatedBefore = GC.GetTotalAllocatedBytes(precise: true);
        var cpuBefore = process.TotalProcessorTime.TotalMilliseconds;
        var began = Stopwatch.GetTimestamp();
        var result = await processor.ProcessAsync(stream);
        var elapsed = Stopwatch.GetElapsedTime(began).TotalMilliseconds;
        var allocated = GC.GetTotalAllocatedBytes(precise: true) - allocatedBefore;
        process.Refresh();
        var cpu = process.TotalProcessorTime.TotalMilliseconds - cpuBefore;
        var observation = new Iteration(index + 1, elapsed, cpu, allocated, rssBefore, process.WorkingSet64,
            GC.CollectionCount(0) - gen0, GC.CollectionCount(1) - gen1, GC.CollectionCount(2) - gen2,
            result.Width, result.Height, result.Gallery.Length, result.Thumbnail.Length, result.Preview.Length);
        GC.KeepAlive(result);
        return observation;
    }

    private static object DescribeInput(byte[] encoded)
    {
        using var data = SKData.CreateCopy(encoded);
        using var codec = SKCodec.Create(data) ?? throw new ArgumentException();
        return new
        {
            bytes = encoded.Length,
            width = codec.Info.Width,
            height = codec.Info.Height,
            pixels = (long)codec.Info.Width * codec.Info.Height,
            format = codec.EncodedFormat.ToString(),
            encodedOrigin = codec.EncodedOrigin.ToString(),
            frameCount = codec.FrameCount
        };
    }

    private static object DescribeOcr(bool enabled)
    {
        var dataPath = Environment.GetEnvironmentVariable("TESSDATA_PREFIX");
        if (string.IsNullOrWhiteSpace(dataPath)) dataPath = "/usr/share/tesseract-ocr/5/tessdata";
        var model = new FileInfo(Path.Combine(dataPath, "eng.traineddata"));
        // Inspect metadata only: do not load a native library or construct an OCR
        // engine in baseline mode or before the first timed OCR call.
        return new
        {
            enabled,
            implementation = enabled ? nameof(TesseractPhotoContactRedactor) : nameof(NoOpPhotoContactRedactor),
            nativeLibrary = "libtesseract.so.5",
            nativeLibraryLoaded = LoadedNativeFiles("libtesseract"),
            leptonicaLoaded = LoadedNativeFiles("liblept"),
            modelFile = model.Name,
            modelBytes = model.Exists ? model.Length : (long?)null,
            tessdataPrefix = dataPath,
            language = "eng",
            engineMode = "LSTM only (OEM 1)",
            pageSegmentationMode = "sparse text (PSM 11)",
            recognitionDeadlineMs = 4000,
            dictionaryLoading = false,
            adaptiveLearning = false,
            packages = InstalledPackages(["libtesseract5", "liblept5", "tesseract-ocr-eng"])
        };
    }

    private static string[] LoadedNativeFiles(string prefix)
    {
        try
        {
            return File.ReadLines("/proc/self/maps")
                .Select(line => line.LastIndexOf('/') is var start && start >= 0 ? line[(start + 1)..] : "")
                .Where(name => name.StartsWith(prefix, StringComparison.Ordinal))
                .Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        }
        catch (IOException) { return []; }
        catch (UnauthorizedAccessException) { return []; }
    }

    private static Dictionary<string, string> InstalledPackages(string[] names)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        try
        {
            string? package = null;
            foreach (var line in File.ReadLines("/var/lib/dpkg/status"))
            {
                if (line.Length == 0) package = null;
                else if (line.StartsWith("Package: ", StringComparison.Ordinal)) package = line[9..];
                else if (package is not null && names.Contains(package, StringComparer.Ordinal)
                    && line.StartsWith("Version: ", StringComparison.Ordinal)) result[package] = line[9..];
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        return result;
    }

    private static MemorySnapshot Snapshot(Process process, CgroupPaths cgroup)
    {
        process.Refresh();
        return new MemorySnapshot(process.WorkingSet64, process.PeakWorkingSet64, LinuxHighWaterMark(),
            GC.GetTotalMemory(forceFullCollection: false), GC.GetTotalAllocatedBytes(precise: true), process.Threads.Count,
            ReadNumber(cgroup.Current), ReadNumber(cgroup.Peak));
    }

    private static long? LinuxHighWaterMark()
    {
        try
        {
            var row = File.ReadLines("/proc/self/status").FirstOrDefault(line => line.StartsWith("VmHWM:", StringComparison.Ordinal));
            if (row is not null && long.TryParse(row[6..].Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries)[0],
                NumberStyles.None, CultureInfo.InvariantCulture, out var kib)) return kib * 1024;
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        return null;
    }

    private static CgroupPaths FindCgroup()
    {
        // A container's cgroup mount normally exposes its own root. A delegated
        // host cgroup may instead need the relative path from /proc/self/cgroup.
        var roots = new List<string> { "/sys/fs/cgroup" };
        try
        {
            foreach (var line in File.ReadLines("/proc/self/cgroup"))
            {
                var fields = line.Split(':', 3);
                if (fields.Length != 3) continue;
                if (fields[0] == "0") roots.Insert(0, "/sys/fs/cgroup/" + fields[2].TrimStart('/'));
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        foreach (var root in roots)
            if (File.Exists(Path.Combine(root, "memory.current")))
                return new CgroupPaths(2, Path.Combine(root, "memory.current"), Path.Combine(root, "memory.peak"),
                    Path.Combine(root, "memory.max"), Path.Combine(root, "cpu.max"), null);
        const string v1 = "/sys/fs/cgroup/memory";
        if (File.Exists(v1 + "/memory.usage_in_bytes"))
            return new CgroupPaths(1, v1 + "/memory.usage_in_bytes", v1 + "/memory.max_usage_in_bytes",
                v1 + "/memory.limit_in_bytes", "/sys/fs/cgroup/cpu/cpu.cfs_quota_us", "/sys/fs/cgroup/cpu/cpu.cfs_period_us");
        return new CgroupPaths(null, null, null, null, null, null);
    }

    private static string? ReadText(string? path)
    {
        if (path is null) return null;
        try { return File.ReadAllText(path).Trim(); }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    private static long? ReadNumber(string? path) =>
        long.TryParse(ReadText(path), NumberStyles.None, CultureInfo.InvariantCulture, out var value) ? value : null;

    private static void Collect()
    {
        GC.Collect();
        GC.WaitForPendingFinalizers();
        GC.Collect();
    }

    private static double? Median(double[] sorted) => sorted.Length == 0 ? null
        : sorted.Length % 2 == 0 ? (sorted[sorted.Length / 2 - 1] + sorted[sorted.Length / 2]) / 2
        : sorted[sorted.Length / 2];

    private static double? Percentile(double[] sorted, double fraction) => sorted.Length == 0 ? null
        : sorted[Math.Clamp((int)Math.Ceiling(sorted.Length * fraction) - 1, 0, sorted.Length - 1)];

    private static void Generate(string directory, string fontFile)
    {
        Directory.CreateDirectory(directory);
        if (!File.Exists(fontFile)) throw new FileNotFoundException();
        using var typeface = SKTypeface.FromFile(fontFile) ?? throw new InvalidOperationException();
        Fixture[] fixtures =
        [
            new("clean-1920x1080.jpg", 1920, 1080, SKEncodedImageFormat.Jpeg, false, false),
            new("contact-1920x1080.jpg", 1920, 1080, SKEncodedImageFormat.Jpeg, false, true),
            new("contact-square-1920x1920.jpg", 1920, 1920, SKEncodedImageFormat.Jpeg, false, true),
            new("contact-square-alpha-1920x1920.webp", 1920, 1920, SKEncodedImageFormat.Webp, true, true),
            new("contact-portrait-1080x1920.jpg", 1080, 1920, SKEncodedImageFormat.Jpeg, false, true),
            new("contact-alpha-1920x1080.webp", 1920, 1080, SKEncodedImageFormat.Webp, true, true),
            new("contact-large-4000x3000.jpg", 4000, 3000, SKEncodedImageFormat.Jpeg, false, true),
            new("contact-limit-8000x5000.png", 8000, 5000, SKEncodedImageFormat.Png, false, true)
        ];
        var entries = new List<object>();
        foreach (var fixture in fixtures)
        {
            using var bitmap = DrawFixture(fixture, typeface);
            using var image = SKImage.FromBitmap(bitmap);
            using var data = image.Encode(fixture.Format, 90) ?? throw new InvalidOperationException();
            if (data.Size <= 0 || data.Size > PropertyImageProcessor.MaximumFileBytes)
                throw new InvalidOperationException();
            var path = Path.Combine(directory, fixture.Name);
            using (var stream = File.Create(path)) data.SaveTo(stream);
            entries.Add(new
            {
                file = fixture.Name,
                width = fixture.Width,
                height = fixture.Height,
                pixels = (long)fixture.Width * fixture.Height,
                bytes = new FileInfo(path).Length,
                format = fixture.Format.ToString(),
                hasAlpha = fixture.Alpha,
                syntheticContacts = fixture.Contact
            });
        }
        var manifest = new
        {
            schemaVersion = 1,
            generator = "Otthonra.PhotoBench deterministic synthetic room scene v1",
            source = "No external or user-provided images",
            fontFile = Path.GetFileName(fontFile),
            recommendedIterations = 5,
            measureInSeparateFreshProcesses = true,
            fixtures = entries
        };
        var json = JsonSerializer.Serialize(manifest, JsonOptions);
        File.WriteAllText(Path.Combine(directory, "manifest.json"), json + Environment.NewLine);
        Console.WriteLine(json);
    }

    private static SKBitmap DrawFixture(Fixture fixture, SKTypeface typeface)
    {
        var w = fixture.Width;
        var h = fixture.Height;
        var bitmap = new SKBitmap(new SKImageInfo(w, h, SKColorType.Bgra8888,
            fixture.Alpha ? SKAlphaType.Premul : SKAlphaType.Opaque));
        try
        {
            using var canvas = new SKCanvas(bitmap);
            canvas.Clear(fixture.Alpha ? SKColors.Transparent : SKColors.White);
            if (fixture.Alpha) canvas.ClipRect(new SKRect(w * .025f, h * .025f, w * .975f, h * .975f));
            using var gradient = SKShader.CreateLinearGradient(new SKPoint(0, 0), new SKPoint(w, h),
                new SKColor[] { new(232, 224, 207), new(172, 190, 195) }, null, SKShaderTileMode.Clamp);
            using var paint = new SKPaint { IsAntialias = true, Shader = gradient };
            canvas.DrawRect(0, 0, w, h, paint);
            paint.Shader = null;
            paint.Color = new SKColor(178, 142, 106);
            using (var floor = new SKPath())
            {
                floor.MoveTo(0, h * .62f); floor.LineTo(w, h * .68f);
                floor.LineTo(w, h); floor.LineTo(0, h); floor.Close();
                canvas.DrawPath(floor, paint);
            }
            paint.Color = new SKColor(115, 93, 73);
            paint.StrokeWidth = Math.Max(1f, w / 960f);
            for (var line = 1; line < 16; line++)
                canvas.DrawLine(w * .5f, h * .64f, w * (line / 8f - .5f), h, paint);
            paint.Color = new SKColor(237, 241, 238);
            canvas.DrawRect(w * .64f, h * .12f, w * .25f, h * .39f, paint);
            paint.Color = new SKColor(125, 172, 190, fixture.Alpha ? (byte)165 : (byte)255);
            canvas.DrawRect(w * .657f, h * .14f, w * .216f, h * .35f, paint);
            paint.Color = new SKColor(103, 119, 108);
            canvas.DrawRoundRect(new SKRect(w * .28f, h * .62f, w * .77f, h * .84f), w * .012f, h * .025f, paint);
            paint.Color = new SKColor(200, 187, 157);
            canvas.DrawRoundRect(new SKRect(w * .32f, h * .58f, w * .49f, h * .73f), w * .012f, h * .025f, paint);
            canvas.DrawRoundRect(new SKRect(w * .52f, h * .58f, w * .69f, h * .73f), w * .012f, h * .025f, paint);
            paint.Color = new SKColor(74, 107, 65);
            canvas.DrawOval(new SKRect(w * .08f, h * .48f, w * .20f, h * .76f), paint);
            paint.Color = new SKColor(155, 94, 65);
            canvas.DrawRect(w * .11f, h * .72f, w * .06f, h * .14f, paint);
            if (fixture.Contact)
            {
                var scale = Math.Max(w, h) / 1920f;
                var left = w * .055f;
                var top = h * .06f;
                paint.Color = SKColors.White;
                canvas.DrawRect(left, top, w * .89f, 290f * scale, paint);
                paint.Color = SKColors.Black;
                using var heading = new SKFont(typeface, 44f * scale);
                using var contact = new SKFont(typeface, 64f * scale);
                canvas.DrawText("Vilagos csaladi otthon", left + 24f * scale, top + 64f * scale, heading, paint);
                canvas.DrawText("teszt@example.com", left + 24f * scale, top + 156f * scale, contact, paint);
                canvas.DrawText("+36 30 1234567", left + 24f * scale, top + 250f * scale, contact, paint);
            }
            canvas.Flush();
            return bitmap;
        }
        catch { bitmap.Dispose(); throw; }
    }

    private sealed class NoOpPhotoContactRedactor : IPhotoContactRedactor
    {
        public void Redact(SKBitmap image, CancellationToken cancellationToken) => cancellationToken.ThrowIfCancellationRequested();
    }

    private sealed record Options(string? GenerateDirectory, string? InputFile, string Mode, int Iterations,
        bool WarmCatalog, string FontFile, bool CollectBefore, bool CollectAfter);
    private sealed record Fixture(string Name, int Width, int Height, SKEncodedImageFormat Format, bool Alpha, bool Contact);
    private sealed record CgroupPaths(int? Version, string? Current, string? Peak, string? Limit, string? CpuLimit, string? CpuPeriod);
    private sealed record MemorySnapshot(long WorkingSetBytes, long ProcessPeakWorkingSet64Bytes, long? LinuxVmHwmBytes,
        long ManagedHeapBytes, long ManagedAllocatedBytes, int ThreadCount, long? CgroupMemoryCurrentBytes, long? CgroupMemoryPeakBytes);
    private sealed record Iteration(int Number, double ElapsedMs, double CpuMs, long ManagedAllocatedBytes,
        long RssBeforeBytes, long RssAfterBytes, int Gen0Collections, int Gen1Collections, int Gen2Collections,
        int OutputWidth, int OutputHeight, int GalleryBytes, int ThumbnailBytes, int PreviewBytes);
}
