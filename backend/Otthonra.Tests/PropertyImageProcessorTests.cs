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
        using var paint = new SKPaint { IsAntialias = false };
        for (var y = 0; y < 8; y++)
        for (var x = 0; x < 8; x++)
        {
            var light = (x * 3 + y * 5 + x * y) % 7 < 3;
            paint.Color = light ? new SKColor(216, 225, 203) : new SKColor(39, 49, 61);
            canvas.DrawRect(x * width / 8f, y * height / 8f, width / 8f + 1, height / 8f + 1, paint);
        }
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
    [InlineData(1, 80, 40)] [InlineData(2, 80, 40)]
    [InlineData(3, 80, 40)] [InlineData(4, 80, 40)]
    [InlineData(5, 40, 80)] [InlineData(6, 40, 80)]
    [InlineData(7, 40, 80)] [InlineData(8, 40, 80)]
    public async Task JpegExifOrientationsAreAppliedBeforeCreatingHistoricalFingerprints(int origin, int width, int height)
    {
        var jpeg = Image(SKEncodedImageFormat.Jpeg);
        using var source = SKBitmap.Decode(jpeg);
        using var expected = new SKBitmap(new SKImageInfo(width, height, SKColorType.Bgra8888, SKAlphaType.Premul));
        for (var y = 0; y < height; y++)
        for (var x = 0; x < width; x++)
        {
            // Independent pixel coordinates protect all reflected and rotated
            // EXIF cases without exposing or encoding a backfill image.
            var (sx, sy) = origin switch {
                2 => (source.Width - 1 - x, y),
                3 => (source.Width - 1 - x, source.Height - 1 - y),
                4 => (x, source.Height - 1 - y),
                5 => (y, x),
                6 => (y, source.Height - 1 - x),
                7 => (source.Width - 1 - y, source.Height - 1 - x),
                8 => (source.Width - 1 - y, x),
                _ => (x, y)
            };
            expected.SetPixel(x, y, source.GetPixel(sx, sy));
        }
        using var stream = new MemoryStream(Orientation(jpeg, (ushort)origin));
        var result = await new PropertyImageProcessor().CreateFingerprintAsync(stream);
        Assert.NotNull(result);
        Assert.Equal(PropertyImageFingerprint.Create(expected), result);
        Assert.Equal(1, result.Version);
    }

    [Theory]
    [InlineData(SKEncodedImageFormat.Jpeg)] [InlineData(SKEncodedImageFormat.Png)] [InlineData(SKEncodedImageFormat.Webp)]
    public async Task KnownRasterFormatsCreateHistoricalFingerprintsForLargeImages(SKEncodedImageFormat format)
    {
        using var stream = new MemoryStream(Image(format, 3200, 1600));
        using var bounded = new MemoryStream(Image(format, 1920, 960));
        var processor = new PropertyImageProcessor();
        var result = await processor.CreateFingerprintAsync(stream);
        var reference = await processor.CreateFingerprintAsync(bounded);
        Assert.NotNull(result); Assert.NotNull(reference);
        Assert.Equal(1, result.Version);
        Assert.InRange(PropertyImageFingerprint.Distance(result.DifferenceHash, reference.DifferenceHash), 0, 3);
        Assert.InRange(PropertyImageFingerprint.Distance(result.AverageHash, reference.AverageHash), 0, 6);
    }

    [Fact]
    public async Task TransparentImagesDoNotFabricateHistoricalFingerprintEvidence()
    {
        using var bitmap = new SKBitmap(40, 20); bitmap.Erase(SKColors.Transparent);
        using var image = SKImage.FromBitmap(bitmap); using var png = image.Encode(SKEncodedImageFormat.Png, 100);
        using var stream = new MemoryStream(png.ToArray());
        Assert.Null(await new PropertyImageProcessor().CreateFingerprintAsync(stream));
    }

    [Theory]
    [InlineData("")] [InlineData("<svg><script>alert('canary')</script></svg>")] [InlineData("GIF89a")]
    [InlineData("%PDF-1.0")] [InlineData("RIFF0000WEBPbroken")]
    public async Task UnsupportedOrTruncatedFilesHaveOnlyASafeValidationError(string content)
    {
        using var input = new MemoryStream(Encoding.UTF8.GetBytes(content));
        var error = await Assert.ThrowsAsync<ApiException>(() => new PropertyImageProcessor().CreateFingerprintAsync(input));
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
        var error = await Assert.ThrowsAsync<ApiException>(() => new PropertyImageProcessor().CreateFingerprintAsync(input));
        Assert.Equal(400, error.Status); Assert.Contains("megapixel", error.Message);
    }

    [Fact]
    public async Task OversizedNonseekableStreamsAreRejectedAndCancelledCallsDoNotHoldTheGlobalGate()
    {
        using var oversized = new NonseekableBytes(PropertyImageProcessor.MaximumFileBytes + 1);
        Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => new PropertyImageProcessor().CreateFingerprintAsync(oversized))).Status);
        using var stop = new CancellationTokenSource(); stop.Cancel();
        using var empty = new MemoryStream();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new PropertyImageProcessor().CreateFingerprintAsync(empty, stop.Token));
        using var valid = new MemoryStream(Image(SKEncodedImageFormat.Png));
        Assert.NotNull(await new PropertyImageProcessor().CreateFingerprintAsync(valid));
    }

    [Fact]
    public async Task SeekableInputIsDecodedDirectlyFromItsCurrentPositionAndRemainsCallerOwned()
    {
        var image = Image(SKEncodedImageFormat.Png);
        using var input = new ObservedStream(new byte[] { 1, 2, 3, 4 }.Concat(image).ToArray());
        input.Position = 4;

        var fingerprint = await new PropertyImageProcessor().CreateFingerprintAsync(input);

        Assert.NotNull(fingerprint); Assert.Equal(1, fingerprint.Version);
        Assert.True(input.SynchronousReads > 0, "Skia should read the caller's seekable stream directly.");
        Assert.True(input.CanRead);
        Assert.False(input.Disposed);
        input.Position = 4;
        Assert.Equal(137, input.ReadByte());
    }

    [Fact]
    public async Task NonseekableChunkedInputUsesOneRewindBufferWithoutTakingCallerOwnership()
    {
        using var input = new ObservedStream(Image(SKEncodedImageFormat.Png), seekable: false);

        var fingerprint = await new PropertyImageProcessor().CreateFingerprintAsync(input);

        Assert.NotNull(fingerprint); Assert.Equal(1, fingerprint.Version);
        Assert.Equal(0, input.SynchronousReads);
        Assert.False(input.Disposed);
        Assert.True(input.CanRead);
    }

    [Fact]
    public async Task ActualSeekableByteLimitCannotBeBypassedByAnUnderreportedLength()
    {
        using var input = new ObservedStream(new byte[PropertyImageProcessor.MaximumFileBytes + 1],
            reportedLength: PropertyImageProcessor.MaximumFileBytes);
        var error = await Assert.ThrowsAsync<ApiException>(() => new PropertyImageProcessor().CreateFingerprintAsync(input));

        Assert.Equal(400, error.Status);
        Assert.Contains("15 MB", error.Message);
        Assert.False(input.Disposed);
    }

    [Fact]
    public async Task TruncatedDeclaredLengthFailsSafelyAndDoesNotCloseTheCallerStream()
    {
        var bytes = Image(SKEncodedImageFormat.Png);
        using var input = new ObservedStream(bytes, reportedLength: bytes.Length + 1);
        Assert.Equal(400, (await Assert.ThrowsAsync<ApiException>(() => new PropertyImageProcessor().CreateFingerprintAsync(input))).Status);
        Assert.False(input.Disposed);
    }

    [Fact]
    public async Task AStreamReadFailureInsideTheNativeCodecReturnsOnlyASafeValidationError()
    {
        using var input = new ObservedStream(Image(SKEncodedImageFormat.Png),
            synchronousFailure: new IOException("private-canary native stream failure"));
        var error = await Assert.ThrowsAsync<ApiException>(() => new PropertyImageProcessor().CreateFingerprintAsync(input));
        Assert.Equal(400, error.Status);
        Assert.Null(error.InnerException);
        Assert.DoesNotContain("private-canary", error.Message);
        Assert.False(input.Disposed);
    }

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public async Task NativeReadCancellationCannotEscapeTheCallbackAndTheCallerTokenTakesPrecedence(bool cancelCaller)
    {
        using var stop = new CancellationTokenSource();
        using var input = new ObservedStream(Image(SKEncodedImageFormat.Png),
            synchronousFailure: new OperationCanceledException("private-canary unrelated stream cancellation"),
            onSynchronousRead: cancelCaller ? stop.Cancel : null);
        if (cancelCaller)
        {
            var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
                new PropertyImageProcessor().CreateFingerprintAsync(input, stop.Token));
            Assert.Equal(stop.Token, error.CancellationToken);
            Assert.Null(error.InnerException);
            Assert.DoesNotContain("private-canary", error.Message);
        }
        else
        {
            var error = await Assert.ThrowsAsync<ApiException>(() =>
                new PropertyImageProcessor().CreateFingerprintAsync(input, stop.Token));
            Assert.Equal(400, error.Status);
            Assert.Null(error.InnerException);
            Assert.DoesNotContain("private-canary", error.Message);
        }
        Assert.False(input.Disposed);
    }

    [Fact]
    public async Task FingerprintDecodingUsesTheCpuBoundAndAWaitingCancellationReleasesNoActivePermit()
    {
        Assert.Equal(Math.Clamp(Environment.ProcessorCount, 1, 2), PropertyImageProcessor.MaximumConcurrentWork);
        var bytes = Image(SKEncodedImageFormat.Png);
        using var entered = new CountdownEvent(PropertyImageProcessor.MaximumConcurrentWork);
        using var finish = new ManualResetEventSlim();
        var active = 0;
        var peak = 0;
        var workers = Enumerable.Range(0, PropertyImageProcessor.MaximumConcurrentWork).Select(_ =>
            Task.Factory.StartNew(async () => {
                var firstRead = 0;
                using var input = new ObservedStream(bytes, onSynchronousRead: () => {
                    if (Interlocked.Exchange(ref firstRead, 1) != 0) return;
                    var concurrent = Interlocked.Increment(ref active);
                    lock (entered) peak = Math.Max(peak, concurrent);
                    entered.Signal();
                    try { Assert.True(finish.Wait(TimeSpan.FromSeconds(15))); }
                    finally { Interlocked.Decrement(ref active); }
                });
                return await new PropertyImageProcessor().CreateFingerprintAsync(input);
            }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default).Unwrap()).ToArray();
        try
        {
            Assert.True(entered.Wait(TimeSpan.FromSeconds(15)));
            using var stop = new CancellationTokenSource();
            using var waitingInput = new MemoryStream(bytes);
            var waiting = new PropertyImageProcessor().CreateFingerprintAsync(waitingInput, stop.Token);
            Assert.False(waiting.IsCompleted);
            stop.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => waiting);
            Assert.Equal(PropertyImageProcessor.MaximumConcurrentWork, active);
        }
        finally { finish.Set(); await Task.WhenAll(workers); }
        Assert.Equal(PropertyImageProcessor.MaximumConcurrentWork, peak);
        using var retry = new MemoryStream(bytes);
        Assert.NotNull(await new PropertyImageProcessor().CreateFingerprintAsync(retry));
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
    private sealed class ObservedStream : MemoryStream
    {
        private readonly byte[] bytes;
        private readonly bool seekable;
        private readonly long? reportedLength;
        private readonly Exception? synchronousFailure;
        private readonly Action? onSynchronousRead;
        public ObservedStream(byte[] bytes, bool seekable = true, long? reportedLength = null,
            Exception? synchronousFailure = null, Action? onSynchronousRead = null) : base(bytes)
        {
            this.bytes = bytes;
            this.seekable = seekable;
            this.reportedLength = reportedLength;
            this.synchronousFailure = synchronousFailure;
            this.onSynchronousRead = onSynchronousRead;
        }
        public int SynchronousReads { get; private set; }
        public bool Disposed { get; private set; }
        public override bool CanSeek => seekable && base.CanSeek;
        public override long Length => reportedLength ?? base.Length;
        public override int Read(byte[] buffer, int offset, int count)
        {
            SynchronousReads++;
            onSynchronousRead?.Invoke();
            if (synchronousFailure is not null) throw synchronousFailure;
            return base.Read(buffer, offset, count);
        }
        public override int Read(Span<byte> buffer)
        {
            SynchronousReads++;
            onSynchronousRead?.Invoke();
            if (synchronousFailure is not null) throw synchronousFailure;
            return base.Read(buffer);
        }
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var read = (int)Math.Min(bytes.Length - base.Position, Math.Min(buffer.Length, seekable ? buffer.Length : 7));
            bytes.AsMemory((int)base.Position, read).CopyTo(buffer);
            base.Position += read;
            return ValueTask.FromResult(read);
        }
        protected override void Dispose(bool disposing) { Disposed = true; base.Dispose(disposing); }
    }
}
