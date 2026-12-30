import {verifyEmailSession} from './smoke-email.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';

// CI downgrades business fields and converts Position into the previous scalar coordinates, then starts the API.
// This probe verifies that startup upgrades preserve real, related rows.
const base=(process.argv[2]||'http://localhost:5080').replace(/\/$/,'')+'/api';
const fixture=JSON.parse(await readFile(resolve(process.env.OTTHONRA_UPGRADE_FIXTURE||'.local/schema-upgrade-fixture.json'),'utf8'));
async function get(path,token){
 const response=await fetch(base+path,{signal:AbortSignal.timeout(10000),headers:token?{Authorization:`Bearer ${token}`} : {}});
 assert.equal(response.status,200,`GET ${path} failed after the schema upgrade`);
 return response.json();
}
function canonicalNeighborhoods(property){
 assert.deepEqual(property.neighborhoodIds,property.neighborhoods.map(area=>area.id));
 assert.equal(property.neighborhood,property.neighborhoods.map(area=>area.name).join(', '),'Upgraded labels must derive from canonical memberships after the old scalar column is removed');
 assert.ok(property.neighborhoods.every(area=>area.city===property.city));
 assert.equal(property.neighborhood.includes('Nagyerdő környéke'),false,'The stale pre-upgrade scalar label must not survive');
}
for(const name of ['buyerToken','sellerToken']){
 const status=await fetch(base+'/auth/verification-status',{headers:{Authorization:`Bearer ${fixture[name]}`}});
 assert.equal(status.status,200);const state=await status.json();
 if(state.verificationRequired)fixture[name]=(await verifyEmailSession(base,{accessToken:fixture[name],verificationRequired:true},{resend:true})).accessToken;
}
const [buyer,seller,buyerEntities,sellerEntities,matches,sellerMatches,ledger]=await Promise.all([
 get('/me',fixture.buyerToken),get('/me',fixture.sellerToken),
 get('/me/entities',fixture.buyerToken),get('/me/entities',fixture.sellerToken),
 get('/matches',fixture.buyerToken),get('/matches',fixture.sellerToken),get('/credits/ledger',fixture.sellerToken)
]);
assert.equal(buyer.id,fixture.buyerId);assert.equal(seller.id,fixture.sellerId);
for(const [profile,legacyName]of [[buyer,'Buyer'],[seller,'Seller']]){
 assert.equal(profile.firstName,legacyName,'The native MySQL upgrade must migrate the original given name for the unchanged CHAR(36) user ID');
 assert.equal(profile.lastName,'','A legacy single-part name must not gain an invented surname');
 assert.equal(profile.name,legacyName,'The computed own display name must survive migration and repeated initialization');
}
assert.equal(buyer.accountType,'private','An existing account defaults to private without changing other profile data');
assert.equal(seller.accountType,'private');
assert.deepEqual(buyerEntities.reportedOwnerIds,[],'A pre-reporting account has no reported owners');
assert.deepEqual(sellerEntities.reportedOwnerIds,[]);
assert.equal(buyer.credits,fixture.expectedBuyerCredits);
assert.equal(seller.credits,fixture.expectedCredits);
assert.deepEqual(ledger,fixture.sellerLedger);
assert.deepEqual(sellerEntities.properties.map(item=>item.id).sort(),fixture.propertyIds);
assert.deepEqual(buyerEntities.searchRequests.map(item=>item.id).sort(),fixture.searchIds);
for(const current of buyerEntities.searchRequests)assert.deepEqual(current.locationIds,fixture.searchLocations[current.id],'Legacy JSON must migrate every selection and its user-defined order into the normalized relation');
const property=sellerEntities.properties.find(item=>item.id===fixture.propertyId);
assert.ok(property);assert.equal(property.ownerAccountType,'private');assert.equal(property.city,'Budapest');assert.equal(property.district,'XIII.');
assert.equal(property.locationId,'district:Budapest:13');assert.equal(property.location.id,'district:Budapest:13');
assert.equal(property.address,property.addressDetails.street+' 1');assert.match(property.addressDetails.streetId,/^street:[a-f0-9]{24}$/);assert.equal(property.lotArea,null);
assert.equal(property.condition,'Átlagos','The disposable legacy row with an unspecified condition must be completed before the new SQL check');
assert.equal(property.floor,0);assert.equal(property.buildingFloors,0,'The opted-in TEST repair must complete the original unknown floor without deleting related business rows');
assert.equal(property.hideStreet,true);assert.equal(property.hideHouseNumber,true);
assert.equal(property.isAttic,null);assert.equal(property.energyRatingScheme,'');
const publicKey='property-'+createHash('sha256').update('otthonra:landing-source:v1:property:'+property.id.replaceAll('-','').toLowerCase()).digest('hex');
const publicDetail=await get('/public/listings/property/'+publicKey);
assert.equal(publicDetail.ownerFirstName,seller.firstName,'The public listing must use the migrated canonical given name');
canonicalNeighborhoods(publicDetail.listing);
assert.equal(publicDetail.sourceKey,publicKey,'A repeated schema upgrade must backfill the existing stable public URL');
assert.equal(publicDetail.listing.address,'');assert.equal(publicDetail.listing.street,'');assert.equal(publicDetail.listing.houseNumber,'');
assert.equal(Object.hasOwn(publicDetail.listing,'addressDetails'),false);
for(const current of sellerEntities.properties){
 canonicalNeighborhoods(current);
 const original=fixture.propertyLocations[current.id];assert.ok(original,'The upgrade must retain every recorded property');
 assert.ok(Math.abs(current.addressDetails.latitude-original.latitude)<1e-10,'Migrating scalar latitude into the spatial point must retain the correct axis');
 assert.ok(Math.abs(current.addressDetails.longitude-original.longitude)<1e-10,'Migrating scalar longitude into the spatial point must retain the correct axis');
 assert.equal(current.addressDetails.geocodingStatus,'located');
 assert.deepEqual([...current.neighborhoodIds].sort(),[...original.neighborhoodIds].sort(),'Membership must be reconstructed from the unchanged point and canonical boundaries');
}
for(const field of ['constructionAge','view','ceilingHeight','heatingType','energyRating','parkingType'])assert.equal(property[field],'',`Old property must have unset ${field}`);
for(const field of ['insulated','airConditioning','solarPanels'])assert.equal(property[field],null,`Old property must retain unknown ${field}`);
assert.equal(property.rooms,3,'The original weighted room total must survive the schema upgrade');
assert.equal(property.wholeRooms,3,'A legacy three-room property derives three whole rooms');
assert.equal(property.halfRooms,0,'A legacy integer room total derives no half rooms');
assert.equal(Object.hasOwn(property,'secondaryHeatingType'),false,'Retired heating metadata must not return in the upgraded schema');
for(const oldProperty of sellerEntities.properties) {
 assert.equal(oldProperty.ownerAccountType,'private');
 if(oldProperty.type==='Telek'){
  assert.equal(oldProperty.rooms,0);assert.equal(oldProperty.wholeRooms,null);assert.equal(oldProperty.halfRooms,null);assert.equal(oldProperty.lotArea,null);
  assert.equal(oldProperty.condition,'');assert.equal(oldProperty.building,'');assert.equal(oldProperty.floor,null);assert.equal(oldProperty.buildingFloors,null);
  assert.equal(oldProperty.balcony,null);assert.equal(oldProperty.elevator,false);assert.equal(oldProperty.constructionYear,null);
  for(const field of ['landType','landPosition','landZone','landElectricity','landWater','landGas','landSewer'])assert.equal(oldProperty[field],'');
  assert.equal(oldProperty.maxBuildability,null);assert.equal(oldProperty.maxBuildingHeight,null);
  continue;
 }
 assert.ok(['Felújítandó','Átlagos','Jó','Új/felújított'].includes(oldProperty.condition),'The old-schema upgrade must canonicalize the required seller condition');
 if(oldProperty.type==='Lakás'){
  assert.ok(oldProperty.floor!==null&&Number.isFinite(oldProperty.floor),'The authorized TEST upgrade must complete missing floors before enforcing the required metadata');
  assert.ok(Number.isInteger(oldProperty.buildingFloors)&&(oldProperty.buildingFloors>=Math.max(0,Math.ceil(oldProperty.floor))||oldProperty.floor===0.5&&oldProperty.buildingFloors===0),'The completed top floor must contain the retained property floor');
 }else if(oldProperty.type==='Ház'){
  assert.equal(oldProperty.floor,null);assert.equal(oldProperty.buildingFloors,null);
 }
 const halfSteps=oldProperty.rooms*2;
 if(oldProperty.type==='Üzlethelyiség'){
  assert.equal(oldProperty.rooms,0);assert.equal(oldProperty.wholeRooms,null);assert.equal(oldProperty.halfRooms,null);
 }else if(Number.isInteger(halfSteps)) {
  assert.equal(oldProperty.wholeRooms,Math.floor(oldProperty.rooms),`Legacy whole-room derivation failed for ${oldProperty.id}`);
  assert.equal(oldProperty.halfRooms,Number.isInteger(oldProperty.rooms)?0:1,`Legacy half-room derivation failed for ${oldProperty.id}`);
 } else {
  assert.equal(oldProperty.wholeRooms,null,'An older arbitrary decimal room total must not be silently rounded');
  assert.equal(oldProperty.halfRooms,null,'An older arbitrary decimal room total has no inferred half-room breakdown');
 }
 assert.equal(Object.hasOwn(oldProperty,'secondaryHeatingType'),false);assert.equal(Object.hasOwn(oldProperty,'sharedGarden'),false);
 const legacyParking=typeof oldProperty.parkingType==='string'?oldProperty.parkingType.trim():'';
 assert.deepEqual(oldProperty.parkingTypes,legacyParking?[legacyParking]:[],'Legacy parking text remains one selection, or no selection when unset');
}
const oldLandSearch=buyerEntities.searchRequests.find(item=>item.id===fixture.landSearchId);
assert.ok(oldLandSearch);assert.equal(oldLandSearch.minRooms,null);assert.equal(oldLandSearch.maxRooms,null);
assert.equal(oldLandSearch.balcony,false);assert.equal(oldLandSearch.elevator,false);assert.equal(oldLandSearch.moveIn,'');
for(const field of ['conditions','buildings','constructionAges','views','floors','heatingTypes','landTypes','landPositions','landZones','landElectricityOptions','landWaterOptions','landGasOptions','landSewerOptions'])assert.deepEqual(oldLandSearch[field],[]);
assert.equal(oldLandSearch.minBuildability,null);assert.equal(oldLandSearch.minBuildingHeight,null);
const oldCommercialProperty=sellerEntities.properties.find(item=>item.id===fixture.commercialPropertyId);
const oldCommercialSearch=buyerEntities.searchRequests.find(item=>item.id===fixture.commercialSearchId);
assert.ok(oldCommercialProperty);assert.equal(oldCommercialProperty.type,'Üzlethelyiség');
assert.deepEqual([oldCommercialProperty.rooms,oldCommercialProperty.wholeRooms,oldCommercialProperty.halfRooms,oldCommercialProperty.floor,oldCommercialProperty.buildingFloors],[0,null,null,2,null],'Commercial room cleanup retains the actual optional floor without inventing a building height');
assert.equal(oldCommercialProperty.commercialType,'','The absent legacy subtype must not become an invented choice');
assert.ok(oldCommercialSearch);assert.equal(oldCommercialSearch.type,'Üzlethelyiség');
assert.equal(oldCommercialSearch.minRooms,null);assert.equal(oldCommercialSearch.maxRooms,null);assert.deepEqual(oldCommercialSearch.commercialTypes,[]);
const search=buyerEntities.searchRequests.find(item=>item.id===fixture.searchId);
assert.ok(search);assert.equal(search.ownerAccountType,'private');assert.deepEqual(search.locationIds,['district:Budapest:13']);
assert.equal(search.minPrice,null);assert.equal(search.maxArea,null);assert.equal(search.maxRooms,null);
assert.equal(search.minRooms,3,'The explicit disposable legacy fixture rounds its old 2.5-room search minimum upward once');
assert.equal(search.publicMaxPrice,null,'The additive upgrade leaves an old maximum public through the compatible null fallback');
const publicSearchKey='search-'+createHash('sha256').update('otthonra:landing-source:v1:search:'+search.id.replaceAll('-','').toLowerCase()).digest('hex');
const publicSearch=await get('/public/listings/search/'+publicSearchKey);
assert.equal(publicSearch.ownerFirstName,buyer.firstName,'A public search must use the migrated canonical given name');
assert.equal(publicSearch.listing.maxPrice,search.maxPrice,'A legacy search retains its previous public budget without inventing a private/public difference');
assert.equal(publicSearch.clonePrefill.maxPrice,search.maxPrice);
assert.equal(Object.hasOwn(publicSearch.listing,'publicMaxPrice'),false,'Legacy public DTOs do not gain owner-only budget metadata');
for(const field of ['conditions','buildings','constructionAges','views','floors','heatingTypes'])assert.deepEqual(search[field],[],`Old search must have no ${field} restriction`);
assert.equal(search.ceilingHeight,'');assert.equal(search.atticPreference,'');assert.equal(search.minEnergyRating,'');
const match=matches.find(item=>item.id===fixture.matchId);
assert.ok(match);assert.equal(match.property.ownerAccountType,'private');assert.equal(match.searchRequest.ownerAccountType,'private');assert.equal(match.property.id,fixture.propertyId);assert.equal(match.searchRequest.id,fixture.searchId);
canonicalNeighborhoods(match.property);
assert.equal(match.property.address,'','The upgraded legacy row defaults to a hidden address, including historical matches');assert.equal(match.contact.id,fixture.sellerId);
assert.equal(match.property.addressDetails,null,'A historical buyer match must retain owner-only coordinate privacy');
assert.equal(match.property.wholeRooms,3);assert.equal(match.property.halfRooms,0);
assert.equal(Object.hasOwn(match.property,'secondaryHeatingType'),false);assert.deepEqual(match.property.parkingTypes,[]);
assert.deepEqual(match.searchRequest.heatingTypes,[],'Historical matches must retain an unfiltered primary-heating selection');
assert.equal(match.messages.length,fixture.messageCount);
assert.ok(match.messages.some(item=>item.id===fixture.messageId&&item.text===fixture.messageText));
const sellerMatch=sellerMatches.find(item=>item.id===fixture.matchId);
assert.ok(sellerMatch);assert.equal(sellerMatch.messages.length,fixture.messageCount);
for(const conversation of [match,sellerMatch]){
 assert.ok(conversation.messages.every(message=>message.readAt===null),'An additive upgrade cannot invent historical conversation read receipts');
 const recipient=conversation===match?fixture.buyerId:fixture.sellerId;
 assert.equal(conversation.unread,conversation.messages.filter(message=>message.senderId!==recipient).length,'Legacy received messages begin unread independently for their actual recipient');
}
assert.equal(ledger.filter(item=>item.amount<0).length,1);
console.log('Schema upgrade preservation passed: private account defaults, owner labels, empty report receipts, original users, entities, Budapest XIII location, optional bounds, weighted rooms with derived whole/half breakdown, parking compatibility, retired-field removal, scalar-to-spatial coordinates, empty search heating, credits, match, and message survived.');
