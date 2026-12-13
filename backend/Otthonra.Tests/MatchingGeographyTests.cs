using System.Security.Cryptography;
using System.Text.Json;
using MySqlConnector;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class MatchingGeographyTests
{
    private static SearchRequest Search(params string[] ids) => new() {
        City = "Debrecen", Type = "Lakás", LocationIdsJson = JsonSerializer.Serialize(ids)
    };

    [Fact]
    public void StreetChoicesNeverInventAPolygonAnchorOrBroadenToTheirTown()
    {
        var street = StreetCatalog.All.First();
        Assert.Empty(MatchingGeography.SelectedAreaIds(Search(street.Id)));
        Assert.Equal(new[] { "city:Debrecen" }, MatchingGeography.SelectedAreaIds(Search(street.Id, "city:Debrecen")));
        Assert.Empty(MatchingGeography.SelectedAreaIds(Search("street:000000000000000000000000")));
    }

    [Fact]
    public void AreaSelectionsExpandToEveryMemberOnceAndRetainNeighborhoodAndDistrictGeometry()
    {
        const string venkert = "neighborhood:e8c749e1fc0a306c717ad312";
        var search = Search("area:Budapest", "city:Solymár", "district:Budapest:5", venkert);
        var ids = MatchingGeography.SelectedAreaIds(search);
        Assert.Contains("city:Budapest", ids); Assert.Contains("city:Solymár", ids);
        Assert.Contains("district:Budapest:5", ids); Assert.Contains(venkert, ids);
        Assert.Equal(ids.Distinct(StringComparer.Ordinal).Count(), ids.Length);
        Assert.DoesNotContain("area:Budapest", ids);
        Assert.DoesNotContain(ids, id => id.StartsWith("street:", StringComparison.Ordinal));
        Assert.Equal(ids.Order(StringComparer.Ordinal), ids);
    }

    [Fact]
    public void UnknownChoicesDoNotFallBackToTheLegacyCityForProximity()
    {
        Assert.Empty(MatchingGeography.SelectedAreaIds(Search("city:unknown")));
        Assert.Empty(MatchingGeography.SelectedAreaIds(Search("city:Debrecen", "city:unknown")));
    }

    [Fact]
    public void CanonicalTownIdentitiesPreserveDistinctHungarianAccents()
    {
        Assert.NotNull(LocationCatalog.Get("city:Komló"));
        Assert.NotNull(LocationCatalog.Get("city:Kömlő"));
        Assert.Equal(new[] { "city:Komló", "city:Kömlő" },
            MatchingGeography.SelectedAreaIds(Search("city:Komló", "city:Kömlő")));
        Assert.Equal("utf8mb4_bin", MatchingGeography.IdentityCollation);
    }

    [MySqlCachingSha2Fact]
    [Trait("Layer", "Database")]
    public async Task MySqlCanonicalPrimaryKeysKeepKomloAndKomloDistinct()
    {
        // Exercise the actual CI MySQL identity collation without creating
        // permanent tables or changing fixture data.
        var connectionString = Environment.GetEnvironmentVariable("ConnectionStrings__MySql");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        // Session-local index fixtures below use readable textual CHAR(36)
        // identities. Disable the driver's Guid conversion only for this test
        // connection; production still uses its ordinary Guid column mapping.
        var fixtureConnection = new MySqlConnectionStringBuilder(connectionString) { GuidFormat = MySqlGuidFormat.None };
        await using var connection = new MySqlConnection(fixtureConnection.ConnectionString);
        await connection.OpenAsync(deadline.Token);
        await using var command = connection.CreateCommand();
        command.CommandText = $"CREATE TEMPORARY TABLE `MatchingCanonicalIdentityRegression` (`Id` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE {MatchingGeography.IdentityCollation} NOT NULL PRIMARY KEY) ENGINE=InnoDB";
        await command.ExecuteNonQueryAsync(deadline.Token);
        command.CommandText = "INSERT INTO `MatchingCanonicalIdentityRegression` (`Id`) VALUES (@first),(@second)";
        command.Parameters.AddWithValue("@first", "city:Komló");
        command.Parameters.AddWithValue("@second", "city:Kömlő");
        Assert.Equal(2, await command.ExecuteNonQueryAsync(deadline.Token));
        command.Parameters.Clear();
        command.CommandText = "SELECT COUNT(*) FROM `MatchingCanonicalIdentityRegression`";
        Assert.Equal(2, Convert.ToInt32(await command.ExecuteScalarAsync(deadline.Token)));
        command.CommandText = "SELECT COLLATION(`Id`) FROM `MatchingCanonicalIdentityRegression` LIMIT 1";
        Assert.Equal(MatchingGeography.IdentityCollation, Convert.ToString(await command.ExecuteScalarAsync(deadline.Token)));
        await ConnectedCandidateIndexRegression(connection, deadline.Token);
        await MatchPagingRegression(connection, deadline.Token);
    }

    private static async Task MatchPagingRegression(MySqlConnection connection, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = "CREATE TEMPORARY TABLE `MatchPagingRegression` (`Id` CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY, `PropertyId` CHAR(36) CHARACTER SET ascii NOT NULL, `SearchRequestId` CHAR(36) CHARACTER SET ascii NOT NULL, `CreatedAt` DATETIME(6) NOT NULL, `SellerSeenAt` DATETIME(6) NULL, `BuyerSeenAt` DATETIME(6) NULL, INDEX `IX_Matches_PropertyId_CreatedAt_Id` (`PropertyId`,`CreatedAt`,`Id`)) ENGINE=InnoDB";
        await command.ExecuteNonQueryAsync(cancellationToken);
        var at = new DateTime(2026, 12, 13, 12, 0, 0, DateTimeKind.Utc); var profile = Guid.NewGuid();
        var expected = new Dictionary<string, DateTime>(); var values = new List<string>();
        for (var index = 1; index <= 66; index++)
        {
            var id = Guid.Parse($"00000000-0000-0000-0000-{index:x12}").ToString("D");
            var created = index == 66 ? at.AddHours(1) : at.AddMinutes(-1 - index / 55);
            command.Parameters.AddWithValue("id" + index, id); command.Parameters.AddWithValue("created" + index, created);
            values.Add($"(@id{index},@profile,@id{index},@created{index})");
            if (index <= 65) expected.Add(id, created);
        }
        command.Parameters.AddWithValue("profile", profile.ToString("D"));
        command.CommandText = "INSERT INTO `MatchPagingRegression` (`Id`,`PropertyId`,`SearchRequestId`,`CreatedAt`) VALUES " + string.Join(",", values);
        await command.ExecuteNonQueryAsync(cancellationToken); command.Parameters.Clear();
        await using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql("Server=localhost;Database=query_only;User=test;Password=test",
            new MySqlServerVersion(new Version(8, 4, 0))).Options);
        // This isolated connection disables automatic GUID parsing for the
        // earlier textual-ID regressions. Bind its owned-profile key as the
        // stored text, then execute the ordinary EF seek/order projection.
        var profileKey = profile.ToString("D");
        var query = db.Matches.FromSqlInterpolated($"SELECT * FROM `MatchPagingRegression` WHERE `PropertyId`={profileKey}")
            .Where(row => row.CreatedAt <= at);
        var first = await Read(query.OrderByDescending(row => row.CreatedAt).ThenByDescending(row => row.Id).Take(50)
            .Select(row => row.Id.ToString()));
        Assert.Equal(50, first.Length);
        var position = new ListingPageCursor(1, "matches", Guid.NewGuid(), "property", profile, at, expected[first[^1]], Guid.Parse(first[^1]));
        command.CommandText = "UPDATE `MatchPagingRegression` SET `SellerSeenAt`=@seen WHERE `Id` IN (" + string.Join(",", first.Select((id, index) => {
            command.Parameters.AddWithValue("seenId" + index, id); return "@seenId" + index;
        })) + ")";
        command.Parameters.AddWithValue("seen", at);
        await command.ExecuteNonQueryAsync(cancellationToken);
        var restQuery = MatchViews.After(query, position).OrderByDescending(row => row.CreatedAt).ThenByDescending(row => row.Id)
            .Take(50).Select(row => row.Id.ToString());
        var rest = await Read(restQuery);
        Assert.Equal(15, rest.Length);
        Assert.Equal(expected.OrderByDescending(row => row.Value).ThenByDescending(row => row.Key, StringComparer.Ordinal).Select(row => row.Key), first.Concat(rest));
        Assert.Equal(65, first.Concat(rest).Distinct().Count());
        await using var explain = restQuery.CreateDbCommand();
        explain.Connection = connection;
        explain.CommandText = "EXPLAIN FORMAT=JSON " + explain.CommandText;
        var plan = Convert.ToString(await explain.ExecuteScalarAsync(cancellationToken))!;
        Assert.Matches("\\\"key\\\"\\s*:\\s*\\\"IX_Matches_PropertyId_CreatedAt_Id\\\"", plan);
        Assert.DoesNotMatch("\\\"using_filesort\\\"\\s*:\\s*true", plan);

        async Task<string[]> Read(IQueryable<string> source)
        {
            // Generate the real provider command without opening a second
            // connection, then execute it on these session-local fixtures.
            await using var sql = source.CreateDbCommand(); sql.Connection = connection;
            await using var reader = await sql.ExecuteReaderAsync(cancellationToken);
            var result = new List<string>();
            while (await reader.ReadAsync(cancellationToken)) result.Add(reader.GetString(0));
            return result.ToArray();
        }
    }

    private static async Task ConnectedCandidateIndexRegression(MySqlConnection connection, CancellationToken cancellationToken)
    {
        // Session-local shadow tables exercise the production CTEs with their
        // existing indexes; this fact may run before application initialization.
        // No permanent schema or another test's data is created or modified.
        foreach (var table in new[] { "Properties", "SearchRequests" })
        {
            await Execute($"CREATE TEMPORARY TABLE `{table}` (`Id` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY, `OwnerId` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, `Archived` BOOLEAN NOT NULL, INDEX `IX_{table}_OwnerId_Archived` (`OwnerId`,`Archived`)) ENGINE=InnoDB");
        }
        await Execute("CREATE TEMPORARY TABLE `Matches` (`Id` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY, `PropertyId` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, `SearchRequestId` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, `SellerSeenAt` DATETIME(6) NULL, `BuyerSeenAt` DATETIME(6) NULL, UNIQUE INDEX `IX_Matches_PropertyId_SearchRequestId` (`PropertyId`,`SearchRequestId`), INDEX `IX_Matches_PropertyId_SellerSeenAt` (`PropertyId`,`SellerSeenAt`), INDEX `IX_Matches_SearchRequestId_BuyerSeenAt` (`SearchRequestId`,`BuyerSeenAt`)) ENGINE=InnoDB");
        // MySQL cannot reopen one TEMPORARY table under multiple query roles.
        // Identical session-local copies avoid that test-only limitation.
        await Execute("CREATE TEMPORARY TABLE `ConnectionActiveMatches` LIKE `Matches`");
        await Execute("CREATE TEMPORARY TABLE `ConnectionCandidates` LIKE `Properties`");
        foreach (var buyer in new[] { true, false })
        {
            foreach (var table in new[] { "Matches", "Properties", "SearchRequests", "ConnectionActiveMatches", "ConnectionCandidates" }) await Execute($"DELETE FROM `{table}`");
            var user = new User { Id = Guid.NewGuid(), ActiveKind = buyer ? "search" : "property" };
            var activeId = Guid.NewGuid(); var newActiveId = Guid.NewGuid();
            var properties = new List<object[]>(); var searches = new List<object[]>(); var matches = new List<object[]>();
            var owned = buyer ? searches : properties; var candidates = buyer ? properties : searches;
            owned.Add([activeId.ToString("D"), user.Id.ToString("D"), false]);
            owned.Add([newActiveId.ToString("D"), user.Id.ToString("D"), false]);
            owned.Add(["archived-own-profile", user.Id.ToString("D"), true]);
            owned.Add(["unrelated-own-profile", "unrelated-viewer", false]);
            candidates.Add(["archived-matched-profile", "connected-owner", true]);
            Link("archived-matched-profile", activeId.ToString("D"));
            for (var index = 0; index < 100; index++)
            {
                var fixedListing = $"blocked-fixed-{index:D3}";
                candidates.Add([fixedListing, $"different-owner-{index:D3}", false]);
                Link(fixedListing, "archived-own-profile");
                candidates.Add([$"blocked-owner-{index:D3}", "connected-owner", false]);
            }
            for (var index = 0; index < 60; index++) candidates.Add([$"eligible-{index:D3}", $"eligible-owner-{index:D3}", false]);
            candidates.Add(["eligible-other-user", "another-connected-owner", false]);
            Link("eligible-other-user", "unrelated-own-profile");
            // Enough unrelated history keeps the actor/active lookup selective
            // and tests index use rather than a favorable tiny-table full scan.
            for (var index = 0; index < 1500; index++)
            {
                var candidateId = $"unrelated-candidate-{index:D4}"; var ownId = $"unrelated-profile-{index:D4}";
                candidates.Add([candidateId, "unrelated-owner", false]);
                owned.Add([ownId, "unrelated-viewer", false]); Link(candidateId, ownId);
            }
            await Insert("Properties", ["Id", "OwnerId", "Archived"], properties);
            await Insert("SearchRequests", ["Id", "OwnerId", "Archived"], searches);
            await Insert("Matches", ["Id", "PropertyId", "SearchRequestId"], matches);
            await Insert("ConnectionActiveMatches", ["Id", "PropertyId", "SearchRequestId"], matches);
            await Insert("ConnectionCandidates", ["Id", "OwnerId", "Archived"], candidates);
            var sql = ProductionExclusionQuery(user, activeId, buyer);
            var result = await ReadIds(sql, user.Id, activeId);
            Assert.Equal(50, result.Length);
            Assert.All(result, id => Assert.StartsWith("eligible-", id));
            Assert.Equal(61, await Count(sql, user.Id, activeId));
            // A new own profile can connect to a different listing from the
            // same person. This is intentionally not an account-pair ban.
            var nextSql = ProductionExclusionQuery(user, newActiveId, buyer);
            var next = await ReadIds(nextSql, user.Id, newActiveId);
            Assert.Equal(50, next.Length);
            Assert.All(next, id => Assert.StartsWith("blocked-owner-", id));
            Assert.Equal(161, await Count(nextSql, user.Id, newActiveId));
            await using var explain = connection.CreateCommand();
            explain.CommandText = "EXPLAIN FORMAT=JSON " + sql;
            explain.Parameters.AddWithValue("userId", user.Id.ToString("D"));
            explain.Parameters.AddWithValue("activeId", activeId.ToString("D"));
            var plan = Convert.ToString(await explain.ExecuteScalarAsync(cancellationToken))!;
            Assert.Contains("materialized_from_subquery", plan);
            Assert.Contains(buyer ? "IX_SearchRequests_OwnerId_Archived" : "IX_Properties_OwnerId_Archived", plan);
            Assert.Contains("IX_Matches_", plan);

            void Link(string candidateId, string ownId) => matches.Add([
                $"match-{matches.Count:D5}", buyer ? candidateId : ownId, buyer ? ownId : candidateId]);
        }

        async Task Execute(string sql)
        {
            await using var command = connection.CreateCommand(); command.CommandText = sql;
            await command.ExecuteNonQueryAsync(cancellationToken);
        }
        async Task Insert(string table, string[] columns, List<object[]> rows)
        {
            await using var command = connection.CreateCommand();
            var tuples = new List<string>(rows.Count);
            for (var row = 0; row < rows.Count; row++)
            {
                var names = new List<string>(columns.Length);
                for (var column = 0; column < columns.Length; column++)
                {
                    var name = $"v{row}_{column}"; names.Add("@" + name);
                    command.Parameters.AddWithValue(name, rows[row][column]);
                }
                tuples.Add("(" + string.Join(",", names) + ")");
            }
            command.CommandText = $"INSERT INTO `{table}` ({string.Join(",", columns.Select(column => "`" + column + "`"))}) VALUES " + string.Join(",", tuples);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }
        async Task<string[]> ReadIds(string sql, Guid userId, Guid activeId)
        {
            await using var command = connection.CreateCommand(); command.CommandText = sql;
            command.Parameters.AddWithValue("userId", userId.ToString("D")); command.Parameters.AddWithValue("activeId", activeId.ToString("D"));
            await using var reader = await command.ExecuteReaderAsync(cancellationToken); var result = new List<string>();
            while (await reader.ReadAsync(cancellationToken)) result.Add(reader.GetString(0));
            return result.ToArray();
        }
        async Task<int> Count(string sql, Guid userId, Guid activeId)
        {
            var from = sql.IndexOf("SELECT candidate.", StringComparison.Ordinal);
            var limit = sql.LastIndexOf("ORDER BY candidate.", StringComparison.Ordinal);
            var countSql = sql[..from] + "SELECT COUNT(*) FROM (" + sql[from..limit] + ") selected_candidates";
            await using var command = connection.CreateCommand(); command.CommandText = countSql;
            command.Parameters.AddWithValue("userId", userId.ToString("D")); command.Parameters.AddWithValue("activeId", activeId.ToString("D"));
            return Convert.ToInt32(await command.ExecuteScalarAsync(cancellationToken));
        }
    }

    private static string ProductionExclusionQuery(User user, Guid activeId, bool buyer)
    {
        var property = buyer ? null : new Property { Id = activeId, OwnerId = user.Id, City = "Debrecen", LocationId = "city:Debrecen", Type = "Lakás" };
        var search = buyer ? new SearchRequest { Id = activeId, OwnerId = user.Id, Type = "Lakás", LocationIdsJson = "[\"city:Debrecen\"]" } : null;
        var generated = RecommendationSql.Build(user, property, search, exact: false).Text;
        var featureStart = generated.IndexOf("features AS (", StringComparison.Ordinal); Assert.True(featureStart > 0);
        var ctes = generated[..featureStart].TrimEnd().TrimEnd(',')
            .Replace("FROM `Matches` linked", "FROM `ConnectionActiveMatches` linked", StringComparison.Ordinal);
        var gates = generated.Split('\n').Where(line => line.Contains("AND NOT EXISTS (SELECT 1 FROM connected_", StringComparison.Ordinal)).ToArray();
        Assert.Equal(2, gates.Length);
        var candidate = buyer ? "p" : "s";
        return ctes + " SELECT candidate.`Id` FROM `ConnectionCandidates` candidate "
            + "WHERE candidate.`Archived`=0 AND (candidate.`Id` LIKE 'blocked-%' OR candidate.`Id` LIKE 'eligible-%') "
            + string.Join(" ", gates).Replace($"={candidate}.", "=candidate.", StringComparison.Ordinal)
            + " ORDER BY candidate.`Id` LIMIT 50";
    }

    [Fact]
    public void DistanceMatchingEmbedsTheOriginalPinnedMunicipalityBoundaries()
    {
        using var stream = typeof(MatchingGeography).Assembly.GetManifestResourceStream(MatchingGeography.MunicipalityResource);
        Assert.NotNull(stream);
        Assert.Equal(NeighborhoodCatalog.ExpectedMunicipalitiesSha256, Convert.ToHexString(SHA256.HashData(stream!)).ToLowerInvariant());
        Assert.Equal(7486, MatchingGeography.ExpectedAreaCount);
    }
}
