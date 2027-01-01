using SkiaSharp;
using System.Runtime.InteropServices;

namespace Otthonra.Api;

public sealed record ProcessedPhoto(byte[] Gallery, byte[] Thumbnail, byte[] Preview, int Width, int Height,
    PropertyImageFingerprint? Fingerprint = null);

/// <summary>Decode known raster formats once, apply orientation, and emit metadata-free bounded derivatives.</summary>
public sealed class PropertyImageProcessor
{
    public const int MaximumFileBytes = 15 * 1024 * 1024;
    public const long MaximumPixels = 40_000_000;
    public static readonly int MaximumConcurrentWork = Math.Clamp(Environment.ProcessorCount, 1, 2);
    private static readonly SemaphoreSlim ProcessingGate = new(MaximumConcurrentWork, MaximumConcurrentWork);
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
            byte[] thumbnailBytes;
            using (var thumb = Render(gallery, SKEncodedOrigin.TopLeft, gallery.Width, gallery.Height, 480, false))
            {
                thumb.SetImmutable();
                thumbnailBytes = Encode(thumb, SKEncodedImageFormat.Webp, 76);
            }
            ct.ThrowIfCancellationRequested();
            using var preview = Render(gallery, SKEncodedOrigin.TopLeft, gallery.Width, gallery.Height, 1200, true);
            preview.SetImmutable();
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
        // HTTP form files and backfill buffers are already seekable. Decode them
        // directly, without a second MemoryStream, ToArray and native SKData copy.
        // An arbitrary nonseekable caller needs just one bounded rewind buffer.
        using var buffered = input.CanSeek ? null : new MemoryStream();
        if (buffered is not null)
        {
            var buffer = new byte[64 * 1024];
            while (true)
            {
                var read = await input.ReadAsync(buffer.AsMemory(), cancellationToken);
                if (read == 0) break;
                if (buffered.Length + read > MaximumFileBytes) throw TooLarge();
                buffered.Write(buffer, 0, read);
            }
            buffered.Position = 0;
        }
        else
        {
            var start = input.Position;
            var declaredLength = input.Length - start;
            if (declaredLength < 0) throw InvalidImage();
            if (declaredLength > MaximumFileBytes) throw TooLarge();
            var buffer = new byte[64 * 1024];
            long actualLength = 0;
            while (true)
            {
                var read = await input.ReadAsync(buffer.AsMemory(), cancellationToken);
                if (read == 0) break;
                actualLength += read;
                if (actualLength > MaximumFileBytes) throw TooLarge();
            }
            if (actualLength != declaredLength) throw InvalidImage();
            input.Position = start;
        }
        using var encoded = new BoundedImageStream(buffered ?? input);
        var magic = new byte[12];
        var length = 0;
        while (length < magic.Length)
        {
            var read = await encoded.ReadAsync(magic.AsMemory(length), cancellationToken);
            if (read == 0) break;
            length += read;
        }
        if (!SupportedMagic(magic.AsSpan(0, length))) throw InvalidImage();
        encoded.Position = 0;
        cancellationToken.ThrowIfCancellationRequested();
        using var nativeStream = new ImageCodecStream(encoded);
        using var codec = SKCodec.Create(nativeStream);
        cancellationToken.ThrowIfCancellationRequested();
        if (nativeStream.Failed || codec is null || codec.EncodedFormat is not (SKEncodedImageFormat.Jpeg or SKEncodedImageFormat.Png or SKEncodedImageFormat.Webp)) throw InvalidImage();
        var original = codec.Info;
        if (original.Width <= 0 || original.Height <= 0 || (long)original.Width * original.Height > MaximumPixels) throw TooLarge();
        var frameCount = codec.FrameCount;
        cancellationToken.ThrowIfCancellationRequested();
        if (nativeStream.Failed) throw InvalidImage();
        if (frameCount > 1) throw new ApiException(400, "Animált kép helyett állóképet válassz.");
        // JPEG codecs can decode directly to a smaller surface. Other formats remain bounded by the pixel limit.
        var sample = codec.GetScaledDimensions(Math.Min(1f, 1920f / Math.Max(original.Width, original.Height)));
        if (sample.Width <= 0 || sample.Height <= 0 || (long)sample.Width * sample.Height > MaximumPixels) throw InvalidImage();
        using var bitmap = new SKBitmap(new SKImageInfo(sample.Width, sample.Height, SKColorType.Bgra8888, SKAlphaType.Premul));
        var decoded = codec.GetPixels(bitmap.Info, bitmap.GetPixels());
        cancellationToken.ThrowIfCancellationRequested();
        if (decoded != SKCodecResult.Success || nativeStream.Failed) throw InvalidImage();
        // SKImage.FromBitmap otherwise copies a mutable bitmap. At the accepted
        // 40 MP limit that unnecessary second surface alone costs about 153 MiB.
        bitmap.SetImmutable();
        var rotate = codec.EncodedOrigin is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;
        var width = rotate ? bitmap.Height : bitmap.Width; var height = rotate ? bitmap.Width : bitmap.Height;
        // Dispose the potentially forty-megapixel decode before native OCR
        // allocates its working buffers for the bounded oriented canvas.
        return Render(bitmap, codec.EncodedOrigin, width, height, 1920, false);
    }

    // Skia owns this view, never the caller's stream. Relative seeks preserve
    // decoding from the caller's current position and cannot leave the accepted
    // image segment, including when a codec rewinds to inspect later frames.
    private sealed class BoundedImageStream : Stream
    {
        private readonly Stream input;
        private readonly long start;
        private readonly long length;

        public BoundedImageStream(Stream input)
        {
            this.input = input;
            start = input.Position;
            length = input.Length - start;
            if (length < 0) throw InvalidImage();
            if (length > MaximumFileBytes) throw TooLarge();
        }

        public override bool CanRead => input.CanRead;
        public override bool CanSeek => true;
        public override bool CanWrite => false;
        public override long Length => length;
        public override long Position { get => input.Position - start; set => Seek(value, SeekOrigin.Begin); }
        public override int Read(byte[] buffer, int offset, int count) =>
            input.Read(buffer, offset, (int)Math.Min(count, Math.Max(0, length - Position)));
        public override int Read(Span<byte> buffer) =>
            input.Read(buffer[..(int)Math.Min(buffer.Length, Math.Max(0, length - Position))]);
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
            input.ReadAsync(buffer[..(int)Math.Min(buffer.Length, Math.Max(0, length - Position))], cancellationToken);
        public override long Seek(long offset, SeekOrigin origin)
        {
            var position = origin switch {
                SeekOrigin.Begin => offset,
                SeekOrigin.Current => checked(Position + offset),
                SeekOrigin.End => checked(length + offset),
                _ => throw new ArgumentOutOfRangeException(nameof(origin))
            };
            if (position < 0 || position > length) throw new IOException("Invalid image stream position.");
            input.Position = checked(start + position);
            return position;
        }
        public override void Flush() => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    // Managed stream exceptions must not escape a reverse native callback.
    // Malformed offsets simply fail a seek; real read failures invalidate the
    // entire decode even if a codec can otherwise recover a partial image.
    private sealed class ImageCodecStream : SKManagedStream
    {
        private readonly BoundedImageStream input;
        private readonly byte[] scratch = new byte[64 * 1024];
        public ImageCodecStream(BoundedImageStream input) : base(input, disposeManagedStream: false) => this.input = input;
        public bool Failed { get; private set; }
        protected override IntPtr OnRead(IntPtr buffer, IntPtr size)
        {
            try
            {
                var requested = size.ToInt64();
                if (requested < 0) { Failed = true; return IntPtr.Zero; }
                var count = (int)Math.Min(requested, Math.Max(0, input.Length - input.Position));
                var total = 0;
                while (total < count)
                {
                    var read = input.Read(scratch, 0, Math.Min(scratch.Length, count - total));
                    if (read == 0) break;
                    if (buffer != IntPtr.Zero) Marshal.Copy(scratch, 0, IntPtr.Add(buffer, total), read);
                    total += read;
                }
                return (IntPtr)total;
            }
            catch (Exception error) when (IsStreamFailure(error)) { Failed = true; return IntPtr.Zero; }
        }
        protected override IntPtr OnPeek(IntPtr buffer, IntPtr size)
        {
            try
            {
                var position = input.Position;
                var read = OnRead(buffer, size);
                input.Position = position;
                return read;
            }
            catch (Exception error) when (IsStreamFailure(error)) { Failed = true; return IntPtr.Zero; }
        }
        protected override bool OnSeek(IntPtr position)
        {
            try
            {
                var target = position.ToInt64();
                if (target < 0 || target > input.Length) return false;
                input.Position = target;
                return true;
            }
            catch (Exception error) when (IsStreamFailure(error)) { Failed = true; return false; }
        }
        protected override bool OnMove(int offset)
        {
            try { return OnSeek((IntPtr)checked(input.Position + offset)); }
            catch (Exception error) when (IsStreamFailure(error)) { Failed = true; return false; }
        }
        protected override bool OnRewind() => OnSeek(IntPtr.Zero);
        // A codec may use this one seekable view, but may not create an unsafe
        // stock wrapper over it or outlive the caller's processing operation.
        protected override IntPtr OnDuplicate() => IntPtr.Zero;
        protected override IntPtr OnFork() => IntPtr.Zero;
        private static bool IsStreamFailure(Exception error) =>
            error is IOException or ArgumentException or InvalidOperationException or NotSupportedException or OverflowException or OperationCanceledException;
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
