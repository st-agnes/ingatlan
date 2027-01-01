using System.Numerics;
using SkiaSharp;

namespace Otthonra.Api;

/// <summary>
/// Versioned, noncryptographic visual features for private duplicate candidates.
/// Conservative dHash matches are corroborated with aHash and property evidence.
/// Four indexed sixteen-bit bands contain every dHash match within three bits.
/// </summary>
public sealed record PropertyImageFingerprint(ulong DifferenceHash, ulong AverageHash)
{
    public const int CurrentVersion = 1;
    public int Version => CurrentVersion;
    public ushort Band0 => (ushort)DifferenceHash;
    public ushort Band1 => (ushort)(DifferenceHash >> 16);
    public ushort Band2 => (ushort)(DifferenceHash >> 32);
    public ushort Band3 => (ushort)(DifferenceHash >> 48);

    public static int Distance(ulong left, ulong right) => BitOperations.PopCount(left ^ right);

    public static PropertyImageFingerprint? Create(SKBitmap oriented)
    {
        ArgumentNullException.ThrowIfNull(oriented);
        if (oriented.Width < 16 || oriented.Height < 16) return null;
        var differences = Samples(oriented, 9, 8);
        var averages = Samples(oriented, 8, 8);
        double mean = averages.Average(value => (double)value);
        double variance = averages.Average(value => (value - mean) * (value - mean));
        // Uniform/near-uniform colors and simple gradients provide too little
        // information: common blank walls must not connect unrelated homes.
        if (variance < 144 || averages.Max() - averages.Min() < 40) return null;
        ulong differenceHash = 0, averageHash = 0;
        for (var y = 0; y < 8; y++)
        for (var x = 0; x < 8; x++)
        {
            var bit = y * 8 + x;
            // Ignore sub-four-level differences introduced by compression in
            // otherwise flat regions rather than treating them as room edges.
            if (differences[y * 9 + x] - differences[y * 9 + x + 1] >= 4) differenceHash |= 1UL << bit;
            if (averages[bit] > mean) averageHash |= 1UL << bit;
        }
        if (BitOperations.PopCount(differenceHash) is < 4 or > 60
            || BitOperations.PopCount(averageHash) is < 6 or > 58) return null;
        return new(differenceHash, averageHash);
    }

    private static byte[] Samples(SKBitmap source, int width, int height)
    {
        // A small fixed intermediate area averages away fine JPEG/WebP detail.
        // Both sample grids come from the same orientation-corrected input.
        using var reduced = Resize(source, 72, 64);
        using var sample = Resize(reduced, width, height);
        var result = new byte[width * height];
        for (var y = 0; y < height; y++)
        for (var x = 0; x < width; x++)
        {
            var pixel = sample.GetPixel(x, y);
            result[y * width + x] = (byte)((299 * pixel.Red + 587 * pixel.Green + 114 * pixel.Blue + 500) / 1000);
        }
        return result;
    }

    private static SKBitmap Resize(SKBitmap source, int width, int height)
    {
        var target = new SKBitmap(new SKImageInfo(width, height, SKColorType.Bgra8888, SKAlphaType.Opaque));
        try
        {
            using var canvas = new SKCanvas(target);
            canvas.Clear(SKColors.White);
            canvas.Scale((float)width / source.Width, (float)height / source.Height);
            // This read-only view ends before the upload surface can be redacted.
            // FromBitmap snapshots a mutable gallery, despite the tiny output.
            using var pixels = source.PeekPixels();
            using var image = SKImage.FromPixels(pixels);
            canvas.DrawImage(image, 0, 0, new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.None));
            canvas.Flush();
            GC.KeepAlive(source);
            return target;
        }
        catch { target.Dispose(); throw; }
    }
}
