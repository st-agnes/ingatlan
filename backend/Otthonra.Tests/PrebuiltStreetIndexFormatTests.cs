using System.Buffers.Binary;
using System.Security.Cryptography;
using Otthonra.Api;
using Otthonra.StreetIndex;
using Xunit;

namespace Otthonra.Tests;

public class PrebuiltStreetIndexFormatTests
{
    private const string SourceHash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private const string DatasetVersion = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    [Fact]
    public void SerializationIsDeterministicAndRoundTripsThroughANonSeekableStream()
    {
        var data = SmallIndex();
        var first = Write(data);
        Assert.Equal(first, Write(data));
        using var input = new NonSeekableReadStream(new MemoryStream(first));
        var decoded = StreetIndexFormat.Read(input, 2, SourceHash, DatasetVersion);
        Assert.Equal(first, Write(decoded));
        Assert.Equal(data.Strings, decoded.Strings);
        Assert.Equal(data.Cities, decoded.Cities);
        Assert.Equal(data.SearchNames, decoded.SearchNames);
        Assert.Equal(data.WordOffsets, decoded.WordOffsets);
        Assert.Equal(data.Words, decoded.Words);
        Assert.Equal(data.NameFirst, decoded.NameFirst);
        Assert.Equal(data.CityFirst, decoded.CityFirst);
        Assert.Equal(data.ByName, decoded.ByName);
        Assert.Equal(data.NameStreets, decoded.NameStreets);
        Assert.Equal(data.ById, decoded.ById);
        for (var index = 0; index < data.Streets.Length; index++)
        {
            Assert.Equal(data.Streets[index].PostalCodes, decoded.Streets[index].PostalCodes);
            Assert.Equal(data.Streets[index].Aliases, decoded.Streets[index].Aliases);
        }
    }

    [Fact]
    public void PackagedBuildArtifactHasThePinnedSourceVersionCountAndStableSerialization()
    {
        using var source = typeof(StreetCatalog).Assembly.GetManifestResourceStream("Otthonra.Api.Streets.index.bin");
        Assert.NotNull(source);
        using var bytes = new MemoryStream();
        source.CopyTo(bytes);
        var packaged = bytes.ToArray();
        using var input = new MemoryStream(packaged);
        var data = StreetIndexFormat.Read(input, StreetCatalog.ExpectedCount, StreetCatalog.ExpectedSourceSha256, StreetCatalog.ExpectedDatasetVersion);
        Assert.Equal(123354, data.Streets.Length);
        Assert.Equal(StreetCatalog.ExpectedDatasetVersion, data.Version);
        Assert.Equal(StreetCatalog.ExpectedSourceSha256, data.SourceSha256);
        Assert.Equal(packaged, Write(data));
    }

    [Fact]
    public void MissingTruncatedCorruptedAndTrailingArtifactsAreRejected()
    {
        var bytes = Write(SmallIndex());
        foreach (var size in new[] { 0, 1, 31, 32, 40, bytes.Length / 2, bytes.Length - 1 })
            Reject(bytes[..size]);
        var changedDigest = bytes.ToArray();
        changedDigest[0] ^= 1;
        Reject(changedDigest);
        var changedPayload = bytes.ToArray();
        changedPayload[^1] ^= 1;
        Reject(changedPayload);
        var trailing = bytes.Append((byte)0).ToArray();
        Sign(trailing);
        Reject(trailing);
    }

    [Fact]
    public void ArtifactsFromADifferentDatasetSourceOrCountAreRejected()
    {
        var bytes = Write(SmallIndex());
        Assert.Throws<InvalidDataException>(() => Read(bytes, 1, SourceHash, DatasetVersion));
        Assert.Throws<InvalidDataException>(() => Read(bytes, 3, SourceHash, DatasetVersion));
        Assert.Throws<InvalidDataException>(() => Read(bytes, 2, new string('c', 64), DatasetVersion));
        Assert.Throws<InvalidDataException>(() => Read(bytes, 2, SourceHash, new string('c', 64)));
    }

    [Fact]
    public void ValidChecksumsCannotHideInvalidLengthsReferencesOffsetsOrOrdering()
    {
        var original = Write(SmallIndex());
        var layout = LayoutOf(original);
        var corruptions = new (string Name, Action<byte[]> Mutate)[]
        {
            ("unknown format", bytes => Put(bytes, 40, int.MaxValue)),
            ("wrong magic", bytes => bytes[32] = (byte)'X'),
            ("unbounded string count", bytes => Put(bytes, layout.StringCount, int.MaxValue)),
            ("unbounded string length", bytes => Put(bytes, layout.FirstStringLength, int.MaxValue)),
            ("malformed UTF-8", bytes => bytes[layout.FirstStringLength + 4] = 0xff),
            ("wrong row count", bytes => Put(bytes, layout.RowCount, 1)),
            ("negative metadata string", bytes => Put(bytes, layout.Rows[0], -1)),
            ("invalid optional district", bytes => Put(bytes, layout.Rows[0] + 8, -2)),
            ("no postcode", bytes => Put(bytes, layout.PostcodeCounts[0], 0)),
            ("too many aliases", bytes => Put(bytes, layout.AliasCounts[0], 257)),
            ("invalid city reference", bytes => Put(bytes, layout.Arrays["Cities"] + 4, int.MaxValue)),
            ("wrong search name count", bytes => Put(bytes, layout.Arrays["SearchNames"], 1)),
            ("invalid search name reference", bytes => Put(bytes, layout.Arrays["SearchNames"] + 4, -1)),
            ("nonzero word start", bytes => Put(bytes, layout.Arrays["WordOffsets"] + 4, 1)),
            ("empty word span", bytes => Put(bytes, layout.Arrays["WordOffsets"] + 8, 0)),
            ("invalid word reference", bytes => Put(bytes, layout.Arrays["Words"] + 4, int.MaxValue)),
            ("invalid prefix text", bytes => Put(bytes, layout.Arrays["NameFirst"] + 4, int.MaxValue)),
            ("invalid prefix street", bytes => Put(bytes, layout.Arrays["CityFirst"] + 8, 2)),
            ("unsorted name prefixes", bytes => Swap(bytes, layout.Arrays["NameFirst"] + 4, 8)),
            ("unsorted city prefixes", bytes => Swap(bytes, layout.Arrays["CityFirst"] + 4, 8)),
            ("noncontiguous name group", bytes => Put(bytes, layout.Arrays["ByName"] + 8, 1)),
            ("empty name group", bytes => Put(bytes, layout.Arrays["ByName"] + 12, 0)),
            ("invalid name street", bytes => Put(bytes, layout.Arrays["NameStreets"] + 4, 2)),
            ("duplicate ID position", bytes => Put(bytes, layout.Arrays["ById"] + 8, 0)),
            ("unsorted ID positions", bytes => Swap(bytes, layout.Arrays["ById"] + 4, 4))
        };
        foreach (var (name, mutate) in corruptions)
        {
            var bytes = original.ToArray();
            mutate(bytes);
            Sign(bytes); // Exercise parser validation, not only the integrity hash.
            var error = Record.Exception(() => Read(bytes));
            Assert.True(error is InvalidDataException, $"Malformed {name} should fail closed with InvalidDataException, got {error?.GetType().Name ?? "success"}.");
        }
    }

    private static StreetIndexData SmallIndex()
    {
        var strings = new List<string>();
        int Text(string value)
        {
            var index = strings.IndexOf(value);
            if (index >= 0) return index;
            strings.Add(value);
            return strings.Count - 1;
        }
        var city = Text("Debrecen");
        var postal = Text("4025");
        var rows = new[]
        {
            new IndexedStreet(Text("street:000000000000000000000001"), city, -1, Text("Hatvan"), Text("utca"), Text("Hatvan utca"), Text("Hatvan utca (Debrecen)"), [postal], []),
            new IndexedStreet(Text("street:000000000000000000000002"), city, -1, Text("Kossuth"), Text("utca"), Text("Kossuth utca"), Text("Kossuth utca (Debrecen)"), [postal], [Text("Kossuth u.")])
        };
        var names = new[] { Text("HATVAN UTCA"), Text("KOSSUTH UTCA") };
        var words = new[] { Text("HATVAN"), Text("UTCA"), Text("DEBRECEN"), postal, Text("KOSSUTH"), Text("UTCA"), Text("DEBRECEN"), postal };
        var nameFirst = new[] { new IndexEntry(Text("HATVAN UTCA DEBRECEN"), 0), new IndexEntry(Text("KOSSUTH UTCA DEBRECEN"), 1) };
        var cityFirst = new[] { new IndexEntry(Text("DEBRECEN HATVAN UTCA"), 0), new IndexEntry(Text("DEBRECEN KOSSUTH UTCA"), 1) };
        var byName = new[] { new NameEntry(Text("DEBRECEN\0HATVAN UTCA"), 0, 1), new NameEntry(Text("DEBRECEN\0KOSSUTH UTCA"), 1, 1) };
        return new StreetIndexData(DatasetVersion, SourceHash, strings.ToArray(), rows, [city], names, [0, 4, 8], words, nameFirst, cityFirst, byName, [0, 1], [0, 1]);
    }

    private static byte[] Write(StreetIndexData data)
    {
        using var output = new MemoryStream();
        StreetIndexFormat.Write(output, data);
        return output.ToArray();
    }
    private static StreetIndexData Read(byte[] bytes, int count = 2, string source = SourceHash, string version = DatasetVersion)
    {
        using var input = new MemoryStream(bytes);
        return StreetIndexFormat.Read(input, count, source, version);
    }
    private static void Reject(byte[] bytes) => Assert.Throws<InvalidDataException>(() => Read(bytes));
    private static void Put(byte[] bytes, int offset, int value) => BinaryPrimitives.WriteInt32LittleEndian(bytes.AsSpan(offset, 4), value);
    private static void Sign(byte[] bytes) => SHA256.HashData(bytes.AsSpan(32)).CopyTo(bytes, 0);
    private static void Swap(byte[] bytes, int offset, int length)
    {
        var first = bytes.AsSpan(offset, length).ToArray();
        bytes.AsSpan(offset + length, length).CopyTo(bytes.AsSpan(offset, length));
        first.CopyTo(bytes, offset + length);
    }
    private sealed record Layout(int StringCount, int FirstStringLength, int RowCount, int[] Rows, int[] PostcodeCounts, int[] AliasCounts, Dictionary<string, int> Arrays);
    private static Layout LayoutOf(byte[] bytes)
    {
        using var input = new MemoryStream(bytes);
        using var reader = new BinaryReader(input);
        input.Position = 44;
        SkipString(); SkipString();
        var stringCountPosition = checked((int)input.Position);
        var stringCount = reader.ReadInt32();
        var firstStringLength = checked((int)input.Position);
        for (var index = 0; index < stringCount; index++) SkipString();
        var rowCountPosition = checked((int)input.Position);
        var rowCount = reader.ReadInt32();
        var rows = new int[rowCount];
        var postcodes = new int[rowCount];
        var aliases = new int[rowCount];
        for (var index = 0; index < rowCount; index++)
        {
            rows[index] = checked((int)input.Position);
            input.Position += 7 * 4;
            postcodes[index] = checked((int)input.Position); SkipArray(4);
            aliases[index] = checked((int)input.Position); SkipArray(4);
        }
        var arrays = new Dictionary<string, int>();
        foreach (var name in new[] { "Cities", "SearchNames", "WordOffsets", "Words", "NameFirst", "CityFirst", "ByName", "NameStreets", "ById" })
        {
            arrays[name] = checked((int)input.Position);
            SkipArray(name is "NameFirst" or "CityFirst" ? 8 : name == "ByName" ? 12 : 4);
        }
        return new Layout(stringCountPosition, firstStringLength, rowCountPosition, rows, postcodes, aliases, arrays);
        void SkipString() { var length = reader.ReadInt32(); input.Position += length; }
        void SkipArray(int itemBytes) { var count = reader.ReadInt32(); input.Position += count * itemBytes; }
    }
    private sealed class NonSeekableReadStream(Stream input) : Stream
    {
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override int Read(byte[] buffer, int offset, int count) => input.Read(buffer, offset, count);
        public override int Read(Span<byte> buffer) => input.Read(buffer);
        public override void Flush() => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        protected override void Dispose(bool disposing) { if (disposing) input.Dispose(); base.Dispose(disposing); }
    }
}
