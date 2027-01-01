using System.Data;
using System.Data.Common;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

/// <summary>
/// Repeatable upgrades for databases created by the initial release's EnsureCreated.
/// Retired storage is dropped only after its replacement has been populated.
/// Discarding incompatible application data requires an explicit TEST-only caller flag.
/// </summary>
public static class SchemaUpgrade
{
    public const string EmailVersion = TransactionalEmail.Version;
    public const string ListingPauseVersion = ListingPause.Version;
    public const string LocationsVersion = "20261102-locations-and-lot-area";
    public const string PropertyAttributesVersion = "20261105-property-attributes";
    public const string SellerFormDetailsVersion = "20261106-seller-form-details";
    public const string AccountTypesAndReportsVersion = "20261107-account-types-and-reports";
    public const string InteractionsAndReportReasonsVersion = "20261107-interactions-and-report-reasons";
    public const string LikeRefundsVersion = "20261108-public-landing-and-like-refunds";
    public const string RecommendationIndexesVersion = "20261110-ranked-recommendation-indexes";
    public const string SellerFeedbackVersion = "20261110-seller-feedback-and-insights";
    public const string ContinuousFeedbackVersion = "20261111-continuous-seller-feedback";
    public const string NeighborhoodsVersion = "20261116-neighborhood-address-search";
    public const string StreetsVersion = "20261118-postal-street-search";
    public const string EntityCreationVersion = "20261118-idempotent-entity-creation";
    public const string AccountActivityVersion = ActivityNotifications.Version;
    public const string NotificationVisitsVersion = NotificationVisits.Version;
    public const string FlatAmenitiesVersion = "20261123-floor-and-garden-amenities";
    public const string RaisedAndUpperFloorVersion = "20261124-raised-and-upper-floor-range";
    public const string PublicListingsVersion = "20261124-public-listings-and-energy";
    public const string PublicBudgetVersion = "20261124-search-public-budget";
    public const string CanonicalLocationKeysVersion = "20261126-binary-canonical-location-keys";
    public const string SingleSourceLocationsVersion = "20261129-single-source-location-storage";
    public const string DerivedNeighborhoodNamesVersion = "20261130-derived-neighborhood-names";
    public const string UserNamesVersion = "20261204-structured-user-names";
    public const string RequiredPropertyAttributesVersion = "20261204-required-property-attributes";
    public const string MessageReadStateVersion = "20261212-conversation-message-read-state";
    public const string ProfileActivityVersion = "20261212-profile-activity-and-match-views";
    public const string ActivityStatisticsVersion = "20261213-profile-activity-statistics";
    public const string PropertyImagesVersion = "20261214-r2-property-images";
    public const string RequiredStreetVersion = "20261217-required-catalogue-street";
    public const string PropertyDuplicatesVersion = "20261218-private-property-duplicates-and-edit-limit";
    public const string WholeSearchRoomsVersion = "20261221-whole-search-room-bounds";
    public const string ConstructionYearVersion = "20261221-construction-year-and-lift-floors";
    public const string LandProfilesVersion = "20261226-land-property-profiles";
    public const string CommercialProfilesVersion = "20261227-commercial-property-profiles";
    public const string ContactRequestLifecycleVersion = "20261227-contact-request-lifecycle";
    public const string DecisionReconsiderationVersion = "20261228-decision-reconsideration";
    public const string LandMapLocationVersion = "20261226-land-map-location";
    public const string DisposableResetPendingVersion = "20261129-location-reseed-pending";
    private static readonly (string Table, string Column, string Definition)[] Additions =
    [
        ("Users", "EmailVerifiedAt", "datetime(6) NULL"),
        ("Users", "AuthVersion", "int NOT NULL DEFAULT 0"),
        ("Users", "EmailContactRequests", "tinyint(1) NOT NULL DEFAULT TRUE"),
        ("Users", "EmailMatches", "tinyint(1) NOT NULL DEFAULT TRUE"),
        ("Users", "EmailMessages", "tinyint(1) NOT NULL DEFAULT TRUE"),
        ("Users", "EmailDiscovery", "tinyint(1) NOT NULL DEFAULT TRUE"),
        ("Users", "EmailAccountActivity", "tinyint(1) NOT NULL DEFAULT TRUE"),
        ("Properties", "Paused", "tinyint(1) NOT NULL DEFAULT FALSE"),
        ("SearchRequests", "Paused", "tinyint(1) NOT NULL DEFAULT FALSE"),
        ("Properties", "LocationId", "varchar(255) NOT NULL DEFAULT ''"),
        ("Properties", "NoPostalAddress", "tinyint(1) NOT NULL DEFAULT FALSE"),
        ("Properties", "PhotoSlotsJson", "longtext NULL"),
        ("Properties", "PhotoWorkAt", "datetime(6) NULL"),
        ("Properties", "LotArea", "decimal(18,2) NULL"),
        ("Properties", "CommercialType", "varchar(100) NOT NULL DEFAULT ''"),
        ("SearchRequests", "CommercialTypesJson", "longtext NULL"),
        ("Properties", "LandType", "varchar(100) NOT NULL DEFAULT ''"),
        ("Properties", "LandPosition", "varchar(30) NOT NULL DEFAULT ''"),
        ("Properties", "LandZone", "varchar(30) NOT NULL DEFAULT ''"),
        ("Properties", "LandElectricity", "varchar(30) NOT NULL DEFAULT ''"),
        ("Properties", "LandWater", "varchar(30) NOT NULL DEFAULT ''"),
        ("Properties", "LandGas", "varchar(30) NOT NULL DEFAULT ''"),
        ("Properties", "LandSewer", "varchar(30) NOT NULL DEFAULT ''"),
        ("Properties", "MaxBuildability", "decimal(5,2) NULL"),
        ("Properties", "MaxBuildingHeight", "decimal(6,2) NULL"),
        ("SearchRequests", "LandTypesJson", "longtext NULL"),
        ("SearchRequests", "LandPositionsJson", "longtext NULL"),
        ("SearchRequests", "LandZonesJson", "longtext NULL"),
        ("SearchRequests", "LandElectricityOptionsJson", "longtext NULL"),
        ("SearchRequests", "LandWaterOptionsJson", "longtext NULL"),
        ("SearchRequests", "LandGasOptionsJson", "longtext NULL"),
        ("SearchRequests", "LandSewerOptionsJson", "longtext NULL"),
        ("SearchRequests", "MinBuildability", "decimal(5,2) NULL"),
        ("SearchRequests", "MinBuildingHeight", "decimal(6,2) NULL"),
        ("Properties", "ConstructionYear", "int NULL"),
        ("Properties", "ConstructionYearExact", "tinyint(1) NOT NULL DEFAULT FALSE"),
        ("Properties", "View", "varchar(255) NOT NULL DEFAULT ''"),
        ("Properties", "CeilingHeight", "varchar(255) NOT NULL DEFAULT ''"),
        ("Properties", "HeatingType", "varchar(255) NOT NULL DEFAULT ''"),
        ("Properties", "Insulated", "tinyint(1) NULL"),
        ("Properties", "EnergyRating", "varchar(255) NOT NULL DEFAULT ''"),
        ("Properties", "AirConditioning", "tinyint(1) NULL"),
        ("Properties", "SolarPanels", "tinyint(1) NULL"),
        ("Properties", "ParkingType", "varchar(255) NOT NULL DEFAULT ''"),
        ("SearchRequests", "ConditionsJson", "longtext NULL"),
        ("SearchRequests", "BuildingsJson", "longtext NULL"),
        ("SearchRequests", "ConstructionAgesJson", "longtext NULL"),
        ("SearchRequests", "ViewsJson", "longtext NULL"),
        ("SearchRequests", "CeilingHeight", "varchar(255) NOT NULL DEFAULT ''"),
        ("SearchRequests", "FloorsJson", "longtext NULL"),
        ("Properties", "WholeRooms", "int NULL"),
        ("Properties", "HalfRooms", "int NULL"),
        ("Properties", "ParkingTypesJson", "longtext NULL"),
        ("SearchRequests", "HeatingTypesJson", "longtext NULL"),
        ("Users", "PhotoWalletEnabled", "tinyint(1) NOT NULL DEFAULT TRUE"),
        ("PaymentOrders", "Purpose", "varchar(32) NOT NULL DEFAULT 'credits'"),
        ("PaymentOrders", "PhotoPurchaseId", "char(36) COLLATE ascii_general_ci NULL"),
        ("PaymentOrders", "CheckoutUrl", "varchar(2048) NULL"),
        ("Users", "FirstName", "varchar(100) NOT NULL DEFAULT ''"),
        ("Users", "LastName", "varchar(100) NOT NULL DEFAULT ''"),
        ("Users", "AccountType", "varchar(20) NOT NULL DEFAULT 'private'"),
        ("Decisions", "RefundedAt", "datetime(6) NULL"),
        ("CreditEntries", "RefundedDecisionId", "char(36) COLLATE ascii_general_ci NULL"),
        ("CreditEntries", "FeedbackPackageId", "char(36) COLLATE ascii_general_ci NULL"),
        ("CreditEntries", "RefundedFeedbackPackageId", "char(36) COLLATE ascii_general_ci NULL"),
        ("Users", "FeedbackPassCounter", "int NOT NULL DEFAULT 0"),
        ("Users", "NotificationLastVisitAt", "datetime(6) NULL"),
        ("Properties", "HouseNumber", "varchar(32) NOT NULL DEFAULT ''"),
        ("Properties", "PostalCode", "varchar(4) NOT NULL DEFAULT ''"),
        ("Properties", "GeocodedAt", "datetime(6) NULL"),
        ("Properties", "GeocodingProvider", "varchar(255) NOT NULL DEFAULT ''"),
        ("Properties", "GeocodingPlaceId", "varchar(255) NOT NULL DEFAULT ''"),
        ("Properties", "GeocodingQuality", "varchar(40) NOT NULL DEFAULT ''"),
        ("Properties", "GeocodingAddressKey", "varchar(64) NOT NULL DEFAULT ''"),
        ("Properties", "StreetId", "varchar(64) CHARACTER SET ascii COLLATE ascii_bin NULL"),
        ("Properties", "CreationRequestId", "char(36) COLLATE ascii_general_ci NULL"),
        ("Properties", "CreationRequestHash", "varchar(64) CHARACTER SET ascii COLLATE ascii_bin NULL"),
        ("SearchRequests", "CreationRequestId", "char(36) COLLATE ascii_general_ci NULL"),
        ("SearchRequests", "CreationRequestHash", "varchar(64) CHARACTER SET ascii COLLATE ascii_bin NULL"),
        ("Properties", "BuildingFloors", "int NULL"),
        ("Properties", "FloorIsUpperRange", "tinyint(1) NOT NULL DEFAULT FALSE"),
        ("Properties", "PrivateGarden", "tinyint(1) NULL"),
        ("SearchRequests", "ExcludeTopFloor", "tinyint(1) NOT NULL DEFAULT FALSE"),
        ("SearchRequests", "ExcludeGroundFloorAndBelow", "tinyint(1) NOT NULL DEFAULT FALSE"),
        ("SearchRequests", "AirConditioning", "tinyint(1) NOT NULL DEFAULT FALSE"),
        ("SearchRequests", "PrivateGarden", "tinyint(1) NOT NULL DEFAULT FALSE"),
        ("Properties", "HideStreet", "tinyint(1) NOT NULL DEFAULT TRUE"),
        ("Properties", "HideHouseNumber", "tinyint(1) NOT NULL DEFAULT TRUE"),
        ("Properties", "IsAttic", "tinyint(1) NULL"),
        ("Properties", "EnergyRatingScheme", "varchar(20) NOT NULL DEFAULT ''"),
        ("Properties", "PublicListingKey", "varchar(80) CHARACTER SET ascii COLLATE ascii_bin NULL"),
        ("SearchRequests", "PublicListingKey", "varchar(80) CHARACTER SET ascii COLLATE ascii_bin NULL"),
        ("Properties", "CreationRequestHashVersion", "int NOT NULL DEFAULT 1"),
        ("SearchRequests", "AtticPreference", "varchar(20) NOT NULL DEFAULT ''"),
        ("SearchRequests", "HigherFloorWithElevator", "tinyint(1) NOT NULL DEFAULT FALSE"),
        ("SearchRequests", "MinEnergyRating", "varchar(20) NOT NULL DEFAULT ''"),
        ("SearchRequests", "PublicMaxPrice", "decimal(18,2) NULL"),
        ("Messages", "ReadAt", "datetime(6) NULL"),
        ("Matches", "SellerSeenAt", "datetime(6) NULL"),
        ("Matches", "BuyerSeenAt", "datetime(6) NULL"),
        ("Decisions", "RecipientSeenAt", "datetime(6) NULL")
    ];

    public static async Task ApplyAsync(AppDb db, CancellationToken cancellationToken = default, bool discardUnlocatedProperties = false,
        bool repairSyntheticPropertyAttributes = false, bool repairSyntheticSearchRooms = false)
    {
        var connection = db.Database.GetDbConnection();
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere) await db.Database.OpenConnectionAsync(cancellationToken);
        var lockName = "otthonra-schema-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(connection.Database)))[..24];
        var acquired = false;
        try
        {
            acquired = Convert.ToInt32(await Scalar(connection, "SELECT GET_LOCK(@name, 30)", cancellationToken, ("name", lockName))) == 1;
            if (!acquired) throw new InvalidOperationException("Could not acquire the database schema upgrade lock.");
            await Execute(connection, "CREATE TABLE IF NOT EXISTS `__OtthonraSchemaVersions` (`Version` varchar(80) NOT NULL PRIMARY KEY, `AppliedAt` datetime(6) NOT NULL)", cancellationToken);
            foreach (var addition in Additions)
            {
                var exists = Convert.ToInt32(await Scalar(connection,
                    "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @table AND COLUMN_NAME = @column",
                    cancellationToken, ("table", addition.Table), ("column", addition.Column))) > 0;
                if (!exists)
                    await Execute(connection, $"ALTER TABLE `{addition.Table}` ADD COLUMN `{addition.Column}` {addition.Definition}", cancellationToken);
            }
            await UpgradeContactRequestLifecycle(connection, cancellationToken);
            await UpgradeDecisionReconsideration(connection, cancellationToken);
            await DiscoveryAlerts.EnsureSchemaAsync(db, cancellationToken);
            await Execute(connection, """
                CREATE TABLE IF NOT EXISTS `PropertyPhotoAssets` (
                    `Id` char(36) COLLATE ascii_general_ci NOT NULL PRIMARY KEY,
                    `OwnerId` char(36) COLLATE ascii_general_ci NOT NULL,
                    `RequestId` char(36) COLLATE ascii_general_ci NOT NULL,
                    `PropertyId` char(36) COLLATE ascii_general_ci NULL,
                    `Sha256` varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `Url` varchar(700) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    `Status` varchar(20) NOT NULL,
                    `Width` int NOT NULL, `Height` int NOT NULL,
                    `CreatedAt` datetime(6) NOT NULL, `ExpiresAt` datetime(6) NULL,
                    `LeaseId` char(36) COLLATE ascii_general_ci NULL, `LeaseExpiresAt` datetime(6) NULL,
                    UNIQUE KEY `IX_PropertyPhotoAssets_OwnerId_RequestId` (`OwnerId`,`RequestId`),
                    UNIQUE KEY `IX_PropertyPhotoAssets_Url` (`Url`),
                    KEY `IX_PropertyPhotoAssets_Status_ExpiresAt` (`Status`,`ExpiresAt`),
                    KEY `IX_PropertyPhotoAssets_PropertyId_ExpiresAt` (`PropertyId`,`ExpiresAt`),
                    CONSTRAINT `FK_PropertyPhotoAssets_Users_OwnerId` FOREIGN KEY (`OwnerId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT,
                    CONSTRAINT `FK_PropertyPhotoAssets_Properties_PropertyId` FOREIGN KEY (`PropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT
                ) CHARACTER SET=utf8mb4
                """, cancellationToken);
            await Execute(connection, "CREATE TABLE IF NOT EXISTS `__PropertyPhotoGarbage` (`AssetId` char(36) COLLATE ascii_general_ci NOT NULL PRIMARY KEY, `CreatedAt` datetime(6) NOT NULL, `Generation` bigint NOT NULL DEFAULT 0, KEY `IX_PropertyPhotoGarbage_CreatedAt_AssetId` (`CreatedAt`,`AssetId`))", cancellationToken);
            await EnsureColumn(connection, "__PropertyPhotoGarbage", "Generation", "bigint NOT NULL DEFAULT 0", cancellationToken);
            await EnsureIndex(connection, "__PropertyPhotoGarbage", "IX_PropertyPhotoGarbage_CreatedAt_AssetId", "CREATE INDEX `IX_PropertyPhotoGarbage_CreatedAt_AssetId` ON `__PropertyPhotoGarbage` (`CreatedAt`,`AssetId`)", cancellationToken);
            await EnsureColumn(connection, "PropertyPhotoAssets", "LeaseId", "char(36) COLLATE ascii_general_ci NULL", cancellationToken);
            await EnsureColumn(connection, "PropertyPhotoAssets", "LeaseExpiresAt", "datetime(6) NULL", cancellationToken);
            await EnsureColumn(connection, "PropertyPhotoAssets", "UploadPropertyId", "char(36) COLLATE ascii_general_ci NULL", cancellationToken);
            await EnsureColumn(connection, "PropertyPhotoAssets", "UploadManifestJson", "longtext NULL", cancellationToken);
            await EnsureColumn(connection, "PropertyPhotoAssets", "UploadRight", "varchar(40) CHARACTER SET ascii COLLATE ascii_bin NULL", cancellationToken);
            await EnsureColumn(connection, "PropertyPhotoAssets", "UploadExpiresAt", "datetime(6) NULL", cancellationToken);
            await EnsureColumn(connection, "PropertyPhotoAssets", "UploadBoundAt", "datetime(6) NULL", cancellationToken);
            await EnsureColumn(connection, "PropertyPhotoAssets", "CancelledAt", "datetime(6) NULL", cancellationToken);
            await EnsureIndex(connection, "PropertyPhotoAssets", "IX_PropertyPhotoAssets_UploadPropertyId_ExpiresAt",
                "CREATE INDEX `IX_PropertyPhotoAssets_UploadPropertyId_ExpiresAt` ON `PropertyPhotoAssets` (`UploadPropertyId`,`ExpiresAt`)", cancellationToken);
            if (Convert.ToInt32(await Scalar(connection, "SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='FK_PropertyPhotoAssets_Properties_UploadPropertyId'", cancellationToken)) == 0)
                await Execute(connection, "ALTER TABLE `PropertyPhotoAssets` ADD CONSTRAINT `FK_PropertyPhotoAssets_Properties_UploadPropertyId` FOREIGN KEY (`UploadPropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT", cancellationToken);
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", cancellationToken, ("version", PropertyPhotos.Version));
            await UpgradePropertyDuplicates(connection, cancellationToken);
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", cancellationToken, ("version", PropertyImagesVersion));
            await UpgradePhotoTerms(connection, repairSyntheticPropertyAttributes, cancellationToken);
            await UpgradePhotoPurchases(connection, cancellationToken);
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", cancellationToken, ("version", ListingPauseVersion));
            await UpgradeUserNames(connection, cancellationToken);
            // Must precede any EF backfill: the current model reads Position
            // directly and no longer maps the two legacy scalar columns.
            await UpgradePropertyPositions(db, connection, discardUnlocatedProperties, cancellationToken);
            // Upgrade the former integer column without replacing rows. A decimal
            // represents raised ground (0.5) while retaining exact legacy floors.
            var floorType = Convert.ToString(await Scalar(connection,
                "SELECT DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Properties' AND COLUMN_NAME = 'Floor'", cancellationToken));
            if (floorType is not "decimal")
                await Execute(connection, "ALTER TABLE `Properties` MODIFY COLUMN `Floor` decimal(4,1) NULL", cancellationToken);
            await UpgradeConstructionYears(connection, cancellationToken);
            var balconyNullable = Convert.ToString(await Scalar(connection,
                "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Properties' AND COLUMN_NAME = 'Balcony'", cancellationToken));
            if (balconyNullable == "NO")
                await Execute(connection, "ALTER TABLE `Properties` MODIFY COLUMN `Balcony` tinyint(1) NULL", cancellationToken);
            await UpgradeLandProfiles(connection, repairSyntheticPropertyAttributes, cancellationToken);
            await UpgradeRequiredPropertyAttributes(connection, repairSyntheticPropertyAttributes, cancellationToken);
            await UpgradeCommercialProfiles(connection, cancellationToken);
            await UpgradeWholeSearchRooms(connection, repairSyntheticSearchRooms, cancellationToken);
            await EnsureIndex(connection, "Properties", "IX_Properties_PublicListingKey",
                "CREATE UNIQUE INDEX `IX_Properties_PublicListingKey` ON `Properties` (`PublicListingKey`)", cancellationToken);
            await EnsureIndex(connection, "SearchRequests", "IX_SearchRequests_PublicListingKey",
                "CREATE UNIQUE INDEX `IX_SearchRequests_PublicListingKey` ON `SearchRequests` (`PublicListingKey`)", cancellationToken);
            // The indexed nullable keys make bounded, interrupted backfills cheap
            // and preserve every previously published opaque source URL.
            await BackfillPublicKeys(connection, "Properties", "property", cancellationToken);
            await BackfillPublicKeys(connection, "SearchRequests", "search", cancellationToken);
            await Execute(connection, """
                CREATE TABLE IF NOT EXISTS `SearchLocations` (
                    `SearchRequestId` char(36) COLLATE ascii_general_ci NOT NULL,
                    `LocationId` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
                    `SortOrder` INT NOT NULL DEFAULT 0,
                    CONSTRAINT `PK_SearchLocations` PRIMARY KEY (`SearchRequestId`, `LocationId`),
                    KEY `IX_SearchLocations_LocationId_SearchRequestId` (`LocationId`, `SearchRequestId`),
                    CONSTRAINT `FK_SearchLocations_SearchRequests_SearchRequestId` FOREIGN KEY (`SearchRequestId`)
                        REFERENCES `SearchRequests` (`Id`) ON DELETE RESTRICT
                ) CHARACTER SET=utf8mb4
                """, cancellationToken);
            // Canonical identifiers are not display names. Accent-insensitive
            // equality merges distinct towns such as Komló and Kömlő, and the
            // composite selection key must permit selecting both at once.
            foreach (var (table, definition) in new[] {
                ("Properties", "varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT ''"),
                ("SearchLocations", "varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL") })
            {
                var keyCollation = Convert.ToString(await Scalar(connection,
                    "SELECT COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@table AND COLUMN_NAME='LocationId'",
                    cancellationToken, ("table", table)));
                if (keyCollation != "utf8mb4_bin")
                    await Execute(connection, $"ALTER TABLE `{table}` MODIFY COLUMN `LocationId` {definition}", cancellationToken);
            }
            await EnsureColumn(connection, "SearchLocations", "SortOrder", "INT NOT NULL DEFAULT 0", cancellationToken);
            await SearchLocationIndex.BackfillAsync(db, cancellationToken);
            await Execute(connection, """
                CREATE TABLE IF NOT EXISTS `PropertyNeighborhoods` (
                    `PropertyId` char(36) COLLATE ascii_general_ci NOT NULL,
                    `NeighborhoodId` varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                    CONSTRAINT `PK_PropertyNeighborhoods` PRIMARY KEY (`PropertyId`, `NeighborhoodId`),
                    KEY `IX_PropertyNeighborhoods_NeighborhoodId_PropertyId` (`NeighborhoodId`, `PropertyId`),
                    CONSTRAINT `FK_PropertyNeighborhoods_Properties_PropertyId` FOREIGN KEY (`PropertyId`)
                        REFERENCES `Properties` (`Id`) ON DELETE RESTRICT
                ) CHARACTER SET=utf8mb4
                """, cancellationToken);
            await PropertyNeighborhoodIndex.BackfillAsync(db, cancellationToken);
            // EnsureCreated does not add tables once a database contains user
            // tables. Keep the new report table additive for those installations.
            // Guid columns match Pomelo's char(36)/ASCII mapping and user keys.
            await Execute(connection, """
                CREATE TABLE IF NOT EXISTS `UserReports` (
                    `Id` char(36) COLLATE ascii_general_ci NOT NULL,
                    `ReporterId` char(36) COLLATE ascii_general_ci NOT NULL,
                    `ReportedUserId` char(36) COLLATE ascii_general_ci NOT NULL,
                    `EntityKind` varchar(255) NOT NULL,
                    `EntityId` char(36) COLLATE ascii_general_ci NOT NULL,
                    `Reason` varchar(255) NOT NULL,
                    `CreatedAt` datetime(6) NOT NULL,
                    CONSTRAINT `PK_UserReports` PRIMARY KEY (`Id`),
                    CONSTRAINT `FK_UserReports_Users_ReporterId` FOREIGN KEY (`ReporterId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT,
                    CONSTRAINT `FK_UserReports_Users_ReportedUserId` FOREIGN KEY (`ReportedUserId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT,
                    UNIQUE KEY `IX_UserReports_ReporterId_ReportedUserId` (`ReporterId`, `ReportedUserId`),
                    KEY `IX_UserReports_ReportedUserId` (`ReportedUserId`)
                ) CHARACTER SET=utf8mb4
                """, cancellationToken);
            // Preserve historical report rows/timestamps while allowing a separate
            // report for each source entity and reason. Create the replacement first,
            // because its leading ReporterId also supports that user foreign key.
            const string reportIndex = "IX_UserReports_ReporterId_EntityKind_EntityId_Reason";
            var hasReportIndex = Convert.ToInt32(await Scalar(connection,
                "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'UserReports' AND INDEX_NAME = @index",
                cancellationToken, ("index", reportIndex))) > 0;
            if (!hasReportIndex)
                await Execute(connection, "CREATE UNIQUE INDEX `" + reportIndex + "` ON `UserReports` (`ReporterId`, `EntityKind`, `EntityId`, `Reason`)", cancellationToken);
            const string legacyReportIndex = "IX_UserReports_ReporterId_ReportedUserId";
            var hasLegacyReportIndex = Convert.ToInt32(await Scalar(connection,
                "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'UserReports' AND INDEX_NAME = @index",
                cancellationToken, ("index", legacyReportIndex))) > 0;
            if (hasLegacyReportIndex)
                await Execute(connection, "DROP INDEX `" + legacyReportIndex + "` ON `UserReports`", cancellationToken);
            await EnsureSellerFeedbackTables(connection, cancellationToken);
            await Execute(connection, """
                CREATE TABLE IF NOT EXISTS `UserNotifications` (
                    `Id` char(36) COLLATE ascii_general_ci NOT NULL,
                    `UserId` char(36) COLLATE ascii_general_ci NOT NULL,
                    `DecisionId` char(36) COLLATE ascii_general_ci NULL,
                    `FeedbackPackageId` char(36) COLLATE ascii_general_ci NULL,
                    `Kind` varchar(255) NOT NULL,
                    `Amount` int NOT NULL,
                    `Text` longtext NOT NULL,
                    `CreatedAt` datetime(6) NOT NULL,
                    `ReadAt` datetime(6) NULL,
                    CONSTRAINT `PK_UserNotifications` PRIMARY KEY (`Id`),
                    CONSTRAINT `FK_UserNotifications_Users_UserId` FOREIGN KEY (`UserId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT,
                    CONSTRAINT `FK_UserNotifications_Decisions_DecisionId` FOREIGN KEY (`DecisionId`) REFERENCES `Decisions` (`Id`) ON DELETE RESTRICT,
                    UNIQUE KEY `IX_UserNotifications_DecisionId` (`DecisionId`),
                    KEY `IX_UserNotifications_UserId_CreatedAt` (`UserId`, `CreatedAt`)
                ) CHARACTER SET=utf8mb4
                """, cancellationToken);
            await EnsureColumn(connection, "UserNotifications", "EventKey", "varchar(160) CHARACTER SET ascii COLLATE ascii_bin NULL", cancellationToken);
            await EnsureColumn(connection, "UserNotifications", "EntityKind", "varchar(20) NULL", cancellationToken);
            foreach (var column in new[] { "EntityId", "PropertyId", "SearchRequestId", "MatchId" })
                await EnsureColumn(connection, "UserNotifications", column, "char(36) COLLATE ascii_general_ci NULL", cancellationToken);
            await EnsureIndex(connection, "UserNotifications", "IX_UserNotifications_UserId_EventKey",
                "CREATE UNIQUE INDEX `IX_UserNotifications_UserId_EventKey` ON `UserNotifications` (`UserId`, `EventKey`)", cancellationToken);
            await EnsureIndex(connection, "UserNotifications", "IX_UserNotifications_UserId_ReadAt_CreatedAt",
                "CREATE INDEX `IX_UserNotifications_UserId_ReadAt_CreatedAt` ON `UserNotifications` (`UserId`, `ReadAt`, `CreatedAt`)", cancellationToken);
            await EnsureIndex(connection, "UserNotifications", "IX_UserNotifications_UserId_CreatedAt",
                "CREATE INDEX `IX_UserNotifications_UserId_CreatedAt` ON `UserNotifications` (`UserId`, `CreatedAt`)", cancellationToken);
            // Existing like-refund receipts keep their IDs and decision links.
            // A package refund uses its own key instead of a synthetic Decision.
            var nullableNotificationDecision = Convert.ToString(await Scalar(connection,
                "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'UserNotifications' AND COLUMN_NAME = 'DecisionId'", cancellationToken));
            if (nullableNotificationDecision == "NO")
            {
                // MySQL can reject a MODIFY on a foreign-key column (1832).
                // Keep the index and all receipts, temporarily remove only this
                // child constraint, then restore it after the column change.
                // Restoration also runs when a previous startup stopped after
                // MODIFY, so an interrupted upgrade cannot leave the FK absent.
                const string notificationDecisionForeignKey = "FK_UserNotifications_Decisions_DecisionId";
                var hasDecisionForeignKey = Convert.ToInt32(await Scalar(connection,
                    "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'UserNotifications' AND CONSTRAINT_NAME = @name AND CONSTRAINT_TYPE = 'FOREIGN KEY'",
                    cancellationToken, ("name", notificationDecisionForeignKey))) > 0;
                if (hasDecisionForeignKey)
                    await Execute(connection, "ALTER TABLE `UserNotifications` DROP FOREIGN KEY `" + notificationDecisionForeignKey + "`", cancellationToken);
                await Execute(connection, "ALTER TABLE `UserNotifications` MODIFY COLUMN `DecisionId` char(36) COLLATE ascii_general_ci NULL", cancellationToken);
            }
            await EnsureForeignKey(connection, "UserNotifications", "FK_UserNotifications_Decisions_DecisionId",
                "ALTER TABLE `UserNotifications` ADD CONSTRAINT `FK_UserNotifications_Decisions_DecisionId` FOREIGN KEY (`DecisionId`) REFERENCES `Decisions` (`Id`) ON DELETE RESTRICT", cancellationToken);
            await EnsureColumn(connection, "UserNotifications", "FeedbackPackageId", "char(36) COLLATE ascii_general_ci NULL", cancellationToken);
            await EnsureIndex(connection, "UserNotifications", "IX_UserNotifications_FeedbackPackageId",
                "CREATE UNIQUE INDEX `IX_UserNotifications_FeedbackPackageId` ON `UserNotifications` (`FeedbackPackageId`)", cancellationToken);
            await EnsureForeignKey(connection, "UserNotifications", "FK_UserNotifications_FeedbackPackages_FeedbackPackageId",
                "ALTER TABLE `UserNotifications` ADD CONSTRAINT `FK_UserNotifications_FeedbackPackages_FeedbackPackageId` FOREIGN KEY (`FeedbackPackageId`) REFERENCES `FeedbackPackages` (`Id`) ON DELETE RESTRICT", cancellationToken);
            await EnsureIndex(connection, "CreditEntries", "IX_CreditEntries_RefundedDecisionId",
                "CREATE UNIQUE INDEX `IX_CreditEntries_RefundedDecisionId` ON `CreditEntries` (`RefundedDecisionId`)", cancellationToken);
            await EnsureIndex(connection, "Decisions", "IX_Decisions_Liked_RefundedAt_CreatedAt",
                "CREATE INDEX `IX_Decisions_Liked_RefundedAt_CreatedAt` ON `Decisions` (`Liked`, `RefundedAt`, `CreatedAt`)", cancellationToken);
            await EnsureIndex(connection, "Properties", "IX_Properties_Archived_Type_LocationId",
                "CREATE INDEX `IX_Properties_Archived_Type_LocationId` ON `Properties` (`Archived`, `Type`, `LocationId`)", cancellationToken);
            await EnsureIndex(connection, "Properties", "IX_Properties_Archived_Type_City",
                "CREATE INDEX `IX_Properties_Archived_Type_City` ON `Properties` (`Archived`, `Type`, `City`)", cancellationToken);
            await EnsureIndex(connection, "Properties", "IX_Properties_Archived_Type_StreetId",
                "CREATE INDEX `IX_Properties_Archived_Type_StreetId` ON `Properties` (`Archived`, `Type`, `StreetId`)", cancellationToken);
            await EnsureIndex(connection, "SearchRequests", "IX_SearchRequests_Archived_Type_City",
                "CREATE INDEX `IX_SearchRequests_Archived_Type_City` ON `SearchRequests` (`Archived`, `Type`, `City`)", cancellationToken);
            // Existing rows keep NULL keys, so multiple legacy profiles per
            // owner remain valid under MySQL's nullable unique-key semantics.
            await EnsureIndex(connection, "Properties", "IX_Properties_OwnerId_CreationRequestId",
                "CREATE UNIQUE INDEX `IX_Properties_OwnerId_CreationRequestId` ON `Properties` (`OwnerId`, `CreationRequestId`)", cancellationToken);
            await EnsureIndex(connection, "SearchRequests", "IX_SearchRequests_OwnerId_CreationRequestId",
                "CREATE UNIQUE INDEX `IX_SearchRequests_OwnerId_CreationRequestId` ON `SearchRequests` (`OwnerId`, `CreationRequestId`)", cancellationToken);
            await EnsureIndex(connection, "Decisions", "IX_Decisions_SearchRequestId_ActorKind_PropertyId",
                "CREATE INDEX `IX_Decisions_SearchRequestId_ActorKind_PropertyId` ON `Decisions` (`SearchRequestId`, `ActorKind`, `PropertyId`)", cancellationToken);
            // Message and notification reads have independent receipts. Existing
            // messages retain NULL rather than inventing a historical read time.
            await EnsureIndex(connection, "Messages", "IX_Messages_MatchId_ReadAt_SenderId",
                "CREATE INDEX `IX_Messages_MatchId_ReadAt_SenderId` ON `Messages` (`MatchId`, `ReadAt`, `SenderId`)", cancellationToken);
            // Each participant owns an independent first-view receipt. Keep
            // unknown historical views NULL and use profile-first indexes.
            await EnsureIndex(connection, "Matches", "IX_Matches_PropertyId_SellerSeenAt",
                "CREATE INDEX `IX_Matches_PropertyId_SellerSeenAt` ON `Matches` (`PropertyId`, `SellerSeenAt`)", cancellationToken);
            await EnsureIndex(connection, "Matches", "IX_Matches_SearchRequestId_BuyerSeenAt",
                "CREATE INDEX `IX_Matches_SearchRequestId_BuyerSeenAt` ON `Matches` (`SearchRequestId`, `BuyerSeenAt`)", cancellationToken);
            await EnsureIndex(connection, "Matches", "IX_Matches_PropertyId_CreatedAt_Id",
                "CREATE INDEX `IX_Matches_PropertyId_CreatedAt_Id` ON `Matches` (`PropertyId`, `CreatedAt`, `Id`)", cancellationToken);
            await EnsureIndex(connection, "Matches", "IX_Matches_SearchRequestId_CreatedAt_Id",
                "CREATE INDEX `IX_Matches_SearchRequestId_CreatedAt_Id` ON `Matches` (`SearchRequestId`, `CreatedAt`, `Id`)", cancellationToken);
            await EnsureActivityStatistics(connection, cancellationToken);
            const string refundForeignKey = "FK_CreditEntries_Decisions_RefundedDecisionId";
            var hasRefundForeignKey = Convert.ToInt32(await Scalar(connection,
                "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'CreditEntries' AND CONSTRAINT_NAME = @name AND CONSTRAINT_TYPE = 'FOREIGN KEY'",
                cancellationToken, ("name", refundForeignKey))) > 0;
            if (!hasRefundForeignKey)
                await Execute(connection, "ALTER TABLE `CreditEntries` ADD CONSTRAINT `" + refundForeignKey + "` FOREIGN KEY (`RefundedDecisionId`) REFERENCES `Decisions` (`Id`) ON DELETE RESTRICT", cancellationToken);
            await Execute(connection, """
                CREATE TABLE IF NOT EXISTS `EmailTokens` (
                    `Hash` varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
                    `UserId` char(36) COLLATE ascii_general_ci NOT NULL,
                    `Purpose` varchar(20) NOT NULL, `Email` varchar(255) NOT NULL, `Nonce` varchar(32) NULL,
                    `CreatedAt` datetime(6) NOT NULL, `ExpiresAt` datetime(6) NOT NULL, `ConsumedAt` datetime(6) NULL, `Attempts` int NOT NULL DEFAULT 0,
                    KEY `IX_EmailTokens_UserId_Purpose_CreatedAt` (`UserId`,`Purpose`,`CreatedAt`), KEY `IX_EmailTokens_ExpiresAt` (`ExpiresAt`),
                    CONSTRAINT `FK_EmailTokens_Users_UserId` FOREIGN KEY (`UserId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT
                ) CHARACTER SET=utf8mb4
                """, cancellationToken);
            await Execute(connection, """
                CREATE TABLE IF NOT EXISTS `EmailOutbox` (
                    `Id` char(36) COLLATE ascii_general_ci NOT NULL PRIMARY KEY,
                    `UserId` char(36) COLLATE ascii_general_ci NOT NULL, `NotificationId` char(36) COLLATE ascii_general_ci NULL,
                    `EventKey` varchar(200) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, `Category` varchar(20) NOT NULL,
                    `Recipient` varchar(255) NOT NULL, `ProtectedToken` varchar(2048) NULL,
                    `CreatedAt` datetime(6) NOT NULL, `AvailableAt` datetime(6) NOT NULL, `Status` varchar(20) NOT NULL,
                    `Attempts` int NOT NULL, `LeaseId` char(36) COLLATE ascii_general_ci NULL, `LeaseUntil` datetime(6) NULL, `SentAt` datetime(6) NULL,
                    `ProviderMessageId` varchar(255) NULL, `LastErrorCode` varchar(60) NULL,
                    UNIQUE KEY `IX_EmailOutbox_UserId_EventKey` (`UserId`,`EventKey`),
                    KEY `IX_EmailOutbox_Status_AvailableAt_LeaseUntil` (`Status`,`AvailableAt`,`LeaseUntil`),
                    KEY `IX_EmailOutbox_UserId_Category_CreatedAt` (`UserId`,`Category`,`CreatedAt`), KEY `IX_EmailOutbox_NotificationId` (`NotificationId`),
                    CONSTRAINT `FK_EmailOutbox_Users_UserId` FOREIGN KEY (`UserId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT,
                    CONSTRAINT `FK_EmailOutbox_UserNotifications_NotificationId` FOREIGN KEY (`NotificationId`) REFERENCES `UserNotifications` (`Id`) ON DELETE RESTRICT
                ) CHARACTER SET=utf8mb4
                """, cancellationToken);
            await Execute(connection, """
                CREATE TABLE IF NOT EXISTS `EmailDeliveryStates` (
                    `UserId` char(36) COLLATE ascii_general_ci NOT NULL, `Category` varchar(20) NOT NULL,
                    `LeaseId` char(36) COLLATE ascii_general_ci NULL, `LeaseUntil` datetime(6) NULL, `LastSentAt` datetime(6) NULL,
                    PRIMARY KEY (`UserId`,`Category`), CONSTRAINT `FK_EmailDeliveryStates_Users_UserId` FOREIGN KEY (`UserId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT
                ) CHARACTER SET=utf8mb4
                """, cancellationToken);
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", cancellationToken, ("version", EmailVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", LocationsVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", PropertyAttributesVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", SellerFormDetailsVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", AccountTypesAndReportsVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", InteractionsAndReportReasonsVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", LikeRefundsVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", RecommendationIndexesVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", SellerFeedbackVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", NeighborhoodsVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", StreetsVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", EntityCreationVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", AccountActivityVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", NotificationVisitsVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", FlatAmenitiesVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", RaisedAndUpperFloorVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", PublicListingsVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", PublicBudgetVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", CanonicalLocationKeysVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", MessageReadStateVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", ProfileActivityVersion));
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))", cancellationToken, ("version", ActivityStatisticsVersion));
            if (Convert.ToInt32(await Scalar(connection,
                    "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version` = @version",
                    cancellationToken, ("version", ContinuousFeedbackVersion))) == 0)
            {
                // Retire owner-controlled pauses without changing any paid period,
                // response count, receipt or credit balance. The update is also
                // idempotent if startup stops before recording the marker.
                await Execute(connection, """
                    UPDATE `FeedbackPackages` SET `Enabled` = TRUE
                    WHERE `Enabled` = FALSE AND `ExpiresAt` > UTC_TIMESTAMP(6)
                        AND `RefundedAt` IS NULL AND `ReceivedCount` < `Size`
                    """, cancellationToken);
                await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))",
                    cancellationToken, ("version", ContinuousFeedbackVersion));
            }
            // The indexed relationship rows and spatial point are now the only
            // stored representations. Old request DTO fields can remain readable
            // without keeping duplicate columns in MySQL.
            foreach (var (table, column) in new[] {
                ("Properties", "Latitude"), ("Properties", "Longitude"),
                ("Properties", "NeighborhoodIdsJson"), ("SearchRequests", "LocationIdsJson"),
                ("Properties", "SecondaryHeatingType"), ("Properties", "SharedGarden"),
                ("SearchRequests", "SharedGarden") })
                if (await HasColumn(connection, table, column, cancellationToken))
                    await Execute(connection, $"ALTER TABLE `{table}` DROP COLUMN `{column}`", cancellationToken);
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))",
                cancellationToken, ("version", SingleSourceLocationsVersion));
            // Neighborhood IDs have already been preserved in the indexed
            // relationship table. Display names come from the pinned catalogue,
            // so this redundant scalar needs neither a data rewrite nor a copy.
            // Probe the column on every deployment attempt: MySQL DDL commits
            // independently, so retrying after DROP but before the marker is safe.
            if (await HasColumn(connection, "Properties", "Neighborhood", cancellationToken))
                await Execute(connection, "ALTER TABLE `Properties` DROP COLUMN `Neighborhood`", cancellationToken);
            await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`, `AppliedAt`) VALUES (@version, UTC_TIMESTAMP(6))",
                cancellationToken, ("version", DerivedNeighborhoodNamesVersion));
            await StreetData.EnsureRequiredSchemaAsync(db, connection, discardUnlocatedProperties, cancellationToken);
        }
        finally
        {
            try
            {
                if (acquired) await Scalar(connection, "SELECT RELEASE_LOCK(@name)", CancellationToken.None, ("name", lockName));
            }
            finally { if (openedHere) await db.Database.CloseConnectionAsync(); }
        }
    }

    private static async Task UpgradeContactRequestLifecycle(DbConnection connection, CancellationToken ct)
    {
        // Deploy before any current-model EF work. Existing decisions all remain current;
        // nullable generated slots enforce uniqueness without rewriting historical receipts.
        await EnsureColumn(connection, "Decisions", "RetiredAt", "datetime(6) NULL", ct);
        await EnsureColumn(connection, "Decisions", "CurrentSlot",
            "int GENERATED ALWAYS AS (CASE WHEN `RetiredAt` IS NULL THEN 1 ELSE NULL END) STORED", ct);
        await EnsureIndex(connection, "Decisions", "IX_Decisions_PropertyId_SearchRequestId_ActorKind_CurrentSlot",
            "CREATE UNIQUE INDEX `IX_Decisions_PropertyId_SearchRequestId_ActorKind_CurrentSlot` ON `Decisions` (`PropertyId`,`SearchRequestId`,`ActorKind`,`CurrentSlot`)", ct);
        const string legacy = "IX_Decisions_PropertyId_SearchRequestId_ActorKind";
        if (Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Decisions' AND INDEX_NAME=@name",
            ct, ("name", legacy))) != 0)
            await Execute(connection, "DROP INDEX `" + legacy + "` ON `Decisions`", ct);
        await EnsureIndex(connection, "Decisions", "IX_Decisions_PropertyCurrent",
            "CREATE INDEX `IX_Decisions_PropertyCurrent` ON `Decisions` (`PropertyId`,`ActorKind`,`RetiredAt`,`SearchRequestId`)", ct);
        await EnsureIndex(connection, "Decisions", "IX_Decisions_SearchCurrent",
            "CREATE INDEX `IX_Decisions_SearchCurrent` ON `Decisions` (`SearchRequestId`,`ActorKind`,`RetiredAt`,`PropertyId`)", ct);
        await Execute(connection, """
            CREATE TABLE IF NOT EXISTS `DecisionChangeReceipts` (
                `Id` char(36) COLLATE ascii_general_ci NOT NULL PRIMARY KEY,
                `ActorUserId` char(36) COLLATE ascii_general_ci NOT NULL,
                `SourceDecisionId` char(36) COLLATE ascii_general_ci NOT NULL,
                `Action` varchar(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                `CreatedDecisionId` char(36) COLLATE ascii_general_ci NULL,
                `CreatedAt` datetime(6) NOT NULL,
                KEY `IX_DecisionChangeReceipts_ActorUserId` (`ActorUserId`),
                KEY `IX_DecisionChangeReceipts_SourceDecisionId` (`SourceDecisionId`),
                KEY `IX_DecisionChangeReceipts_CreatedDecisionId` (`CreatedDecisionId`),
                CONSTRAINT `FK_DecisionChangeReceipts_Users_ActorUserId` FOREIGN KEY (`ActorUserId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_DecisionChangeReceipts_Decisions_SourceDecisionId` FOREIGN KEY (`SourceDecisionId`) REFERENCES `Decisions` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_DecisionChangeReceipts_Decisions_CreatedDecisionId` FOREIGN KEY (`CreatedDecisionId`) REFERENCES `Decisions` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `CK_DecisionChangeReceipt_Action` CHECK (`Action` IN ('resend','accept','release','reconsider'))
            ) ENGINE=InnoDB
            """, ct);
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))",
            ct, ("version", ContactRequestLifecycleVersion));
    }

    private static async Task UpgradeDecisionReconsideration(DbConnection connection, CancellationToken ct)
    {
        if (Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", ct,
            ("version", DecisionReconsiderationVersion))) != 0) return;
        var exists = Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='DecisionChangeReceipts' AND CONSTRAINT_NAME=@name AND CONSTRAINT_TYPE='CHECK'",
            ct, ("name", DecisionLifecycle.ActionConstraint))) != 0;
        // One atomic DDL replacement leaves receipts and their financial/source
        // identities unchanged. A missing CHECK after an earlier interruption
        // is repaired by the same marker-free retry.
        var drop = exists ? $"DROP CHECK `{DecisionLifecycle.ActionConstraint}`, " : "";
        await Execute(connection, $"ALTER TABLE `DecisionChangeReceipts` {drop}ADD CONSTRAINT `{DecisionLifecycle.ActionConstraint}` CHECK ({DecisionLifecycle.ActionSql})", ct);
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))",
            ct, ("version", DecisionReconsiderationVersion));
    }

    private static async Task UpgradeCommercialProfiles(DbConnection connection, CancellationToken ct)
    {
        if (Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", ct,
            ("version", CommercialProfilesVersion))) != 0) return;
        // Drop column-dependent CHECKs before changing JSON nullability; every
        // DDL step can safely repeat until the final version receipt exists.
        foreach (var (table, name) in new[] {
            ("Properties", RequiredPropertyAttributes.FloorConstraint),
            ("Properties", CommercialAttributes.PropertyConstraint),
            ("SearchRequests", CommercialAttributes.SearchConstraint) })
        {
            if (Convert.ToInt32(await Scalar(connection,
                "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME=@table AND CONSTRAINT_NAME=@name AND CONSTRAINT_TYPE='CHECK'",
                ct, ("table", table), ("name", name))) != 0)
                await Execute(connection, $"ALTER TABLE `{table}` DROP CHECK `{name}`", ct);
        }
        foreach (var table in new[] { "Properties", "SearchRequests" })
        {
            string? after = null;
            while (true)
            {
                var ids = new List<string>();
                await using (var command = connection.CreateCommand())
                {
                    command.CommandText = $"SELECT `Id` FROM `{table}` WHERE @after IS NULL OR `Id`>@after ORDER BY `Id` LIMIT 500";
                    var parameter = command.CreateParameter(); parameter.ParameterName = "@after"; parameter.Value = (object?)after ?? DBNull.Value; command.Parameters.Add(parameter);
                    await using var reader = await command.ExecuteReaderAsync(ct);
                    while (await reader.ReadAsync(ct)) ids.Add(reader.GetGuid(0).ToString("D"));
                }
                if (ids.Count == 0) break;
                var commercial = "`Type` COLLATE utf8mb4_general_ci='Üzlethelyiség'";
                var assignments = table == "Properties"
                    ? $"`CommercialType`=CASE WHEN {commercial} THEN `CommercialType` ELSE '' END,`Rooms`=CASE WHEN {commercial} THEN 0 ELSE `Rooms` END,`WholeRooms`=CASE WHEN {commercial} THEN NULL ELSE `WholeRooms` END,`HalfRooms`=CASE WHEN {commercial} THEN NULL ELSE `HalfRooms` END"
                    : $"`CommercialTypesJson`=CASE WHEN {commercial} THEN COALESCE(`CommercialTypesJson`,'[]') ELSE '[]' END,`MinRooms`=CASE WHEN {commercial} THEN NULL ELSE `MinRooms` END,`MaxRooms`=CASE WHEN {commercial} THEN NULL ELSE `MaxRooms` END";
                await Execute(connection, $"UPDATE `{table}` SET {assignments} WHERE `Id`>=@first AND `Id`<=@last", ct,
                    ("first", ids[0]), ("last", ids[^1]));
                after = ids[^1];
            }
        }
        if (Convert.ToString(await Scalar(connection,
            "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='SearchRequests' AND COLUMN_NAME='CommercialTypesJson'", ct)) != "NO")
            await Execute(connection, "ALTER TABLE `SearchRequests` MODIFY COLUMN `CommercialTypesJson` longtext NOT NULL", ct);
        foreach (var (table, name, expression) in new[] {
            ("Properties", RequiredPropertyAttributes.FloorConstraint, RequiredPropertyAttributes.FloorSql),
            ("Properties", CommercialAttributes.PropertyConstraint, CommercialAttributes.PropertySql),
            ("SearchRequests", CommercialAttributes.SearchConstraint, CommercialAttributes.SearchSql) })
            await Execute(connection, $"ALTER TABLE `{table}` ADD CONSTRAINT `{name}` CHECK ({expression})", ct);
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", ct, ("version", CommercialProfilesVersion));
    }

    private static async Task UpgradeLandProfiles(DbConnection connection, bool repairSynthetic, CancellationToken ct)
    {
        if (Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", ct,
            ("version", LandProfilesVersion))) != 0) return;
        // Remove the previous unconditional residential condition requirement
        // before clearing land rows. Creation receipts and history stay immutable.
        var oldCondition = Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND CONSTRAINT_NAME=@name AND CONSTRAINT_TYPE='CHECK'",
            ct, ("name", RequiredPropertyAttributes.ConditionConstraint))) != 0;
        if (oldCondition) await Execute(connection, $"ALTER TABLE `Properties` DROP CHECK `{RequiredPropertyAttributes.ConditionConstraint}`", ct);
        string? listAfter = null;
        while (true)
        {
            var ids = new List<string>();
            await using (var command = connection.CreateCommand())
            {
                command.CommandText = "SELECT `Id` FROM `SearchRequests` WHERE @after IS NULL OR `Id`>@after ORDER BY `Id` LIMIT 500";
                var parameter = command.CreateParameter(); parameter.ParameterName = "@after"; parameter.Value = (object?)listAfter ?? DBNull.Value; command.Parameters.Add(parameter);
                await using var reader = await command.ExecuteReaderAsync(ct);
                while (await reader.ReadAsync(ct)) ids.Add(reader.GetGuid(0).ToString("D"));
            }
            if (ids.Count == 0) break;
            var assignments = string.Join(',', LandAttributes.SearchListFields.Select(column => $"`{column}`=COALESCE(`{column}`,'[]')"));
            var missing = string.Join(" OR ", LandAttributes.SearchListFields.Select(column => $"`{column}` IS NULL"));
            await Execute(connection, $"UPDATE `SearchRequests` SET {assignments} WHERE `Id`>=@first AND `Id`<=@last AND ({missing})", ct,
                ("first", ids[0]), ("last", ids[^1]));
            listAfter = ids[^1];
        }
        var requiredLists = string.Join(',', LandAttributes.SearchListFields.Select(column => $"MODIFY COLUMN `{column}` longtext NOT NULL"));
        await Execute(connection, $"ALTER TABLE `SearchRequests` {requiredLists}", ct);
        foreach (var (table, assignments) in new[] {
            ("Properties", "`Rooms`=0,`WholeRooms`=NULL,`HalfRooms`=NULL,`LotArea`=NULL,`Condition`='',`Building`='',`ConstructionYear`=NULL,`ConstructionYearExact`=0,`View`='',`CeilingHeight`='',`HeatingType`='',`Insulated`=NULL,`EnergyRating`='',`EnergyRatingScheme`='',`AirConditioning`=NULL,`SolarPanels`=NULL,`ParkingType`='',`ParkingTypesJson`='[]',`Balcony`=NULL,`Elevator`=0,`Floor`=NULL,`FloorIsUpperRange`=0,`IsAttic`=NULL,`BuildingFloors`=NULL,`PrivateGarden`=NULL"),
            ("SearchRequests", "`MinRooms`=NULL,`MaxRooms`=NULL,`ConditionsJson`='[]',`BuildingsJson`='[]',`ConstructionAgesJson`='[]',`ViewsJson`='[]',`CeilingHeight`='',`FloorsJson`='[]',`HeatingTypesJson`='[]',`AtticPreference`='',`HigherFloorWithElevator`=0,`MinEnergyRating`='',`Balcony`=0,`Elevator`=0,`ExcludeTopFloor`=0,`ExcludeGroundFloorAndBelow`=0,`AirConditioning`=0,`PrivateGarden`=0,`MoveIn`=''" ) })
        {
            string? after = null;
            while (true)
            {
                var ids = new List<string>();
                await using (var command = connection.CreateCommand())
                {
                    command.CommandText = $"SELECT `Id` FROM `{table}` WHERE `Type` COLLATE utf8mb4_general_ci='Telek' AND (@after IS NULL OR `Id`>@after) ORDER BY `Id` LIMIT 500";
                    var parameter = command.CreateParameter(); parameter.ParameterName = "@after"; parameter.Value = (object?)after ?? DBNull.Value; command.Parameters.Add(parameter);
                    await using var reader = await command.ExecuteReaderAsync(ct);
                    while (await reader.ReadAsync(ct)) ids.Add(reader.GetGuid(0).ToString("D"));
                }
                if (ids.Count == 0) break;
                await Execute(connection, $"UPDATE `{table}` SET {assignments} WHERE `Type` COLLATE utf8mb4_general_ci='Telek' AND `Id`>=@first AND `Id`<=@last", ct,
                    ("first", ids[0]), ("last", ids[^1]));
                after = ids[^1];
            }
        }
        await UpgradeRequiredPropertyAttributes(connection, repairSynthetic, ct);
        foreach (var (table, name, expression) in new[] {
            ("Properties", RequiredPropertyAttributes.ConditionConstraint, RequiredPropertyAttributes.ConditionSql),
            ("Properties", LandAttributes.PropertyConstraint, LandAttributes.PropertySql),
            ("SearchRequests", LandAttributes.SearchConstraint, LandAttributes.SearchSql) })
        {
            var exists = Convert.ToInt32(await Scalar(connection,
                "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME=@table AND CONSTRAINT_NAME=@name AND CONSTRAINT_TYPE='CHECK'",
                ct, ("table", table), ("name", name))) != 0;
            if (!exists) await Execute(connection, $"ALTER TABLE `{table}` ADD CONSTRAINT `{name}` CHECK ({expression})", ct);
        }
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", ct, ("version", LandProfilesVersion));
    }

    private static async Task UpgradeConstructionYears(DbConnection connection, CancellationToken ct)
    {
        if (Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", ct,
            ("version", ConstructionYearVersion))) != 0) return;
        var oldColumn = Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='ConstructionAge'", ct)) != 0;
        if (oldColumn)
        {
            // Legacy categories only establish a range. Keep an approximate
            // midpoint, never exactness, and never modify original creation receipts.
            var cases = PropertyAttributes.ConstructionAges.Select((category, index) =>
                $"WHEN '{category.Replace("'", "''")}' THEN GREATEST(1950,YEAR(UTC_DATE())-{new[] {5,20,35,45,60}[index]})");
            await Execute(connection, $"UPDATE `Properties` SET `ConstructionYear`=CASE TRIM(`ConstructionAge`) {string.Join(" ",cases)} ELSE NULL END,`ConstructionYearExact`=0 WHERE `ConstructionYear` IS NULL", ct);
            await Execute(connection, "ALTER TABLE `Properties` DROP COLUMN `ConstructionAge`", ct);
        }
        var constraint = Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND CONSTRAINT_NAME=@name AND CONSTRAINT_TYPE='CHECK'", ct,
            ("name", ConstructionYears.ConstraintName))) != 0;
        if (!constraint) await Execute(connection, $"ALTER TABLE `Properties` ADD CONSTRAINT `{ConstructionYears.ConstraintName}` CHECK ({ConstructionYears.ConstraintSql})", ct);
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", ct, ("version", ConstructionYearVersion));
    }

    private static async Task UpgradeWholeSearchRooms(DbConnection connection, bool repairSynthetic, CancellationToken ct)
    {
        if (Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", ct,
            ("version", WholeSearchRoomsVersion))) != 0) return;
        // Deployment-only bounded backfill. Keep decimal storage/indexes and
        // original creation receipts; property half-room totals never change.
        string? after = null;
        while (true)
        {
            var rows = new List<(string Id, decimal? Min, decimal? Max)>();
            await using (var command = connection.CreateCommand())
            {
                command.CommandText = "SELECT `Id`,`MinRooms`,`MaxRooms` FROM `SearchRequests` WHERE @after IS NULL OR `Id`>@after ORDER BY `Id` LIMIT 500";
                var parameter = command.CreateParameter(); parameter.ParameterName = "@after"; parameter.Value = (object?)after ?? DBNull.Value; command.Parameters.Add(parameter);
                await using var reader = await command.ExecuteReaderAsync(ct);
                while (await reader.ReadAsync(ct)) rows.Add((reader.GetGuid(0).ToString("D"), reader.IsDBNull(1) ? null : reader.GetDecimal(1), reader.IsDBNull(2) ? null : reader.GetDecimal(2)));
            }
            if (rows.Count == 0) break;
            foreach (var row in rows)
            {
                var (min, max) = SearchRoomBounds.UpgradeExisting(row.Min, row.Max, repairSynthetic);
                if (min == row.Min && max == row.Max) continue;
                await using var update = connection.CreateCommand();
                update.CommandText = "UPDATE `SearchRequests` SET `MinRooms`=@min,`MaxRooms`=@max WHERE `Id`=@id";
                foreach (var (name, value) in new (string, object?)[] { ("min", min), ("max", max), ("id", row.Id) })
                {
                    var parameter = update.CreateParameter(); parameter.ParameterName = "@" + name; parameter.Value = value ?? DBNull.Value; update.Parameters.Add(parameter);
                }
                await update.ExecuteNonQueryAsync(ct);
            }
            after = rows[^1].Id;
        }
        var exists = Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='SearchRequests' AND CONSTRAINT_NAME=@name AND CONSTRAINT_TYPE='CHECK'",
            ct, ("name", SearchRoomBounds.ConstraintName))) != 0;
        if (!exists) await Execute(connection, $"ALTER TABLE `SearchRequests` ADD CONSTRAINT `{SearchRoomBounds.ConstraintName}` CHECK ({SearchRoomBounds.ConstraintSql})", ct);
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", ct, ("version", WholeSearchRoomsVersion));
    }

    private static async Task UpgradeRequiredPropertyAttributes(DbConnection connection, bool repairSynthetic, CancellationToken cancellationToken)
    {
        if (Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", cancellationToken,
            ("version", RequiredPropertyAttributesVersion))) != 0) return;

        string? after = null;
        while (true)
        {
            var rows = new List<(string Id, string Type, string Condition, decimal? Floor, int? Height, bool Upper)>();
            await using (var command = connection.CreateCommand())
            {
                command.CommandText = "SELECT `Id`,`Type`,`Condition`,`Floor`,`BuildingFloors`,`FloorIsUpperRange` FROM `Properties` WHERE @after IS NULL OR `Id`>@after ORDER BY `Id` LIMIT 500";
                var parameter = command.CreateParameter(); parameter.ParameterName = "@after"; parameter.Value = (object?)after ?? DBNull.Value; command.Parameters.Add(parameter);
                await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                    rows.Add((reader.GetGuid(0).ToString("D"), reader.GetString(1), reader.IsDBNull(2) ? "" : reader.GetString(2),
                        reader.IsDBNull(3) ? null : reader.GetDecimal(3), reader.IsDBNull(4) ? null : reader.GetInt32(4), reader.GetBoolean(5)));
            }
            if (rows.Count == 0) break;
            foreach (var row in rows)
            {
                var (condition, floor, height, upper) = RequiredPropertyAttributes.UpgradeExisting(
                    row.Type, row.Condition, row.Floor, row.Height, row.Upper, repairSynthetic);
                if (condition == row.Condition && floor == row.Floor && height == row.Height && upper == row.Upper) continue;
                await using var update = connection.CreateCommand();
                update.CommandText = "UPDATE `Properties` SET `Condition`=@condition,`Floor`=@floor,`BuildingFloors`=@height,`FloorIsUpperRange`=@upper WHERE `Id`=@id";
                foreach (var (name, value) in new (string, object?)[] { ("condition", condition), ("floor", floor), ("height", height), ("upper", upper), ("id", row.Id) })
                {
                    var parameter = update.CreateParameter(); parameter.ParameterName = "@" + name; parameter.Value = value ?? DBNull.Value; update.Parameters.Add(parameter);
                }
                await update.ExecuteNonQueryAsync(cancellationToken);
            }
            after = rows[^1].Id;
        }
        foreach (var (name, expression) in new[] {
            (RequiredPropertyAttributes.ConditionConstraint, RequiredPropertyAttributes.ConditionSql),
            (RequiredPropertyAttributes.FloorConstraint, RequiredPropertyAttributes.FloorSql) })
        {
            var exists = Convert.ToInt32(await Scalar(connection,
                "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND CONSTRAINT_NAME=@name AND CONSTRAINT_TYPE='CHECK'",
                cancellationToken, ("name", name))) != 0;
            if (!exists) await Execute(connection, $"ALTER TABLE `Properties` ADD CONSTRAINT `{name}` CHECK ({expression})", cancellationToken);
        }
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))",
            cancellationToken, ("version", RequiredPropertyAttributesVersion));
    }

    private static async Task UpgradePhotoPurchases(DbConnection connection, CancellationToken ct)
    {
        await Execute(connection, """
            CREATE TABLE IF NOT EXISTS `PhotoPurchases` (
                `Id` char(36) COLLATE ascii_general_ci NOT NULL PRIMARY KEY,
                `OwnerId` char(36) COLLATE ascii_general_ci NOT NULL,
                `PropertyId` char(36) COLLATE ascii_general_ci NOT NULL,
                `RequestId` char(36) COLLATE ascii_general_ci NOT NULL,
                `Quantity` int NOT NULL, `CreditsRequired` int NOT NULL, `AmountMinor` bigint NOT NULL,
                `Currency` varchar(10) NOT NULL, `Status` varchar(20) NOT NULL, `PaymentMethod` varchar(20) NULL,
                `CreatedAt` datetime(6) NOT NULL, `ActivatedAt` datetime(6) NULL,
                UNIQUE KEY `IX_PhotoPurchases_OwnerId_RequestId` (`OwnerId`,`RequestId`),
                KEY `IX_PhotoPurchases_PropertyId_Status` (`PropertyId`,`Status`),
                CONSTRAINT `FK_PhotoPurchases_Users_OwnerId` FOREIGN KEY (`OwnerId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_PhotoPurchases_Properties_PropertyId` FOREIGN KEY (`PropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `CK_PhotoPurchases_Quantity` CHECK (`Quantity` BETWEEN 1 AND 100 AND `CreditsRequired`=`Quantity` AND `AmountMinor`>0)
            ) CHARACTER SET=utf8mb4
            """, ct);
        await EnsureIndex(connection, "PaymentOrders", "IXPaymentOrdersPhotoPurchaseId", "CREATE INDEX `IXPaymentOrdersPhotoPurchaseId` ON `PaymentOrders` (`PhotoPurchaseId`)", ct);
        var oldUnique = Convert.ToInt32(await Scalar(connection, "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='PaymentOrders' AND INDEX_NAME='UXPaymentOrdersPhotoPurchaseId'", ct));
        if (oldUnique != 0) await Execute(connection, "ALTER TABLE `PaymentOrders` DROP INDEX `UXPaymentOrdersPhotoPurchaseId`", ct);
        var fk = Convert.ToInt32(await Scalar(connection, "SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='FK_PaymentOrders_PhotoPurchases_PhotoPurchaseId'", ct));
        if (fk == 0) await Execute(connection, "ALTER TABLE `PaymentOrders` ADD CONSTRAINT `FK_PaymentOrders_PhotoPurchases_PhotoPurchaseId` FOREIGN KEY (`PhotoPurchaseId`) REFERENCES `PhotoPurchases` (`Id`) ON DELETE RESTRICT", ct);
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", ct, ("version", PhotoPurchases.Version));
    }

    private static async Task UpgradePhotoTerms(DbConnection connection, bool repairSynthetic, CancellationToken ct)
    {
        await Execute(connection, """
            CREATE TABLE IF NOT EXISTS `PhotoRenewalReceipts` (
                `OwnerId` char(36) COLLATE ascii_general_ci NOT NULL,
                `RequestId` char(36) COLLATE ascii_general_ci NOT NULL,
                `PropertyId` char(36) COLLATE ascii_general_ci NOT NULL,
                `SlotId` char(36) COLLATE ascii_general_ci NOT NULL,
                `ExpiresAt` datetime(6) NOT NULL,`CreatedAt` datetime(6) NOT NULL,
                PRIMARY KEY (`OwnerId`,`RequestId`), KEY `IX_PhotoRenewalReceipts_PropertyId` (`PropertyId`),
                CONSTRAINT `FK_PhotoRenewalReceipts_Users_OwnerId` FOREIGN KEY (`OwnerId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_PhotoRenewalReceipts_Properties_PropertyId` FOREIGN KEY (`PropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT
            ) CHARACTER SET=utf8mb4
            """, ct);
        var oldCapacity = await HasColumn(connection, "Properties", "PhotoCapacity", ct);
        var applied = Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM `__OtthonraSchemaVersions` WHERE `Version`=@version", ct, ("version", PropertyPhotoTerms.Version))) != 0;
        if (!applied || oldCapacity)
        {
            await Execute(connection, "UPDATE `Properties` SET `PhotoSlotsJson`='[]' WHERE `PhotoSlotsJson` IS NULL", ct);
            string? after = null;
            var expires = DateTime.UtcNow.AddMonths(6);
            while (true)
            {
                var rows = new List<(string Id, string Images, int Capacity, string Metadata)>();
                await using (var read = connection.CreateCommand())
                {
                    read.CommandText = "SELECT `Id`,`ImagesJson`," + (oldCapacity ? "`PhotoCapacity`" : "10") + ",`PhotoSlotsJson` FROM `Properties` WHERE (@after IS NULL OR `Id`>@after) ORDER BY `Id` LIMIT 100";
                    var parameter = read.CreateParameter(); parameter.ParameterName = "@after"; parameter.Value = (object?)after ?? DBNull.Value; read.Parameters.Add(parameter);
                    await using var reader = await read.ExecuteReaderAsync(ct);
                    while (await reader.ReadAsync(ct)) rows.Add((reader.GetGuid(0).ToString("D"), reader.GetString(1), reader.GetInt32(2), reader.GetString(3)));
                }
                if (rows.Count == 0) break;
                foreach (var row in rows)
                {
                    if (row.Metadata != "[]") continue;
                    var originalImages = Dto.Strings(row.Images);
                    if (originalImages.Length > PropertyPhotoTerms.Maximum && !repairSynthetic)
                        throw new InvalidOperationException("A property exceeds the 110-image limit; correct its images before upgrading.");
                    var images = originalImages.Distinct(StringComparer.Ordinal).Take(PropertyPhotoTerms.Maximum).ToArray();
                    if (images.Length != originalImages.Length)
                    {
                        await using var trim = connection.CreateCommand();
                        trim.CommandText = "UPDATE `Properties` SET `ImagesJson`=@images WHERE `Id`=@id";
                        foreach (var (name, value) in new (string, object)[] { ("@images", System.Text.Json.JsonSerializer.Serialize(images)), ("@id", row.Id) })
                        { var parameter = trim.CreateParameter(); parameter.ParameterName = name; parameter.Value = value; trim.Parameters.Add(parameter); }
                        await trim.ExecuteNonQueryAsync(ct);
                        foreach (var removed in originalImages.Except(images, StringComparer.Ordinal))
                            await Execute(connection, "UPDATE `PropertyPhotoAssets` SET `PropertyId`=NULL,`ExpiresAt`=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 7 DAY) WHERE `PropertyId`=@id AND `Url`=@url", ct, ("id", row.Id), ("url", removed));
                    }
                    var paidUrls = images.Skip(PropertyPhotoTerms.Free).Take(PropertyPhotoTerms.PaidMaximum).ToArray();
                    var count = Math.Clamp(Math.Max(row.Capacity - PropertyPhotoTerms.Free, paidUrls.Length), 0, PropertyPhotoTerms.PaidMaximum);
                    if (count == 0) continue;
                    var property = new Property();
                    PropertyPhotoTerms.Write(property, Enumerable.Range(0, count).Select(i => new PaidPhotoSlot(Guid.NewGuid(), i < paidUrls.Length ? paidUrls[i] : null, expires)));
                    await using var update = connection.CreateCommand(); update.CommandText = "UPDATE `Properties` SET `PhotoSlotsJson`=@metadata,`PhotoWorkAt`=@at WHERE `Id`=@id AND `PhotoSlotsJson`='[]'";
                    foreach (var (name, value) in new (string, object)[] { ("@metadata", property.PhotoSlotsJson), ("@at", expires), ("@id", row.Id) })
                    { var parameter = update.CreateParameter(); parameter.ParameterName = name; parameter.Value = value; update.Parameters.Add(parameter); }
                    await update.ExecuteNonQueryAsync(ct);
                }
                after = rows[^1].Id;
            }
            // Durable per-slot rights replace the former permanent scalar, including after interrupted DDL.
            if (oldCapacity) await Execute(connection, "ALTER TABLE `Properties` DROP COLUMN `PhotoCapacity`", ct);
        }
        await EnsureIndex(connection, "Properties", "IX_Properties_PhotoWorkAt_Id", "CREATE INDEX `IX_Properties_PhotoWorkAt_Id` ON `Properties` (`PhotoWorkAt`,`Id`)", ct);
        await EnsureIndex(connection, "Properties", "IX_Properties_OwnerId_PhotoWorkAt_Id", "CREATE INDEX `IX_Properties_OwnerId_PhotoWorkAt_Id` ON `Properties` (`OwnerId`,`PhotoWorkAt`,`Id`)", ct);
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", ct, ("version", PropertyPhotoTerms.Version));
    }

    private static async Task UpgradeUserNames(DbConnection connection, CancellationToken cancellationToken)
    {
        if (await HasColumn(connection, "Users", "Name", cancellationToken))
        {
            // Locked deployment-only pages preserve every account and resume after
            // interrupted updates. Existing structured values are authoritative.
            string? after = null;
            while (true)
            {
                var rows = new List<(string Id, string Name)>();
                await using (var command = connection.CreateCommand())
                {
                    command.CommandText = "SELECT `Id`,`Name` FROM `Users` WHERE `FirstName`='' AND (@after IS NULL OR `Id`>@after) ORDER BY `Id` LIMIT 500";
                    var parameter = command.CreateParameter(); parameter.ParameterName = "@after"; parameter.Value = (object?)after ?? DBNull.Value; command.Parameters.Add(parameter);
                    await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                    // MySqlConnector materializes CHAR(36) identifiers as Guid.
                    // Use the canonical stored text format for the next page and UPDATE.
                    while (await reader.ReadAsync(cancellationToken)) rows.Add((reader.GetGuid(0).ToString("D"), reader.GetString(1)));
                }
                if (rows.Count == 0) break;
                foreach (var row in rows)
                {
                    var names = UserNames.SplitLegacy(row.Name);
                    if (names.FirstName.Length == 0 || names.FirstName.Length > 100 || names.LastName.Length > 100)
                        throw new InvalidOperationException("An existing account name cannot be migrated into structured name fields.");
                    await Execute(connection, "UPDATE `Users` SET `FirstName`=@first,`LastName`=@last WHERE `Id`=@id AND `FirstName`=''", cancellationToken,
                        ("first", names.FirstName), ("last", names.LastName), ("id", row.Id));
                }
                after = rows[^1].Id;
            }
            // DDL commits independently. A retry sees the populated parts and
            // safely finishes the drop before recording the version below.
            await Execute(connection, "ALTER TABLE `Users` DROP COLUMN `Name`", cancellationToken);
        }
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))",
            cancellationToken, ("version", UserNamesVersion));
    }

    private static async Task<bool> HasColumn(DbConnection connection, string table, string column, CancellationToken cancellationToken) =>
        Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@table AND COLUMN_NAME=@column",
            cancellationToken, ("table", table), ("column", column))) != 0;

    // Called only after an explicit TEST-only incompatibility decision. The
    // marker and deletion commit together so a retry must recreate the fixtures.
    internal static async Task DiscardDisposableApplicationDataAsync(AppDb db, DbConnection connection, CancellationToken cancellationToken)
    {
        db.ChangeTracker.Clear();
        await using var transaction = await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
        // Remote objects outlive SQL rows; retain their opaque cleanup IDs.
        await using (var garbage = connection.CreateCommand())
        {
            garbage.Transaction = transaction;
            garbage.CommandText = "INSERT INTO `__PropertyPhotoGarbage` (`AssetId`,`CreatedAt`) SELECT `Id`,GREATEST(UTC_TIMESTAMP(6),COALESCE(`UploadExpiresAt`,UTC_TIMESTAMP(6))) FROM `PropertyPhotoAssets` ON DUPLICATE KEY UPDATE `Generation`=`Generation`+1,`CreatedAt`=VALUES(`CreatedAt`)";
            await garbage.ExecuteNonQueryAsync(cancellationToken);
        }
        foreach (var table in TestDataSeed.DeletionOrder(db.Model).Where(table => table != "PropertyDuplicateMutex"))
        {
            await using var exists = connection.CreateCommand(); exists.Transaction = transaction;
            exists.CommandText = "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@table";
            var parameter = exists.CreateParameter(); parameter.ParameterName = "@table"; parameter.Value = table; exists.Parameters.Add(parameter);
            if (Convert.ToInt32(await exists.ExecuteScalarAsync(cancellationToken)) == 0) continue;
            await using var deletion = connection.CreateCommand(); deletion.Transaction = transaction; deletion.CommandTimeout = 120;
            deletion.CommandText = "DELETE FROM `" + table.Replace("`", "``") + "`";
            await deletion.ExecuteNonQueryAsync(cancellationToken);
        }
        await using (var marker = connection.CreateCommand())
        {
            marker.Transaction = transaction;
            marker.CommandText = "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))";
            var parameter = marker.CreateParameter(); parameter.ParameterName = "@version";
            parameter.Value = DisposableResetPendingVersion; marker.Parameters.Add(parameter);
            await marker.ExecuteNonQueryAsync(cancellationToken);
        }
        await transaction.CommitAsync(cancellationToken);
    }

    private static async Task UpgradePropertyPositions(AppDb db, DbConnection connection, bool discardUnlocatedProperties, CancellationToken cancellationToken)
    {
        // Nullable only during conversion; the completed schema never keeps a
        // geometry-free property or a sentinel/fabricated coordinate.
        if (!await HasColumn(connection, "Properties", "Position", cancellationToken))
            await Execute(connection, "ALTER TABLE `Properties` ADD COLUMN `Position` POINT NULL SRID 4326", cancellationToken);
        if (await HasColumn(connection, "Properties", "Latitude", cancellationToken)
            && await HasColumn(connection, "Properties", "Longitude", cancellationToken))
            await Execute(connection, """
                UPDATE `Properties`
                SET `Position`=ST_GeomFromText(CONCAT('POINT(',`Longitude`,' ',`Latitude`,')'),4326,'axis-order=long-lat')
                WHERE `Position` IS NULL AND `Latitude` BETWEEN -90 AND 90 AND `Longitude` > -180 AND `Longitude` <= 180
                """, cancellationToken);
        var hasPointTable = Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='MatchingPropertyPoints'", cancellationToken)) != 0;
        if (hasPointTable)
            await Execute(connection, """
                UPDATE `Properties` p JOIN `MatchingPropertyPoints` old_point ON old_point.`PropertyId`=p.`Id`
                SET p.`Position`=old_point.`Position` WHERE p.`Position` IS NULL
                """, cancellationToken);
        var missing = Convert.ToInt64(await Scalar(connection,
            "SELECT COUNT(*) FROM `Properties` WHERE `Position` IS NULL OR ST_SRID(`Position`)<>4326 OR ST_IsEmpty(`Position`)", cancellationToken));
        if (missing > 0)
        {
            if (!discardUnlocatedProperties)
                throw new InvalidOperationException("Property position migration requires verified coordinates for every existing property. Repair the unlocated records before retrying; no application data was discarded.");
            await DiscardDisposableApplicationDataAsync(db, connection, cancellationToken);
        }
        var nullable = Convert.ToString(await Scalar(connection,
            "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='Position'", cancellationToken));
        var restrictedSrid = Convert.ToString(await Scalar(connection,
            "SELECT SRS_ID FROM information_schema.ST_GEOMETRY_COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='Position'", cancellationToken));
        if (nullable != "NO" || restrictedSrid != "4326")
        {
            // The optimizer requires an SRID-restricted spatial column; having
            // 4326-valued rows alone does not make its R-tree usable. Rebuilding
            // our owned index also makes retries safe after a partial old schema.
            var indexed = Convert.ToInt32(await Scalar(connection,
                "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND INDEX_NAME='SX_Properties_Position'", cancellationToken)) != 0;
            if (indexed) await Execute(connection, "DROP INDEX `SX_Properties_Position` ON `Properties`", cancellationToken);
            await Execute(connection, "ALTER TABLE `Properties` MODIFY COLUMN `Position` POINT NOT NULL SRID 4326", cancellationToken);
        }
        await EnsureIndex(connection, "Properties", "SX_Properties_Position",
            "CREATE SPATIAL INDEX `SX_Properties_Position` ON `Properties` (`Position`)", cancellationToken);
        if (hasPointTable) await Execute(connection, "DROP TABLE `MatchingPropertyPoints`", cancellationToken);
    }

    private static async Task UpgradePropertyDuplicates(DbConnection connection, CancellationToken ct)
    {
        foreach (var (column, definition) in new[] {
            ("FingerprintVersion", "int NULL"), ("DifferenceHash", "bigint unsigned NULL"),
            ("AverageHash", "bigint unsigned NULL"), ("FingerprintBand0", "smallint unsigned NULL"),
            ("FingerprintBand1", "smallint unsigned NULL"), ("FingerprintBand2", "smallint unsigned NULL"),
            ("FingerprintBand3", "smallint unsigned NULL") })
            await EnsureColumn(connection, "PropertyPhotoAssets", column, definition, ct);
        for (var band = 0; band < 4; band++)
            await EnsureIndex(connection, "PropertyPhotoAssets", $"IX_PropertyPhotoAssets_DuplicateBand{band}",
                $"CREATE INDEX `IX_PropertyPhotoAssets_DuplicateBand{band}` ON `PropertyPhotoAssets` (`FingerprintVersion`,`FingerprintBand{band}`,`PropertyId`)", ct);
        await EnsureIndex(connection, "Properties", "IX_Properties_DuplicateAddress",
            "CREATE INDEX `IX_Properties_DuplicateAddress` ON `Properties` (`StreetId`,`HouseNumber`,`Id`)", ct);
        await Execute(connection, """
            CREATE TABLE IF NOT EXISTS `PropertyDuplicateLinks` (
                `OriginalPropertyId` char(36) COLLATE ascii_general_ci NOT NULL,
                `DuplicatePropertyId` char(36) COLLATE ascii_general_ci NOT NULL,
                `DetectedAt` datetime(6) NOT NULL, `Kind` varchar(20) NOT NULL,
                `EvidenceJson` longtext NOT NULL, `AlgorithmVersion` int NOT NULL,
                PRIMARY KEY (`OriginalPropertyId`,`DuplicatePropertyId`),
                KEY `IX_PropertyDuplicateLinks_DuplicatePropertyId` (`DuplicatePropertyId`),
                CONSTRAINT `CK_PropertyDuplicateLinks_DifferentProperties` CHECK (`OriginalPropertyId` <> `DuplicatePropertyId`),
                CONSTRAINT `FK_PropertyDuplicateLinks_Properties_OriginalPropertyId` FOREIGN KEY (`OriginalPropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_PropertyDuplicateLinks_Properties_DuplicatePropertyId` FOREIGN KEY (`DuplicatePropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT
            ) CHARACTER SET=utf8mb4
            """, ct);
        await Execute(connection, """
            CREATE TABLE IF NOT EXISTS `PropertyParameterEdits` (
                `Id` char(36) COLLATE ascii_general_ci NOT NULL PRIMARY KEY,
                `PropertyId` char(36) COLLATE ascii_general_ci NOT NULL,
                `ChangedAt` datetime(6) NOT NULL,
                KEY `IX_PropertyParameterEdits_PropertyId_ChangedAt` (`PropertyId`,`ChangedAt`),
                CONSTRAINT `FK_PropertyParameterEdits_Properties_PropertyId` FOREIGN KEY (`PropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT
            ) CHARACTER SET=utf8mb4
            """, ct);
        await Execute(connection, "CREATE TABLE IF NOT EXISTS `PropertyDuplicateMutex` (`Id` int NOT NULL PRIMARY KEY) ENGINE=InnoDB", ct);
        await Execute(connection, "INSERT IGNORE INTO `PropertyDuplicateMutex` (`Id`) VALUES (1)", ct);
        await Execute(connection, """
            CREATE TABLE IF NOT EXISTS `PropertyDuplicateBackfill` (
                `Id` int NOT NULL PRIMARY KEY, `AlgorithmVersion` int NOT NULL,
                `LastPropertyId` varchar(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                `CompletedAt` datetime(6) NULL
            ) ENGINE=InnoDB
            """, ct);
        await Execute(connection, "INSERT IGNORE INTO `__OtthonraSchemaVersions` (`Version`,`AppliedAt`) VALUES (@version,UTC_TIMESTAMP(6))", ct,
            ("version", PropertyDuplicatesVersion));
    }

    private static async Task BackfillPublicKeys(DbConnection connection, string table, string kind, CancellationToken cancellationToken)
    {
        // Both identifiers are fixed internal call sites, never request data.
        while (true)
        {
            await using var command = Command(connection,
                $"UPDATE `{table}` SET `PublicListingKey` = CONCAT(@kind, '-', LOWER(SHA2(CONCAT('otthonra:landing-source:v1:', @kind, ':', LOWER(REPLACE(`Id`, '-', ''))), 256))) WHERE `PublicListingKey` IS NULL OR `PublicListingKey` = '' LIMIT 500", ("kind", kind));
            if (await command.ExecuteNonQueryAsync(cancellationToken) == 0) return;
        }
    }

    private static async Task EnsureActivityStatistics(DbConnection connection, CancellationToken cancellationToken)
    {
        await Execute(connection, """
            CREATE TABLE IF NOT EXISTS `SearchImpressions` (
                `Id` char(36) COLLATE ascii_general_ci NOT NULL,
                `SearchRequestId` char(36) COLLATE ascii_general_ci NOT NULL,
                `ViewerUserId` char(36) COLLATE ascii_general_ci NOT NULL,
                `PropertyId` char(36) COLLATE ascii_general_ci NOT NULL,
                `CreatedAt` datetime(6) NOT NULL,
                CONSTRAINT `PK_SearchImpressions` PRIMARY KEY (`Id`),
                UNIQUE KEY `IX_SearchImpressions_SearchRequestId_ViewerUserId` (`SearchRequestId`,`ViewerUserId`),
                KEY `IX_SearchImpressions_PropertyId` (`PropertyId`),
                KEY `IX_SearchImpressions_ViewerUserId` (`ViewerUserId`),
                CONSTRAINT `FK_SearchImpressions_SearchRequests_SearchRequestId` FOREIGN KEY (`SearchRequestId`) REFERENCES `SearchRequests` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_SearchImpressions_Properties_PropertyId` FOREIGN KEY (`PropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_SearchImpressions_Users_ViewerUserId` FOREIGN KEY (`ViewerUserId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT
            ) CHARACTER SET=utf8mb4
            """, cancellationToken);
        await EnsureIndex(connection, "Decisions", "IX_Decisions_SearchStats",
            "CREATE INDEX `IX_Decisions_SearchStats` ON `Decisions` (`SearchRequestId`,`ActorKind`,`Liked`,`ActorUserId`,`PropertyId`)", cancellationToken);
    }

    private static async Task EnsureSellerFeedbackTables(DbConnection connection, CancellationToken cancellationToken)
    {
        await Execute(connection, """
            CREATE TABLE IF NOT EXISTS `PropertyImpressions` (
                `Id` char(36) COLLATE ascii_general_ci NOT NULL,
                `PropertyId` char(36) COLLATE ascii_general_ci NOT NULL,
                `ViewerUserId` char(36) COLLATE ascii_general_ci NOT NULL,
                `SearchRequestId` char(36) COLLATE ascii_general_ci NOT NULL,
                `CreatedAt` datetime(6) NOT NULL,
                CONSTRAINT `PK_PropertyImpressions` PRIMARY KEY (`Id`),
                UNIQUE KEY `IX_PropertyImpressions_PropertyId_ViewerUserId` (`PropertyId`, `ViewerUserId`),
                KEY `IX_PropertyImpressions_ViewerUserId` (`ViewerUserId`),
                KEY `IX_PropertyImpressions_SearchRequestId` (`SearchRequestId`),
                CONSTRAINT `FK_PropertyImpressions_Properties_PropertyId` FOREIGN KEY (`PropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_PropertyImpressions_Users_ViewerUserId` FOREIGN KEY (`ViewerUserId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_PropertyImpressions_SearchRequests_SearchRequestId` FOREIGN KEY (`SearchRequestId`) REFERENCES `SearchRequests` (`Id`) ON DELETE RESTRICT
            ) CHARACTER SET=utf8mb4
            """, cancellationToken);
        await Execute(connection, """
            CREATE TABLE IF NOT EXISTS `FeedbackPackages` (
                `Id` char(36) COLLATE ascii_general_ci NOT NULL,
                `PropertyId` char(36) COLLATE ascii_general_ci NOT NULL,
                `OwnerId` char(36) COLLATE ascii_general_ci NOT NULL,
                `RequestId` char(36) COLLATE ascii_general_ci NOT NULL,
                `Size` int NOT NULL,
                `ReceivedCount` int NOT NULL DEFAULT 0,
                `Enabled` tinyint(1) NOT NULL,
                `CreatedAt` datetime(6) NOT NULL,
                `ExpiresAt` datetime(6) NOT NULL,
                `RefundedAt` datetime(6) NULL,
                `RefundedCredits` int NOT NULL DEFAULT 0,
                CONSTRAINT `PK_FeedbackPackages` PRIMARY KEY (`Id`),
                CONSTRAINT `CK_FeedbackPackages_Size` CHECK (`Size` IN (10, 20, 50)),
                CONSTRAINT `CK_FeedbackPackages_Counts` CHECK (`ReceivedCount` >= 0 AND `ReceivedCount` <= `Size` AND `RefundedCredits` >= 0 AND `RefundedCredits` <= `Size`),
                UNIQUE KEY `IX_FeedbackPackages_OwnerId_RequestId` (`OwnerId`, `RequestId`),
                KEY `IX_FeedbackPackages_PropertyId_ExpiresAt` (`PropertyId`, `ExpiresAt`),
                KEY `IX_FeedbackPackages_OwnerId_ExpiresAt` (`OwnerId`, `ExpiresAt`),
                KEY `IX_FeedbackPackages_RefundedAt_ExpiresAt` (`RefundedAt`, `ExpiresAt`),
                CONSTRAINT `FK_FeedbackPackages_Properties_PropertyId` FOREIGN KEY (`PropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_FeedbackPackages_Users_OwnerId` FOREIGN KEY (`OwnerId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT
            ) CHARACTER SET=utf8mb4
            """, cancellationToken);
        await Execute(connection, """
            CREATE TABLE IF NOT EXISTS `FeedbackInvitations` (
                `Id` char(36) COLLATE ascii_general_ci NOT NULL,
                `PackageId` char(36) COLLATE ascii_general_ci NOT NULL,
                `PropertyId` char(36) COLLATE ascii_general_ci NOT NULL,
                `DecisionId` char(36) COLLATE ascii_general_ci NOT NULL,
                `BuyerId` char(36) COLLATE ascii_general_ci NOT NULL,
                `CreatedAt` datetime(6) NOT NULL,
                `ExpiresAt` datetime(6) NOT NULL,
                `AnsweredAt` datetime(6) NULL,
                `Reason` varchar(255) NULL,
                CONSTRAINT `PK_FeedbackInvitations` PRIMARY KEY (`Id`),
                UNIQUE KEY `IX_FeedbackInvitations_DecisionId` (`DecisionId`),
                UNIQUE KEY `IX_FeedbackInvitations_PackageId_BuyerId` (`PackageId`, `BuyerId`),
                KEY `IX_FeedbackInvitations_PropertyId` (`PropertyId`),
                KEY `IX_FeedbackInvitations_BuyerId_AnsweredAt_ExpiresAt` (`BuyerId`, `AnsweredAt`, `ExpiresAt`),
                KEY `IX_FeedbackInvitations_PackageId_AnsweredAt_ExpiresAt` (`PackageId`, `AnsweredAt`, `ExpiresAt`),
                KEY `IX_FeedbackInvitations_PackageId_Reason` (`PackageId`, `Reason`),
                CONSTRAINT `FK_FeedbackInvitations_FeedbackPackages_PackageId` FOREIGN KEY (`PackageId`) REFERENCES `FeedbackPackages` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_FeedbackInvitations_Properties_PropertyId` FOREIGN KEY (`PropertyId`) REFERENCES `Properties` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_FeedbackInvitations_Users_BuyerId` FOREIGN KEY (`BuyerId`) REFERENCES `Users` (`Id`) ON DELETE RESTRICT,
                CONSTRAINT `FK_FeedbackInvitations_Decisions_DecisionId` FOREIGN KEY (`DecisionId`) REFERENCES `Decisions` (`Id`) ON DELETE RESTRICT
            ) CHARACTER SET=utf8mb4
            """, cancellationToken);
        await EnsureIndex(connection, "FeedbackInvitations", "IX_FeedbackInvitations_PackageId_BuyerId",
            "CREATE UNIQUE INDEX `IX_FeedbackInvitations_PackageId_BuyerId` ON `FeedbackInvitations` (`PackageId`, `BuyerId`)", cancellationToken);
        await EnsureIndex(connection, "CreditEntries", "IX_CreditEntries_FeedbackPackageId",
            "CREATE UNIQUE INDEX `IX_CreditEntries_FeedbackPackageId` ON `CreditEntries` (`FeedbackPackageId`)", cancellationToken);
        await EnsureIndex(connection, "CreditEntries", "IX_CreditEntries_RefundedFeedbackPackageId",
            "CREATE UNIQUE INDEX `IX_CreditEntries_RefundedFeedbackPackageId` ON `CreditEntries` (`RefundedFeedbackPackageId`)", cancellationToken);
        await EnsureForeignKey(connection, "CreditEntries", "FK_CreditEntries_FeedbackPackages_FeedbackPackageId",
            "ALTER TABLE `CreditEntries` ADD CONSTRAINT `FK_CreditEntries_FeedbackPackages_FeedbackPackageId` FOREIGN KEY (`FeedbackPackageId`) REFERENCES `FeedbackPackages` (`Id`) ON DELETE RESTRICT", cancellationToken);
        await EnsureForeignKey(connection, "CreditEntries", "FK_CreditEntries_FeedbackPackages_RefundedFeedbackPackageId",
            "ALTER TABLE `CreditEntries` ADD CONSTRAINT `FK_CreditEntries_FeedbackPackages_RefundedFeedbackPackageId` FOREIGN KEY (`RefundedFeedbackPackageId`) REFERENCES `FeedbackPackages` (`Id`) ON DELETE RESTRICT", cancellationToken);
        await EnsureIndex(connection, "Decisions", "IX_Decisions_PropertyStats",
            "CREATE INDEX `IX_Decisions_PropertyStats` ON `Decisions` (`PropertyId`, `ActorKind`, `Liked`, `ActorUserId`, `SearchRequestId`)", cancellationToken);
    }

    private static async Task EnsureColumn(DbConnection connection, string table, string column, string definition, CancellationToken cancellationToken)
    {
        var exists = Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @table AND COLUMN_NAME = @column",
            cancellationToken, ("table", table), ("column", column))) > 0;
        if (!exists) await Execute(connection, $"ALTER TABLE `{table}` ADD COLUMN `{column}` {definition}", cancellationToken);
    }

    private static async Task EnsureForeignKey(DbConnection connection, string table, string name, string sql, CancellationToken cancellationToken)
    {
        var exists = Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = @table AND CONSTRAINT_NAME = @name AND CONSTRAINT_TYPE = 'FOREIGN KEY'",
            cancellationToken, ("table", table), ("name", name))) > 0;
        if (!exists) await Execute(connection, sql, cancellationToken);
    }

    private static async Task EnsureIndex(DbConnection connection, string table, string index, string sql, CancellationToken cancellationToken)
    {
        var exists = Convert.ToInt32(await Scalar(connection,
            "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @table AND INDEX_NAME = @index",
            cancellationToken, ("table", table), ("index", index))) > 0;
        if (!exists) await Execute(connection, sql, cancellationToken);
    }

    private static DbCommand Command(DbConnection connection, string sql, params (string Name, string Value)[] parameters)
    {
        var command = connection.CreateCommand(); command.CommandText = sql; command.CommandTimeout = 40;
        foreach (var (name, value) in parameters)
        {
            var parameter = command.CreateParameter(); parameter.ParameterName = "@" + name; parameter.Value = value; command.Parameters.Add(parameter);
        }
        return command;
    }
    private static async Task<object?> Scalar(DbConnection connection, string sql, CancellationToken cancellationToken, params (string Name, string Value)[] parameters)
    {
        await using var command = Command(connection, sql, parameters);
        return await command.ExecuteScalarAsync(cancellationToken);
    }
    private static async Task Execute(DbConnection connection, string sql, CancellationToken cancellationToken, params (string Name, string Value)[] parameters)
    {
        await using var command = Command(connection, sql, parameters);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
