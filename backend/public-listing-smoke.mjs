import './smoke-email.mjs';
/** Actual anonymous listing and seller-form contracts, scoped to disposable API accounts. */
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {checkPublicBudgets,verifyPublicBudgets} from './public-budget-smoke.mjs';

const source=(kind,id)=>kind+'-'+createHash('sha256').update(`otthonra:landing-source:v1:${kind}:${id.replaceAll('-','').toLowerCase()}`).digest('hex');
const fields=['hideStreet','hideHouseNumber','isAttic','energyRating','energyRatingScheme','balcony','airConditioning','privateGarden','insulated','solarPanels'];

async function checkOwnListingContext(call,path,token,activeKind){
 const context=await call(path,{token});
 assert.equal(context.available,false);assert.equal(context.unavailableReason,'own_listing');
 assert.equal(context.active?.kind??null,activeKind);assert.equal(context.item,null);
 assert.equal(context.canDecide,false);assert.equal(context.myDecision,null);assert.equal(context.matchId,null);
 assert.doesNotMatch(JSON.stringify(context),/"(?:email|phone|contact|addressDetails|latitude|longitude|position|geocodingPlaceId)"\s*:/,'Own-listing status must not load a counterpart or contact/geocoding payload');
 return context;
}

export async function checkPublicListingRefinements(call,baseProperty){
 const suffix=Date.now()+'-'+randomUUID(),accounts={};
 for(const role of ['buyer','seller']){
  const session=await call('/auth/register',{method:'POST',body:{name:'Publikus '+role,email:`public-${role}-${suffix}@example.test`,password:'PublicListingSmoke2026!',phone:'+36 20 555 0788'}});
  accounts[role]={token:session.accessToken,id:session.user.id,email:session.user.email,phone:session.user.phone};
 }
 const buyer=accounts.buyer.token,seller=accounts.seller.token;
 const base={...baseProperty,hideStreet:true,hideHouseNumber:true,title:'Minden adattal bemutatott otthon',price:52345678,area:83.5,rooms:3.5,
  description:'Világos szobák és tágas konyha.',floor:10,buildingFloors:15,floorIsUpperRange:false,
  constructionYear:new Date().getUTCFullYear()-5,constructionYearExact:true,
  balcony:null,airConditioning:null,privateGarden:null,insulated:null,solarPanels:null,isAttic:null,
  energyRating:'A++',energyRatingScheme:'',street:'OTTHONRA TEST',houseNumber:'82',postalCode:null,
  heatingType:'Gázkazán',images:['https://images.example.test/first.jpg','https://images.example.test/second.jpg']};
 let property=await call('/properties',{token:seller,method:'POST',body:base,status:201});
 const canonicalStreet=property.addressDetails.street;
 assert.equal(property.floor,10);assert.equal(property.buildingFloors,15);
 assert.equal(property.hideStreet,true);assert.equal(property.hideHouseNumber,true);
 for(const key of ['balcony','airConditioning','privateGarden','insulated','solarPanels','isAttic'])assert.equal(property[key],null,key+' must preserve the unspecified state');
 assert.equal(property.heatingType,'Gázkazán / cirkó');
 let propertyKey,publicPath,propertyContext,propertyMap;
 const selectPropertyCase=next=>{
  property=next;propertyKey=source('property',property.id);publicPath='/public/listings/property/'+propertyKey;
  propertyContext='/listings/property/'+propertyKey+'/context';propertyMap=publicPath+'/map';
 };
 selectPropertyCase(property);
 assert.equal(property.publicListingKey,propertyKey);
 await call(propertyContext,{status:401});
 assert.equal((await call(propertyContext,{token:buyer})).unavailableReason,'no_active_profile');
 await checkOwnListingContext(call,propertyContext,seller,null);
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:property.id}});
 await checkOwnListingContext(call,propertyContext,seller,'property');
 let detail=await call(publicPath);
 assert.equal(detail.key,propertyKey);assert.equal(detail.sourceKey,propertyKey);assert.equal(detail.kind,'property');
 assert.equal(detail.href,'/ingatlan/'+propertyKey);
 assert.equal(detail.listing.title,base.title);assert.deepEqual(detail.listing.images,base.images);
 for(const field of ['constructionYear','constructionYearExact']){assert.equal(detail.listing[field],base[field]);assert.equal(detail.prefill[field],base[field]);}
 for(const key of ['address','street','houseNumber'])assert.equal(detail.listing[key],'');
 const noPrivate=(item,ids=[])=>{
  const raw=JSON.stringify(item);
  for(const value of [...ids,accounts.buyer.id,accounts.seller.id,accounts.buyer.email,accounts.seller.email,accounts.buyer.phone,accounts.seller.phone])assert.ok(!raw.includes(value),'Anonymous detail must omit private identities and contacts');
  const visit=value=>{if(Array.isArray(value)){value.forEach(visit);return;}if(!value||typeof value!=='object')return;
   for(const [key,child]of Object.entries(value)){assert.ok(!['ownerId','userId','email','phone','addressDetails','latitude','longitude','position','coordinates','geocodingPlaceId','geocodingAddressKey','creationRequestId','creationRequestHash','creationRequestHashVersion'].includes(key),'Anonymous detail exposed '+key);visit(child);}};
  visit(item);
 };
 noPrivate(detail,[property.id]);
 let map=await call(propertyMap);noPrivate(map,[property.id]);assert.equal(map.externalUrl,null);assert.equal(map.available,true);assert.equal(map.locationIds.length,1);
 assert.ok(map.locationIds[0].startsWith('neighborhood:')||map.locationIds[0]==='city:'+base.city,'A hidden home exposes only a containing neighborhood or its municipality');
 assert.ok(property.neighborhoodIds.length?property.neighborhoodIds.includes(map.locationIds[0]):map.locationIds[0]==='city:'+base.city,'A hidden map outline must actually contain the saved property point');
 for(const path of ['/public/listings/property/'+property.id,'/public/listings/search/'+propertyKey,'/public/listings/property/property-'+'0'.repeat(64)])await call(path,{status:404});
 const criteria={title:'Pontos tetőtér- és energiaigény',city:baseProperty.city,locationIds:[baseProperty.locationId],type:'Lakás',
  minPrice:base.price,maxPrice:base.price,minArea:base.area,maxArea:base.area,minRooms:Math.floor(base.rooms),maxRooms:Math.ceil(base.rooms),
  balcony:false,elevator:false,atticPreference:'only',minEnergyRating:'B',description:'Tágas, világos otthont keresek.'};
 let search=await call('/searches',{token:buyer,method:'POST',body:criteria,status:201});
 assert.equal(search.publicListingKey,source('search',search.id));
 const ownSearchContext='/listings/search/'+search.publicListingKey+'/context';
 await checkOwnListingContext(call,ownSearchContext,buyer,null);
 await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
 await checkOwnListingContext(call,ownSearchContext,buyer,'search');
 const has=async()=> (await call('/feed',{token:buyer})).items.some(item=>item.propertyId===property.id&&item.isExact);
 assert.equal(await has(),false,'Unknown attic and unmarked legacy energy cannot satisfy explicit criteria');
 const modern={...base,isAttic:true,energyRating:'A+',energyRatingScheme:'2023',balcony:false,airConditioning:false,privateGarden:false,insulated:false,solarPanels:false,hideStreet:false,hideHouseNumber:false};
 property=await call('/properties/'+property.id,{token:seller,method:'PUT',body:modern});
 assert.equal(await has(),true);
 let listingContext=await call(propertyContext,{token:buyer});
 assert.equal(listingContext.available,true);assert.equal(listingContext.canDecide,true);assert.equal(listingContext.compatibilityScore,100);assert.equal(listingContext.isExact,true);
 assert.equal(listingContext.active.id,search.id);assert.equal(listingContext.active.maxPrice,criteria.maxPrice);assert.equal(listingContext.likeCost,0);
 assert.equal(listingContext.myDecision,null);assert.equal(listingContext.item.property.publicListingKey,propertyKey);
 assert.equal(listingContext.item.property.addressDetails,null,'The detail context never needs even an owned geocoding payload');
 const ordinary=(await call('/feed',{token:buyer})).items.find(row=>row.propertyId===property.id);
 for(const key of ['compatibilityScore','isExact','matchDetails'])assert.deepEqual(listingContext.item[key],ordinary[key],'Public detail and discovery must use the same '+key);
 map=await call(propertyMap);assert.deepEqual(map.locationIds,[]);assert.match(map.externalUrl,/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);assert.ok(decodeURIComponent(map.externalUrl).includes(canonicalStreet+' 82'));
 noPrivate(map,[property.id]);
 const stored=(await call('/me/entities',{token:seller})).properties.find(row=>row.id===property.id);
 for(const key of ['hideStreet','hideHouseNumber','balcony','airConditioning','privateGarden','insulated','solarPanels'])assert.equal(stored[key],false,key+' false must survive actual EF/MySQL persistence');
 assert.equal(stored.isAttic,true);assert.equal(stored.energyRatingScheme,'2023');
 detail=await call(publicPath);assert.equal(detail.listing.street,canonicalStreet);assert.equal(detail.listing.houseNumber,'82');assert.equal(detail.listing.address,canonicalStreet+' 82');noPrivate(detail,[property.id]);
 property=await call('/properties/'+property.id,{token:seller,method:'PUT',body:{...modern,hideHouseNumber:true}});
 map=await call(propertyMap);assert.equal(map.externalUrl,null);assert.ok(map.locationIds.length===1);assert.ok(!JSON.stringify(map).includes(canonicalStreet));
 detail=await call(publicPath);assert.equal(detail.listing.street,canonicalStreet);assert.equal(detail.listing.houseNumber,'');assert.equal(detail.listing.address,canonicalStreet);
 search=await call('/searches/'+search.id,{token:buyer,method:'PUT',body:{...criteria,atticPreference:'exclude'}});
 assert.equal(await has(),false,'Known attic homes must not satisfy the exclusion');
 // Address visibility, energy and nullable amenities are independent scenarios.
 // Give each scenario its own starting row rather than exceeding the production
 // rule of two material edits in a rolling sixty-day window.
 selectPropertyCase(await call('/properties',{token:seller,method:'POST',body:modern,status:201}));
 const nonAttic={...modern,isAttic:false,hideStreet:true,hideHouseNumber:false};
 property=await call('/properties/'+property.id,{token:seller,method:'PUT',body:nonAttic});
 assert.equal(property.hideHouseNumber,true,'Hiding the street also hides its number');
 assert.equal(await has(),true,'A hidden street remains eligible through its city/district location');
 assert.deepEqual(property.neighborhoodIds,stored.neighborhoodIds,'Visibility edits must retain indexed neighborhood membership');
 assert.equal(property.addressDetails.latitude,stored.addressDetails.latitude);assert.equal(property.addressDetails.longitude,stored.addressDetails.longitude);
 detail=await call(publicPath);for(const key of ['street','houseNumber','address'])assert.equal(detail.listing[key],'');
 property=await call('/properties/'+property.id,{token:seller,method:'PUT',body:{...nonAttic,energyRating:'A++',energyRatingScheme:''}});
 assert.equal(await has(),false,'A legacy-looking good label is not proof of the current energy scheme');
 selectPropertyCase(await call('/properties',{token:seller,method:'POST',body:{...nonAttic,energyRating:'A++',energyRatingScheme:''},status:201}));
 property=await call('/properties/'+property.id,{token:seller,method:'PUT',body:{...nonAttic,balcony:null}});
 search=await call('/searches/'+search.id,{token:buyer,method:'PUT',body:{...criteria,atticPreference:'exclude',balcony:true}});
 assert.equal(await has(),false,'Unknown balcony does not satisfy a balcony requirement');
 property=await call('/properties/'+property.id,{token:seller,method:'PUT',body:{...nonAttic,balcony:false}});assert.equal(await has(),false);
 selectPropertyCase(await call('/properties',{token:seller,method:'POST',body:nonAttic,status:201}));
 property=await call('/properties/'+property.id,{token:seller,method:'PUT',body:{...nonAttic,balcony:true}});assert.equal(await has(),true);
 for(const changes of [{energyRating:'AA',energyRatingScheme:'2023'},{energyRating:'A',energyRatingScheme:'unknown'}])await call('/properties',{token:seller,method:'POST',body:{...base,...changes},status:400});
 await call('/searches',{token:buyer,method:'POST',body:{...criteria,minEnergyRating:'AA'},status:400});
 await call('/searches',{token:buyer,method:'POST',body:{...criteria,atticPreference:'unknown'},status:400});
 // A full public search can be copied without inventing any bound or losing an optional criterion.
 const cloneBody={...criteria,title:'Másolható részletes keresés',minPrice:null,maxPrice:75000000,minArea:70,maxArea:null,minRooms:3,maxRooms:null,
  conditions:['Jó','Új/felújított'],buildings:['Tégla'],constructionAges:['10 évnél fiatalabb'],views:['Kertre néző'],ceilingHeight:'3 m feletti',
  floors:[0.5,8],heatingTypes:['Gázkazán','Hőszivattyú'],balcony:true,elevator:true,excludeTopFloor:true,airConditioning:true,privateGarden:true,
  atticPreference:'exclude',minEnergyRating:'C',higherFloorWithElevator:true,moveIn:'3 hónapon belül',financing:'Főként önerő'};
 const clonedSearch=await call('/searches',{token:buyer,method:'POST',body:cloneBody,status:201});
 const searchKey=source('search',clonedSearch.id),searchPath='/public/listings/search/'+searchKey;
 const searchDetail=await call(searchPath);noPrivate(searchDetail,[clonedSearch.id]);
 for(const key of ['minPrice','maxPrice','minArea','maxArea','minRooms','maxRooms','conditions','buildings','constructionAges','views','ceilingHeight','floors','balcony','elevator','excludeTopFloor','airConditioning','privateGarden','atticPreference','minEnergyRating','higherFloorWithElevator','moveIn','financing'])assert.deepEqual(searchDetail.clonePrefill[key],cloneBody[key],key+' must round-trip into the anonymous search clone');
 assert.equal(Object.hasOwn(searchDetail.clonePrefill,'description'),false,'Cloning a search must not reuse the original advertiser description');
 assert.deepEqual(searchDetail.clonePrefill.heatingTypes,['Gázkazán / cirkó','Hőszivattyú']);
 assert.deepEqual(searchDetail.clonePrefill.locations.map(row=>row.id),cloneBody.locationIds);
 assert.equal(Object.hasOwn(searchDetail.clonePrefill,'title'),false,'A copied profile receives a new automatic title');
 map=await call(searchPath+'/map');assert.deepEqual(map.locationIds,cloneBody.locationIds);assert.equal(map.externalUrl,null);noPrivate(map,[clonedSearch.id]);
 await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:clonedSearch.id}});
 await checkOwnListingContext(call,'/listings/search/'+searchKey+'/context',buyer,'search');
 await call('/searches/'+clonedSearch.id,{token:buyer,method:'PUT',body:{...criteria,atticPreference:'exclude',balcony:true}});
 await call('/decisions',{token:buyer,method:'POST',body:{propertyId:property.id,searchRequestId:clonedSearch.id,liked:false}});
 listingContext=await call(propertyContext,{token:buyer});assert.equal(listingContext.myDecision,'passed');assert.equal(listingContext.canDecide,false);assert.equal(listingContext.unavailableReason,'already_passed');
 await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:search.id}});
 const request=randomUUID(),onceBody={...base,title:'Egyszer menthető nullable erkély',price:base.price+1,creationRequestId:request};
 const once=await call('/properties',{token:seller,method:'POST',body:onceBody,status:201});
 const replay=await call('/properties',{token:seller,method:'POST',body:onceBody});assert.equal(replay.id,once.id);assert.equal(replay.balcony,null);
 await call('/properties',{token:seller,method:'POST',body:{...onceBody,balcony:false},status:409});
 // Use disposable extra rows to prove archived public URLs do not remain accessible.
 await call('/properties/'+once.id,{token:seller,method:'DELETE',status:204});
 await call('/public/listings/property/'+source('property',once.id),{status:404});
 await call('/public/listings/property/'+source('property',once.id)+'/map',{status:404});
 await call('/listings/property/'+source('property',once.id)+'/context',{token:buyer,status:404});
 await call('/searches/'+clonedSearch.id,{token:buyer,method:'DELETE',status:204});await call(searchPath,{status:404});
 const budget=await checkPublicBudgets(call,{buyer,seller});
 await checkListingBudgetContexts(call,budget);
 await checkListingProfileOptions(call,budget,baseProperty);
 await checkListingConnections(call,budget,baseProperty,accounts);
 const expected={seller,buyer,propertyId:property.id,searchId:search.id,fields:Object.fromEntries(fields.map(key=>[key,property[key]])),
  search:{atticPreference:search.atticPreference,minEnergyRating:search.minEnergyRating,balcony:search.balcony},publicPath,budget};
 console.log('Public listing API checks passed: visibility persistence, nullable amenities, attic/energy criteria, full anonymous details and cloning, archive 404, and version-two null/false idempotency.');
 return expected;
}

async function checkListingConnections(call,budget,baseProperty,accounts){
 const {buyer,seller}=budget,path=(kind,id)=>'/listings/'+kind+'/'+source(kind,id)+'/connection';
 const matched=(await call('/matches',{token:seller})).find(row=>row.id===budget.matchId);assert.ok(matched);
 const propertyPath=path('property',matched.property.id),searchPath=path('search',matched.searchRequest.id);
 await call(propertyPath,{status:401});await call(searchPath,{status:401});
 for(const bad of ['/listings/property/'+source('search',matched.searchRequest.id)+'/connection','/listings/property/property-'+'0'.repeat(64)+'/connection'])await call(bad,{token:buyer,status:404});
 const stable=async(token)=>{const entity=await call('/me/entities',{token}),me=await call('/me',{token});return{active:entity.active,credits:me.credits,decisions:entity.decisions,ledger:await call('/credits/ledger',{token})};};
 const minimal=response=>{
  assert.equal(response.connected,true);assert.ok(response.matchId);assert.ok(response.contact.email);assert.ok(response.contact.phone);
  assert.deepEqual(Object.keys(response.contact).sort(),['accountType','email','id','name','phone']);
  for(const kind of ['property','searchRequest'])assert.deepEqual(Object.keys(response[kind]).sort(),['id','publicListingKey','title']);
  assert.doesNotMatch(JSON.stringify(response),/addressDetails|latitude|longitude|geocoding|creationRequest|ownerId|passwordHash|maxPrice|publicMaxPrice|minPrice|90000000|80000000/);
 };
 // Current active profiles point elsewhere. Existing contact authorization is
 // account/pair-scoped and never silently activates its old owned profile.
 const beforeBuyer=await stable(buyer),beforeSeller=await stable(seller);
 const buyerConnection=await call(propertyPath,{token:buyer}),sellerConnection=await call(searchPath,{token:seller});minimal(buyerConnection);minimal(sellerConnection);
 assert.equal(buyerConnection.matchId,budget.matchId);assert.equal(buyerConnection.contact.id,accounts.seller.id);assert.equal(buyerConnection.contact.email,accounts.seller.email);
 assert.equal(sellerConnection.matchId,budget.matchId);assert.equal(sellerConnection.contact.id,accounts.buyer.id);assert.equal(sellerConnection.contact.email,accounts.buyer.email);
 assert.equal(buyerConnection.property.publicListingKey,source('property',matched.property.id));assert.equal(sellerConnection.searchRequest.publicListingKey,source('search',matched.searchRequest.id));
 for(const [token,url]of [[seller,propertyPath],[buyer,searchPath],[buyer,path('property',budget.propertyId)]]){
  const missing=await call(url,{token});assert.equal(missing.connected,false);assert.equal(missing.contact,null);assert.equal(missing.matchId,null);
 }
 assert.deepEqual(await stable(buyer),beforeBuyer);assert.deepEqual(await stable(seller),beforeSeller,'Read-only connections must not bill, decide or switch the active profile');
 // A separate disposable pair proves a deleted own profile does not erase
 // contact history, even when the current selection becomes completely empty.
 const ownProperty=await call('/properties',{token:seller,method:'POST',status:201,body:{...baseProperty,title:'Törölt saját profil kapcsolatpróbája',street:'OTTHONRA TEST',houseNumber:'92',price:30_000_000,area:50,rooms:2}});
 const ownSearch=await call('/searches',{token:buyer,method:'POST',status:201,body:{title:'Kapcsolati előzménypróba',city:ownProperty.city,locationIds:[ownProperty.locationId],type:ownProperty.type,maxPrice:40_000_000,balcony:false,elevator:false}});
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:ownProperty.id}});await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:ownSearch.id}});
 await call('/decisions',{token:seller,method:'POST',body:{propertyId:ownProperty.id,searchRequestId:ownSearch.id,liked:true,listingKey:source('search',ownSearch.id)}});
 const mutual=await call('/decisions',{token:buyer,method:'POST',body:{propertyId:ownProperty.id,searchRequestId:ownSearch.id,liked:true,listingKey:source('property',ownProperty.id)}});assert.ok(mutual.matchId);
 await call('/properties/'+ownProperty.id,{token:seller,method:'DELETE',status:204});
 assert.equal((await call('/me/entities',{token:seller})).active,null);
 const historical=await call(path('search',ownSearch.id),{token:seller});minimal(historical);assert.equal(historical.matchId,mutual.matchId);assert.equal(historical.contact.id,accounts.buyer.id);
 await call(path('property',ownProperty.id),{token:buyer,status:404});
 // An archived matched property remains connection evidence: switching to a
 // fresh property cannot reconnect this same search, or incur another charge.
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:budget.propertyId}});
 const historicalContext=await call('/listings/search/'+source('search',ownSearch.id)+'/context',{token:seller});
 assert.equal(historicalContext.canDecide,false);assert.equal(historicalContext.unavailableReason,'already_connected');
 assert.equal(historicalContext.matchId,null);minimal(historicalContext.existingConnection);
 assert.equal(historicalContext.existingConnection.matchId,mutual.matchId);
 assert.equal(historicalContext.existingConnection.property.id,ownProperty.id);
 const blockedBefore=await stable(seller);
 await call('/decisions',{token:seller,method:'POST',status:409,body:{propertyId:budget.propertyId,searchRequestId:ownSearch.id,liked:true,listingKey:source('search',ownSearch.id)}});
 assert.deepEqual(await stable(seller),blockedBefore,'Archived-history exclusions cannot charge or create a decision');
 await call('/searches/'+ownSearch.id,{token:buyer,method:'DELETE',status:204});await call(path('search',ownSearch.id),{token:seller,status:404});
 assert.ok((await call('/matches',{token:seller})).some(row=>row.id===mutual.matchId),'Existing conversations survive removal of their profiles');
 // Two pending likes on different properties race to connect the same
 // search. Stable participant locks permit one new match and one409 only.
 // No account/register or test timing changes are needed for this race.
 const raceProperties=[];
 for(const number of [94,96,98])raceProperties.push(await call('/properties',{token:seller,method:'POST',status:201,body:{...baseProperty,title:'Párhuzamos kapcsolatpróba '+number,street:'OTTHONRA TEST',houseNumber:String(number),price:30_000_000,area:50,rooms:2}}));
 const raceSearchBody={title:'Egy kereséshez egy kapcsolat ugyanazzal az eladóval',city:raceProperties[0].city,locationIds:[raceProperties[0].locationId],type:raceProperties[0].type,maxPrice:40_000_000,balcony:false,elevator:false};
 const raceSearch=await call('/searches',{token:buyer,method:'POST',status:201,body:raceSearchBody});
 const secondSearch=await call('/searches',{token:buyer,method:'POST',status:201,body:{...raceSearchBody,title:'Másik keresés a párhuzamos próbához'}});
 const [r1,r2,r3]=raceProperties;
 const decide=(token,p,request,liked=true,status=200)=>call('/decisions',{token,method:'POST',status,body:{propertyId:p.id,searchRequestId:request.id,liked,listingKey:source(token===buyer?'property':'search',token===buyer?p.id:request.id)}});
 await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:raceSearch.id}});
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:r2.id}});
 await decide(buyer,r1,raceSearch);await decide(seller,r2,raceSearch);
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:r1.id}});
 const raceBefore={buyer:await stable(buyer),seller:await stable(seller)};
 const raced=await Promise.allSettled([decide(seller,r1,raceSearch),decide(buyer,r2,raceSearch)]);
 const accepted=raced.filter(row=>row.status==='fulfilled'),denied=raced.filter(row=>row.status==='rejected');
 assert.equal(accepted.length,1,'Concurrent reciprocal decisions must create exactly one match');assert.equal(denied.length,1);
 assert.equal(denied[0].reason.actual,409,'The losing concurrent decision must be a business conflict');
 const winning=accepted[0].value;assert.equal(winning.matchCreated,true);assert.ok(winning.matchId);
 const raceMatches=(await call('/matches',{token:buyer})).filter(row=>row.searchRequest.id===raceSearch.id);
 assert.equal(raceMatches.length,1);assert.equal(raceMatches[0].id,winning.matchId);
 const raceAfter={buyer:await stable(buyer),seller:await stable(seller)};
 assert.equal(raceAfter.buyer.credits+raceAfter.seller.credits,raceBefore.buyer.credits+raceBefore.seller.credits-winning.charged,'Only the accepted reciprocal decision may charge');
 assert.equal(raceAfter.buyer.decisions.length+raceAfter.seller.decisions.length,raceBefore.buyer.decisions.length+raceBefore.seller.decisions.length+1);
 assert.equal((await decide(buyer,r1,raceSearch)).recorded,false,'A prior receipt remains replayable after another profile wins');
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:r2.id}});
 assert.equal((await decide(seller,r2,raceSearch)).recorded,false);
 // Both axes reject fresh likes and passes without mutating state. Viewing
 // these pairs supplies the actual existing contact, not a fictional match.
 const winningProperty=raceProperties.find(row=>row.id===winning.match.property.id);assert.ok(winningProperty);
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:winningProperty.id}});
 const blockSeller=await stable(seller),blockBuyer=await stable(buyer);
 for(const liked of [true,false]){
  await decide(seller,winningProperty,secondSearch,liked,409);
  await decide(buyer,r3,raceSearch,liked,409);
 }
 assert.deepEqual(await stable(seller),blockSeller);assert.deepEqual(await stable(buyer),blockBuyer);
 for(const [token,kind,id]of [[seller,'search',secondSearch.id],[buyer,'property',r3.id]]){
  const context=await call('/listings/'+kind+'/'+source(kind,id)+'/context',{token});
  assert.equal(context.canDecide,false);assert.equal(context.unavailableReason,'already_connected');assert.equal(context.matchId,null);
  minimal(context.existingConnection);assert.equal(context.existingConnection.matchId,winning.matchId);
 }
 assert.equal((await call('/feed?includeApproximate=true',{token:buyer})).items.some(row=>row.property.ownerId===accounts.seller.id),false);
 assert.equal((await call('/incoming-likes',{token:buyer})).items.some(row=>row.property.ownerId===accounts.seller.id),false);
 assert.equal((await call('/feed?includeApproximate=true',{token:seller})).items.some(row=>row.searchRequest.ownerId===accounts.buyer.id),false);
 assert.equal((await call('/incoming-likes',{token:seller})).items.some(row=>row.searchRequest.ownerId===accounts.buyer.id),false);
 // Two entirely fresh profiles of the same accounts remain eligible.
 await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:secondSearch.id}});
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:r3.id}});
 assert.equal((await call('/listings/property/'+source('property',r3.id)+'/context',{token:buyer})).canDecide,true);
 assert.equal((await call('/listings/search/'+source('search',secondSearch.id)+'/context',{token:seller})).canDecide,true);
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:budget.propertyId}});await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:budget.searchId}});
 console.log('Listing connection checks passed: authenticated exact-entity contacts and linked profiles, unrelated/own listing denial, active-independent read-only access, private-budget/address exclusion and archived-own conversation history.');
}

async function checkListingBudgetContexts(call,budget){
 const {buyer,seller,propertyId,searchId,matchId}=budget;
 const propertyPath='/listings/property/'+source('property',propertyId)+'/context',searchPath='/listings/search/'+source('search',searchId)+'/context';
 const buyerContext=await call(propertyPath,{token:buyer}),sellerContext=await call(searchPath,{token:seller});
 assert.equal(buyerContext.compatibilityScore,100);assert.equal(buyerContext.isExact,true);assert.equal(buyerContext.active.maxPrice,90_000_000);
 assert.equal(sellerContext.compatible,true);assert.equal(sellerContext.isExact,false);assert.ok(sellerContext.compatibilityScore<100);assert.equal(sellerContext.requiresApproximateConsent,false);assert.equal(sellerContext.canDecide,true);
 assert.equal(sellerContext.item.searchRequest.maxPrice,70_000_000);assert.equal(Object.hasOwn(sellerContext.item.searchRequest,'publicMaxPrice'),false);
 const foreign=JSON.stringify(sellerContext);assert.ok(!foreign.includes('90000000'));assert.ok(!foreign.includes('80000000'));
 for(const context of [buyerContext,sellerContext]){
  const visit=value=>{if(!value||typeof value!=='object')return;for(const [key,child]of Object.entries(value)){assert.ok(!['latitude','longitude','position','coordinates','provider','phone','email','geocodingPlaceId','geocodingAddressKey','streetId'].includes(key),'Detail context leaked '+key);visit(child);}};
  visit(context);
 }
 const matched=(await call('/matches',{token:seller})).find(row=>row.id===matchId);assert.ok(matched);
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:matched.property.id}});
 const prior=await call('/listings/search/'+source('search',matched.searchRequest.id)+'/context',{token:seller});assert.equal(prior.myDecision,'liked');assert.equal(prior.matchId,matchId);assert.equal(prior.canDecide,false);
 // A mutual connection retains its decision/contact state, but no longer
 // advertises an unanswered incoming request or its response deadline.
 assert.equal(prior.item.likedYou,false);for(const field of ['incomingDecisionId','likedAt','expiresAt'])assert.equal(prior.item[field],null);
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:propertyId}});
 const ownSearch=(await call('/me/entities',{token:buyer})).searchRequests.find(row=>row.id===searchId);assert.ok(ownSearch);
 const exact=await call('/searches',{token:buyer,method:'POST',body:{title:'Felfedezésben előbb teljes egyezés',city:ownSearch.city,locationIds:ownSearch.locationIds,type:ownSearch.type,maxPrice:100_000_000,publicMaxPrice:85_000_000,balcony:false,elevator:false},status:201});
 const direct=await call(searchPath,{token:seller});assert.equal(direct.hasUnseenExact,false);assert.equal(direct.canDecide,true);assert.equal(direct.requiresApproximateConsent,false);assert.equal(direct.unavailableReason,null);
 // Discovery keeps the exact-first gate, whereas a detail action names and
 // validates the actual opposite listing and may decide an eligible partial.
 await call('/decisions',{token:seller,method:'POST',body:{propertyId,searchRequestId:searchId,liked:false,allowApproximate:true},status:400});
 const partial=await call('/searches',{token:buyer,method:'POST',body:{title:'Közvetlen részleges adatlapdöntés',city:ownSearch.city,locationIds:ownSearch.locationIds,type:ownSearch.type,maxPrice:90_000_000,publicMaxPrice:70_000_000,balcony:false,elevator:false},status:201});
 const partialKey=source('search',partial.id),partialPath='/listings/search/'+partialKey+'/context';
 const partialContext=await call(partialPath,{token:seller});assert.equal(partialContext.isExact,false);assert.equal(partialContext.canDecide,true);
 const wrongType=await call('/searches',{token:buyer,method:'POST',body:{title:'Eltérő típus nem engedélyezhető',city:ownSearch.city,locationIds:ownSearch.locationIds,type:'Ház',maxPrice:90_000_000,balcony:false,elevator:false},status:201});
 const wrongTypeContext=await call('/listings/search/'+source('search',wrongType.id)+'/context',{token:seller});assert.equal(wrongTypeContext.canDecide,false);assert.equal(wrongTypeContext.compatible,false);
 await call('/decisions',{token:seller,method:'POST',body:{propertyId,searchRequestId:wrongType.id,liked:true,listingKey:source('search',wrongType.id)},status:400});
 await call('/searches/'+wrongType.id,{token:buyer,method:'DELETE',status:204});
 const beforeDirect=(await call('/me',{token:seller})).credits,beforeDirectLedger=await call('/credits/ledger',{token:seller});
 const partialDecision={propertyId,searchRequestId:partial.id,liked:true};
 await call('/decisions',{token:seller,method:'POST',body:{...partialDecision,allowApproximate:true},status:400});
 for(const listingKey of ['',source('property',propertyId),source('search',exact.id),'search-'+'0'.repeat(64)])
  await call('/decisions',{token:seller,method:'POST',body:{...partialDecision,listingKey},status:400});
 await call('/decisions',{token:seller,method:'POST',body:{...partialDecision,propertyId:matched.property.id,listingKey:partialKey},status:403});
 assert.equal((await call('/me',{token:seller})).credits,beforeDirect);assert.deepEqual(await call('/credits/ledger',{token:seller}),beforeDirectLedger,'Invalid detail keys and active pairs never debit credits');
 const accepted=await call('/decisions',{token:seller,method:'POST',body:{...partialDecision,listingKey:partialKey}});assert.equal(accepted.charged,2);assert.equal(accepted.matchId,null);
 const retry=await call('/decisions',{token:seller,method:'POST',body:{...partialDecision,listingKey:partialKey}});assert.equal(retry.charged,0);assert.equal((await call('/me',{token:seller})).credits,beforeDirect-2);
 await call('/decisions',{token:seller,method:'POST',body:{...partialDecision,liked:false,listingKey:partialKey},status:409});
 const decided=await call(partialPath,{token:seller});assert.equal(decided.myDecision,'liked');assert.equal(decided.canDecide,false);
 const buyerPartial=await call('/searches',{token:buyer,method:'POST',body:{title:'Közvetlen részleges elutasítás',city:ownSearch.city,locationIds:ownSearch.locationIds,type:ownSearch.type,maxPrice:60_000_000,balcony:false,elevator:false},status:201});
 await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:buyerPartial.id}});
 const buyerPartialContext=await call(propertyPath,{token:buyer});assert.equal(buyerPartialContext.isExact,false);assert.equal(buyerPartialContext.canDecide,true);
 // With no unseen exact pair, discovery now permits this partial decision
 // without a consent flag or direct-listing exception. The verified detail
 // key still replays the same immutable receipt without another charge.
 const automaticPass=await call('/decisions',{token:buyer,method:'POST',body:{propertyId,searchRequestId:buyerPartial.id,liked:false}});assert.equal(automaticPass.recorded,true);assert.equal(automaticPass.charged,0);
 const detailPassReplay=await call('/decisions',{token:buyer,method:'POST',body:{propertyId,searchRequestId:buyerPartial.id,liked:false,listingKey:source('property',propertyId)}});assert.equal(detailPassReplay.recorded,false);assert.equal(detailPassReplay.charged,0);
 const passed=await call(propertyPath,{token:buyer});assert.equal(passed.myDecision,'passed');assert.equal(passed.canDecide,false);
 await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:searchId}});
 for(const row of [partial,buyerPartial])await call('/searches/'+row.id,{token:buyer,method:'DELETE',status:204});
 await call('/searches/'+exact.id,{token:buyer,method:'DELETE',status:204});
 const selfSearch=await call('/searches',{token:seller,method:'POST',body:{title:'Saját profil nem lehet partner',city:ownSearch.city,locationIds:ownSearch.locationIds,type:ownSearch.type,balcony:false,elevator:false},status:201});
 const selfSearchPath='/listings/search/'+source('search',selfSearch.id)+'/context';
 await checkOwnListingContext(call,selfSearchPath,seller,'property');
 const foreignSameKind=await call(selfSearchPath,{token:buyer});assert.equal(foreignSameKind.unavailableReason,'opposite_profile_required');assert.equal(foreignSameKind.item,null,'An unrelated same-kind listing still requires an opposite profile');
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'search',id:selfSearch.id}});
 await checkOwnListingContext(call,selfSearchPath,seller,'search');
 await checkOwnListingContext(call,propertyPath,seller,'search');
 await call('/searches/'+selfSearch.id,{token:seller,method:'DELETE',status:204});
 await call('/me/active',{token:seller,method:'PUT',body:{kind:'property',id:propertyId}});
 const streets=(await call('/locations?q='+encodeURIComponent('Budapest Nádor')+'&kind=search&limit=25')).items.filter(row=>row.kind==='street');assert.ok(streets.length);
 const streetSearch=await call('/searches',{token:buyer,method:'POST',body:{title:'Utca térképi adatvédelme',city:streets[0].city,locationIds:[streets[0].id],type:'Lakás',balcony:false,elevator:false},status:201});
 const mapPath='/public/listings/search/'+source('search',streetSearch.id)+'/map';
 const onlyStreet=await call(mapPath);assert.equal(onlyStreet.available,false);assert.deepEqual(onlyStreet.locationIds,[]);assert.equal(onlyStreet.externalUrl,null);assert.ok(!JSON.stringify(onlyStreet).includes(streets[0].id));
 await call('/searches/'+streetSearch.id,{token:buyer,method:'PUT',body:{title:streetSearch.title,city:streetSearch.city,locationIds:[streets[0].id,'city:Debrecen'],type:'Lakás',balcony:false,elevator:false}});
 assert.deepEqual((await call(mapPath)).locationIds,['city:Debrecen']);
 await call('/searches/'+streetSearch.id,{token:buyer,method:'DELETE',status:204});
 console.log('Shared listing context checks passed: validated direct partial decisions despite remaining exact discoveries, automatic exact-first discovery, active-pair enforcement, idempotent charges, asymmetric private budgets, prior pass/like/match states, and coordinate-free map descriptors.');
}

async function checkListingProfileOptions(call,budget,baseProperty){
 const {buyer,seller,propertyId,searchId}=budget,propertyKey=source('property',propertyId),searchKey=source('search',searchId);
 const buyerPath='/listings/property/'+propertyKey+'/profiles',sellerPath='/listings/search/'+searchKey+'/profiles';
 await call(buyerPath,{status:401});
 for(const suffix of ['?offset=-1','?offset=1000001','?limit=0','?limit=51'])await call(buyerPath+suffix,{token:buyer,status:400});
 await call('/listings/property/property-'+'0'.repeat(64)+'/profiles',{token:buyer,status:404});
 const own=await call(buyerPath,{token:seller});assert.equal(own.unavailableReason,'own_listing');assert.equal(own.total,0);assert.deepEqual(own.items,[]);
 const current=await call('/me/entities',{token:buyer}),wanted=current.searchRequests.find(row=>row.id===searchId);assert.ok(wanted);
 const created=[];let entryProperty=null;
 const snapshot=async token=>{
  const entities=await call('/me/entities',{token}),ledger=await call('/credits/ledger',{token});
  return {active:entities.active,decisions:entities.decisions,ledger};
 };
 const privateFree=value=>{
  const visit=item=>{if(!item||typeof item!=='object')return;for(const [key,child]of Object.entries(item)){assert.ok(!['ownerId','userId','street','houseNumber','address','addressDetails','latitude','longitude','position','coordinates','email','phone','provider','geocodingPlaceId','geocodingAddressKey','creationRequestId','creationRequestHash'].includes(key),'Profile picker leaked '+key);visit(child);}};
  visit(value);
 };
 try{
  // A page genuinely spans more than fifty live owned rows. Search creation
  // needs no geocoder and reuses this suite's accounts rather than auth bursts.
  for(let index=0;index<51;index++)created.push(await call('/searches',{token:buyer,method:'POST',status:201,body:{
   title:(index===48||index===49?'ZZZ Globálisan legjobb ':'Profilválasztó próba ')+String(index).padStart(2,'0'),city:index===0?'Debrecen':wanted.city,
   locationIds:index===0?['city:Debrecen']:wanted.locationIds,type:index===1?'Ház':wanted.type,
   maxPrice:index===48?250_000_000:index===49?240_000_000:index===46?190_000_000:index===47?180_000_000:90_000_000,publicMaxPrice:70_000_000,balcony:false,elevator:false}}));
  const archived=created.at(-1);await call('/searches/'+archived.id,{token:buyer,method:'DELETE',status:204});archived.archived=true;
  const before=await snapshot(buyer),owned=(await call('/me/entities',{token:buyer})).searchRequests.filter(row=>!row.archived);
  const first=await call(buyerPath,{token:buyer});assert.equal(first.kind,'search');assert.equal(first.offset,0);assert.equal(first.limit,50);
  assert.equal(first.items.length,50);assert.equal(first.total,owned.length);assert.equal(first.hasMore,true);
  assert.equal(first.items[0].profile.id,searchId);assert.equal(first.items[0].isActive,true);assert.equal(first.items[0].score,100);
  assert.equal(first.items[0].profile.maxPrice,90_000_000,'A buyer may see its own actual maximum');
  const all=[...first.items];let offset=first.items.length;
  while(offset<first.total){const page=await call(buyerPath+'?offset='+offset+'&limit=50',{token:buyer});assert.equal(page.total,first.total);assert.equal(page.offset,offset);all.push(...page.items);offset+=page.items.length;assert.ok(page.items.length>0);assert.equal(page.hasMore,offset<first.total);}
  assert.equal(new Set(all.map(item=>item.profile.id)).size,first.total,'Stable pages never repeat or omit an owned choice');
  assert.deepEqual(all.map(item=>item.profile.id).sort(),owned.map(item=>item.id).sort());
  assert.ok(all.every(item=>item.profile.kind==='search'&&item.profile.id!==archived.id));
  const wrongType=all.find(item=>item.profile.id===created[1].id);assert.ok(wrongType);assert.equal(wrongType.compatible,false);assert.equal(wrongType.score,0);
  const outside=all.find(item=>item.profile.id===created[0].id);assert.ok(outside);assert.equal(outside.compatible,true);assert.ok(outside.score<100,'Batched geography evaluates an outside-town owned search without inventing a perfect match');
  privateFree(first);assert.deepEqual(await snapshot(buyer),before,'Listing choices never activate, debit, decide or mutate the ledger');
  const empty=await call(buyerPath+'?offset='+first.total,{token:buyer});assert.deepEqual(empty.items,[]);assert.equal(empty.hasMore,false);
  const prior=await call('/listings/property/'+propertyKey+'/context',{token:buyer});assert.equal(prior.active.id,searchId);assert.equal(prior.compatibilityScore,first.items[0].score);
  // Seller scores must use the counterpart's public cap. The displayed own
  // property summary never carries that counterpart's private maximum.
  const sellerBefore=await snapshot(seller),properties=await call(sellerPath,{token:seller});assert.equal(properties.kind,'property');
  const high=properties.items.find(item=>item.profile.id===propertyId);assert.ok(high);assert.equal(high.isActive,true);assert.equal(high.compatible,true);assert.equal(high.isExact,false);assert.ok(high.score<100);
  privateFree(properties);assert.ok(!JSON.stringify(properties).includes('90000000'));assert.ok(!JSON.stringify(properties).includes('80000000'));
  assert.deepEqual(await snapshot(seller),sellerBefore);
  const sellerContext=await call('/listings/search/'+searchKey+'/context',{token:seller});assert.equal(high.score,sellerContext.compatibilityScore);
  // The two best choices are alphabetically beyond the former first50. Only
  // a global SQL score before LIMIT can find both for this more expensive ad.
  entryProperty=await call('/properties',{token:seller,method:'POST',status:201,body:{...baseProperty,
   title:'Globális profilrangsor próbája',city:wanted.city,locationId:wanted.locationIds[0],type:wanted.type,
   street:'OTTHONRA TEST',houseNumber:'102',price:200_000_000,area:80,rooms:3,condition:'Jó',floor:1,buildingFloors:3}});
  const entryKey=source('property',entryProperty.id),entryPath='/listings/property/'+entryKey+'/entry',rankPath='/listings/property/'+entryKey+'/profiles?rank=true';
  await call(entryPath,{status:401});await call('/listings/property/property-'+'0'.repeat(64)+'/entry',{token:buyer,status:404});
  assert.equal((await call(entryPath,{token:seller})).unavailableReason,'own_listing');
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:created[2].id}});
  const entryBefore=await snapshot(buyer),entry=await call(entryPath,{token:buyer});
  assert.equal(entry.kind,'search');assert.equal(entry.total,owned.length);assert.equal(entry.connection,null);
  assert.equal(entry.active.profile.id,created[2].id);assert.ok(entry.active.score<100);assert.equal(entry.active.profile.maxPrice,90_000_000);
  const bestIds=[created[48].id,created[49].id].sort();
  assert.deepEqual(entry.alternatives.map(row=>row.profile.id).sort(),bestIds);
  assert.ok(entry.alternatives.every(row=>row.score===100&&!row.isActive&&!row.alreadyConnected));
  assert.ok(entry.alternatives.every(row=>Array.isArray(row.matchDetails)&&row.profile.publicListingKey===source('search',row.profile.id)));
  const oldPage=await call('/listings/property/'+entryKey+'/profiles',{token:buyer});
  assert.ok(bestIds.some(id=>!oldPage.items.some(row=>row.profile.id===id)),'The new ranking must reach beyond the old alphabetic50-row page');
  const rankedFirst=await call(rankPath,{token:buyer});assert.equal(rankedFirst.items.length,50);assert.equal(rankedFirst.total,owned.length);
  assert.deepEqual(rankedFirst.items.slice(0,2).map(row=>row.profile.id).sort(),bestIds);
  assert.ok(rankedFirst.items.every((row,index)=>index===0||row.score<=rankedFirst.items[index-1].score));
  const rankedSecond=await call(rankPath+'&offset=50',{token:buyer});
  assert.equal(new Set([...rankedFirst.items,...rankedSecond.items].map(row=>row.profile.id)).size,owned.length);
  const rankedWrong=[...rankedFirst.items,...rankedSecond.items].find(row=>row.profile.id===created[1].id);assert.equal(rankedWrong.score,0);assert.equal(rankedWrong.compatible,false);
  const rankedOutside=[...rankedFirst.items,...rankedSecond.items].find(row=>row.profile.id===created[0].id);
  assert.equal(rankedOutside.compatible,true);assert.equal(rankedOutside.isExact,false);
  assert.ok(rankedOutside.matchDetails.some(detail=>detail.key==='location'&&!detail.matches),'Source-property ranked choices reuse original-polygon proximity in their explanations');
  const titleFiltered=await call(rankPath+'&q='+encodeURIComponent('ZZZ Globálisan legjobb'),{token:buyer});
  assert.equal(titleFiltered.total,2);assert.equal(titleFiltered.unfilteredTotal,owned.length);assert.deepEqual(titleFiltered.items.map(row=>row.profile.id).sort(),bestIds);
  const noPage=await call(rankPath+'&offset='+owned.length,{token:buyer});assert.equal(noPage.total,owned.length);assert.deepEqual(noPage.items,[]);
  privateFree(entry);privateFree(rankedFirst);assert.deepEqual(await snapshot(buyer),entryBefore,'Ranked entry reads cannot change active state, decisions, credits or ledger');
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:created[48].id}});
  assert.deepEqual((await call(entryPath,{token:buyer})).alternatives,[],'An exact active profile has no strictly better alternatives');
  // An inverse blocked active choice cannot turn the entire owner relationship
  // into a ban: wholly fresh alternatives still remain usable for the new ad.
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:budget.matchedSearchId}});
  const inverse=await call(entryPath,{token:buyer});assert.equal(inverse.connection,null);assert.equal(inverse.active.alreadyConnected,true);
  assert.deepEqual(inverse.alternatives.map(row=>row.profile.id).sort(),bestIds);
  const actualMatch=(await call('/matches',{token:buyer})).find(row=>row.id===budget.matchId);assert.ok(actualMatch);
  const connected=await call('/listings/property/'+source('property',actualMatch.property.id)+'/entry',{token:buyer});
  assert.equal(connected.connection.matchId,budget.matchId);assert.equal(connected.active,null);assert.deepEqual(connected.alternatives,[]);
  const sellerRanked=await call(sellerPath+'?rank=true',{token:seller});privateFree(sellerRanked);
  const sellerHigh=sellerRanked.items.find(row=>row.profile.id===propertyId);assert.equal(sellerHigh.score,high.score);
  assert.ok(sellerRanked.items.every((row,index)=>index===0||row.score<=sellerRanked.items[index-1].score));
  assert.ok(!JSON.stringify(sellerRanked).includes('90000000'));assert.ok(!JSON.stringify(sellerRanked).includes('80000000'));
  const sellerEntryBefore=await snapshot(seller),sellerEntryPath='/listings/search/'+searchKey+'/entry';
  await call(sellerEntryPath,{status:401});
  assert.equal((await call(sellerEntryPath,{token:buyer})).unavailableReason,'own_listing');
  const sellerEntry=await call(sellerEntryPath,{token:seller});privateFree(sellerEntry);
  assert.equal(sellerEntry.kind,'property');assert.equal(sellerEntry.connection,null);
  assert.equal(sellerEntry.active.profile.id,propertyId);assert.equal(sellerEntry.active.score,high.score);
  assert.equal(sellerEntry.active.isExact,false,'Entry sellers must use the foreign public70M cap, not its private90M cap');
  assert.equal(sellerEntry.active.profile.publicListingKey,source('property',propertyId));
  assert.ok(sellerEntry.active.profile.area>0&&sellerEntry.active.profile.rooms>0);
  assert.deepEqual(sellerEntry.active.matchDetails,sellerHigh.matchDetails);
  assert.deepEqual(sellerEntry.alternatives.map(row=>row.profile.id),sellerRanked.items
   .filter(row=>!row.isActive&&!row.alreadyConnected&&row.score>sellerEntry.active.score).slice(0,2).map(row=>row.profile.id));
  assert.ok(sellerRanked.items.some(row=>row.profile.locations.some(place=>place.city!==wanted.city)&&row.compatible&&!row.isExact),
   'Source-search ranking also executes original-polygon proximity for outside-town owned properties');
  assert.ok(!JSON.stringify(sellerEntry).includes('90000000'));assert.ok(!JSON.stringify(sellerEntry).includes('80000000'));
  assert.deepEqual(await snapshot(seller),sellerEntryBefore,'Source-search entry and comparison reads cannot activate or mutate either participant');
  // A contact decision must rank the remaining actionable choices before
  // LIMIT2, rather than take two judged winners and then filter them away.
  for(const candidate of [created[48],created[49]]){
   await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:candidate.id}});
   const passed=await call('/decisions',{token:buyer,method:'POST',body:{propertyId:entryProperty.id,searchRequestId:candidate.id,liked:false,listingKey:entryKey}});
   assert.equal(passed.recorded,true);assert.equal(passed.charged,0);
  }
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:created[2].id}});
  const decisionSnapshot=async()=>({...await snapshot(buyer),credits:(await call('/me',{token:buyer})).credits});
  const decisionBefore=await decisionSnapshot(),ordinaryAfterPass=await call(entryPath,{token:buyer});
  assert.deepEqual(ordinaryAfterPass.alternatives.map(row=>row.profile.id).sort(),bestIds,'Ordinary source entry remains a browsing choice even after an earlier decision');
  const actionable=await call(entryPath+'?forDecision=true',{token:buyer});privateFree(actionable);
  assert.equal(actionable.connection,null);assert.equal(actionable.active.profile.id,created[2].id);assert.equal(actionable.active.score,entry.active.score);
  assert.deepEqual(actionable.alternatives.map(row=>row.profile.id),[created[46].id,created[47].id],'Previously passed top candidates are excluded in SQL before selecting the next two better profiles');
  assert.ok(actionable.alternatives.every(row=>row.compatible&&!row.alreadyConnected&&!row.isActive&&row.score>actionable.active.score));
  assert.deepEqual(await decisionSnapshot(),decisionBefore,'Contact-preflight reads cannot activate, decide, debit credits or write the ledger');
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:created[1].id}});
  const alternate=await call('/listings/property/'+propertyKey+'/context',{token:buyer});assert.equal(alternate.active.id,created[1].id);assert.equal(alternate.compatible,false);
  const selected=await call(buyerPath,{token:buyer});assert.equal(selected.items[0].profile.id,created[1].id);assert.equal(selected.items[0].isActive,true);assert.equal(selected.items[0].score,0);
  const archiveKey=source('search',archived.id);await call('/listings/search/'+archiveKey+'/profiles',{token:seller,status:404});
  await call('/listings/search/'+archiveKey+'/entry',{token:seller,status:404});
 }finally{
  await call('/me/active',{token:buyer,method:'PUT',body:{kind:'search',id:searchId}});
  for(const row of created)if(!row.archived)await call('/searches/'+row.id,{token:buyer,method:'DELETE',status:204});
  if(entryProperty)await call('/properties/'+entryProperty.id,{token:seller,method:'DELETE',status:204});
 }
 console.log('Listing profile picker API checks passed: owned opposite kinds, paginated 50+ choices, actionable alternatives before LIMIT2, exact/partial/public-budget scores, read-only state, activation refresh and coordinate/contact privacy.');
}

export async function verifyPublicListingRefinements(fixture,call){
 if(!fixture)return;
 const seller=await call('/me/entities',{token:fixture.seller}),buyer=await call('/me/entities',{token:fixture.buyer});
 const property=seller.properties.find(row=>row.id===fixture.propertyId),search=buyer.searchRequests.find(row=>row.id===fixture.searchId);assert.ok(property&&search);
 for(const [key,value]of Object.entries(fixture.fields))assert.deepEqual(property[key],value,key+' must survive the actual restart');
 for(const [key,value]of Object.entries(fixture.search))assert.deepEqual(search[key],value,key+' search criterion must survive the actual restart');
 const detail=await call(fixture.publicPath);assert.equal(detail.listing.address,'');assert.equal(detail.listing.balcony,true);assert.equal(detail.listing.isAttic,false);assert.equal(detail.listing.energyRatingScheme,'2023');
 await verifyPublicBudgets(fixture.budget,call);
 const matched=(await call('/matches',{token:fixture.seller})).find(row=>row.id===fixture.budget.matchId);assert.ok(matched);
 for(const [token,kind,id]of [[fixture.buyer,'property',matched.property.id],[fixture.seller,'search',matched.searchRequest.id]]){
  const connection=await call('/listings/'+kind+'/'+source(kind,id)+'/connection',{token});assert.equal(connection.connected,true);assert.equal(connection.matchId,matched.id);assert.ok(connection.contact.email);assert.ok(connection.contact.phone);
  assert.doesNotMatch(JSON.stringify(connection),/addressDetails|latitude|longitude|geocoding|maxPrice|publicMaxPrice/);
 }
 console.log('Public listing restart preservation passed: address switches, nullable amenities, attic and energy criteria, and stable anonymous URLs.');
}
