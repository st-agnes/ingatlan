using Otthonra.Api;
using SkiaSharp;
using Xunit;

namespace Otthonra.Tests;

public class PhotoContactRedactionTests
{
    [Theory]
    [InlineData("+36", "(30)", "123-4567")]
    [InlineData("06", "1", "234", "5678")]
    [InlineData("+36-70-123-4567")]
    [InlineData("+44", "20", "7946", "0958")]
    [InlineData("seller@example.hu")]
    [InlineData("_seller@example.hu")]
    [InlineData("seller_@example.hu")]
    [InlineData("seller++flat@example.hu")]
    [InlineData("seller@xn--example.hu")]
    [InlineData("info", "@", "lakas", ".", "hu")]
    [InlineData("seller.name", "+", "flat", "@", "example", ".", "com")]
    public void ContactMatchingCombinesAdjacentOcrFragmentsAndCoversEveryCharacter(params string[] fragments)
    {
        var words = Words(fragments);
        var areas = TesseractPhotoContactRedactor.FindAreas(words, 1800, 100);

        Assert.Contains(areas, area => Covers(area, words[0].Bounds) && Covers(area, words[^1].Bounds));
        Assert.All(areas, area => AssertClipped(area, 1800, 100));
    }

    [Theory]
    [InlineData("52.900.000 Ft")]
    [InlineData("36 000 000 Ft")]
    [InlineData("2026-12-24")]
    [InlineData("06.01.2026")]
    [InlineData("2026. 12. 24.")]
    [InlineData("30 m2")]
    [InlineData("1000 m²")]
    [InlineData("2,5 szoba")]
    [InlineData("HRSZ: 12345/67")]
    [InlineData("Világos nappali és tágas erkély")]
    [InlineData("seller@@example.hu")]
    [InlineData("seller@example")]
    [InlineData("+36 (() --")]
    public void PricesAreasDatesAndOrdinaryPropertyTextAreNotContacts(string text)
    {
        Assert.Empty(TesseractPhotoContactRedactor.FindAreas(Words(text.Split(' ')), 1800, 100));
    }

    [Fact]
    public void ContactMatchingKeepsLineAndPhysicalGapBoundaries()
    {
        var splitEmail = new[] {
            new PhotoOcrWord("seller", new(10, 10, 80, 35), 1, 100),
            new PhotoOcrWord("@", new(84, 40, 100, 65), 2, 100),
            new PhotoOcrWord("example.hu", new(104, 40, 230, 65), 2, 100)
        };
        var splitPhone = new[] {
            new PhotoOcrWord("+36", new(10, 10, 50, 35), 1, 100),
            new PhotoOcrWord("(30)", new(10, 40, 60, 65), 2, 100),
            new PhotoOcrWord("123-4567", new(10, 70, 110, 95), 3, 100)
        };
        var distantEmail = new[] {
            new PhotoOcrWord("seller", new(10, 10, 80, 35), 1, 100),
            new PhotoOcrWord("@example.hu", new(700, 10, 850, 35), 1, 100)
        };

        Assert.Empty(TesseractPhotoContactRedactor.FindAreas(splitEmail, 1000, 100));
        Assert.Empty(TesseractPhotoContactRedactor.FindAreas(splitPhone, 1000, 100));
        Assert.Empty(TesseractPhotoContactRedactor.FindAreas(distantEmail, 1000, 100));
    }

    [Fact]
    public void MatchingPadsAndClipsContactBoundsWithoutIncludingUnrelatedWords()
    {
        var words = new[] {
            new PhotoOcrWord("Eladó", new(10, 30, 70, 60), 1, 100),
            new PhotoOcrWord("seller@example.hu", new(85, 30, 300, 60), 1, 0),
            new PhotoOcrWord("lakás", new(315, 30, 380, 60), 1, 100)
        };
        var area = Assert.Single(TesseractPhotoContactRedactor.FindAreas(words, 400, 100));
        Assert.True(area.Left < 85 && area.Top < 30 && area.Right > 300 && area.Bottom > 60);
        Assert.False(area.Contains(40, 45));
        Assert.False(area.Contains(345, 45));

        var clipped = Assert.Single(TesseractPhotoContactRedactor.FindAreas(new[] {
            new PhotoOcrWord("seller@example.hu", new(-10, -8, 120, 40), 1, 100)
        }, 100, 30));
        Assert.Equal(new SKRectI(0, 0, 100, 30), clipped);
        Assert.Empty(TesseractPhotoContactRedactor.FindAreas(new[] {
            new PhotoOcrWord("seller@example.hu", new(150, 5, 200, 25), 1, 100),
            new PhotoOcrWord("+36 30 123 4567", new(5, 5, 5, 25), 2, 100)
        }, 100, 30));
    }

    [Fact]
    public void PathologicalOcrInputFailsClosedWithASafeBoundedError()
    {
        var secret = "private-canary@" + new string('a', 250) + ".hu";
        var oversizedWord = Assert.Throws<ApiException>(() => TesseractPhotoContactRedactor.FindAreas(
            new[] { new PhotoOcrWord(secret, new(1, 1, 10, 10), 1, 100) }, 100, 100));
        var tooManyWords = Assert.Throws<ApiException>(() => TesseractPhotoContactRedactor.FindAreas(
            Enumerable.Range(0, 4097).Select(index => new PhotoOcrWord("word", new(1, 1, 10, 10), index, 100)).ToArray(), 100, 100));
        var oversizedRun = Assert.Throws<ApiException>(() => TesseractPhotoContactRedactor.FindAreas(
            Words(Enumerable.Repeat(new string('a', 64), 130).ToArray()), 1_000_000, 100));
        foreach (var error in new[] { oversizedWord, tooManyWords, oversizedRun })
        {
            Assert.Equal(503, error.Status);
            Assert.DoesNotContain("private-canary", error.Message);
            Assert.Null(error.InnerException);
        }
    }

    [Fact]
    public void RedactorBlursOnlyTheMatchedRegionAndKeepsSurroundingPixels()
    {
        using var bitmap = ContactPattern();
        bitmap.SetPixel(350, 130, SKColors.Transparent);
        using var original = bitmap.Copy();
        var recognizer = new FixedRecognizer(new[] { new PhotoOcrWord("seller@example.hu", new(100, 40, 300, 90), 1, 100) });

        new TesseractPhotoContactRedactor(recognizer).Redact(bitmap, CancellationToken.None);

        Assert.Equal(1, recognizer.Calls);
        Assert.True(ChangedPixels(original, bitmap, new(100, 40, 300, 90)) > 1000);
        Assert.Equal(original.GetPixel(20, 20), bitmap.GetPixel(20, 20));
        Assert.Equal(original.GetPixel(350, 130), bitmap.GetPixel(350, 130));
        Assert.Equal((byte)255, bitmap.GetPixel(200, 65).Alpha);
    }

    [Fact]
    public void RecognitionFailuresExposeOnlyASafeErrorAndDoNotPretendToFinishRedaction()
    {
        using var bitmap = ContactPattern();
        using var original = bitmap.Copy();
        var error = Assert.Throws<ApiException>(() => new TesseractPhotoContactRedactor(new FailingRecognizer()).Redact(bitmap, CancellationToken.None));

        Assert.Equal(503, error.Status);
        Assert.DoesNotContain("private-canary", error.Message);
        Assert.DoesNotContain("seller@example.hu", error.Message);
        Assert.Null(error.InnerException);
        Assert.Equal(0, ChangedPixels(original, bitmap, new(0, 0, bitmap.Width, bitmap.Height)));
    }

    [Fact]
    public async Task AllPublishedVariantsUseTheSingleOrientedRedactedSurface()
    {
        using var bitmap = ContactPattern();
        var inputBytes = Encode(bitmap);
        var redactor = new PaintRedactor();
        using var input = new MemoryStream(inputBytes);

        var photo = await new PropertyImageProcessor(redactor).ProcessAsync(input);

        Assert.Equal(1, redactor.Calls);
        foreach (var bytes in new[] { photo.Gallery, photo.Thumbnail, photo.Preview })
        {
            using var output = SKBitmap.Decode(bytes);
            Assert.NotNull(output);
            var contact = output.GetPixel(output.Width / 2, output.Height / 2);
            Assert.True(contact.Red > 180 && contact.Blue > 180 && contact.Green < 70);
            var corner = output.GetPixel(20, 20);
            Assert.True(corner.Blue > 180 && corner.Red < 70 && corner.Green < 70);
        }
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task RealInProcessTesseractRemovesAnEmailAndHungarianPhoneFromEveryPublishedVariant(bool transparent, bool whiteText)
    {
        // This is a required native dependency check, so a missing engine/model fails the test.
        using var bitmap = NativeContactFixture(transparent, whiteText);
        var encoded = Encode(bitmap);
        using var originalInput = new MemoryStream(encoded);
        var original = await new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(originalInput);
        using var redactedInput = new MemoryStream(encoded);
        var redacted = await new PropertyImageProcessor().ProcessAsync(redactedInput);

        foreach (var pair in new[] {
            (original.Gallery, redacted.Gallery, false), (original.Thumbnail, redacted.Thumbnail, false), (original.Preview, redacted.Preview, true)
        })
        {
            using var before = SKBitmap.Decode(pair.Item1);
            using var after = SKBitmap.Decode(pair.Item2);
            Assert.NotNull(before); Assert.NotNull(after);
            Assert.Equal(before.Width, after.Width); Assert.Equal(before.Height, after.Height);
            var background = transparent && whiteText ? SKColors.Black : SKColors.White;
            using var visibleBefore = Display(before, background);
            using var visibleAfter = Display(after, background);
            var whiteOnWhitePreview = transparent && whiteText && pair.Item3;
            // A JPEG of white transparent lettering starts blank on its white background.
            // Use the same clear lettering shown against black as its contrast reference.
            using var contactReference = whiteOnWhitePreview
                ? Display(bitmap, SKColors.Black, before.Width, before.Height)
                : visibleBefore.Copy();
            var email = Scale(new(40, 160, 1500, 270), before.Width / 1800d);
            var phone = Scale(new(40, 290, 1500, 410), before.Width / 1800d);
            if (!whiteOnWhitePreview)
            {
                Assert.True(ChangedPixels(visibleBefore, visibleAfter, email) > email.Width * email.Height / 100, "The email line was not redacted.");
                Assert.True(ChangedPixels(visibleBefore, visibleAfter, phone) > phone.Width * phone.Height / 100, "The telephone line was not redacted.");
            }
            Assert.True(EdgeEnergy(contactReference, email) > 0);
            Assert.True(EdgeEnergy(contactReference, phone) > 0);
            Assert.True(EdgeEnergy(visibleAfter, email) < EdgeEnergy(contactReference, email) * 0.8, "The email text still has sharp readable edges.");
            Assert.True(EdgeEnergy(visibleAfter, phone) < EdgeEnergy(contactReference, phone) * 0.8, "The telephone text still has sharp readable edges.");
            var ordinaryText = Scale(new(40, 30, 1600, 130), before.Width / 1800d);
            if (whiteOnWhitePreview) Assert.Equal(0L, EdgeEnergy(visibleAfter, ordinaryText));
            else Assert.True(EdgeEnergy(visibleAfter, ordinaryText) >= EdgeEnergy(visibleBefore, ordinaryText) * 0.85,
                    "Ordinary property text should remain readable.");
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task RealInProcessTesseractRemovesWhiteContactsOverAPaleSkyFromEveryPublishedVariant(bool darkEmail)
    {
        // A photograph's dark foreground can determine the global OCR threshold
        // even though the overlaid lettering is white against a pale sky. The
        // mixed-polarity case also requires finding the white telephone after an
        // ordinary black email address has already been recognized.
        using var bitmap = SkyContactFixture(darkEmail);
        var encoded = Encode(bitmap);
        using var originalInput = new MemoryStream(encoded);
        var original = await new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(originalInput);
        using var redactedInput = new MemoryStream(encoded);
        var redacted = await new PropertyImageProcessor().ProcessAsync(redactedInput);

        foreach (var pair in new[] {
            (original.Gallery, redacted.Gallery), (original.Thumbnail, redacted.Thumbnail), (original.Preview, redacted.Preview)
        })
        {
            using var before = SKBitmap.Decode(pair.Item1);
            using var after = SKBitmap.Decode(pair.Item2);
            Assert.NotNull(before); Assert.NotNull(after);
            Assert.Equal(before.Width, after.Width); Assert.Equal(before.Height, after.Height);
            var phone = Scale(new(110, 125, 750, 215), before.Width / 1280d);
            var email = Scale(new(110, 245, 850, 325), before.Width / 1280d);
            foreach (var contact in new[] { phone, email })
            {
                Assert.True(EdgeEnergy(before, contact) > 0);
                Assert.True(ChangedPixels(before, after, contact) > contact.Width * contact.Height / 100,
                    "A contact over the photographic sky was not redacted.");
                Assert.True(EdgeEnergy(after, contact) < EdgeEnergy(before, contact) * 0.8,
                    "Contact lettering over the photographic sky still has sharp readable edges.");
            }
            var ordinaryText = Scale(new(80, 395, 1200, 470), before.Width / 1280d);
            Assert.True(EdgeEnergy(before, ordinaryText) > 0);
            Assert.True(EdgeEnergy(after, ordinaryText) >= EdgeEnergy(before, ordinaryText) * 0.85,
                "Ordinary property text should remain readable.");
        }
    }

    [Fact]
    public async Task RedactionFailureReturnsNoPhotoAndReleasesTheProcessingGate()
    {
        using var bitmap = ContactPattern();
        var bytes = Encode(bitmap);
        var failure = new DelegateRedactor((surface, _) => {
            surface.Erase(SKColors.Black);
            throw new ApiException(503, "A képfeldolgozás átmenetileg nem érhető el.");
        });
        using var failedInput = new MemoryStream(bytes);
        var error = await Assert.ThrowsAsync<ApiException>(() => new PropertyImageProcessor(failure).ProcessAsync(failedInput));
        Assert.Equal(503, error.Status);
        Assert.Equal(1, failure.Calls);

        using var retry = new MemoryStream(bytes);
        Assert.NotEmpty((await new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(retry)).Gallery);
    }

    [Fact]
    public async Task CancellationDuringRedactionReturnsNoPhotoAndReleasesTheProcessingGate()
    {
        using var bitmap = ContactPattern();
        var bytes = Encode(bitmap);
        using var stop = new CancellationTokenSource();
        var cancellation = new DelegateRedactor((_, _) => {
            stop.Cancel();
        });
        using var cancelledInput = new MemoryStream(bytes);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new PropertyImageProcessor(cancellation).ProcessAsync(cancelledInput, stop.Token));
        Assert.Equal(1, cancellation.Calls);

        using var retry = new MemoryStream(bytes);
        Assert.NotEmpty((await new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(retry)).Gallery);
    }

    [Fact]
    public async Task FingerprintOnlyBackfillDoesNotRunOcrOrChangeVersionOneFeatures()
    {
        using var bitmap = FingerprintPattern();
        var bytes = Encode(bitmap);
        var unexpectedRedaction = new DelegateRedactor((_, _) => throw new InvalidOperationException("Fingerprint backfill must not run OCR."));
        using var fingerprintInput = new MemoryStream(bytes);
        var fingerprint = await new PropertyImageProcessor(unexpectedRedaction).CreateFingerprintAsync(fingerprintInput);
        using var uploadInput = new MemoryStream(bytes);
        var upload = await new PropertyImageProcessor(new NoOpRedactor()).ProcessAsync(uploadInput);
        using var redactedInput = new MemoryStream(bytes);
        var redactedUpload = await new PropertyImageProcessor(new DelegateRedactor((surface, _) => surface.Erase(SKColors.White))).ProcessAsync(redactedInput);

        Assert.Equal(0, unexpectedRedaction.Calls);
        Assert.NotNull(fingerprint);
        Assert.Equal(upload.Fingerprint, fingerprint);
        Assert.Equal(fingerprint, redactedUpload.Fingerprint);
    }

    [Fact]
    public void EnginePoolCreatesOnlyOnDemandKeepsLeasesIsolatedAndReusesTheMostRecentlyClearedEngine()
    {
        var created = 0;
        var pool = new PhotoOcrEnginePool<FakeEngine>(2, () => new(++created), engine => {
            engine.Dirty = false;
            engine.Clears++;
        });
        var first = pool.Rent(TimeSpan.Zero, CancellationToken.None);
        var firstEngine = first.Value;
        firstEngine.Dirty = true;
        first.Dispose();
        first.Dispose();
        Assert.Equal(1, firstEngine.Clears);
        Assert.False(firstEngine.Dirty);
        var reused = pool.Rent(TimeSpan.Zero, CancellationToken.None);
        Assert.Same(firstEngine, reused.Value);
        Assert.Equal(1, created);

        var other = pool.Rent(TimeSpan.Zero, CancellationToken.None);
        Assert.NotSame(reused.Value, other.Value);
        Assert.Equal(2, created);
        reused.Value.Dirty = true;
        Assert.False(other.Value.Dirty);
        Assert.Equal(503, Assert.Throws<ApiException>(() => pool.Rent(TimeSpan.Zero, CancellationToken.None)).Status);
        using var stop = new CancellationTokenSource(); stop.Cancel();
        Assert.ThrowsAny<OperationCanceledException>(() => pool.Rent(TimeSpan.Zero, stop.Token));

        var lastReturned = other.Value;
        reused.Dispose();
        other.Dispose();
        using var last = pool.Rent(TimeSpan.Zero, CancellationToken.None);
        Assert.Same(lastReturned, last.Value);
        Assert.Equal(2, created);
    }

    [Fact]
    public void EnginePoolReleasesFailedCreationAndDisposesAnEngineWhoseClearFails()
    {
        var creations = 0;
        var failClear = true;
        var pool = new PhotoOcrEnginePool<FakeEngine>(1, () => {
            if (++creations == 1) throw new IOException("creation failed");
            return new(creations);
        }, engine => {
            engine.Clears++;
            if (failClear) throw new IOException("clear failed");
            engine.Dirty = false;
        });
        Assert.Throws<IOException>(() => pool.Rent(TimeSpan.Zero, CancellationToken.None));
        var failed = pool.Rent(TimeSpan.Zero, CancellationToken.None);
        var failedEngine = failed.Value;
        Assert.Throws<IOException>(() => failed.Dispose());
        Assert.True(failedEngine.Disposed);
        failClear = false;
        Action failRecognition = () => {
            using var lease = pool.Rent(TimeSpan.Zero, CancellationToken.None);
            var recovered = lease.Value;
            recovered.Dirty = true;
            throw new InvalidOperationException("recognition failed");
        };
        Assert.Throws<InvalidOperationException>(failRecognition);
        using var retry = pool.Rent(TimeSpan.Zero, CancellationToken.None);
        Assert.NotSame(failedEngine, retry.Value);
        Assert.False(retry.Value.Dirty);
        Assert.Equal(1, retry.Value.Clears);
        Assert.Equal(3, creations);
    }

    [Fact]
    public async Task CancellingAnEngineWaitDoesNotReleaseOrReuseTheOccupiedEngine()
    {
        var pool = new PhotoOcrEnginePool<FakeEngine>(1, () => new(1), engine => engine.Dirty = false);
        using var occupied = pool.Rent(TimeSpan.Zero, CancellationToken.None);
        occupied.Value.Dirty = true;
        using var started = new ManualResetEventSlim();
        using var stop = new CancellationTokenSource();
        var waiting = Task.Run(() => {
            started.Set();
            return pool.Rent(TimeSpan.FromSeconds(30), stop.Token);
        });
        Assert.True(started.Wait(TimeSpan.FromSeconds(15)));
        stop.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () => await waiting);
        Assert.True(occupied.Value.Dirty);
        Assert.Equal(503, Assert.Throws<ApiException>(() => pool.Rent(TimeSpan.Zero, CancellationToken.None)).Status);
        occupied.Dispose();
        using var retry = pool.Rent(TimeSpan.Zero, CancellationToken.None);
        Assert.Same(occupied.Value, retry.Value);
        Assert.False(retry.Value.Dirty);
    }

    [Fact]
    public async Task ConcurrentNativeRecognitionsKeepTheirOwnImageAndContactCoordinates()
    {
        using var start = new ManualResetEventSlim();
        Task<IReadOnlyList<SKRectI>> Recognize(string text, int baseline) =>
            Task.Factory.StartNew(() => {
                using var bitmap = new SKBitmap(1800, 500);
                using (var canvas = new SKCanvas(bitmap))
                using (var typeface = SKTypeface.FromFamilyName("DejaVu Sans"))
                using (var font = new SKFont(typeface, 64))
                using (var paint = new SKPaint { Color = SKColors.Black, IsAntialias = true })
                {
                    canvas.Clear(SKColors.White);
                    canvas.DrawText(text, 60, baseline, font, paint);
                    canvas.Flush();
                }
                Assert.True(start.Wait(TimeSpan.FromSeconds(15)));
                var words = NativePhotoTextRecognizer.Shared.Recognize(bitmap, CancellationToken.None);
                return TesseractPhotoContactRedactor.FindAreas(words, bitmap.Width, bitmap.Height);
            }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
        var upper = Recognize("seller@example.hu", 160);
        var lower = Recognize("+36 30 123 4567", 390);
        start.Set();
        var areas = await Task.WhenAll(upper, lower);
        Assert.NotEmpty(areas[0]); Assert.NotEmpty(areas[1]);
        Assert.All(areas[0], area => Assert.True(area.Bottom < 240));
        Assert.All(areas[1], area => Assert.True(area.Top > 240));
        // A subsequent page must not inherit either prior image/results.
        using var blank = new SKBitmap(300, 150);
        blank.Erase(SKColors.White);
        Assert.Empty(NativePhotoTextRecognizer.Shared.Recognize(blank, CancellationToken.None));
    }

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public void ExactCropKeepsThePreviousBlurPixelsIncludingClippedAndTransparentEdges(bool transparent)
    {
        using var bitmap = new SKBitmap(400, 160);
        for (var y = 0; y < bitmap.Height; y++)
        for (var x = 0; x < bitmap.Width; x++)
            bitmap.SetPixel(x, y, new SKColor((byte)(x * 3 + y), (byte)(x + y * 5), (byte)(x * 7 + y * 3),
                transparent ? (byte)(50 + (x + y) % 206) : (byte)255));
        using var expected = bitmap.Copy();
        var words = new[] {
            new PhotoOcrWord("first@example.hu", new(0, 0, 130, 35), 1, 100),
            new PhotoOcrWord("+36 30 123 4567", new(210, 115, 400, 160), 2, 100)
        };
        foreach (var area in TesseractPhotoContactRedactor.FindAreas(words, bitmap.Width, bitmap.Height))
            FrozenBlur(expected, area);

        new TesseractPhotoContactRedactor(new FixedRecognizer(words)).Redact(bitmap, CancellationToken.None);

        for (var y = 0; y < bitmap.Height; y++)
        for (var x = 0; x < bitmap.Width; x++)
            Assert.Equal(expected.GetPixel(x, y), bitmap.GetPixel(x, y));
    }

    private sealed class FakeEngine(int id) : IDisposable
    {
        public int Id { get; } = id;
        public bool Dirty { get; set; }
        public int Clears { get; set; }
        public bool Disposed { get; private set; }
        public void Dispose() => Disposed = true;
    }

    // Frozen crop/render path protects exact blur and alpha behavior while the
    // production code replaces the whole-gallery snapshot with a pixel crop.
    private static void FrozenBlur(SKBitmap image, SKRectI area)
    {
        using var crop = new SKBitmap(new SKImageInfo(area.Width, area.Height, SKColorType.Bgra8888, SKAlphaType.Premul));
        using (var source = SKImage.FromBitmap(image))
        using (var cropCanvas = new SKCanvas(crop))
        using (var copy = new SKPaint { BlendMode = SKBlendMode.Src })
            cropCanvas.DrawImage(source, new SKRect(area.Left, area.Top, area.Right, area.Bottom),
                new SKRect(0, 0, area.Width, area.Height), new SKSamplingOptions(SKFilterMode.Nearest), copy);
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

    private static PhotoOcrWord[] Words(params string[] fragments)
    {
        var x = 20;
        return fragments.Select(fragment => {
            var width = Math.Max(10, fragment.Length * 12);
            var word = new PhotoOcrWord(fragment, new(x, 30, x + width, 60), 1, 100);
            x += width + 4;
            return word;
        }).ToArray();
    }

    private static bool Covers(SKRectI outer, SKRectI inner) =>
        outer.Left <= inner.Left && outer.Top <= inner.Top && outer.Right >= inner.Right && outer.Bottom >= inner.Bottom;

    private static void AssertClipped(SKRectI area, int width, int height)
    {
        Assert.InRange(area.Left, 0, width - 1); Assert.InRange(area.Right, area.Left + 1, width);
        Assert.InRange(area.Top, 0, height - 1); Assert.InRange(area.Bottom, area.Top + 1, height);
    }

    private static SKBitmap ContactPattern()
    {
        var bitmap = new SKBitmap(400, 160);
        bitmap.Erase(SKColors.White);
        for (var y = 40; y < 90; y++)
        for (var x = 100; x < 300; x++)
            bitmap.SetPixel(x, y, (x + y) % 2 == 0 ? SKColors.Black : SKColors.White);
        using var canvas = new SKCanvas(bitmap);
        using var paint = new SKPaint { Color = SKColors.Blue };
        canvas.DrawRect(0, 0, 40, 40, paint);
        return bitmap;
    }

    private static SKBitmap NativeContactFixture(bool transparent, bool whiteText)
    {
        var bitmap = new SKBitmap(1800, 500);
        using var canvas = new SKCanvas(bitmap);
        canvas.Clear(transparent ? SKColors.Transparent : whiteText ? SKColors.Black : SKColors.White);
        using var typeface = SKTypeface.FromFamilyName("DejaVu Sans");
        using var font = new SKFont(typeface, 64);
        using var paint = new SKPaint { Color = whiteText ? SKColors.White : SKColors.Black, IsAntialias = true };
        canvas.DrawText("Modern spacious apartment", 60, 110, font, paint);
        canvas.DrawText("seller@example.hu", 60, 240, font, paint);
        canvas.DrawText("+36 30 123 4567", 60, 370, font, paint);
        canvas.Flush();
        return bitmap;
    }

    private static SKBitmap SkyContactFixture(bool darkEmail)
    {
        var bitmap = new SKBitmap(1280, 960);
        using var canvas = new SKCanvas(bitmap);
        using var gradient = SKShader.CreateLinearGradient(new(0, 0), new(1280, 520),
            new[] { new SKColor(190, 202, 214), new SKColor(220, 226, 232), new SKColor(198, 208, 220) },
            null, SKShaderTileMode.Clamp);
        using var sky = new SKPaint { Shader = gradient };
        canvas.DrawRect(0, 0, bitmap.Width, bitmap.Height, sky);
        using var cloud = new SKPaint { Color = new SKColor(255, 255, 255, 14), IsAntialias = true };
        for (var index = 0; index < 14; index++)
            canvas.DrawOval(new SKRect(-400 + index * 110, 50 + index % 4 * 85, 550 + index * 110, 125 + index % 4 * 85), cloud);

        // Dense, deterministic darker shapes stand in for the buildings and
        // railings below the sky, without storing a real person's photograph.
        using var foreground = new SKPaint { Color = new SKColor(55, 62, 70) };
        canvas.DrawRect(0, 520, bitmap.Width, bitmap.Height - 520, foreground);
        var random = new Random(1729);
        for (var y = 520; y < bitmap.Height; y += 22)
        for (var x = 0; x < bitmap.Width; x += 24)
        {
            var shade = random.Next(35, 155);
            foreground.Color = new SKColor((byte)shade, (byte)(shade + 6), (byte)(shade + 10));
            canvas.DrawRect(x, y, 16 + random.Next(8), 8 + random.Next(12), foreground);
        }

        using var typeface = SKTypeface.FromFamilyName("DejaVu Sans");
        using var phoneFont = new SKFont(typeface, 64);
        using var emailFont = new SKFont(typeface, 54);
        using var ordinaryFont = new SKFont(typeface, 38);
        using var text = new SKPaint { Color = SKColors.White, IsAntialias = true };
        canvas.DrawText("06 70 123 4567", 120, 190, phoneFont, text);
        text.Color = darkEmail ? SKColors.Black : SKColors.White;
        canvas.DrawText("seller@example.hu", 120, 305, emailFont, text);
        text.Color = SKColors.Black;
        canvas.DrawText("Sunny apartment with a balcony", 100, 450, ordinaryFont, text);
        canvas.Flush();
        return bitmap;
    }

    private static SKBitmap Display(SKBitmap source, SKColor background, int width = 0, int height = 0)
    {
        width = width == 0 ? source.Width : width;
        height = height == 0 ? source.Height : height;
        var bitmap = new SKBitmap(new SKImageInfo(width, height, SKColorType.Bgra8888, SKAlphaType.Opaque));
        using var canvas = new SKCanvas(bitmap);
        canvas.Clear(background);
        canvas.Scale((float)width / source.Width, (float)height / source.Height);
        using var image = SKImage.FromBitmap(source);
        canvas.DrawImage(image, 0, 0, new SKSamplingOptions(SKFilterMode.Linear));
        canvas.Flush();
        return bitmap;
    }

    private static SKBitmap FingerprintPattern()
    {
        var bitmap = new SKBitmap(128, 128);
        for (var y = 0; y < bitmap.Height; y++)
        for (var x = 0; x < bitmap.Width; x++)
        {
            var value = (byte)(((x / 16) * 37 + (y / 16) * 61) % 256);
            bitmap.SetPixel(x, y, new SKColor(value, value, value));
        }
        return bitmap;
    }

    private static byte[] Encode(SKBitmap bitmap)
    {
        using var image = SKImage.FromBitmap(bitmap);
        using var bytes = image.Encode(SKEncodedImageFormat.Png, 100);
        return bytes.ToArray();
    }

    private static int ChangedPixels(SKBitmap before, SKBitmap after, SKRectI bounds)
    {
        var changed = 0;
        for (var y = bounds.Top; y < bounds.Bottom; y++)
        for (var x = bounds.Left; x < bounds.Right; x++)
        {
            var first = before.GetPixel(x, y); var second = after.GetPixel(x, y);
            if (Math.Abs(first.Red - second.Red) + Math.Abs(first.Green - second.Green) + Math.Abs(first.Blue - second.Blue) > 30) changed++;
        }
        return changed;
    }

    private static long EdgeEnergy(SKBitmap bitmap, SKRectI bounds)
    {
        long energy = 0;
        for (var y = bounds.Top; y < bounds.Bottom; y++)
        for (var x = bounds.Left + 1; x < bounds.Right; x++)
            energy += Math.Abs(bitmap.GetPixel(x, y).Red - bitmap.GetPixel(x - 1, y).Red);
        return energy;
    }

    private static SKRectI Scale(SKRectI bounds, double scale) => new(
        (int)Math.Round(bounds.Left * scale), (int)Math.Round(bounds.Top * scale),
        (int)Math.Round(bounds.Right * scale), (int)Math.Round(bounds.Bottom * scale));

    private sealed class FixedRecognizer(IReadOnlyList<PhotoOcrWord> words) : IPhotoTextRecognizer
    {
        public int Calls { get; private set; }
        public IReadOnlyList<PhotoOcrWord> Recognize(SKBitmap bitmap, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Calls++;
            return words;
        }
    }

    private sealed class FailingRecognizer : IPhotoTextRecognizer
    {
        public IReadOnlyList<PhotoOcrWord> Recognize(SKBitmap bitmap, CancellationToken cancellationToken) =>
            throw new IOException("private-canary seller@example.hu");
    }

    private sealed class NoOpRedactor : IPhotoContactRedactor
    {
        public void Redact(SKBitmap bitmap, CancellationToken cancellationToken) => cancellationToken.ThrowIfCancellationRequested();
    }

    private sealed class PaintRedactor : IPhotoContactRedactor
    {
        public int Calls { get; private set; }
        public void Redact(SKBitmap bitmap, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Calls++;
            using var canvas = new SKCanvas(bitmap);
            using var paint = new SKPaint { Color = SKColors.Magenta };
            canvas.DrawRect(100, 40, 200, 50, paint);
        }
    }

    private sealed class DelegateRedactor(Action<SKBitmap, CancellationToken> redact) : IPhotoContactRedactor
    {
        public int Calls { get; private set; }
        public void Redact(SKBitmap bitmap, CancellationToken cancellationToken)
        {
            Calls++;
            redact(bitmap, cancellationToken);
        }
    }
}
