-- Exercise the additive email upgrade; never grant legacy users implicit verification.
DROP TABLE `EmailOutbox`;
DROP TABLE `EmailTokens`;
DROP TABLE `EmailDeliveryStates`;
ALTER TABLE `Users` DROP COLUMN `EmailVerifiedAt`, DROP COLUMN `AuthVersion`, DROP COLUMN `EmailContactRequests`,
  DROP COLUMN `EmailMatches`, DROP COLUMN `EmailMessages`, DROP COLUMN `EmailDiscovery`, DROP COLUMN `EmailAccountActivity`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20270107-ses-transactional-email';
-- Exercise the additive listing publication upgrade without losing ordinary rows.
ALTER TABLE `Properties` DROP COLUMN `Paused`;
ALTER TABLE `SearchRequests` DROP COLUMN `Paused`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20270106-paused-listings';
-- CI ONLY: simulate initial-release business fields with the earlier scalar
-- coordinate representation in the disposable otthonra_ci database. Every real
-- point and canonical location selection is preserved so the upgrade can enforce
-- the new required spatial column and relation-only membership storage.
-- No application deployment executes this file.
-- mysql's stdin client can inherit a non-UTF-8 locale in CI. Decode Hungarian
-- literals explicitly, otherwise the title predicate below silently matches no rows.
SET NAMES utf8mb4;
-- Keep one nonempty legacy credit-order receipt to verify the additive payment
-- upgrade retains its identity/value and defaults its new purpose correctly.
INSERT INTO `PaymentOrders` (`Id`,`UserId`,`Purpose`,`Credits`,`AmountMinor`,`Currency`,`Status`,`CreatedAt`)
  SELECT '00000000-0000-4000-8000-000000000136',`Id`,'credits',20,500000,'huf','pending',UTC_TIMESTAMP(6)
  FROM `Users` ORDER BY `Id` LIMIT 1;
-- Remove only the new feature, child/FK first; the initial-release-shaped
-- fixture must actually exercise rebuilding these columns and its new table.
ALTER TABLE `PaymentOrders` DROP FOREIGN KEY `FK_PaymentOrders_PhotoPurchases_PhotoPurchaseId`;
ALTER TABLE `PaymentOrders` DROP INDEX `IXPaymentOrdersPhotoPurchaseId`, DROP COLUMN `PhotoPurchaseId`, DROP COLUMN `Purpose`, DROP COLUMN `CheckoutUrl`;
DROP TABLE `PhotoPurchases`;
ALTER TABLE `Users` DROP COLUMN `PhotoWalletEnabled`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20270105-photo-purchase-activation';
ALTER TABLE `Properties` DROP CHECK `CK_Properties_CommercialAttributes`;
ALTER TABLE `SearchRequests` DROP CHECK `CK_SearchRequests_CommercialAttributes`;
ALTER TABLE `Properties` DROP COLUMN `CommercialType`;
ALTER TABLE `SearchRequests` DROP COLUMN `CommercialTypesJson`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20261227-commercial-property-profiles';
ALTER TABLE `Properties` DROP CHECK `CK_Properties_LandAttributes`;
ALTER TABLE `SearchRequests` DROP CHECK `CK_SearchRequests_LandAttributes`;
ALTER TABLE `Properties` DROP COLUMN `LandType`, DROP COLUMN `LandPosition`, DROP COLUMN `LandZone`,
  DROP COLUMN `MaxBuildability`, DROP COLUMN `MaxBuildingHeight`, DROP COLUMN `LandElectricity`,
  DROP COLUMN `LandWater`, DROP COLUMN `LandGas`, DROP COLUMN `LandSewer`;
ALTER TABLE `SearchRequests` DROP COLUMN `LandTypesJson`, DROP COLUMN `LandPositionsJson`, DROP COLUMN `LandZonesJson`,
  DROP COLUMN `MinBuildability`, DROP COLUMN `MinBuildingHeight`, DROP COLUMN `LandElectricityOptionsJson`,
  DROP COLUMN `LandWaterOptionsJson`, DROP COLUMN `LandGasOptionsJson`, DROP COLUMN `LandSewerOptionsJson`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20261226-land-property-profiles';
ALTER TABLE `SearchRequests` DROP CHECK `CK_SearchRequests_WholeRoomBounds`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20261221-whole-search-room-bounds';
-- Restore an old fractional criterion. Disposable demo initialization must
-- round it up once without changing the home's half-room composition.
UPDATE `SearchRequests` SET `MinRooms`=2.5 WHERE `Title`='Smoke keresés';
DROP TABLE IF EXISTS `PropertyDuplicateLinks`;
DROP TABLE IF EXISTS `PropertyParameterEdits`;
DROP TABLE IF EXISTS `PropertyDuplicateBackfill`;
DROP TABLE IF EXISTS `PropertyDuplicateMutex`;
ALTER TABLE `Properties` DROP INDEX `IX_Properties_DuplicateAddress`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20261218-private-property-duplicates-and-edit-limit';
DROP TABLE IF EXISTS `PropertyPhotoAssets`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20270108-direct-r2-photo-uploads';
DROP TABLE IF EXISTS `PhotoRenewalReceipts`;
DROP TABLE IF EXISTS `__PropertyPhotoGarbage`;
ALTER TABLE `Properties` DROP INDEX `IX_Properties_PhotoWorkAt_Id`, DROP INDEX `IX_Properties_OwnerId_PhotoWorkAt_Id`, DROP COLUMN `PhotoSlotsJson`, DROP COLUMN `PhotoWorkAt`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20261214-r2-property-images';
-- Remove the current mandatory-attribute checks before restoring the old optional schema.
ALTER TABLE `Properties` DROP CHECK `CK_Properties_RequiredCondition`, DROP CHECK `CK_Properties_FloorMetadata`;
-- Reproduce the former residential-shaped land records, retaining IDs,
-- geography and relationships for the land-only deployment backfill.
UPDATE `Properties` SET `Rooms`=2.5,`WholeRooms`=2,`HalfRooms`=1,`Condition`='Jó',`Building`='Tégla',
  `Floor`=3,`BuildingFloors`=5,`Balcony`=1,`Elevator`=1 WHERE `Type`='Telek';
UPDATE `SearchRequests` SET `MinRooms`=2.5,`MaxRooms`=5.5,`Balcony`=1,`Elevator`=1,`MoveIn`='Azonnal' WHERE `Type`='Telek';
-- Prior commercial records carried housing room fields; normalize only those
-- obsolete values while retaining their optional floors and immutable history.
UPDATE `Properties` SET `Rooms`=2.5,`WholeRooms`=2,`HalfRooms`=1 WHERE `Type`='Üzlethelyiség';
UPDATE `SearchRequests` SET `MinRooms`=2.5,`MaxRooms`=5.5 WHERE `Type`='Üzlethelyiség';
-- Reproduce the initial release's genuinely unspecified seller metadata on one
-- known row, keeping its ID, relationships, position and creation receipt.
UPDATE `Properties` SET `Condition`='', `Floor`=NULL WHERE `Title`='Smoke lakás';
-- Restore the former full-name storage only in this disposable CI fixture.
-- The upgrade must split it again before dropping the legacy column.
ALTER TABLE `Users` ADD COLUMN `Name` varchar(255) NOT NULL DEFAULT '';
UPDATE `Users` SET `Name`=TRIM(CONCAT_WS(' ',NULLIF(`LastName`,''),`FirstName`));
ALTER TABLE `Users` DROP COLUMN `FirstName`, DROP COLUMN `LastName`;
-- Restore the old duplicated label only in this stopped disposable fixture.
-- Its deliberately stale value must disappear with the deployment-only drop.
ALTER TABLE `Properties` ADD COLUMN `Neighborhood` varchar(255) NOT NULL DEFAULT 'Nagyerdő környéke';
ALTER TABLE `Properties`
  ADD COLUMN `Latitude` DOUBLE NULL,
  ADD COLUMN `Longitude` DOUBLE NULL;
UPDATE `Properties` SET `Latitude`=ST_Latitude(`Position`), `Longitude`=ST_Longitude(`Position`);
ALTER TABLE `Properties` DROP INDEX `SX_Properties_Position`, DROP COLUMN `Position`;
DROP TABLE IF EXISTS `MatchingPropertyPoints`;
DROP TABLE IF EXISTS `MatchingLocationMembers`;
DROP TABLE IF EXISTS `MatchingLocationAreas`;
DROP TABLE IF EXISTS `__OtthonraMatchingGeography`;
DROP TABLE IF EXISTS `__OtthonraNeighborhoodDataset`;
DROP TABLE IF EXISTS `__OtthonraNeighborhoodMembership`;
SET SESSION group_concat_max_len=1048576;
ALTER TABLE `SearchRequests` ADD COLUMN `LocationIdsJson` LONGTEXT NULL;
UPDATE `SearchRequests` s SET `LocationIdsJson`=(
  SELECT CONCAT('[',GROUP_CONCAT(JSON_QUOTE(l.`LocationId`) ORDER BY l.`SortOrder` SEPARATOR ','),']')
  FROM `SearchLocations` l WHERE l.`SearchRequestId`=s.`Id`);
ALTER TABLE `Properties` ADD COLUMN `NeighborhoodIdsJson` LONGTEXT NULL;
UPDATE `Properties` p SET `NeighborhoodIdsJson`=COALESCE((
  SELECT JSON_ARRAYAGG(n.`NeighborhoodId`) FROM `PropertyNeighborhoods` n WHERE n.`PropertyId`=p.`Id`),'[]');
DROP TABLE IF EXISTS `SearchLocations`;
DROP TABLE IF EXISTS `PropertyNeighborhoods`;
ALTER TABLE `Properties` DROP INDEX `IX_Properties_PublicListingKey`;
ALTER TABLE `SearchRequests` DROP INDEX `IX_SearchRequests_PublicListingKey`;
ALTER TABLE `Properties` DROP INDEX `IX_Properties_Archived_Type_LocationId`, DROP INDEX `IX_Properties_Archived_Type_City`, DROP INDEX `IX_Properties_Archived_Type_StreetId`;
ALTER TABLE `SearchRequests` DROP INDEX `IX_SearchRequests_Archived_Type_City`;
-- The current composite index also supports the search foreign key. Restore
-- a legacy-style supporting index before removing the new recommendation one.
ALTER TABLE `Decisions`
  ADD INDEX `IX_Decisions_SearchRequestId_UpgradeFixture` (`SearchRequestId`),
  DROP INDEX `IX_Decisions_SearchRequestId_ActorKind_PropertyId`;
DROP TABLE IF EXISTS `UserNotifications`;
DROP TABLE IF EXISTS `__OtthonraNotificationBackfills`;
DROP TABLE IF EXISTS `FeedbackInvitations`;
DROP TABLE IF EXISTS `PropertyImpressions`;
ALTER TABLE `CreditEntries`
  DROP FOREIGN KEY `FK_CreditEntries_FeedbackPackages_FeedbackPackageId`,
  DROP FOREIGN KEY `FK_CreditEntries_FeedbackPackages_RefundedFeedbackPackageId`,
  DROP INDEX `IX_CreditEntries_FeedbackPackageId`,
  DROP INDEX `IX_CreditEntries_RefundedFeedbackPackageId`,
  DROP COLUMN `FeedbackPackageId`, DROP COLUMN `RefundedFeedbackPackageId`;
DROP TABLE IF EXISTS `FeedbackPackages`;
ALTER TABLE `Users` DROP COLUMN `FeedbackPassCounter`;
ALTER TABLE `Decisions` DROP INDEX `IX_Decisions_PropertyStats`;
DROP TABLE IF EXISTS `UserReports`;
ALTER TABLE `CreditEntries` DROP FOREIGN KEY `FK_CreditEntries_Decisions_RefundedDecisionId`, DROP INDEX `IX_CreditEntries_RefundedDecisionId`, DROP COLUMN `RefundedDecisionId`;
ALTER TABLE `Decisions` DROP INDEX `IX_Decisions_Liked_RefundedAt_CreatedAt`, DROP COLUMN `RefundedAt`;
ALTER TABLE `Users` DROP COLUMN `AccountType`;
ALTER TABLE `Messages` DROP INDEX `IX_Messages_MatchId_ReadAt_SenderId`, DROP COLUMN `ReadAt`;
-- Fresh EF schemas use the seen-state composite index to support this FK.
-- Retain a legacy-style supporting index before removing that new index.
ALTER TABLE `Matches`
  ADD INDEX `IX_Matches_SearchRequestId_UpgradeFixture` (`SearchRequestId`),
  DROP INDEX `IX_Matches_PropertyId_SellerSeenAt`, DROP INDEX `IX_Matches_SearchRequestId_BuyerSeenAt`,
  DROP COLUMN `SellerSeenAt`, DROP COLUMN `BuyerSeenAt`;
ALTER TABLE `Properties` DROP INDEX `IX_Properties_OwnerId_CreationRequestId`,
  DROP COLUMN `CreationRequestId`, DROP COLUMN `CreationRequestHash`, DROP COLUMN `CreationRequestHashVersion`;
ALTER TABLE `SearchRequests` DROP INDEX `IX_SearchRequests_OwnerId_CreationRequestId`,
  DROP COLUMN `CreationRequestId`, DROP COLUMN `CreationRequestHash`;
ALTER TABLE `Properties` DROP CHECK `CK_Properties_RequiredStreet`;
ALTER TABLE `Properties` DROP COLUMN `NoPostalAddress`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20261226-land-map-location';
ALTER TABLE `Properties` DROP CHECK `CK_Properties_ConstructionYear`;
DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20261221-construction-year-and-lift-floors';
ALTER TABLE `Properties`
  DROP COLUMN `StreetId`, DROP COLUMN `HouseNumber`, DROP COLUMN `PostalCode`,
  DROP COLUMN `GeocodedAt`,
  DROP COLUMN `GeocodingProvider`, DROP COLUMN `GeocodingPlaceId`,
  DROP COLUMN `GeocodingQuality`, DROP COLUMN `GeocodingAddressKey`,
  DROP COLUMN `LocationId`, DROP COLUMN `LotArea`,
  DROP COLUMN `ConstructionYear`, DROP COLUMN `ConstructionYearExact`, DROP COLUMN `View`, DROP COLUMN `CeilingHeight`,
  DROP COLUMN `HeatingType`, DROP COLUMN `Insulated`, DROP COLUMN `EnergyRating`,
  DROP COLUMN `AirConditioning`, DROP COLUMN `SolarPanels`, DROP COLUMN `ParkingType`,
  DROP COLUMN `WholeRooms`, DROP COLUMN `HalfRooms`,
  DROP COLUMN `ParkingTypesJson`,
  DROP COLUMN `BuildingFloors`, DROP COLUMN `PrivateGarden`,
  DROP COLUMN `FloorIsUpperRange`, DROP COLUMN `PublicListingKey`,
  DROP COLUMN `HideStreet`, DROP COLUMN `HideHouseNumber`, DROP COLUMN `IsAttic`, DROP COLUMN `EnergyRatingScheme`;
ALTER TABLE `Properties` MODIFY COLUMN `Floor` int NULL;
-- Only this disposable fixture collapses NULL to 0 to reproduce the old
-- mandatory boolean column. The application upgrade preserves existing values.
UPDATE `Properties` SET `Balcony` = 0 WHERE `Balcony` IS NULL;
ALTER TABLE `Properties` MODIFY COLUMN `Balcony` tinyint(1) NOT NULL;
ALTER TABLE `SearchRequests`
  DROP COLUMN `ConditionsJson`, DROP COLUMN `BuildingsJson`,
  DROP COLUMN `ConstructionAgesJson`, DROP COLUMN `ViewsJson`, DROP COLUMN `CeilingHeight`, DROP COLUMN `FloorsJson`,
  DROP COLUMN `HeatingTypesJson`, DROP COLUMN `ExcludeTopFloor`, DROP COLUMN `ExcludeGroundFloorAndBelow`,
  DROP COLUMN `AirConditioning`, DROP COLUMN `PrivateGarden`,
  DROP COLUMN `PublicListingKey`, DROP COLUMN `HigherFloorWithElevator`, DROP COLUMN `AtticPreference`, DROP COLUMN `MinEnergyRating`, DROP COLUMN `PublicMaxPrice`;
DELETE FROM `__OtthonraSchemaVersions`
  WHERE `Version` IN ('20261102-locations-and-lot-area', '20261105-property-attributes', '20261106-seller-form-details', '20261107-account-types-and-reports', '20261107-interactions-and-report-reasons', '20261108-public-landing-and-like-refunds', '20261110-ranked-recommendation-indexes', '20261110-seller-feedback-and-insights', '20261111-continuous-seller-feedback', '20261116-neighborhood-address-search', '20261118-postal-street-search', '20261118-idempotent-entity-creation', '20261119-account-activity-notifications', '20261123-floor-and-garden-amenities', '20261124-raised-and-upper-floor-range', '20261124-public-listings-and-energy', '20261124-search-public-budget', '20261126-binary-canonical-location-keys', '20261129-single-source-location-storage', '20261130-derived-neighborhood-names', '20261204-required-property-attributes', '20261212-conversation-message-read-state', '20261212-profile-activity-and-match-views');

DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20261214-expiring-photo-slots';

DELETE FROM `__OtthonraSchemaVersions` WHERE `Version`='20261217-required-catalogue-street';
