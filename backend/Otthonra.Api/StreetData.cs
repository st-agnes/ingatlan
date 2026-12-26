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
    public const string AssociationPolicy = "20261226-postal-or-map-land-v3";
    public const string RequiredStreetConstraint = "CK_Properties_RequiredStreet";
    public const string RequiredStreetSql = "`NoPostalAddress` IN (0,1) AND ((`NoPostalAddress`=0 AND `StreetId` IS NOT NULL AND CHAR_LENGTH(`StreetId`)=31 AND REGEXP_LIKE(`StreetId`,'^street:[0-9a-f]{24}$','c') AND CHAR_LENGTH(TRIM(`HouseNumber`))>0) OR (`NoPostalAddress`=1 AND `Type` COLLATE utf8mb4_general_ci='Telek' AND `StreetId` IS NULL AND `HouseNumber`='' AND `PostalCode`='' AND `Address`='' AND `HideStreet`=1 AND `HideHouseNumber`=1))";

    /// <summary>Resolve legacy text once, then retain only the required catalogue key.</summary>
    internal static async Task EnsureRequiredSchemaAsync(AppDb db, DbConnection connection, bool discardIncompatibleTestData,
        CancellationToken cancellationToken)
    {
        var oldText = Convert.ToInt32(await ScalarAsync(connection, null,
            "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='Street'", cancellationToken)) > 0;
        var applied = Convert.ToInt32(await ScalarAsync(connection, null,
            "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", cancellationToken,
            ("version", SchemaUpgrade.RequiredStreetVersion))) > 0;
        if (oldText || !applied)
        {
            if (!await ReclassifyAsync(connection, oldText, cancellationToken))
            {
                if (!discardIncompatibleTestData)
                    throw new InvalidOperationException("Every existing property must have a known catalogue street and a house number before the required-street migration. Correct the incompatible addresses and retry; no application data was discarded.");
                // This flag is passed only by the explicitly disposable TEST
                // initializer. Its durable handoff survives an interrupted DDL.
                await SchemaUpgrade.DiscardDisposableApplicationDataAsync(db, connection, cancellationToken);
            }
        }
        var nullable = Convert.ToString(await ScalarAsync(connection, null,
            "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='StreetId'", cancellationToken));
        var mapApplied = Convert.ToInt32(await ScalarAsync(connection, null,
            "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", cancellationToken,
            ("version", SchemaUpgrade.LandMapLocationVersion))) > 0;
        var constraint = Convert.ToInt32(await ScalarAsync(connection, null,
            "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND CONSTRAINT_NAME=@name AND CONSTRAINT_TYPE='CHECK'",
            cancellationToken, ("name", RequiredStreetConstraint))) > 0;
        // MySQL must release the old CHECK's column dependency before changing
        // StreetId nullability. An interrupted DDL is safe to resume: the new
        // receipt is written only after the replacement constraint is installed.
        if (constraint && (!mapApplied || nullable != "YES"))
        {
            await ExecuteAsync(connection, null, "ALTER TABLE `Properties` DROP CHECK `" + RequiredStreetConstraint + "`", cancellationToken);
            constraint = false;
        }
        if (nullable != "YES") await ExecuteAsync(connection, null,
            "ALTER TABLE `Properties` MODIFY COLUMN `StreetId` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL", cancellationToken);
        if (!constraint) await ExecuteAsync(connection, null,
            "ALTER TABLE `Properties` ADD CONSTRAINT `" + RequiredStreetConstraint + "` CHECK (" + RequiredStreetSql + ")", cancellationToken);
        if (oldText) await ExecuteAsync(connection, null, "ALTER TABLE `Properties` DROP COLUMN `Street`", cancellationToken);
        await ExecuteAsync(connection, null,
            "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))",
            cancellationToken, ("version", SchemaUpgrade.RequiredStreetVersion));
        await ExecuteAsync(connection, null,
            "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))",
            cancellationToken, ("version", SchemaUpgrade.LandMapLocationVersion));
    }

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
                if (!await ReclassifyAsync(connection, false, cancellationToken))
                    throw new InvalidOperationException("A saved property street is not present in the packaged catalogue.");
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

    private static async Task<bool> ReclassifyAsync(DbConnection connection, bool legacyText, CancellationToken cancellationToken)
    {
        string? after = null;
        while (true)
        {
            // Lock each current address before inferring its association. Raw
            // ADO snapshots also tolerate old NULL values in legacy text fields.
            await using var transaction = await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            var rows = new List<(string Id, Property Property, string? PreviousStreetId, string PreviousHouseNumber)>(100);
            await using (var command = connection.CreateCommand())
            {
                command.Transaction = transaction; command.CommandTimeout = 30;
                command.CommandText = "SELECT `Id`,`City`,`District`," + (legacyText ? "`Street`" : "''") + ",`PostalCode`,`StreetId`,`LocationId`,`HouseNumber`,`Address` FROM `Properties` "
                    + "WHERE `NoPostalAddress`=0 " + (after is null ? "" : "AND `Id`>@after ") + "ORDER BY `Id` LIMIT 100 FOR UPDATE";
                if (after is not null) Parameter(command, "after", after);
                await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                {
                    string ReadText(int ordinal) => reader.IsDBNull(ordinal) ? "" : reader.GetString(ordinal);
                    var id = Convert.ToString(reader.GetValue(0), CultureInfo.InvariantCulture)!;
                    var property = new Property { City = ReadText(1), District = ReadText(2), PostalCode = ReadText(4), LocationId = ReadText(6), HouseNumber = ReadText(7),
                        StreetId = ReadText(5) };
                    if (legacyText && ReadText(3).Length > 0) property.Street = ReadText(3);
                    // The oldest schema stored the entered full address only.
                    // Recover it only when its street and house can be resolved
                    // unambiguously; no lookup or guessed address is invented.
                    if ((property.Street.Length == 0 || property.HouseNumber.Length == 0) && ReadText(8).Length > 0)
                        RecoverLegacyAddress(property, ReadText(8));
                    rows.Add((id, property,
                        reader.IsDBNull(5) ? null : reader.GetString(5), ReadText(7)));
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
                selected ??= StreetCatalog.ResolveProperty(row.Property);
                string house;
                try { house = PropertyGeocodingAddress.NormalizeHouseNumber(row.Property.HouseNumber); }
                catch (ApiException) { return false; }
                if (selected is null) return false;
                if (selected.Id == row.PreviousStreetId && house == row.PreviousHouseNumber && !legacyText) continue;
                // Position and provider receipts stay attached to their property;
                // this migration never calls a billable geocoder.
                await ExecuteAsync(connection, transaction, "UPDATE `Properties` SET `StreetId`=@street,`HouseNumber`=@house,`Address`=@address WHERE `Id`=@id", cancellationToken,
                    ("street", selected.Id), ("house", house), ("address", selected.StreetName + " " + house), ("id", row.Id));
            }
            await transaction.CommitAsync(cancellationToken);
            if (rows.Count == 0) return true;
            after = rows[^1].Id;
        }
    }

    private static void RecoverLegacyAddress(Property property, string address)
    {
        PostalStreet? resolved = null;
        string? normalizedHouse = null;
        // A street itself may contain a number (e.g. Október 6. utca), so try
        // every bounded numeric suffix, retaining only an unambiguous result.
        var text = address.Trim();
        if (text.Length > 255) return;
        for (var split = text.Length - 1; split > 0; split--)
        {
            if (!char.IsWhiteSpace(text[split - 1]) || !char.IsDigit(text[split])) continue;
            string house;
            try { house = PropertyGeocodingAddress.NormalizeHouseNumber(text[split..]); }
            catch (ApiException) { continue; }
            var candidate = new Property { City = property.City, District = property.District, LocationId = property.LocationId,
                Street = text[..split].Trim(), PostalCode = property.PostalCode };
            var street = StreetCatalog.ResolveProperty(candidate);
            if (street is null) continue;
            if (resolved is not null && (resolved.Id != street.Id || normalizedHouse != house)) return;
            resolved = street; normalizedHouse = house;
        }
        if (resolved is null) return;
        property.AcceptStreet(resolved); property.HouseNumber = normalizedHouse!;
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
