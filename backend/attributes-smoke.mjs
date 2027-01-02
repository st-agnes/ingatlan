import './smoke-email.mjs';
import {withTestAddress} from './smoke-address.mjs';
import {checkFormRefinements,verifyFormRefinementPersistence} from './form-refinements-smoke.mjs';
/** Real API/MySQL attribute regression. Only disposable loopback environments. */
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile, chmod} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
const origin = new URL(process.argv[2] || 'http://127.0.0.1:3000');
if (origin.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(origin.hostname)
    || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Use only a disposable loopback API.');
const fixturePath = resolve('.local/attributes-upgrade-fixture.json');
async function call(path, {token, method='GET', body, status=200, message}={}) {
 body=withTestAddress(path,method,body);
  const response = await fetch(new URL('/api'+path, origin), {method, redirect:'error', signal:AbortSignal.timeout(20000),
    headers:{...(token?{Authorization:`Bearer ${token}`} : {}), ...(body === undefined ? {} : {'Content-Type':'application/json'})},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})});
  assert.equal(response.status,status,`${method} ${path}: HTTP ${response.status}`);
  if(message){const error=await response.json();assert.equal(error.message,message,'Contact validation must explain the blocked description');return error;}
  // Invalid JSON numeric types are rejected by ASP.NET before the endpoint,
  // whose Development 400 response is plain text rather than a JSON payload.
  return response.status === 204 || status >= 400 ? null : response.json();
}
const propertyFields = ['condition','building','constructionAge','view','ceilingHeight','floor','floorIsUpperRange','buildingFloors','heatingType','insulated','energyRating','airConditioning','privateGarden','solarPanels','parkingType'];
const searchFields = ['conditions','buildings','constructionAges','views','ceilingHeight','floors','excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'];
const landPropertyFields=['landType','landPosition','landZone','maxBuildability','maxBuildingHeight','landElectricity','landWater','landGas','landSewer'];
const landSearchFields=['landTypes','landPositions','landZones','minBuildability','minBuildingHeight','landElectricityOptions','landWaterOptions','landGasOptions','landSewerOptions'];
async function checkPostalAddressEvidence({buyer,seller}){
  const input={title:'Korai címellenőrzés API-próba',city:'Debrecen',locationId:'city:Debrecen',type:'Lakás',price:43000000,area:65,
    rooms:2,wholeRooms:2,halfRooms:0,condition:'Jó',floor:1,buildingFloors:3,images:[],creationRequestId:crypto.randomUUID(),
    street:'Böszörményi út',streetId:'street:aae22ff8e2d0fa698c0291dc',houseNumber:'1',postalCode:null};
  // Exercise the actual anonymous HTTP endpoint before an account can save the
  // draft. The disposable API uses its explicitly synthetic provider, not Google.
  const first=await call('/property-address/validate',{method:'POST',body:input});
  assert.ok(first.addressValidation);assert.ok(Date.parse(first.addressValidationExpiresAt)>Date.now());
  for(const key of ['latitude','longitude','provider','placeId','quality'])assert.equal(Object.hasOwn(first,key),false);
  const body={...input,postalCode:first.postalCode,addressValidation:first.addressValidation};
  await call('/properties',{token:seller,method:'POST',body:{...body,creationRequestId:crypto.randomUUID()},status:400});
  await call('/properties',{token:seller,method:'POST',body:{...body,houseNumber:'2'},status:400});
  const property=await call('/properties',{token:seller,method:'POST',body,status:201});
  assert.equal(property.addressDetails.houseNumber,'1');assert.equal(property.addressDetails.provider,'test-fixture');
  assert.equal(Object.hasOwn(property,'addressValidation'),false,'Transport evidence must never become an entity field.');
  const adopted=await call('/property-address/validate',{token:seller,method:'POST',body});
  assert.equal(adopted.addressValidationExpiresAt,first.addressValidationExpiresAt,'Login adoption retains the original evidence lifetime.');
  assert.equal((await call('/properties',{token:seller,method:'POST',body:{...body,addressValidation:adopted.addressValidation}})).id,property.id,
    'Refreshing transport evidence cannot break an immutable creation replay.');
  const existing={...input,creationRequestId:null,propertyId:property.id,houseNumber:'2'};
  await call('/property-address/validate',{method:'POST',body:existing,status:403});
  await call('/property-address/validate',{token:buyer,method:'POST',body:existing,status:404});
  const editedProof=await call('/property-address/validate',{token:seller,method:'POST',body:existing});
  const edited=await call('/properties/'+property.id,{token:seller,method:'PUT',body:{...input,creationRequestId:null,houseNumber:'2',postalCode:editedProof.postalCode,addressValidation:editedProof.addressValidation}});
  assert.equal(edited.addressDetails.houseNumber,'2');assert.equal(edited.addressDetails.provider,'test-fixture');
  const publicDetail=JSON.stringify(await call(`/public/listings/property/${property.publicListingKey}`));
  for(const key of ['addressValidation','addressValidationExpiresAt','latitude','longitude','placeId'])assert.ok(!publicDetail.includes('"'+key+'"'));
  await call('/properties/'+property.id,{token:seller,method:'PUT',body:{...input,creationRequestId:null,houseNumber:'2',postalCode:editedProof.postalCode,archived:true}});
}
async function checkCommercial({buyer,seller}){
  const types=['Utcai bejáratos','Üzletházon belüli','Udvarban található','Egyéb'];
  const input={title:'Üzlethelyiség API-próba',city:'Debrecen',locationId:'city:Debrecen',type:'Üzlethelyiség',price:43000000,area:1234,
    rooms:8,wholeRooms:6,halfRooms:4,condition:'Jó',commercialType:types[0],floor:null,buildingFloors:null,images:[],creationRequestId:crypto.randomUUID()};
  const property=await call('/properties',{token:seller,method:'POST',body:input,status:201});
  assert.equal(property.rooms,0);assert.equal(property.wholeRooms,null);assert.equal(property.halfRooms,null);assert.equal(property.floor,null);assert.equal(property.buildingFloors,null);
  assert.equal(property.commercialType,types[0]);assert.equal((await call('/properties',{token:seller,method:'POST',body:input})).id,property.id);
  await call('/properties',{token:seller,method:'POST',body:{...input,commercialType:types[1]},status:409});
  const alternative=await call('/properties',{token:seller,method:'POST',body:{...input,creationRequestId:crypto.randomUUID(),commercialType:types[1],floor:2},status:201});
  const mismatch=await call('/properties',{token:seller,method:'POST',body:{...input,creationRequestId:crypto.randomUUID(),commercialType:types[2]},status:201});
  const criteria={title:'Üzlethelyiséget keresek API-próba',city:'Debrecen',locationIds:['city:Debrecen'],type:'Üzlethelyiség',maxPrice:50000000,minArea:1234,maxArea:1234,
    minRooms:999.5,maxRooms:1,commercialTypes:types.slice(0,2),creationRequestId:crypto.randomUUID()};
  const search=await call('/searches',{token:buyer,method:'POST',body:criteria,status:201});
  assert.equal(search.minRooms,null);assert.equal(search.maxRooms,null);assert.deepEqual(search.commercialTypes,types.slice(0,2));
  assert.equal((await call('/searches',{token:buyer,method:'POST',body:criteria})).id,search.id);
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
  const feed=await call('/feed',{token:buyer});
  for(const listing of [property,alternative]){
    const card=feed.items.find(item=>item.propertyId===listing.id);assert.ok(card,'Each OR commercial subtype must be a perfect SQL match.');assert.equal(card.compatibilityScore,100);
    assert.ok(card.matchDetails.every(item=>item.key!=='rooms'));assert.equal(card.property.commercialType,listing.commercialType);
  }
  const partial=await call(`/listings/property/${mismatch.publicListingKey}/context`,{token:buyer});
  assert.equal(partial.compatibilityScore,45,'Commercial subtype has the same distance weight as land subtype.');
  assert.equal(partial.item.matchDetails.find(item=>item.key==='commercialType').matches,false);assert.ok(partial.item.matchDetails.every(item=>item.key!=='rooms'));
  await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:property.id}});
  assert.equal((await call('/feed',{token:seller})).items.find(item=>item.searchRequestId===search.id)?.compatibilityScore,100,'Seller SQL ranking uses the same commercial subtype criterion.');
  const detail=await call(`/public/listings/property/${property.publicListingKey}`),searchDetail=await call(`/public/listings/search/${search.publicListingKey}`);
  assert.equal(detail.listing.commercialType,types[0]);assert.equal(detail.prefill.commercialType,types[0]);assert.deepEqual(searchDetail.clonePrefill.commercialTypes,types.slice(0,2));
  for(const change of [{commercialType:'unknown'},{condition:null},{floor:3,buildingFloors:2}])
    await call('/properties',{token:seller,method:'POST',body:{...input,...change,creationRequestId:crypto.randomUUID()},status:400});
  await call('/searches',{token:buyer,method:'POST',body:{...criteria,commercialTypes:['unknown'],creationRequestId:crypto.randomUUID()},status:400});
  const edited=await call('/properties/'+property.id,{token:seller,method:'PUT',body:{...input,commercialType:types[3],floor:0,buildingFloors:3}});
  assert.equal(edited.commercialType,types[3]);assert.equal(edited.floor,0);assert.equal(edited.buildingFloors,3);
  return {property:edited,search};
}
async function checkMapLand({buyer,seller}){
  // Reuse pinned public map points already verified inside municipality polygons;
  // these are fictional offers, not an external geocoding call or a new catalog.
  const {addresses}=JSON.parse(await readFile(new URL('./Otthonra.Api/Data/test-property-addresses.json',import.meta.url),'utf8'));
  const points=addresses.filter(row=>row.locationId==='city:Debrecen'&&row.neighborhoodNames.length);
  assert.ok(points.length>=3);
  const input={title:'Postai cím nélküli telek API-próba',city:'Debrecen',locationId:'city:Debrecen',type:'Telek',price:27000000,area:2187,rooms:0,
    noPostalAddress:true,mapLatitude:points[0].latitude,mapLongitude:points[0].longitude,images:[],creationRequestId:crypto.randomUUID()};
  const validated=await call('/property-address/validate',{method:'POST',body:input});
  assert.equal(validated.noPostalAddress,true);assert.equal(validated.streetId,null);assert.equal(validated.street,'');assert.equal(validated.houseNumber,'');
  for(const change of [{type:'Lakás'},{mapLatitude:null},{mapLatitude:40},{city:'Szeged',locationId:'city:Szeged'},{noPostalAddress:false}])
    await call('/property-address/validate',{method:'POST',body:{...input,...change},status:400});
  for(const change of [{type:'Ház',lotArea:1000,rooms:3,condition:'Jó'},{mapLongitude:null},{locationId:'city:Szeged',city:'Szeged'}])
    await call('/properties',{token:seller,method:'POST',body:{...input,...change,creationRequestId:crypto.randomUUID()},status:400});
  const property=await call('/properties',{token:seller,method:'POST',body:input,status:201});
  const replay=await call('/properties',{token:seller,method:'POST',body:input});assert.equal(replay.id,property.id);
  await call('/properties',{token:seller,method:'POST',body:{...input,mapLongitude:points[1].longitude},status:409});
  assert.equal(property.addressDetails.noPostalAddress,true);assert.equal(property.addressDetails.provider,'manual-map');assert.equal(property.addressDetails.quality,'USER_SELECTED');
  assert.equal(property.addressDetails.streetId,null);assert.equal(property.address,'');assert.equal(property.hideStreet,true);assert.equal(property.hideHouseNumber,true);
  assert.equal(property.addressDetails.latitude,input.mapLatitude);assert.equal(property.addressDetails.longitude,input.mapLongitude);
  assert.ok(property.neighborhoodIds.length,'An owner-selected map pin must derive its neighborhoods from the same spatial point.');
  const criteria={title:'Térképes telek keresése',city:'Debrecen',locationIds:['city:Debrecen'],type:'Telek',maxPrice:30000000,minArea:2187,maxArea:2187};
  const search=await call('/searches',{token:buyer,method:'POST',body:criteria,status:201});
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
  const feed=await call('/feed',{token:buyer});const card=feed.items.find(item=>item.propertyId===property.id);
  assert.ok(card,'Map land must participate in indexed SQL location matching.');assert.equal(card.compatibilityScore,100);assert.equal(card.property.addressDetails,null);
  const neighborhoodSearch=await call('/searches',{token:buyer,method:'POST',body:{...criteria,locationIds:[property.neighborhoodIds[0]]},status:201});
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:neighborhoodSearch.id}});
  assert.equal((await call('/feed',{token:buyer})).items.find(item=>item.propertyId===property.id)?.compatibilityScore,100,'Derived neighborhood matching must include map-selected land.');
  await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:property.id}});
  assert.equal((await call('/feed',{token:seller})).items.find(item=>item.searchRequestId===search.id)?.compatibilityScore,100,'The same map land must match from the seller perspective.');
  const detail=await call(`/public/listings/property/${property.publicListingKey}`);
  const map=await call(`/public/listings/property/${property.publicListingKey}/map`);
  assert.equal(map.available,true);assert.equal(map.externalUrl,null);assert.ok(map.locationIds.length,'The public map must show an area, never the private point.');
  const publicJson=JSON.stringify({card:card.property,detail,map});
  for(const value of ['mapLatitude','mapLongitude','latitude','longitude','manual-map','USER_SELECTED'])assert.ok(!publicJson.includes('"'+value+'"'));
  const streetSearch=await call('/searches',{token:buyer,method:'POST',body:{...criteria,locationIds:[points[0].streetId]},status:201});
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:streetSearch.id}});
  assert.ok((await call('/feed',{token:buyer})).items.every(item=>item.propertyId!==property.id),'An addressless plot cannot satisfy a street-only search.');
  // These two searches are temporary matching probes, not public catalog
  // fixtures. In particular street labels are loaded lazily and are absent
  // from the static county-label catalog used by the later landing smoke.
  for(const [probe,locationId] of [[streetSearch,points[0].streetId],[neighborhoodSearch,property.neighborhoodIds[0]]]){
    const archived=await call('/searches/'+probe.id,{token:buyer,method:'PUT',body:{...criteria,locationIds:[locationId],archived:true}});
    assert.equal(archived.archived,true,'A completed temporary matching probe must leave the anonymous catalog.');
  }
  let edited=property;
  for(const point of points.slice(1,3))edited=await call('/properties/'+property.id,{token:seller,method:'PUT',body:{...input,mapLatitude:point.latitude,mapLongitude:point.longitude}});
  await call('/properties/'+property.id,{token:seller,method:'PUT',body:input,status:409});
  const last={...input,mapLatitude:points[2].latitude,mapLongitude:points[2].longitude,price:26000000};
  edited=await call('/properties/'+property.id,{token:seller,method:'PUT',body:last});
  const replayAfterEdit=await call('/properties',{token:seller,method:'POST',body:input});
  assert.equal(replayAfterEdit.id,property.id);assert.equal(replayAfterEdit.price,last.price,'An immutable creation replay must retain later map edits.');
  return edited;
}
async function checkLand({buyer,seller,baseProperty,searchBody}){
  const landBody={...baseProperty,title:'Telek API-próba',type:'Telek',area:1876,rooms:0,condition:'',
    landType:'Lakóövezeti telek',landPosition:'Belterület',landZone:'Lke',maxBuildability:30,maxBuildingHeight:7.5,
    landElectricity:'plot',landWater:'street',landGas:'none',landSewer:'plot'};
  const land=await call('/properties',{token:seller,method:'POST',body:landBody,status:201});
  assert.equal(land.rooms,0);assert.equal(land.wholeRooms,null);assert.equal(land.halfRooms,null);assert.equal(land.lotArea,null);
  assert.equal(land.condition,'');assert.equal(land.floor,null);assert.equal(land.balcony,null);assert.equal(land.elevator,false);
  const requestId=crypto.randomUUID();
  const criteria={...searchBody,title:'Telekkeresés API-próba',type:'Telek',creationRequestId:requestId,minArea:1800,maxArea:1900,
    landTypes:['Lakóövezeti telek','Üdülőövezeti telek'],landPositions:['Belterület'],landZones:['Lke'],minBuildability:30,minBuildingHeight:7.5,
    landElectricityOptions:['plot','street'],landWaterOptions:['street'],landGasOptions:['none'],landSewerOptions:['plot']};
  const search=await call('/searches',{token:buyer,method:'POST',body:criteria,status:201});
  const replay=await call('/searches',{token:buyer,method:'POST',body:criteria});assert.equal(replay.id,search.id);
  await call('/searches',{token:buyer,method:'POST',body:{...criteria,minBuildability:31},status:409});
  assert.equal(search.minRooms,null);assert.equal(search.maxRooms,null);assert.deepEqual(search.conditions,[]);assert.deepEqual(search.floors,[]);
  assert.equal(search.airConditioning,false);assert.equal(search.privateGarden,false);assert.equal(search.moveIn,'');
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
  const feed=await call('/feed',{token:buyer});const card=feed.items.find(item=>item.propertyId===land.id);
  assert.ok(card,'Selected land conditions must use the SQL discovery path');assert.equal(card.compatibilityScore,100);
  for(const field of landPropertyFields)assert.deepEqual(card.property[field],land[field],`Feed lost ${field}`);
  await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:land.id}});
  const sellerFeed=await call('/feed',{token:seller});
  const buyerCard=sellerFeed.items.find(item=>item.searchRequestId===search.id);assert.ok(buyerCard,'Land search must match from the seller perspective');
  for(const field of landSearchFields)assert.deepEqual(buyerCard.searchRequest[field],search[field],`Seller feed lost ${field}`);
  const details=await call(`/public/listings/property/${land.publicListingKey}`);
  const searchDetails=await call(`/public/listings/search/${search.publicListingKey}`);
  for(const field of landPropertyFields){assert.deepEqual(details.listing[field],land[field]);assert.deepEqual(details.prefill[field],land[field]);}
  for(const field of landSearchFields){assert.deepEqual(searchDetails.listing[field],search[field]);assert.deepEqual(searchDetails.prefill[field],search[field]);}
  const changed=await call('/properties/'+land.id,{token:seller,method:'PUT',body:{...landBody,maxBuildability:45}});
  assert.equal(changed.maxBuildability,45);
  for(const change of [{maxBuildability:101},{maxBuildingHeight:-1},{landWater:'available'},{landZone:'unknown'}])
    await call('/properties',{token:seller,method:'POST',body:{...landBody,...change},status:400});
  await call('/searches',{token:buyer,method:'POST',body:{...criteria,creationRequestId:crypto.randomUUID(),landWaterOptions:['available']},status:400});
  return {property:changed,search};
}
async function verify(fixture) {
  const [seller,buyer] = await Promise.all([call('/me/entities',{token:fixture.seller}),call('/me/entities',{token:fixture.buyer})]);
  const property = seller.properties.find(x=>x.id === fixture.propertyId);
  const search = buyer.searchRequests.find(x=>x.id === fixture.searchId);
  assert.ok(property); assert.ok(search);
  for(const field of propertyFields)assert.deepEqual(property[field],fixture.property[field],`Property ${field} was not preserved`);
  for(const field of searchFields)assert.deepEqual(search[field],fixture.search[field],`Search ${field} was not preserved`);
  assert.equal(property.insulated,false); assert.equal(property.solarPanels,false); assert.equal(property.airConditioning,true);
  assert.equal(property.floor,12, 'An existing floor above 11 must retain its actual value');
  assert.equal(property.floorIsUpperRange,false,'A legacy exact floor must not become an imprecise range');
  assert.equal(property.buildingFloors,14);assert.equal(property.privateGarden,true);assert.equal(Object.hasOwn(property,'sharedGarden'),false,'The removed garden field must be absent');
  for(const field of ['excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'])assert.equal(search[field],true,field+' must survive a restart');
  assert.equal(Object.hasOwn(search,'sharedGarden'),false,'The removed garden criterion must be absent');
  assert.equal(search.minRooms,3,'Whole-room search bounds must retain their exact value after a restart');
  const land=seller.properties.find(item=>item.id===fixture.land.property.id),landSearch=buyer.searchRequests.find(item=>item.id===fixture.land.search.id);
  assert.ok(land);assert.ok(landSearch);
  for(const field of landPropertyFields)assert.deepEqual(land[field],fixture.land.property[field],`Land ${field} must survive a restart`);
  for(const field of landSearchFields)assert.deepEqual(landSearch[field],fixture.land.search[field],`Land search ${field} must survive a restart`);
  const mapLand=seller.properties.find(item=>item.id===fixture.mapLand.id);assert.ok(mapLand);
  for(const field of ['noPostalAddress','streetId','street','houseNumber','postalCode','latitude','longitude','provider','quality','geocodingStatus'])
    assert.deepEqual(mapLand.addressDetails[field],fixture.mapLand.addressDetails[field],`Map-land ${field} must survive an API restart.`);
  const commercial=seller.properties.find(item=>item.id===fixture.commercial.property.id),commercialSearch=buyer.searchRequests.find(item=>item.id===fixture.commercial.search.id);
  assert.ok(commercial);assert.ok(commercialSearch);
  for(const field of ['commercialType','rooms','wholeRooms','halfRooms','floor','buildingFloors'])assert.deepEqual(commercial[field],fixture.commercial.property[field],`Commercial ${field} must survive a restart.`);
  assert.deepEqual(commercialSearch.commercialTypes,fixture.commercial.search.commercialTypes);assert.equal(commercialSearch.minRooms,null);assert.equal(commercialSearch.maxRooms,null);
  await verifyFormRefinementPersistence(fixture.refinements,seller,buyer,call);
}
if (process.argv[3] === '--verify') {
  await verify(JSON.parse(await readFile(fixturePath,'utf8')));
  console.log('Attribute restart preservation passed: selections, false/null distinction and actual floor survive.');
} else {
  const suffix=Date.now()+'-'+Math.random().toString(16).slice(2);
  const account=async name=>(await call('/auth/register',{method:'POST',body:{name:'Attributes '+name,email:`attrs-${name}-${suffix}@example.test`,password:'AttributeSmoke2026!',phone:'+36 30 555 0801'}})).accessToken;
  const buyer=await account('buyer'),seller=await account('seller');
  const baseProperty={condition:'Átlagos',floor:0,buildingFloors:0,hideStreet:true,hideHouseNumber:true,title:'Opcionális adatok API-próbája',city:'Budapest',locationId:'district:Budapest:13',district:'XIII.',type:'Lakás',price:80000000,area:70,rooms:3,balcony:false,elevator:false,images:[]};
  const propertyBody={...baseProperty,condition:'Jó',building:'Tégla',constructionAge:'10–30 év közötti',view:'Kertre néző',ceilingHeight:'3 m feletti',floor:12,buildingFloors:14,heatingType:'Hőszivattyú',insulated:false,energyRating:'A+',airConditioning:true,privateGarden:true,sharedGarden:true,solarPanels:false,parkingType:'Udvari beálló'};
  const searchBody={title:'Több opcionális választás API-próbája',city:'Budapest',locationIds:['district:Budapest:13'],type:'Lakás',minPrice:null,maxPrice:100000000,minArea:40,maxArea:null,minRooms:3,maxRooms:null,balcony:false,elevator:false,conditions:['Átlagos','Jó'],buildings:['Tégla','Panel'],constructionAges:['10–30 év közötti','31–40 év közötti'],views:['Kertre néző','Panorámás'],ceilingHeight:'3 m feletti',floors:[11],excludeTopFloor:true,excludeGroundFloorAndBelow:true,airConditioning:true,privateGarden:true,sharedGarden:true};
  const property=await call('/properties',{token:seller,method:'POST',body:propertyBody,status:201});
  const search=await call('/searches',{token:buyer,method:'POST',body:searchBody,status:201});
  assert.deepEqual(search.floors,[8],'A legacy upper-floor selection must normalize to the current eighth-or-above bucket');
  assert.equal(Object.hasOwn(property,'sharedGarden'),false);assert.equal(Object.hasOwn(search,'sharedGarden'),false,'Legacy input must never recreate the removed criterion');
  const excluded=[];
  for(const change of [{condition:'Felújítandó'},{building:'Vályog'},{constructionAge:'Több mint 50 éves'},{view:'Udvari'},{ceilingHeight:'3 m alatti'},{floor:3},{buildingFloors:12},{airConditioning:false},{privateGarden:false}]) {
    excluded.push(await call('/properties',{token:seller,method:'POST',body:{...propertyBody,...change},status:201}));
  }
  const unknown=await call('/properties',{token:seller,method:'POST',body:baseProperty,status:201});
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
  const feed=await call('/feed',{token:buyer});
  assert.ok(feed.items.some(x=>x.propertyId===property.id));
  assert.ok(feed.items.every(x=>![...excluded,unknown].some(p=>p.id===x.propertyId)));
  const card=feed.items.find(x=>x.propertyId===property.id).property;
  for(const field of propertyFields)assert.deepEqual(card[field],property[field],`Feed lost property ${field}`);
  for(const candidate of [...excluded,unknown]) await call('/decisions',{token:buyer,method:'POST',body:{propertyId:candidate.id,searchRequestId:search.id,liked:true},status:400});
  await call('/decisions',{token:buyer,method:'POST',body:{propertyId:property.id,searchRequestId:search.id,liked:true}});
  const cleared={...searchBody,conditions:[],buildings:[],constructionAges:[],views:[],ceilingHeight:'',floors:[],excludeTopFloor:false,excludeGroundFloorAndBelow:false,airConditioning:false,privateGarden:false,sharedGarden:false};
  await call('/searches/'+search.id,{token:buyer,method:'PUT',body:cleared});
  assert.ok((await call('/feed',{token:buyer})).items.some(x=>x.propertyId===unknown.id),'Empty optional filters must include a property with only its required metadata');
  const upperOnly=await call('/searches',{token:buyer,method:'POST',body:{...searchBody,title:'Földszint és szuterén kizárása',minPrice:propertyBody.price,maxPrice:propertyBody.price,minArea:propertyBody.area,maxArea:propertyBody.area,minRooms:propertyBody.rooms,maxRooms:propertyBody.rooms,floors:[],excludeTopFloor:false,excludeGroundFloorAndBelow:true},status:201});
  const lower=[];
  for(const floor of [0,-1])lower.push(await call('/properties',{token:seller,method:'POST',body:{...propertyBody,floor},status:201}));
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:upperOnly.id}});
  const upperFeed=await call('/feed',{token:buyer});
  assert.ok(upperFeed.items.some(item=>item.propertyId===property.id),'An upper-floor home satisfies an otherwise unrestricted floor exclusion');
  assert.ok(upperFeed.items.every(item=>![unknown,...lower].some(home=>home.id===item.propertyId)),'Ground and basement floors, including a property with unspecified optional attributes, cannot be perfect matches for the exclusion');
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
  const duplicate=await call('/searches/'+search.id,{token:buyer,method:'PUT',body:{...searchBody,conditions:['Jó','Jó'],floors:[11,11]}});
  assert.deepEqual(duplicate.conditions,['Jó']);assert.deepEqual(duplicate.floors,[8]);
  await call('/searches/'+search.id,{token:buyer,method:'PUT',body:searchBody});
  for(const field of ['condition','building','constructionAge','view','ceilingHeight']) await call('/properties',{token:seller,method:'POST',body:{...propertyBody,[field]:'Ismeretlen opció'},status:400});
  for(const buildingFloors of [-1,201,1.5,11])await call('/properties',{token:seller,method:'POST',body:{...propertyBody,buildingFloors},status:400});
  for(const [field,value] of [['conditions',['Ismeretlen']],['buildings',['Ismeretlen']],['constructionAges',['Ismeretlen']],['views',['Ismeretlen']],['floors',[12]],['conditions',[null]],['ceilingHeight','Ismeretlen']]) {
    await call('/searches',{token:buyer,method:'POST',body:{...searchBody,[field]:value},status:400});
  }
  for(const field of ['condition','floor','buildingFloors']){
    const omitted={...propertyBody};delete omitted[field];
    for(const body of [omitted,{...propertyBody,[field]:null}]){
      await call('/properties',{token:seller,method:'POST',body,status:400});
      await call('/properties/'+property.id,{token:seller,method:'PUT',body,status:400});
    }
  }
  await call('/properties',{token:seller,method:'POST',body:{...propertyBody,condition:''},status:400});
  const blank={...propertyBody,building:null,constructionAge:null,view:null,ceilingHeight:null,heatingType:null,insulated:null,energyRating:null,airConditioning:null,privateGarden:null,sharedGarden:null,solarPanels:null,parkingType:null,parkingTypes:[]};
  const reset=await call('/properties/'+property.id,{token:seller,method:'PUT',body:blank});
  for(const field of ['building','constructionAge','view','ceilingHeight','heatingType','energyRating','parkingType'])assert.equal(reset[field],'');
  for(const field of ['insulated','airConditioning','privateGarden','solarPanels'])assert.equal(reset[field],null);
  assert.equal(reset.condition,'Jó');assert.equal(reset.floor,12);assert.equal(reset.buildingFloors,14,'Clearing optional metadata must retain the required floor data');
  const restored=await call('/properties/'+property.id,{token:seller,method:'PUT',body:propertyBody});
  const refinements=await checkFormRefinements({call,buyer,seller,baseProperty});
  const land=await checkLand({buyer,seller,baseProperty,searchBody});
  const mapLand=await checkMapLand({buyer,seller});
  const commercial=await checkCommercial({buyer,seller});
  await checkPostalAddressEvidence({buyer,seller});
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
  const fixture={buyer,seller,propertyId:property.id,searchId:search.id,property:restored,search,refinements,land,mapLand,commercial};
  await verify(fixture);
  await mkdir(dirname(fixturePath),{recursive:true});
  await writeFile(fixturePath,JSON.stringify(fixture),{mode:0o600});await chmod(fixturePath,0o600);
  console.log('Attribute API integration passed: optional persistence, OR/AND filters, missing optional data exclusion, required condition/floor validation, optional clearing, false/null and the 8+ search bucket; incompatible decisions rejected.');
}
