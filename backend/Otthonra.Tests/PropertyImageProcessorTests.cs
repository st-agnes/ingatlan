using System.Buffers.Binary;
using System.Text;
using Otthonra.Api;
using SkiaSharp;
using Xunit;

namespace Otthonra.Tests;

public class PropertyImageProcessorTests
{
    private static byte[] Image(SKEncodedImageFormat format, int width = 80, int height = 40)
    {
        using var bitmap = new SKBitmap(width, height);
        using var canvas = new SKCanvas(bitmap);
        canvas.Clear(SKColors.Transparent);
        using var paint = new SKPaint { Color = SKColors.Red };
        canvas.DrawRect(0, 0, width / 2f, height / 2f, paint);
        paint.Color = SKColors.Green; canvas.DrawRect(width / 2f, 0, width / 2f, height / 2f, paint);
        paint.Color = SKColors.Blue; canvas.DrawRect(0, height / 2f, width / 2f, height / 2f, paint);
        paint.Color = SKColors.Yellow; canvas.DrawRect(width / 2f, height / 2f, width / 2f, height / 2f, paint);
        using var image = SKImage.FromBitmap(bitmap); using var data = image.Encode(format, 95);
        return data.ToArray();
    }
    private static byte[] Orientation(byte[] jpeg, ushort orientation)
    {
        using var payload = new MemoryStream(); using var writer = new BinaryWriter(payload, Encoding.UTF8, leaveOpen: true);
        writer.Write("Exif\0\0"u8); writer.Write("II"u8); writer.Write((ushort)42); writer.Write((uint)8);
        writer.Write((ushort)1); writer.Write((ushort)0x112); writer.Write((ushort)3); writer.Write((uint)1);
        writer.Write(orientation); writer.Write((ushort)0); writer.Write((uint)0);
        using var result = new MemoryStream(); result.Write(jpeg.AsSpan(0, 2)); result.Write(new byte[] { 0xff, 0xe1, 0, 34 });
        result.Write(payload.ToArray());
        var comment = "PRIVATE GPS AND ADDRESS canary"u8.ToArray();
        result.Write(new byte[] { 0xff, 0xfe, 0, (byte)(comment.Length + 2) }); result.Write(comment); result.Write(jpeg.AsSpan(2));
        return result.ToArray();
    }

    [Theory]
    [InlineData(1, 80, 40, "red")] [InlineData(2, 80, 40, "green")]
    [InlineData(3, 80, 40, "yellow")] [InlineData(4, 80, 40, "blue")]
    [InlineData(5, 40, 80, "red")] [InlineData(6, 40, 80, "blue")]
    [InlineData(7, 40, 80, "yellow")] [InlineData(8, 40, 80, "green")]
    public async Task JpegExifOrientationsAreAppliedToPixelsAndPrivateMetadataIsDiscarded(int origin, int width, int height, string corner)
    {
        using var stream = new MemoryStream(Orientation(Image(SKEncodedImageFormat.Jpeg), (ushort)origin));
        var result = await new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(stream);
        Assert.Equal(width, result.Width); Assert.Equal(height, result.Height);
        foreach (var bytes in new[] { result.Gallery, result.Thumbnail, result.Preview })
        {
            Assert.DoesNotContain("PRIVATE GPS", Encoding.Latin1.GetString(bytes)); Assert.DoesNotContain("Exif", Encoding.Latin1.GetString(bytes));
            using var image = SKBitmap.Decode(bytes); Assert.NotNull(image);
            Assert.Equal(width, image.Width); Assert.Equal(height, image.Height);
            var pixel = image.GetPixel(width / 4, height / 4);
            switch (corner)
            {
                case "red": Assert.True(pixel.Red > 180 && pixel.Green < 80 && pixel.Blue < 80); break;
                case "green": Assert.True(pixel.Green > 80 && pixel.Red < 80 && pixel.Blue < 80); break;
                case "blue": Assert.True(pixel.Blue > 180 && pixel.Red < 80 && pixel.Green < 80); break;
                default: Assert.True(pixel.Red > 180 && pixel.Green > 180 && pixel.Blue < 80); break;
            }
        }
    }

    [Theory]
    [InlineData(2, 80, 40, "green")]
    [InlineData(6, 40, 80, "blue")]
    [InlineData(7, 40, 80, "yellow")]
    public async Task RedactionReceivesTheOrientedPixelsAndItsMaskReachesEveryMetadataFreeVariant(int origin, int width, int height, string corner)
    {
        var redactor = new InspectingRedactor(bitmap => {
            Assert.Equal(width, bitmap.Width); Assert.Equal(height, bitmap.Height);
            var first = bitmap.GetPixel(width / 4, height / 4);
            if (corner == "green") Assert.True(first.Green > 80 && first.Red < 80 && first.Blue < 80);
            else if (corner == "blue") Assert.True(first.Blue > 180 && first.Red < 80 && first.Green < 80);
            else Assert.True(first.Red > 180 && first.Green > 180 && first.Blue < 80);
            using var canvas = new SKCanvas(bitmap);
            using var paint = new SKPaint { Color = SKColors.Magenta };
            canvas.DrawRect(0, 0, width / 2f, height / 2f, paint);
        });
        using var stream = new MemoryStream(Orientation(Image(SKEncodedImageFormat.Jpeg), (ushort)origin));
        var result = await new PropertyImageProcessor(redactor).ProcessAsync(stream);

        Assert.Equal(1, redactor.Calls);
        foreach (var bytes in new[] { result.Gallery, result.Thumbnail, result.Preview })
        {
            Assert.DoesNotContain("PRIVATE GPS", Encoding.Latin1.GetString(bytes));
            Assert.DoesNotContain("Exif", Encoding.Latin1.GetString(bytes));
            using var output = SKBitmap.Decode(bytes);
            Assert.NotNull(output); Assert.Equal(width, output.Width); Assert.Equal(height, output.Height);
            var masked = output.GetPixel(width / 4, height / 4);
            Assert.True(masked.Red > 180 && masked.Blue > 180 && masked.Green < 70);
        }
    }

    [Theory]
    [InlineData(SKEncodedImageFormat.Jpeg)] [InlineData(SKEncodedImageFormat.Png)] [InlineData(SKEncodedImageFormat.Webp)]
    public async Task KnownRasterFormatsProduceBoundedWebpVariantsAndAJpegPreview(SKEncodedImageFormat format)
    {
        using var stream = new MemoryStream(Image(format, 3200, 1600));
        var result = await new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(stream);
        Assert.True(result.Width <= 1920); Assert.Equal(result.Width / 2, result.Height);
        foreach (var (bytes, limit, expected) in new[] { (result.Gallery, 1920, SKEncodedImageFormat.Webp),
            (result.Thumbnail, 480, SKEncodedImageFormat.Webp), (result.Preview, 1200, SKEncodedImageFormat.Jpeg) })
        {
            using var data = SKData.CreateCopy(bytes); using var codec = SKCodec.Create(data);
            Assert.NotNull(codec); Assert.Equal(expected, codec.EncodedFormat);
            Assert.True(Math.Max(codec.Info.Width, codec.Info.Height) <= limit); Assert.Equal(codec.Info.Width / 2, codec.Info.Height);
            Assert.Equal(SKEncodedOrigin.TopLeft, codec.EncodedOrigin);
        }
    }

    [Fact]
    public async Task TransparencyIsKeptInWebpAndFlattenedOntoWhiteForJpeg()
    {
        using var bitmap = new SKBitmap(40, 20); bitmap.Erase(SKColors.Transparent);
        using var image = SKImage.FromBitmap(bitmap); using var png = image.Encode(SKEncodedImageFormat.Png, 100);
        using var stream = new MemoryStream(png.ToArray()); var result = await new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(stream);
        using var gallery = SKBitmap.Decode(result.Gallery); using var preview = SKBitmap.Decode(result.Preview);
        Assert.Equal((byte)0, gallery.GetPixel(10, 10).Alpha);
        var white = preview.GetPixel(10, 10); Assert.Equal((byte)255, white.Alpha);
        Assert.True(white.Red > 245 && white.Green > 245 && white.Blue > 245);
    }

    [Theory]
    [InlineData("")] [InlineData("<svg><script>alert('canary')</script></svg>")] [InlineData("GIF89a")]
    [InlineData("%PDF-1.0")] [InlineData("RIFF0000WEBPbroken")]
    public async Task UnsupportedOrTruncatedFilesHaveOnlyASafeValidationError(string content)
    {
        using var input = new MemoryStream(Encoding.UTF8.GetBytes(content));
        var error = await Assert.ThrowsAsync<ApiException>(() => new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(input));
        Assert.Equal(400, error.Status); Assert.Null(error.InnerException); Assert.DoesNotContain("canary", error.Message);
    }

    [Fact]
    public async Task OversizedDimensionsAreRejectedFromTheHeaderBeforePixelAllocation()
    {
        var png = Image(SKEncodedImageFormat.Png, 1, 1);
        BinaryPrimitives.WriteUInt32BigEndian(png.AsSpan(16, 4), 8000); BinaryPrimitives.WriteUInt32BigEndian(png.AsSpan(20, 4), 5001);
        // PNG IHDR checksum: fixture remains a valid dimension header, while its tiny pixels cannot fill that surface.
        uint crc = uint.MaxValue;
        for (var index = 12; index < 29; index++)
        {
            crc ^= png[index];
            for (var bit = 0; bit < 8; bit++) crc = (crc >> 1) ^ ((crc & 1) != 0 ? 0xedb88320u : 0u);
        }
        BinaryPrimitives.WriteUInt32BigEndian(png.AsSpan(29, 4), ~crc);
        using var input = new MemoryStream(png);
        var error = await Assert.ThrowsAsync<ApiException>(() => new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(input));
        Assert.Equal(400, error.Status); Assert.Contains("megapixel", error.Message);
    }

    [Fact]
    public async Task OversizedNonseekableStreamsAreRejectedAndCancelledCallsDoNotHoldTheGlobalGate()
    {
        using var oversized = new NonseekableBytes(PropertyImageProcessor.MaximumFileBytes + 1);
        Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(oversized))).Status);
        using var stop = new CancellationTokenSource(); stop.Cancel();
        using var empty = new MemoryStream();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(empty, stop.Token));
        using var valid = new MemoryStream(Image(SKEncodedImageFormat.Png));
        Assert.NotEmpty((await new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(valid)).Gallery);
    }
    private sealed class NoOpRedactor : IPhotoContactRedactor
    {
        public void Redact(SKBitmap bitmap, CancellationToken cancellationToken) => cancellationToken.ThrowIfCancellationRequested();
    }
    private sealed class InspectingRedactor(Action<SKBitmap> inspect) : IPhotoContactRedactor
    {
        public int Calls { get; private set; }
        public void Redact(SKBitmap bitmap, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Calls++;
            inspect(bitmap);
        }
    }
    private sealed class NonseekableBytes(int size) : Stream
    {
        private int remaining = size;
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override int Read(byte[] buffer, int offset, int count) { var n = Math.Min(remaining, count); Array.Clear(buffer, offset, n); remaining -= n; return n; }
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested(); var n = Math.Min(remaining, buffer.Length); buffer.Span[..n].Clear(); remaining -= n; return ValueTask.FromResult(n);
        }
        public override void Flush() => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
