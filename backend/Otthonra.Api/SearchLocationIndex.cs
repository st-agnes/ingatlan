using System.Data;
using System.Data.Common;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Storage;

namespace Otthonra.Api;

/// <summary>One indexed row per canonical selected location, including compact area IDs.</summary>
public sealed class SearchLocation
{
    public Guid SearchRequestId { get; set; }
    public string LocationId { get; set; } = "";
    public int SortOrder { get; set; }
}

public static class SearchLocationIndex
{
    public const string InvalidLocation = "@invalid";

    public static string[] SelectedIds(SearchRequest search)
    {
        try
        {
            var ids = LocationCatalog.ForSearch(search).Select(location => location.Id).Distinct(StringComparer.Ordinal).ToArray();
            return ids.Length is > 0 and <= LocationCatalog.MaxSearchLocations ? ids : [InvalidLocation];
        }
        catch (JsonException) { return [InvalidLocation]; }
    }

    private static EntityEntry<SearchRequest>[] Pending(AppDb db)
    {
        db.ChangeTracker.DetectChanges();
        return db.ChangeTracker.Entries<SearchRequest>().Where(entry => entry.State is EntityState.Added or EntityState.Deleted
            || entry.Entity.HasPendingLocationIds
            || entry.State == EntityState.Modified && new[] { nameof(SearchRequest.City), nameof(SearchRequest.DistrictsJson) }
                .Any(name => entry.Property(name).IsModified)).ToArray();
    }

    /// <summary>
    /// Existing-search edits lock their parent rows before the single old-links
    /// query. The principal update and key diffs commit together. New searches
    /// need no read and use SaveChanges' ordinary implicit transaction.
    /// </summary>
    public static async Task<int> SaveAsync(AppDb db, Func<Task<int>> save, CancellationToken cancellationToken)
    {
        var pending = Pending(db);
        if (pending.Length == 0) return await save().ConfigureAwait(false);
        // A loaded navigation can be stale by the time this editor acquires
        // the parent lock. Preserve its intended complete selection first.
        var intended = pending.ToDictionary(entry => entry.Entity.Id,
            entry => entry.State == EntityState.Deleted ? Array.Empty<string>() : SelectedIds(entry.Entity));
        var existingIds = pending.Where(entry => entry.State != EntityState.Added).Select(entry => entry.Entity.Id).Distinct().Order().ToArray();
        IDbContextTransaction? owned = null;
        try
        {
            if (existingIds.Length > 0)
            {
                if (db.Database.CurrentTransaction is null)
                    owned = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken).ConfigureAwait(false);
                await LockParentsAsync(db, existingIds, cancellationToken).ConfigureAwait(false);
                // Locking current read also stays correct inside a caller's
                // RepeatableRead transaction that has an earlier snapshot.
                var slots = string.Join(",", existingIds.Select((_, index) => "{" + index + "}"));
                var query = System.Runtime.CompilerServices.FormattableStringFactory.Create(
                    "SELECT * FROM `SearchLocations` WHERE `SearchRequestId` IN (" + slots + ") FOR UPDATE",
                    existingIds.Select(id => (object)id).ToArray());
                var current = await db.SearchLocations.FromSqlInterpolated(query).AsNoTracking()
                    .ToListAsync(cancellationToken).ConfigureAwait(false);
                RefreshCurrentRows(db, pending, existingIds, current);
            }
            Apply(db, pending, intended);
            var count = await save().ConfigureAwait(false);
            if (owned is not null) await owned.CommitAsync(cancellationToken).ConfigureAwait(false);
            foreach (var entry in pending)
            {
                entry.Entity.LocationSelections = db.ChangeTracker.Entries<SearchLocation>()
                    .Where(row => row.Entity.SearchRequestId == entry.Entity.Id && row.State is not (EntityState.Deleted or EntityState.Detached))
                    .Select(row => row.Entity).OrderBy(row => row.SortOrder).ThenBy(row => row.LocationId, StringComparer.Ordinal).ToList();
                entry.Entity.AcceptLocationIds();
            }
            return count;
        }
        finally
        {
            if (owned is not null) await owned.DisposeAsync().ConfigureAwait(false);
        }
    }

    private static async Task LockParentsAsync(AppDb db, Guid[] ids, CancellationToken cancellationToken)
    {
        var connection = db.Database.GetDbConnection();
        await using var command = connection.CreateCommand();
        command.Transaction = db.Database.CurrentTransaction!.GetDbTransaction();
        command.CommandTimeout = 30;
        var names = new List<string>();
        for (var index = 0; index < ids.Length; index++)
        {
            var parameter = command.CreateParameter(); parameter.ParameterName = "@search" + index;
            parameter.Value = ids[index].ToString("D"); command.Parameters.Add(parameter); names.Add(parameter.ParameterName);
        }
        command.CommandText = "SELECT `Id` FROM `SearchRequests` WHERE `Id` IN (" + string.Join(",", names) + ") ORDER BY `Id` FOR UPDATE";
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false)) { }
    }

    private static void RefreshCurrentRows(AppDb db, EntityEntry<SearchRequest>[] pending, Guid[] existingIds, List<SearchLocation> current)
    {
        var ids = existingIds.ToHashSet();
        var automatic = db.ChangeTracker.AutoDetectChangesEnabled;
        db.ChangeTracker.AutoDetectChangesEnabled = false;
        try
        {
            // A tracking query would reuse old instances and keep links that
            // another editor deleted. Rebuild only these locked parents' link
            // tracking from the authoritative current read instead.
            foreach (var entry in db.ChangeTracker.Entries<SearchLocation>()
                .Where(entry => ids.Contains(entry.Entity.SearchRequestId)).ToArray())
                entry.State = EntityState.Detached;
            foreach (var parent in pending.Where(entry => ids.Contains(entry.Entity.Id)))
                parent.Entity.LocationSelections.Clear();
            db.ChangeTracker.DetectChanges();
            foreach (var row in current) db.SearchLocations.Attach(row);
            foreach (var parent in pending.Where(entry => ids.Contains(entry.Entity.Id)))
                parent.Collection(entry => entry.LocationSelections).IsLoaded = true;
        }
        finally { db.ChangeTracker.AutoDetectChangesEnabled = automatic; }
    }

    private static void Apply(AppDb db, EntityEntry<SearchRequest>[] pending, IReadOnlyDictionary<Guid, string[]> intended)
    {
        var ids = pending.Select(entry => entry.Entity.Id).ToHashSet();
        var tracked = db.ChangeTracker.Entries<SearchLocation>().Where(entry => ids.Contains(entry.Entity.SearchRequestId))
            .GroupBy(entry => entry.Entity.SearchRequestId).ToDictionary(group => group.Key, group => group.ToArray());
        foreach (var search in pending)
        {
            var selected = intended[search.Entity.Id];
            var locations = selected.Select(LocationCatalog.Get).OfType<Location>().ToArray();
            if (search.State != EntityState.Deleted && locations.Length > 0 && locations.Length == selected.Length)
            {
                search.Entity.City = locations[0].City;
                var sameCity = locations.Where(location => location.City == search.Entity.City).ToArray();
                search.Entity.DistrictsJson = JsonSerializer.Serialize(sameCity.Any(location => location.District is null)
                    ? Array.Empty<string>() : sameCity.Select(location => location.District!).Distinct().ToArray());
                if (search.State != EntityState.Added)
                {
                    // These values belong to the complete selected-place value.
                    // An older editor may restore its original first place after
                    // a newer edit, even though EF sees no local scalar change.
                    search.Property(value => value.City).IsModified = true;
                    search.Property(value => value.DistrictsJson).IsModified = true;
                }
            }
            var positions = selected.Select((id, index) => (id, index)).ToDictionary(item => item.id, item => item.index, StringComparer.Ordinal);
            var expected = positions.Keys.ToHashSet(StringComparer.Ordinal);
            var retained = new HashSet<string>(StringComparer.Ordinal);
            foreach (var entry in tracked.GetValueOrDefault(search.Entity.Id) ?? [])
            {
                if (expected.Contains(entry.Entity.LocationId))
                {
                    if (entry.State == EntityState.Deleted) entry.State = EntityState.Unchanged;
                    entry.Entity.SortOrder = positions[entry.Entity.LocationId];
                    retained.Add(entry.Entity.LocationId);
                }
                else if (entry.State == EntityState.Added) entry.State = EntityState.Detached;
                else entry.State = EntityState.Deleted;
            }
            foreach (var id in expected.Except(retained))
                db.SearchLocations.Add(new SearchLocation { SearchRequestId = search.Entity.Id, LocationId = id, SortOrder = positions[id] });
        }
    }

    /// <summary>Read legacy JSON only during the deployment migration, before its column is dropped.</summary>
    public static async Task BackfillAsync(AppDb db, CancellationToken cancellationToken)
    {
        var connection = db.Database.GetDbConnection();
        var opened = connection.State != ConnectionState.Open;
        if (opened) await db.Database.OpenConnectionAsync(cancellationToken);
        try
        {
            await using var probe = connection.CreateCommand();
            probe.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
            probe.CommandText = "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='SearchRequests' AND COLUMN_NAME='LocationIdsJson'";
            var legacyJson = Convert.ToInt32(await probe.ExecuteScalarAsync(cancellationToken)) != 0;
            string? after = null;
            while (true)
            {
                var searches = new List<SearchRequest>();
                await using (var read = connection.CreateCommand())
                {
                    read.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
                    var json = legacyJson ? "s.`LocationIdsJson`" : "NULL";
                    var missing = legacyJson ? "" : "AND NOT EXISTS(SELECT 1 FROM `SearchLocations` l WHERE l.`SearchRequestId`=s.`Id`)";
                    read.CommandText = $"SELECT s.`Id`,s.`City`,s.`DistrictsJson`,{json} FROM `SearchRequests` s WHERE (@after IS NULL OR s.`Id`>@after) {missing} ORDER BY s.`Id` LIMIT 500";
                    var parameter = read.CreateParameter(); parameter.ParameterName = "@after"; parameter.Value = (object?)after ?? DBNull.Value; read.Parameters.Add(parameter);
                    await using var reader = await read.ExecuteReaderAsync(cancellationToken);
                    while (await reader.ReadAsync(cancellationToken)) searches.Add(new SearchRequest {
                        Id = reader.GetGuid(0), City = reader.GetString(1), DistrictsJson = reader.GetString(2),
                        LocationIdsJson = reader.IsDBNull(3) ? null : reader.GetString(3)
                    });
                }
                if (searches.Count == 0) return;
                var ids = searches.Select(search => search.Id).ToArray();
                var existing = await db.SearchLocations.Where(row => ids.Contains(row.SearchRequestId)).ToListAsync(cancellationToken);
                var bySearch = existing.GroupBy(row => row.SearchRequestId).ToDictionary(group => group.Key, group => group.ToDictionary(row => row.LocationId, StringComparer.Ordinal));
                var written = new List<SearchLocation>(existing);
                foreach (var search in searches)
                {
                    var selected = SelectedIds(search);
                    var old = bySearch.GetValueOrDefault(search.Id) ?? new Dictionary<string, SearchLocation>(StringComparer.Ordinal);
                    for (var index = 0; index < selected.Length; index++)
                    {
                        if (old.Remove(selected[index], out var row)) row.SortOrder = index;
                        else
                        {
                            row = new SearchLocation { SearchRequestId = search.Id, LocationId = selected[index], SortOrder = index };
                            db.SearchLocations.Add(row); written.Add(row);
                        }
                    }
                    db.SearchLocations.RemoveRange(old.Values);
                }
                await db.SaveChangesAsync(cancellationToken);
                foreach (var row in written) db.Entry(row).State = EntityState.Detached;
                after = searches[^1].Id.ToString("D");
            }
        }
        finally { if (opened) await db.Database.CloseConnectionAsync(); }
    }
}
