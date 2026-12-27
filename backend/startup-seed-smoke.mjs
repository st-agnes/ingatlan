import {withTestAddress} from './smoke-address.mjs';
/** Embedded test fixtures through the actual disposable API. No external importer is used. */
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,chmod} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {DEMO_USERS,DEMO_FIXTURES,DEMO_PASSWORD,FEEDBACK_TEST_SCENARIO,DEMO_NEIGHBORHOOD_SCENARIO,DEMO_ACTIVITY_SCENARIOS,DEMO_LIFECYCLE_SCENARIOS,DEMO_PUBLIC_ADDRESSES} from '../scripts/gcp/demo-data.mjs';
import {TEST_FIXTURE_VERSION} from '../scripts/gcp/export-demo-data.mjs';
import {neighborhoods} from '../dist/neighborhoods-data.js';
import {streetDemoData} from '../dist/street-demo-data.js';
import {constructionAgeForProperty} from '../dist/attributes.js';
import {evaluateMatch} from '../dist/matching.js';
import {canInteract} from '../dist/accounts.js';
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000');
if(origin.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(origin.hostname)||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw new Error('Use only a disposable loopback API.');
const mode=process.argv[3],fixturePath=resolve('.local/startup-seed-fixture.json'),version=TEST_FIXTURE_VERSION;
if(!['--initial','--preserved','--reset','--production'].includes(mode))throw new Error('Choose a startup seed check mode.');
async function api(path,{token,method='GET',body,status=200}={}){
 body=withTestAddress(path,method,body);
 const response=await fetch(new URL('/api'+path,origin),{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 assert.equal(response.status,status,`${method} ${path}: HTTP ${response.status}`);return response.status===204?null:response.json();
}
const health=await api('/health');assert.equal(health.status,'ready');
if(mode==='--production'){assert.equal(health.deployment,'production');assert.equal(health.testCreditsEnabled,false);assert.equal(health.testDataVersion??null,null);}
else{assert.equal(health.deployment,'test');assert.equal(health.testDataVersion,version);}
const agent=DEMO_USERS.find(user=>user.accountType==='agent'),scenario=FEEDBACK_TEST_SCENARIO,scenarioKeys=new Set([scenario.seller,scenario.buyer]);
const quarterAccountKeys=new Set(['reka','bence','julia','marton']);
const activityExpected={activitybuyer:{credits:468,decisions:46,matches:5,ledger:17,notifications:107,unread:101,incoming:64,timely:62},activityseller:{credits:440,decisions:34,matches:4,ledger:33,notifications:104,unread:98,incoming:63,timely:61},activityagent:{credits:487,decisions:9,matches:1,ledger:10,notifications:71,unread:70,incoming:61,timely:61}};
const secondaryInboxes={activitybuyer:[['search','activitybuyer-search-2',4],['search','activitybuyer-seller-search-1',2]],
 activityseller:[['property','activityseller-property-2',4],['property','activityseller-buyer-property-10',3]],activityagent:[['search','activityagent-search-2',5]]};
const accounts=[...DEMO_USERS.slice(0,3),agent,...DEMO_USERS.filter(user=>scenarioKeys.has(user.key)||quarterAccountKeys.has(user.key)||Object.hasOwn(activityExpected,user.key))];
const catalog=key=>DEMO_FIXTURES.find(fixture=>fixture.key===key);
// Derive ordinary participant charges from the declarative graph, rather than
// assuming only the three named activity accounts can have seeded interests.
function expectedAccount(user){
 let decisions=0,charges=0,totalCharged=0,matches=0,refunds=0,totalRefunded=0;
 for(const source of DEMO_ACTIVITY_SCENARIOS){
  for(const kind of source.actors){
   if(catalog(kind==='property'?source.property:source.search).owner!==user.key)continue;
   const cost=kind==='property'?2:user.accountType==='agent'?1:0;
   decisions++;totalCharged+=cost;if(cost>0)charges++;
   if(cost>0&&source.actors.length===1&&!source.rejectedBy&&(source.minutesAgo??0)>=14*1440&&!source.recipientSeen){refunds++;totalRefunded+=cost;}
  }
  if(source.rejectedBy&&catalog(source.rejectedBy==='property'?source.property:source.search).owner===user.key)decisions++;
  if(source.actors.length===2&&[catalog(source.property).owner,catalog(source.search).owner].includes(user.key))matches++;
 }
 for(const source of DEMO_LIFECYCLE_SCENARIOS)if(source.negativeActor&&catalog(source.negativeActor==='property'?source.property:source.search).owner===user.key)decisions++;
 const trialCharge=user.key===scenario.seller?10:0;
 return {credits:(user.startingCredits??100)-totalCharged-trialCharge+totalRefunded,decisions,matches,ledger:1+charges+refunds+(trialCharge?1:0)};
}

function exactActivityRecommendations(user){
 const byKey=new Map(DEMO_FIXTURES.map(row=>[row.key,row])),active=byKey.get(user.active.key),otherKind=active.kind==='property'?'search':'property';
 const matched=DEMO_ACTIVITY_SCENARIOS.filter(row=>row.actors.length===2);
 const judged=new Set(DEMO_ACTIVITY_SCENARIOS.filter(row=>row[active.kind]===active.key&&(row.actors.includes(active.kind)||row.rejectedBy===active.kind)).map(row=>row[otherKind]));
 for(const row of DEMO_LIFECYCLE_SCENARIOS)if(row.profile===active.key&&row.negativeActor===active.kind)judged.add(row[otherKind]);
 return DEMO_FIXTURES.filter(row=>{
  if(row.kind!==otherKind||row.owner===user.key||judged.has(row.key))return false;
  const owner=DEMO_USERS.find(other=>other.key===row.owner);if(!canInteract(user.accountType,owner.accountType))return false;
  if(matched.some(match=>match[active.kind]===active.key&&byKey.get(match[otherKind]).owner===row.owner||match[otherKind]===row.key&&byKey.get(match[active.kind]).owner===user.key))return false;
  const home=active.kind==='property'?active:row,request=active.kind==='search'?active:row;
  return evaluateMatch({...home.input,id:home.key,ownerId:home.owner},{...request.input,id:request.key,ownerId:request.owner},{perspective:active.kind==='property'?'seller':'buyer'}).isExact;
 });
}

async function allNotifications(token){
 const first=await api('/notifications?offset=0&limit=50',{token}),items=[...first.items];let page=first;
 while(page.hasMore){page=await api(`/notifications?offset=${page.offset+page.limit}&limit=50`,{token});assert.equal(page.total,first.total);items.push(...page.items);}
 assert.equal(new Set(items.map(item=>item.id)).size,first.total,'Notification pagination has no repeated or missing receipts');
 const {visitThrough,...stable}=first;return {...stable,items,hasMore:false};
}
async function snapshot(f){return Promise.all(accounts.map(async user=>({key:user.key,profile:await api('/me',{token:f.tokens[user.key]}),entities:await api('/me/entities',{token:f.tokens[user.key]}),ledger:await api('/credits/ledger',{token:f.tokens[user.key]}),matches:await api('/matches',{token:f.tokens[user.key]}),...(Object.hasOwn(activityExpected,user.key)?{notifications:await allNotifications(f.tokens[user.key])}:{})})));}
async function save(f){await mkdir(dirname(fixturePath),{recursive:true});await writeFile(fixturePath,JSON.stringify(f),{mode:0o600});await chmod(fixturePath,0o600);}
function entity(rows,fixture){return (fixture.kind==='property'?rows.entities.properties:rows.entities.searchRequests).find(item=>item.title===fixture.input.title);}
function canonicalNeighborhoods(property){
 assert.deepEqual(property.neighborhoodIds,property.neighborhoods.map(area=>area.id));
 assert.equal(property.neighborhood,property.neighborhoods.map(area=>area.name).join(', '),'Owned, feed and public labels must describe loaded polygon memberships');
 assert.ok(property.neighborhoods.every(area=>area.city===property.city));
}
const signature=rows=>rows.map(({key,...data})=>JSON.stringify(data)).sort().join('\n');
async function seededLanding(){
 // Exercise the actual embedded startup catalog. The separate selector smoke
 // test uses invented API rows and cannot detect an impoverished shipped seed.
 const {regions}=JSON.parse(await readFile(new URL('./Otthonra.Api/Data/regions.json',import.meta.url),'utf8'));
 const {areas}=JSON.parse(await readFile(new URL('../dist/data/agglomerations.json',import.meta.url),'utf8'));
 const cityRegions=new Map(regions.flatMap(region=>region.settlements.map(city=>[city,region.id])));
 const propertyCounts=new Map();for(const fixture of DEMO_FIXTURES.filter(item=>item.kind==='property'&&!item.input.archived)){const id=cityRegions.get(fixture.input.city);propertyCounts.set(id,(propertyCounts.get(id)||0)+1);}
 const labelRegions=new Map([...cityRegions].map(([city,id])=>[city,new Set([id])]));
 for(const roman of ['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII','XIII','XIV','XV','XVI','XVII','XVIII','XIX','XX','XXI','XXII','XXIII'])labelRegions.set(`Budapest ${roman}. kerület`,new Set(['HU110']));
 for(const area of areas)labelRegions.set(`${area.city} és környéke (${area.settlements.length} település)`,new Set(area.settlements.map(city=>cityRegions.get(city))));
 for(const area of neighborhoods)labelRegions.set(area.label,new Set([cityRegions.get(area.city)]));
 for(const street of streetDemoData)labelRegions.set(street.label,new Set([cityRegions.get(street.city)]));
 // Resolve only selected street IDs missing from the small browser-demo list.
 // The real API supplies canonical labels; the archived book only scopes each lookup.
 const knownStreetIds=new Set(streetDemoData.map(street=>street.id));
 const selectedStreetIds=[...new Set(DEMO_FIXTURES.filter(item=>item.kind==='search')
  .flatMap(item=>item.input.locationIds??[]).filter(id=>id.startsWith('street:')))];
 for(const id of selectedStreetIds.filter(id=>!knownStreetIds.has(id))){
  const source=DEMO_PUBLIC_ADDRESSES.find(address=>address.streetId===id);
  assert.ok(source,'Selected fixture street lacks an archived lookup source: '+id);
  const resolved=await api('/streets?q='+encodeURIComponent(source.street)+'&locationId='+encodeURIComponent(source.locationId)+'&limit=12');
  const street=resolved.items.find(item=>item.id===id);
  assert.ok(street,'Selected fixture street is absent from its canonical API search: '+id);
  assert.equal(street.kind,'street');assert.equal(street.city,source.city);
  const regionId=cityRegions.get(street.city);assert.ok(regionId,'Street city lacks a county: '+street.city);
  labelRegions.set(street.label,new Set([regionId]));
 }

 const searchKeys=['href','key','sourceKey','title','type','locations','minPrice','maxPrice','minArea','maxArea','minRooms','maxRooms','ownerAccountType','ownerFirstName','prefill'].sort();
 const propertyKeys=['href','image','key','sourceKey','title','type','location','price','area','wholeRooms','halfRooms','rooms','lotArea','ownerAccountType','ownerFirstName','prefill'].sort();
 const prefillKeys={
  search:['locations','type','minPrice','maxPrice','minArea','maxArea','minRooms','maxRooms','conditions','buildings','constructionAges','views','ceilingHeight','floors','heatingTypes','balcony','elevator','excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden','atticPreference','minEnergyRating','higherFloorWithElevator','moveIn','financing','commercialTypes','landTypes','landPositions','landZones','minBuildability','minBuildingHeight','landElectricityOptions','landWaterOptions','landGasOptions','landSewerOptions'].sort(),
  property:['locations','type','price','area','rooms','wholeRooms','halfRooms','lotArea','condition','building','constructionAge','view','ceilingHeight','floor','heatingType','balcony','elevator','buildingFloors','floorIsUpperRange','airConditioning','privateGarden','isAttic','energyRating','energyRatingScheme','constructionYear','constructionYearExact','commercialType','landType','landPosition','landZone','maxBuildability','maxBuildingHeight','landElectricity','landWater','landGas','landSewer'].sort()
 };
 const energyRatings=['I','H','G','F','E','D','C','B','A','A+','A++','A+++'];
 const sampleSignature=rows=>rows.map(({key,sourceKey,href,...visible})=>JSON.stringify(visible)).sort().join('\n');
 const locationKeys=['id','label','city','district','kind','settlementCount','streetName','postalCodes'].sort();
 const publishedOwners={property:new Map(),search:new Map()};
 for(const fixture of DEMO_FIXTURES){
  const owner=DEMO_USERS.find(user=>user.key===fixture.owner),firstName=owner.firstName;
  const owners=publishedOwners[fixture.kind].get(fixture.input.title)??new Set();
  owners.add(firstName);publishedOwners[fixture.kind].set(fixture.input.title,owners);
 }
 const expectedRegions=regions.map(({id,label})=>({id,label}));
 function check(page,region){
  assert.deepEqual(Object.keys(page).sort(),['properties','region','regions','scope','searches']);
  assert.deepEqual(page.regions,expectedRegions);assert.deepEqual(page.region,{id:region.id,label:region.label});assert.equal(page.scope,'region');
  assert.equal(page.searches.length,16,`${region.id}: the shipped catalog needs sixteen search previews`);
  assert.equal(page.properties.length,Math.min(16,propertyCounts.get(region.id)||0),`${region.id}: show up to sixteen property previews from the shipped county catalog`);
  for(const [kind,items,keys] of [['search',page.searches,searchKeys],['property',page.properties,propertyKeys]]){
   const types=new Set(items.map(row=>row.type));assert.ok(types.has('Ház')&&types.has('Lakás'),`${region.id}: ${kind} previews must include houses and apartments`);assert.ok([...types].every(type=>['Ház','Lakás','Nyaraló','Telek','Üzlethelyiség'].includes(type)));
   for(const [index,row] of items.entries()){
    assert.deepEqual(Object.keys(row).sort(),keys,'Public fixtures must expose only safe teaser fields');
    assert.deepEqual(Object.keys(row.prefill).sort(),prefillKeys[kind],'Nested onboarding seeds must retain their explicit public allowlist');
    if(kind==='search'){
     assert.equal(Object.hasOwn(row.prefill,'sharedGarden'),false,'The removed shared-garden criterion must be absent');
     assert.ok(['','only','exclude'].includes(row.prefill.atticPreference),'Public attic criteria must use the canonical optional choice');
     assert.ok(row.prefill.minEnergyRating===''||energyRatings.includes(row.prefill.minEnergyRating),'Public minimum energy criteria use the current Hungarian scale');
     if(row.type==='Ház')assert.equal(row.prefill.atticPreference,'');
     for(const field of ['excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden','higherFloorWithElevator'])assert.equal(typeof row.prefill[field],'boolean',`Public search ${field} must be a boolean`);
     if(row.type==='Ház')for(const field of ['excludeTopFloor','excludeGroundFloorAndBelow','higherFloorWithElevator'])assert.equal(row.prefill[field],false,'House seeds must not include apartment floor restrictions');
     if(row.type!=='Lakás')for(const field of ['privateGarden'])assert.equal(row.prefill[field],false,'Garden criteria belong only to apartment seeds');
    }else{
     assert.equal(Object.hasOwn(row.prefill,'sharedGarden'),false,'The removed shared-garden metadata must be absent');
     assert.equal(typeof row.prefill.floorIsUpperRange,'boolean','Floor range metadata must remain explicit and public');
     assert.equal(typeof row.prefill.constructionYearExact,'boolean');assert.equal(row.prefill.constructionAge,constructionAgeForProperty(row.prefill));
     assert.ok(row.prefill.constructionYear===null||Number.isInteger(row.prefill.constructionYear)&&row.prefill.constructionYear>=1950&&row.prefill.constructionYear<=new Date().getUTCFullYear());
     if(row.prefill.floorIsUpperRange)assert.equal(row.prefill.floor,9);
     if(row.type==='Ház')assert.equal(row.prefill.floorIsUpperRange,false);
     assert.ok(row.prefill.buildingFloors===null||Number.isInteger(row.prefill.buildingFloors)&&row.prefill.buildingFloors>=0&&row.prefill.buildingFloors<=200,'Public building floor count must be null or a bounded integer');
     for(const field of ['balcony','airConditioning','privateGarden','isAttic'])assert.ok(row.prefill[field]===null||typeof row.prefill[field]==='boolean',`Public property ${field} must preserve boolean versus unknown`);
     if(row.type==='Ház'){assert.equal(row.prefill.buildingFloors,null,'House seeds must not include an apartment building floor count');assert.equal(row.prefill.balcony,null);assert.equal(row.prefill.isAttic,null);}
     assert.ok(['','2023'].includes(row.prefill.energyRatingScheme));
     if(row.prefill.energyRatingScheme==='2023')assert.ok(energyRatings.includes(row.prefill.energyRating));else assert.equal(row.prefill.energyRating,'','Unknown legacy schemes must not masquerade as a current energy grade');
     assert.equal(typeof row.image,'string');
     if(row.image){const image=new URL(row.image);assert.equal(image.protocol,'https:');assert.equal(image.username,'');assert.equal(image.password,'');}
     if(row.type!=='Lakás')for(const field of ['privateGarden'])assert.equal(row.prefill[field],null,'Garden metadata belongs only to apartment seeds');
    }
    assert.ok(row.prefill.locations.length>0&&row.prefill.locations.length<=(kind==='property'?1:50));
    for(const location of row.prefill.locations){
     assert.deepEqual(Object.keys(location).sort(),locationKeys,'Only canonical public location metadata may enter onboarding seeds');
     assert.match(location.id,/^(city|district|area|neighborhood|street):/);
     if(kind==='property')assert.ok(['city','district','neighborhood'].includes(location.kind),'A public property seed must never disclose a street');
     if(location.kind!=='street'){assert.equal(location.streetName,null);assert.equal(location.postalCodes,null);}
    }
    assert.equal(row.key,`${kind}-${index+1}`);assert.match(row.sourceKey,new RegExp(`^${kind}-[a-f0-9]{64}$`));assert.equal(row.href,`#listing/${kind}/${row.sourceKey}`);assert.ok(['private','agent'].includes(row.ownerAccountType));
    assert.ok(publishedOwners[kind].get(row.title)?.has(row.ownerFirstName),
     'The real seeded ad title and its actual owner first name must reach the anonymous card');
    const labels=kind==='property'?[row.location]:row.locations;
    assert.ok(labels.length>0&&labels.every(label=>labelRegions.has(label)),'Only canonical public location labels are allowed: '+JSON.stringify(labels.filter(label=>!labelRegions.has(label)))+' (source '+row.sourceKey+')');
    assert.ok(labels.some(label=>labelRegions.get(label).has(region.id)),`${region.id}: a teaser leaked from another county`);
   }
  }
  const serialized=JSON.stringify(page),ownerFirstNames=[...page.searches,...page.properties].map(card=>card.ownerFirstName);
  // A user-written advertisement title may contain a name; identity comes only from ownerFirstName.
  // The per-card check above still requires the exact given name of that advertisement's actual owner.
  for(const user of DEMO_USERS){assert.ok(!serialized.includes(user.email));if(user.phone)assert.ok(!serialized.includes(user.phone));assert.ok(!ownerFirstNames.includes([user.lastName,user.firstName].filter(Boolean).join(' ')),'Anonymous advertiser identity must expose first names without full registered names');}
 }
 for(const region of regions)check(await api('/public/landing?region='+region.id),region);
 const region=regions.find(region=>region.id==='HU321'),searchSamples=new Set(),propertySamples=new Set(),allSearches=[],allProperties=[];
 for(let refresh=0;refresh<8;refresh++){
  const page=await api('/public/landing?region=HU321');check(page,region);
  for(const [name,min,max] of [['budgets','minPrice','maxPrice'],['sizes','minArea','maxArea'],['rooms','minRooms','maxRooms']]){
   assert.ok(new Set(page.searches.map(row=>JSON.stringify([row[min],row[max]]))).size>=3,`Actual Hajdú-Bihar searches must show at least three different ${name}`);
  }
  for(const field of ['price','area','rooms'])assert.ok(new Set(page.properties.map(row=>row[field])).size>=2,`Actual Hajdú-Bihar properties must have different ${field} values`);
  searchSamples.add(sampleSignature(page.searches));propertySamples.add(sampleSignature(page.properties));
  allSearches.push(...page.searches);allProperties.push(...page.properties);
 }
 assert.ok(searchSamples.size>=3,'Refreshing must visibly change seeded search membership, not merely source IDs or order');
 assert.ok(propertySamples.size>=3,'Refreshing must visibly change seeded property membership, not merely source IDs or order');
 for(const [label,values,low,high] of [
  ['property prices',allProperties.map(row=>row.price),60_000_000,120_000_000],
  ['property sizes',allProperties.map(row=>row.area),60,120],
  ['property rooms',allProperties.map(row=>row.rooms),2,4],
  ['search budgets',allSearches.map(row=>row.maxPrice).filter(value=>value!==null),40_000_000,120_000_000],
  ['search minimum sizes',allSearches.map(row=>row.minArea).filter(value=>value!==null),40,100],
  ['search minimum rooms',allSearches.map(row=>row.minRooms).filter(value=>value!==null),2,4]
 ])assert.ok(Math.min(...values)<=low&&Math.max(...values)>=high,`Actual Hajdú-Bihar ${label} must span small/affordable and large/premium cases`);
 console.log('Embedded catalog landing passed: actual ad titles and owner first names across all 20 regions; Hajdú-Bihar shows varied budgets, sizes and rooms across eight visibly changing samples, with canonical county isolation and no private fields.');
}
async function fresh(f){
 await seededLanding();
 const rows=await snapshot(f);
 for(const row of rows){
  const user=accounts.find(user=>user.key===row.key),isTrial=scenarioKeys.has(user.key),isSeller=user.key===scenario.seller,activity=activityExpected[row.key],expected=expectedAccount(user),balance=expected.credits;
  assert.equal(row.profile.accountType,user.accountType??'private');assert.equal(row.profile.credits,balance);
  assert.equal(row.profile.firstName,user.firstName);assert.equal(row.profile.lastName,user.lastName);
  assert.equal(row.entities.properties.length,DEMO_FIXTURES.filter(item=>item.owner===user.key&&item.kind==='property').length);
  row.entities.properties.forEach(canonicalNeighborhoods);
  for(const property of row.entities.properties){
   if(property.type==='Telek'){
    assert.equal(property.condition,'');assert.equal(property.rooms,0);assert.equal(property.wholeRooms,null);assert.equal(property.halfRooms,null);assert.equal(property.lotArea,null);assert.equal(property.floor,null);assert.equal(property.buildingFloors,null);
    const expected=DEMO_FIXTURES.find(item=>item.kind==='property'&&item.owner===user.key&&item.input.title===property.title)?.input;assert.ok(expected);
    for(const field of ['landType','landPosition','landZone','maxBuildability','maxBuildingHeight','landElectricity','landWater','landGas','landSewer'])assert.deepEqual(property[field],expected[field]);
   }else assert.ok(['Felújítandó','Átlagos','Jó','Új/felújított'].includes(property.condition),'Every residential seller fixture has its required canonical condition');
   assert.equal(typeof property.constructionYearExact,'boolean');
   if(property.constructionYear===null)assert.equal(property.constructionYearExact,false);
   else{assert.ok(Number.isInteger(property.constructionYear)&&property.constructionYear>=1950&&property.constructionYear<=new Date().getUTCFullYear());if(property.constructionYear===1950)assert.equal(property.constructionYearExact,false);}
   assert.equal(property.constructionAge,constructionAgeForProperty(property),'The API derives its compatibility age category from the one stored year');
   if(property.type==='Lakás'){
    assert.ok(property.floor!==null&&Number.isFinite(property.floor),'A floor-bearing fixture has a known floor');
    assert.ok(Number.isInteger(property.buildingFloors)&&property.buildingFloors>=0,'A floor-bearing fixture has a known building floor count');
   }else if(property.type==='Ház'){
    assert.equal(property.floor,null);assert.equal(property.buildingFloors,null,'House fixtures must not retain inapplicable apartment floor fields');
   }
  }
  assert.equal(row.entities.searchRequests.length,DEMO_FIXTURES.filter(item=>item.owner===user.key&&item.kind==='search').length);
  for(const property of row.entities.properties.filter(item=>item.type==='Üzlethelyiség')){
   const expected=DEMO_FIXTURES.find(item=>item.kind==='property'&&item.owner===user.key&&item.input.title===property.title)?.input;assert.ok(expected);
   assert.equal(property.rooms,0);assert.equal(property.wholeRooms,null);assert.equal(property.halfRooms,null);
   for(const field of ['commercialType','floor','buildingFloors'])assert.deepEqual(property[field],expected[field]);
  }
  for(const search of row.entities.searchRequests.filter(item=>item.type==='Üzlethelyiség')){
   const expected=DEMO_FIXTURES.find(item=>item.kind==='search'&&item.owner===user.key&&item.input.title===search.title)?.input;assert.ok(expected);
   assert.equal(search.minRooms,null);assert.equal(search.maxRooms,null);assert.deepEqual(search.commercialTypes,expected.commercialTypes);
  }
  for(const search of row.entities.searchRequests.filter(item=>item.type==='Telek')){
   const expected=DEMO_FIXTURES.find(item=>item.kind==='search'&&item.owner===user.key&&item.input.title===search.title)?.input;assert.ok(expected);
   assert.equal(search.minRooms,null);assert.equal(search.maxRooms,null);
   for(const field of ['conditions','buildings','constructionAges','views','floors','heatingTypes'])assert.deepEqual(search[field],[]);
   for(const field of ['landTypes','landPositions','landZones','minBuildability','minBuildingHeight','landElectricityOptions','landWaterOptions','landGasOptions','landSewerOptions'])assert.deepEqual(search[field],expected[field]);
  }
  assert.equal(row.entities.decisions.length,expected.decisions);assert.equal(row.matches.length,expected.matches);assert.deepEqual(row.entities.reportedOwnerIds,[]);
  if(activity)for(const field of ['credits','decisions','matches','ledger'])assert.equal(expected[field],activity[field],'The canonical graph agrees with its fixed activity-account contract');
  assert.equal(row.ledger.length,expected.ledger);assert.equal(row.ledger.reduce((sum,item)=>sum+item.amount,0),balance);
  assert.equal(row.ledger.filter(item=>item.amount===(user.startingCredits??100)).length,1);
  if(isSeller)assert.equal(row.ledger.filter(item=>item.amount===-10&&item.feedbackPackageId).length,1);
  assert.ok([...row.entities.properties,...row.entities.searchRequests].every(item=>item.ownerAccountType===(user.accountType??'private')));
  const active=entity(row,catalog(user.active.key));assert.ok(active);assert.deepEqual(row.entities.active,{kind:user.active.kind,id:active.id});
  if(activity){
   const kind=user.active.kind,ownKey=user.active.key,opposite=kind==='property'?'search':'property';
   const scenarios=DEMO_ACTIVITY_SCENARIOS.filter(item=>item[kind]===ownKey);
   const viewers=new Set(scenarios.filter(item=>item.actors.includes(opposite)).map(item=>catalog(item[opposite]).owner));
   const connected=new Set(scenarios.filter(item=>item.actors.length===2).map(item=>catalog(item[opposite]).owner));
   const matchedViewers=[...viewers].filter(owner=>connected.has(owner)).length;
   const insights=await api(`/${kind==='property'?'properties':'searches'}/${active.id}/insights`,{token:f.tokens[row.key]});
   assert.equal(insights.stats.uniqueViewers,viewers.size,'Prepared interests retain their deduplicated historical views');
   assert.equal(insights.stats.matchedViewers,matchedViewers,'Seeded mutual interests are included in viewer-based statistics');
   assert.equal(insights.stats.matchRate,Math.round(1000*matchedViewers/viewers.size)/10,'The seeded ratio uses actual distinct people rather than raw profile-pair matches');
   if(connected.size)assert.ok(insights.stats.matchRate>0,'An active prepared match cannot have an unmeasured zero rate');
  }
  const exactActivity=['activitybuyer','activityseller'].includes(row.key)?exactActivityRecommendations(user):null;
  const exactActivityCount=exactActivity?Math.min(50,exactActivity.length):undefined;
  const feed=await api('/feed',{token:f.tokens[row.key]});assert.ok(feed.items.length>=(isTrial?1:exactActivityCount??30),`${row.key} must start with its compatible recommendations`);
  if(exactActivityCount!==undefined){
   assert.equal(feed.items.length,exactActivityCount,row.key+': exact discovery must preserve canonical compatibility and both connected-profile exclusions');
   if(exactActivity.length<=50)assert.deepEqual(new Set(feed.items.map(item=>user.active.kind==='property'?item.searchRequest.title:item.property.title)),new Set(exactActivity.map(item=>item.input.title)),row.key+': return the exact eligible catalog identities, including lifecycle additions');
  }
  feed.items.forEach(item=>canonicalNeighborhoods(item.property));
  if(isTrial)assert.equal(feed.items.length,1,'The feedback trial starts at its sole exact counterpart');
  assert.equal(feed.likeCost,user.active.kind==='property'?2:user.accountType==='agent'?1:0);
  const counterpart=item=>user.active.kind==='property'?item.searchRequest:item.property;
  const publicFirstNames=new Set(DEMO_USERS.map(person=>person.firstName));
  assert.ok(feed.items.every(item=>publicFirstNames.has(counterpart(item).ownerFirstName)),
   'Seeded discovery must show the owner first name, not the full contact name');
  if(user.accountType==='agent')assert.ok(feed.items.every(item=>counterpart(item).ownerAccountType==='private'),'Agents must see private counterparties only');
  else if(!isTrial&&!activity)assert.ok(feed.items.some(item=>counterpart(item).ownerAccountType==='agent'));
  assert.ok(feed.items.some(item=>counterpart(item).ownerAccountType==='private'));
 }
 await seededNeighborhoods(f,rows);
 await seededActivity(f,rows);
 return rows;
}
async function seededActivity(f,rows){
 for(const [key,expected] of Object.entries(activityExpected)){
  const row=rows.find(item=>item.key===key),token=f.tokens[key],notices=row.notifications;
  assert.equal(row.profile.pendingIncomingLikeCount,expected.incoming,'The navigation badge counts only the current profile unanswered interests');
  assert.equal(notices.total,expected.notifications);assert.equal(notices.items.length,expected.notifications);assert.equal(notices.unreadCount,expected.unread);assert.equal(row.profile.unreadNotificationCount,expected.unread);assert.equal(notices.newCount,expected.notifications);assert.equal(row.profile.newNotificationCount,expected.notifications);
  assert.equal(notices.items.filter(item=>item.readAt).length,expected.notifications-expected.unread,'Fixture event reads preserve independent unread counters');
  if(key!=='activityagent'){
   const sent=await api('/outgoing-likes?limit=50',{token});assert.deepEqual(sent.active,row.entities.active);assert.equal(sent.hasMore,false);
   const rejected=sent.items.filter(item=>item.status==='rejected'),expired=sent.items.filter(item=>item.status==='expired');
   assert.equal(rejected.length,1);assert.equal(rejected[0].replyDecision,'passed');assert.ok(rejected[0].recipientSeenAt&&rejected[0].rejectedAt);
   assert.equal(Date.parse(rejected[0].rejectedAt)-Date.parse(rejected[0].recipientSeenAt),1000);
   assert.equal(expired.length,2);assert.equal(expired.filter(item=>item.recipientSeenAt).length,1);assert.ok(expired.every(item=>item.isExpired&&Date.parse(item.expiresAt)<=Date.now()));
   assert.ok(sent.items.some(item=>item.status==='pending'));assert.ok(sent.items.every(item=>!item.matchId&&item.replyDecision!=='liked'));
   if(key==='activityseller')assert.equal(expired.filter(item=>item.refundedAt).length,1);else assert.ok(expired.every(item=>!item.refundedAt));
   const active=row.matches.filter(item=>(row.entities.active.kind==='search'?item.searchRequest.id:item.property.id)===row.entities.active.id);
   assert.equal(active.length,3,'The initially active profile has several ready conversations');
   assert.equal(new Set(active.map(item=>item.contact.id)).size,3,'Active conversations involve different people');
   assert.equal(active.reduce((sum,item)=>sum+item.unread,0),2,'Active chats include both read and unread incoming messages');
   const activity=row.profile.profileActivity;
   assert.equal(activity.find(item=>item.kind===row.entities.active.kind&&item.id===row.entities.active.id).unreadMessageCount,2);
   assert.ok(activity.some(item=>item.id!==row.entities.active.id&&item.unreadMessageCount>0),'Inactive profiles retain their own unread chat badges');
  }
  for(const kind of ['incoming_like','match_created','message_received','credit_added'])assert.ok(notices.items.some(item=>item.kind===kind),key+' needs '+kind);
  const incoming=await api('/incoming-likes?offset=0&limit=50',{token});assert.equal(incoming.total,expected.incoming);assert.deepEqual(incoming.active,row.entities.active);assert.equal(incoming.items.length,50);assert.equal(incoming.hasMore,true);
  assert.ok(incoming.nextCursor);assert.ok(incoming.snapshotAt);
  const paintedIds=incoming.items.map(item=>item.incomingDecisionId);assert.equal(new Set(paintedIds).size,50);
  const receipt=await api('/incoming-likes/seen',{token,method:'POST',body:{...incoming.active,decisionIds:paintedIds}});
  assert.equal(receipt.items.length,50);assert.equal(receipt.activity.unseenIncomingLikeCount,expected.timely-50);
  const rest=await api('/incoming-likes?limit=50&cursor='+encodeURIComponent(incoming.nextCursor),{token});assert.equal(rest.total,expected.incoming);assert.equal(rest.items.length,expected.incoming-50);assert.equal(rest.hasMore,false);
  assert.equal(rest.snapshotAt,incoming.snapshotAt,'Acknowledging the first fifty keeps the original ordering snapshot');
  assert.ok(rest.items.every(item=>!paintedIds.includes(item.incomingDecisionId)),'Seen acknowledgments cannot reshuffle cursor pages and skip or repeat requests');
  const pendingItems=[...incoming.items,...rest.items];assert.equal(new Set(pendingItems.map(item=>item.propertyId+':'+item.searchRequestId)).size,expected.incoming,'Pending incoming pages must not repeat or include answered/matched pairs');
  for(const item of pendingItems){assert.equal(item.myDecision,null);assert.equal(item.matchId,null);assert.equal(item.compatible,true);assert.ok(Number.isInteger(item.compatibilityScore)&&item.compatibilityScore>=20&&item.compatibilityScore<=100);assert.equal(item.isExact,item.compatibilityScore===100);assert.equal(item.isExpired,Date.parse(item.expiresAt)<=Date.now());assert.equal(Date.parse(item.expiresAt)-Date.parse(item.likedAt),14*86400000);}
  assert.equal(pendingItems.filter(item=>item.isExpired).length,expected.incoming-expected.timely,'Expired seeded requests remain at the end of the historical inbox');
  assert.ok(pendingItems.slice(0,expected.timely).every(item=>!item.isExpired));assert.ok(pendingItems.slice(expected.timely).every(item=>item.isExpired));
  if(key!=='activityagent'){
   const counterpart=item=>row.entities.active.kind==='property'?item.searchRequest:item.property;
   assert.ok(new Set(pendingItems.map(item=>counterpart(item).ownerId)).size>=8,'Real seeded incoming requests must come from many different owners');
   assert.ok(new Set(pendingItems.map(item=>item.compatibilityScore)).size>=10,'Real MySQL incoming relevance must contain many distinct values');
   assert.ok(pendingItems.some(item=>item.compatibilityScore===100));assert.ok(pendingItems.some(item=>item.compatibilityScore<80),'The prepared inbox must include meaningful partial matches');
   const sent=row.entities.decisions.filter(item=>item.actorKind===row.entities.active.kind&&item.actorId===row.entities.active.id);
   assert.ok(new Set(sent.map(item=>(row.entities.active.kind==='property'?item.search:item.property).ownerId)).size>=8,'The active profile must also have sent interests to many different people');
  }
  const pending=notices.items.find(item=>item.kind==='incoming_like'&&item.target?.entityId===row.entities.active.id);assert.ok(pending);
  const context=await api('/notifications/'+pending.id+'/context',{token});assert.equal(context.available,true);assert.equal(context.canActivate,true);assert.equal(context.target.entityId,row.entities.active.id);assert.equal(context.item.myDecision,null);
  const raw=JSON.stringify(context);for(const user of DEMO_USERS){assert.ok(!raw.includes(user.email));assert.ok(!raw.includes(user.phone));}
  assert.doesNotMatch(raw,/"(?:latitude|longitude|position|coordinates|geocodingPlaceId|provider)"\s*:/i);
  const inactive=notices.items.find(item=>item.target?.entityId&&item.target.entityId!==row.entities.active.id);assert.ok(inactive,'Activity on an inactive profile must remain visible');
  const other=await api('/notifications/'+inactive.id+'/context',{token});assert.equal(other.available,true);assert.equal(other.canActivate,true);assert.equal(other.target.entityId,inactive.target.entityId);
  for(const [kind,fixtureKey,count] of secondaryInboxes[key]){
   const profile=entity(row,catalog(fixtureKey));assert.ok(profile);
   await api('/me/active',{token,method:'PUT',body:{kind,id:profile.id}});
   const summary=await api('/me',{token}),scoped=await api('/incoming-likes?offset=0&limit=50',{token});
   assert.equal(summary.pendingIncomingLikeCount,count,'Switching profiles updates the pending-interest badge');
   assert.equal(scoped.total,count);assert.equal(scoped.items.length,count);assert.equal(scoped.hasMore,false);
   assert.deepEqual(scoped.active,{kind,id:profile.id});
   for(const item of scoped.items){assert.equal(kind==='property'?item.propertyId:item.searchRequestId,profile.id);assert.equal(item.myDecision,null);assert.equal(item.matchId,null);assert.equal(item.compatible,true);assert.ok(item.compatibilityScore>=20&&item.compatibilityScore<=100);assert.equal(item.isExact,item.compatibilityScore===100);}
  }
  if(key==='activitybuyer'){
   // Dóra's third search has a historical incoming offer from Áron's second
   // property, already matched to her second search. Preserve the history,
   // but neither the inbox nor notification may open another decision.
   const otherRow=rows.find(item=>item.key==='activityseller');
   const home=entity(otherRow,catalog('activityseller-property-2'));
   const third=entity(row,catalog('activitybuyer-seller-search-1'));
   const existing=row.matches.find(item=>item.property.id===home.id);assert.ok(existing);
   const context=await api('/listings/property/'+home.publicListingKey+'/context',{token});
   assert.equal(context.active.id,third.id);assert.equal(context.matchId,null);assert.equal(context.canDecide,false);
   assert.equal(context.unavailableReason,'already_connected');assert.equal(context.existingConnection.matchId,existing.id);
   assert.equal(context.existingConnection.searchRequest.id,existing.searchRequest.id);
   const historicNotice=notices.items.find(item=>item.kind==='incoming_like'&&item.target?.entityId===third.id&&item.target?.propertyId===home.id);assert.ok(historicNotice);
   const unavailable=await api('/notifications/'+historicNotice.id+'/context',{token});assert.equal(unavailable.available,false);assert.equal(unavailable.item,null);
  }
  await api('/me/active',{token,method:'PUT',body:row.entities.active});
  assert.equal((await api('/me',{token})).pendingIncomingLikeCount,expected.incoming,'Restoring the initial profile restores its independent badge');
  const unread=notices.items.find(item=>item.kind==='incoming_like'&&!item.readAt);assert.ok(unread);
  const marked=await api('/notifications/'+unread.id+'/read',{token,method:'PUT'});assert.ok(marked.readAt);
  const again=await api('/notifications/'+unread.id+'/read',{token,method:'PUT'});assert.equal(again.readAt,marked.readAt);assert.equal(again.unreadCount,expected.unread-1);
  const afterRead=await api('/me',{token});assert.equal(afterRead.credits,expected.credits,'Reading or resolving an activity cannot debit credits');assert.equal(afterRead.newNotificationCount,expected.notifications,'Reading an individual receipt does not acknowledge a menu visit');
  await api('/notifications/'+pending.id+'/context',{token:f.tokens.anna,status:404});
 }
 console.log('Prepared activity accounts passed: 62/61/61 live interests plus expired active/inactive examples across multiple pages, diverse sender/recipient owners and real partial scores, separate 3/3/2 profile inboxes and matching badges, inactive-profile targets, likes/matches/messages, role-based fees, contacts hidden and independent first-read/new-since-visit counters.');
}
async function seededNeighborhoods(f,rows){
 const quarter=DEMO_NEIGHBORHOOD_SCENARIO,row=key=>rows.find(item=>item.key===key);
 const targets=new Map([['Debrecen:Nagyerdő','neighborhood:30c36d292fe81bc8165c0e41'],['Hajdúsámson:Sámsonkert','neighborhood:28e667be3700f728415d51f3']]);
 for(const owner of rows)for(const source of DEMO_FIXTURES.filter(fixture=>fixture.owner===owner.key&&fixture.kind==='property')){
  const target=targets.get(source.input.city+':'+source.input.neighborhood);if(!target)continue;
  const property=entity(owner,source);assert.ok(property);
  assert.ok(property.neighborhoodIds.includes(target),'Corrected fictional neighborhood points must classify into their intended original polygon');
  assert.equal(property.addressDetails.provider,'synthetic-test-fixture');
 }
 const regional=entity(row('peter'),catalog('peter-debrecen'));
 const publicRegional=(await api('/public/listings/property/'+regional.publicListingKey)).listing;
 canonicalNeighborhoods(publicRegional);
 for(const field of ['neighborhood','neighborhoodIds','neighborhoods'])assert.deepEqual(publicRegional[field],regional[field],'Public detail and owned readback must share the same canonical location projection');
 const reported=(await api('/public/listings/property/property-a53dabb8cc775b778113b421a8e88e5291cf7b5fc5249cae384e25e3cf5a87bb')).listing;
 canonicalNeighborhoods(reported);assert.ok(reported.neighborhoodIds.includes(targets.get('Debrecen:Nagyerdő')));
 assert.equal(reported.neighborhood.includes('Nagyerdő környéke'),false);assert.equal(reported.neighborhood.includes('Acsádi úti hétvégi telep'),false);
 const venkert=entity(row('reka'),catalog(quarter.venkertProperty)),sestakert=entity(row('bence'),catalog(quarter.sestakertProperty));
 const nearby=entity(row('bence'),catalog('bence-debrecen-2'));
 const quarters=entity(row('julia'),catalog(quarter.quarterSearch)),mixed=entity(row('marton'),catalog(quarter.mixedSearch));
 for(const [property,included,excluded] of [[venkert,quarter.venkertId,quarter.sestakertId],[sestakert,quarter.sestakertId,quarter.venkertId]]){
  assert.equal(property.addressDetails.provider,'synthetic-test-fixture');assert.equal(property.addressDetails.quality,'SYNTHETIC');
  assert.ok(Number.isFinite(property.addressDetails.latitude));assert.ok(Number.isFinite(property.addressDetails.longitude));
  assert.ok(property.neighborhoodIds.includes(included));assert.equal(property.neighborhoodIds.includes(excluded),false);
 }
 const select=(key,kind,id)=>api('/me/active',{token:f.tokens[key],method:'PUT',body:{kind,id}});
 await select('julia','search',quarters.id);let page=await api('/feed',{token:f.tokens.julia});
 for(const property of [venkert,sestakert])assert.ok(page.items.some(item=>item.propertyId===property.id),'The deployed quarter OR search must find both synthetic fixture points');
 for(const card of page.items){
  const source=DEMO_FIXTURES.find(fixture=>fixture.kind==='property'&&fixture.input.title===card.property.title);assert.ok(source,'Every seeded quarter match must have a canonical property source');
  const street=source.input.hideStreet===false?source.input.street||'':'';
  const houseNumber=source.input.hideStreet===false&&source.input.hideHouseNumber===false?source.input.houseNumber||'':'';
  assert.equal(card.property.street,street);assert.equal(card.property.houseNumber,houseNumber);
  assert.equal(card.property.address,[street,houseNumber].filter(Boolean).join(' '));
  assert.equal(card.property.addressDetails??null,null);
  for(const key of ['latitude','longitude','position','coordinates','geocodedAt','geocodingProvider','geocodingPlaceId','geocodingAddressKey'])assert.equal(Object.hasOwn(card.property,key),false,'Street visibility never authorizes exposing internal geocoding metadata');
 }
 await select('marton','search',mixed.id);page=await api('/feed?includeApproximate=true',{token:f.tokens.marton});
 for(const property of [venkert,nearby])assert.ok(page.items.some(item=>item.propertyId===property.id),'The deployed mixed search must accept the quarter or the separate town');
 assert.equal(page.items.some(item=>item.propertyId===sestakert.id),false,'The other quarter stays outside even with approximate consent');
 await api('/decisions',{token:f.tokens.marton,method:'POST',body:{propertyId:sestakert.id,searchRequestId:mixed.id,liked:false,allowApproximate:true},status:400});
 await select('reka','property',venkert.id);page=await api('/feed',{token:f.tokens.reka});
 for(const search of [quarters,mixed])assert.ok(page.items.some(item=>item.searchRequestId===search.id),'Seller discovery must use the same seeded polygon membership');
 for(const key of ['julia','marton','reka'])await select(key,row(key).entities.active.kind,row(key).entities.active.id);
 console.log('Embedded neighborhood fixtures passed: actual seeded Vénkert/Sestakert points, two-quarter OR, mixed town inclusion, private coordinates and hard location gates for both roles.');
}
async function proveFeedbackScenario(f){
 const buyerToken=f.tokens[scenario.buyer],sellerToken=f.tokens[scenario.seller];
 const ordinaryBefore=(await snapshot(f)).filter(row=>!scenarioKeys.has(row.key));
 assert.deepEqual(await api('/test/feedback-scenario',{token:f.tokens.anna}),{available:false});
 await api('/test/feedback-scenario/reset',{token:f.tokens.anna,method:'POST',status:404});
 const buyerCapability=await api('/test/feedback-scenario',{token:buyerToken}),sellerCapability=await api('/test/feedback-scenario',{token:sellerToken});
 assert.equal(buyerCapability.available,true);assert.equal(buyerCapability.feedbackReady,true);assert.equal(buyerCapability.role,'buyer');assert.equal(sellerCapability.role,'seller');
 assert.equal(buyerCapability.buyerEmail,'visszajelzes-kereso@otthonra.local');assert.equal(buyerCapability.sellerEmail,'visszajelzes-elado@otthonra.local');
 assert.equal(buyerCapability.propertyId,sellerCapability.propertyId);assert.equal(buyerCapability.searchId,sellerCapability.searchId);
 const reset=await api('/test/feedback-scenario/reset',{token:buyerToken,method:'POST'});
 assert.equal(reset.available,true);assert.equal(reset.propertyId,buyerCapability.propertyId);assert.equal(reset.searchId,buyerCapability.searchId);
 const propertyId=reset.propertyId,searchRequestId=reset.searchId;
 const feed=await api('/feed',{token:buyerToken});assert.equal(feed.items.length,1);assert.equal(feed.items[0].propertyId,propertyId);assert.equal(feed.items[0].compatibilityScore,100);
 await api('/impressions',{token:buyerToken,method:'POST',body:{propertyId,searchRequestId}});
 const pass=await api('/decisions',{token:buyerToken,method:'POST',body:{propertyId,searchRequestId,liked:false}});
 assert.equal(pass.charged,0);assert.ok(pass.feedbackPrompt,'The first normal pass must immediately request real feedback');
 assert.match(pass.feedbackPrompt.title,/Segíts Péternek egy visszajelzéssel/);assert.equal(pass.feedbackPrompt.question,'Miért nem tetszett az ingatlan?');assert.equal(pass.feedbackPrompt.options.length,8);
 assert.equal((await api('/feedback/'+pass.feedbackPrompt.id,{token:buyerToken,method:'POST',body:{reason:'layout'}})).accepted,true);
 assert.equal((await api('/feedback/'+pass.feedbackPrompt.id,{token:buyerToken,method:'POST',body:{reason:'layout'}})).alreadyAnswered,true);
 let insights=await api('/properties/'+propertyId+'/insights',{token:sellerToken});
 assert.equal(insights.feedback.total,1);assert.equal(insights.activePackage.receivedCount,1);assert.equal(insights.feedback.items[0].reason,'layout');assert.equal(insights.stats.uniqueViewers,1);
 assert.equal((await api('/me',{token:sellerToken})).credits,90);assert.equal((await api('/me',{token:buyerToken})).credits,100);
 assert.ok(!Object.hasOwn(insights.feedback.items[0],'buyerId'));assert.ok(!JSON.stringify(insights.feedback).includes(buyerCapability.buyerEmail));
 // A final reset restores the canonical row counts before the existing store
 // and restart checks. Normal users and their activity must remain untouched.
 await api('/test/feedback-scenario/reset',{token:sellerToken,method:'POST'});
 await api('/feedback/'+pass.feedbackPrompt.id,{token:buyerToken,method:'POST',body:{reason:'layout'},status:404});
 insights=await api('/properties/'+propertyId+'/insights',{token:sellerToken});assert.equal(insights.feedback.total,0);assert.equal(insights.activePackage.size,10);assert.equal(insights.activePackage.receivedCount,0);assert.equal(insights.stats.uniqueViewers,0);
 assert.deepEqual((await api('/me/entities',{token:buyerToken})).decisions,[]);assert.equal((await api('/feedback/pending',{token:buyerToken})).feedbackPrompt,null);
 assert.equal((await api('/me',{token:sellerToken})).credits,90);assert.equal((await api('/me',{token:buyerToken})).credits,100);
 assert.deepEqual((await snapshot(f)).filter(row=>!scenarioKeys.has(row.key)),ordinaryBefore,'Resetting the named trial must preserve unrelated accounts and ledger activity');
 console.log('Prepared feedback scenario passed: dedicated test-only capability, first-pass real feedback, anonymous counted answer, safe repeat/reset and unrelated-account preservation.');
}
if(mode==='--initial'){
 const f={tokens:{},ids:{}};
 for(const [index,user] of accounts.entries()){if(index>0&&index%10===0){console.log('Waiting for the existing authentication window before the next test logins.');await new Promise(resolve=>setTimeout(resolve,61000));}const session=await api('/auth/login',{method:'POST',body:{email:user.email,password:DEMO_PASSWORD}});f.tokens[user.key]=session.accessToken;f.ids[user.key]=session.user.id;}
 await fresh(f);await proveFeedbackScenario(f);
 const rows=await snapshot(f),anna=rows.find(row=>row.key==='anna'),peter=rows.find(row=>row.key==='peter'),agency=rows.find(row=>row.key===agent.key);
 const property=entity(peter,catalog('peter-pozsonyi')),search=entity(anna,catalog('anna-budapest')),agentSearch=entity(agency,catalog(agent.active.key));
 assert.equal((await api('/decisions',{token:f.tokens.anna,method:'POST',body:{propertyId:property.id,searchRequestId:search.id,liked:true}})).charged,0);
 const sellerLike=await api('/decisions',{token:f.tokens.peter,method:'POST',body:{propertyId:property.id,searchRequestId:search.id,liked:true}});assert.equal(sellerLike.charged,2);assert.ok(sellerLike.matchId);
 await api(`/matches/${sellerLike.matchId}/messages`,{token:f.tokens.anna,method:'POST',body:{text:'Cold-start preservation test message'},status:201});
 assert.equal((await api('/decisions',{token:f.tokens[agent.key],method:'POST',body:{propertyId:property.id,searchRequestId:agentSearch.id,liked:true}})).charged,1);
 await api('/reports',{token:f.tokens[agent.key],method:'POST',body:{entityKind:'property',entityId:property.id},status:201});
 const house=entity(anna,catalog('anna-solymar-house'));
 await api('/properties/'+house.id,{token:f.tokens.anna,method:'PUT',body:{...catalog('anna-solymar-house').input,title:'Edited and archived before cold start',archived:true}});
 await api('/me',{token:f.tokens.anna,method:'PUT',body:{name:'Edited before cold start',email:anna.profile.email,phone:anna.profile.phone}});
 await api('/me/active',{token:f.tokens.anna,method:'PUT',body:{kind:'search',id:entity(anna,catalog('anna-debrecen')).id}});
 f.expected=await snapshot(f);await save(f);console.log('Embedded startup fixtures passed: ready 17-account catalog, mixed-owner recommendations, agent/private/seller billing, match, message and changes recorded for restart preservation.');
}else{
 const f=JSON.parse(await readFile(fixturePath,'utf8'));
 if(mode==='--reset'){
  const rows=await fresh(f);for(const row of rows){const user=accounts.find(user=>user.key===row.key);assert.equal(row.profile.id,f.ids[row.key]);assert.equal(row.profile.firstName,user.firstName);assert.equal(row.profile.lastName,user.lastName);assert.equal(row.profile.name,[user.lastName,user.firstName].filter(Boolean).join(' '));}
  const agency=rows.find(row=>row.key===agent.key),peter=rows.find(row=>row.key==='peter'),property=entity(peter,catalog('peter-pozsonyi')),search=entity(agency,catalog(agent.active.key));
  await api('/me',{token:f.tokens[agent.key],method:'PUT',body:{name:'Later revision work',email:agency.profile.email,phone:agency.profile.phone}});
  assert.equal((await api('/decisions',{token:f.tokens[agent.key],method:'POST',body:{propertyId:property.id,searchRequestId:search.id,liked:true}})).charged,1);
  f.expected=await snapshot(f);await save(f);console.log('New test revision reset passed: original identities, full fixtures and initial balances restored, including the prepaid feedback trial; later-revision work saved for old-replica guard.');
 }else{
  if(mode==='--production'){
   // The seed flag deliberately remains true in this mode; neither read nor
   // reset route may exist when the deployment itself is ordinary production.
   for(const [path,method] of [['/api/test/feedback-scenario','GET'],['/api/test/feedback-scenario/reset','POST']]){
    const response=await fetch(new URL(path,origin),{method,headers:{Authorization:`Bearer ${f.tokens[scenario.buyer]}`},redirect:'error',signal:AbortSignal.timeout(20000)});
    assert.equal(response.status,404,`${method} scenario endpoint must not exist in production`);await response.text();
   }
  }
  assert.deepEqual(await snapshot(f),f.expected,'A cold start, old revision replica or ordinary Production changed test data');
  console.log(mode==='--production'?'Ordinary Production safety passed: enabled seed flag did not reset or seed data.':'Same/previous revision preservation passed: edited profiles, archives, active selections, decisions, matches, messages, reports and balances unchanged.');
 }
}
