using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Otthonra.Api;
using Xunit;

namespace Otthonra.Tests;

public class UserNameTests
{
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    [Fact]
    public void RegistrationAcceptsOnlyAnExplicitGivenNameWithoutTheOldFullNameField()
    {
        var input = JsonSerializer.Deserialize<RegisterInput>("""
            {"firstName":"Anna Mária","lastName":"","email":"anna@example.test","password":"Teszt6","phone":"+36305550101"}
            """, Web)!;
        Assert.Null(input.Name);
        var user = new User();
        UserNames.Apply(user, UserNames.Input(input.FirstName, input.LastName, input.Name));
        Assert.Equal("Anna Mária", user.FirstName);
        Assert.Equal("", user.LastName);
        Assert.Equal("Anna Mária", user.Name);
    }

    [Fact]
    public void StructuredNamesTakePrecedenceOverTheLegacyCombinedValue()
    {
        var names = UserNames.Input(" Anna Mária ", " Kovács-Nagy ", "Ignored Legacy");
        Assert.Equal(new UserNameParts("Anna Mária", "Kovács-Nagy"), names);
        Assert.Equal("Kovács-Nagy Anna Mária", UserNames.Display(names.FirstName, names.LastName));
    }

    [Theory]
    [InlineData(null, "Kovács")]
    [InlineData("", "")]
    [InlineData("   ", "Kovács")]
    public void SupplyingASurnameOrLegacyFallbackCannotReplaceARequiredExplicitGivenName(string? firstName, string lastName)
    {
        var error = Assert.Throws<ApiException>(() => UserNames.Input(firstName, lastName, "Legacy Anna"));
        Assert.Equal(400, error.Status);
        Assert.Contains("keresztnév", error.Message);
    }

    [Fact]
    public void BothNamePartsHaveBoundedIndependentLengths()
    {
        _ = UserNames.Input(new string('a', 100), new string('b', 100));
        Assert.Throws<ApiException>(() => UserNames.Input(new string('a', 101), ""));
        Assert.Throws<ApiException>(() => UserNames.Input("Anna", new string('b', 101)));
    }

    [Theory]
    [InlineData("Kovács Anna", "Anna", "Kovács")]
    [InlineData("Kovács-Nagy  Anna", "Anna", "Kovács-Nagy")]
    [InlineData("Anna", "Anna", "")]
    public void LegacyNamesUseThePreviousHungarianGivenNameRule(string legacy, string first, string last)
    {
        var expected = new UserNameParts(first, last);
        Assert.Equal(expected, UserNames.SplitLegacy(legacy));
        Assert.Equal(expected, UserNames.Input(null, null, legacy));
        var user = new User { Name = legacy };
        Assert.Equal(first, user.FirstName); Assert.Equal(last, user.LastName);
    }

    [Fact]
    public void DatabaseStoresOnlyTheCanonicalNameParts()
    {
        using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseMySql(
            "Server=localhost;Database=model_only;User=test;Password=test", new MySqlServerVersion(new Version(8, 4, 0))).Options);
        var entity = db.Model.FindEntityType(typeof(User))!;
        Assert.Null(entity.FindProperty(nameof(User.Name)));
        foreach (var name in new[] { nameof(User.FirstName), nameof(User.LastName) })
        {
            var field = entity.FindProperty(name)!;
            Assert.False(field.IsNullable); Assert.Equal(100, field.GetMaxLength());
        }
        var sql = db.Users.Select(user => new { user.Id, user.FirstName, user.AccountType }).Take(50).ToQueryString();
        Assert.Contains("`FirstName`", sql); Assert.DoesNotContain("`LastName`", sql); Assert.DoesNotContain("`Name`", sql);
    }

    [Fact]
    public void PublicCardsKeepCompoundGivenNamesWithoutPublishingSurnames()
    {
        var owner = new User { FirstName = "Anna Mária", LastName = "PrivateFamilyMarker" };
        var property = new Property { LocationId = "city:Debrecen", City = "Debrecen", Type = "Lakás", Price = 50_000_000, Area = 50, Rooms = 2 };
        var card = JsonSerializer.SerializeToElement(Dto.Property(property, ownerGivenName: owner.FirstName), Web);
        Assert.Equal("Anna Mária", card.GetProperty("ownerFirstName").GetString());
        Assert.DoesNotContain(owner.LastName, card.GetRawText());
        var teaser = PublicLanding.PropertyTeaser(property, owner.AccountType, ownerGivenName: owner.FirstName)!.Value.Teaser;
        Assert.Equal("Anna Mária", teaser.OwnerFirstName);
        var search = new SearchRequest { City = "Debrecen", LocationIdsJson = "[\"city:Debrecen\"]" };
        var searchCard = JsonSerializer.SerializeToElement(Dto.Search(search, ownerGivenName: owner.FirstName), Web);
        Assert.Equal("Anna Mária", searchCard.GetProperty("ownerFirstName").GetString());
        Assert.DoesNotContain(owner.LastName, searchCard.GetRawText());
        Assert.Equal("Anna Mária", PublicListings.Property(property, owner.AccountType, ownerGivenName: owner.FirstName)!.OwnerFirstName);
        Assert.Equal("Anna Mária", PublicListings.Search(search, owner.AccountType, ownerGivenName: owner.FirstName)!.OwnerFirstName);
        Assert.Equal("Anna Mária", PublicProfile.GivenName(owner.FirstName));
        Assert.Equal("", PublicProfile.GivenName("anna@example.test"));
        Assert.Equal("", PublicProfile.GivenName("Anna <script>"));
    }

    [Fact]
    public void PrivateOwnProfileRetainsBothEditablePartsAndTheComputedDisplayName()
    {
        var user = new User { FirstName = "Anna Mária", LastName = "Kovács" };
        var own = JsonSerializer.SerializeToElement(Dto.Profile(user), Web);
        Assert.Equal("Anna Mária", own.GetProperty("firstName").GetString());
        Assert.Equal("Kovács", own.GetProperty("lastName").GetString());
        Assert.Equal("Kovács Anna Mária", own.GetProperty("name").GetString());
    }

    [Fact]
    public void MatchedContactNameIsComposedFromBothPartsWithoutAStoredFullName()
    {
        var seller = new User { FirstName = "Anna Mária", LastName = "Kovács-Nagy" };
        var buyer = new User { FirstName = "Péter" };
        var property = new Property { OwnerId = seller.Id };
        var search = new SearchRequest { OwnerId = buyer.Id };
        var match = new Match { PropertyId = property.Id, SearchRequestId = search.Id };
        var row = PublicListingConnections.ForListing(new[] { match }.AsQueryable(), new[] { property }.AsQueryable(),
            new[] { search }.AsQueryable(), new[] { seller, buyer }.AsQueryable(), buyer.Id, "property", property.Id).Single();
        Assert.Equal("Kovács-Nagy Anna Mária", PublicListingConnections.From(row).Contact!.Name);
    }

    [Fact]
    public void NotificationAndFeedbackUseTheExplicitCompoundGivenName()
    {
        var property = new Property { Title = "Otthon" }; var search = new SearchRequest { Title = "Keresés" };
        var decision = new Decision { ActorKind = "property" };
        var notification = ActivityNotifications.IncomingLike(decision, property, search, "PrivateFamilyMarker Wrong", actorGivenName: "Anna Mária");
        Assert.StartsWith("Anna Mária kedvelte", notification.Text);
        Assert.DoesNotContain("PrivateFamilyMarker", notification.Text);
        Assert.Equal("Segíts Anna Máriának egy visszajelzéssel", SellerFeedbackPolicy.PromptTitle("Anna Mária", givenNameProvided: true));
    }
}
