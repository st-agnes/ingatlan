import './smoke-email.mjs';
import {withTestAddress} from './smoke-address.mjs';
/** Exact-first ranking with automatic partial continuation through the real disposable API/MySQL. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {assertNoContactData} from './smoke-privacy.mjs';
import {evaluateMatch,valueForMoney,searchSpecificity} from '../dist/matching.js';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:3000');
if (process.env.CI !== 'true' || origin.protocol !== 'http:'
    || !['localhost','127.0.0.1','[::1]'].includes(origin.hostname)
    || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
  throw new Error('Run matching smoke only against a disposable loopback CI API.');
}
const suffix = randomUUID();
const privatePhone = '+36305558801';
const feedTimes = [];
async function api(path, {token, method='GET', body, status=200}={}) {
 body=withTestAddress(path,method,body);
  const started = performance.now();
  const response = await fetch(new URL('/api'+path, origin), {
    method, redirect:'error', signal:AbortSignal.timeout(20000),
    headers:{...(token ? {Authorization:`Bearer ${token}`} : {}), ...(body === undefined ? {} : {'Content-Type':'application/json'})},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})
  });
  assert.equal(response.status, status, `${method} ${path}: expected HTTP ${status}, got ${response.status}`);
  if (path.startsWith('/feed')) feedTimes.push(performance.now()-started);
  return response.status === 204 ? null : response.json();
}
async function register(name) {
  const displayNames={Buyer:'Kovács Anna',Seller:'Nagy Péter',SecondBuyer:'Szabó Eszter'};
  const session = await api('/auth/register', {method:'POST', body:{
    name:displayNames[name], email:`matching-${name.toLowerCase()}-${suffix}@example.test`,
    password:'MatchingFixturePassword2026!', phone:privatePhone
  }});
  return {...session.user, token:session.accessToken};
}
const buyer = await register('Buyer'), seller = await register('Seller'), secondBuyer = await register('SecondBuyer');
await api('/credits/demo-topup', {token:seller.token, method:'POST', body:{amount:100}});

// This type has no baseline or preceding smoke fixture. Location is now soft
// for partial discovery, so town-only isolation would no longer be sufficient.
// All candidates remain real API writes, never mocked replies or database edits.
const town = 'Abádszalók';
const propertyBase = {
  title:'Matching property fixture', city:town, district:'', locationId:`city:${town}`,
  type:'Nyaraló', price:80_000_000, area:80, rooms:3, floor:2,
  condition:'Jó', buildingFloors:3, hideStreet:true, hideHouseNumber:true, building:'Tégla', address:'OTTHONRA TEST 1',
  description:'Kitalált integrációs tesztadat.', balcony:false, elevator:false, images:[]
};
const searchBase = {
  title:'Matching search fixture', city:town, districts:[], locationIds:[`city:${town}`],
  type:'Nyaraló', minPrice:null, maxPrice:100_000_000, minArea:60, maxArea:null,
  minRooms:3, maxRooms:null, balcony:false, elevator:false
};
const property = (name, changes={}, owner=seller) => api('/properties', {
  token:owner.token, method:'POST', status:201, body:{...propertyBase, title:name, ...changes}
});
const search = (name, changes={}, owner=buyer) => api('/searches', {
  token:owner.token, method:'POST', status:201, body:{...searchBase, title:name, ...changes}
});
const activate = (owner, kind, id) => api('/me/active', {token:owner.token, method:'PUT', body:{kind,id}});
const feed = async (owner, approximate=false) => {
  const page=await api('/feed'+(approximate ? '?includeApproximate=true' : ''), {token:owner.token});
  assert.equal(page.requiresApproximateConsent,false,'Discovery never requires an explicit partial-results opt-in');
  assert.ok(page.items.every(item=>item.compatibilityScore>=20),'MySQL must enforce the relevance floor before returning discovery cards');
  for(const item of page.items){
    // Exact-location pairs exercise independent browser/.NET/MySQL score
    // parity without exposing the private coordinates used for nearby pairs.
    if(!item.matchDetails.some(detail=>detail.key==='location'&&detail.matches))continue;
    const expected=evaluateMatch(item.property,item.searchRequest,{perspective:page.active.kind==='search'?'buyer':'seller'});
    assert.equal(expected.eligible,true);assert.equal(score(item),expected.score,'MySQL and the shared distance evaluator must agree');
    assert.equal(item.isExact,expected.isExact);
  }
  return page;
};
const decide = (owner, home, request, liked, allowApproximate, status=200) => api('/decisions', {
  token:owner.token, method:'POST', status,
  body:{propertyId:home.id, searchRequestId:request.id, liked, ...(allowApproximate===undefined?{}:{allowApproximate})}
});
const score = item => item.compatibilityScore;
const propertyId = item => item.propertyId;
const searchId = item => item.searchRequestId;
const primary = await search('Primary exact and approximate search');
await activate(buyer,'search',primary.id);
const poor = await property('Exact ordinary value', {price:96_000_000,area:60,condition:'Átlagos'});
const good = await property('Exact better value', {price:75_000_000,area:80});
const liked = await property('Exact already interested seller', {price:99_000_000,area:61});
const close = await property('Small numeric deviations', {price:102_000_000,area:59,rooms:2.5});
const far = await property('Larger numeric deviations', {price:140_000_000,area:40,rooms:1});
const areaOnly = await property('Only a small area deviation', {price:80_000_000,area:58});
const wrongTown = await property('Nearby town is a partial location match', {city:'Poroszló',locationId:'city:Poroszló'});
const wrongType = await property('Wrong type must never be suggested', {type:'Ház',lotArea:500,floor:null});
const archived = await property('Archived property must never be suggested', {archived:true});
const own = await property('Own property must never be suggested', {}, buyer);

// Fifty is a response page size, not a limit on the pool of exact matches.
const fillers=[];
for(let index=0;index<52;index++) fillers.push(await property(`Exact pagination fixture ${index+1}`, {
  price:98_000_000+index*1000, area:60
}));
const exactIds = new Set([poor,good,liked,...fillers].map(item=>item.id));
const nearIds = new Set([close,far,areaOnly,wrongTown].map(item=>item.id));
const excludedIds = new Set([wrongType,archived,own].map(item=>item.id));
await activate(seller,'property',liked.id);
assert.equal((await decide(seller,liked,primary,true)).charged,2);
// A low-scoring partial like must not outrank a better unliked partial for a buyer.
await activate(seller,'property',far.id);
const farGate = await feed(seller);
assert.equal(farGate.stage,'approximate');assert.deepEqual(farGate.items.map(searchId),[primary.id]);assert.equal(farGate.requiresApproximateConsent,false);
assert.equal((await decide(seller,far,primary,true)).charged,2);

const exact = await feed(buyer);
assert.equal(exact.stage,'exact');assert.equal(exact.items.length,50);
assert.equal(exact.requiresApproximateConsent,false);
assert.equal(propertyId(exact.items[0]),liked.id,'An existing seller like comes before value among equal percentages');
assert.equal(propertyId(exact.items[1]),good.id,'Price and living area must reward the better-value property');
for(const item of exact.items){
  assert.equal(score(item),100);assert.equal(item.isExact,true);assert.ok(exactIds.has(propertyId(item)));
  assert.equal(item.property.ownerFirstName,'Péter');assert.equal(item.searchRequest.ownerFirstName,'Anna');
  assert.ok(item.matchDetails.length>=5&&item.matchDetails.every(detail=>detail.matches),
    'Exact recommendations must explain the requested and actual values for every active criterion');
  assert.equal(item.property.address,'');assertNoContactData(item,[privatePhone,buyer.email,seller.email,propertyBase.address]);
  assertNoContactData(item,['Nagy Péter','Kovács Anna']);
}
const notLiked = exact.items.filter(item=>!item.likedYou);
for(let index=1;index<notLiked.length;index++) assert.ok(notLiked[index-1].valueForMoney>=notLiked[index].valueForMoney);
assert.deepEqual((await feed(buyer,true)).items.map(propertyId),exact.items.map(propertyId),
  'The legacy option cannot skip unseen exact matches');
const beforeForbidden = (await api('/me',{token:buyer.token})).credits;
await decide(buyer,close,primary,true,true,400);
await decide(buyer,wrongTown,primary,true,true,400);
await decide(buyer,wrongType,primary,true,true,400);
assert.equal((await api('/me',{token:buyer.token})).credits,beforeForbidden);
for(const item of exact.items) await decide(buyer,{id:item.propertyId},primary,false);
const remaining = await feed(buyer,true);
assert.equal(remaining.stage,'exact');assert.equal(remaining.items.length,5);
assert.ok(remaining.items.every(item=>item.isExact&&score(item)===100&&exactIds.has(propertyId(item))));
for(const item of remaining.items) await decide(buyer,{id:item.propertyId},primary,false);

const approximate = await feed(buyer);
assert.equal(approximate.hasApproximate,true);
assert.deepEqual((await feed(buyer,true)).items.map(propertyId),approximate.items.map(propertyId),
  'Automatic partial ranking and the legacy opt-in must return the same buyer page');
assert.equal(approximate.stage,'approximate');assert.equal(approximate.requiresApproximateConsent,false);
assert.equal(approximate.items.length,4);
assert.deepEqual(new Set(approximate.items.map(propertyId)),nearIds);
for(const item of approximate.items){
  assert.equal(item.isExact,false);assert.ok(score(item)>=20&&score(item)<100);
  assert.equal(excludedIds.has(propertyId(item)),false);assert.equal(item.property.address,'');
  assert.equal(item.property.ownerFirstName,'Péter');assert.equal(item.searchRequest.ownerFirstName,'Anna');
  assert.ok(item.matchDetails.some(detail=>detail.matches)&&item.matchDetails.some(detail=>!detail.matches),
    'Partial recommendations must include fulfilled conditions as well as deviations');
  for(const detail of item.matchDetails){
    assert.deepEqual(Object.keys(detail).sort(),['actual','expected','key','label','matches']);
    assert.ok(detail.expected.trim()&&detail.actual.trim()&&detail.label.trim());
  }
  assertNoContactData(item,[privatePhone,buyer.email,seller.email,propertyBase.address,'Nagy Péter','Kovács Anna']);
}
const closeItem=approximate.items.find(item=>propertyId(item)===close.id);
const farItem=approximate.items.find(item=>propertyId(item)===far.id);
const closeDetails=Object.fromEntries(closeItem.matchDetails.map(detail=>[detail.key,detail]));
assert.equal(closeDetails.rooms.matches,false);assert.match(closeDetails.rooms.expected,/3.*szoba/);
assert.match(closeDetails.rooms.actual,/2,5.*szoba/);
assert.equal(closeDetails.area.matches,false);assert.match(closeDetails.area.expected,/60.*m²/);
assert.match(closeDetails.area.actual,/59.*m²/);
assert.equal(closeDetails.price.matches,false);assert.match(closeDetails.price.expected,/100.*M Ft/);
assert.match(closeDetails.price.actual,/102.*M Ft/);
assert.equal(closeDetails.location.matches,true);assert.ok(closeDetails.location.expected.includes(town));
assert.equal(closeDetails.type.matches,true);assert.equal(closeDetails.type.expected,'Nyaraló');
const nearbyTownItem=approximate.items.find(item=>propertyId(item)===wrongTown.id);
const nearbyLocation=nearbyTownItem.matchDetails.find(detail=>detail.key==='location');
assert.equal(nearbyLocation.matches,false);assert.ok(nearbyLocation.expected.includes(town));
assert.ok(score(nearbyTownItem)>0&&score(nearbyTownItem)<100);
assertNoContactData(nearbyTownItem,['latitude','longitude','addressDetails','geocodingPlaceId']);
assert.ok(score(closeItem)>score(farItem),'Greater bound deviations must lose more percentage points');
assert.equal(farItem.likedYou,true);
assert.ok(approximate.items.indexOf(closeItem)<approximate.items.indexOf(farItem),
  'Buyer percentage takes precedence over a lower-scoring existing like');
assert.equal((await decide(buyer,wrongTown,primary,false)).charged,0,
  'The server must permit a nearby-location partial decision after exact matches are exhausted');
await decide(buyer,wrongType,primary,true,true,400);
assert.equal((await decide(buyer,close,primary,true)).charged,0,'A discovery partial decision needs no opt-in flag');
assert.equal((await decide(buyer,close,primary,true,false)).charged,0,'The obsolete false flag does not forbid a valid replay');
assert.equal((await decide(buyer,close,primary,true,true)).charged,0);

// A new exact listing restores exact priority after the partial phase before a connection
// exists. Once connected, this search must exclude this seller's other homes.
const rankingHome = await property('Seller specialization ranking property', {
  price:80_000_000,area:80,rooms:4,condition:'Jó',building:'Tégla',
  constructionAge:'10–30 év közötti',view:'Kertre néző',ceilingHeight:'3 m alatti',
  heatingType:'Gázkazán',floor:2,balcony:true,elevator:true
});
const newlyExact = await feed(buyer,true);
assert.equal(newlyExact.stage,'exact');
assert.deepEqual(newlyExact.items.map(propertyId),[rankingHome.id],
  'A new exact listing must restore the exact stage after automatic partial continuation');
await decide(buyer,far,primary,true,true,400);

// Near matches still use the ordinary two-sided matching and exactly-once billing.
await activate(seller,'property',close.id);
const sellerReplyPage=await feed(seller);assert.equal(sellerReplyPage.stage,'approximate');assert.equal(sellerReplyPage.requiresApproximateConsent,false);
const beforeSeller = (await api('/me',{token:seller.token})).credits;
const replies = await Promise.all([decide(seller,close,primary,true),decide(seller,close,primary,true,false)]);
assert.equal(replies.reduce((sum,item)=>sum+item.charged,0),2);
assert.ok(replies.every(item=>item.matchId&&item.matchId===replies[0].matchId));
assert.equal((await api('/me',{token:seller.token})).credits,beforeSeller-2);
const matches = await api('/matches',{token:buyer.token});
const matched = matches.find(item=>item.id===replies[0].matchId);
assert.ok(matched);assert.equal(matched.contact.email,seller.email);assert.equal(matched.contact.phone,privatePhone);
assert.equal(matched.property.address,'','A reciprocal match respects the seller’s hidden-address setting');
assert.equal(matched.property.addressDetails,null,'Matching must not grant the buyer access to owner-only coordinate details');
for(const key of ['latitude','longitude','postalCode','geocodingAddressKey','geocodingPlaceId'])assert.equal(Object.hasOwn(matched.property,key),false);
assert.equal(matched.property.street,'');assert.equal(matched.property.houseNumber,'');
await api(`/matches/${matched.id}/messages`,{token:secondBuyer.token,method:'POST',body:{text:'Forbidden outsider message'},status:404});

// Seller order: existing likes, percentage, then search specialization.
const rankingSearch = await search('Fresh exact seller ranking search');
assert.equal((await feed(buyer,true)).items.some(item=>propertyId(item)===rankingHome.id),false,
  'The already connected search cannot reconnect with another home of this seller');
const broad = await search('Broad seller ranking search', {
  maxPrice:150_000_000,minArea:40,minRooms:1,
  locationIds:[`city:${town}`,'city:Tiszafüred','city:Karcag']
},secondBuyer);
const specific = await search('Specialized seller ranking search', {
  maxPrice:90_000_000,minArea:75,maxArea:90,minRooms:4,maxRooms:5,
  conditions:['Jó'],buildings:['Tégla'],constructionAges:['10–30 év közötti'],
  views:['Kertre néző'],ceilingHeight:'3 m alatti',floors:[2],heatingTypes:['Gázkazán'],balcony:true,elevator:true
},secondBuyer);
const partialSearch = await search('Already interested partial seller ranking search', {
  maxPrice:79_000_000,minArea:80,minRooms:4
},secondBuyer);
await activate(secondBuyer,'search',partialSearch.id);
const interestedPartial=await feed(secondBuyer);assert.equal(interestedPartial.stage,'approximate');assert.equal(interestedPartial.requiresApproximateConsent,false);
assert.equal((await decide(secondBuyer,rankingHome,partialSearch,true)).charged,0);
await activate(buyer,'search',rankingSearch.id);
assert.equal((await decide(buyer,rankingHome,rankingSearch,true)).charged,0);
await activate(seller,'property',rankingHome.id);
const ranked = await feed(seller,true);
assert.equal(ranked.stage,'exact');assert.equal(ranked.items.length,3);
assert.ok(ranked.items.every(item=>item.isExact&&score(item)===100));
assert.equal(searchId(ranked.items[0]),rankingSearch.id,'A liked exact search comes first');
assert.equal(searchId(ranked.items[1]),specific.id);
assert.equal(searchId(ranked.items[2]),broad.id);
assert.ok(ranked.items[1].searchSpecificity>ranked.items[2].searchSpecificity);
assert.ok(ranked.items.every(item=>Number.isInteger(item.searchSpecificity)&&item.searchSpecificity>=0&&item.searchSpecificity<=100));
await decide(seller,rankingHome,partialSearch,true,true,400);
for(const item of ranked.items) await decide(seller,rankingHome,{id:item.searchRequestId},false);
const sellerNear = await feed(seller);
assert.equal(sellerNear.stage,'approximate');assert.equal(sellerNear.requiresApproximateConsent,false);
assert.deepEqual((await feed(seller,true)).items.map(searchId),sellerNear.items.map(searchId),'The legacy option preserves automatic seller ordering');
assert.equal(sellerNear.items.length,1);assert.equal(searchId(sellerNear.items[0]),partialSearch.id);
assert.equal(sellerNear.items[0].likedYou,true);assert.ok(score(sellerNear.items[0])<100);
const sellerNearLike = await decide(seller,rankingHome,partialSearch,true);
assert.equal(sellerNearLike.charged,2);assert.ok(sellerNearLike.matchId);
assert.equal((await decide(seller,rankingHome,partialSearch,true,true)).charged,0);
assert.equal((await feed(seller,true)).items.length,0);

// The compact reverse-location index must follow edits atomically, retain a
// search only once when both its city and its area match, and preserve links
// across an ordinary title-only update. Seeded land searches may also appear;
// count this specific pair so unrelated candidates cannot mask a duplicate.
const mappingHome = await property('Location-index holiday property', {
  type:'Telek',city:'Solymár',locationId:'city:Solymár'
});
// Keep the reverse-index edit fixture geographically close enough to remain
// an eligible partial result under the discovery relevance floor.
const mappingTown = 'Budakeszi';
const mappingBody = {...searchBase,type:'Telek',title:'Location-index holiday search',
  city:mappingTown,locationIds:[`city:${mappingTown}`]};
const mappingSearch = await search(mappingBody.title,mappingBody,secondBuyer);
function mappedCard(page){
  const rows=page.items.filter(item=>searchId(item)===mappingSearch.id);
  assert.equal(rows.length,1,'The reverse index must return the target search exactly once');
  return rows[0];
}
await activate(seller,'property',mappingHome.id);
const initialMapping=await feed(seller);assert.equal(initialMapping.stage,'approximate');assert.equal(initialMapping.requiresApproximateConsent,false);
const initialMapped=mappedCard(initialMapping);
assert.equal(initialMapped.isExact,false,'A search outside the property location is partial, not an exact reverse-index result');
assert.ok(score(initialMapped)>=20&&score(initialMapped)<100,
  'The reverse-index fixture must retain an eligible partial result before its location edit');
async function editMapping(locationIds,title=mappingBody.title){
  await api('/searches/'+mappingSearch.id,{token:secondBuyer.token,method:'PUT',body:{...mappingBody,locationIds,title}});
}
async function oneMappedSearch(){
  const page=await feed(seller,true);
  const card=mappedCard(page);
  assert.equal(page.stage,'exact');assert.equal(card.isExact,true);assert.equal(score(card),100);
}
await editMapping(['area:Budapest','city:Solymár']);
await oneMappedSearch();
await editMapping([`city:${mappingTown}`]);
const remapped=await feed(seller,true);
const remappedCard=mappedCard(remapped);
assert.equal(remappedCard.isExact,false,'Editing locations must remove the previous exact reverse-index match');
assert.ok(score(remappedCard)>=20&&score(remappedCard)<100,
  'Removing the exact selection must preserve the eligible nearby partial, not silently empty the result');
const mappedLocations=['city:Solymár','city:Tiszafüred'];
await editMapping(mappedLocations);
await oneMappedSearch();
await editMapping(mappedLocations,'Location-index title edited without changing places');
await oneMappedSearch();

// A severe size failure must keep exactly the same score after adding several
// satisfied criteria. This runs through MySQL ranking, not just the pure engines.
const severeFacts={type:'Telek',area:50,price:80_000_000,rooms:0,
  landType:'Erdőterület',landPosition:'Zártkert',landZone:'Üü',maxBuildability:30,maxBuildingHeight:6,
  landElectricity:'plot',landWater:'street',landGas:'none',landSewer:'plot'};
const severeHome=await property('Severe size distance regression',severeFacts);
const severeBody={...searchBase,type:'Telek',title:'Severe size distance search',minArea:250,maxPrice:null,minRooms:null};
const severeSearch=await search(severeBody.title,severeBody);
await activate(buyer,'search',severeSearch.id);
// Existing land listings can meet this broad search. Exhaust their exact phase
// for this disposable pair set before inspecting the intended partial result.
for(let page=0;page<20;page++){
  const existing=await feed(buyer);
  if(existing.stage!=='exact')break;
  assert.ok(page<19,'The size regression must exhaust the seeded exact land matches');
  for(const item of existing.items)await decide(buyer,{id:item.propertyId},severeSearch,false);
}
const sizeOnly=(await feed(buyer,true)).items.find(item=>propertyId(item)===severeHome.id);
assert.ok(sizeOnly);assert.equal(sizeOnly.isExact,false);assert.equal(score(sizeOnly),45);
await api('/searches/'+severeSearch.id,{token:buyer.token,method:'PUT',body:{...severeBody,maxPrice:100_000_000,
  landTypes:[severeFacts.landType],landPositions:[severeFacts.landPosition],landZones:[severeFacts.landZone],
  minBuildability:severeFacts.maxBuildability,minBuildingHeight:severeFacts.maxBuildingHeight,
  landElectricityOptions:[severeFacts.landElectricity],landWaterOptions:[severeFacts.landWater],
  landGasOptions:[severeFacts.landGas],landSewerOptions:[severeFacts.landSewer]}});
const moreSatisfied=(await feed(buyer,true)).items.find(item=>propertyId(item)===severeHome.id);
assert.ok(moreSatisfied);assert.equal(score(moreSatisfied),45,
  'Satisfied price and land criteria cannot dilute an80% size shortage');

// A visible canonical street outside the chosen town must remain available as
// a geographic partial; the street identity is mandatory on every saved property.
const freeTextSearch=await search('Free-text street proximity availability',{
  type:'Ház',maxPrice:1_000_000_000,minArea:1,minRooms:1
});
await activate(buyer,'search',freeTextSearch.id);
for(let page=0;page<20;page++){
  const previous=await feed(buyer,true);
  if(!previous.items.length)break;
  assert.ok(page<19,'The isolated free-text regression must exhaust the existing house fixtures');
  for(const item of previous.items)await decide(buyer,{id:item.propertyId},freeTextSearch,false,!item.isExact);
}
assert.equal((await feed(buyer)).hasApproximate,false);
const freeTextOutside=await property('Visible free-text street outside the selected town',{
  type:'Ház',lotArea:500,area:300,city:'Poroszló',locationId:'city:Poroszló',
  street:'OTTHONRA TEST',streetId:null,hideStreet:false,hideHouseNumber:true
});
assert.match(freeTextOutside.addressDetails.streetId,/^street:[a-f0-9]{24}$/);
const freeTextGate=await feed(buyer);
assert.equal(freeTextGate.items.length,1);assert.equal(freeTextGate.hasApproximate,true);
assert.equal(freeTextGate.requiresApproximateConsent,false);
const freeTextPage=await feed(buyer,true);assert.deepEqual(freeTextPage.items.map(propertyId),freeTextGate.items.map(propertyId));
assert.equal(freeTextPage.items.length,1);const freeTextCard=freeTextPage.items[0];
assert.equal(propertyId(freeTextCard),freeTextOutside.id);assert.equal(freeTextCard.isExact,false);
assert.ok(score(freeTextCard)>0&&score(freeTextCard)<100);
assert.equal(freeTextCard.matchDetails.find(detail=>detail.key==='location').matches,false);
assert.equal(freeTextCard.property.street,freeTextOutside.addressDetails.street);assert.equal(freeTextCard.property.houseNumber,'');
assert.equal(freeTextCard.property.addressDetails,null);
const distinctTownChoices=await search('Distinct accented canonical town identities',{
  type:'Telek',locationIds:['city:Komló','city:Kömlő'],maxPrice:1_000_000_000,minArea:1,minRooms:null
});
assert.deepEqual([...distinctTownChoices.locationIds].sort(),['city:Komló','city:Kömlő'].sort(),
  'One search must preserve both accent-distinct municipality selections');

// Exercise the actual SQL scorer across every nonflat attribute family. The
// existing feed helper compares its returned score with the independently
// executed shared JS evaluator; this pair has categorical, ordinal, numeric,
// grouped-floor, nullable-amenity and current-certificate failures together.
const attributeHome=await property('Complete SQL distance parity property',{
  price:110_000_000,area:260,rooms:4,condition:'Átlagos',building:'Panel',
  floor:2,buildingFloors:2,isAttic:true,balcony:false,elevator:false,airConditioning:false,
  constructionAge:'41–50 év közötti',view:'Utcai',ceilingHeight:'3 m alatti',
  heatingType:'Gázkonvektor',energyRating:'G',energyRatingScheme:'2023'
});
const attributeSearch=await search('Complete SQL distance parity search',{
  minPrice:90_000_000,maxPrice:100_000_000,minArea:250,maxArea:255,minRooms:5,maxRooms:5,
  conditions:['Jó','Új/felújított'],buildings:['Tégla','Kő és tégla'],floors:[4,5],
  excludeTopFloor:true,excludeGroundFloorAndBelow:true,atticPreference:'exclude',
  balcony:true,elevator:true,airConditioning:true,constructionAges:['10 évnél fiatalabb'],
  views:['Kertre néző','Panorámás'],ceilingHeight:'3 m feletti',
  heatingTypes:['Hőszivattyú','Távfűtés'],minEnergyRating:'A'
});
await activate(buyer,'search',attributeSearch.id);
const attributeGate=await feed(buyer);
assert.equal(attributeGate.requiresApproximateConsent,false);assert.equal(attributeGate.stage,'approximate');
const attributePage=await feed(buyer,true);
assert.equal(attributePage.stage,'approximate');
const attributeCard=attributePage.items.find(item=>propertyId(item)===attributeHome.id);
assert.ok(attributeCard,'The all-criteria property must survive full-pool SQL ranking');
const attributeExpected=evaluateMatch(attributeCard.property,attributeCard.searchRequest);
assert.equal(score(attributeCard),attributeExpected.score);assert.equal(attributeCard.isExact,false);
assert.ok(attributeExpected.score>0&&attributeExpected.score<100);
const attributeDetails=Object.fromEntries(attributeCard.matchDetails.map(detail=>[detail.key,detail]));
for(const key of ['location','type','price','rooms','area','condition','floor','excludeTopFloor',
  'excludeGroundFloorAndBelow','atticPreference','elevator','balcony','airConditioning','building',
  'heatingType','constructionAge','view','ceilingHeight','minEnergyRating'])assert.ok(attributeDetails[key],key);
assert.equal(attributeDetails.location.matches,true);assert.equal(attributeDetails.excludeGroundFloorAndBelow.matches,true);
for(const key of ['price','rooms','area','condition','floor','excludeTopFloor','atticPreference',
  'elevator','balcony','airConditioning','building','heatingType','constructionAge','view',
  'ceilingHeight','minEnergyRating'])assert.equal(attributeDetails[key].matches,false,key);
// Scope matches on the server only when requested. The inbox/conversations
// keep their account-wide history when another active profile is selected.
await activate(buyer,'search',primary.id);
assert.ok((await api('/matches?activeOnly=true',{token:buyer.token})).some(row=>row.id===matched.id));
await activate(buyer,'search',attributeSearch.id);
assert.equal((await api('/matches?activeOnly=true',{token:buyer.token})).some(row=>row.id===matched.id),false);
assert.ok((await api('/matches',{token:buyer.token})).some(row=>row.id===matched.id));
await activate(seller,'property',close.id);
assert.ok((await api('/matches?activeOnly=true',{token:seller.token})).some(row=>row.id===matched.id));
await activate(seller,'property',attributeHome.id);
assert.equal((await api('/matches?activeOnly=true',{token:seller.token})).some(row=>row.id===matched.id),false);
assert.ok((await api('/matches',{token:seller.token})).some(row=>row.id===matched.id));

// Discovery's rounded relevance floor belongs in SQL, including availability.
// Keep20, remove19/zero, and finish the partial phase after the last20+ pair ends.
const thresholdBody={type:'Garázs',maxPrice:null,minArea:null,maxArea:50,minRooms:null};
const thresholdSearch=await search('Rounded discovery relevance floor',thresholdBody);
await activate(buyer,'search',thresholdSearch.id);
for(let page=0;page<20;page++){
  const previous=await feed(buyer,true);
  if(!previous.items.length)break;
  assert.ok(page<19,'The relevance fixture must exhaust existing garage recommendations');
  for(const item of previous.items)await decide(buyer,{id:item.propertyId},thresholdSearch,false,!item.isExact);
}
const threshold20=await property('Rounded twenty relevance property',{type:'Garázs',area:250});
const threshold19=await property('Rounded nineteen relevance property',{type:'Garázs',area:260});
const thresholdZero=await property('Rounded zero relevance property',{type:'Garázs',area:10000});
const thresholdGate=await feed(buyer);
assert.equal(thresholdGate.requiresApproximateConsent,false);assert.equal(thresholdGate.stage,'approximate');
const thresholdPage=await feed(buyer,true);assert.deepEqual(thresholdPage.items.map(propertyId),thresholdGate.items.map(propertyId));
assert.deepEqual(thresholdPage.items.map(item=>[propertyId(item),score(item)]),[[threshold20.id,20]]);
await decide(buyer,threshold20,thresholdSearch,false);
for(const optedIn of [false,true]){
  const empty=await feed(buyer,optedIn);assert.deepEqual(empty.items,[]);assert.equal(empty.hasApproximate,false);assert.equal(empty.requiresApproximateConsent,false);
}
const sellerThreshold19=await search('Seller nineteen relevance search',{...thresholdBody,maxArea:48},secondBuyer);
const sellerThresholdZero=await search('Seller zero relevance search',{...thresholdBody,maxArea:1},secondBuyer);
await activate(seller,'property',threshold20.id);
const sellerThresholdPage=await feed(seller);
assert.equal(score(sellerThresholdPage.items.find(item=>searchId(item)===thresholdSearch.id)),20);
assert.equal(sellerThresholdPage.items.some(item=>[sellerThreshold19.id,sellerThresholdZero.id].includes(searchId(item))),false);
assert.ok(sellerThresholdPage.items.every(item=>score(item)>=20));

// Land has separate facts and shares the bounded SQL ranking projections.
const landFacts={type:'Telek',price:40_000_000,area:800000,rooms:0,landType:'Erdőterület',landPosition:'Zártkert',landZone:'Üü',
  maxBuildability:40,maxBuildingHeight:6,landElectricity:'plot',landWater:'street',landGas:'none',landSewer:'plot'};
const landExact=await property('Land exact matching and SQL value parity',landFacts);
const landPartial=await property('Land minimum and utility shortfalls',{...landFacts,maxBuildability:20,landElectricity:'none'});
const landUnknown=await property('Land unknown utility is distinct from none',{...landFacts,landGas:''});
const landHeightShortfall=await property('Land height minimum shortfall',{...landFacts,maxBuildingHeight:3});
const landZeroCapacity=await property('Land known zero planning capacities',{...landFacts,maxBuildability:0,maxBuildingHeight:0});
const landUnknownCapacity=await property('Land unknown planning capacities',{...landFacts,maxBuildability:null,maxBuildingHeight:null});
const landCriteria={
  type:'Telek',minRooms:20,conditions:['Új/felújított'],floors:[11],minEnergyRating:'A+++',
  maxPrice:50_000_000,minArea:800000,maxArea:800000,
  landTypes:['Erdőterület','Egyéb telek'],landPositions:['Zártkert'],landZones:['Üü','Mk'],
  minBuildability:40,minBuildingHeight:6,landElectricityOptions:['plot','street'],landWaterOptions:['street'],
  landGasOptions:['none'],landSewerOptions:['plot']
};
const landSearch=await search('Land full criteria and SQL focus parity',landCriteria);
assert.equal(landExact.rooms,0);assert.equal(landExact.lotArea,null);
assert.equal(landSearch.minRooms,null);assert.deepEqual(landSearch.conditions,[]);
await activate(buyer,'search',landSearch.id);
const landExactPage=await feed(buyer),landExactCard=landExactPage.items.find(item=>propertyId(item)===landExact.id);
assert.ok(landExactCard);assert.equal(landExactPage.stage,'exact');assert.equal(score(landExactCard),100);
assert.equal(landExactCard.matchDetails.some(row=>['rooms','condition','floor','minEnergyRating'].includes(row.key)),false);
assert.equal(landExactCard.matchDetails.find(row=>row.key==='area').label,'Telekterület');
assert.ok(Math.abs(landExactCard.valueForMoney-valueForMoney({...landExactCard.property,price:landExactCard.property.price/1_000_000}))<1e-6);
assert.equal(landExactCard.searchSpecificity,searchSpecificity(landExactCard.searchRequest));
await activate(seller,'property',landExact.id);
const landSellerCard=(await feed(seller)).items.find(item=>searchId(item)===landSearch.id);
assert.ok(landSellerCard);assert.equal(score(landSellerCard),100);
assert.equal(landSellerCard.searchSpecificity,searchSpecificity(landSellerCard.searchRequest,{perspective:'seller'}));
await decide(buyer,landExact,landSearch,false);
const landPartialPage=await feed(buyer);
assert.equal(landPartialPage.stage,'approximate');
for(const [candidate,expectedScore] of [[landPartial,67],[landUnknown,82],[landHeightShortfall,86],[landZeroCapacity,47],[landUnknownCapacity,47]]){
  const card=landPartialPage.items.find(item=>propertyId(item)===candidate.id);
  assert.ok(card,'Each land mismatch must survive complete-pool SQL ranking');assert.equal(card.isExact,false);
  assert.equal(score(card),expectedScore);
  assert.equal(score(card),evaluateMatch(card.property,card.searchRequest).score);
}
const unknownCard=landPartialPage.items.find(item=>propertyId(item)===landUnknown.id);
assert.deepEqual(unknownCard.matchDetails.find(row=>row.key==='landGas'),{key:'landGas',label:'Gáz',expected:'Nincs',actual:'Nincs megadva',matches:false});
const heightCard=landPartialPage.items.find(item=>propertyId(item)===landHeightShortfall.id);
assert.deepEqual(heightCard.matchDetails.find(row=>row.key==='minBuildingHeight'),{key:'minBuildingHeight',label:'Építménymagasság',expected:'legalább 6 m',actual:'3 m',matches:false});

// Zero is a known capacity, while a missing fact cannot prove even a zero
// minimum. Exercise both SQL exact filtering and partial distance, not just DTOs.
const landZeroSearch=await search('Land zero minimums distinguish unknown capacities',{
  ...landCriteria,minBuildability:0,minBuildingHeight:0
});
assert.equal(landZeroSearch.minBuildability,0);assert.equal(landZeroSearch.minBuildingHeight,0);
await activate(buyer,'search',landZeroSearch.id);
const landZeroExactPage=await feed(buyer),zeroCard=landZeroExactPage.items.find(item=>propertyId(item)===landZeroCapacity.id);
assert.equal(landZeroExactPage.stage,'exact');assert.ok(zeroCard);assert.equal(score(zeroCard),100);
assert.equal(landZeroExactPage.items.some(item=>propertyId(item)===landUnknownCapacity.id),false);
for(const key of ['minBuildability','minBuildingHeight']){
  const detail=zeroCard.matchDetails.find(row=>row.key===key);
  assert.ok(detail);assert.equal(detail.matches,true);assert.match(detail.actual,/^0 /);
}
for(const item of landZeroExactPage.items)await decide(buyer,{id:item.propertyId},landZeroSearch,false);
const landZeroPartialPage=await feed(buyer),unknownCapacityCard=landZeroPartialPage.items.find(item=>propertyId(item)===landUnknownCapacity.id);
assert.equal(landZeroPartialPage.stage,'approximate');assert.ok(unknownCapacityCard);
assert.equal(unknownCapacityCard.isExact,false);assert.equal(score(unknownCapacityCard),47);
for(const key of ['minBuildability','minBuildingHeight']){
  const detail=unknownCapacityCard.matchDetails.find(row=>row.key===key);
  assert.ok(detail);assert.equal(detail.matches,false);assert.equal(detail.actual,'Nincs megadva');
  assert.match(detail.expected,/^legalább 0 /);
}

console.log(`Matching API smoke passed: exact 100% and >50-candidate exhaustion, land criteria/value/focus SQL parity, relevance20 floor and availability, active-profile match scope with account-wide conversations, value/specialization ordering, nearby location partials and hard type filters, automatic exact-first partial continuation, graded distances, privacy, mutual matches, exactly-once billing and indexed location edits/overlaps. ${feedTimes.length} real feed reads; maximum observed ${Math.round(Math.max(...feedTimes))} ms.`);
