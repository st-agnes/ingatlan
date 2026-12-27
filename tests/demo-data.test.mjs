import {LAND_TYPE_OPTIONS,LAND_POSITION_OPTIONS,LAND_ZONE_OPTIONS} from '../dist/land-attributes.js';
/** Fictional hosted-test catalog compatibility and non-destructive batch identities. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {DEFAULT_BATCH, createDemoCatalog, DEMO_USERS, DEMO_FIXTURES, DEMO_PASSWORD, FEEDBACK_TEST_SCENARIO, DEMO_NEIGHBORHOOD_SCENARIO, DEMO_STREET_SCENARIO, DEMO_PUBLIC_BUDGET_SCENARIO, DEMO_ACTIVITY_SCENARIOS, DEMO_LIFECYCLE_SCENARIOS, DEMO_PUBLIC_ADDRESSES, DEMO_CONSTRUCTION_REFERENCE_YEAR} from '../scripts/gcp/demo-data.mjs';
import {getLocation, isPropertyLocation, locations} from '../dist/locations.js';
import {CONDITION_OPTIONS, normalizePropertyAttributes, normalizeSearchAttributes} from '../dist/attributes.js';
import {isCompatible} from '../dist/model.js';
import {canInteract} from '../dist/accounts.js';
import {ENERGY_RATINGS} from '../dist/energy-rating.js';
import {evaluateMatch} from '../dist/matching.js';

const isActivityUser=user=>user.key.startsWith('activity');
// Named lifecycle workspaces supplement the original inventory; they are not ordinary ad copy.
const isLifecycleFixture=fixture=>/^lifecycle-|^activity(?:buyer|seller)-(?:lifecycle|empty)-/.test(fixture.key);
const isScenarioUser=user=>user.key.startsWith('feedbackseller')||user.key.startsWith('feedbackbuyer');
const oldUsers = ['anna','peter','eszter'];
const postalStreets=new Map(JSON.parse(gunzipSync(readFileSync(new URL('../dist/data/streets.json.gz',import.meta.url)))).slice(1).map(street=>[street.id,street]));
const oldFixtures = [
  'peter-pozsonyi','peter-rozsadomb','peter-debrecen','anna-solymar-house',
  'eszter-pilisvorosvar-house','eszter-ujlipotvaros','anna-budapest','anna-debrecen','peter-house','eszter-buda'
];
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const kind = (catalog,name) => catalog.fixtures.filter(fixture=>fixture.kind===name);
const property = fixture => ({...fixture.input,ownerId:fixture.owner,id:fixture.key});
const search = fixture => ({...fixture.input,ownerId:fixture.owner,id:fixture.key});
const canPair=(catalog,left,right)=>canInteract(catalog.users.find(user=>user.key===left.owner)?.accountType,catalog.users.find(user=>user.key===right.owner)?.accountType);

test('the canonical budget example demonstrates private80/public70 against a75million home in either batch',()=>{
 for(const batch of [DEFAULT_BATCH,'budget-trial']){
  const catalog=createDemoCatalog(batch),suffix=batch===DEFAULT_BATCH?'':`--${batch}`;
  const find=(key,kind)=>catalog.fixtures.find(item=>item.key===key.replace(new RegExp(`-${kind}$`),suffix+`-${kind}`));
  const home=find(DEMO_PUBLIC_BUDGET_SCENARIO.property,'property'),request=find(DEMO_PUBLIC_BUDGET_SCENARIO.search,'search');
  assert.equal(home.input.price,75_000_000);assert.equal(request.input.maxPrice,80_000_000);assert.equal(request.input.publicMaxPrice,70_000_000);
  assert.ok(canPair(catalog,home,request));
  assert.equal(evaluateMatch(property(home),search(request)).score,100);
  const seller=evaluateMatch(property(home),search(request),{perspective:'seller'});
  assert.equal(seller.isExact,false);assert.ok(seller.score<100);
  assert.doesNotMatch(home.input.title+' '+home.input.description+' '+request.input.title+' '+request.input.description,/80[\s.,]*000[\s.,]*000|80\s*(?:M|millió)/i);
 }
});

test('default catalog includes seventeen accounts, four agents, a feedback trial and substantial mixed-role inventory',()=>{
 const catalog=createDemoCatalog();
 assert.equal(DEFAULT_BATCH,'alap');assert.deepEqual(DEMO_USERS,catalog.users);assert.deepEqual(DEMO_FIXTURES,catalog.fixtures);
 assert.equal(catalog.users.length,17);assert.equal(catalog.users.filter(user=>user.accountType==='agent').length,4);
 assert.equal(kind(catalog,'property').length,539);assert.equal(kind(catalog,'search').length,557);
 assert.equal(new Set(catalog.users.map(user=>user.email)).size,catalog.users.length);
 assert.equal(new Set(catalog.users.map(user=>user.key)).size,catalog.users.length);
 assert.equal(new Set(catalog.fixtures.map(fixture=>fixture.key)).size,catalog.fixtures.length);
 assert.equal(new Set(catalog.fixtures.map(fixture=>fixture.input.title)).size,catalog.fixtures.length,'Natural titles remain individually identifiable, including for the optional idempotent importer');
 for(const user of catalog.users){
  const own=catalog.fixtures.filter(fixture=>fixture.owner===user.key);
  if(isScenarioUser(user))assert.equal(own.filter(item=>!['Telek','Üzlethelyiség'].includes(item.input.type)).length,1,'Each feedback test account has one unambiguous role');
  else{assert.ok(own.some(fixture=>fixture.kind==='property'));assert.ok(own.some(fixture=>fixture.kind==='search'));}
  assert.ok(own.some(fixture=>fixture.key===user.active.key&&fixture.kind===user.active.kind));
  for(const kind of ['property','search'])assert.equal(own.filter(fixture=>fixture.kind===kind&&fixture.input.type==='Üzlethelyiség').length,1);
  if(isActivityUser(user)){
   const counts={activitybuyer:[14,15],activityseller:[14,2],activityagent:[2,2]}[user.key];
   assert.equal(own.filter(item=>!isLifecycleFixture(item)&&item.kind==='property').length,counts[0]+3);assert.equal(own.filter(item=>!isLifecycleFixture(item)&&item.kind==='search').length,counts[1]+3);
   assert.equal(user.startingCredits,500,'Long incoming-interest scenarios have an explicit test-only credit allocation');
  }
  if(!oldUsers.includes(user.key)&&!isScenarioUser(user)&&!isActivityUser(user)){
   assert.equal(own.filter(fixture=>!fixture.key.startsWith('regional-')&&!fixture.key.startsWith('activity')&&!fixture.key.startsWith('land-')&&!fixture.key.startsWith('commercial-')&&!isLifecycleFixture(fixture)).length,24,'Keep the existing matching inventory while adding diverse activity counterparties');
   assert.ok(own.length>=76,'Distribute the added regional examples across the existing accounts');
  }
  if(user.accountType==='agent')assert.equal(user.active.kind,'search','Agent accounts must open directly into the 1-credit search flow');
 }
});

test('every canonical account has a fictional phone usable by the required registration flow',()=>{
 for(const user of createDemoCatalog().users){
  assert.equal(typeof user.phone,'string');assert.ok(user.phone.trim().length>0&&user.phone.length<=40,user.key);
  assert.match(user.phone,/^\+36 30 555 /,user.key);
 }
});

test('canonical test accounts store explicit given and family names without a duplicate full name',()=>{
 for(const batch of [DEFAULT_BATCH,'names-trial']){
  for(const user of createDemoCatalog(batch).users){
   assert.equal(typeof user.firstName,'string',user.key);assert.ok(user.firstName.trim(),user.key);
   assert.equal(typeof user.lastName,'string',user.key);
   assert.equal(Object.hasOwn(user,'name'),false,'The full display name is derived from the structured fields');
   assert.doesNotMatch(user.firstName+user.lastName,/names-trial/,'Batch identifiers do not become part of a person’s name');
  }
 }
 const anna=createDemoCatalog().users.find(user=>user.key==='anna');
 assert.equal(anna.firstName,'Anna');assert.equal(anna.lastName,'Kovács');
});

test('canonical properties store nullable years and accuracy while searches expose the three financing choices',()=>{
 const catalog=createDemoCatalog(),properties=kind(catalog,'property').map(item=>item.input),searches=kind(catalog,'search').map(item=>item.input);
 assert.equal(DEMO_CONSTRUCTION_REFERENCE_YEAR,2026,'The archived fixture sample must not drift during a later build');
 for(const input of properties){
  assert.equal(Object.hasOwn(input,'constructionAge'),false,'Do not package the obsolete age-category property column');
  assert.ok(input.constructionYear==null||Number.isInteger(input.constructionYear)&&input.constructionYear>=1950&&input.constructionYear<=DEMO_CONSTRUCTION_REFERENCE_YEAR);
  assert.equal(typeof input.constructionYearExact,'boolean');
  if(input.constructionYear==null||input.constructionYear===1950)assert.equal(input.constructionYearExact,false);
 }
 assert.ok(properties.some(input=>input.constructionYear==null));assert.ok(properties.some(input=>input.constructionYear===1950));
 assert.ok(properties.some(input=>input.constructionYearExact));assert.ok(properties.some(input=>input.constructionYear>1950&&!input.constructionYearExact));
 assert.ok(new Set(properties.map(input=>input.constructionYear).filter(Boolean)).size>=40,'The year slider needs realistically varied examples');
 const ageGroups=new Set(properties.filter(input=>input.constructionYear!=null).map(input=>{const age=DEMO_CONSTRUCTION_REFERENCE_YEAR-input.constructionYear;return age<10?0:age<=30?1:age<=40?2:age<=50?3:4;}));
 assert.equal(ageGroups.size,5);
 assert.deepEqual(new Set(searches.map(input=>input.financing)),new Set(['Önerő','Főként önerő','Hitel']));
 const elevatorExamples=searches.filter(input=>input.higherFloorWithElevator);assert.equal(elevatorExamples.length,6);assert.ok(elevatorExamples.every(input=>input.type==='Lakás'&&input.floors?.length>0));
});

test('activity buyer and seller have coherent seen and unseen expired requests in both their active and second profiles',()=>{
 for(const batch of [DEFAULT_BATCH,'expiry-trial']){
  const catalog=createDemoCatalog(batch),suffix=batch===DEFAULT_BATCH?'':`--${batch}`,byKey=new Map(catalog.fixtures.map(item=>[item.key,item]));
  const allExpired=catalog.activityScenarios.filter(item=>(item.minutesAgo??0)>=14*24*60),expired=allExpired.filter(item=>item.key.startsWith('activity-expired-'));
  assert.equal(expired.length,8);assert.equal(expired.filter(item=>item.recipientSeen).length,4);
  for(const [owner,kind,keys] of [['activitybuyer','search',['activitybuyer-search-1','activitybuyer-search-2']],['activityseller','property',['activityseller-property-1','activityseller-property-2']]]){
   for(const key of keys){
    const rows=expired.filter(item=>item[kind]===key+suffix);
    assert.equal(rows.length,2,owner+' needs expired rows after switching profiles too');
    assert.deepEqual(new Set(rows.map(item=>item.recipientSeen)),new Set([false,true]));
    for(const row of rows){assert.deepEqual(row.actors,[kind==='search'?'property':'search']);assert.equal(row.readIncoming,row.recipientSeen);assert.ok(row.minutesAgo>=16*24*60&&row.minutesAgo<=24*24*60);assert.equal(byKey.get(row[kind]).owner,owner+suffix);}
   }
  }
  const refunds=allExpired.filter(item=>!item.recipientSeen&&!item.rejectedBy&&item.actors[0]==='property');
  assert.equal(refunds.length,3,'Only unseen requests with an original positive charge receive a credit refund');
  const cost=(actor,owner)=>actor==='property'?2:catalog.users.find(user=>user.key===owner).accountType==='agent'?1:0;
  const charges=catalog.activityScenarios.flatMap(item=>item.actors.map(actor=>cost(actor,byKey.get(item[actor]).owner))).filter(value=>value>0);
  assert.equal(charges.length,208);assert.equal(17+1+charges.length+refunds.length,229,'Starting grants, one feedback package, charges and refund receipts reconcile');
  const initial=catalog.users.reduce((sum,user)=>sum+(user.startingCredits??100),0),feedback=catalog.feedbackScenarios.reduce((sum,item)=>sum+item.size,0);
  assert.equal(initial-feedback-charges.reduce((sum,value)=>sum+value,0)+refunds.length*2,2513);
 }
});

test('active buyer and seller outgoing lists include independent rejected, seen-expired and unseen-expired requests',()=>{
 for(const batch of [DEFAULT_BATCH,'outgoing-states-trial']){
  const catalog=createDemoCatalog(batch),suffix=batch===DEFAULT_BATCH?'':`--${batch}`,byKey=new Map(catalog.fixtures.map(item=>[item.key,item])),matched=catalog.activityScenarios.filter(item=>item.actors.length===2);
  for(const [role,actor] of [['buyer','search'],['seller','property']]){
   const user=catalog.users.find(item=>item.key===`activity${role}`+suffix),rows=catalog.activityScenarios.filter(item=>item[actor]===user.active.key&&item.actors[0]===actor&&item.actors.length===1);
   const rejected=rows.filter(item=>item.rejectedBy),expired=rows.filter(item=>(item.minutesAgo??0)>=14*1440);
   assert.equal(rejected.length,1);assert.equal(rejected[0].rejectedBy,actor==='search'?'property':'search');assert.ok(rejected[0].recipientSeen&&rejected[0].readIncoming);assert.ok(rejected[0].minutesAgo>=2*1440);
   assert.equal(expired.length,2);assert.deepEqual(new Set(expired.map(item=>item.recipientSeen)),new Set([false,true]));
   assert.ok(rows.some(item=>!item.rejectedBy&&(item.minutesAgo??0)<14*1440),'Pending outgoing examples remain visible too');
   for(const item of [...rejected,...expired])assert.ok(!matched.some(match=>match.property===item.property&&byKey.get(match.search).owner===byKey.get(item.search).owner||match.search===item.search&&byKey.get(match.property).owner===byKey.get(item.property).owner),'Historical outgoing examples must not be hidden by another-profile contact');
  }
 }
});

test('canonical search room bounds round up to whole rooms while property half rooms remain exact',()=>{
 for(const batch of [DEFAULT_BATCH,'room-bounds-trial']){
  const catalog=createDemoCatalog(batch),suffix=batch===DEFAULT_BATCH?'':`--${batch}`;
  for(const fixture of kind(catalog,'search')){
   for(const field of ['minRooms','maxRooms']){
    const value=fixture.input[field];
    assert.ok(value==null||Number.isInteger(value)&&value>=1,`${fixture.key}: ${field} is a nullable positive whole-room bound`);
   }
  }
  assert.equal(catalog.fixtures.find(item=>item.key==='activityagent-search-1'+suffix).input.minRooms,3);
  assert.equal(catalog.fixtures.find(item=>item.key==='reka'+suffix+'-budapest-search-4').input.minRooms,4);
  assert.equal(catalog.fixtures.find(item=>item.key==='regional-hu110-haz-1'+suffix+'-search').input.maxRooms,3);
  const home=catalog.fixtures.find(item=>item.key==='regional-hu110-haz-1'+suffix+'-property').input;
  assert.equal(home.rooms,1.5);assert.equal(home.wholeRooms,1);assert.equal(home.halfRooms,1);
 }
});

test('original accounts, active selections and original criteria survive explicit neighborhood, required-attribute and fictional address corrections',()=>{
 const catalog=createDemoCatalog();
 assert.equal(DEMO_PASSWORD,'OtthonraDemo2026!');
 const legacyUsers=catalog.users.filter(user=>oldUsers.includes(user.key)).map(user=>{assert.equal(user.accountType,'private');return {key:user.key,name:[user.lastName,user.firstName].filter(Boolean).join(' '),email:user.email,phone:user.phone,active:user.active};});
 assert.equal(hash(legacyUsers),'6e6e71428372a5f3fca6303b5ad32e6b1308e79b4e439b73c917e12190cf52a8');
 const legacyFixtures=catalog.fixtures.filter(fixture=>oldFixtures.includes(fixture.key)).map(fixture=>{
  const {street,streetId,houseNumber,postalCode,hideStreet,hideHouseNumber,buildingFloors,isAttic,constructionYear,constructionYearExact,...input}=fixture.input;
  if(fixture.kind==='property'){
   assert.ok(CONDITION_OPTIONS.includes(input.condition));
   input.condition=fixture.key==='peter-pozsonyi'?'Felújított':'Jó állapotú'; // Only the canonical condition spelling intentionally changed.
  }
  if(fixture.kind==='search'){assert.equal(input.financing,'Önerő');input.financing='Tesztként megadott saját forrás';} // Preserve the frozen pre-choice spelling only in this legacy fingerprint.
  if(fixture.key==='peter-debrecen'){
   assert.equal(input.neighborhood,'Nagyerdő','The original Debrecen fixture now names its intended canonical quarter');
   input.neighborhood='Nagyerdő környéke'; // Normalize only this intentional correction for the frozen legacy baseline.
  }
  return {...fixture,input};
 });
 assert.equal(hash(legacyFixtures),'ab21f1aabe76a260775dca9ee14cf587b318df357751dce8e44ebc0fb346dcca');
});

test('every named fixture quarter is canonical in its own city, including the corrected Debrecen and Hajdúsámson examples',()=>{
 for(const batch of [DEFAULT_BATCH,'quarter-trial']){
  const catalog=createDemoCatalog(batch),suffix=batch===DEFAULT_BATCH?'':`--${batch}`;
  const named=kind(catalog,'property').filter(fixture=>fixture.input.neighborhood);
  for(const fixture of named){
   const matches=locations.filter(location=>location.kind==='neighborhood'&&location.city===fixture.input.city&&location.name===fixture.input.neighborhood);
   assert.equal(matches.length,1,`${fixture.key}: ${fixture.input.neighborhood} must name one canonical quarter in ${fixture.input.city}`);
  }
  const corrected=[['Debrecen','Nagyerdő','neighborhood:30c36d292fe81bc8165c0e41',8],['Hajdúsámson','Sámsonkert','neighborhood:28e667be3700f728415d51f3',9]];
  for(const [city,name,id,count] of corrected){
   const fixtures=named.filter(fixture=>fixture.input.city===city&&fixture.input.neighborhood===name);
   assert.equal(fixtures.length,count,`${city}: preserve the corrected named-quarter inventory`);
   assert.equal(getLocation(id)?.name,name);assert.equal(getLocation(id)?.city,city);
  }
  assert.equal(catalog.fixtures.find(fixture=>fixture.key===`kata-kozvetito${suffix}-debrecen-1`)?.input.neighborhood,'Nagyerdő');
 }
});

test('already exhausted original default profiles receive dozens of new eligible counterparties including exact matches',()=>{
 const catalog=createDemoCatalog(), fresh=catalog.fixtures.filter(fixture=>!oldUsers.includes(fixture.owner));
 const locate=key=>catalog.fixtures.find(fixture=>fixture.key===key);
 const checks=[
  ['anna-budapest','search',72],['eszter-buda','search',36],['peter-pozsonyi','property',36],
  ['peter-rozsadomb','property',54],['anna-solymar-house','property',36],['peter-house','search',18],
  ['anna-debrecen','search',18]
 ];
 for(const [key,activeKind,minimum] of checks){
  const active=locate(key);
  const evaluate=fixture=>activeKind==='search'?evaluateMatch(property(fixture),search(active)):
   evaluateMatch(property(active),search(fixture),{perspective:'seller'});
  const matches=fresh.filter(fixture=>fixture.kind!==activeKind&&canPair(catalog,active,fixture)&&evaluate(fixture).eligible&&evaluate(fixture).score>=20);
  assert.ok(matches.length>=minimum,`${key} must get at least ${minimum} new matches, got ${matches.length}`);
  assert.ok(matches.some(fixture=>evaluate(fixture).isExact),`${key} retains exact recommendations as well as varied partial matches`);
  assert.ok(matches.some(fixture=>catalog.users.find(user=>user.key===fixture.owner).accountType==='agent'),`${key} needs agent counterparties`);
  assert.ok(matches.some(fixture=>catalog.users.find(user=>user.key===fixture.owner).accountType==='private'),`${key} needs private counterparties`);
 }
});

test('new accounts have compatible initial recommendations and agent searches can like the original seller property',()=>{
 const catalog=createDemoCatalog();
 const peter=property(catalog.fixtures.find(fixture=>fixture.key==='peter-pozsonyi'));
 for(const user of catalog.users.filter(user=>!oldUsers.includes(user.key))){
  const active=catalog.fixtures.find(fixture=>fixture.key===user.active.key);
  const evaluate=fixture=>active.kind==='search'?evaluateMatch(property(fixture),search(active)):
   evaluateMatch(property(active),search(fixture),{perspective:'seller'});
  const matches=catalog.fixtures.filter(fixture=>fixture.kind!==active.kind&&canPair(catalog,active,fixture)&&evaluate(fixture).eligible&&evaluate(fixture).score>=20);
  assert.ok(matches.length>=(isScenarioUser(user)?1:30),`${user.key} needs its initial recommendations`);
  assert.ok(matches.some(fixture=>evaluate(fixture).isExact),`${user.key} retains perfect matches before the partial consent gate`);
  if(isScenarioUser(user))assert.equal(matches.length,1,'The feedback trial must start at its dedicated counterpart');
  if(user.accountType==='agent'){assert.ok(matches.every(fixture=>catalog.users.find(owner=>owner.key===fixture.owner).accountType==='private'),'Agent examples must receive only private counterparties');assert.ok(isCompatible(peter,search(active)),`${user.key} must match the original seller for the 1-credit test`);}
 }
});

test('all fixture locations, categories, room compositions and house requirements are valid API data',()=>{
 const catalog=createDemoCatalog();
 for(const fixture of catalog.fixtures){
  const input=fixture.input;
  assert.ok(catalog.users.some(user=>user.key===fixture.owner));
  assert.equal(typeof input.title,'string');assert.ok(input.title.trim().length>0&&input.title.length<=150);
  assert.match(input.description,/Kitalált tesztadat/);
  assert.equal(Object.hasOwn(input,'ownerAccountType'),false,'The server must derive owner roles');
  if(fixture.kind==='property'){
   if([DEMO_STREET_SCENARIO.firstProperty,DEMO_STREET_SCENARIO.secondProperty].includes(fixture.key)){
    const first=fixture.key===DEMO_STREET_SCENARIO.firstProperty;
    assert.equal(input.streetId,first?DEMO_STREET_SCENARIO.firstId:DEMO_STREET_SCENARIO.secondId);
    assert.equal(input.street,first?DEMO_STREET_SCENARIO.firstName:DEMO_STREET_SCENARIO.secondName);
   }
   const street=postalStreets.get(input.streetId);
   assert.ok(street,fixture.key+' requires a real catalogue street');
   assert.equal(input.street,street.streetName);assert.equal(input.city,street.city);
   assert.ok(street.postalCodes.includes(input.postalCode));
   assert.match(input.houseNumber,/^[1-9][0-9]*(?:[/-][0-9A-Z]+)?$/);assert.notEqual(input.houseNumber,'99999');
   const source=DEMO_PUBLIC_ADDRESSES.find(address=>address.locationId===input.locationId&&address.streetId===input.streetId&&address.houseNumber===input.houseNumber&&address.postalCode===input.postalCode);
   assert.ok(source,fixture.key+' requires an actual archived address, not just an invented house number on a valid street');
   assert.match(source.sourceUrl,/^https:\/\/www\.openstreetmap\.org\/(?:node|way)\/[1-9][0-9]*$/);
   assert.ok(source.latitude>=45.7&&source.latitude<=48.6&&source.longitude>=16&&source.longitude<=23);
   assert.doesNotMatch(input.street,/OTTHONRA TEST|Fiktív/i);
   assert.equal(Object.hasOwn(input,'latitude'),false);assert.equal(Object.hasOwn(input,'longitude'),false);
   assert.equal(Object.hasOwn(input,'neighborhoodIds'),false,'Fixture membership must come from MySQL polygon checks');
   assert.ok(isPropertyLocation(getLocation(input.locationId)),fixture.key);
   const normalized=normalizePropertyAttributes(input,{strict:true});
   if(input.type==='Telek')assert.equal(input.condition,'');else assert.ok(CONDITION_OPTIONS.includes(input.condition),fixture.key+' requires a canonical condition');
   if(input.type==='Lakás'){
    assert.ok(Number.isInteger(input.floor)||input.floor===0.5,fixture.key+' requires a precise floor');
    assert.ok(Number.isInteger(input.buildingFloors)&&input.buildingFloors>=Math.max(0,Math.ceil(input.floor)),fixture.key+' requires a consistent building floor count');
   }else if(input.type==='Üzlethelyiség'){
    if(input.floor!=null)assert.ok(Number.isInteger(input.floor)||input.floor===0.5);
    if(input.buildingFloors!=null)assert.ok(Number.isInteger(input.buildingFloors)&&input.buildingFloors>=Math.max(0,Math.ceil(input.floor??0)));
   }else{assert.equal(input.floor,null);assert.equal(input.buildingFloors,null);}
   assert.equal(normalized.rooms,input.rooms);assert.ok(input.price>0);assert.ok(input.area>0);assert.ok(['Telek','Üzlethelyiség'].includes(input.type)?input.rooms===0:input.rooms>0);
   assert.ok(input.images.every(url=>new URL(url).protocol==='https:'));
   if(input.type==='Ház'){assert.ok(input.lotArea>0);assert.equal(input.floor,null);assert.equal(input.balcony,false);assert.equal(input.elevator,false);}
   else assert.equal(input.lotArea,null);
   if(input.wholeRooms!=null||input.halfRooms!=null){assert.ok(Number.isInteger(input.wholeRooms));assert.ok(Number.isInteger(input.halfRooms));assert.equal(input.rooms,input.wholeRooms+input.halfRooms/2);}
  }else{
   assert.ok(input.locationIds.length>0);assert.ok(input.locationIds.every(id=>getLocation(id)),fixture.key);
   assert.doesNotThrow(()=>normalizeSearchAttributes(input,{strict:true}));
   for(const [min,max] of [['minPrice','maxPrice'],['minArea','maxArea'],['minRooms','maxRooms']]){
    assert.ok(input[min]==null||input[min]>=0);assert.ok(input[max]==null||input[max]>0);assert.ok(input[min]==null||input[max]==null||input[min]<=input[max]);
   }
  }
 }
});

test('the same deployed catalog exposes two quarters and a mixed town search without changing inventory counts',()=>{
 const catalog=createDemoCatalog(),scenario=DEMO_NEIGHBORHOOD_SCENARIO;
 const find=key=>catalog.fixtures.find(item=>item.key===key);
 const venkert=find(scenario.venkertProperty),sestakert=find(scenario.sestakertProperty);
 assert.equal(venkert.input.city,'Debrecen');assert.equal(sestakert.input.city,'Debrecen');
 assert.equal(venkert.input.neighborhood,'Vénkert');assert.equal(sestakert.input.neighborhood,'Sestakert');
 assert.notEqual(venkert.input.houseNumber,'99999');assert.notEqual(sestakert.input.houseNumber,'99999');
 assert.match(venkert.input.description,/Szintetikus.*nem Google/);assert.match(sestakert.input.description,/Szintetikus.*nem Google/);
 assert.deepEqual(find(scenario.quarterSearch).input.locationIds,[scenario.venkertId,scenario.sestakertId]);
 assert.deepEqual(find(scenario.mixedSearch).input.locationIds,[scenario.venkertId,'city:Hajdúsámson']);
 assert.notEqual(venkert.owner,find(scenario.quarterSearch).owner);assert.notEqual(sestakert.owner,find(scenario.quarterSearch).owner);
 assert.ok(find(scenario.quarterSearch).input.locationIds.every(id=>getLocation(id)), 'Both quarter IDs must resolve from the shipped metadata');
});

test('the shipped catalog includes two exact street choices and a mixed street-town OR search',()=>{
 const catalog=createDemoCatalog(),scenario=DEMO_STREET_SCENARIO,find=key=>catalog.fixtures.find(item=>item.key===key);
 const first=find(scenario.firstProperty),second=find(scenario.secondProperty);
 assert.equal(first.input.streetId,scenario.firstId);assert.equal(second.input.streetId,scenario.secondId);
 assert.deepEqual(find(scenario.streetSearch).input.locationIds,[scenario.firstId,scenario.secondId]);
 assert.deepEqual(find(scenario.mixedSearch).input.locationIds,[scenario.firstId,'city:Hajdúsámson']);
 for(const item of [first,second]){
  assert.notEqual(item.input.houseNumber,'99999');assert.match(item.input.description,/nem Google/);
  assert.ok(isCompatible(property(item),search(find(scenario.streetSearch))));
 }
 assert.ok(isCompatible(property(first),search(find(scenario.mixedSearch))));
 assert.equal(isCompatible(property(second),search(find(scenario.mixedSearch))),false);
 assert.ok(find(scenario.streetSearch).input.locationIds.every(id=>getLocation(id)?.kind==='street'));
});

test('named batches have new account and fixture identities while keeping the original three accounts untouched',()=>{
 const original=createDemoCatalog(), next=createDemoCatalog('november-uj');
 assert.deepEqual(next.users.slice(0,3),original.users.slice(0,3));assert.deepEqual(next.fixtures.slice(0,10),original.fixtures.slice(0,10));
 const oldEmails=new Set(original.users.slice(3).map(user=>user.email)),oldKeys=new Set(original.fixtures.slice(10).filter(fixture=>!oldUsers.includes(fixture.owner)).map(fixture=>fixture.key));
 assert.ok(next.users.slice(3).every(user=>!oldEmails.has(user.email)&&user.email.includes('+november-uj@')));
 assert.ok(next.fixtures.slice(10).every(fixture=>!oldKeys.has(fixture.key)));
 for(const row of next.fixtures.filter(fixture=>fixture.input.type==='Telek'&&oldUsers.includes(fixture.owner)))assert.deepEqual(row,original.fixtures.find(fixture=>fixture.key===row.key),'Original accounts keep their existing land samples across optional named batches');
 const nextScenario=next.feedbackScenarios[0];
 assert.equal(next.feedbackScenarios.length,1);assert.equal(nextScenario.size,10);
 for(const [key,ownerKey] of [[nextScenario.property,nextScenario.seller],[nextScenario.search,nextScenario.buyer]]){
  assert.ok(next.users.some(user=>user.key===ownerKey));
  assert.equal(next.fixtures.find(fixture=>fixture.key===key)?.owner,ownerKey,'Named batches must preserve their own scenario links');
 }
 assert.deepEqual(createDemoCatalog('november-uj'),next,'A named batch must stay deterministic across reruns');
 next.users[3].firstName='Edited in caller';next.fixtures[10].input.images.push('https://example.test/image.jpg');
 assert.notEqual(createDemoCatalog('november-uj').users[3].firstName,next.users[3].firstName);
 assert.equal(createDemoCatalog('november-uj').fixtures[10].input.images.length,2,'Caller mutations must not leak into later batches');
 for(const batch of ['',null,1,'UPPER','bad batch','../other','a'.repeat(33),'-start'])assert.throws(()=>createDemoCatalog(batch));
 assert.doesNotThrow(()=>createDemoCatalog('a'.repeat(32)));
 const longestBatch=createDemoCatalog('a'.repeat(32));assert.ok(longestBatch.fixtures.every(item=>item.input.title.length<=150));
});


test('the actual hosted catalog covers every county with visibly different homes and searches',()=>{
 const catalog=createDemoCatalog();
 const regions=JSON.parse(readFileSync(new URL('../backend/Otthonra.Api/Data/regions.json',import.meta.url),'utf8')).regions;
 assert.equal(regions.length,20);
 for(const region of regions){
  const regional=catalog.fixtures.filter(fixture=>fixture.key.startsWith(`regional-${region.id.toLowerCase()}-`));
  const properties=regional.filter(fixture=>fixture.kind==='property'),searches=regional.filter(fixture=>fixture.kind==='search');
  assert.equal(properties.length,12,`${region.label}: property coverage`);
  assert.equal(searches.length,16,`${region.label}: search coverage`);
  for(const fixture of regional){
   const ids=fixture.kind==='property'?[fixture.input.locationId]:fixture.input.locationIds;
   assert.ok(ids.every(id=>region.settlements.includes(getLocation(id)?.city)),`${fixture.key}: canonical county isolation`);
  }
  assert.equal(new Set(properties.map(fixture=>fixture.input.locationId)).size,3,`${region.label}: multiple local places`);
  for(const rows of [properties,searches]){
   assert.deepEqual([...new Set(rows.map(fixture=>fixture.input.type))].sort(),['Ház','Lakás']);
   const values=rows.map(fixture=>fixture.input);
   const propertyRows=rows[0].kind==='property';
   const budgets=values.map(input=>propertyRows?input.price:input.maxPrice);
   const areas=values.map(input=>propertyRows?input.area:input.minArea);
   const rooms=values.map(input=>propertyRows?input.rooms:input.minRooms);
   assert.ok(new Set(budgets).size>=10,`${region.label}: diverse budgets`);
   assert.ok(new Set(areas).size>=10,`${region.label}: diverse floor areas`);
   assert.ok(new Set(rooms).size>=6,`${region.label}: diverse rooms`);
   assert.ok(Math.min(...budgets)<=35_000_000&&Math.max(...budgets)>=200_000_000,`${region.label}: affordable through large budgets`);
   assert.ok(Math.min(...areas)<=30&&Math.max(...areas)>=200,`${region.label}: compact through spacious homes`);
   assert.ok(Math.min(...rooms)<=1.5&&Math.max(...rooms)>=6,`${region.label}: small through large households`);
  }
  assert.ok(searches.some(fixture=>fixture.input.minPrice===null));
  assert.ok(searches.some(fixture=>fixture.input.maxArea===null));
  assert.ok(searches.some(fixture=>fixture.input.maxRooms===null));
  assert.ok(searches.some(fixture=>fixture.input.locationIds.length>1));
  for(const home of properties){
   const request=searches.find(fixture=>fixture.key===home.key.replace(/-property$/,'-search'));
   assert.ok(request,`${home.key}: matching search example exists`);
   assert.notEqual(home.owner,request.owner);
   assert.ok(canPair(catalog,home,request),`${home.key}: account types can interact`);
   assert.ok(isCompatible(property(home),search(request)),`${home.key}: corresponding criteria match`);
  }
 }
});

test('the hosted examples keep addresses private except for explicit street-search and lifecycle review trials',()=>{
 const catalog=createDemoCatalog(),homes=catalog.fixtures.filter(item=>item.kind==='property');
 const streetTrials=new Set([DEMO_STREET_SCENARIO.firstProperty,DEMO_STREET_SCENARIO.secondProperty,...catalog.lifecycleScenarios.filter(item=>item.case==='empty_all_judged').map(item=>item.property)]);
 for(const home of homes){
  const streetTrial=streetTrials.has(home.key);
  assert.equal(home.input.hideStreet,!streetTrial,home.key);
  assert.equal(home.input.hideHouseNumber,true,home.key+' must never publish its fictional house number');
 }
});

test('every region has current energy data and extra focused searches with a compatible home',()=>{
 const catalog=createDemoCatalog(),homes=catalog.fixtures.filter(item=>item.kind==='property'&&item.key.startsWith('regional-'));
 const focused=catalog.fixtures.filter(item=>item.kind==='search'&&item.key.endsWith('-search-focused'));
 assert.equal(focused.length,80,'Four additional search profiles in each of the twenty regions support the denser landing');
 for(const home of homes){assert.equal(home.input.energyRatingScheme,'2023');assert.ok(ENERGY_RATINGS.includes(home.input.energyRating));}
 for(const request of focused){
  const home=homes.find(item=>item.key===request.key.replace(/-search-focused$/,'-property'));
  assert.ok(home);assert.equal(request.input.minEnergyRating,home.input.energyRating);
  assert.ok(isCompatible(property(home),search(request)),request.key+' must satisfy its advertised current energy minimum');
 }
});


test('the feedback trial starts with an isolated exact counterpart and canonical account metadata',()=>{
 const catalog=createDemoCatalog(),scenario=FEEDBACK_TEST_SCENARIO;
 const seller=catalog.users.find(user=>user.key===scenario.seller),buyer=catalog.users.find(user=>user.key===scenario.buyer);
 const home=catalog.fixtures.find(fixture=>fixture.key===scenario.property),query=catalog.fixtures.find(fixture=>fixture.key===scenario.search);
 assert.equal(scenario.size,10);assert.equal(seller.accountType,'private');assert.equal(buyer.accountType,'private');
 assert.equal(seller.email,'visszajelzes-elado@otthonra.local');assert.equal(buyer.email,'visszajelzes-kereso@otthonra.local');
 assert.deepEqual(seller.active,{kind:'property',key:home.key});assert.deepEqual(buyer.active,{kind:'search',key:query.key});
 assert.equal(home.owner,seller.key);assert.equal(query.owner,buyer.key);assert.equal(home.input.type,'Nyaraló');assert.equal(query.input.type,'Nyaraló');
 assert.equal(home.input.locationId,'city:Abádszalók');assert.deepEqual(query.input.locationIds,['city:Abádszalók']);
 assert.ok(isCompatible(property(home),search(query)));
});


test('activity catalog links pending interests and message-bearing mutual pairs for three named workspaces',()=>{
 for(const batch of [DEFAULT_BATCH,'activity-trial']){
  const catalog=createDemoCatalog(batch),suffix=batch===DEFAULT_BATCH?'':`--${batch}`;
  assert.equal(catalog.activityScenarios.length,272);
  if(batch===DEFAULT_BATCH)assert.deepEqual(catalog.activityScenarios,DEMO_ACTIVITY_SCENARIOS);
  const pairs=new Set(),decisions=[];
  const matched=catalog.activityScenarios.filter(item=>item.actors.length===2),byKey=new Map(catalog.fixtures.map(item=>[item.key,item]));
  const blocked=item=>matched.some(match=>match.property===item.property&&byKey.get(match.search).owner===byKey.get(item.search).owner||match.search===item.search&&byKey.get(match.property).owner===byKey.get(item.property).owner);
  for(const scenario of catalog.activityScenarios){
   const home=catalog.fixtures.find(item=>item.key===scenario.property),request=catalog.fixtures.find(item=>item.key===scenario.search);
   assert.equal(home.kind,'property');assert.equal(request.kind,'search');assert.ok(canPair(catalog,home,request));
   for(const perspective of ['buyer','seller']){const result=evaluateMatch(property(home),search(request),{perspective});assert.ok(result.eligible&&result.score>=20,scenario.key);if(!scenario.allowApproximate)assert.equal(result.isExact,true);}
   assert.ok(!pairs.has(home.key+':'+request.key));pairs.add(home.key+':'+request.key);
   assert.ok(scenario.actors.length>=1&&scenario.actors.length<=2);assert.equal(new Set(scenario.actors).size,scenario.actors.length);
   for(const actor of [...scenario.actors,...(scenario.rejectedBy?[scenario.rejectedBy]:[])]){assert.ok(['property','search'].includes(actor));decisions.push({actor,liked:actor!==scenario.rejectedBy,owner:actor==='property'?home.owner:request.owner});}
   if(scenario.actors.length===1){assert.equal(scenario.propertyMessage,undefined);assert.equal(scenario.searchMessage,undefined);}
   else{assert.ok(scenario.propertyMessage.length>0&&scenario.searchMessage.length>0);}
  }
  for(const row of catalog.lifecycleScenarios.filter(item=>item.negativeActor)){
    const home=byKey.get(row.property),request=byKey.get(row.search);
    assert.ok(canPair(catalog,home,request));assert.ok(isCompatible(property(home),search(request)));
    decisions.push({actor:row.negativeActor,liked:false,owner:row.negativeActor==='property'?home.owner:request.owner});
   }
   assert.equal(decisions.length,288);assert.equal(decisions.filter(item=>!item.liked).length,8);
   assert.equal(catalog.activityScenarios.filter(item=>item.actors.length===1).length,264);
  assert.equal(catalog.activityScenarios.filter(item=>item.actors.length===2).length,8);
  for(const [key,expected] of [['activitybuyer',468],['activityseller',440],['activityagent',487]]){
   const user=catalog.users.find(item=>item.key===key+suffix);assert.ok(user);
   const charges=decisions.filter(item=>item.owner===user.key&&item.liked).reduce((sum,item)=>sum+(item.actor==='property'?2:user.accountType==='agent'?1:0),0);
   const refunds=catalog.activityScenarios.filter(item=>item.actors.length===1&&!item.rejectedBy&&!item.recipientSeen&&(item.minutesAgo??0)>=14*1440&&item.actors[0]==='property'&&byKey.get(item.property).owner===user.key).length*2;
   assert.equal(user.startingCredits-charges+refunds,expected);
   const pending=catalog.activityScenarios.filter(item=>item.actors.length===1&&(user.active.kind==='property'?item.property:item.search)===user.active.key&&item.actors[0]!==user.active.kind&&!blocked(item)&&(item.minutesAgo??0)<14*24*60);
   assert.equal(pending.length,key==='activitybuyer'?62:61,'Each active workspace has more than one full page of unanswered interests');
   assert.equal(new Set(pending.map(item=>user.active.kind==='property'?item.search:item.property)).size,pending.length);
  }
  for(const [owner,kind,key,count] of [
   ['activitybuyer','search','activitybuyer-search-2',3],
   ['activitybuyer','search','activitybuyer-seller-search-1',3],
   ['activityseller','property','activityseller-property-2',3],
   ['activityseller','property','activityseller-buyer-property-10',3],
   ['activityagent','search','activityagent-search-2',6]
  ]){
   const profile=catalog.fixtures.find(item=>item.key===key+suffix);
   assert.equal(profile.owner,owner+suffix);assert.equal(profile.kind,kind);
   const pending=catalog.activityScenarios.filter(item=>item.actors.length===1&&item[kind==='property'?'property':'search']===profile.key&&item.actors[0]!==kind&&(item.minutesAgo??0)<14*24*60);
   assert.equal(pending.length,count,'Switching to an additional owned profile has its own unanswered inbox');
   assert.equal(new Set(pending.map(item=>item[kind==='property'?'search':'property'])).size,count);
  }
 }
});

test('activity workspaces cover many people and compatibility bands in both directions with distinct human titles',()=>{
 for(const batch of [DEFAULT_BATCH,'diversity-trial']){
  const catalog=createDemoCatalog(batch),suffix=batch===DEFAULT_BATCH?'':`--${batch}`,fixtures=new Map(catalog.fixtures.map(item=>[item.key,item]));
  for(const key of ['activitybuyer','activityseller']){
   const user=catalog.users.find(item=>item.key===key+suffix),active=user.active;
   const pairs=catalog.activityScenarios.filter(item=>item[active.kind==='search'?'search':'property']===active.key);
   for(const direction of ['incoming','outgoing']){
    const items=pairs.filter(item=>direction==='incoming'?item.actors.length===1&&item.actors[0]!==active.kind:item.actors.includes(active.kind));
    const counterpart=item=>fixtures.get(item[active.kind==='search'?'property':'search']);
    assert.ok(new Set(items.map(item=>counterpart(item).owner)).size>=9,`${key} ${direction}: different people rather than repeated listings by one owner`);
    const scores=items.map(item=>evaluateMatch(property(fixtures.get(item.property)),search(fixtures.get(item.search)),{perspective:active.kind==='property'?'seller':'buyer'}).score);
    assert.ok(scores.includes(100),`${key} ${direction}: exact cases remain available`);
    assert.ok(new Set(scores).size>=(direction==='incoming'?10:4),`${key} ${direction}: visibly different relevance values`);
    assert.ok(scores.some(score=>score<75)&&scores.some(score=>score>=90&&score<100),`${key} ${direction}: both clear and slight mismatches`);
    const titles=items.map(item=>counterpart(item).input.title);
    assert.ok(new Set(titles.map(title=>title.slice(0,20))).size>=(direction==='incoming'?15:7),'Truncated cards still have distinguishable title openings');
    assert.ok(titles.every(title=>!title.startsWith('Aktivitás-próba')),'Prepared activity no longer dictates the visible title');
   }
  }
  const titles=catalog.fixtures.filter(item=>item.kind==='search'&&item.key.startsWith('activity')&&!isLifecycleFixture(item)).map(item=>item.input.title);
  assert.ok(titles.every(title=>/keresek|keresem|keresném|költöznék|szeretnék|vágyom|váltanék|érdekel|megtalálnám/i.test(title)),'Search titles speak in the first person');
 }
});

test('both initially active activity profiles have chats with three people and mixed read state across profiles',()=>{
 const catalog=createDemoCatalog(),byKey=new Map(catalog.fixtures.map(item=>[item.key,item]));
 const matches=catalog.activityScenarios.filter(item=>item.actors.length===2);
 for(const owner of ['activitybuyer','activityseller']){
  const user=catalog.users.find(item=>item.key===owner),field=user.active.kind==='search'?'search':'property';
  const active=matches.filter(item=>item[field]===user.active.key);
  assert.equal(active.length,3);
  assert.equal(new Set(active.map(item=>byKey.get(item[field==='search'?'property':'search']).owner)).size,3);
  const readFlag=field==='search'?'propertyMessageRead':'searchMessageRead';
  assert.equal(active.filter(item=>item[readFlag]).length,1);
  assert.equal(new Set(active.map(item=>item.minutesAgo)).size,3);
  assert.ok(matches.some(item=>item[field]!==user.active.key&&[byKey.get(item.property).owner,byKey.get(item.search).owner].includes(owner)));
 }
 for(const match of matches){
  const property=byKey.get(match.property),search=byKey.get(match.search);
  assert.equal(matches.filter(other=>other.property===match.property&&byKey.get(other.search).owner===search.owner
   ||other.search===match.search&&byKey.get(other.property).owner===property.owner).length,1,'Seeded contacts obey both fixed-profile connection axes');
 }
 const events=new Map(catalog.users.map(user=>[user.key,{total:1,read:0}])); // Initial credit receipt.
 for(const scenario of catalog.activityScenarios){
  const property=byKey.get(scenario.property),search=byKey.get(scenario.search);
  for(const actor of scenario.actors){
   const recipient=events.get(actor==='property'?search.owner:property.owner);
   recipient.total++;recipient.read+=!!scenario.readIncoming;
  }
  if(scenario.actors.length===1&&!scenario.rejectedBy&&(scenario.minutesAgo??0)>=14*24*60&&!scenario.recipientSeen){const actor=scenario.actors[0],owner=actor==='property'?property.owner:search.owner,cost=actor==='property'?2:catalog.users.find(user=>user.key===owner).accountType==='agent'?1:0;if(cost>0)events.get(owner).total++;}
  if(scenario.actors.length!==2)continue;
  events.get(property.owner).total++;events.get(search.owner).total++; // One match receipt per participant.
  for(const [text,read,recipient] of [
   [scenario.propertyMessage,scenario.propertyMessageRead,search.owner],
   [scenario.searchMessage,scenario.searchMessageRead,property.owner]
  ])if(text){events.get(recipient).total++;events.get(recipient).read+=!!read;}
 }
 for(const row of catalog.lifecycleScenarios.filter(item=>item.discoveryNotification)){
   const profile=byKey.get(row.profile);assert.ok(profile);events.get(profile.owner).total++;
  }
  for(const [owner,total,unread] of [['activitybuyer',107,101],['activityseller',104,98],['activityagent',71,70]]){
  const event=events.get(owner);assert.equal(event.total,total);assert.equal(event.total-event.read,unread);
 }
 assert.equal([...events.values()].reduce((sum,event)=>sum+event.total,0),334);
});


test('named lifecycle metadata covers both roles, review-only negatives and opt-in alert history',()=>{
 for(const batch of [DEFAULT_BATCH,'lifecycle-trial']){
  const catalog=createDemoCatalog(batch),suffix=batch===DEFAULT_BATCH?'':`--${batch}`,byKey=new Map(catalog.fixtures.map(item=>[item.key,item]));
  const rows=catalog.lifecycleScenarios;
  assert.equal(rows.length,24);assert.equal(new Set(rows.map(item=>item.key)).size,rows.length);
  if(batch===DEFAULT_BATCH)assert.deepEqual(rows,DEMO_LIFECYCLE_SCENARIOS);
  const cases=['empty_all_judged','empty_initial','incoming_expired_seen','incoming_expired_unseen','incoming_pending','incoming_rejected_expired','incoming_rejected_open','outgoing_expired_seen','outgoing_expired_unseen','outgoing_pending','outgoing_rejected'];
  for(const owner of ['activitybuyer','activityseller']){
   const own=rows.filter(item=>byKey.get(item.profile)?.owner===owner+suffix);
   assert.equal(own.length,12);assert.deepEqual([...new Set(own.map(item=>item.case))].sort(),cases);
  }
  for(const row of rows){
   const profile=byKey.get(row.profile);assert.ok(profile,row.key+' owns an existing profile');
   if(row.activityScenario){
    const source=catalog.activityScenarios.find(item=>item.key===row.activityScenario);assert.ok(source,row.key+' references actual activity');
    assert.equal(source[profile.kind],profile.key);
    if(row.case==='incoming_rejected_open'||row.case==='incoming_rejected_expired'){
     assert.equal(source.rejectedBy,profile.kind);assert.equal(source.actors.length,1);assert.notEqual(source.actors[0],profile.kind);
     assert.equal((source.minutesAgo??0)<14*1440,row.case==='incoming_rejected_open');
    }
   }
   if(row.case==='empty_initial'){
    assert.equal(typeof row.discoveryAlertsEnabled,'boolean');
    assert.equal(row.negativeActor,undefined);assert.equal(row.discoveryNotification,undefined);
    assert.ok(!catalog.activityScenarios.some(item=>item[profile.kind]===profile.key),'Initial-zero examples have no fabricated judgments');
   }
   if(row.case==='empty_all_judged'){
    const home=byKey.get(row.property),request=byKey.get(row.search);
    assert.equal(row.negativeActor,profile.kind);assert.equal(row[profile.kind==='property'?'property':'search'],profile.key);
    assert.ok(canPair(catalog,home,request));assert.ok(isCompatible(property(home),search(request)));
    assert.ok(!catalog.activityScenarios.some(item=>item.property===home.key&&item.search===request.key),'Review-only passes have no incoming request');
    const exact=kind(catalog,profile.kind==='property'?'search':'property').filter(other=>canPair(catalog,profile,other)&&
     (profile.kind==='property'?isCompatible(property(profile),search(other)):isCompatible(property(other),search(profile))));
    assert.deepEqual(exact.map(item=>item.key),[profile.kind==='property'?request.key:home.key],'One deliberate exact counterpart makes all-judged discovery easy to test');
    assert.equal(row.minutesAgo,2*1440);assert.equal(row.discoveryNotification,true);
   }
  }
  const alertStates=rows.filter(item=>Object.hasOwn(item,'discoveryAlertsEnabled'));
  assert.equal(alertStates.length,6);assert.equal(alertStates.filter(item=>item.discoveryAlertsEnabled).length,3);
  assert.equal(rows.filter(item=>item.negativeActor).length,2);assert.equal(rows.filter(item=>item.discoveryNotification).length,2);
  assert.equal(catalog.fixtures.filter(isLifecycleFixture).length,14);
  for(const home of kind(catalog,'property').filter(isLifecycleFixture))assert.ok(DEMO_PUBLIC_ADDRESSES.some(address=>
   address.locationId===home.input.locationId&&address.streetId===home.input.streetId&&address.houseNumber===home.input.houseNumber&&address.postalCode===home.input.postalCode),
   home.key+' retains an archived real source address');
 }
});


test('every TEST user has varied land sale and search examples with truthful titles and independent land data',()=>{
 for(const batch of [DEFAULT_BATCH,'land-trial']){
  const catalog=createDemoCatalog(batch),land=catalog.fixtures.filter(item=>item.input.type==='Telek');assert.equal(land.length,68);
  for(const user of catalog.users){const own=land.filter(item=>item.owner===user.key);assert.equal(own.filter(item=>item.kind==='property').length,2,user.key);assert.equal(own.filter(item=>item.kind==='search').length,2,user.key);for(const request of own.filter(item=>item.kind==='search'))assert.ok(land.some(home=>home.kind==='property'&&canPair(catalog,home,request)&&isCompatible(property(home),search(request))),user.key+' needs a compatible foreign land seller');}
  for(const home of land.filter(item=>item.kind==='property'))assert.ok(land.some(request=>request.kind==='search'&&canPair(catalog,home,request)&&isCompatible(property(home),search(request))),home.key+' needs a compatible foreign land search');
  const properties=land.filter(item=>item.kind==='property').map(item=>item.input),searches=land.filter(item=>item.kind==='search').map(item=>item.input);
  assert.deepEqual(new Set(properties.map(input=>input.landType)),new Set(LAND_TYPE_OPTIONS));assert.deepEqual(new Set(properties.map(input=>input.landPosition)),new Set(LAND_POSITION_OPTIONS));assert.deepEqual(new Set(properties.map(input=>input.landZone)),new Set(LAND_ZONE_OPTIONS.map(option=>option.value)));
  for(const field of ['landElectricity','landWater','landGas','landSewer'])assert.deepEqual(new Set(properties.map(input=>input[field])),new Set(['','plot','street','none']),field);
  for(const input of properties){assert.deepEqual([input.rooms,input.wholeRooms,input.halfRooms,input.condition,input.floor,input.buildingFloors,input.heatingType,input.lotArea],[0,null,null,'',null,null,'',null]);assert.doesNotMatch(input.title,/szob[aá]|otthon|lakás|nyaraló|\bház\b/i);assert.ok(input.area>=600);}
  for(const input of searches){assert.deepEqual([input.minRooms,input.maxRooms,input.conditions,input.buildings,input.floors,input.heatingTypes,input.balcony,input.elevator],[null,null,[],[],[],[],false,false]);assert.doesNotMatch(input.title,/szob[aá]|otthon|lakás|nyaraló|\bház\b/i);}
 }
});
