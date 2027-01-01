using Microsoft.Extensions.Configuration;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class DatabaseDeploymentTests
{
    private const string PrivateMarker = "private-value-never-write-this";
    private static readonly DeploymentSettings TestDeployment = new("test", true, true);
    private static Dictionary<string, string?> Values() => new()
    {
        ["Database:InitializationMode"] = "deployment",
        ["Database:DeploymentId"] = "ci-deployment-a",
        ["Database:DeploymentImage"] = "sha256:" + new string('a', 64),
        ["Database:DeploymentRequestedAt"] = "2026-11-29T10:00:00.000Z",
        ["Database:SeedTestFixtures"] = "true",
        ["Database:SeedDemo"] = "false"
    };
    private static IConfiguration Config(Dictionary<string, string?> values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values).Build();

    [Fact]
    public void LegacyLocalInitializationDoesNotAcquireAnImplicitDeploymentIdentity()
    {
        var values = Values();
        values.Remove("Database:InitializationMode");
        values["Database:Initialize"] = "true";
        Assert.Null(DatabaseDeploymentSettings.From(Config(values), TestDeployment, false));
    }

    [Fact]
    public void DeploymentIdentityBindsTheRequestedImageTimeAndEffectiveTestCapabilities()
    {
        var settings = DatabaseDeploymentSettings.From(Config(Values()), TestDeployment, false);
        Assert.NotNull(settings);
        Assert.Equal("ci-deployment-a", settings.DeploymentId);
        Assert.Equal("sha256:" + new string('a', 64), settings.DeploymentImage);
        Assert.Equal(DateTimeOffset.Parse("2026-11-29T10:00:00Z"), settings.RequestedAt);
        Assert.Equal("test", settings.DeploymentName);
        Assert.True(settings.SeedTestFixtures);
        Assert.False(settings.SeedDemo);
        Assert.Matches("\\A[a-f0-9]{64}\\z", settings.ContractHash);
        Assert.Equal(DatabaseDeployment.ContractHashFor("test", true, false), settings.ContractHash);
    }

    [Theory]
    [InlineData("Database:DeploymentId")]
    [InlineData("Database:DeploymentImage")]
    [InlineData("Database:DeploymentRequestedAt")]
    public void EveryPartOfTheIdentityIsRequiredBeforeAnyDatabaseOperation(string missing)
    {
        var values = Values();
        values.Remove(missing);
        Assert.Throws<InvalidOperationException>(() => DatabaseDeploymentSettings.From(Config(values), TestDeployment, false));
    }

    [Theory]
    [InlineData("Database:InitializationMode", "unknown")]
    [InlineData("Database:DeploymentId", "")]
    [InlineData("Database:DeploymentId", "../production")]
    [InlineData("Database:DeploymentId", "id\n")]
    [InlineData("Database:DeploymentImage", "latest")]
    [InlineData("Database:DeploymentImage", "sha256:abc")]
    [InlineData("Database:DeploymentRequestedAt", "not-a-time")]
    public void MalformedDeploymentSelectorsAreRejected(string field, string value)
    {
        var values = Values();
        values[field] = value;
        Assert.Throws<InvalidOperationException>(() => DatabaseDeploymentSettings.From(Config(values), TestDeployment, false));
    }

    [Fact]
    public void InvalidPrivateInputNeverAppearsInAConfigurationError()
    {
        foreach (var field in new[] { "Database:InitializationMode", "Database:DeploymentImage", "Database:DeploymentRequestedAt" })
        {
            var values = Values();
            values[field] = PrivateMarker;
            var error = Assert.Throws<InvalidOperationException>(() => DatabaseDeploymentSettings.From(Config(values), TestDeployment, false));
            Assert.DoesNotContain(PrivateMarker, error.Message);
        }
    }

    [Fact]
    public void OrdinaryProductionCannotEnableDisposableTestOrDevelopmentSeedsThroughFlags()
    {
        var values = Values();
        values["Database:SeedDemo"] = "true";
        var settings = DatabaseDeploymentSettings.From(Config(values), new("production", false, false), false);
        Assert.NotNull(settings);
        Assert.Equal("production", settings.DeploymentName);
        Assert.False(settings.SeedTestFixtures);
        Assert.False(settings.SeedDemo);
        Assert.Equal(DatabaseDeployment.ContractHashFor("production", false, false), settings.ContractHash);
    }

    [Fact]
    public void SeedCapabilityChangesCannotReuseAnotherInitializationContract()
    {
        var ordinary = DatabaseDeployment.ContractHashFor("test", false, false);
        var fixtures = DatabaseDeployment.ContractHashFor("test", true, false);
        var development = DatabaseDeployment.ContractHashFor("development", false, true);
        var production = DatabaseDeployment.ContractHashFor("production", false, false);
        Assert.Equal(4, new[] { ordinary, fixtures, development, production }.Distinct().Count());
        Assert.Equal(fixtures, DatabaseDeployment.ContractHashFor("test", true, false));
        Assert.Equal("20270108-deployment-initialization-v22-client-photos", DatabaseDeployment.ProtocolVersion);
        Assert.Equal("20261228-decision-reconsideration", SchemaUpgrade.DecisionReconsiderationVersion);
        Assert.Equal("20261221-whole-search-room-bounds", SchemaUpgrade.WholeSearchRoomsVersion);
        Assert.Equal("20261226-land-property-profiles", SchemaUpgrade.LandProfilesVersion);
        Assert.Equal("20261217-required-catalogue-street", SchemaUpgrade.RequiredStreetVersion);
        Assert.Equal("20261212-conversation-message-read-state", SchemaUpgrade.MessageReadStateVersion);
        Assert.Equal("20261212-profile-activity-and-match-views", SchemaUpgrade.ProfileActivityVersion);
        Assert.Equal("20261213-profile-activity-statistics", SchemaUpgrade.ActivityStatisticsVersion);
        Assert.Equal("20261214-expiring-photo-slots", PropertyPhotoTerms.Version);
        Assert.Equal("20270105-photo-purchase-activation", PhotoPurchases.Version);
        Assert.Equal("20270108-direct-r2-photo-uploads", PropertyPhotos.Version);
        Assert.Equal("20270106-paused-listings", ListingPause.Version);
        Assert.Equal("20270107-ses-transactional-email", TransactionalEmail.Version);
    }

    [Fact]
    public void ServingFixtureVersionConstantMatchesTheActualPackagedInitializerCatalog()
    {
        Assert.Equal(TestDataSeed.CatalogVersion, DatabaseDeployment.ExpectedTestDataVersion);
    }
}
