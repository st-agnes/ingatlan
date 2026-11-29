using System.IO.Compression;
using System.Security.Cryptography;
using Otthonra.StreetIndex;

if (args.Length != 3) throw new ArgumentException("Usage: Otthonra.StreetIndex STREETS_JSON_GZIP SETTLEMENTS_JSON OUTPUT_INDEX");
using var source = File.OpenRead(args[0]);
if (Convert.ToHexString(SHA256.HashData(source)).ToLowerInvariant() != "e5c05f6998a26d9c9e2bf597fc7269c474a861d70916d92b8bf0a130eb81ddcb")
    throw new InvalidDataException("The pinned postal street source file has changed.");
source.Position = 0;
using var postal = new GZipStream(source, CompressionMode.Decompress);
using var cities = File.OpenRead(args[1]);
if (Convert.ToHexString(SHA256.HashData(cities)).ToLowerInvariant() != "470835a08e2e959d4dee5d1b7ef4538257e677ac53a6a391d2c90213d979548b")
    throw new InvalidDataException("The pinned settlement source file has changed.");
cities.Position = 0;
var data = StreetIndexBuilder.Build(postal, cities);
var target = Path.GetFullPath(args[2]);
Directory.CreateDirectory(Path.GetDirectoryName(target)!);
var temporary = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
try
{
    using (var output = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None)) StreetIndexFormat.Write(output, data);
    // Validate what will be embedded, including its digest and complete EOF, before atomic publication.
    using (var verify = File.OpenRead(temporary)) StreetIndexFormat.Read(verify,
        StreetIndexBuilder.ExpectedCount, StreetIndexBuilder.ExpectedSourceSha256, StreetIndexBuilder.ExpectedDatasetVersion);
    File.Move(temporary, target, true);
    Console.WriteLine($"Prebuilt postal street index: {data.Streets.Length} streets, {new FileInfo(target).Length} bytes.");
}
finally { if (File.Exists(temporary)) File.Delete(temporary); }
