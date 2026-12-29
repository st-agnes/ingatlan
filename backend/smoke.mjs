import './smoke-email.mjs';
import {withTestAddress} from './smoke-address.mjs';
import assert from 'node:assert/strict';
import {chmod, mkdir, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {assertNoContactData} from './smoke-privacy.mjs';
const base = (process.argv[2] || 'http://localhost:5080').replace(/\/$/, '') + '/api';
const run = Date.now() + '-' + Math.random().toString(16).slice(2);
async function call(path, {token,method='GET',body,status=200}={}) {
 body=withTestAddress(path,method,body);
  const response=await fetch(base+path,{signal:AbortSignal.timeout(10000),method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const raw=await response.text();let value;try{value=JSON.parse(raw)}catch{value=raw}
  assert.equal(response.status,status,`${method} ${path}: ${JSON.stringify(value)}`);return value;
}
async function account(name){return await call('/auth/register',{method:'POST',body:{name,email:`${name}-${run}@example.test`,password:'abc123',phone:'+36 30 555 9999'}})}
// Exercise these once in the initial Development phase on MySQL 8.4.
// The later TEST repeat shares its auth window with six hosted-browser actions.
// Keep all validation cases without repeating them into that ten-request window.
if((await call('/health')).deployment==='development'||process.argv.includes('--validate-registration')){
 const shortPassword=await call('/auth/register',{method:'POST',status:400,body:{name:'Password validation',email:`password-short-${run}@example.test`,password:'abc12',phone:'+36 30 555 9999'}});
 assert.match(shortPassword.message,/6–128/,'A five-character password must be rejected before creating the account');
 for(const [label,phone]of [['missing',undefined],['empty',''],['whitespace','   ']]){
  const rejected=await call('/auth/register',{method:'POST',status:400,body:{name:'Phone validation',email:`phone-${label}-${run}@example.test`,password:'SmokePassword2026!',...(phone===undefined?{}:{phone})}});
  assert.match(rejected.message,/telefonszám/iu,'A valid registration with only its phone absent must be rejected for that missing phone');
 }
}
const buyer=await account('Buyer'),seller=await account('Seller'),outsider=await account('Outsider');
const b=buyer.accessToken,s=seller.accessToken,o=outsider.accessToken;
await call('/me',{method:'PUT',token:b,status:400,body:{name:buyer.user.name,email:buyer.user.email,phone:' '}});
assert.equal((await call('/me',{token:b})).phone,buyer.user.phone,'Rejecting an empty phone must preserve the stored contact');
const suggestions=await call('/locations?q=Debr');
assert.ok((Array.isArray(suggestions)?suggestions:suggestions.items).some(item=>item.id==='city:Debrecen'));
const propertyBody={buildingFloors:4,hideStreet:true,hideHouseNumber:true,title:'Smoke lakás',locationId:'district:Budapest:13',city:'Budapest',district:'XIII.',type:'Lakás',price:80000000,area:60,rooms:3,floor:2,address:'OTTHONRA TEST 1',description:'Világos és csendes.',condition:'Felújított',building:'Tégla',balcony:true,elevator:true,images:[]};
const searchBody={title:'Smoke keresés',city:'Budapest',districts:['XIII.'],locationIds:['district:Budapest:13'],type:'Lakás',minPrice:null,maxPrice:90000000,minArea:50,maxArea:null,minRooms:2,maxRooms:null,balcony:true,elevator:true};
const property=await call('/properties',{method:'POST',token:s,status:201,body:propertyBody});
const search=await call('/searches',{method:'POST',token:b,status:201,body:searchBody});
assert.equal(property.locationId,'district:Budapest:13');
assert.deepEqual(search.locationIds,searchBody.locationIds);
assert.equal(search.locations.length,1);
assert.equal(search.minPrice,null);assert.equal(search.maxArea,null);assert.equal(search.maxRooms,null);
for(const change of [{minRooms:0},{minRooms:2.5},{maxRooms:2.5},{minRooms:4,maxRooms:3}])
 await call('/searches',{method:'POST',token:b,body:{...searchBody,...change},status:400});
await call('/searches/'+search.id,{method:'PUT',token:b,body:{...searchBody,minRooms:1.5},status:400});
assert.equal((await call('/me/entities',{token:b})).searchRequests.find(item=>item.id===search.id).minRooms,2,'Invalid bounds cannot alter an existing criterion');
await call('/properties',{method:'POST',token:s,body:{...propertyBody,locationId:'city:Debrceen'},status:400});
await call('/searches',{method:'POST',token:b,body:{...searchBody,locationIds:[]},status:400});
await call('/searches',{method:'POST',token:b,body:{...searchBody,locationIds:['city:Debrceen']},status:400});
await call('/me/active',{method:'PUT',token:b,body:{kind:'search',id:search.id}});
await call('/me/active',{method:'PUT',token:s,body:{kind:'property',id:property.id}});
await call('/me/active',{method:'PUT',token:o,body:{kind:'property',id:property.id},status:404});
const feed=await call('/feed',{token:b});
const card=feed.items.find(item=>item.propertyId===property.id);
assert.ok(card);assert.equal(card.property.address,'');
assertNoContactData(card,[buyer.user.phone,seller.user.phone,buyer.user.email,seller.user.email,propertyBody.address]);
assert.deepEqual(await call('/matches',{token:b}),[]);
const pair={propertyId:property.id,searchRequestId:search.id,liked:true};
await call('/decisions',{method:'POST',token:s,body:pair,status:402});
const topup=await call('/credits/demo-topup',{method:'POST',token:s,body:{amount:20}});assert.equal(topup.credits,20);assert.equal(topup.entry.amount,20);assert.equal(topup.notification.kind,'credit_added');assert.equal(topup.notification.amount,20);assert.equal(topup.notification.target.page,'credits');assert.equal(Object.hasOwn(topup.entry,'userId'),false);assert.equal(Object.hasOwn(topup.notification,'userId'),false);assert.deepEqual((await call('/credits/ledger',{token:s})).find(entry=>entry.id===topup.entry.id),topup.entry,'The topup receipt carries the persisted canonical ledger row');
const results=await Promise.all([call('/decisions',{method:'POST',token:s,body:pair}),call('/decisions',{method:'POST',token:s,body:pair})]);
assert.equal(results.reduce((sum,v)=>sum+v.charged,0),2);assert.equal((await call('/me',{token:s})).credits,18);assert.deepEqual(await call('/matches',{token:b}),[]);
assert.equal(results.filter(result=>result.recorded).length,1);assert.ok(results.every(result=>result.matchCreated===false&&result.match===null));
assert.ok(results.every(result=>result.activity===null&&result.notificationSummary===null),'Unrelated decisions do not invent changed activity counters');
const beforeMutualNotes=await call('/notifications',{token:b}),menuVisit=await call('/notifications/visit',{method:'POST',token:b,body:{through:beforeMutualNotes.visitThrough}});
assert.equal((await call('/feed',{token:s})).items.some(item=>item.searchRequestId===search.id),false);const matchDecision=await call('/decisions',{method:'POST',token:b,body:pair});assert.ok(matchDecision.matchId);assert.equal(matchDecision.charged,0);
assert.equal(matchDecision.recorded,true);assert.equal(matchDecision.matchCreated,true);assert.equal(matchDecision.match.id,matchDecision.matchId);assert.equal(matchDecision.match.messagesIncluded,false);assert.deepEqual(matchDecision.match.messages,[]);assert.equal(matchDecision.match.unread,0);assert.equal(matchDecision.match.contact.email,seller.user.email);assert.equal(matchDecision.match.contact.phone,seller.user.phone);assert.equal(matchDecision.match.property.addressDetails,null);assert.equal(matchDecision.match.property.address,'');
const afterMutual=await call('/me',{token:b}),activityAfterMutual=afterMutual.profileActivity.find(row=>row.kind==='search'&&row.id===search.id);assert.deepEqual(matchDecision.activity,{kind:'search',id:search.id,pendingIncomingLikeCount:activityAfterMutual.pendingIncomingLikeCount,unseenMatchCount:activityAfterMutual.unseenMatchCount,unseenIncomingLikeCount:activityAfterMutual.unseenIncomingLikeCount,totalMatchCount:activityAfterMutual.totalMatchCount});assert.deepEqual(matchDecision.notificationSummary,{unreadCount:afterMutual.unreadNotificationCount,newCount:afterMutual.newNotificationCount,visitedAt:afterMutual.notificationLastVisitAt});assert.equal(matchDecision.notificationSummary.visitedAt,menuVisit.visitedAt);assert.equal(Object.hasOwn(matchDecision.activity,'unreadMessageCount'),false,'Unchanged categories are omitted from a decision receipt');
const matches=await call('/matches',{token:b});assert.equal(matches.length,1);assert.equal(matches[0].contact.email,seller.user.email);assert.equal(matches[0].contact.phone,seller.user.phone);assert.equal(matches[0].property.address,'','A match must still respect the seller’s hidden-address setting');
assert.equal(matches[0].messagesIncluded,true);for(const field of ['id','createdAt','property','searchRequest','contact','score','isExact','compatible','unread'])assert.deepEqual(matchDecision.match[field],matches[0][field],`Inline match differs from inbox ${field}`);
assert.equal(matches[0].property.addressDetails,null,'A mutual match keeps coordinate details owner-only');
for(const key of ['latitude','longitude','postalCode','geocodingAddressKey','geocodingPlaceId'])assert.equal(Object.hasOwn(matches[0].property,key),false,`A buyer match exposed owner-only ${key}`);
assert.equal(matches[0].property.street,'');assert.equal(matches[0].property.houseNumber,'');
const ownedMatch=(await call('/matches',{token:s}))[0];assert.ok(Number.isFinite(ownedMatch.property.addressDetails.latitude));assert.ok(Number.isFinite(ownedMatch.property.addressDetails.longitude));
const matchId=matches[0].id;await call(`/matches/${matchId}/messages`,{method:'POST',token:o,body:{text:'Should fail'},status:404});
const message=await call(`/matches/${matchId}/messages`,{method:'POST',token:b,body:{text:'Szia! Mikor nézhetem meg?'},status:201});assert.equal(message.senderId,buyer.user.id);
assert.equal((await call('/matches',{token:s}))[0].messages.length,1);
const retry=await call('/decisions',{method:'POST',token:s,body:pair});assert.equal(retry.charged,0);assert.equal(retry.matchId,matchId);
assert.equal(retry.recorded,false);assert.equal(retry.matchCreated,false);assert.equal(retry.match.id,matchId);assert.equal(retry.match.messagesIncluded,false);assert.deepEqual(retry.match.messages,[],'A replay receipt must not download conversation history');assert.equal(retry.match.unread,1);assert.equal(retry.match.contact.email,buyer.user.email);assert.ok(Number.isFinite(retry.match.property.addressDetails.latitude));
assert.equal(retry.activity,null);assert.equal(retry.notificationSummary,null,'A replay cannot announce a new notification counter mutation');
const replayForBuyer=await call('/decisions',{method:'POST',token:b,body:pair});assert.equal(replayForBuyer.match.unread,0,'The sender does not count their own message as unread');assert.equal(replayForBuyer.match.property.addressDetails,null);assert.equal(replayForBuyer.match.contact.email,seller.user.email);
const sellerReply=await call(`/matches/${matchId}/messages`,{method:'POST',token:s,body:{text:'Holnap megnézheted.'},status:201});
const preview=(await call(`/matches?activeOnly=true&messageMode=latest&matchId=${matchId}`,{token:s}))[0];assert.equal(preview.messagesIncluded,false);assert.deepEqual(preview.messages,[]);assert.deepEqual(preview.lastMessage,sellerReply,'The send receipt and persisted latest-message representation are identical');assert.equal(preview.unread,1,'Latest previews retain the complete received-unread count');
const cardOnly=(await call(`/matches?activeOnly=true&messageMode=none&matchId=${matchId}`,{token:s}))[0];assert.equal(cardOnly.messagesIncluded,false);assert.deepEqual(cardOnly.messages,[]);assert.equal(Object.hasOwn(cardOnly,'lastMessage'),false);assert.equal(cardOnly.unread,1);
const exactHistory=await call(`/matches?activeOnly=true&matchId=${matchId}`,{token:s});assert.equal(exactHistory.length,1);assert.equal(exactHistory[0].messagesIncluded,true);assert.equal(exactHistory[0].messages.length,2);assert.equal(exactHistory[0].messages.at(-1).id,sellerReply.id);
assert.deepEqual(await call(`/matches?messageMode=latest&matchId=${matchId}`,{token:o}),[],'Another account cannot load the selected chat or preview');
assert.deepEqual(await call('/matches?messageMode=full&matchId=invalid-conversation',{token:s}),[]);assert.deepEqual(await call('/matches?messageMode=full&matchId=',{token:s}),[]);
await call('/matches?messageMode=unknown',{token:s,status:400});
await call('/decisions',{method:'POST',token:b,body:{...pair,liked:false},status:409});
assert.equal((await call('/credits/ledger',{token:s})).filter(x=>x.amount<0).length,1);
const pendingProperty=await call('/properties',{method:'POST',token:s,status:201,body:{...propertyBody,title:'Megválaszolható érdeklődés'}});
const anotherSearch=await call('/searches',{method:'POST',token:b,status:201,body:{...searchBody,title:'Másik keresés meglévő kapcsolattal'}});
await call('/me/active',{method:'PUT',token:b,body:{kind:'search',id:anotherSearch.id}});
const beforeBlockedBuyer=await call('/me',{token:b}),beforeBlockedSeller=await call('/me',{token:s}),beforeBlockedLedger=await call('/credits/ledger',{token:s});
for(const liked of [true,false])await call('/decisions',{method:'POST',token:b,body:{propertyId:property.id,searchRequestId:anotherSearch.id,liked,listingKey:property.publicListingKey},status:409});
assert.equal((await call('/feed',{token:b})).items.some(item=>item.propertyId===property.id),false,'A fixed connected property cannot be rediscovered through another owned search');
await call('/me/active',{method:'PUT',token:s,body:{kind:'property',id:pendingProperty.id}});
assert.deepEqual(await call(`/matches?activeOnly=true&messageMode=full&matchId=${matchId}`,{token:s}),[],'An exact chat cannot bypass the active-profile filter');assert.equal((await call(`/matches?messageMode=full&matchId=${matchId}`,{token:s}))[0].messages.length,2,'Account-wide historical contact access remains available explicitly');
for(const liked of [true,false])await call('/decisions',{method:'POST',token:s,body:{propertyId:pendingProperty.id,searchRequestId:search.id,liked,listingKey:search.publicListingKey},status:409});
assert.equal((await call('/me',{token:b})).credits,beforeBlockedBuyer.credits);assert.equal((await call('/me',{token:s})).credits,beforeBlockedSeller.credits);assert.deepEqual(await call('/credits/ledger',{token:s}),beforeBlockedLedger,'Cross-profile connection rejection cannot bill either participant');
assert.ok(!(await call('/me/entities',{token:b})).decisions.some(row=>row.searchRequestId===anotherSearch.id),'A rejected duplicate connection stores no new buyer decision');
assert.ok(!(await call('/me/entities',{token:s})).decisions.some(row=>row.propertyId===pendingProperty.id),'A rejected inverse connection stores no new seller decision');
// Reuse the already registered third account for a genuinely unanswered pair.
const pendingSearch=await call('/searches',{method:'POST',token:o,status:201,body:{...searchBody,title:'Független kereső megválaszolható érdeklődése'}});
await call('/me/active',{method:'PUT',token:o,body:{kind:'search',id:pendingSearch.id}});
const outgoingOnly=await call('/decisions',{method:'POST',token:o,body:{propertyId:pendingProperty.id,searchRequestId:pendingSearch.id,liked:true}});assert.equal(outgoingOnly.activity,null);assert.equal(outgoingOnly.notificationSummary,null);
assert.equal((await call('/me',{token:s})).pendingIncomingLikeCount,1);
const declinedIncoming=await call('/decisions',{method:'POST',token:s,body:{propertyId:pendingProperty.id,searchRequestId:pendingSearch.id,liked:false}}),afterDecline=await call('/me',{token:s});assert.deepEqual(declinedIncoming.activity,{kind:'property',id:pendingProperty.id,pendingIncomingLikeCount:afterDecline.pendingIncomingLikeCount,unseenIncomingLikeCount:0});assert.equal(afterDecline.pendingIncomingLikeCount,0);assert.equal(declinedIncoming.notificationSummary,null);assert.equal(Object.hasOwn(declinedIncoming.activity,'unseenMatchCount'),false);
await call('/me/active',{method:'PUT',token:s,body:{kind:'property',id:property.id}});
await call(`/properties/${property.id}`,{method:'DELETE',token:o,status:404});
await call('/me',{status:401});

// The location selection is OR across towns, while other filters still apply.
const townSearch=await call('/searches',{method:'POST',token:b,status:201,body:{...searchBody,city:'Debrecen',districts:[],locationIds:['city:Debrecen','city:Hajdúszoboszló','city:Hajdúsámson']}});
assert.equal(townSearch.locations.length,3);
await call('/me/active',{method:'PUT',token:b,body:{kind:'search',id:townSearch.id}});
const townProperties=[];
for(const city of ['Debrecen','Hajdúszoboszló','Hajdúsámson','Szeged'])townProperties.push(await call('/properties',{method:'POST',token:s,status:201,body:{...propertyBody,locationId:'city:'+city,city,district:''}}));
const townFeed=await call('/feed',{token:b});
for(const item of townProperties)assert.equal(townFeed.items.some(card=>card.propertyId===item.id),item.city!=='Szeged');
const mixedIds=['district:Budapest:5','district:Budapest:9','city:Solymár','city:Pilisvörösvár'];
const mixed=await call('/searches',{method:'POST',token:b,status:201,body:{...searchBody,city:'Budapest',locationIds:mixedIds,balcony:false,elevator:false}});
assert.deepEqual(mixed.locationIds,mixedIds);
const mixedProperties=[];
for(const [locationId,city,district] of [['district:Budapest:5','Budapest','V.'],['district:Budapest:9','Budapest','IX.'],['city:Solymár','Solymár',''],['city:Pilisvörösvár','Pilisvörösvár',''],['district:Budapest:13','Budapest','XIII.']]) {
 mixedProperties.push(await call('/properties',{method:'POST',token:s,status:201,body:{...propertyBody,locationId,city,district,area:250,rooms:12,price:5000000}}));
}
await call('/me/active',{method:'PUT',token:b,body:{kind:'search',id:mixed.id}});
const mixedFeed=await call('/feed',{token:b});
for(const item of mixedProperties)assert.equal(mixedFeed.items.some(card=>card.propertyId===item.id),mixedIds.includes(item.locationId));
assert.equal(mixedFeed.items.some(card=>card.propertyId===property.id),false);
const reloaded=(await call('/me/entities',{token:b})).searchRequests.find(item=>item.id===mixed.id);
assert.equal(reloaded.minPrice,null);assert.equal(reloaded.maxArea,null);assert.equal(reloaded.maxRooms,null);assert.deepEqual(reloaded.locationIds,mixedIds);

const house=await call('/properties',{method:'POST',token:s,status:201,body:{...propertyBody,type:'Ház',lotArea:1280}});
assert.equal(house.lotArea,1280);
await call('/properties',{method:'POST',token:s,body:{...propertyBody,type:'Ház',lotArea:-1},status:400});
await call('/properties',{method:'POST',token:s,body:{...propertyBody,type:'Ház',lotArea:0},status:400});
const apartment=await call(`/properties/${house.id}`,{method:'PUT',token:s,body:{...propertyBody,lotArea:1280}});
assert.equal(apartment.lotArea,null);
const ownSearch=await call('/searches',{method:'POST',token:s,status:201,body:{...searchBody,title:'Saját párosítás tiltása'}});
await call('/me/active',{method:'PUT',token:s,body:{kind:'property',id:property.id}});
const beforeOwnPair=await call('/me',{token:s}),beforeOwnLedger=await call('/credits/ledger',{token:s});
for(const liked of [true,false])await call('/decisions',{method:'POST',token:s,body:{propertyId:property.id,searchRequestId:ownSearch.id,liked},status:400});
assert.equal((await call('/me',{token:s})).credits,beforeOwnPair.credits);assert.deepEqual(await call('/credits/ledger',{token:s}),beforeOwnLedger);assert.ok(!(await call('/me/entities',{token:s})).decisions.some(row=>row.searchRequestId===ownSearch.id),'A forged own pair cannot store a decision');
if(process.env.OTTHONRA_UPGRADE_FIXTURE){
 const landProperty=await call('/properties',{method:'POST',token:s,status:201,body:{...propertyBody,title:'Smoke telek',type:'Telek',area:1876,rooms:0,landType:'Ipari telek',landPosition:'Belterület',landZone:'Gip',maxBuildability:45,landWater:'plot'}});
 const landSearch=await call('/searches',{method:'POST',token:b,status:201,body:{...searchBody,title:'Smoke telekkeresés',type:'Telek',landTypes:['Ipari telek'],minBuildability:30,landWaterOptions:['plot']}});
 // The legacy upgrade runs on this small development dataset, independently
 // of the later hosted catalog. Record explicit commercial rows so its room
 // cleanup and conditional CHECK probes cannot depend on unrelated seed data.
 const commercialProperty=await call('/properties',{method:'POST',token:s,status:201,body:{...propertyBody,title:'Smoke üzlethelyiség',type:'Üzlethelyiség',commercialType:'Utcai bejáratos',floor:2,buildingFloors:null}});
 const commercialSearch=await call('/searches',{method:'POST',token:b,status:201,body:{...searchBody,title:'Smoke üzlethelyiség keresés',type:'Üzlethelyiség',commercialTypes:['Utcai bejáratos','Egyéb']}});
 assert.deepEqual([commercialProperty.rooms,commercialProperty.wholeRooms,commercialProperty.halfRooms,commercialProperty.floor,commercialProperty.buildingFloors],[0,null,null,2,null]);
 assert.equal(commercialSearch.minRooms,null);assert.equal(commercialSearch.maxRooms,null);
 const fixturePath=resolve(process.env.OTTHONRA_UPGRADE_FIXTURE);
 const [buyerEntities,sellerEntities,buyerProfile,sellerProfile,sellerLedger]=await Promise.all([call('/me/entities',{token:b}),call('/me/entities',{token:s}),call('/me',{token:b}),call('/me',{token:s}),call('/credits/ledger',{token:s})]);
 await mkdir(dirname(fixturePath),{recursive:true});
 await writeFile(fixturePath,JSON.stringify({buyerToken:b,sellerToken:s,buyerId:buyer.user.id,sellerId:seller.user.id,propertyId:property.id,searchId:search.id,landPropertyId:landProperty.id,landSearchId:landSearch.id,commercialPropertyId:commercialProperty.id,commercialSearchId:commercialSearch.id,matchId,expectedBuyerCredits:buyerProfile.credits,expectedCredits:sellerProfile.credits,sellerLedger,messageId:message.id,messageText:message.text,messageCount:2,propertyIds:sellerEntities.properties.map(item=>item.id).sort(),searchIds:buyerEntities.searchRequests.map(item=>item.id).sort(),searchLocations:Object.fromEntries(buyerEntities.searchRequests.map(item=>[item.id,item.locationIds])),propertyLocations:Object.fromEntries(sellerEntities.properties.map(item=>[item.id,{latitude:item.addressDetails.latitude,longitude:item.addressDetails.longitude,neighborhoodIds:item.neighborhoodIds}]))}),{mode:0o600});
 await chmod(fixturePath,0o600);
}
console.log('API smoke passed: privacy, authorization, compatibility, concurrent single billing, match, messaging, canonical multi-location OR, optional bounds, and house plot area.');
