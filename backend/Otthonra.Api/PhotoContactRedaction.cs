using System.Diagnostics;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;
using SkiaSharp;

[assembly: System.Runtime.CompilerServices.InternalsVisibleTo("Otthonra.Tests")]

namespace Otthonra.Api;

public interface IPhotoContactRedactor
{
    void Redact(SKBitmap image, CancellationToken cancellationToken);
}

public sealed record PhotoOcrWord(string Text, SKRectI Bounds, int LineId, float Confidence);

public interface IPhotoTextRecognizer
{
    IReadOnlyList<PhotoOcrWord> Recognize(SKBitmap image, CancellationToken cancellationToken);
}

/// <summary>
/// Recognizes Latin contact details on the bounded, already oriented gallery image.
/// OCR is an upload requirement: an unavailable engine, timeout or malformed result
/// fails the upload rather than returning an unexamined photograph.
/// </summary>
public sealed class TesseractPhotoContactRedactor(IPhotoTextRecognizer? recognizer = null) : IPhotoContactRedactor
{
    public static TesseractPhotoContactRedactor Shared { get; } = new();
    internal const int MaximumWords = 4096;
    internal const int MaximumWordCharacters = 256;
    private const int MaximumRunCharacters = 8192;
    private const int MaximumMatchingMilliseconds = 1000;
    private readonly IPhotoTextRecognizer recognizer = recognizer ?? NativePhotoTextRecognizer.Shared;
    // Whitespace is accepted around punctuation, where OCR often separates words,
    // but not between ordinary letters (which would consume a neighboring label).
    // The symbolic engine guarantees linear matching even where punctuation can
    // belong to either adjacent atom. Boundaries are checked manually because
    // NonBacktracking intentionally does not support lookaround assertions.
    private static readonly Regex Email = new(
        @"[a-z0-9!#$%&'*/=?^`{|}~+_-]+(?:\s*[.+_-]\s*[a-z0-9!#$%&'*/=?^`{|}~+_-]+)*\s*@\s*[a-z0-9]+(?:\s*-+\s*[a-z0-9]+)*(?:\s*\.\s*[a-z0-9]+(?:\s*-+\s*[a-z0-9]+)*)*\s*\.\s*[a-z]{2,63}",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking,
        TimeSpan.FromMilliseconds(250)); // includes cold symbolic-state construction; global matching budget remains one second
    private static readonly Regex PhoneLabel = new(
        @"(?:tel(?:efon)?|mobil|h[ií]v(?:jon|hat[oó])?|phone|call)[\s:._-]*$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(50));
    private static readonly HashSet<string> HungarianMobilePrefixes = ["20", "21", "30", "31", "50", "70"];
    private static readonly string[] NonContactUnits = ["Ft", "HUF", "EUR", "USD", "GBP", "m2", "m²", "nm", "millió", "million"];
    private static readonly HashSet<string> HungarianAreaPrefixes = [
        "22", "23", "24", "25", "26", "27", "28", "29", "32", "33", "34", "35", "36", "37",
        "42", "44", "45", "46", "47", "48", "49", "52", "53", "54", "56", "57", "59",
        "62", "63", "66", "68", "69", "72", "73", "74", "75", "76", "77", "78", "79", "80",
        "82", "83", "84", "85", "87", "88", "89", "90", "92", "93", "94", "95", "96", "99"];

    public void Redact(SKBitmap image, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(image);
        cancellationToken.ThrowIfCancellationRequested();
        if (image.Width <= 0 || image.Height <= 0 || Math.Max(image.Width, image.Height) > 1920)
            throw Unavailable();
        try
        {
            var words = recognizer.Recognize(image, cancellationToken);
            cancellationToken.ThrowIfCancellationRequested();
            var areas = FindAreas(words, image.Width, image.Height);
            foreach (var area in areas)
            {
                cancellationToken.ThrowIfCancellationRequested();
                Blur(image, area);
            }
            cancellationToken.ThrowIfCancellationRequested();
        }
        catch (OperationCanceledException) { throw; }
        catch (ApiException) { throw; }
        catch (Exception) { throw Unavailable(); }
    }

    /// <summary>
    /// Pure contact matching, including OCR words split at email/phone punctuation.
    /// Boxes cover the complete matching words, with glyph-edge padding, and are
    /// clipped to the image. Unrelated lines and distant words never concatenate.
    /// Confidence is intentionally not a privacy filter.
    /// </summary>
    public static IReadOnlyList<SKRectI> FindAreas(IReadOnlyList<PhotoOcrWord> words, int width, int height)
    {
        ArgumentNullException.ThrowIfNull(words);
        if (width <= 0 || height <= 0) return [];
        if (words.Count > MaximumWords) throw Unavailable();
        var deadline = Stopwatch.GetTimestamp() + (long)(Stopwatch.Frequency * (MaximumMatchingMilliseconds / 1000d));
        var lines = new Dictionary<int, List<PhotoOcrWord>>();
        foreach (var word in words)
        {
            CheckMatchingBudget(deadline);
            if (word is null) throw Unavailable();
            if (word.Text is { Length: > MaximumWordCharacters }) throw Unavailable();
            if (string.IsNullOrWhiteSpace(word.Text)) continue;
            var box = Clip(word.Bounds, width, height);
            if (box.Width <= 0 || box.Height <= 0) continue;
            if (!lines.TryGetValue(word.LineId, out var line)) lines.Add(word.LineId, line = []);
            line.Add(word with { Bounds = box });
        }
        var areas = new List<SKRectI>();
        try
        {
            foreach (var line in lines.Values)
            {
                CheckMatchingBudget(deadline);
                line.Sort((a, b) => a.Bounds.Left.CompareTo(b.Bounds.Left));
                var run = new List<PhotoOcrWord>();
                foreach (var word in line)
                {
                    if (run.Count > 0)
                    {
                        var previous = run[^1].Bounds;
                        var gap = (long)word.Bounds.Left - previous.Right;
                        if (gap > Math.Max(24L, 2L * Math.Max(previous.Height, word.Bounds.Height)))
                        {
                            MatchRun(run, areas, deadline);
                            run.Clear();
                        }
                    }
                    run.Add(word);
                }
                MatchRun(run, areas, deadline);
            }
        }
        catch (RegexMatchTimeoutException) { throw Unavailable(); }
        for (var i = 0; i < areas.Count; i++)
        {
            var box = areas[i];
            var padding = Math.Clamp((int)Math.Ceiling(box.Height * .35), 3, 64);
            areas[i] = new((int)Math.Max(0L, (long)box.Left - padding), (int)Math.Max(0L, (long)box.Top - padding),
                (int)Math.Min(width, (long)box.Right + padding), (int)Math.Min(height, (long)box.Bottom + padding));
        }
        // Padding can make adjoining detections intersect. Merge those rectangles
        // so no original pixels are resampled into an already obscured neighbor.
        var merged = new List<SKRectI>();
        foreach (var area in areas)
        {
            CheckMatchingBudget(deadline);
            var current = area;
            for (var i = 0; i < merged.Count;)
            {
                if ((i & 127) == 0) CheckMatchingBudget(deadline);
                if (!Intersects(current, merged[i])) { i++; continue; }
                current = Union(current, merged[i]);
                merged.RemoveAt(i);
                i = 0;
            }
            merged.Add(current);
        }
        merged.Sort((a, b) => a.Top != b.Top ? a.Top.CompareTo(b.Top) : a.Left.CompareTo(b.Left));
        CheckMatchingBudget(deadline);
        return merged;
    }

    private static void MatchRun(List<PhotoOcrWord> words, List<SKRectI> areas, long deadline)
    {
        if (words.Count == 0) return;
        CheckMatchingBudget(deadline);
        var text = new StringBuilder();
        var owners = new List<int>();
        for (var i = 0; i < words.Count; i++)
        {
            if (i > 0) { text.Append(' '); owners.Add(-1); }
            text.Append(words[i].Text);
            if (text.Length > MaximumRunCharacters) throw Unavailable();
            for (var j = 0; j < words[i].Text.Length; j++) owners.Add(i);
        }
        var line = text.ToString();
        foreach (System.Text.RegularExpressions.Match match in Email.Matches(line))
        {
            CheckMatchingBudget(deadline);
            if (HasEmailBoundaries(line, match.Index, match.Length)) Add(match.Index, match.Index + match.Length);
        }
        for (var start = 0; start < line.Length; start++)
        {
            if ((start & 63) == 0) CheckMatchingBudget(deadline);
            if (line[start] != '+' && !IsDigit(line[start])) continue;
            if (start > 0 && (char.IsLetterOrDigit(line[start - 1]) || line[start - 1] == '+')) continue;
            var digits = new StringBuilder(18);
            var lastValid = -1;
            var grouped = false;
            var explicitPrefix = line[start] == '+';
            var labelStart = Math.Max(0, start - 48);
            var hasLabel = PhoneLabel.IsMatch(line.AsSpan(labelStart, start - labelStart));
            var firstGroupLength = 0;
            while (start + firstGroupLength < line.Length && IsDigit(line[start + firstGroupLength])) firstGroupLength++;
            var end = start;
            for (; end < line.Length && end - start < 96; end++)
            {
                var character = line[end];
                if (IsDigit(character))
                {
                    digits.Append(character);
                    if (digits.Length > 17) break;
                    // A boundary between OCR words is a possible end; a boundary
                    // inside a contiguous digit group never is.
                    if ((end + 1 == line.Length || !IsDigit(line[end + 1]))
                        && ValidPhone(digits.ToString(), explicitPrefix, grouped && firstGroupLength == 2, hasLabel))
                        lastValid = end + 1;
                }
                else if (character == '+' && end == start) { }
                else if (IsPhoneSeparator(character)) grouped = true;
                else break;
            }
            if (lastValid < 0) continue;
            // E.164 cannot be a shortened prefix of an overlong contiguous
            // numeric run (including credit-card-like groups).
            var international = explicitPrefix || digits.ToString().StartsWith("00", StringComparison.Ordinal);
            var hungarian = digits.ToString().StartsWith(explicitPrefix ? "36" : "0036", StringComparison.Ordinal);
            if (international && !hungarian && digits.Length - (explicitPrefix ? 0 : 2) > 15) continue;
            if (HasNonContactUnit(line, lastValid)) continue;
            Add(start, lastValid);
            start = lastValid - 1;
        }

        void Add(int start, int end)
        {
            SKRectI? found = null;
            for (var i = start; i < end; i++)
            {
                var owner = owners[i];
                if (owner < 0) continue;
                found = found is { } current ? Union(current, words[owner].Bounds) : words[owner].Bounds;
            }
            if (found is { } box) areas.Add(box);
        }
    }

    private static bool ValidPhone(string digits, bool plus, bool grouped, bool labeled)
    {
        if (plus)
        {
            if (digits.StartsWith("36", StringComparison.Ordinal)) return ValidHungarian(digits[2..]);
            return digits.Length is >= 8 and <= 15 && digits[0] != '0';
        }
        if (digits.StartsWith("00", StringComparison.Ordinal))
        {
            var international = digits[2..];
            if (international.StartsWith("36", StringComparison.Ordinal)) return ValidHungarian(international[2..]);
            return international.Length is >= 8 and <= 15 && international[0] != '0';
        }
        if (digits.StartsWith("06", StringComparison.Ordinal)) return ValidHungarian(digits[2..]);
        // Unprefixed Hungarian mobiles must start with a separate two-digit area
        // group. Three-digit price groups such as 200 000 000 are not phones.
        // Other bare numbers need an explicit phone label.
        return ValidHungarian(digits)
            && (labeled || grouped && digits.Length == 9 && HungarianMobilePrefixes.Contains(digits[..2]));
    }

    private static bool HasEmailBoundaries(string text, int start, int length)
    {
        if (start > 0)
        {
            var before = text[start - 1];
            if (char.IsLetter(before) || char.IsNumber(before) || "!#$%&'*/=?^`{|}~.+_-".Contains(before)) return false;
        }
        var end = start + length;
        return end >= text.Length || !(char.IsLetter(text[end]) || char.IsNumber(text[end]) || text[end] is '_' or '-');
    }

    private static bool HasNonContactUnit(string text, int position)
    {
        while (position < text.Length && (char.IsWhiteSpace(text[position]) || text[position] is ')' or '.' or ',' or ';')) position++;
        var suffix = text.AsSpan(position);
        if (!suffix.IsEmpty && suffix[0] is '€' or '$' or '£' or '%') return true;
        foreach (var unit in NonContactUnits)
        {
            if (suffix.StartsWith(unit, StringComparison.OrdinalIgnoreCase)
                && (suffix.Length == unit.Length || !char.IsLetterOrDigit(suffix[unit.Length]))) return true;
        }
        return false;
    }

    private static bool ValidHungarian(string national) =>
        national.Length == 8 && (national[0] == '1' || HungarianAreaPrefixes.Contains(national[..2]))
        || national.Length == 9 && HungarianMobilePrefixes.Contains(national[..2]);

    private static bool IsDigit(char value) => value is >= '0' and <= '9';
    private static void CheckMatchingBudget(long deadline)
    {
        if (Stopwatch.GetTimestamp() >= deadline) throw Unavailable();
    }
    private static bool IsPhoneSeparator(char value) => value is ' ' or '\t' or '\u00a0' or '(' or ')' or '.' or '/' or '-' or '\u2010' or '\u2011' or '\u2012' or '\u2013' or '\u2014';
    private static SKRectI Clip(SKRectI value, int width, int height) => new(
        Math.Clamp(value.Left, 0, width), Math.Clamp(value.Top, 0, height),
        Math.Clamp(value.Right, 0, width), Math.Clamp(value.Bottom, 0, height));
    private static SKRectI Union(SKRectI a, SKRectI b) => new(
        Math.Min(a.Left, b.Left), Math.Min(a.Top, b.Top), Math.Max(a.Right, b.Right), Math.Max(a.Bottom, b.Bottom));
    private static bool Intersects(SKRectI a, SKRectI b) => a.Left <= b.Right && b.Left <= a.Right && a.Top <= b.Bottom && b.Top <= a.Bottom;

    private static void Blur(SKBitmap image, SKRectI area)
    {
        using var crop = new SKBitmap(new SKImageInfo(area.Width, area.Height, SKColorType.Bgra8888, SKAlphaType.Premul));
        using (var source = image.PeekPixels())
        {
            if (!source.ReadPixels(crop.Info, crop.GetPixels(), crop.RowBytes, area.Left, area.Top))
                throw Unavailable();
        }
        crop.SetImmutable();
        // The entire padded crop is blurred with clamped edges, including pixels
        // against the image border. A local mean wash additionally removes low
        // frequency glyph contrast; no unblurred source is composited back in.
        long red = 0, green = 0, blue = 0, count = 0;
        var stepX = Math.Max(1, area.Width / 24);
        var stepY = Math.Max(1, area.Height / 24);
        for (var y = 0; y < area.Height; y += stepY)
            for (var x = 0; x < area.Width; x += stepX)
            {
                var color = crop.GetPixel(x, y);
                red += color.Red; green += color.Green; blue += color.Blue; count++;
            }
        using var canvas = new SKCanvas(image);
        canvas.ClipRect(new SKRect(area.Left, area.Top, area.Right, area.Bottom));
        using var filter = SKImageFilter.CreateBlur(Math.Max(12f, Math.Min(128f, area.Height * .9f)),
            Math.Max(12f, Math.Min(128f, area.Height * .9f)), SKShaderTileMode.Clamp);
        using var paint = new SKPaint { ImageFilter = filter, BlendMode = SKBlendMode.Src };
        using var croppedImage = SKImage.FromBitmap(crop);
        canvas.DrawImage(croppedImage, area.Left, area.Top, paint);
        using var wash = new SKPaint { Color = new SKColor((byte)(red / count), (byte)(green / count), (byte)(blue / count), 192) };
        canvas.DrawRect(new SKRect(area.Left, area.Top, area.Right, area.Bottom), wash);
        canvas.Flush();
    }

    internal static ApiException Unavailable() => new(503, "A kép elérhetőségeinek kitakarása átmenetileg nem érhető el. Próbáld újra később.");
}

/// <summary>
/// Tesseract 5's stable C API; the image never leaves this process. A small
/// pool of lazy engines is retained, without images/results/adaptive learning between
/// requests. OpenMP parallelism is disabled in a scope on the calling thread;
/// process packaging additionally supplies OMP_THREAD_LIMIT=1.
/// </summary>
internal sealed class NativePhotoTextRecognizer : IPhotoTextRecognizer
{
    public static NativePhotoTextRecognizer Shared { get; } = new();
    private const int TimeoutMilliseconds = 4000;
    private const int WordLevel = 3;
    private const int LineLevel = 2;
    private static readonly PhotoOcrEnginePool<EngineHandle> Engines = new(
        PropertyImageProcessor.MaximumConcurrentWork, CreateEngine, handle => {
            Native.TessBaseAPIClear(handle);
            Native.TessBaseAPIClearAdaptiveClassifier(handle);
        });
    private static readonly Native.CancelFunction Cancel = ShouldCancel;

    public IReadOnlyList<PhotoOcrWord> Recognize(SKBitmap image, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (image.Width <= 0 || image.Height <= 0 || Math.Max(image.Width, image.Height) > 1920)
            throw TesseractPhotoContactRedactor.Unavailable();
        try
        {
            cancellationToken.ThrowIfCancellationRequested();
            using var singleThread = new SingleThreadedOpenMp();
            using var engine = Engines.Rent(TimeSpan.FromMilliseconds(TimeoutMilliseconds), cancellationToken);
            var handle = engine.Value;
            // The OCR-only view also brings white lettering on pale photographic
            // backgrounds into the same single recognition pass as dark text.
            using (var pixels = CreateRecognitionImage(image, cancellationToken))
            {
                try
                {
                    // SetImage copies into Tesseract's Pix. Release the temporary
                    // grayscale view before recognition allocates working buffers.
                    Native.TessBaseAPISetImage(handle, pixels.GetPixels(), pixels.Width, pixels.Height, 1, pixels.RowBytes);
                }
                finally { pixels.Erase(SKColors.Transparent); }
            }
            var monitor = IntPtr.Zero;
            var iterator = IntPtr.Zero;
            var stateHandle = default(GCHandle);
            try
            {
                monitor = Native.TessMonitorCreate();
                if (monitor == IntPtr.Zero) throw TesseractPhotoContactRedactor.Unavailable();
                var state = new CancelState(cancellationToken, Stopwatch.GetTimestamp() + (long)(Stopwatch.Frequency * (TimeoutMilliseconds / 1000d)));
                stateHandle = GCHandle.Alloc(state);
                Native.TessMonitorSetCancelThis(monitor, GCHandle.ToIntPtr(stateHandle));
                Native.TessMonitorSetCancelFunc(monitor, Cancel);
                Native.TessMonitorSetDeadlineMSecs(monitor, TimeoutMilliseconds);
                // This stays synchronous under its exclusive engine lease until native work has
                // stopped. A canceled Task must never release the upload gate
                // while a detached native recognizer is still running.
                var result = Native.TessBaseAPIRecognize(handle, monitor);
                cancellationToken.ThrowIfCancellationRequested();
                if (result != 0 || Stopwatch.GetTimestamp() >= state.Deadline) throw TesseractPhotoContactRedactor.Unavailable();
                iterator = Native.TessBaseAPIGetIterator(handle);
                if (iterator == IntPtr.Zero) return [];
                var page = Native.TessResultIteratorGetPageIterator(iterator); // borrowed; owned by iterator
                var words = new List<PhotoOcrWord>();
                var line = 0;
                do
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    if (Stopwatch.GetTimestamp() >= state.Deadline) throw TesseractPhotoContactRedactor.Unavailable();
                    if (Native.TessPageIteratorIsAtBeginningOf(page, LineLevel) != 0) line++;
                    var utf8 = Native.TessResultIteratorGetUTF8Text(iterator, WordLevel);
                    if (utf8 == IntPtr.Zero) continue;
                    try
                    {
                        // Bound the native-to-managed copy before allocating a
                        // string. Unusual OCR output fails closed, without putting
                        // the recognized content into an exception or log.
                        var bytes = 0;
                        while (bytes <= TesseractPhotoContactRedactor.MaximumWordCharacters * 4 && Marshal.ReadByte(utf8, bytes) != 0) bytes++;
                        if (bytes > TesseractPhotoContactRedactor.MaximumWordCharacters * 4) throw TesseractPhotoContactRedactor.Unavailable();
                        var text = Marshal.PtrToStringUTF8(utf8, bytes);
                        if (string.IsNullOrWhiteSpace(text)) continue;
                        if (text.Length > TesseractPhotoContactRedactor.MaximumWordCharacters || words.Count >= TesseractPhotoContactRedactor.MaximumWords)
                            throw TesseractPhotoContactRedactor.Unavailable();
                        if (Native.TessPageIteratorBoundingBox(page, WordLevel, out var left, out var top, out var right, out var bottom) == 0
                            || left >= right || top >= bottom)
                            throw TesseractPhotoContactRedactor.Unavailable();
                        words.Add(new(text, new(left, top, right, bottom), line, Native.TessResultIteratorConfidence(iterator, WordLevel)));
                    }
                    finally { Native.TessDeleteText(utf8); }
                } while (Native.TessResultIteratorNext(iterator, WordLevel) != 0);
                return words;
            }
            finally
            {
                if (iterator != IntPtr.Zero) Native.TessResultIteratorDelete(iterator);
                if (monitor != IntPtr.Zero) Native.TessMonitorDelete(monitor);
                if (stateHandle.IsAllocated) stateHandle.Free();
            }
        }
        catch (OperationCanceledException) { throw; }
        catch (ApiException) { throw; }
        catch (Exception) { throw TesseractPhotoContactRedactor.Unavailable(); }
    }

    private static SKBitmap CreateRecognitionImage(SKBitmap image, CancellationToken cancellationToken)
    {
        var grayscale = new SKBitmap(new SKImageInfo(image.Width, image.Height, SKColorType.Gray8, SKAlphaType.Opaque));
        try
        {
            // Composite first so transparent white lettering does not disappear.
            // The borrowed source view ends before any OCR-only pixels change.
            using (var matte = new SKBitmap(new SKImageInfo(image.Width, image.Height, SKColorType.Rgba8888, SKAlphaType.Opaque)))
            {
                try
                {
                    var invert = ShouldInvertTransparentForeground(image);
                    using (var sourcePixels = image.PeekPixels())
                    using (var source = SKImage.FromPixels(sourcePixels))
                    using (var canvas = new SKCanvas(matte))
                    {
                        canvas.Clear(invert ? SKColors.Black : SKColors.White);
                        canvas.DrawImage(source, 0, 0);
                        if (invert) canvas.DrawColor(SKColors.White, SKBlendMode.Difference);
                    }
                    GC.KeepAlive(image);
                    using var mattePixels = matte.PeekPixels();
                    if (!mattePixels.ReadPixels(grayscale.Info, grayscale.GetPixels(), grayscale.RowBytes))
                        throw TesseractPhotoContactRedactor.Unavailable();
                }
                finally { matte.Erase(SKColors.Transparent); }
            }
            EnhanceBrightText(grayscale, cancellationToken);
            return grayscale;
        }
        catch { grayscale.Dispose(); throw; }
    }

    private static void EnhanceBrightText(SKBitmap grayscale, CancellationToken cancellationToken)
    {
        // A dark foreground can determine the full photograph's Otsu threshold,
        // swallowing white letters over a pale sky. Estimate their local backdrop
        // with separable 41-pixel median filters and darken bright thin strokes in
        // light regions. Existing dark text and white-on-dark polarity are kept.
        // A mean filter would mistake white gaps around dark letters for bright
        // strokes and join those letters; the median rejects thin ink outliers.
        // All three buffers are one byte per pixel, and none touches the gallery.
        using var horizontal = new SKBitmap(grayscale.Info);
        using var background = new SKBitmap(grayscale.Info);
        try
        {
            var pixels = grayscale.GetPixelSpan();
            var scratch = horizontal.GetPixelSpan();
            var local = background.GetPixelSpan();
            var width = grayscale.Width; var height = grayscale.Height; var stride = grayscale.RowBytes;
            MedianBackground(pixels, scratch, width, height, stride, vertical: false, cancellationToken);
            MedianBackground(scratch, local, width, height, stride, vertical: true, cancellationToken);
            for (var y = 0; y < height; y++)
            {
                if ((y & 31) == 0) cancellationToken.ThrowIfCancellationRequested();
                var row = y * stride;
                for (var x = 0; x < width; x++)
                {
                    var index = row + x;
                    if (local[index] < 160) continue;
                    var brightStroke = Math.Max(0, pixels[index] - local[index]);
                    pixels[index] = (byte)Math.Min(pixels[index], Math.Max(0, 255 - 12 * brightStroke));
                }
            }
            cancellationToken.ThrowIfCancellationRequested();
        }
        finally { horizontal.Erase(SKColors.Transparent); background.Erase(SKColors.Transparent); }
    }

    private static void MedianBackground(ReadOnlySpan<byte> source, Span<byte> destination, int width, int height,
        int stride, bool vertical, CancellationToken cancellationToken)
    {
        const int radius = 20;
        var lines = vertical ? width : height;
        var length = vertical ? height : width;
        var step = vertical ? stride : 1;
        var lineStep = vertical ? 1 : stride;
        Span<int> histogram = stackalloc int[256];
        Span<int> groups = stackalloc int[16];
        for (var line = 0; line < lines; line++)
        {
            if ((line & 31) == 0) cancellationToken.ThrowIfCancellationRequested();
            var start = line * lineStep;
            histogram.Clear();
            groups.Clear();
            for (var offset = -radius; offset <= radius; offset++)
            {
                var value = source[start + Math.Clamp(offset, 0, length - 1) * step];
                histogram[value]++; groups[value >> 4]++;
            }
            var median = 0; var below = 0;
            while (below + histogram[median] <= radius) below += histogram[median++];
            for (var position = 0; position < length; position++)
            {
                destination[start + position * step] = (byte)median;
                var removed = source[start + Math.Max(position - radius, 0) * step];
                var added = source[start + Math.Min(position + radius + 1, length - 1) * step];
                histogram[removed]--; groups[removed >> 4]--;
                if (removed < median) below--;
                histogram[added]++; groups[added >> 4]++;
                if (added < median) below++;
                // Skip complete 16-value groups when the median jumps far.
                // A checkerboard must not walk all 256 bins for every pixel.
                while (below > radius)
                {
                    if ((median & 15) == 0) { median -= 16; below -= groups[median >> 4]; }
                    else below -= histogram[--median];
                }
                while (below + histogram[median] <= radius)
                {
                    if ((median & 15) == 0 && below + groups[median >> 4] <= radius)
                    { below += groups[median >> 4]; median += 16; }
                    else below += histogram[median++];
                }
            }
        }
    }

    private static EngineHandle CreateEngine()
    {
        var handle = new EngineHandle(Native.TessBaseAPICreate());
        if (handle.IsInvalid) { handle.Dispose(); throw TesseractPhotoContactRedactor.Unavailable(); }
        try
        {
            var names = new[] { "load_system_dawg", "load_freq_dawg", "load_unambig_dawg", "load_punc_dawg", "load_number_dawg", "load_bigram_dawg", "debug_file" };
            var values = new[] { "0", "0", "0", "0", "0", "0", "/dev/null" };
            var dataPath = Environment.GetEnvironmentVariable("TESSDATA_PREFIX");
            if (string.IsNullOrWhiteSpace(dataPath)) dataPath = "/usr/share/tesseract-ocr/5/tessdata";
            if (Native.TessBaseAPIInit4(handle, dataPath, "eng", 1, IntPtr.Zero, 0, names, values, (UIntPtr)names.Length, 0) != 0)
                throw TesseractPhotoContactRedactor.Unavailable();
            Native.TessBaseAPISetPageSegMode(handle, 11); // PSM_SPARSE_TEXT
            if (Native.TessBaseAPISetVariable(handle, "classify_enable_learning", "0") == 0
                || Native.TessBaseAPISetVariable(handle, "user_defined_dpi", "150") == 0)
                throw TesseractPhotoContactRedactor.Unavailable();
            return handle;
        }
        catch { handle.Dispose(); throw; }
    }

    private static bool ShouldInvertTransparentForeground(SKBitmap image)
    {
        // At most 1024 reads, independent of resolution. Only predominantly
        // transparent surfaces with bright visible content change OCR polarity:
        // >= half the samples have alpha < 224, and alpha-weighted visible luma
        // is >= 192/255. Fully opaque photos always use the existing white matte.
        var columns = Math.Min(32, image.Width);
        var rows = Math.Min(32, image.Height);
        var transparent = 0;
        long alpha = 0, visibleLuma = 0;
        for (var y = 0; y < rows; y++)
            for (var x = 0; x < columns; x++)
            {
                var color = image.GetPixel((2 * x + 1) * image.Width / (2 * columns), (2 * y + 1) * image.Height / (2 * rows));
                if (color.Alpha < 224) transparent++;
                alpha += color.Alpha;
                visibleLuma += ((77 * color.Red + 150 * color.Green + 29 * color.Blue) / 256) * color.Alpha;
            }
        return transparent * 2 >= columns * rows && alpha > 0 && visibleLuma >= 192 * alpha;
    }

    private sealed record CancelState(CancellationToken Token, long Deadline);

    private readonly struct SingleThreadedOpenMp : IDisposable
    {
        private readonly int previousThreads;
        private readonly int previousLevels;
        public SingleThreadedOpenMp()
        {
            previousThreads = OpenMp.omp_get_max_threads();
            previousLevels = OpenMp.omp_get_max_active_levels();
            OpenMp.omp_set_num_threads(1);
            // Tesseract has explicit num_threads(4) regions, which override the
            // default thread count. Zero active parallel levels serializes those
            // regions as well. These ICVs belong to this calling thread/task;
            // restoring them avoids changing unrelated work on the worker.
            OpenMp.omp_set_max_active_levels(0);
        }
        public void Dispose()
        {
            OpenMp.omp_set_max_active_levels(previousLevels);
            OpenMp.omp_set_num_threads(previousThreads);
        }
    }

    private static class OpenMp
    {
        private const string Library = "libgomp.so.1"; // dependency of Debian's libtesseract5
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern int omp_get_max_threads();
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void omp_set_num_threads(int count);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern int omp_get_max_active_levels();
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void omp_set_max_active_levels(int levels);
    }

    private static bool ShouldCancel(IntPtr pointer, int words)
    {
        try
        {
            var state = (CancelState)GCHandle.FromIntPtr(pointer).Target!;
            return state.Token.IsCancellationRequested || Stopwatch.GetTimestamp() >= state.Deadline;
        }
        catch { return true; } // no managed exception may cross the C callback
    }

    private sealed class EngineHandle : SafeHandleZeroOrMinusOneIsInvalid
    {
        public EngineHandle(IntPtr value) : base(true) => SetHandle(value);
        protected override bool ReleaseHandle() { Native.TessBaseAPIDelete(handle); return true; }
    }

    // Signatures verified against Tesseract 5.3's public include/tesseract/capi.h.
    // BOOL is int, while TessCancelFunc returns C++ bool (one byte).
    private static class Native
    {
        private const string Library = "libtesseract.so.5";
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        [return: MarshalAs(UnmanagedType.I1)]
        internal delegate bool CancelFunction(IntPtr cancelThis, int words);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern IntPtr TessBaseAPICreate();
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessBaseAPIDelete(IntPtr handle);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern int TessBaseAPIInit4(EngineHandle handle,
            [MarshalAs(UnmanagedType.LPUTF8Str)] string dataPath, [MarshalAs(UnmanagedType.LPUTF8Str)] string language, int mode,
            IntPtr configs, int configCount, [MarshalAs(UnmanagedType.LPArray, ArraySubType = UnmanagedType.LPStr)] string[] names,
            [MarshalAs(UnmanagedType.LPArray, ArraySubType = UnmanagedType.LPStr)] string[] values, UIntPtr variableCount, int onlyNonDebug);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern int TessBaseAPISetVariable(EngineHandle handle,
            [MarshalAs(UnmanagedType.LPUTF8Str)] string name, [MarshalAs(UnmanagedType.LPUTF8Str)] string value);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessBaseAPISetPageSegMode(EngineHandle handle, int mode);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessBaseAPISetImage(EngineHandle handle, IntPtr pixels, int width, int height, int bytesPerPixel, int bytesPerLine);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern int TessBaseAPIRecognize(EngineHandle handle, IntPtr monitor);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern IntPtr TessBaseAPIGetIterator(EngineHandle handle);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessBaseAPIClear(EngineHandle handle);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessBaseAPIClearAdaptiveClassifier(EngineHandle handle);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern IntPtr TessResultIteratorGetPageIterator(IntPtr iterator);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern int TessPageIteratorIsAtBeginningOf(IntPtr iterator, int level);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern int TessPageIteratorBoundingBox(IntPtr iterator, int level, out int left, out int top, out int right, out int bottom);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern IntPtr TessResultIteratorGetUTF8Text(IntPtr iterator, int level);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern float TessResultIteratorConfidence(IntPtr iterator, int level);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern int TessResultIteratorNext(IntPtr iterator, int level);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessResultIteratorDelete(IntPtr iterator);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessDeleteText(IntPtr text);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern IntPtr TessMonitorCreate();
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessMonitorDelete(IntPtr monitor);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessMonitorSetCancelThis(IntPtr monitor, IntPtr state);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessMonitorSetCancelFunc(IntPtr monitor, CancelFunction callback);
        [DllImport(Library, CallingConvention = CallingConvention.Cdecl)] internal static extern void TessMonitorSetDeadlineMSecs(IntPtr monitor, int milliseconds);
    }
}

/// <summary>Exclusive, bounded engine leases; a sequential caller reuses the most recently cleared engine.</summary>
internal sealed class PhotoOcrEnginePool<T> where T : class, IDisposable
{
    private readonly ConcurrentStack<T> available = new();
    private readonly SemaphoreSlim slots;
    private readonly Func<T> create;
    private readonly Action<T> clear;

    public PhotoOcrEnginePool(int capacity, Func<T> create, Action<T> clear)
    {
        slots = new SemaphoreSlim(capacity, capacity);
        this.create = create;
        this.clear = clear;
    }

    public Lease Rent(TimeSpan timeout, CancellationToken cancellationToken)
    {
        if (!slots.Wait(timeout, cancellationToken)) throw TesseractPhotoContactRedactor.Unavailable();
        try { return new Lease(this, available.TryPop(out var engine) ? engine : create()); }
        catch { slots.Release(); throw; }
    }

    private void Return(T engine)
    {
        try
        {
            try { clear(engine); }
            catch { engine.Dispose(); throw; }
            available.Push(engine);
        }
        finally { slots.Release(); }
    }

    internal sealed class Lease(PhotoOcrEnginePool<T> pool, T value) : IDisposable
    {
        private PhotoOcrEnginePool<T>? owner = pool;
        public T Value { get; } = value;
        public void Dispose() => Interlocked.Exchange(ref owner, null)?.Return(Value);
    }
}
