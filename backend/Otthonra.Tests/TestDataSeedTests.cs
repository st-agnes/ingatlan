using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

[Collection(HostedFixturePlanCollection.Name)]
public class TestDataSeedTests
{
    private static readonly Lazy<TestDataPlan> Built = new(() => TestDataSeed.BuildPlan(TestDataSeed.LoadCatalog()));
    private static TestDataPlan Plan => Built.Value;
    private static AppDb ModelOnly() => new(new DbContextOptionsBuilder<AppDb>().UseMySql(
        "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);

    [Fact]
    public void TimedEmailRecipientStartsUncheckedWithoutChangingOtherFixtureOrRegistrationDefaults()
    {
        var recipient = Assert.Single(Plan.Users, user => user.Id == TestEmailScenarios.RecipientId);
        Assert.Equal(new EmailPreferences(false, false, false, false, false), EmailPreferences.For(recipient));
        Assert.All(Plan.Users.Where(user => user.Id != recipient.Id), user => Assert.Equal(new EmailPreferences(), EmailPreferences.For(user)));
        Assert.Equal(new EmailPreferences(), EmailPreferences.For(new User()));
    }

    [Fact]
    public void EmbeddedCatalogBuildsTheEntireReadyDatasetWithRolesCreditsAndStableIds()
    {
        Assert.Equal("20261227-test-fixtures-v24", TestDataSeed.CatalogVersion);
        Assert.Equal(17, Plan.Users.Length);
        Assert.All(TestDataSeed.LoadCatalog().Users, definition => {
            Assert.False(string.IsNullOrWhiteSpace(definition.FirstName));
            var user = Assert.Single(Plan.Users, user => user.Id == TestDataSeed.StableId("user:" + definition.Key));
            Assert.Equal(definition.FirstName, user.FirstName);
            Assert.Equal(definition.LastName ?? "", user.LastName);
        });
        Assert.Equal(4, Plan.Users.Count(user => user.AccountType == AccountTypes.Agent));
        Assert.Equal(539, Plan.Properties.Length);
        Assert.Equal(557, Plan.Searches.Length);
        var commercial = Plan.Properties.Where(property => CommercialAttributes.IsCommercial(property.Type)).ToArray();
        Assert.Equal(17, commercial.Length); Assert.Equal(4, commercial.Select(property => property.CommercialType).Distinct().Count());
        Assert.Contains(commercial, property => property.Floor is null && property.BuildingFloors is null);
        Assert.All(commercial, property => { Assert.Equal(0, property.Rooms); Assert.Null(property.WholeRooms); Assert.Null(property.HalfRooms); });
        Assert.Equal(17, Plan.Searches.Count(search => CommercialAttributes.IsCommercial(search.Type)));
        Assert.Equal(229, Plan.Credits.Length);
        Assert.Equal(288, Plan.Decisions.Length);
        Assert.Equal(8, Plan.Matches.Length);
        Assert.Equal(16, Plan.Messages.Length);
        Assert.Equal(317, Plan.Notifications.Length);
        Assert.All(Plan.Users, user => {
            var initial = user.Email.StartsWith("aktivitas-", StringComparison.Ordinal) ? 500 : 100;
            var expectedCharges = Plan.Decisions.Where(item => item.ActorUserId == user.Id).Sum(item => item.Charged);
            var feedbackCharge = user.Email == "visszajelzes-elado@otthonra.local" ? 10 : 0;
            var refunds = Plan.Credits.Where(item => item.UserId == user.Id && item.RefundedDecisionId != null).Sum(item => item.Amount);
            Assert.Equal(initial - expectedCharges - feedbackCharge + refunds, user.Credits);
            Assert.True(Passwords.Verify("OtthonraDemo2026!", user.PasswordHash));
            var initialCredits = user.Email.StartsWith("aktivitas-", StringComparison.Ordinal) ? 500 : 100;
            var entry = Assert.Single(Plan.Credits, credit => credit.UserId == user.Id && credit.Amount > 0 && credit.FeedbackPackageId == null && credit.RefundedDecisionId == null);
            Assert.Equal(initialCredits, entry.Amount); Assert.Null(entry.DecisionId);
            Assert.NotNull(user.ActiveEntityId);
            Assert.Equal(user.Credits, Plan.Credits.Where(credit => credit.UserId == user.Id).Sum(credit => credit.Amount));
        });
        Assert.Equal(2513, Plan.Users.Sum(user => user.Credits));
        var ids = Plan.Users.Select(user => user.Id).Concat(Plan.Properties.Select(property => property.Id))
            .Concat(Plan.Searches.Select(search => search.Id)).Concat(Plan.Credits.Select(credit => credit.Id))
            .Concat(Plan.FeedbackPackages.Select(package => package.Id))
            .Concat(Plan.Decisions.Select(decision => decision.Id)).Concat(Plan.Matches.Select(match => match.Id))
            .Concat(Plan.Messages.Select(message => message.Id)).Concat(Plan.Notifications.Select(notification => notification.Id)).ToArray();
        Assert.Equal(ids.Length, ids.Distinct().Count());
        Assert.All(Plan.Properties, property => {
            Assert.Contains(Plan.Users, user => user.Id == property.OwnerId);
            if (LandAttributes.IsLand(property.Type)) Assert.Equal("", property.Condition);
            else Assert.Contains(property.Condition, PropertyAttributes.Conditions);
            if (Rules.Normalize(property.Type) == "LAKAS")
            {
                Assert.NotNull(property.Floor); Assert.NotNull(property.BuildingFloors);
                Assert.True(PropertyAttributes.KnownFloor(property.Floor));
                Assert.True(property.Floor <= PropertyAttributes.EffectiveTopFloor(property));
            }
            else if (Rules.Normalize(property.Type) is "HAZ" or "TELEK")
            {
                Assert.Null(property.Floor); Assert.Null(property.BuildingFloors);
            }
        });
        Assert.All(Plan.Searches, search => {
            Assert.Contains(Plan.Users, user => user.Id == search.OwnerId);
            foreach (var bound in new[] { search.MinRooms, search.MaxRooms })
                Assert.True(bound is null || bound >= 1 && decimal.Truncate(bound.Value) == bound, search.Title);
        });
        Assert.Contains(Plan.Properties, property => property.HalfRooms > 0 && property.Rooms % 1 == .5m);
    }


    [Fact]
    public void NamedLifecycleProfilesMaterializeEveryRequestedExampleWithoutChangingTheInitialSelection()
    {
        var catalog = TestDataSeed.LoadCatalog();
        var scenarios = Assert.IsType<TestLifecycleScenario[]>(catalog.LifecycleScenarios);
        Assert.Equal(24, scenarios.Length);
        Assert.Equal(4, scenarios.Count(row => row.Case == "empty_initial"));
        Assert.Equal(2, scenarios.Count(row => row.Case == "empty_all_judged"));
        Assert.Equal(2, scenarios.Count(row => row.Case == "incoming_rejected_open"));
        Assert.Equal(2, scenarios.Count(row => row.Case == "incoming_rejected_expired"));
        foreach (var role in new[] { "activitybuyer", "activityseller" })
        {
            var owner = Plan.Users.Single(user => user.Id == TestDataSeed.StableId("user:" + role));
            var ownedKeys = catalog.Fixtures.Where(row => row.Owner == role).Select(row => row.Key).ToHashSet();
            var own = scenarios.Where(row => ownedKeys.Contains(row.Profile)).ToArray();
            Assert.Equal(12, own.Length);
            Assert.Equal(new[] { "empty_all_judged", "empty_initial", "incoming_expired_seen", "incoming_expired_unseen",
                    "incoming_pending", "incoming_rejected_expired", "incoming_rejected_open", "outgoing_expired_seen",
                    "outgoing_expired_unseen", "outgoing_pending", "outgoing_rejected" },
                own.Select(row => row.Case).Distinct().Order(StringComparer.Ordinal));
            foreach (var row in own.Where(row => row.Case.StartsWith("empty_", StringComparison.Ordinal)))
            {
                var definition = catalog.Fixtures.Single(fixture => fixture.Key == row.Profile);
                var entityId = TestDataSeed.StableId(definition.Kind + ":" + row.Profile);
                var subscription = Assert.Single(Plan.DiscoverySubscriptions, item => item.UserId == owner.Id
                    && (definition.Kind == "property" ? item.PropertyId : item.SearchRequestId) == entityId);
                Assert.Equal(row.DiscoveryAlertsEnabled, subscription.Enabled);
                if (row.Case == "empty_initial")
                {
                    Assert.DoesNotContain(Plan.Decisions, item => item.ActorUserId == owner.Id && item.ActorKind == definition.Kind
                        && (definition.Kind == "property" ? item.PropertyId : item.SearchRequestId) == entityId);
                    Assert.DoesNotContain(Plan.Notifications, item => item.Kind == "discovery_available" && item.EntityId == entityId);
                    continue;
                }
                var pass = Assert.Single(Plan.Decisions, item => item.ActorUserId == owner.Id && item.ActorKind == definition.Kind
                    && (definition.Kind == "property" ? item.PropertyId : item.SearchRequestId) == entityId);
                Assert.False(pass.Liked); Assert.Equal(0, pass.Charged);
                Assert.DoesNotContain(Plan.Decisions, item => item.PropertyId == pass.PropertyId && item.SearchRequestId == pass.SearchRequestId && item.ActorKind != pass.ActorKind);
                var observation = Assert.Single(Plan.DiscoveryObservations, item => item.SubscriptionId == subscription.Id);
                Assert.Equal(subscription.Epoch, observation.Epoch);
                Assert.Equal(definition.Kind == "property" ? pass.SearchRequestId : pass.PropertyId, observation.CounterpartId);
                var notification = Assert.Single(Plan.Notifications, item => item.Kind == "discovery_available" && item.EntityId == entityId);
                Assert.True(notification.CreatedAt < pass.CreatedAt);
                Assert.Equal(owner.Id, notification.UserId);
            }
            Assert.Equal(TestDataSeed.StableId(owner.ActiveKind + ":" + catalog.Users.Single(row => row.Key == role).Active.Key), owner.ActiveEntityId);
        }
        Assert.Equal(6, Plan.DiscoverySubscriptions.Length);
        Assert.Equal(3, Plan.DiscoverySubscriptions.Count(row => row.Enabled));
        Assert.Equal(2, Plan.DiscoveryObservations.Length);
    }

    [Theory]
    [InlineData("missing-profile")]
    [InlineData("missing-activity")]
    [InlineData("wrong-case")]
    [InlineData("duplicate-key")]
    [InlineData("wrong-negative-actor")]
    [InlineData("duplicate-subscription")]
    public void InvalidLifecycleMetadataFailsBeforeAnyResetIsPossible(string fault)
    {
        var catalog = TestDataSeed.LoadCatalog();
        var scenarios = catalog.LifecycleScenarios!.ToArray();
        var review = Array.FindIndex(scenarios, row => row.Case == "empty_all_judged");
        var request = Array.FindIndex(scenarios, row => row.ActivityScenario is not null);
        switch (fault)
        {
            case "missing-profile": scenarios[0] = scenarios[0] with { Profile = "missing" }; break;
            case "missing-activity": scenarios[request] = scenarios[request] with { ActivityScenario = "missing" }; break;
            case "wrong-case": scenarios[0] = scenarios[0] with { Case = "unknown" }; break;
            case "duplicate-key": scenarios = [.. scenarios, scenarios[0]]; break;
            case "wrong-negative-actor": scenarios[review] = scenarios[review] with { NegativeActor = "other" }; break;
            case "duplicate-subscription": scenarios = [.. scenarios, scenarios[review] with { Key = "another-subscription" }]; break;
        }
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.BuildPlan(catalog with { LifecycleScenarios = scenarios }));
    }

    [Theory]
    [InlineData(99)]
    [InlineData(10001)]
    public void TestCreditAllocationsAreBoundedBeforeAnyDataIsWritten(int credits)
    {
        var catalog = TestDataSeed.LoadCatalog();
        var users = catalog.Users.ToArray();
        users[0] = users[0] with { StartingCredits = credits };
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.BuildPlan(catalog with { Users = users }));
    }

    [Fact]
    public void FeedbackTrialStartsWithOnePrepaidCampaignAndAnImmediatelyEligibleBuyerPass()
    {
        var seller = Assert.Single(Plan.Users, user => user.Email == "visszajelzes-elado@otthonra.local");
        var buyer = Assert.Single(Plan.Users, user => user.Email == "visszajelzes-kereso@otthonra.local");
        var property = Assert.Single(Plan.Properties, item => item.Id == seller.ActiveEntityId);
        var search = Assert.Single(Plan.Searches, item => item.Id == buyer.ActiveEntityId);
        var package = Assert.Single(Plan.FeedbackPackages);
        Assert.Equal(AccountTypes.Private, seller.AccountType); Assert.Equal(AccountTypes.Private, buyer.AccountType);
        Assert.Equal("property", seller.ActiveKind); Assert.Equal(property.Id, seller.ActiveEntityId);
        Assert.Equal("search", buyer.ActiveKind); Assert.Equal(search.Id, buyer.ActiveEntityId);
        Assert.Equal(SellerFeedbackPolicy.PromptSpacing - 1, buyer.FeedbackPassCounter);
        Assert.True(Rules.Compatible(property, search));
        Assert.Equal("Nyaraló", property.Type); Assert.Equal("city:Abádszalók", property.LocationId);
        Assert.Equal(property.Id, package.PropertyId); Assert.Equal(seller.Id, package.OwnerId);
        Assert.Equal(10, package.Size); Assert.Equal(0, package.ReceivedCount); Assert.True(package.Enabled);
        Assert.Equal(package.CreatedAt.AddDays(SellerFeedbackPolicy.DurationDays), package.ExpiresAt);
        Assert.Null(package.RefundedAt); Assert.Equal(0, package.RefundedCredits);
        var charge = Assert.Single(Plan.Credits, row => row.FeedbackPackageId == package.Id);
        Assert.Equal(-10, charge.Amount); Assert.Equal(seller.Id, charge.UserId); Assert.Equal(90, seller.Credits);
        Assert.Null(charge.DecisionId); Assert.Null(charge.RefundedDecisionId); Assert.Null(charge.RefundedFeedbackPackageId);
    }

    [Fact]
    public void EveryFixtureUsesAnExplicitlySyntheticOwnerScopedPointWithoutCallingGoogle()
    {
        Assert.All(Plan.Properties, property => {
            var street = Assert.IsType<PostalStreet>(StreetCatalog.Get(property.StreetId));
            Assert.Equal(street.StreetName, property.Street); Assert.Equal(street.City, property.City);
            Assert.Contains(property.PostalCode, street.PostalCodes);
            var source = TestDataSeed.PublicAddressSources.First(item => item.LocationId == property.LocationId
                && item.StreetId == property.StreetId && item.HouseNumber == property.HouseNumber);
            Assert.Equal(source.Latitude, property.Latitude); Assert.Equal(source.Longitude, property.Longitude);
            Assert.NotEqual("99999", property.HouseNumber);
            Assert.False(string.IsNullOrWhiteSpace(property.HouseNumber));
            Assert.True(PropertyGeocodingAddress.ValidCoordinates(property.Latitude, property.Longitude));
            Assert.Equal("synthetic-test-fixture", property.GeocodingProvider);
            Assert.Equal("SYNTHETIC", property.GeocodingQuality);
            Assert.StartsWith("synthetic:", property.GeocodingPlaceId);
            Assert.NotNull(property.GeocodedAt);
            Assert.Equal(PropertyGeocodingService.AddressKey(property), property.GeocodingAddressKey);
            Assert.Empty(Dto.Strings(property.NeighborhoodIdsJson)); // Native MySQL classifies them during startup.
        });
        var venkert = Plan.Properties.Single(property => property.Id == TestDataSeed.StableId("property:reka-debrecen-1"));
        var sestakert = Plan.Properties.Single(property => property.Id == TestDataSeed.StableId("property:bence-debrecen-1"));
        Assert.NotEqual((venkert.Latitude, venkert.Longitude), (sestakert.Latitude, sestakert.Longitude));
        Assert.Equal("street:aae22ff8e2d0fa698c0291dc", venkert.StreetId);
        Assert.Equal("street:6cd1dbc01d7aec3be234b7ba", sestakert.StreetId);
        Assert.All(Plan.Properties, property => Assert.False(string.IsNullOrEmpty(property.StreetId)));
    }

    [Fact]
    public void NamedRegionalFixturesUseArchivedPublicAddressPointsRatherThanInventedHouseNumbers()
    {
        var catalog = TestDataSeed.LoadCatalog();
        foreach (var fixture in catalog.Fixtures.Where(fixture => fixture.Kind == "property"))
        {
            var property = Plan.Properties.Single(item => item.Id == TestDataSeed.StableId("property:" + fixture.Key));
            var source = TestDataSeed.PublicAddressSources.First(item => item.LocationId == property.LocationId
                && item.StreetId == property.StreetId && item.HouseNumber == property.HouseNumber);
            Assert.Equal(source.Latitude, property.Latitude); Assert.Equal(source.Longitude, property.Longitude);
            Assert.Equal("synthetic:osm:" + source.SourceType + ":" + source.SourceId, property.GeocodingPlaceId);
        }
        var reported = Plan.Properties.Single(property => property.Id == TestDataSeed.StableId("property:kata-kozvetito-debrecen-1"));
        Assert.Equal("property-a53dabb8cc775b778113b421a8e88e5291cf7b5fc5249cae384e25e3cf5a87bb", PublicLanding.SourceKey("property", reported.Id));
    }

    [Fact]
    public void SyntheticNeighborhoodHintsCannotMoveAnArchivedAddressToAnotherPoint()
    {
        var source = TestDataSeed.PublicAddressSources.First(address => address.City == "Debrecen");
        var property = new Property { Id = Guid.NewGuid(), OwnerId = Guid.NewGuid(), City = source.City, LocationId = source.LocationId,
            StreetId = source.StreetId, HouseNumber = source.HouseNumber, PostalCode = source.PostalCode };
        TestDataSeed.AssignSyntheticCoordinates(property, neighborhoodHint: "Nagyerdő");
        Assert.Equal(source.Latitude, property.Latitude); Assert.Equal(source.Longitude, property.Longitude);
        Assert.Empty(Dto.Strings(property.NeighborhoodIdsJson));
        var listing = JsonSerializer.SerializeToElement(Dto.Property(property), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal("", listing.GetProperty("neighborhood").GetString());
        Assert.Empty(listing.GetProperty("neighborhoodIds").EnumerateArray());
    }

    [Fact]
    public void OnlyArchivedPublicAddressesCanReceiveFixturePoints()
    {
        var source = TestDataSeed.PublicAddressSources.First(address => address.City == "Debrecen");
        var property = new Property { OwnerId = Guid.NewGuid(), City = source.City, LocationId = source.LocationId,
            StreetId = source.StreetId, HouseNumber = "99999", PostalCode = source.PostalCode };
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.AssignSyntheticCoordinates(property));
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.AssignSyntheticCoordinates(property, "reka-debrecen-1"));
        property.HouseNumber = source.HouseNumber;
        TestDataSeed.AssignSyntheticCoordinates(property);
        Assert.Equal("SYNTHETIC", property.GeocodingQuality);
        property.StreetId = "street:000000000000000000000000";
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.AssignSyntheticCoordinates(property));
    }

    [Fact]
    public void SeededStreetSearchesHaveHardScopedChoicesAndKeepTheMixedTownAlternative()
    {
        var first = Plan.Properties.Single(property => property.Id == TestDataSeed.StableId("property:reka-debrecen-1"));
        var second = Plan.Properties.Single(property => property.Id == TestDataSeed.StableId("property:bence-debrecen-1"));
        var streets = Plan.Searches.Single(search => search.Id == TestDataSeed.StableId("search:julia-debrecen-search-2"));
        var mixed = Plan.Searches.Single(search => search.Id == TestDataSeed.StableId("search:marton-debrecen-search-2"));
        Assert.True(Rules.Compatible(first, streets)); Assert.True(Rules.Compatible(second, streets));
        Assert.True(Rules.Compatible(first, mixed)); Assert.False(Rules.Compatible(second, mixed));
        var nearby = Plan.Properties.Single(property => property.Id == TestDataSeed.StableId("property:bence-debrecen-2"));
        Assert.True(Rules.Compatible(nearby, mixed)); Assert.False(Rules.Compatible(nearby, streets));
    }

    [Fact]
    public void FeedbackTrialRejectsInvalidParticipantsPackagesAndEntityOwnership()
    {
        var catalog = TestDataSeed.LoadCatalog();
        var scenario = Assert.Single(catalog.FeedbackScenarios!);
        foreach (var invalid in new[] {
            scenario with { Buyer = scenario.Seller },
            scenario with { Seller = "missing" },
            scenario with { Size = 11 },
            scenario with { Property = scenario.Search },
            scenario with { Search = "anna-budapest" }
        })
            Assert.Throws<InvalidOperationException>(() => TestDataSeed.BuildPlan(catalog with { FeedbackScenarios = [invalid] }));
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.BuildPlan(catalog with { FeedbackScenarios = [scenario, scenario] }));
    }

    [Fact]
    public void EmbeddedFixturesCoverEveryCountyWithVariedPricesSizesRoomsAndBothHousingTypes()
    {
        var catalog = TestDataSeed.LoadCatalog();
        var emptyKeys = (catalog.LifecycleScenarios ?? []).Where(row => row.Case == "empty_initial")
            .Select(row => row.Profile).ToHashSet(StringComparer.Ordinal);
        var emptyPropertyIds = catalog.Fixtures.Where(row => row.Kind == "property" && emptyKeys.Contains(row.Key))
            .Select(row => TestDataSeed.StableId("property:" + row.Key)).ToHashSet();
        Assert.Equal(2, emptyPropertyIds.Count);
        Assert.All(Plan.Properties.Where(row => emptyPropertyIds.Contains(row.Id)), property =>
            Assert.DoesNotContain(Plan.Searches, search => property.OwnerId != search.OwnerId && Rules.Compatible(property, search)
                && AccountTypes.CanInteract(Plan.Users.Single(user => user.Id == property.OwnerId).AccountType,
                    Plan.Users.Single(user => user.Id == search.OwnerId).AccountType)));
        // These are the embedded startup fixtures deployed to Cloud Run, not a
        // separately constructed selector fixture or the browser-only demo.
        foreach (var region in RegionCatalog.All)
        {
            var properties = Plan.Properties.Where(property =>
                RegionCatalog.ForLocation(LocationCatalog.ForProperty(property)!).Contains(region.Id)).ToArray();
            var searches = Plan.Searches.Where(search =>
                RegionCatalog.ForLocations(LocationCatalog.ForSearch(search)).Contains(region.Id)).ToArray();
            Assert.True(properties.Length >= 12, $"{region.Label} needs real seeded properties.");
            Assert.True(searches.Length >= 16, $"{region.Label} needs real seeded searches.");
            Assert.Contains(properties, item => item.Type == "Lakás");
            Assert.Contains(properties, item => item.Type == "Ház");
            Assert.Contains(searches, item => item.Type == "Lakás");
            Assert.Contains(searches, item => item.Type == "Ház");
            Assert.True(properties.Select(item => item.Price).Distinct().Count() >= 6, region.Label);
            Assert.True(properties.Select(item => item.Area).Distinct().Count() >= 6, region.Label);
            Assert.True(properties.Select(item => item.Rooms).Distinct().Count() >= 6, region.Label);
            Assert.True(searches.Select(item => (item.MinPrice, item.MaxPrice)).Distinct().Count() >= 6, region.Label);
            Assert.True(searches.Select(item => (item.MinArea, item.MaxArea)).Distinct().Count() >= 6, region.Label);
            Assert.True(searches.Select(item => (item.MinRooms, item.MaxRooms)).Distinct().Count() >= 6, region.Label);
            Assert.All(properties.Where(item => item.Type == "Ház"), item => Assert.True(item.LotArea > 0));
            Assert.All(properties.Where(property => !emptyPropertyIds.Contains(property.Id)), property => Assert.Contains(searches, search =>
                property.OwnerId != search.OwnerId && Rules.Compatible(property, search)
                && AccountTypes.CanInteract(Plan.Users.Single(user => user.Id == property.OwnerId).AccountType,
                    Plan.Users.Single(user => user.Id == search.OwnerId).AccountType)));
        }
    }

    [Theory]
    [InlineData("anna@otthonra.local")]
    [InlineData("peter@otthonra.local")]
    [InlineData("eszter@otthonra.local")]
    public void OriginalDefaultProfilesReceiveDozensOfPrivateAndAgentRecommendations(string email)
    {
        var user = Assert.Single(Plan.Users, item => item.Email == email);
        IEnumerable<Guid> owners;
        if (user.ActiveKind == "search")
        {
            var search = Assert.Single(Plan.Searches, item => item.Id == user.ActiveEntityId);
            Assert.Equal(user.Id, search.OwnerId);
            owners = Plan.Properties.Where(property => Rules.Compatible(property, search)).Select(property => property.OwnerId);
        }
        else
        {
            var property = Assert.Single(Plan.Properties, item => item.Id == user.ActiveEntityId);
            Assert.Equal(user.Id, property.OwnerId);
            owners = Plan.Searches.Where(search => Rules.Compatible(property, search)).Select(search => search.OwnerId);
        }
        var matches = owners.ToArray();
        Assert.True(matches.Length >= 30, "The original test profile needs many fresh candidates.");
        Assert.Contains(matches, id => Plan.Users.Single(candidate => candidate.Id == id).AccountType == AccountTypes.Agent);
        Assert.Contains(matches, id => Plan.Users.Single(candidate => candidate.Id == id).AccountType == AccountTypes.Private);
    }

    [Fact]
    public void EveryAgentStartsWithACompatibleSearchAndTheCorrectOneCreditCost()
    {
        var peter = Plan.Users.Single(user => user.Email == "peter@otthonra.local");
        var property = Plan.Properties.Single(item => item.Id == peter.ActiveEntityId);
        foreach (var agent in Plan.Users.Where(user => user.AccountType == AccountTypes.Agent))
        {
            Assert.Equal("search", agent.ActiveKind);
            var search = Assert.Single(Plan.Searches, item => item.Id == agent.ActiveEntityId && item.OwnerId == agent.Id);
            Assert.True(Rules.Compatible(property, search));
            Assert.Equal(1, AccountTypes.LikeCost(agent.AccountType, agent.ActiveKind));
            Assert.Contains(Plan.Properties, item => item.OwnerId == agent.Id);
        }
    }

    [Fact]
    public void FixtureIdsAreNamespacedStableAndIndependentOfRandomDatabaseKeys()
    {
        Assert.Equal(TestDataSeed.StableId("user:anna"), TestDataSeed.StableId("user:anna"));
        Assert.NotEqual(TestDataSeed.StableId("user:anna"), TestDataSeed.StableId("property:anna"));
        Assert.Equal(Plan.Users.Single(user => user.Email == "anna@otthonra.local").Id, TestDataSeed.StableId("user:anna"));
        Assert.Throws<ArgumentException>(() => TestDataSeed.StableId(" "));
    }

    [Fact]
    public void DeploymentHistoryKeysDistinguishRevisionsAndLocalCatalogVersions()
    {
        Assert.Equal("local:20261227-test-fixtures-v24", TestDataSeed.RevisionKey(null, TestDataSeed.CatalogVersion));
        Assert.Equal("ci-fixtures-a", TestDataSeed.RevisionKey("ci-fixtures-a", TestDataSeed.CatalogVersion));
        Assert.NotEqual(TestDataSeed.RevisionKey("ci-fixtures-a", TestDataSeed.CatalogVersion), TestDataSeed.RevisionKey("ci-fixtures-b", TestDataSeed.CatalogVersion));
        Assert.NotEqual(TestDataSeed.RevisionKey(null, "catalog-v1"), TestDataSeed.RevisionKey(null, "catalog-v2"));
        foreach (var revision in new[] { "", "../production", "UPPERCASE", "x\ny", "x\n", new string('x', 201) })
            Assert.Throws<InvalidOperationException>(() => TestDataSeed.RevisionKey(revision, TestDataSeed.CatalogVersion));
    }

    [Fact]
    public void DeleteOrderIncludesEveryApplicationTableAndRespectsAllForeignKeysWithoutTouchingSeedHistory()
    {
        using var db = ModelOnly();
        var order = TestDataSeed.DeletionOrder(db.Model).ToList();
        var tables = db.Model.GetEntityTypes().Select(entity => entity.GetTableName()!).Distinct().ToArray();
        Assert.Equal(tables.Length, order.Count);
        Assert.Contains("PaymentOrders", order); Assert.Contains("UserReports", order);
        Assert.Contains("PhotoPurchases", order);
        Assert.True(order.IndexOf("PaymentOrders") < order.IndexOf("PhotoPurchases"));
        Assert.True(order.IndexOf("PhotoPurchases") < order.IndexOf("Properties"));
        Assert.True(order.IndexOf("PhotoPurchases") < order.IndexOf("Users"));
        Assert.Contains("PropertyNeighborhoods", order);
        Assert.True(order.IndexOf("PropertyNeighborhoods") < order.IndexOf("Properties"));
        Assert.DoesNotContain("__OtthonraTestSeeds", order); Assert.DoesNotContain("__OtthonraSchemaVersions", order);
        Assert.DoesNotContain("NeighborhoodSearchAreas", order); Assert.DoesNotContain("__OtthonraNeighborhoodDataset", order);
        Assert.DoesNotContain("StreetCatalog", order); Assert.DoesNotContain("__OtthonraStreetDataset", order);
        Assert.DoesNotContain("__OtthonraStreetAssociation", order);
        Assert.DoesNotContain("MatchingLocationAreas", order); Assert.DoesNotContain("MatchingLocationMembers", order);
        Assert.DoesNotContain("__OtthonraMatchingGeography", order);
        Assert.DoesNotContain("MatchingPropertyPoints", order); // Points now belong to the Properties row itself.
        foreach (var entity in db.Model.GetEntityTypes())
        foreach (var foreignKey in entity.GetForeignKeys())
            Assert.True(order.IndexOf(entity.GetTableName()!) < order.IndexOf(foreignKey.PrincipalEntityType.GetTableName()!),
                "Child records must be deleted before their referenced user/entity.");
    }

    [Theory]
    [InlineData("production", false)]
    [InlineData("development", false)]
    [InlineData("test", false)]
    [InlineData("production", true)]
    public async Task AFlagOrMisleadingNameCannotAuthorizeOrdinaryProductionOrDevelopmentResets(string name, bool isTest)
    {
        // A null context proves validation happens before opening any DB connection.
        await Assert.ThrowsAsync<InvalidOperationException>(() => TestDataSeed.RunAsync(null!, new DeploymentSettings(name, isTest, false), "ci-fixtures-a"));
    }

    private static TestFixtureCatalog MinimalCatalog()
    {
        var original = TestDataSeed.LoadCatalog().Fixtures[0];
        return new("test-catalog", "FixturePassword2026!",
            [new("owner", "Kitalált tesztelő", "fixture@example.test", "", AccountTypes.Private, new(original.Kind, original.Key))],
            [original with { Owner = "owner" }]);
    }

    [Fact]
    public void InvalidCatalogGraphIsRejectedBeforeItCanBeUsedForReset()
    {
        var catalog = MinimalCatalog();
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.BuildPlan(catalog with {
            Fixtures = [catalog.Fixtures[0] with { Owner = "missing" }]
        }));
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.BuildPlan(catalog with {
            Fixtures = [catalog.Fixtures[0], catalog.Fixtures[0]]
        }));
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.BuildPlan(catalog with {
            Users = [catalog.Users[0] with { Active = new("search", catalog.Fixtures[0].Key) }]
        }));
        Assert.Throws<ApiException>(() => TestDataSeed.BuildPlan(catalog with {
            Users = [catalog.Users[0] with { AccountType = "admin" }]
        }));
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.BuildPlan(catalog with {
            Fixtures = [catalog.Fixtures[0] with { Kind = "unknown", Input = JsonSerializer.SerializeToElement(new { title = "Invalid" }) }]
        }));
    }
}
