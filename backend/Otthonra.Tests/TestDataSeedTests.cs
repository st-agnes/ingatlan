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
    public void EmbeddedCatalogBuildsTheEntireReadyDatasetWithRolesCreditsAndStableIds()
    {
        Assert.Equal("20261213-test-fixtures-v17", TestDataSeed.CatalogVersion);
        Assert.Equal(17, Plan.Users.Length);
        Assert.All(TestDataSeed.LoadCatalog().Users, definition => {
            Assert.False(string.IsNullOrWhiteSpace(definition.FirstName));
            var user = Assert.Single(Plan.Users, user => user.Id == TestDataSeed.StableId("user:" + definition.Key));
            Assert.Equal(definition.FirstName, user.FirstName);
            Assert.Equal(definition.LastName ?? "", user.LastName);
        });
        Assert.Equal(4, Plan.Users.Count(user => user.AccountType == AccountTypes.Agent));
        Assert.Equal(481, Plan.Properties.Length);
        Assert.Equal(499, Plan.Searches.Length);
        Assert.Equal(218, Plan.Credits.Length);
        Assert.Equal(268, Plan.Decisions.Length);
        Assert.Equal(8, Plan.Matches.Length);
        Assert.Equal(16, Plan.Messages.Length);
        Assert.Equal(300, Plan.Notifications.Length);
        Assert.All(Plan.Users, user => {
            var initial = user.Email.StartsWith("aktivitas-", StringComparison.Ordinal) ? 500 : 100;
            var expectedCharges = Plan.Decisions.Where(item => item.ActorUserId == user.Id).Sum(item => item.Charged);
            var feedbackCharge = user.Email == "visszajelzes-elado@otthonra.local" ? 10 : 0;
            Assert.Equal(initial - expectedCharges - feedbackCharge, user.Credits);
            Assert.True(Passwords.Verify("OtthonraDemo2026!", user.PasswordHash));
            var initialCredits = user.Email.StartsWith("aktivitas-", StringComparison.Ordinal) ? 500 : 100;
            var entry = Assert.Single(Plan.Credits, credit => credit.UserId == user.Id && credit.Amount > 0 && credit.FeedbackPackageId == null);
            Assert.Equal(initialCredits, entry.Amount); Assert.Null(entry.DecisionId);
            Assert.NotNull(user.ActiveEntityId);
            Assert.Equal(user.Credits, Plan.Credits.Where(credit => credit.UserId == user.Id).Sum(credit => credit.Amount));
        });
        Assert.Equal(2521, Plan.Users.Sum(user => user.Credits));
        var ids = Plan.Users.Select(user => user.Id).Concat(Plan.Properties.Select(property => property.Id))
            .Concat(Plan.Searches.Select(search => search.Id)).Concat(Plan.Credits.Select(credit => credit.Id))
            .Concat(Plan.FeedbackPackages.Select(package => package.Id))
            .Concat(Plan.Decisions.Select(decision => decision.Id)).Concat(Plan.Matches.Select(match => match.Id))
            .Concat(Plan.Messages.Select(message => message.Id)).Concat(Plan.Notifications.Select(notification => notification.Id)).ToArray();
        Assert.Equal(ids.Length, ids.Distinct().Count());
        Assert.All(Plan.Properties, property => {
            Assert.Contains(Plan.Users, user => user.Id == property.OwnerId);
            Assert.Contains(property.Condition, PropertyAttributes.Conditions);
            if (Rules.Normalize(property.Type) is "LAKAS" or "UZLETHELYISEG")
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
        Assert.All(Plan.Searches, search => Assert.Contains(Plan.Users, user => user.Id == search.OwnerId));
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
        var property = Assert.Single(Plan.Properties, item => item.OwnerId == seller.Id);
        var search = Assert.Single(Plan.Searches, item => item.OwnerId == buyer.Id);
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
            if (property.StreetId is null) Assert.Equal("OTTHONRA TEST", property.Street);
            else Assert.Equal("99999", property.HouseNumber);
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
        var venkertPoint = NeighborhoodCatalog.RepresentativePoint("neighborhood:e8c749e1fc0a306c717ad312")!;
        var sestakertPoint = NeighborhoodCatalog.RepresentativePoint("neighborhood:f22df415c7b5ea79925e8886")!;
        Assert.Equal(venkertPoint.Latitude, venkert.Latitude); Assert.Equal(venkertPoint.Longitude, venkert.Longitude);
        Assert.Equal(sestakertPoint.Latitude, sestakert.Latitude); Assert.Equal(sestakertPoint.Longitude, sestakert.Longitude);
        Assert.NotEqual((venkert.Latitude, venkert.Longitude), (sestakert.Latitude, sestakert.Longitude));
        Assert.Equal("street:aae22ff8e2d0fa698c0291dc", venkert.StreetId);
        Assert.Equal("street:6cd1dbc01d7aec3be234b7ba", sestakert.StreetId);
        Assert.Equal(2, Plan.Properties.Count(property => property.StreetId is not null));
        foreach (var property in Plan.Properties.Where(property => property.City is "Abádszalók" or "Hajdúszoboszló"))
        {
            var ownMunicipality = NeighborhoodCatalog.TestPointForCity(property.City)!;
            Assert.Equal(ownMunicipality.Latitude, property.Latitude);
            Assert.Equal(ownMunicipality.Longitude, property.Longitude);
            Assert.Equal("synthetic:city:" + property.City, property.GeocodingPlaceId);
        }
    }

    [Fact]
    public void NamedRegionalFixtureNeighborhoodsUseTheirIntendedSyntheticPoints()
    {
        foreach (var (city, name, id, count) in new[] {
            ("Debrecen", "Nagyerdő", "neighborhood:30c36d292fe81bc8165c0e41", 8),
            ("Hajdúsámson", "Sámsonkert", "neighborhood:28e667be3700f728415d51f3", 9)
        })
        {
            var fixtureIds = TestDataSeed.LoadCatalog().Fixtures.Where(fixture => fixture.Kind == "property"
                    && fixture.Input.GetProperty("city").GetString() == city
                    && fixture.Input.GetProperty("neighborhood").GetString() == name)
                .Select(fixture => TestDataSeed.StableId("property:" + fixture.Key)).ToHashSet();
            Assert.Equal(count, fixtureIds.Count);
            var properties = Plan.Properties.Where(property => fixtureIds.Contains(property.Id)).ToArray();
            Assert.Equal(count, properties.Length);
            var expected = NeighborhoodCatalog.RepresentativePoint(id)!;
            Assert.All(properties, property => {
                Assert.Equal(expected.Latitude, property.Latitude);
                Assert.Equal(expected.Longitude, property.Longitude);
                Assert.Equal("synthetic:" + id, property.GeocodingPlaceId);
            });
        }
        var reported = Plan.Properties.Single(property => property.Id == TestDataSeed.StableId("property:kata-kozvetito-debrecen-1"));
        Assert.Equal("synthetic:neighborhood:30c36d292fe81bc8165c0e41", reported.GeocodingPlaceId);
        Assert.Equal("property-a53dabb8cc775b778113b421a8e88e5291cf7b5fc5249cae384e25e3cf5a87bb", PublicLanding.SourceKey("property", reported.Id));
    }

    [Fact]
    public void SyntheticNeighborhoodHintChoosesOnlyThePointBeforeNativeClassification()
    {
        const string nagyerdo = "neighborhood:30c36d292fe81bc8165c0e41";
        var property = new Property { Id = Guid.NewGuid(), OwnerId = Guid.NewGuid(), City = "Debrecen", LocationId = "city:Debrecen", Street = "OTTHONRA TEST", HouseNumber = "1" };
        TestDataSeed.AssignSyntheticCoordinates(property, neighborhoodHint: "Nagyerdő");
        var expected = NeighborhoodCatalog.RepresentativePoint(nagyerdo)!;
        Assert.Equal(expected.Latitude, property.Latitude);
        Assert.Equal(expected.Longitude, property.Longitude);
        Assert.Empty(Dto.Strings(property.NeighborhoodIdsJson));
        var listing = JsonSerializer.SerializeToElement(Dto.Property(property), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal("", listing.GetProperty("neighborhood").GetString());
        Assert.Empty(listing.GetProperty("neighborhoodIds").EnumerateArray());
    }

    [Fact]
    public void RealStreetNamesOnlyReceiveSyntheticPointsInTheTwoExplicitFictionalFixtures()
    {
        var property = new Property { OwnerId = Guid.NewGuid(), City = "Debrecen", LocationId = "city:Debrecen", Street = "Böszörményi út",
            StreetId = "street:aae22ff8e2d0fa698c0291dc", HouseNumber = "99999", PostalCode = "4027" };
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.AssignSyntheticCoordinates(property));
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.AssignSyntheticCoordinates(property, "unrelated"));
        TestDataSeed.AssignSyntheticCoordinates(property, "reka-debrecen-1");
        Assert.Equal("SYNTHETIC", property.GeocodingQuality);
        property.HouseNumber = "12";
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.AssignSyntheticCoordinates(property, "reka-debrecen-1"));
        property.HouseNumber = "99999"; property.StreetId = "street:6cd1dbc01d7aec3be234b7ba";
        Assert.Throws<InvalidOperationException>(() => TestDataSeed.AssignSyntheticCoordinates(property, "reka-debrecen-1"));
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
            Assert.All(properties, property => Assert.Contains(searches, search =>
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
        Assert.Equal("local:20261213-test-fixtures-v17", TestDataSeed.RevisionKey(null, TestDataSeed.CatalogVersion));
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
