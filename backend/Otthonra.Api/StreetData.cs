using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

/// <summary>Deployment-only street association repair, using the packaged catalogue.</summary>
public static class StreetData
{
    public const string AssociationPolicy = "20261129-validated-street-associations-v1";

    public static async Task InitializeAsync(AppDb db, CancellationToken cancellationToken = default)
    {
        // The build-generated catalogue validates identities against our town list.
        // SQL stores only property associations; autocomplete uses the embedded index.
        var version = StreetCatalog.DatasetVersion;
        if (db.Database.CurrentTransaction is not null)
            throw new InvalidOperationException("Street association maintenance must run outside an application transaction.");
        var connection = db.Database.GetDbConnection();
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere) await db.Database.OpenConnectionAsync(cancellationToken);
        var lockName = "otthonra-streets-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(connection.Database)))[..24];
        var acquired = false;
        try
        {
            acquired = Convert.ToInt32(await ScalarAsync(connection, null, "SELECT GET_LOCK(@name,120)", cancellationToken, ("name", lockName))) == 1;
            if (!acquired) throw new InvalidOperationException("Could not acquire the street association maintenance lock.");
            await ExecuteAsync(connection, null, """
                CREATE TABLE IF NOT EXISTS `__OtthonraStreetAssociation` (
                    `Id` TINYINT NOT NULL PRIMARY KEY,
                    `DatasetVersion` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `PolicyVersion` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `ReclassifiedAt` DATETIME(6) NOT NULL
                ) ENGINE=InnoDB
                """, cancellationToken);
            var hasPolicy = Convert.ToInt32(await ScalarAsync(connection, null,
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='__OtthonraStreetAssociation' AND COLUMN_NAME='PolicyVersion'", cancellationToken)) > 0;
            if (!hasPolicy) await ExecuteAsync(connection, null,
                "ALTER TABLE `__OtthonraStreetAssociation` ADD COLUMN `PolicyVersion` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT ''", cancellationToken);
            var current = Convert.ToInt32(await ScalarAsync(connection, null,
                "SELECT COUNT(*) FROM `__OtthonraStreetAssociation` WHERE `Id`=1 AND `DatasetVersion`=@version AND `PolicyVersion`=@policy",
                cancellationToken, ("version", version), ("policy", AssociationPolicy))) == 1;
            if (!current)
            {
                // Validate existing saved pairs once before the SQL hot path trusts
                // StreetId. Completed locked pages can safely repeat after failure.
                await ReclassifyAsync(connection, cancellationToken);
                await ExecuteAsync(connection, null, """
                    INSERT INTO `__OtthonraStreetAssociation` (`Id`,`DatasetVersion`,`PolicyVersion`,`ReclassifiedAt`)
                    VALUES (1,@version,@policy,UTC_TIMESTAMP(6))
                    ON DUPLICATE KEY UPDATE `DatasetVersion`=VALUES(`DatasetVersion`),
                        `PolicyVersion`=VALUES(`PolicyVersion`),`ReclassifiedAt`=VALUES(`ReclassifiedAt`)
                    """, cancellationToken, ("version", version), ("policy", AssociationPolicy));
            }
            await ExecuteAsync(connection, null, "DROP TABLE IF EXISTS `StreetCatalog`", cancellationToken);
            await ExecuteAsync(connection, null, "DROP TABLE IF EXISTS `__OtthonraStreetDataset`", cancellationToken);
        }
        finally
        {
            try { if (acquired) await ScalarAsync(connection, null, "SELECT RELEASE_LOCK(@name)", CancellationToken.None, ("name", lockName)); }
            finally { if (openedHere) await db.Database.CloseConnectionAsync(); }
        }
    }

    private static async Task ReclassifyAsync(DbConnection connection, CancellationToken cancellationToken)
    {
        string? after = null;
        while (true)
        {
            // Lock each current address before inferring its association. Raw
            // ADO snapshots also tolerate old NULL values in legacy text fields.
            await using var transaction = await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            var rows = new List<(string Id, Property Property, string? PreviousStreetId)>(100);
            await using (var command = connection.CreateCommand())
            {
                command.Transaction = transaction; command.CommandTimeout = 30;
                command.CommandText = "SELECT `Id`,`City`,`District`,`Street`,`PostalCode`,`StreetId`,`LocationId` FROM `Properties` "
                    + (after is null ? "" : "WHERE `Id`>@after ") + "ORDER BY `Id` LIMIT 100 FOR UPDATE";
                if (after is not null) Parameter(command, "after", after);
                await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                {
                    string ReadText(int ordinal) => reader.IsDBNull(ordinal) ? "" : reader.GetString(ordinal);
                    var id = Convert.ToString(reader.GetValue(0), CultureInfo.InvariantCulture)!;
                    rows.Add((id, new Property { City = ReadText(1), District = ReadText(2), Street = ReadText(3), PostalCode = ReadText(4), LocationId = ReadText(6) },
                        reader.IsDBNull(5) ? null : reader.GetString(5)));
                }
            }
            foreach (var row in rows)
            {
                PostalStreet? selected = null;
                if (row.PreviousStreetId is not null)
                {
                    try { selected = StreetCatalog.ResolveProperty(row.Property, row.PreviousStreetId); }
                    catch (ApiException exception) when (exception.Status == 400) { }
                }
                var resolved = (selected ?? StreetCatalog.ResolveProperty(row.Property))?.Id;
                if (resolved == row.PreviousStreetId) continue;
                // Do not rewrite street text, coordinates, geocoding hashes,
                // district/location selections or neighborhood memberships.
                await ExecuteAsync(connection, transaction, "UPDATE `Properties` SET `StreetId`=@street WHERE `Id`=@id", cancellationToken,
                    ("street", resolved), ("id", row.Id));
            }
            await transaction.CommitAsync(cancellationToken);
            if (rows.Count == 0) return;
            after = rows[^1].Id;
        }
    }

    private static void Parameter(DbCommand command, string name, object? value)
    {
        var parameter = command.CreateParameter(); parameter.ParameterName = "@" + name; parameter.Value = value ?? DBNull.Value;
        command.Parameters.Add(parameter);
    }

    private static async Task<object?> ScalarAsync(DbConnection connection, DbTransaction? transaction, string sql, CancellationToken cancellationToken, params (string Name, object? Value)[] parameters)
    {
        await using var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandTimeout = 150; command.CommandText = sql;
        foreach (var (name, value) in parameters) Parameter(command, name, value);
        return await command.ExecuteScalarAsync(cancellationToken);
    }

    private static async Task ExecuteAsync(DbConnection connection, DbTransaction? transaction, string sql, CancellationToken cancellationToken, params (string Name, object? Value)[] parameters)
    {
        await using var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandTimeout = 120; command.CommandText = sql;
        foreach (var (name, value) in parameters) Parameter(command, name, value);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
