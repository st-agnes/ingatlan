using SkiaSharp;

namespace Otthonra.Api;

public sealed record ProcessedPhoto(byte[] Gallery, byte[] Thumbnail, byte[] Preview, int Width, int Height,
    PropertyImageFingerprint? Fingerprint = null);

/// <summary>Decode known raster formats once, apply orientation, and emit metadata-free bounded derivatives.</summary>
public sealed class PropertyImageProcessor
{
    public const int MaximumFileBytes = 15 * 1024 * 1024;
    public const long MaximumPixels = 40_000_000;
    private static readonly SemaphoreSlim ProcessingGate = new(1, 1);
    private readonly IPhotoContactRedactor redactor;

    public PropertyImageProcessor(IPhotoContactRedactor? redactor = null) =>
        this.redactor = redactor ?? TesseractPhotoContactRedactor.Shared;

    public Task<ProcessedPhoto> ProcessAsync(Stream input, CancellationToken cancellationToken = default) =>
        WithImageAsync(input, (gallery, ct) =>
        {
            // Fingerprints remain private observations of the original scene,
            // preserving the existing version-one duplicate comparison contract.
            var fingerprint = PropertyImageFingerprint.Create(gallery);
            ct.ThrowIfCancellationRequested();
            redactor.Redact(gallery, ct);
            ct.ThrowIfCancellationRequested();
            // From this point every operation is read-only. Immutable pixels
            // let Skia images share the canvas instead of copying it again.
            gallery.SetImmutable();
            var galleryBytes = Encode(gallery, SKEncodedImageFormat.Webp, 82);
            using var thumb = Render(gallery, SKEncodedOrigin.TopLeft, gallery.Width, gallery.Height, 480, false);
            var thumbnailBytes = Encode(thumb, SKEncodedImageFormat.Webp, 76);
            ct.ThrowIfCancellationRequested();
            using var preview = Render(gallery, SKEncodedOrigin.TopLeft, gallery.Width, gallery.Height, 1200, true);
            var previewBytes = Encode(preview, SKEncodedImageFormat.Jpeg, 82);
            ct.ThrowIfCancellationRequested();
            return new ProcessedPhoto(galleryBytes, thumbnailBytes, previewBytes, gallery.Width, gallery.Height, fingerprint);
        }, cancellationToken);

    // Deployment backfill computes only private fingerprints of already stored
    // photos. It neither republishes images nor performs contact recognition.
    public Task<PropertyImageFingerprint?> CreateFingerprintAsync(Stream input, CancellationToken cancellationToken = default) =>
        WithImageAsync(input, (gallery, ct) =>
        {
            ct.ThrowIfCancellationRequested();
            return PropertyImageFingerprint.Create(gallery);
        }, cancellationToken);

    private static async Task<T> WithImageAsync<T>(Stream input, Func<SKBitmap, CancellationToken, T> process,
        CancellationToken cancellationToken)
    {
        await ProcessingGate.WaitAsync(cancellationToken);
        try
        {
            using var gallery = await DecodeAsync(input, cancellationToken);
            cancellationToken.ThrowIfCancellationRequested();
            return process(gallery, cancellationToken);
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException or OverflowException or IOException)
        {
            throw InvalidImage();
        }
        catch (Exception error) when (error is DllNotFoundException or EntryPointNotFoundException or TypeInitializationException)
        {
            throw new ApiException(503, "A képfeldolgozás átmenetileg nem érhető el. Próbáld újra később.");
        }
        finally { ProcessingGate.Release(); }
    }

    private static async Task<SKBitmap> DecodeAsync(Stream input, CancellationToken cancellationToken)
    {
        using var bytes = new MemoryStream();
        var buffer = new byte[64 * 1024];
        while (true)
        {
            var read = await input.ReadAsync(buffer.AsMemory(), cancellationToken);
            if (read == 0) break;
            if (bytes.Length + read > MaximumFileBytes) throw TooLarge();
            bytes.Write(buffer, 0, read);
        }
        var encoded = bytes.ToArray();
        if (!SupportedMagic(encoded)) throw InvalidImage();
        cancellationToken.ThrowIfCancellationRequested();
        using var data = SKData.CreateCopy(encoded);
        using var codec = SKCodec.Create(data);
        if (codec is null || codec.EncodedFormat is not (SKEncodedImageFormat.Jpeg or SKEncodedImageFormat.Png or SKEncodedImageFormat.Webp)) throw InvalidImage();
        var original = codec.Info;
        if (original.Width <= 0 || original.Height <= 0 || (long)original.Width * original.Height > MaximumPixels) throw TooLarge();
        if (codec.FrameCount > 1) throw new ApiException(400, "Animált kép helyett állóképet válassz.");
        // JPEG codecs can decode directly to a smaller surface. Other formats remain bounded by the pixel limit.
        var sample = codec.GetScaledDimensions(Math.Min(1f, 1920f / Math.Max(original.Width, original.Height)));
        if (sample.Width <= 0 || sample.Height <= 0 || (long)sample.Width * sample.Height > MaximumPixels) throw InvalidImage();
        using var bitmap = new SKBitmap(new SKImageInfo(sample.Width, sample.Height, SKColorType.Bgra8888, SKAlphaType.Premul));
        if (codec.GetPixels(bitmap.Info, bitmap.GetPixels()) != SKCodecResult.Success) throw InvalidImage();
        cancellationToken.ThrowIfCancellationRequested();
        // SKImage.FromBitmap otherwise copies a mutable bitmap. At the accepted
        // 40 MP limit that unnecessary second surface alone costs about 153 MiB.
        bitmap.SetImmutable();
        var rotate = codec.EncodedOrigin is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;
        var width = rotate ? bitmap.Height : bitmap.Width; var height = rotate ? bitmap.Width : bitmap.Height;
        // Dispose the potentially forty-megapixel decode before native OCR
        // allocates its working buffers for the bounded oriented canvas.
        return Render(bitmap, codec.EncodedOrigin, width, height, 1920, false);
    }

    private static bool SupportedMagic(ReadOnlySpan<byte> bytes) =>
        bytes.Length >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff
        || bytes.Length >= 8 && bytes[..8].SequenceEqual(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 })
        || bytes.Length >= 12 && bytes[..4].SequenceEqual("RIFF"u8) && bytes.Slice(8, 4).SequenceEqual("WEBP"u8);

    private static SKBitmap Render(SKBitmap source, SKEncodedOrigin origin, int width, int height, int maximum, bool opaque)
    {
        var ratio = Math.Min(1d, (double)maximum / Math.Max(width, height));
        var output = new SKBitmap(new SKImageInfo(Math.Max(1, (int)Math.Round(width * ratio)), Math.Max(1, (int)Math.Round(height * ratio)),
            SKColorType.Bgra8888, opaque ? SKAlphaType.Opaque : SKAlphaType.Premul));
        try
        {
            using var canvas = new SKCanvas(output);
            canvas.Clear(opaque ? SKColors.White : SKColors.Transparent);
            canvas.Scale((float)output.Width / width, (float)output.Height / height);
            var w = source.Width; var h = source.Height;
            var matrix = origin switch {
                SKEncodedOrigin.TopRight => Matrix(-1, 0, w, 0, 1, 0),
                SKEncodedOrigin.BottomRight => Matrix(-1, 0, w, 0, -1, h),
                SKEncodedOrigin.BottomLeft => Matrix(1, 0, 0, 0, -1, h),
                SKEncodedOrigin.LeftTop => Matrix(0, 1, 0, 1, 0, 0),
                SKEncodedOrigin.RightTop => Matrix(0, -1, h, 1, 0, 0),
                SKEncodedOrigin.RightBottom => Matrix(0, -1, h, -1, 0, w),
                SKEncodedOrigin.LeftBottom => Matrix(0, 1, 0, -1, 0, w),
                _ => SKMatrix.Identity
            };
            canvas.Concat(in matrix);
            using var paint = new SKPaint { IsAntialias = true };
            // Explicit sampling avoids the retired FilterQuality API and keeps downscales deterministic.
            using var image = SKImage.FromBitmap(source);
            canvas.DrawImage(image, 0, 0, new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.None), paint);
            canvas.Flush();
            return output;
        }
        catch { output.Dispose(); throw; }
    }
    private static SKMatrix Matrix(float a, float b, float c, float d, float e, float f) => new() {
        ScaleX = a, SkewX = b, TransX = c, SkewY = d, ScaleY = e, TransY = f, Persp0 = 0, Persp1 = 0, Persp2 = 1
    };
    private static byte[] Encode(SKBitmap bitmap, SKEncodedImageFormat format, int quality)
    {
        using var image = SKImage.FromBitmap(bitmap);
        using var result = image.Encode(format, quality);
        if (result is null || result.Size == 0) throw InvalidImage();
        return result.ToArray();
    }
    private static ApiException InvalidImage() => new(400, "Nem olvasható kép. JPEG, PNG vagy WebP formátumú fényképet válassz.");
    private static ApiException TooLarge() => new(400, "A kép legfeljebb 15 MB és 40 megapixel lehet.");
}
