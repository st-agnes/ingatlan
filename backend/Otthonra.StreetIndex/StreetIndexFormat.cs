using System.Security.Cryptography;
using System.Text;

namespace Otthonra.StreetIndex;

public sealed record IndexedStreet(int Id, int City, int District, int Name, int Type, int StreetName,
    int Label, int[] PostalCodes, int[] Aliases);
public readonly record struct IndexEntry(int Key, int Street);
public readonly record struct NameEntry(int Key, int Start, int Count);
public sealed record StreetIndexData(string Version, string SourceSha256, string[] Strings,
    IndexedStreet[] Streets, int[] Cities, int[] SearchNames, int[] WordOffsets, int[] Words,
    IndexEntry[] NameFirst, IndexEntry[] CityFirst, NameEntry[] ByName, int[] NameStreets, int[] ById);

/// <summary>Versioned deterministic build artifact. All references are integer offsets into shared arrays.</summary>
public static class StreetIndexFormat
{
    public const int FormatVersion = 1;
    private const int MaxStrings = 2_000_000;
    private const int MaxEntries = 4_000_000;
    private const int MaxBytes = 128 * 1024 * 1024;
    private static readonly byte[] Magic = "OTSTRIDX"u8.ToArray();
    private static readonly UTF8Encoding Utf8 = new(false, true);

    public static void Write(Stream output, StreetIndexData data)
    {
        Validate(data, data.Streets.Length, data.SourceSha256, data.Version);
        using var payload = new MemoryStream();
        using (var writer = new BinaryWriter(payload, Utf8, true))
        {
            writer.Write(Magic); writer.Write(FormatVersion);
            String(writer, data.SourceSha256); String(writer, data.Version);
            writer.Write(data.Strings.Length); foreach (var value in data.Strings) String(writer, value);
            writer.Write(data.Streets.Length);
            foreach (var row in data.Streets)
            {
                writer.Write(row.Id); writer.Write(row.City); writer.Write(row.District); writer.Write(row.Name);
                writer.Write(row.Type); writer.Write(row.StreetName); writer.Write(row.Label);
                Ints(writer, row.PostalCodes); Ints(writer, row.Aliases);
            }
            Ints(writer, data.Cities); Ints(writer, data.SearchNames); Ints(writer, data.WordOffsets); Ints(writer, data.Words);
            Entries(writer, data.NameFirst); Entries(writer, data.CityFirst);
            writer.Write(data.ByName.Length);
            foreach (var row in data.ByName) { writer.Write(row.Key); writer.Write(row.Start); writer.Write(row.Count); }
            Ints(writer, data.NameStreets); Ints(writer, data.ById);
        }
        if (payload.Length > MaxBytes) throw Invalid();
        output.Write(SHA256.HashData(payload.GetBuffer().AsSpan(0, checked((int)payload.Length))));
        payload.Position = 0; payload.CopyTo(output);
    }

    public static StreetIndexData Read(Stream input, int expectedCount, string expectedSourceHash, string expectedDatasetVersion)
    {
        if (expectedCount is < 1 or > 500_000 || !Hash(expectedSourceHash) || !Hash(expectedDatasetVersion)) throw Invalid();
        try
        {
            var expectedDigest = new byte[32]; input.ReadExactly(expectedDigest);
            using var limited = new LimitedReadStream(input, MaxBytes);
            using var sha = SHA256.Create();
            using var hashing = new CryptoStream(limited, sha, CryptoStreamMode.Read, true);
            using var buffered = new BufferedStream(hashing, 64 * 1024);
            using var reader = new BinaryReader(buffered, Utf8, true);
            if (!reader.ReadBytes(Magic.Length).AsSpan().SequenceEqual(Magic) || reader.ReadInt32() != FormatVersion) throw Invalid();
            var source = String(reader); var version = String(reader);
            if (source != expectedSourceHash || version != expectedDatasetVersion) throw Invalid();
            var strings = new string[Count(reader, 1, MaxStrings)];
            for (var i = 0; i < strings.Length; i++) strings[i] = String(reader);
            var count = Count(reader, expectedCount, expectedCount);
            var streets = new IndexedStreet[count];
            for (var i = 0; i < count; i++) streets[i] = new IndexedStreet(reader.ReadInt32(), reader.ReadInt32(), reader.ReadInt32(),
                reader.ReadInt32(), reader.ReadInt32(), reader.ReadInt32(), reader.ReadInt32(), Ints(reader, 1, 128), Ints(reader, 0, 256));
            var cities = Ints(reader, 1, 10_000); var names = Ints(reader, count, count);
            var offsets = Ints(reader, count + 1, count + 1); var words = Ints(reader, 1, MaxEntries);
            var nameFirst = Entries(reader); var cityFirst = Entries(reader);
            var byName = new NameEntry[Count(reader, 1, MaxEntries)];
            for (var i = 0; i < byName.Length; i++) byName[i] = new NameEntry(reader.ReadInt32(), reader.ReadInt32(), reader.ReadInt32());
            var nameStreets = Ints(reader, 1, MaxEntries); var byId = Ints(reader, count, count);
            if (reader.BaseStream.ReadByte() != -1 || sha.Hash is null || !CryptographicOperations.FixedTimeEquals(sha.Hash, expectedDigest)) throw Invalid();
            var data = new StreetIndexData(version, source, strings, streets, cities, names, offsets, words, nameFirst, cityFirst, byName, nameStreets, byId);
            Validate(data, expectedCount, expectedSourceHash, expectedDatasetVersion);
            return data;
        }
        catch (Exception error) when (error is EndOfStreamException or DecoderFallbackException or OverflowException or ArgumentException or CryptographicException)
        { throw new InvalidDataException("The prebuilt postal street index is invalid or incomplete.", error); }
    }

    private static void Validate(StreetIndexData data, int expectedCount, string expectedSourceHash, string expectedDatasetVersion)
    {
        if (expectedCount < 1 || expectedCount > 500_000 || data.Streets.Length != expectedCount
            || data.SourceSha256 != expectedSourceHash || data.Version != expectedDatasetVersion
            || !Hash(data.SourceSha256) || !Hash(data.Version) || data.Strings.Length is < 1 or > MaxStrings
            || data.SearchNames.Length != expectedCount || data.WordOffsets.Length != expectedCount + 1
            || data.ById.Length != expectedCount || data.Cities.Length is < 1 or > 10_000
            || data.Words.Length is < 1 or > MaxEntries || data.NameStreets.Length is < 1 or > MaxEntries
            || data.ByName.Length is < 1 or > MaxEntries) throw Invalid();
        bool TextId(int id) => (uint)id < (uint)data.Strings.Length;
        bool StreetId(int id) => (uint)id < (uint)expectedCount;
        foreach (var text in data.Strings) if (text is null || Utf8.GetByteCount(text) > 2048) throw Invalid();
        foreach (var street in data.Streets)
            if (!TextId(street.Id) || !TextId(street.City) || street.District != -1 && !TextId(street.District)
                || !TextId(street.Name) || !TextId(street.Type) || !TextId(street.StreetName) || !TextId(street.Label)
                || street.PostalCodes.Length is < 1 or > 128 || street.Aliases.Length > 256
                || street.PostalCodes.Any(id => !TextId(id)) || street.Aliases.Any(id => !TextId(id))) throw Invalid();
        foreach (var id in data.Cities) if (!TextId(id)) throw Invalid();
        foreach (var id in data.SearchNames) if (!TextId(id)) throw Invalid();
        foreach (var id in data.Words) if (!TextId(id)) throw Invalid();
        foreach (var id in data.NameStreets) if (!StreetId(id)) throw Invalid();
        if (data.WordOffsets[0] != 0 || data.WordOffsets[^1] != data.Words.Length) throw Invalid();
        for (var i = 1; i < data.WordOffsets.Length; i++)
            if (data.WordOffsets[i] <= data.WordOffsets[i - 1] || data.WordOffsets[i] > data.Words.Length) throw Invalid();
        var seen = new bool[expectedCount]; string? previous = null;
        foreach (var id in data.ById)
        {
            if (!StreetId(id) || seen[id]) throw Invalid(); seen[id] = true;
            var key = data.Strings[data.Streets[id].Id];
            if (previous is not null && string.CompareOrdinal(previous, key) >= 0) throw Invalid(); previous = key;
        }
        previous = null; var end = 0;
        foreach (var row in data.ByName)
        {
            if (!TextId(row.Key) || row.Start != end || row.Count < 1 || row.Count > data.NameStreets.Length - row.Start) throw Invalid();
            var key = data.Strings[row.Key];
            if (previous is not null && string.CompareOrdinal(previous, key) >= 0) throw Invalid();
            previous = key; end += row.Count;
        }
        if (end != data.NameStreets.Length) throw Invalid();
        ValidateEntries(data.NameFirst); ValidateEntries(data.CityFirst);
        void ValidateEntries(IndexEntry[] entries)
        {
            if (entries.Length is < 1 or > MaxEntries) throw Invalid();
            string? key = null; var street = -1;
            foreach (var row in entries)
            {
                if (!TextId(row.Key) || !StreetId(row.Street)) throw Invalid();
                var current = data.Strings[row.Key]; var order = key is null ? -1 : string.CompareOrdinal(key, current);
                if (order > 0 || order == 0 && street > row.Street) throw Invalid();
                key = current; street = row.Street;
            }
        }
    }

    private static bool Hash(string value) => value.Length == 64 && value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');
    private static InvalidDataException Invalid() => new("The prebuilt postal street index is invalid or incomplete.");
    private static int Count(BinaryReader reader, int min, int max)
    { var count = reader.ReadInt32(); if (count < min || count > max) throw Invalid(); return count; }
    private static void String(BinaryWriter writer, string value)
    { var bytes = Utf8.GetBytes(value); writer.Write(bytes.Length); writer.Write(bytes); }
    private static string String(BinaryReader reader)
    {
        var count = Count(reader, 0, 2048);
        Span<byte> bytes = stackalloc byte[count];
        reader.BaseStream.ReadExactly(bytes);
        return Utf8.GetString(bytes);
    }
    private static void Ints(BinaryWriter writer, int[] values)
    { writer.Write(values.Length); foreach (var value in values) writer.Write(value); }
    private static int[] Ints(BinaryReader reader, int min, int max)
    { var values = new int[Count(reader, min, max)]; for (var i = 0; i < values.Length; i++) values[i] = reader.ReadInt32(); return values; }
    private static void Entries(BinaryWriter writer, IndexEntry[] entries)
    { writer.Write(entries.Length); foreach (var row in entries) { writer.Write(row.Key); writer.Write(row.Street); } }
    private static IndexEntry[] Entries(BinaryReader reader)
    { var values = new IndexEntry[Count(reader, 1, MaxEntries)]; for (var i = 0; i < values.Length; i++) values[i] = new IndexEntry(reader.ReadInt32(), reader.ReadInt32()); return values; }

    private sealed class LimitedReadStream(Stream source, long remaining) : Stream
    {
        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));
        public override int Read(Span<byte> buffer)
        {
            var read = source.Read(buffer[..(int)Math.Min(buffer.Length, remaining + 1)]);
            remaining -= read; if (remaining < 0) throw Invalid(); return read;
        }
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        // CryptoStream disposal may flush its wrapped stream even in read mode.
        // A read-only wrapper has no buffered writes to flush; cleanup must not
        // mask the original corrupt/truncated-index exception.
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
