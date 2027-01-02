using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using Microsoft.EntityFrameworkCore.Infrastructure;
using NetTopologySuite.Geometries;

namespace Otthonra.Api;

public sealed class User
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string FirstName { get; set; } = "";
    public string LastName { get; set; } = "";
    [NotMapped]
    public string Name
    {
        get => UserNames.Display(FirstName, LastName);
        set => UserNames.Apply(this, UserNames.SplitLegacy(value));
    }
    public string Email { get; set; } = "";
    public string Phone { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public DateTime? EmailVerifiedAt { get; set; }
    public int AuthVersion { get; set; }
    public bool EmailContactRequests { get; set; } = true;
    public bool EmailMatches { get; set; } = true;
    public bool EmailMessages { get; set; } = true;
    public bool EmailDiscovery { get; set; } = true;
    public bool EmailAccountActivity { get; set; } = true;
    public string AccountType { get; set; } = AccountTypes.Private;
    public int Credits { get; set; }
    public bool PhotoWalletEnabled { get; set; } = true;
    public int FeedbackPassCounter { get; set; }
    public string? ActiveKind { get; set; }
    public Guid? ActiveEntityId { get; set; }
    public DateTime? NotificationLastVisitAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
public sealed class Property
{
    public int CreationRequestHashVersion { get; set; } = 1;
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid OwnerId { get; set; }
    public Guid? CreationRequestId { get; set; }
    public string? CreationRequestHash { get; set; }
    public string? PublicListingKey { get; set; }
    public string Title { get; set; } = "";
    public string City { get; set; } = "";
    public string District { get; set; } = "";
    public string LocationId { get; set; } = "";
    public decimal? LotArea { get; set; }
    public string Address { get; set; } = "";
    public bool HideStreet { get; set; } = true;
    public bool HideHouseNumber { get; set; } = true;
    private string? enteredStreet;
    // The catalogue is the single source of the street name. Typed text is
    // transient input only and is discarded after its identity is resolved.
    [NotMapped]
    public string Street
    {
        get => enteredStreet ?? (string.IsNullOrEmpty(StreetId) ? "" : StreetCatalog.Get(StreetId)?.StreetName ?? "");
        set => enteredStreet = value;
    }
    public string? StreetId { get; set; } = "";
    public bool NoPostalAddress { get; set; }
    internal void AcceptStreet(PostalStreet street) { StreetId = street.Id; enteredStreet = null; }
    public string HouseNumber { get; set; } = "";
    public string PostalCode { get; set; } = "";
    private Point? position;
    private double? pendingLatitude;
    private double? pendingLongitude;
    // This is the only persisted coordinate. The scalar adapters below keep
    // address/geocoder code independent of the database geometry format.
    [JsonIgnore]
    public Point? Position
    {
        get => position;
        set { position = value; pendingLatitude = value?.Y; pendingLongitude = value?.X; }
    }
    [NotMapped]
    public double? Latitude
    {
        get => position?.Y ?? pendingLatitude;
        set { pendingLongitude = Longitude; pendingLatitude = value; UpdatePosition(); }
    }
    [NotMapped]
    public double? Longitude
    {
        get => position?.X ?? pendingLongitude;
        set { pendingLatitude = Latitude; pendingLongitude = value; UpdatePosition(); }
    }
    private void UpdatePosition() => position = pendingLatitude.HasValue && pendingLongitude.HasValue
        ? new Point(pendingLongitude.Value, pendingLatitude.Value) { SRID = 4326 } : null;
    public DateTime? GeocodedAt { get; set; }
    public string GeocodingProvider { get; set; } = "";
    public string GeocodingPlaceId { get; set; } = "";
    public string GeocodingQuality { get; set; } = "";
    public string GeocodingAddressKey { get; set; } = "";
    [JsonIgnore]
    public List<PropertyNeighborhood> NeighborhoodMemberships { get; set; } = [];
    private string? pendingNeighborhoodIds;
    [NotMapped, JsonIgnore]
    internal bool HasPendingNeighborhoodIds { get; private set; }
    [NotMapped]
    public string? NeighborhoodIdsJson
    {
        get => HasPendingNeighborhoodIds ? pendingNeighborhoodIds
            : JsonSerializer.Serialize(NeighborhoodMemberships.Select(row => row.NeighborhoodId).Order(StringComparer.Ordinal));
        set { pendingNeighborhoodIds = value; HasPendingNeighborhoodIds = true; }
    }
    internal void AcceptNeighborhoodIds() { pendingNeighborhoodIds = null; HasPendingNeighborhoodIds = false; }
    public string Description { get; set; } = "";
    public string Type { get; set; } = "Lakás";
    public decimal Price { get; set; }
    public decimal Area { get; set; }
    public string CommercialType { get; set; } = "";
    public string LandType { get; set; } = "";
    public string LandPosition { get; set; } = "";
    public string LandZone { get; set; } = "";
    public decimal? MaxBuildability { get; set; }
    public decimal? MaxBuildingHeight { get; set; }
    public string LandElectricity { get; set; } = "";
    public string LandWater { get; set; } = "";
    public string LandGas { get; set; } = "";
    public string LandSewer { get; set; } = "";
    public decimal Rooms { get; set; }
    public int? WholeRooms { get; set; }
    public int? HalfRooms { get; set; }
    public decimal? Floor { get; set; }
    public bool FloorIsUpperRange { get; set; }
    public bool? IsAttic { get; set; }
    public int? BuildingFloors { get; set; }
    public bool? PrivateGarden { get; set; }
    public string Condition { get; set; } = "";
    public string Building { get; set; } = "";
    public int? ConstructionYear { get; set; }
    public bool ConstructionYearExact { get; set; }
    [NotMapped]
    public string ConstructionAge
    {
        get => ConstructionYears.Category(ConstructionYear);
        set { ConstructionYear = ConstructionYears.FromLegacy(value); ConstructionYearExact = false; }
    }
    public string View { get; set; } = "";
    public string CeilingHeight { get; set; } = "";
    public string HeatingType { get; set; } = "";
    public bool? Insulated { get; set; }
    public string EnergyRating { get; set; } = "";
    public string EnergyRatingScheme { get; set; } = "";
    public bool? AirConditioning { get; set; }
    public bool? SolarPanels { get; set; }
    public string ParkingType { get; set; } = "";
    public string? ParkingTypesJson { get; set; }
    public bool? Balcony { get; set; } = false;
    public bool Elevator { get; set; }
    public string ImagesJson { get; set; } = "[]";
    public string PhotoSlotsJson { get; set; } = "[]";
    public DateTime? PhotoWorkAt { get; set; }
    [System.ComponentModel.DataAnnotations.Schema.NotMapped]
    public int PhotoCapacity
    {
        get => PropertyPhotoTerms.Capacity(this, DateTime.UtcNow);
        // Used only by older fixture builders; no second capacity value is persisted.
        set => PropertyPhotoTerms.Write(this, Enumerable.Range(0, Math.Clamp(value - 10, 0, 100))
            .Select(_ => new PaidPhotoSlot(Guid.NewGuid(), null, DateTime.UtcNow.AddMonths(6))));
    }
    public bool Archived { get; set; }
    public bool Paused { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
public sealed class SearchRequest
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid OwnerId { get; set; }
    public Guid? CreationRequestId { get; set; }
    public string? CreationRequestHash { get; set; }
    public string? PublicListingKey { get; set; }
    public string Title { get; set; } = "";
    public string City { get; set; } = "";
    public string DistrictsJson { get; set; } = "[]";
    [JsonIgnore]
    public List<SearchLocation> LocationSelections { get; set; } = [];
    private string? pendingLocationIds;
    [NotMapped, JsonIgnore]
    internal bool HasPendingLocationIds { get; private set; }
    [NotMapped]
    public string? LocationIdsJson
    {
        get => HasPendingLocationIds ? pendingLocationIds
            : JsonSerializer.Serialize(LocationSelections.OrderBy(row => row.SortOrder).ThenBy(row => row.LocationId, StringComparer.Ordinal).Select(row => row.LocationId));
        set { pendingLocationIds = value; HasPendingLocationIds = true; }
    }
    internal void AcceptLocationIds() { pendingLocationIds = null; HasPendingLocationIds = false; }
    public string Description { get; set; } = "";
    public string Type { get; set; } = "Lakás";
    public decimal? MinPrice { get; set; }
    public decimal? MaxPrice { get; set; }
    public decimal? PublicMaxPrice { get; set; }
    public decimal? MinArea { get; set; }
    public decimal? MaxArea { get; set; }
    public decimal? MinRooms { get; set; }
    public decimal? MaxRooms { get; set; }
    public string CommercialTypesJson { get; set; } = "[]";
    public string LandTypesJson { get; set; } = "[]";
    public string LandPositionsJson { get; set; } = "[]";
    public string LandZonesJson { get; set; } = "[]";
    public decimal? MinBuildability { get; set; }
    public decimal? MinBuildingHeight { get; set; }
    public string LandElectricityOptionsJson { get; set; } = "[]";
    public string LandWaterOptionsJson { get; set; } = "[]";
    public string LandGasOptionsJson { get; set; } = "[]";
    public string LandSewerOptionsJson { get; set; } = "[]";
    public string? ConditionsJson { get; set; } = "[]";
    public string? BuildingsJson { get; set; } = "[]";
    public string? ConstructionAgesJson { get; set; } = "[]";
    public string? ViewsJson { get; set; } = "[]";
    public string CeilingHeight { get; set; } = "";
    public string? FloorsJson { get; set; } = "[]";
    public string? HeatingTypesJson { get; set; } = "[]";
    public string AtticPreference { get; set; } = "";
    public bool HigherFloorWithElevator { get; set; }
    public string MinEnergyRating { get; set; } = "";
    public bool Balcony { get; set; }
    public bool Elevator { get; set; }
    public string MoveIn { get; set; } = "";
    public bool ExcludeTopFloor { get; set; }
    public bool ExcludeGroundFloorAndBelow { get; set; }
    public bool AirConditioning { get; set; }
    public bool PrivateGarden { get; set; }
    public string Financing { get; set; } = "";
    public bool Archived { get; set; }
    public bool Paused { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
public sealed class Decision
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PropertyId { get; set; }
    public Guid SearchRequestId { get; set; }
    public string ActorKind { get; set; } = "";
    public Guid ActorUserId { get; set; }
    public bool Liked { get; set; }
    public int Charged { get; set; }
    public DateTime? RecipientSeenAt { get; set; }
    public DateTime? RefundedAt { get; set; }
    public DateTime? RetiredAt { get; set; }
    public int? CurrentSlot { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
public sealed class DecisionChangeReceipt
{
    // The client request UUID is the immutable idempotency key across retries.
    public Guid Id { get; set; }
    public Guid ActorUserId { get; set; }
    public Guid SourceDecisionId { get; set; }
    public string Action { get; set; } = "";
    public Guid? CreatedDecisionId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
public sealed class Match
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PropertyId { get; set; }
    public Guid SearchRequestId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? SellerSeenAt { get; set; }
    public DateTime? BuyerSeenAt { get; set; }
}
public sealed class SearchImpression
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid SearchRequestId { get; set; }
    public Guid ViewerUserId { get; set; }
    public Guid PropertyId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
public sealed class Message
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid MatchId { get; set; }
    public Guid SenderId { get; set; }
    public string Text { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ReadAt { get; set; }
}
public sealed class CreditEntry
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public int Amount { get; set; }
    public string Description { get; set; } = "";
    public Guid? DecisionId { get; set; }
    public Guid? RefundedDecisionId { get; set; }
    public Guid? FeedbackPackageId { get; set; }
    public Guid? RefundedFeedbackPackageId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public sealed class UserNotification
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid? DecisionId { get; set; }
    public Guid? FeedbackPackageId { get; set; }
    public string? EventKey { get; set; }
    public string? EntityKind { get; set; }
    public Guid? EntityId { get; set; }
    public Guid? PropertyId { get; set; }
    public Guid? SearchRequestId { get; set; }
    public Guid? MatchId { get; set; }
    public string Kind { get; set; } = "like_refund";
    public int Amount { get; set; }
    public string Text { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ReadAt { get; set; }
}

public sealed class UserReport
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ReporterId { get; set; }
    public Guid ReportedUserId { get; set; }
    public string EntityKind { get; set; } = "";
    public Guid EntityId { get; set; }
    public string Reason { get; set; } = AccountTypes.SuspectedAgentReason;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public sealed class AppDb(DbContextOptions<AppDb> options, EmailSettings? emailSettings = null,
    TestEmailScenariosSettings? testEmailScenarios = null) : DbContext(options)
{
    public EmailSettings? EmailSettings { get; } = emailSettings;
    public TestEmailScenariosSettings? TestEmailScenarios { get; } = testEmailScenarios;
    public bool SuppressEmailCapture { get; set; }
    private static readonly string[] PropertyAddressFields = [nameof(Property.StreetId), nameof(Property.City), nameof(Property.District),
        nameof(Property.LocationId), nameof(Property.HouseNumber), nameof(Property.PostalCode), nameof(Property.NoPostalAddress), nameof(Property.Type)];
    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
    {
        // Configure every application/initializer/test context consistently.
        // Split the small indexed collections instead of multiplying property
        // neighborhood rows by all selected search locations in pair reads.
        new MySqlDbContextOptionsBuilder(optionsBuilder)
            .UseNetTopologySuite()
            .UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery);
    }
    public DbSet<User> Users => Set<User>();
    public DbSet<UserReport> UserReports => Set<UserReport>();
    public DbSet<Property> Properties => Set<Property>();
    public DbSet<SearchRequest> SearchRequests => Set<SearchRequest>();
    public DbSet<SearchLocation> SearchLocations => Set<SearchLocation>();
    public DbSet<PropertyNeighborhood> PropertyNeighborhoods => Set<PropertyNeighborhood>();
    public DbSet<Decision> Decisions => Set<Decision>();
    public DbSet<DecisionChangeReceipt> DecisionChangeReceipts => Set<DecisionChangeReceipt>();
    public DbSet<Match> Matches => Set<Match>();
    public DbSet<Message> Messages => Set<Message>();
    public DbSet<CreditEntry> CreditEntries => Set<CreditEntry>();
    public DbSet<PropertyPhotoAsset> PropertyPhotoAssets => Set<PropertyPhotoAsset>();
    public DbSet<PropertyDuplicateLink> PropertyDuplicateLinks => Set<PropertyDuplicateLink>();
    public DbSet<PropertyParameterEdit> PropertyParameterEdits => Set<PropertyParameterEdit>();
    public DbSet<UserNotification> UserNotifications => Set<UserNotification>();
    public DbSet<PropertyImpression> PropertyImpressions => Set<PropertyImpression>();
    public DbSet<SearchImpression> SearchImpressions => Set<SearchImpression>();
    public DbSet<FeedbackPackage> FeedbackPackages => Set<FeedbackPackage>();
    public DbSet<FeedbackInvitation> FeedbackInvitations => Set<FeedbackInvitation>();
    private void PreparePublicListingKeys()
    {
        foreach (var entry in ChangeTracker.Entries<Property>().Where(entry => entry.State is EntityState.Added or EntityState.Modified))
        {
            // Validate internal EF writers as well as HTTP saves. Ordinary
            // photo/credit/match work never repeats address validation, and this
            // bounded catalogue lookup makes no SQL or provider request.
            if (entry.State == EntityState.Added || PropertyAddressFields.Any(name => entry.Property(name).IsModified)
                || entry.Entity.NoPostalAddress && entry.Property(nameof(Property.Position)).IsModified)
            {
                var property = entry.Entity;
                if (property.NoPostalAddress) PropertyMapLocation.ValidateStored(property);
                else
                {
                    var street = StreetCatalog.ResolveProperty(property, property.StreetId)
                        ?? throw new ApiException(400, "Az ingatlan közterületének szerepelnie kell az utcakatalógusban.");
                    property.HouseNumber = PropertyGeocodingAddress.NormalizeHouseNumber(property.HouseNumber);
                    property.AcceptStreet(street);
                    property.Address = street.StreetName + " " + property.HouseNumber;
                }
            }
            if (LandAttributes.IsLand(entry.Entity.Type)) LandAttributes.ClearResidential(entry.Entity);
            else LandAttributes.Clear(entry.Entity);
            LandAttributes.Validate(entry.Entity);
            CommercialAttributes.Normalize(entry.Entity);
            ConstructionYears.Validate(entry.Entity.ConstructionYear, entry.Entity.ConstructionYearExact);
            entry.Entity.PublicListingKey = PublicLanding.SourceKey("property", entry.Entity.Id);
        }
        foreach (var entry in ChangeTracker.Entries<SearchRequest>().Where(entry => entry.State is EntityState.Added or EntityState.Modified))
        {
            if (LandAttributes.IsLand(entry.Entity.Type)) LandAttributes.ClearResidential(entry.Entity);
            else LandAttributes.Clear(entry.Entity);
            LandAttributes.Validate(entry.Entity);
            CommercialAttributes.Normalize(entry.Entity);
            SearchRoomBounds.Validate(entry.Entity.MinRooms, entry.Entity.MaxRooms);
            entry.Entity.PublicListingKey = PublicLanding.SourceKey("search", entry.Entity.Id);
        }
    }
    public override Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        PreparePublicListingKeys();
        DiscoveryAlerts.CaptureChanges(this);
        return ActivityNotifications.SaveAsync(this, async () => {
            await TransactionalEmail.CaptureAsync(this, cancellationToken);
            return await PropertyNeighborhoodIndex.SaveAsync(this,
            () => SearchLocationIndex.SaveAsync(this,
                () => base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken), cancellationToken), cancellationToken); }, cancellationToken);
    }
    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        PreparePublicListingKeys();
        DiscoveryAlerts.CaptureChanges(this);
        return ActivityNotifications.SaveAsync(this, async () => {
            await TransactionalEmail.CaptureAsync(this, CancellationToken.None);
            return await PropertyNeighborhoodIndex.SaveAsync(this,
            () => SearchLocationIndex.SaveAsync(this,
                () => Task.FromResult(base.SaveChanges(acceptAllChangesOnSuccess)), CancellationToken.None), CancellationToken.None); }, CancellationToken.None)
            .GetAwaiter().GetResult();
    }
    protected override void OnModelCreating(ModelBuilder b)
    {
        TransactionalEmail.Configure(b);
        Payments.Configure(b);
        PhotoPurchases.Configure(b);
        SellerFeedbackSchema.Configure(b);
        DiscoveryAlerts.ConfigureModel(b);
        b.Entity<User>().ToTable("Users");
        b.Entity<UserReport>().ToTable("UserReports");
        b.Entity<Property>().ToTable("Properties", table =>
        {
            table.HasCheckConstraint(ConstructionYears.ConstraintName, ConstructionYears.ConstraintSql);
            table.HasCheckConstraint(RequiredPropertyAttributes.ConditionConstraint, RequiredPropertyAttributes.ConditionSql);
            table.HasCheckConstraint(RequiredPropertyAttributes.FloorConstraint, RequiredPropertyAttributes.FloorSql);
            table.HasCheckConstraint(StreetData.RequiredStreetConstraint, StreetData.RequiredStreetSql);
        });
        b.Entity<Property>().Property(property => property.Position).HasColumnType("point")
            .HasSpatialReferenceSystem(4326).IsRequired().UsePropertyAccessMode(PropertyAccessMode.Property);
        b.Entity<Property>().HasIndex(property => property.Position).HasDatabaseName("SX_Properties_Position").IsSpatial();
        b.Entity<Property>().Property(property => property.LocationId).UseCollation("utf8mb4_bin");
        b.Entity<Property>().Property(property => property.HideStreet).HasDefaultValue(true).HasSentinel(true);
        b.Entity<Property>().Property(property => property.HideHouseNumber).HasDefaultValue(true).HasSentinel(true);
        b.Entity<Property>().Property(property => property.CreationRequestHashVersion).HasDefaultValue(1);
        b.Entity<Property>().HasIndex(property => property.PublicListingKey).IsUnique();
        b.Entity<SearchRequest>().HasIndex(search => search.PublicListingKey).IsUnique();
        b.Entity<Property>().Property(property => property.FloorIsUpperRange).HasDefaultValue(false);
        b.Entity<Property>().Property(property => property.ConstructionYearExact).HasDefaultValue(false);
        b.Entity<SearchRequest>().Property(search => search.HigherFloorWithElevator).HasDefaultValue(false);
        b.Entity<SearchRequest>().ToTable("SearchRequests", table => table.HasCheckConstraint(SearchRoomBounds.ConstraintName, SearchRoomBounds.ConstraintSql));
        b.Entity<SearchLocation>().ToTable("SearchLocations");
        b.Entity<SearchLocation>().Property(location => location.LocationId).UseCollation("utf8mb4_bin");
        b.Entity<SearchLocation>().Property(location => location.SortOrder).HasDefaultValue(0);
        b.Entity<SearchLocation>().HasKey(location => new { location.SearchRequestId, location.LocationId });
        b.Entity<SearchLocation>().HasIndex(location => new { location.LocationId, location.SearchRequestId });
        b.Entity<PropertyNeighborhood>().ToTable("PropertyNeighborhoods");
        b.Entity<PropertyNeighborhood>().HasKey(location => new { location.PropertyId, location.NeighborhoodId });
        b.Entity<PropertyNeighborhood>().HasIndex(location => new { location.NeighborhoodId, location.PropertyId });
        b.Entity<Decision>().ToTable("Decisions");
        b.Entity<Decision>().HasQueryFilter(decision => decision.RetiredAt == null);
        b.Entity<Decision>().Property(decision => decision.CurrentSlot)
            .HasComputedColumnSql("CASE WHEN `RetiredAt` IS NULL THEN 1 ELSE NULL END", stored: true);
        b.Entity<DecisionChangeReceipt>().ToTable("DecisionChangeReceipts");
        b.Entity<DecisionChangeReceipt>().Property(receipt => receipt.Action).HasMaxLength(16).HasCharSet("ascii").UseCollation("ascii_bin");
        b.Entity<DecisionChangeReceipt>().HasIndex(receipt => receipt.ActorUserId);
        b.Entity<DecisionChangeReceipt>().HasIndex(receipt => receipt.SourceDecisionId);
        b.Entity<DecisionChangeReceipt>().HasIndex(receipt => receipt.CreatedDecisionId);
        b.Entity<DecisionChangeReceipt>().HasOne<User>().WithMany().HasForeignKey(receipt => receipt.ActorUserId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<DecisionChangeReceipt>().HasOne<Decision>().WithMany().HasForeignKey(receipt => receipt.SourceDecisionId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<DecisionChangeReceipt>().HasOne<Decision>().WithMany().HasForeignKey(receipt => receipt.CreatedDecisionId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<DecisionChangeReceipt>().ToTable(table => table.HasCheckConstraint(DecisionLifecycle.ActionConstraint, DecisionLifecycle.ActionSql));
        b.Entity<Match>().ToTable("Matches");
        b.Entity<Message>().ToTable("Messages");
        b.Entity<CreditEntry>().ToTable("CreditEntries");
        PropertyPhotos.Configure(b);
        PropertyDuplicates.Configure(b);
        b.Entity<PropertyParameterEdit>().ToTable("PropertyParameterEdits");
        b.Entity<PropertyParameterEdit>().HasIndex(edit => new { edit.PropertyId, edit.ChangedAt });
        b.Entity<PropertyParameterEdit>().HasOne<Property>().WithMany().HasForeignKey(edit => edit.PropertyId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<UserNotification>().ToTable("UserNotifications");
        b.Entity<SearchImpression>().ToTable("SearchImpressions");
        b.Entity<SearchImpression>().HasIndex(row => new { row.SearchRequestId, row.ViewerUserId }).IsUnique();
        b.Entity<SearchImpression>().HasIndex(row => row.PropertyId);
        b.Entity<SearchImpression>().HasIndex(row => row.ViewerUserId);
        b.Entity<SearchImpression>().HasOne<SearchRequest>().WithMany().HasForeignKey(row => row.SearchRequestId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<SearchImpression>().HasOne<Property>().WithMany().HasForeignKey(row => row.PropertyId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<SearchImpression>().HasOne<User>().WithMany().HasForeignKey(row => row.ViewerUserId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<User>().HasIndex(x => x.Email).IsUnique();
        foreach (var name in new[] { nameof(SearchRequest.ExcludeTopFloor), nameof(SearchRequest.ExcludeGroundFloorAndBelow),
            nameof(SearchRequest.AirConditioning), nameof(SearchRequest.PrivateGarden) })
            b.Entity<SearchRequest>().Property<bool>(name).HasDefaultValue(false);
        b.Entity<UserReport>().HasIndex(x => new { x.ReporterId, x.EntityKind, x.EntityId, x.Reason }).IsUnique();
        // NULL current slots preserve every retired version while allowing one live decision per side.
        b.Entity<Decision>().HasIndex(x => new { x.PropertyId, x.SearchRequestId, x.ActorKind, x.CurrentSlot }).IsUnique();
        b.Entity<Decision>().HasIndex(x => new { x.PropertyId, x.ActorKind, x.RetiredAt, x.SearchRequestId }).HasDatabaseName("IX_Decisions_PropertyCurrent");
        b.Entity<Decision>().HasIndex(x => new { x.SearchRequestId, x.ActorKind, x.RetiredAt, x.PropertyId }).HasDatabaseName("IX_Decisions_SearchCurrent");
        b.Entity<Match>().HasIndex(x => new { x.PropertyId, x.SearchRequestId }).IsUnique();
        b.Entity<Match>().HasIndex(x => new { x.PropertyId, x.SellerSeenAt });
        b.Entity<Match>().HasIndex(x => new { x.SearchRequestId, x.BuyerSeenAt });
        b.Entity<Match>().HasIndex(x => new { x.PropertyId, x.CreatedAt, x.Id });
        b.Entity<Match>().HasIndex(x => new { x.SearchRequestId, x.CreatedAt, x.Id });
        b.Entity<CreditEntry>().HasIndex(x => x.DecisionId).IsUnique();
        b.Entity<CreditEntry>().HasIndex(x => x.RefundedDecisionId).IsUnique();
        b.Entity<UserNotification>().HasIndex(x => x.DecisionId).IsUnique();
        b.Entity<UserNotification>().HasIndex(x => new { x.UserId, x.CreatedAt });
        b.Entity<UserNotification>().HasIndex(x => new { x.UserId, x.EventKey }).IsUnique();
        b.Entity<UserNotification>().HasIndex(x => new { x.UserId, x.ReadAt, x.CreatedAt });
        b.Entity<Decision>().HasIndex(x => new { x.Liked, x.RefundedAt, x.CreatedAt });
        b.Entity<Property>().Property(x => x.Paused).HasDefaultValue(false);
        b.Entity<Property>().HasIndex(x => new { x.OwnerId, x.Archived });
        b.Entity<Property>().HasIndex(x => new { x.OwnerId, x.CreationRequestId }).IsUnique();
        b.Entity<Property>().HasIndex(x => new { x.Archived, x.Type, x.LocationId });
        b.Entity<Property>().HasIndex(x => new { x.Archived, x.Type, x.City });
        b.Entity<Property>().HasIndex(x => new { x.Archived, x.Type, x.StreetId });
        b.Entity<Decision>().HasIndex(x => new { x.SearchRequestId, x.ActorKind, x.PropertyId });
        b.Entity<Decision>().HasIndex(x => new { x.SearchRequestId, x.ActorKind, x.Liked, x.ActorUserId, x.PropertyId }).HasDatabaseName("IX_Decisions_SearchStats");
        b.Entity<SearchRequest>().Property(x => x.Paused).HasDefaultValue(false);
        b.Entity<SearchRequest>().HasIndex(x => new { x.OwnerId, x.Archived });
        b.Entity<SearchRequest>().HasIndex(x => new { x.OwnerId, x.CreationRequestId }).IsUnique();
        b.Entity<SearchRequest>().HasIndex(x => new { x.Archived, x.Type, x.City });
        b.Entity<Message>().HasIndex(x => new { x.MatchId, x.CreatedAt });
        b.Entity<Message>().HasIndex(x => new { x.MatchId, x.ReadAt, x.SenderId });
        b.Entity<CreditEntry>().HasIndex(x => new { x.UserId, x.CreatedAt });
        foreach (var entity in b.Model.GetEntityTypes())
        foreach (var property in entity.GetProperties())
        {
            if (property.ClrType == typeof(DateTime)) property.SetValueConverter(new ValueConverter<DateTime, DateTime>(v => v, v => DateTime.SpecifyKind(v, DateTimeKind.Utc)));
            if (property.ClrType == typeof(DateTime?)) property.SetValueConverter(new ValueConverter<DateTime?, DateTime?>(v => v, v => v.HasValue ? DateTime.SpecifyKind(v.Value, DateTimeKind.Utc) : null));
            if (property.ClrType == typeof(string))
            {
                // Several 10,000-character VARCHAR columns can exceed MySQL's
                // 65,535-byte row limit under utf8mb4. Keep bounded long content
                // off the row; the request validation still enforces its limit.
                var longContent = property.Name.EndsWith("Json") || property.Name is "Description" or "Text";
                if (longContent) property.SetColumnType("longtext");
                else property.SetMaxLength(255);
            }
            if (property.ClrType == typeof(decimal) || property.ClrType == typeof(decimal?)) { property.SetPrecision(18); property.SetScale(2); }
        }
        // Apply the floor exception after the general decimal defaults so fresh
        // databases use the same precision as the additive floor upgrade.
        b.Entity<Property>().Property(property => property.PublicListingKey).HasMaxLength(80).UseCollation("ascii_bin").HasCharSet("ascii");
        b.Entity<SearchRequest>().Property(search => search.PublicListingKey).HasMaxLength(80).UseCollation("ascii_bin").HasCharSet("ascii");
        b.Entity<Property>().Property(property => property.EnergyRatingScheme).HasMaxLength(20).HasDefaultValue("");
        b.Entity<SearchRequest>().Property(search => search.AtticPreference).HasMaxLength(20).HasDefaultValue("");
        b.Entity<SearchRequest>().Property(search => search.MinEnergyRating).HasMaxLength(20).HasDefaultValue("");
        b.Entity<Property>().Property(property => property.Floor).HasPrecision(4, 1);
        LandAttributes.Configure(b);
        CommercialAttributes.Configure(b);
        b.Entity<Property>().HasOne<User>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<SearchRequest>().HasOne<User>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<SearchLocation>().HasOne<SearchRequest>().WithMany(search => search.LocationSelections).HasForeignKey(x => x.SearchRequestId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<PropertyNeighborhood>().HasOne<Property>().WithMany(property => property.NeighborhoodMemberships).HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Property>().Navigation(property => property.NeighborhoodMemberships).AutoInclude();
        b.Entity<SearchRequest>().Navigation(search => search.LocationSelections).AutoInclude();
        b.Entity<PropertyNeighborhood>().Property(x => x.NeighborhoodId).HasMaxLength(64).UseCollation("ascii_bin").HasCharSet("ascii");
        b.Entity<Property>().Property(x => x.StreetId).HasMaxLength(64).UseCollation("ascii_bin").HasCharSet("ascii").IsRequired(false);
        b.Entity<Property>().Property(x => x.NoPostalAddress).HasDefaultValue(false);
        b.Entity<UserNotification>().Property(x => x.EventKey).HasMaxLength(160).UseCollation("ascii_bin").HasCharSet("ascii");
        b.Entity<UserNotification>().Property(x => x.EntityKind).HasMaxLength(20);
        b.Entity<Property>().Property(x => x.CreationRequestHash).HasMaxLength(64).UseCollation("ascii_bin").HasCharSet("ascii");
        b.Entity<SearchRequest>().Property(x => x.CreationRequestHash).HasMaxLength(64).UseCollation("ascii_bin").HasCharSet("ascii");
        b.Entity<Decision>().HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Decision>().HasOne<SearchRequest>().WithMany().HasForeignKey(x => x.SearchRequestId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Decision>().HasOne<User>().WithMany().HasForeignKey(x => x.ActorUserId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Match>().HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Match>().HasOne<SearchRequest>().WithMany().HasForeignKey(x => x.SearchRequestId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Message>().HasOne<Match>().WithMany().HasForeignKey(x => x.MatchId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<Message>().HasOne<User>().WithMany().HasForeignKey(x => x.SenderId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<CreditEntry>().HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<CreditEntry>().HasOne<Decision>().WithMany().HasForeignKey(x => x.DecisionId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<CreditEntry>().HasOne<Decision>().WithMany().HasForeignKey(x => x.RefundedDecisionId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<UserNotification>().HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<UserNotification>().HasOne<Decision>().WithMany().HasForeignKey(x => x.DecisionId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<User>().Property(x => x.FirstName).HasMaxLength(100).HasDefaultValue("");
        b.Entity<User>().Property(x => x.LastName).HasMaxLength(100).HasDefaultValue("");
        b.Entity<User>().Property(x => x.AccountType).HasMaxLength(20).HasDefaultValue(AccountTypes.Private);
        b.Entity<UserReport>().HasOne<User>().WithMany().HasForeignKey(x => x.ReporterId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<UserReport>().HasOne<User>().WithMany().HasForeignKey(x => x.ReportedUserId).OnDelete(DeleteBehavior.Restrict);
        PropertyPhotos.ConfigureLengths(b);
        PropertyDuplicates.ConfigureLengths(b);
        b.Entity<User>().ToTable(t => t.HasCheckConstraint("CK_User_Credits", "`Credits` >= 0"));
    }
}

public static class Dto
{
    public static string[] Strings(string? json) => string.IsNullOrWhiteSpace(json) ? [] : JsonSerializer.Deserialize<string[]>(json) ?? [];
    public static object Profile(User u, int unreadNotificationCount = 0, int newNotificationCount = 0, int pendingIncomingLikeCount = 0, ProfileActivityItem[]? profileActivity = null) => new { u.Id, u.Name, u.FirstName, u.LastName, u.Email, u.Phone, u.AccountType, u.Credits, u.ActiveKind, u.ActiveEntityId, u.CreatedAt, emailVerified = u.EmailVerifiedAt is not null, emailPreferences = EmailPreferences.For(u), unreadNotificationCount, newNotificationCount, pendingIncomingLikeCount, profileActivity = profileActivity ?? [], notificationLastVisitAt = NotificationVisits.Normalize(u.NotificationLastVisitAt) };
    public static string PublicAddress(Property property) => property.HideStreet ? ""
        : property.Street + (property.HideHouseNumber || string.IsNullOrWhiteSpace(property.HouseNumber) ? "" : " " + property.HouseNumber);
    internal static NeighborhoodArea[] PropertyNeighborhoods(Property property, Location? location)
    {
        // Loaded polygon memberships are authoritative on every card and detail.
        // Missing or invalid membership leaves only the canonical town/ward.
        var city = location?.City;
        var json = property.NeighborhoodIdsJson;
        if (city is null || string.IsNullOrWhiteSpace(json) || json.Length > 16384) return [];
        try
        {
            return Strings(json).Select(NeighborhoodCatalog.Get).Where(area => area is not null && area.City == city)
                .Select(area => area!).DistinctBy(area => area.Id).OrderBy(area => area.Id, StringComparer.Ordinal).Take(50).ToArray();
        }
        catch (JsonException) { return []; }
    }
    // Public cards never contain owner contacts or internal geocoding data.
    public static object Property(Property p, bool own = false, string ownerAccountType = AccountTypes.Private, string? ownerName = null, bool includeOwnedLocationDetails = true, string? ownerGivenName = null, bool discoveryAlertsEnabled = false)
    {
        var rooms = Rules.RoomCounts(p);
        var location = LocationCatalog.ForProperty(p);
        var neighborhoods = PropertyNeighborhoods(p, location);
        var result = new { p.Id, p.OwnerId, discoveryAlertsEnabled = own && discoveryAlertsEnabled, publicListingKey = p.PublicListingKey ?? PublicLanding.SourceKey("property", p.Id), ownerFirstName = ownerGivenName is null ? PublicProfile.FirstName(ownerName) : PublicProfile.GivenName(ownerGivenName), ownerAccountType = AccountTypes.PublicType(ownerAccountType), p.Title, p.City, p.District, neighborhood = string.Join(", ", neighborhoods.Select(area => area.Name)), Address = own && includeOwnedLocationDetails ? p.Address : PublicAddress(p), publicAddress = PublicAddress(p), street = p.HideStreet ? "" : p.Street, houseNumber = p.HideStreet || p.HideHouseNumber ? "" : p.HouseNumber, p.HideStreet, hideHouseNumber = p.HideStreet || p.HideHouseNumber,
            addressDetails = own && includeOwnedLocationDetails ? new { noPostalAddress = p.NoPostalAddress, street = p.Street, streetId = p.StreetId, houseNumber = p.HouseNumber, postalCode = p.PostalCode,
                latitude = p.Latitude, longitude = p.Longitude, geocodedAt = p.GeocodedAt,
                provider = p.GeocodingProvider, quality = p.GeocodingQuality,
                geocodingStatus = p.Latitude.HasValue && p.Longitude.HasValue ? "located" : "missing" } : null,
            neighborhoodIds = neighborhoods.Select(area => area.Id).ToArray(), neighborhoods,
            p.Description, locationId = location?.Id ?? p.LocationId, location, p.Type, p.Price, p.Area, p.CommercialType, p.LandType, p.LandPosition, p.LandZone, p.MaxBuildability, p.MaxBuildingHeight, p.LandElectricity, p.LandWater, p.LandGas, p.LandSewer, p.LotArea, p.Rooms, wholeRooms = rooms.WholeRooms, halfRooms = rooms.HalfRooms, p.Floor, p.FloorIsUpperRange, p.IsAttic, p.BuildingFloors, p.PrivateGarden, condition = PropertyAttributes.NormalizeCondition(p.Condition), building = PropertyAttributes.NormalizeBuilding(p.Building), p.ConstructionAge, p.ConstructionYear, p.ConstructionYearExact, p.View, p.CeilingHeight, heatingType = PropertyAttributes.NormalizeHeating(p.HeatingType), p.Insulated, p.EnergyRating, p.EnergyRatingScheme, p.AirConditioning, p.SolarPanels, p.ParkingType, parkingTypes = PropertyAttributes.Parking(p), p.Balcony, p.Elevator, Images = own && includeOwnedLocationDetails ? Strings(p.ImagesJson) : PropertyPhotoTerms.VisibleImages(p), p.Archived, p.Paused, p.CreatedAt };
        if (!own || !includeOwnedLocationDetails) return result;
        var owned = JsonSerializer.SerializeToElement(result, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            .EnumerateObject().ToDictionary(field => field.Name, field => (object?)field.Value.Clone(), StringComparer.Ordinal);
        var photoNow = DateTime.UtcNow;
        owned["pendingPhotoPurchaseIds"] = PropertyPhotoTerms.Read(p).Where(slot => slot.ExpiresAt is null).Select(slot => slot.PurchaseId!.Value).Distinct().ToArray();
        owned["pendingPhotoSlotCount"] = PropertyPhotoTerms.Read(p).Count(slot => slot.ExpiresAt is null);
        owned["photoCapacity"] = PropertyPhotoTerms.Capacity(p, photoNow);
        owned["photoSlots"] = PropertyPhotoTerms.OwnedSlots(p, photoNow);
        owned["expiredPhotoCount"] = PropertyPhotoTerms.ExpiredCount(p, photoNow);
        owned["availablePhotoSlots"] = PropertyPhotoTerms.Available(p, photoNow);
        return owned;
    }
    public static object Search(SearchRequest s, string ownerAccountType = AccountTypes.Private, string? ownerName = null, bool own = false, string? ownerGivenName = null, bool discoveryAlertsEnabled = false)
    {
        var locations = LocationCatalog.ForSearch(s);
        var declaredIds = Strings(s.LocationIdsJson);
        // Keep invalid explicit choices visible to clients. Replacing them with []
        // would make an old client's legitimate empty-selection city fallback broaden this search.
        var locationIds = declaredIds.Length > 0 && locations.Length == 0 ? declaredIds : locations.Select(x => x.Id).ToArray();
        if (own) return new { s.Id, s.OwnerId, discoveryAlertsEnabled, publicListingKey = s.PublicListingKey ?? PublicLanding.SourceKey("search", s.Id), ownerFirstName = ownerGivenName is null ? PublicProfile.FirstName(ownerName) : PublicProfile.GivenName(ownerGivenName), searchSpecificity = MatchingRanking.Prepare(s, sellerPerspective: !own).Specificity, ownerAccountType = AccountTypes.PublicType(ownerAccountType), s.Title, s.City, Districts = Strings(s.DistrictsJson), locationIds, locations, s.Description, s.Type, s.MinPrice, s.MaxPrice, s.PublicMaxPrice, s.MinArea, s.MaxArea, s.MinRooms, s.MaxRooms, commercialTypes = Strings(s.CommercialTypesJson), landTypes = Strings(s.LandTypesJson), landPositions = Strings(s.LandPositionsJson), landZones = Strings(s.LandZonesJson), s.MinBuildability, s.MinBuildingHeight, landElectricityOptions = Strings(s.LandElectricityOptionsJson), landWaterOptions = Strings(s.LandWaterOptionsJson), landGasOptions = Strings(s.LandGasOptionsJson), landSewerOptions = Strings(s.LandSewerOptionsJson), conditions = Strings(s.ConditionsJson), buildings = Strings(s.BuildingsJson), constructionAges = Strings(s.ConstructionAgesJson), views = Strings(s.ViewsJson), s.CeilingHeight, floors = PropertyAttributes.Floors(s.FloorsJson), heatingTypes = Strings(s.HeatingTypesJson).Select(PropertyAttributes.NormalizeHeating).Distinct().ToArray(), s.Balcony, s.Elevator, s.ExcludeTopFloor, s.ExcludeGroundFloorAndBelow, s.AtticPreference, s.HigherFloorWithElevator, s.MinEnergyRating, s.AirConditioning, s.PrivateGarden, s.MoveIn, s.Financing, s.Archived, s.Paused, s.CreatedAt };
        return new { s.Id, s.OwnerId, publicListingKey = s.PublicListingKey ?? PublicLanding.SourceKey("search", s.Id), ownerFirstName = ownerGivenName is null ? PublicProfile.FirstName(ownerName) : PublicProfile.GivenName(ownerGivenName), searchSpecificity = MatchingRanking.Prepare(s, sellerPerspective: !own).Specificity, ownerAccountType = AccountTypes.PublicType(ownerAccountType), s.Title, s.City, Districts = Strings(s.DistrictsJson), locationIds, locations, s.Description, s.Type, s.MinPrice, MaxPrice = SearchBudgets.PublicMaximum(s), s.MinArea, s.MaxArea, s.MinRooms, s.MaxRooms, commercialTypes = Strings(s.CommercialTypesJson), landTypes = Strings(s.LandTypesJson), landPositions = Strings(s.LandPositionsJson), landZones = Strings(s.LandZonesJson), s.MinBuildability, s.MinBuildingHeight, landElectricityOptions = Strings(s.LandElectricityOptionsJson), landWaterOptions = Strings(s.LandWaterOptionsJson), landGasOptions = Strings(s.LandGasOptionsJson), landSewerOptions = Strings(s.LandSewerOptionsJson), conditions = Strings(s.ConditionsJson), buildings = Strings(s.BuildingsJson), constructionAges = Strings(s.ConstructionAgesJson), views = Strings(s.ViewsJson), s.CeilingHeight, floors = PropertyAttributes.Floors(s.FloorsJson), heatingTypes = Strings(s.HeatingTypesJson).Select(PropertyAttributes.NormalizeHeating).Distinct().ToArray(), s.Balcony, s.Elevator, s.ExcludeTopFloor, s.ExcludeGroundFloorAndBelow, s.AtticPreference, s.HigherFloorWithElevator, s.MinEnergyRating, s.AirConditioning, s.PrivateGarden, s.MoveIn, s.Financing, s.Archived, s.Paused, s.CreatedAt };
    }
    public static object Message(Message m) => new { m.Id, m.MatchId, m.SenderId, m.Text, m.CreatedAt, m.ReadAt };

    // Both the full inbox and a decision's bounded match receipt use the same
    // ownership, contact and private-budget/address projection. An omitted
    // history is explicit: clients must not erase a loaded chat with this receipt.
    public static object Match(Match match, Property property, SearchRequest search, Guid viewerId,
        ListingConnectionContact contact, PublicOwnerSummary propertyOwner, PublicOwnerSummary searchOwner,
        MatchEvaluation evaluation, int unread, IReadOnlyList<Message>? messages = null,
        bool includeLastMessage = false, Message? lastMessage = null)
    {
        var seller = property.OwnerId == viewerId;
        if (match.PropertyId != property.Id || match.SearchRequestId != search.Id
            || !seller && search.OwnerId != viewerId
            || contact.Id != (seller ? search.OwnerId : property.OwnerId)
            || messages?.Any(message => message.MatchId != match.Id) == true
            || includeLastMessage && lastMessage is not null && lastMessage.MatchId != match.Id)
            throw new ApiException(403, "A párosítás nem érhető el.");
        var result = new Dictionary<string, object?> {
            ["id"] = match.Id, ["createdAt"] = match.CreatedAt, ["seenAt"] = seller ? match.SellerSeenAt : match.BuyerSeenAt,
            ["score"] = evaluation.Eligible ? (int?)evaluation.Score : null,
            ["isExact"] = evaluation.Eligible && evaluation.IsExact, ["compatible"] = evaluation.Eligible,
            ["property"] = Property(property, seller, propertyOwner.AccountType, ownerGivenName: propertyOwner.FirstName,
                includeOwnedLocationDetails: seller),
            ["searchRequest"] = Search(search, searchOwner.AccountType, ownerGivenName: searchOwner.FirstName, own: !seller),
            ["contact"] = contact, ["messages"] = messages?.Select(Message).ToArray() ?? [],
            ["messagesIncluded"] = messages is not null, ["unread"] = Math.Max(0, unread)
        };
        // Only a latest-mode read makes a statement about the last message.
        // Thin write receipts and card-only reads must not clear a cached one.
        if (includeLastMessage) result["lastMessage"] = lastMessage is null ? null : Message(lastMessage);
        return result;
    }
}

public record RegisterInput(string? Name, string Email, string Password, string? Phone, string? AccountType = null, string? FirstName = null, string? LastName = null);
public record LoginInput(string Email, string Password);
public record ProfileInput(string? Name, string Email, string? Phone, string? FirstName = null, string? LastName = null);
public record ActiveInput(string Kind, Guid Id);
public record DecisionInput(Guid PropertyId, Guid SearchRequestId, bool Liked, bool AllowApproximate = false, string? ListingKey = null,
    Guid? ExpectedIncomingDecisionId = null);
public sealed record DecisionActivityReceipt(string Kind, Guid Id,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? PendingIncomingLikeCount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? UnseenMatchCount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? UnseenIncomingLikeCount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? TotalMatchCount = null);
public sealed record NotificationSummaryReceipt(int UnreadCount, int NewCount, DateTime? VisitedAt);
public record ReportInput(string EntityKind, Guid EntityId, string? Reason = null);
public record ReportListingInput(string? Reason = null);
public record MessageInput(string Text);
public record MatchSeenInput(Guid[]? MatchIds);
public record IncomingSeenInput(string Kind, Guid Id, Guid[]? DecisionIds);
public record MessageReadInput(Guid[]? MessageIds);
public record TopupInput(int Amount);
// New optional fields omit their defaults only when serializing inputs, preserving
// the original private creation fingerprint of older, still-pending drafts.
// Neighborhood remains input-only to preserve original creation fingerprints.
// Saved neighborhood labels always come from canonical property memberships.
public record PropertyInput(string Title, string City, string? District, string? Neighborhood, string? Address, string? Description, string Type, decimal Price, decimal Area, decimal Rooms, decimal? Floor, string? Condition, string? Building, bool? Balcony, bool Elevator, string[]? Images, bool Archived = false, string? LocationId = null, decimal? LotArea = null, string? ConstructionAge = null, string? View = null, string? CeilingHeight = null, string? HeatingType = null, bool? Insulated = null, string? EnergyRating = null, bool? AirConditioning = null, bool? SolarPanels = null, string? ParkingType = null, int? WholeRooms = null, int? HalfRooms = null, string? SecondaryHeatingType = null, string[]? ParkingTypes = null, string? Street = null, string? HouseNumber = null, string? PostalCode = null, string? StreetId = null, Guid? CreationRequestId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int? BuildingFloors = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool? PrivateGarden = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool? SharedGarden = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool FloorIsUpperRange = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool? HideStreet = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool? HideHouseNumber = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool? IsAttic = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? EnergyRatingScheme = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? PhotoCapacity = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? PhotoPurchaseCredits = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int? ConstructionYear = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool ConstructionYearExact = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? LandType = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? LandPosition = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? LandZone = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] decimal? MaxBuildability = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] decimal? MaxBuildingHeight = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? LandElectricity = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? LandWater = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? LandGas = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? LandSewer = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool NoPostalAddress = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] double? MapLatitude = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] double? MapLongitude = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? CommercialType = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? AddressValidation = null);
public record SearchInput(string Title, string City, string[]? Districts, string? Description, string Type, decimal? MinPrice, decimal? MaxPrice, decimal? MinArea, decimal? MaxArea, decimal? MinRooms, decimal? MaxRooms, bool Balcony, bool Elevator, string? MoveIn, string? Financing, bool Archived = false, string[]? LocationIds = null, string[]? Conditions = null, string[]? Buildings = null, string[]? ConstructionAges = null, string[]? Views = null, string? CeilingHeight = null, decimal[]? Floors = null, string[]? HeatingTypes = null, Guid? CreationRequestId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool ExcludeTopFloor = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool ExcludeGroundFloorAndBelow = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool AirConditioning = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool PrivateGarden = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool SharedGarden = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? AtticPreference = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string? MinEnergyRating = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] decimal? PublicMaxPrice = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool HigherFloorWithElevator = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string[]? LandTypes = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string[]? CommercialTypes = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string[]? LandPositions = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string[]? LandZones = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] decimal? MinBuildability = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] decimal? MinBuildingHeight = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string[]? LandElectricityOptions = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string[]? LandWaterOptions = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string[]? LandGasOptions = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string[]? LandSewerOptions = null);
