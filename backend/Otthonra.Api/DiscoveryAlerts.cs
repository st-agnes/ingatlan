using System.Data;
using System.Diagnostics;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed class DiscoveryAlertSubscription
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid? PropertyId { get; set; }
    public Guid? SearchRequestId { get; set; }
    public bool Enabled { get; set; }
    public Guid Epoch { get; set; } = Guid.NewGuid();
    public long LastSequence { get; set; }
    public bool NeedsRescan { get; set; }
    public DateTime NextCheckAt { get; set; }
}

public sealed class DiscoveryAlertChange
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid? PropertyId { get; set; }
    public Guid? SearchRequestId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public long? PublishedSequence { get; set; }
}

public sealed class DiscoveryAlertObservation
{
    public Guid SubscriptionId { get; set; }
    public Guid Epoch { get; set; }
    public Guid CounterpartId { get; set; }
}

public sealed class DiscoveryAlertClock
{
    public int Id { get; set; } = 1;
    public long PublishedThrough { get; set; }
}

public sealed record DiscoveryAlertInput(bool Enabled);
public sealed record DiscoveryAlertState(string Kind, Guid Id, bool Enabled);

/// <summary>Private subscriptions and a transactional, committed-change outbox.</summary>
public static class DiscoveryAlerts
{
    public const string Version = "20261227-discovery-alerts";
    public const int ChangeBatchSize = 500;
    public const int SubscriptionBatchSize = 200;
    public static readonly TimeSpan CheckInterval = TimeSpan.FromMinutes(5);
    private static readonly HashSet<string> PropertyCriteria = new(
        PropertyParameterEdits.MaterialPropertyNames.Concat([
            nameof(Property.Archived), nameof(Property.Position), nameof(Property.ConstructionAge), nameof(Property.Price)
        ]).Where(name => name != nameof(Property.Title)), StringComparer.Ordinal);
    private static readonly HashSet<string> SearchMetadata = new([
        nameof(SearchRequest.Id), nameof(SearchRequest.OwnerId), nameof(SearchRequest.CreationRequestId),
        nameof(SearchRequest.CreationRequestHash), nameof(SearchRequest.PublicListingKey),
        nameof(SearchRequest.Title), nameof(SearchRequest.Description), nameof(SearchRequest.CreatedAt)
    ], StringComparer.Ordinal);

    public static string Kind(DiscoveryAlertSubscription row) => row.PropertyId.HasValue ? "property" : "search";
    public static Guid EntityId(DiscoveryAlertSubscription row) => row.PropertyId ?? row.SearchRequestId!.Value;
    public static DiscoveryAlertState State(DiscoveryAlertSubscription row) => new(Kind(row), EntityId(row), row.Enabled);

    public static void ConfigureModel(ModelBuilder b)
    {
        b.Entity<DiscoveryAlertSubscription>().ToTable("DiscoveryAlertSubscriptions", table =>
            table.HasCheckConstraint("CK_DiscoveryAlertSubscriptions_Subject", "(\u0060PropertyId\u0060 IS NULL) <> (\u0060SearchRequestId\u0060 IS NULL)"));
        b.Entity<DiscoveryAlertSubscription>().HasIndex(row => new { row.UserId, row.PropertyId }).IsUnique();
        b.Entity<DiscoveryAlertSubscription>().HasIndex(row => new { row.UserId, row.SearchRequestId }).IsUnique();
        b.Entity<DiscoveryAlertSubscription>().HasIndex(row => new { row.Enabled, row.NextCheckAt, row.Id });
        b.Entity<DiscoveryAlertSubscription>().HasOne<User>().WithMany().HasForeignKey(row => row.UserId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<DiscoveryAlertSubscription>().HasOne<Property>().WithMany().HasForeignKey(row => row.PropertyId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<DiscoveryAlertSubscription>().HasOne<SearchRequest>().WithMany().HasForeignKey(row => row.SearchRequestId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<DiscoveryAlertChange>().ToTable("DiscoveryAlertChanges", table =>
            table.HasCheckConstraint("CK_DiscoveryAlertChanges_Subject", "(\u0060PropertyId\u0060 IS NULL) <> (\u0060SearchRequestId\u0060 IS NULL)"));
        b.Entity<DiscoveryAlertChange>().HasIndex(row => row.PublishedSequence).IsUnique();
        b.Entity<DiscoveryAlertChange>().HasIndex(row => new { row.PublishedSequence, row.CreatedAt, row.Id });
        b.Entity<DiscoveryAlertChange>().HasOne<Property>().WithMany().HasForeignKey(row => row.PropertyId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<DiscoveryAlertChange>().HasOne<SearchRequest>().WithMany().HasForeignKey(row => row.SearchRequestId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<DiscoveryAlertObservation>().ToTable("DiscoveryAlertObservations");
        b.Entity<DiscoveryAlertObservation>().HasKey(row => new { row.SubscriptionId, row.Epoch, row.CounterpartId });
        b.Entity<DiscoveryAlertObservation>().HasOne<DiscoveryAlertSubscription>().WithMany().HasForeignKey(row => row.SubscriptionId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<DiscoveryAlertClock>().ToTable("DiscoveryAlertClocks");
        b.Entity<DiscoveryAlertClock>().Property(row => row.Id).ValueGeneratedNever();
    }

    /// <summary>No notification or candidate search is performed during the source write.</summary>
    public static void CaptureChanges(AppDb db)
    {
        db.ChangeTracker.DetectChanges();
        var pending = db.Set<DiscoveryAlertChange>().Local.Where(row => db.Entry(row).State == EntityState.Added)
            .Select(row => (row.PropertyId, row.SearchRequestId)).ToHashSet();
        foreach (var entry in db.ChangeTracker.Entries<Property>().ToArray())
        {
            if (entry.State != EntityState.Added && !entry.Entity.HasPendingNeighborhoodIds && !(entry.State == EntityState.Modified
                && entry.Properties.Any(p => PropertyCriteria.Contains(p.Metadata.Name) && p.IsModified && !Equals(p.OriginalValue, p.CurrentValue)))) continue;
            if (pending.Add((entry.Entity.Id, null)))
                db.Set<DiscoveryAlertChange>().Add(new() { PropertyId = entry.Entity.Id });
        }
        foreach (var entry in db.ChangeTracker.Entries<SearchRequest>().ToArray())
        {
            if (entry.State != EntityState.Added && !entry.Entity.HasPendingLocationIds && !(entry.State == EntityState.Modified
                && entry.Properties.Any(p => !SearchMetadata.Contains(p.Metadata.Name) && p.IsModified && !Equals(p.OriginalValue, p.CurrentValue)))) continue;
            if (pending.Add((null, entry.Entity.Id)))
                db.Set<DiscoveryAlertChange>().Add(new() { SearchRequestId = entry.Entity.Id });
        }
    }


    /// <summary>Assign order only to already committed, visible source rows.</summary>
    public static int PublishCommitted(DiscoveryAlertClock publication, IEnumerable<DiscoveryAlertChange> changes)
    {
        var count = 0;
        foreach (var row in changes.Where(row => row.PublishedSequence is null).OrderBy(row => row.CreatedAt)
            .ThenBy(row => row.Id.ToString("D"), StringComparer.Ordinal))
        {
            row.PublishedSequence = ++publication.PublishedThrough;
            count++;
        }
        return count;
    }

    public static async Task EnsureSchemaAsync(AppDb db, CancellationToken cancellationToken = default)
    {
        foreach (var sql in SchemaStatements)
            await db.Database.ExecuteSqlRawAsync(sql, cancellationToken);
    }

    private static readonly string[] SchemaStatements = [
        """
        CREATE TABLE IF NOT EXISTS DiscoveryAlertClocks (
            Id int NOT NULL PRIMARY KEY, PublishedThrough bigint NOT NULL
        ) CHARACTER SET=utf8mb4
        """,
        "INSERT IGNORE INTO DiscoveryAlertClocks (Id,PublishedThrough) VALUES (1,0)",
        """
        CREATE TABLE IF NOT EXISTS DiscoveryAlertSubscriptions (
            Id char(36) COLLATE ascii_general_ci NOT NULL PRIMARY KEY,
            UserId char(36) COLLATE ascii_general_ci NOT NULL,
            PropertyId char(36) COLLATE ascii_general_ci NULL,
            SearchRequestId char(36) COLLATE ascii_general_ci NULL,
            Enabled tinyint(1) NOT NULL DEFAULT 0,
            Epoch char(36) COLLATE ascii_general_ci NOT NULL,
            LastSequence bigint NOT NULL DEFAULT 0,
            NeedsRescan tinyint(1) NOT NULL DEFAULT 0,
            NextCheckAt datetime(6) NOT NULL,
            CONSTRAINT CK_DiscoveryAlertSubscriptions_Subject CHECK ((PropertyId IS NULL) <> (SearchRequestId IS NULL)),
            CONSTRAINT FK_DiscoveryAlertSubscriptions_Users_UserId FOREIGN KEY(UserId) REFERENCES Users(Id) ON DELETE RESTRICT,
            CONSTRAINT FK_DiscoveryAlertSubscriptions_Properties_PropertyId FOREIGN KEY(PropertyId) REFERENCES Properties(Id) ON DELETE RESTRICT,
            CONSTRAINT FK_DiscoveryAlertSubscriptions_SearchRequests_SearchRequestId FOREIGN KEY(SearchRequestId) REFERENCES SearchRequests(Id) ON DELETE RESTRICT,
            UNIQUE KEY IX_DiscoveryAlertSubscriptions_UserId_PropertyId(UserId,PropertyId),
            UNIQUE KEY IX_DiscoveryAlertSubscriptions_UserId_SearchRequestId(UserId,SearchRequestId),
            KEY IX_DiscoveryAlertSubscriptions_Enabled_NextCheckAt_Id(Enabled,NextCheckAt,Id)
        ) CHARACTER SET=utf8mb4
        """,
        """
        CREATE TABLE IF NOT EXISTS DiscoveryAlertChanges (
            Id char(36) COLLATE ascii_general_ci NOT NULL PRIMARY KEY,
            PropertyId char(36) COLLATE ascii_general_ci NULL,
            SearchRequestId char(36) COLLATE ascii_general_ci NULL,
            CreatedAt datetime(6) NOT NULL,
            PublishedSequence bigint NULL,
            CONSTRAINT CK_DiscoveryAlertChanges_Subject CHECK ((PropertyId IS NULL) <> (SearchRequestId IS NULL)),
            CONSTRAINT FK_DiscoveryAlertChanges_Properties_PropertyId FOREIGN KEY(PropertyId) REFERENCES Properties(Id) ON DELETE RESTRICT,
            CONSTRAINT FK_DiscoveryAlertChanges_SearchRequests_SearchRequestId FOREIGN KEY(SearchRequestId) REFERENCES SearchRequests(Id) ON DELETE RESTRICT,
            UNIQUE KEY IX_DiscoveryAlertChanges_PublishedSequence(PublishedSequence),
            KEY IX_DiscoveryAlertChanges_PublishedSequence_CreatedAt_Id(PublishedSequence,CreatedAt,Id)
        ) CHARACTER SET=utf8mb4
        """,
        """
        CREATE TABLE IF NOT EXISTS DiscoveryAlertObservations (
            SubscriptionId char(36) COLLATE ascii_general_ci NOT NULL,
            Epoch char(36) COLLATE ascii_general_ci NOT NULL,
            CounterpartId char(36) COLLATE ascii_general_ci NOT NULL,
            PRIMARY KEY(SubscriptionId,Epoch,CounterpartId),
            CONSTRAINT FK_DiscoveryAlertObservations_Subscriptions_SubscriptionId FOREIGN KEY(SubscriptionId) REFERENCES DiscoveryAlertSubscriptions(Id) ON DELETE RESTRICT
        ) CHARACTER SET=utf8mb4
        """,
        "INSERT IGNORE INTO \u0060__OtthonraSchemaVersions\u0060 (Version,AppliedAt) VALUES ('20261227-discovery-alerts',UTC_TIMESTAMP(6))"
    ];

    public static async Task<HashSet<(string Kind, Guid Id)>> SnapshotEnabledAsync(AppDb db, Guid userId,
        IReadOnlyCollection<Guid> propertyIds, IReadOnlyCollection<Guid> searchIds, CancellationToken ct = default)
    {
        var rows = await db.Set<DiscoveryAlertSubscription>().AsNoTracking().Where(row => row.UserId == userId && row.Enabled
            && (row.PropertyId != null && propertyIds.Contains(row.PropertyId.Value)
                || row.SearchRequestId != null && searchIds.Contains(row.SearchRequestId.Value))).ToListAsync(ct);
        return rows.Select(row => (Kind(row), EntityId(row))).ToHashSet();
    }

    public static RouteGroupBuilder MapDiscoveryAlertEndpoints(this RouteGroupBuilder api)
    {
        api.MapGet("/discovery-alerts", async (AppDb db, ClaimsPrincipal principal, CancellationToken ct) =>
        {
            var userId = principal.UserId();
            var rows = await db.Set<DiscoveryAlertSubscription>().AsNoTracking().Where(row => row.UserId == userId && row.Enabled
                && (row.PropertyId != null && db.Properties.Any(p => p.Id == row.PropertyId && p.OwnerId == userId && !p.Archived)
                    || row.SearchRequestId != null && db.SearchRequests.Any(s => s.Id == row.SearchRequestId && s.OwnerId == userId && !s.Archived)))
                .ToListAsync(ct);
            return Results.Ok(new { items = rows.Select(State) });
        });
        api.MapGet("/discovery-alerts/{kind}/{id:guid}", async (string kind, Guid id, AppDb db, ClaimsPrincipal principal, CancellationToken ct) =>
        {
            var userId = principal.UserId();
            await OwnedAsync(db, userId, kind, id, ct);
            var row = await SubscriptionQuery(db, userId, kind, id).AsNoTracking().SingleOrDefaultAsync(ct);
            return Results.Ok(new DiscoveryAlertState(kind, id, row?.Enabled ?? false));
        });
        api.MapPut("/discovery-alerts/{kind}/{id:guid}", async (string kind, Guid id, DiscoveryAlertInput input,
            AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken ct) =>
                Results.Ok(await SetAsync(db, principal.UserId(), kind, id, input.Enabled, clock.GetUtcNow().UtcDateTime, ct)));
        return api;
    }

    public static IQueryable<DiscoveryAlertSubscription> SubscriptionQuery(AppDb db, Guid userId, string kind, Guid id) =>
        db.Set<DiscoveryAlertSubscription>().Where(row => row.UserId == userId
            && (kind == "property" ? row.PropertyId == id : row.SearchRequestId == id));

    private static async Task<(Property? Property, SearchRequest? Search)> OwnedAsync(AppDb db, Guid userId, string kind, Guid id, CancellationToken ct)
    {
        if (kind == "property")
        {
            var property = await db.Properties.AsNoTracking().SingleOrDefaultAsync(row => row.Id == id && row.OwnerId == userId && !row.Archived, ct)
                ?? throw new ApiException(404, "Az ingatlan nem található.");
            return (property, null);
        }
        if (kind == "search")
        {
            var search = await db.SearchRequests.AsNoTracking().SingleOrDefaultAsync(row => row.Id == id && row.OwnerId == userId && !row.Archived, ct)
                ?? throw new ApiException(404, "A keresés nem található.");
            return (null, search);
        }
        throw new ApiException(400, "Érvénytelen profiltípus.");
    }

    public static async Task<DiscoveryAlertState> SetAsync(AppDb db, Guid userId, string kind, Guid id, bool enabled,
        DateTime now, CancellationToken ct = default)
    {
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var owner = (await ActivityNotifications.LockUsersAsync(db, [userId], ct)).SingleOrDefault()
            ?? throw new ApiException(404, "A felhasználó nem található.");
        // The publication lock is acquired before the empty-feed observation.
        // A source committed afterwards cannot be swallowed by the baseline.
        var publication = (await db.Set<DiscoveryAlertClock>().FromSqlRaw(
            "SELECT * FROM DiscoveryAlertClocks WHERE Id=1 FOR UPDATE").ToListAsync(ct)).Single();
        var owned = await OwnedAsync(db, userId, kind, id, ct);
        var row = await SubscriptionQuery(db, userId, kind, id).SingleOrDefaultAsync(ct);
        if (row?.Enabled == enabled || row is null && !enabled)
        {
            await tx.CommitAsync(ct);
            return new(kind, id, enabled);
        }
        if (enabled && (await RecommendationSql.ExistsAsync(db, owner, owned.Property, owned.Search, exact: true, ct)
            || await RecommendationSql.ExistsAsync(db, owner, owned.Property, owned.Search, exact: false, ct)))
            throw new ApiException(409, "Az értesítés akkor kapcsolható be, amikor nincs több ajánlás.");
        if (row is null)
        {
            row = new() { UserId = userId, PropertyId = owned.Property?.Id, SearchRequestId = owned.Search?.Id };
            db.Set<DiscoveryAlertSubscription>().Add(row);
        }
        row.Enabled = enabled;
        if (enabled)
        {
            row.Epoch = Guid.NewGuid();
            row.LastSequence = publication.PublishedThrough;
            row.NeedsRescan = false;
            row.NextCheckAt = now;
        }
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return State(row);
    }

    public static UserNotification Notification(DiscoveryAlertSubscription subscription, string title, DateTime now, Guid eventId) => new() {
        UserId = subscription.UserId, Kind = "discovery_available", EventKey = "discovery_available:" + eventId.ToString("D"),
        EntityKind = Kind(subscription), EntityId = EntityId(subscription), PropertyId = subscription.PropertyId,
        SearchRequestId = subscription.SearchRequestId,
        Text = "Új ajánlások érkeztek a(z) „" + PublicProfile.Title(title, Kind(subscription) == "property" ? "ingatlanod" : "keresésed") + "” profilodhoz.",
        CreatedAt = now
    };
}

/// <summary>Bounded scheduled work. Neither /me nor feed reads execute this service.</summary>
public sealed class DiscoveryAlertService(IServiceScopeFactory scopes, TimeProvider clock, ILogger<DiscoveryAlertService> logger)
{
    public async Task<int> RunAsync(CancellationToken cancellationToken = default)
    {
        var budget = Stopwatch.StartNew();
        await PublishAsync(cancellationToken);
        Guid[] due;
        using (var scope = scopes.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            var now = clock.GetUtcNow().UtcDateTime;
            due = await db.Set<DiscoveryAlertSubscription>().AsNoTracking().Where(row => row.Enabled && row.NextCheckAt <= now)
                .OrderBy(row => row.NextCheckAt).ThenBy(row => row.Id).Select(row => row.Id)
                .Take(DiscoveryAlerts.SubscriptionBatchSize).ToArrayAsync(cancellationToken);
        }
        var emitted = 0;
        foreach (var id in due)
        {
            if (budget.Elapsed > TimeSpan.FromSeconds(45)) break;
            cancellationToken.ThrowIfCancellationRequested();
            try { if (await ProcessAsync(id, cancellationToken)) emitted++; }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
            catch (Exception exception) { logger.LogError(exception, "A discovery alert batch failed; it remains retryable."); }
        }
        await PruneAsync(cancellationToken);
        return emitted;
    }

    public async Task<int> PublishAsync(CancellationToken ct = default)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var publication = (await db.Set<DiscoveryAlertClock>().FromSqlRaw(
            "SELECT * FROM DiscoveryAlertClocks WHERE Id=1 FOR UPDATE").ToListAsync(ct)).Single();
        var pending = await db.Set<DiscoveryAlertChange>().Where(row => row.PublishedSequence == null)
            .OrderBy(row => row.CreatedAt).ThenBy(row => row.Id).Take(DiscoveryAlerts.ChangeBatchSize).ToListAsync(ct);
        DiscoveryAlerts.PublishCommitted(publication, pending);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return pending.Count;
    }

    public async Task<bool> ProcessAsync(Guid subscriptionId, CancellationToken ct = default)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        var recipient = await db.Set<DiscoveryAlertSubscription>().AsNoTracking().Where(row => row.Id == subscriptionId)
            .Select(row => (Guid?)row.UserId).SingleOrDefaultAsync(ct);
        if (!recipient.HasValue) return false;
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var owner = (await ActivityNotifications.LockUsersAsync(db, [recipient.Value], ct)).SingleOrDefault();
        if (owner is null) return false;
        var subscription = (await db.Set<DiscoveryAlertSubscription>().FromSqlInterpolated(
            $"SELECT * FROM DiscoveryAlertSubscriptions WHERE Id={subscriptionId} FOR UPDATE").ToListAsync(ct)).SingleOrDefault();
        var now = clock.GetUtcNow().UtcDateTime;
        if (subscription is null || !subscription.Enabled || subscription.NextCheckAt > now) return false;
        var property = subscription.PropertyId.HasValue
            ? await db.Properties.AsNoTracking().SingleOrDefaultAsync(p => p.Id == subscription.PropertyId && p.OwnerId == owner.Id && !p.Archived, ct) : null;
        var search = subscription.SearchRequestId.HasValue
            ? await db.SearchRequests.AsNoTracking().SingleOrDefaultAsync(s => s.Id == subscription.SearchRequestId && s.OwnerId == owner.Id && !s.Archived, ct) : null;
        if (property is null && search is null)
        {
            subscription.Enabled = false;
            await db.SaveChangesAsync(ct); await tx.CommitAsync(ct); return false;
        }
        var changes = await db.Set<DiscoveryAlertChange>().AsNoTracking()
            .Where(row => row.PublishedSequence > subscription.LastSequence)
            .OrderBy(row => row.PublishedSequence).Take(DiscoveryAlerts.ChangeBatchSize).ToArrayAsync(ct);
        subscription.NeedsRescan |= changes.Any(row => property is not null ? row.PropertyId == property.Id : row.SearchRequestId == search!.Id);
        var candidateIds = changes.Select(row => property is not null ? row.SearchRequestId : row.PropertyId)
            .Where(id => id.HasValue).Select(id => id!.Value).Distinct().ToArray();
        Guid[] eligible = candidateIds.Length == 0 ? [] : await RecommendationSql.FindEligibleCandidateIdsAsync(db, owner, property, search, candidateIds, ct);
        var newIds = new HashSet<Guid>(eligible);
        if (subscription.NeedsRescan)
        {
            var rescanned = await RecommendationSql.FindUnobservedEligibleCandidateIdsAsync(db, owner, property, search, subscription.Id, subscription.Epoch, ct);
            newIds.UnionWith(rescanned);
            subscription.NeedsRescan = rescanned.Length == DiscoveryAlerts.ChangeBatchSize;
        }
        if (newIds.Count > 0)
        {
            var seen = await db.Set<DiscoveryAlertObservation>().AsNoTracking().Where(row => row.SubscriptionId == subscription.Id
                && row.Epoch == subscription.Epoch && newIds.Contains(row.CounterpartId)).Select(row => row.CounterpartId).ToArrayAsync(ct);
            newIds.ExceptWith(seen);
        }
        foreach (var id in newIds)
            db.Set<DiscoveryAlertObservation>().Add(new() { SubscriptionId = subscription.Id, Epoch = subscription.Epoch, CounterpartId = id });
        if (newIds.Count > 0)
            db.UserNotifications.Add(DiscoveryAlerts.Notification(subscription, property?.Title ?? search!.Title, now, Guid.NewGuid()));
        if (changes.Length > 0) subscription.LastSequence = changes[^1].PublishedSequence!.Value;
        subscription.NextCheckAt = now + DiscoveryAlerts.CheckInterval;
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return newIds.Count > 0;
    }

    private async Task PruneAsync(CancellationToken ct)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var publication = (await db.Set<DiscoveryAlertClock>().FromSqlRaw(
            "SELECT * FROM DiscoveryAlertClocks WHERE Id=1 FOR UPDATE").ToListAsync(ct)).Single();
        var minimum = await db.Set<DiscoveryAlertSubscription>().Where(row => row.Enabled)
            .Select(row => (long?)row.LastSequence).MinAsync(ct) ?? publication.PublishedThrough;
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"DELETE FROM DiscoveryAlertChanges WHERE PublishedSequence <= {minimum} ORDER BY PublishedSequence LIMIT 1000", ct);
        await tx.CommitAsync(ct);
    }
}
