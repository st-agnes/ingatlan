using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public sealed class DiscoveryAlertsTests
{
    private static AppDb Context() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=model_only;User=test;Password=test",
        new MySqlServerVersion(new Version(8, 4, 0))).Options);
    private static readonly DateTime Now = new(2026, 12, 27, 12, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void FreshSchemaHasOwnedSubjectsDueIndexAndUniqueObservationReceipts()
    {
        using var db = Context();
        var subscription = db.Model.FindEntityType(typeof(DiscoveryAlertSubscription))!;
        Assert.Contains(subscription.GetIndexes(), index => index.IsUnique && index.Properties.Select(p => p.Name)
            .SequenceEqual(new[] { "UserId", "PropertyId" }));
        Assert.Contains(subscription.GetIndexes(), index => index.IsUnique && index.Properties.Select(p => p.Name)
            .SequenceEqual(new[] { "UserId", "SearchRequestId" }));
        Assert.Contains(subscription.GetIndexes(), index => index.Properties.Select(p => p.Name)
            .SequenceEqual(new[] { "Enabled", "NextCheckAt", "Id" }));
        Assert.Contains(subscription.GetForeignKeys(), key => key.PrincipalEntityType.ClrType == typeof(User));
        Assert.Contains(subscription.GetForeignKeys(), key => key.PrincipalEntityType.ClrType == typeof(Property));
        Assert.Contains(subscription.GetForeignKeys(), key => key.PrincipalEntityType.ClrType == typeof(SearchRequest));
        var observation = db.Model.FindEntityType(typeof(DiscoveryAlertObservation))!;
        Assert.Equal(new[] { "SubscriptionId", "Epoch", "CounterpartId" }, observation.FindPrimaryKey()!.Properties.Select(p => p.Name));
        var change = db.Model.FindEntityType(typeof(DiscoveryAlertChange))!;
        Assert.Contains(change.GetIndexes(), index => index.IsUnique && index.Properties.Select(p => p.Name).SequenceEqual(new[] { "PublishedSequence" }));
        Assert.Contains(change.GetIndexes(), index => index.Properties.Select(p => p.Name)
            .SequenceEqual(new[] { "PublishedSequence", "CreatedAt", "Id" }));
    }

    [Fact]
    public void NewProfilesQueueChangesWithoutMatchingOrDuplicateCapture()
    {
        using var db = Context();
        var property = new Property { OwnerId = Guid.NewGuid() };
        var search = new SearchRequest { OwnerId = Guid.NewGuid() };
        db.Properties.Add(property); db.SearchRequests.Add(search);
        DiscoveryAlerts.CaptureChanges(db);
        DiscoveryAlerts.CaptureChanges(db);
        var changes = db.Set<DiscoveryAlertChange>().Local.ToArray();
        Assert.Equal(2, changes.Length);
        Assert.Contains(changes, row => row.PropertyId == property.Id && row.SearchRequestId == null);
        Assert.Contains(changes, row => row.SearchRequestId == search.Id && row.PropertyId == null);
        Assert.All(changes, row => Assert.Null(row.PublishedSequence));
        Assert.Empty(db.UserNotifications.Local);
        Assert.Empty(db.Set<DiscoveryAlertSubscription>().Local);
    }

    [Fact]
    public void PropertyCriteriaChangesQueueWorkWhileTitlePhotoAndBookkeepingEditsDoNot()
    {
        using var db = Context();
        var property = new Property { OwnerId = Guid.NewGuid(), Price = 60_000_000, Area = 70 };
        db.Attach(property);
        property.Title = "Másik cím";
        property.Description = "Új leírás";
        property.ImagesJson = "[\"https://example.test/a.webp\"]";
        property.PhotoWorkAt = Now;
        DiscoveryAlerts.CaptureChanges(db);
        Assert.Empty(db.Set<DiscoveryAlertChange>().Local);
        property.Price = 55_000_000;
        DiscoveryAlerts.CaptureChanges(db);
        Assert.Equal(property.Id, Assert.Single(db.Set<DiscoveryAlertChange>().Local).PropertyId);
    }

    [Fact]
    public void SearchBudgetAndLocationOnlyChangesAreNotLostBehindUnchangedScalarCriteria()
    {
        using var db = Context();
        var search = new SearchRequest { OwnerId = Guid.NewGuid(), MaxPrice = 80_000_000 };
        db.Attach(search);
        search.Title = "Másik cím"; search.Description = "Másik leírás";
        DiscoveryAlerts.CaptureChanges(db);
        Assert.Empty(db.Set<DiscoveryAlertChange>().Local);
        search.LocationIdsJson = "[\"debrecen\"]";
        DiscoveryAlerts.CaptureChanges(db);
        Assert.Equal(search.Id, Assert.Single(db.Set<DiscoveryAlertChange>().Local).SearchRequestId);

        using var second = Context();
        var budget = new SearchRequest { OwnerId = Guid.NewGuid(), MaxPrice = 80_000_000 };
        second.Attach(budget); budget.MaxPrice = 100_000_000;
        DiscoveryAlerts.CaptureChanges(second);
        Assert.Equal(budget.Id, Assert.Single(second.Set<DiscoveryAlertChange>().Local).SearchRequestId);
    }

    [Fact]
    public void PublicationOrdersVisibleCommitsRatherThanSkippingLateEarlierSourceRows()
    {
        var publication = new DiscoveryAlertClock();
        var earlyVisible = new DiscoveryAlertChange { PropertyId = Guid.NewGuid(), CreatedAt = Now };
        Assert.Equal(1, DiscoveryAlerts.PublishCommitted(publication, [earlyVisible]));
        Assert.Equal(1L, earlyVisible.PublishedSequence);
        // This transaction began earlier, but was not committed/visible in the first batch.
        var lateCommit = new DiscoveryAlertChange { PropertyId = Guid.NewGuid(), CreatedAt = Now.AddMinutes(-1) };
        Assert.Equal(1, DiscoveryAlerts.PublishCommitted(publication, [earlyVisible, lateCommit]));
        Assert.Equal(2L, lateCommit.PublishedSequence);
        Assert.Equal(1L, earlyVisible.PublishedSequence);
        Assert.Equal(2L, publication.PublishedThrough);
        Assert.Equal(0, DiscoveryAlerts.PublishCommitted(publication, [earlyVisible, lateCommit]));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void DiscoveryNotificationContainsOnlyTheOwnedProfileAndNoCounterpartOrPrivatePayload(bool seller)
    {
        var ownId = Guid.NewGuid();
        var subscription = new DiscoveryAlertSubscription {
            UserId = Guid.NewGuid(), PropertyId = seller ? ownId : null, SearchRequestId = seller ? null : ownId,
            Enabled = true
        };
        var row = DiscoveryAlerts.Notification(subscription, "Biztonságos cím", Now, Guid.NewGuid());
        var item = NotificationItem.From(row);
        Assert.Equal("discovery_available", item.Kind);
        Assert.Equal("discover", item.Target!.Page);
        Assert.Equal(seller ? "property" : "search", item.Target.EntityKind);
        Assert.Equal(ownId, item.Target.EntityId);
        Assert.Equal(seller ? ownId : (Guid?)null, item.Target.PropertyId);
        Assert.Equal(seller ? (Guid?)null : ownId, item.Target.SearchRequestId);
        Assert.Null(item.Target.MatchId); Assert.Null(item.DecisionId); Assert.Null(item.FeedbackPackageId);
        Assert.Equal(0, item.Amount);
        var json = JsonSerializer.Serialize(item, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.DoesNotContain(subscription.UserId.ToString(), json);
        Assert.DoesNotContain(row.EventKey!, json);
        Assert.DoesNotContain("counterpart", json, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("latitude", json, StringComparison.OrdinalIgnoreCase);
    }
}
