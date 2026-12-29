import {checkEmailResetSecurity} from './smoke-email.mjs';
/** Actual MySQL/API onboarding creation retries. Only runs against disposable CI. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile,chmod,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {withTestAddress} from './smoke-address.mjs';

const origin=new URL(process.argv[2]||'http://127.0.0.1:3000');
if(process.env.CI!=='true'||origin.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(origin.hostname)||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw new Error('Use only a disposable loopback CI API.');
const fixturePath=resolve('.local/onboarding-fixture.json');
function noCreationMetadata(value){
 if(Array.isArray(value)){value.forEach(noCreationMetadata);return;}
 if(!value||typeof value!=='object')return;
 for(const [key,item] of Object.entries(value)){assert.ok(!/^creationRequest/i.test(key),`Response leaked ${key}`);noCreationMetadata(item);}
}
async function api(path,{token,method='GET',body,status=200}={}){
 body=withTestAddress(path,method,body);
 const response=await fetch(new URL('/api'+path,origin),{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 assert.ok((Array.isArray(status)?status:[status]).includes(response.status),`${method} ${path}: HTTP ${response.status}`);
 const raw=await response.text();const data=raw?JSON.parse(raw):null;
 if(response.ok)noCreationMetadata(data);
 return {status:response.status,data};
}
async function entities(token){return (await api('/me/entities',{token})).data;}
if(process.argv.includes('--verify')){
 const fixture=JSON.parse(await readFile(fixturePath,'utf8'));
 for(const owner of fixture.owners){
  const owned=await entities(owner.token);
  for(const [kind,field] of [['property','properties'],['search','searchRequests']])assert.deepEqual(owned[field].map(row=>row.id).sort(),fixture.rows.filter(row=>row.ownerId===owner.id&&row.kind===kind&&!row.archived).map(row=>row.id).sort());
  assert.equal((await api('/me',{token:owner.token})).data.credits,owner.credits,'A restart must preserve the initial photo-place charge');
 }
 if(fixture.publication){const check=fixture.publication;assert.equal((await api(`/properties/${check.pausedPropertyId}/pause`,{token:check.seller.token})).data.paused,true);assert.equal((await api(`/listings/property/${check.pausedPropertyKey}/connection`,{token:check.buyer.token})).data.connected,true);}
 console.log('Onboarding retries preserve their exact owned entities after API restart.');
 process.exit(0);
}
if(process.argv.includes('--prepare')){
 const suffix=randomUUID(),owners=[];
for(let index=0;index<2;index++){
 const session=(await api('/auth/register',{method:'POST',body:{name:`Onboarding ${index}`,email:`onboarding-${index}-${suffix}@example.test`,password:'OnboardingIntegration2026!',phone:'+36 30 555 0181',accountType:'private'}})).data;
 assert.ok(session.accessToken,'Registration must immediately return the current authenticated session');
 owners.push({id:session.user.id,token:session.accessToken});
 assert.equal((await entities(session.accessToken)).properties.length,0);assert.equal((await entities(session.accessToken)).searchRequests.length,0);
}
 const reset=await checkEmailResetSecurity(origin,{accessToken:owners[0].token,user:{email:`onboarding-0-${suffix}@example.test`}});owners[0].token=reset.accessToken;
 await mkdir(resolve('.local'),{recursive:true});await writeFile(fixturePath,JSON.stringify({suffix,owners}),{mode:0o600});await chmod(fixturePath,0o600);
 console.log('Registered only the two disposable onboarding test owners for explicit SQL wallet eligibility setup.');process.exit(0);
}
const {suffix,owners}=JSON.parse(await readFile(fixturePath,'utf8'));
const creationRequestId=randomUUID(),rows=[];
const property={condition:'Jó',floor:1,buildingFloors:3,hideStreet:true,hideHouseNumber:true,title:'Saját szerkeszthető otthon',locationId:'city:Debrecen',city:'Debrecen',district:'',type:'Lakás',price:50000000,area:60,wholeRooms:2,halfRooms:1,rooms:2.5,images:[],balcony:false,elevator:false,description:'PRIVATE-ONBOARDING-DESCRIPTION',street:'OTTHONRA TEST',houseNumber:'1',postalCode:null};
const search={title:'Saját szerkeszthető keresés',locationIds:['city:Debrecen'],city:'Debrecen',type:'Lakás',minPrice:null,maxPrice:55000000,minArea:54,maxArea:66,minRooms:null,maxRooms:3,balcony:false,elevator:false,description:'PRIVATE-ONBOARDING-DESCRIPTION'};
for(const [kind,path,body,field] of [['property','/properties',property,'properties'],['search','/searches',search,'searchRequests']]){
 const token=owners[0].token,keyed={...body,creationRequestId,...(kind==='property'?{photoCapacity:12,photoPurchaseCredits:2}:{})};
 const beforeCredits=(await api('/me',{token})).data.credits;
 await api(path,{method:'POST',body:keyed,status:401});
 const concurrent=await Promise.all(Array.from({length:8},()=>api(path,{token,method:'POST',body:keyed,status:[200,201]})));
 assert.equal(concurrent.filter(result=>result.status===201).length,1,'One concurrent request must perform creation');
 const ids=new Set(concurrent.map(result=>result.data.id));assert.equal(ids.size,1,'Concurrent retry must return one entity ID');
 const id=concurrent[0].data.id;let photoSlots=null,changedAttributes=null;
 assert.equal((await entities(token))[field].length,1,'Concurrent retry must create exactly one owned row');
 assert.equal((await api(path,{token,method:'POST',body:keyed})).data.id,id);
 if(kind==='property'){
  assert.equal((await api(`/properties/creation-receipts/${creationRequestId}`,{token})).data.id,id,'An authenticated receipt lookup must recover this owner’s already committed creation');
  await api(`/properties/creation-receipts/${creationRequestId}`,{token:owners[1].token,status:404});
  await api(`/properties/creation-receipts/${randomUUID()}`,{token,status:404});
  await api(`/properties/creation-receipts/${creationRequestId}`,{status:401});
 }

 assert.equal((await api('/me',{token})).data.credits,beforeCredits,'Creating a pending purchase must never debit credits');
 if(kind==='property'){
  const created=concurrent[0].data;
  assert.equal(created.photoSlots.length,0);assert.equal(created.pendingPhotoSlotCount,2);assert.equal(created.images.length,0);assert.equal(created.availablePhotoSlots,10);
  assert.equal(created.pendingPhotoPurchaseIds.length,1);const purchaseId=created.pendingPhotoPurchaseIds[0],purchasePath=`${path}/${id}/photo-purchases/${purchaseId}`;
  const pending=(await api(purchasePath,{token})).data;assert.equal(pending.purchase.status,'pending');assert.equal(pending.purchase.creditPaymentAllowed,true);
  const unpaidPhotos=Array.from({length:12},(_,index)=>`https://photos.example.test/onboarding/${suffix}/${index}.webp`);
  await api(`${path}/${id}/photos`,{token,method:'PUT',body:{images:unpaidPhotos},status:409});
  await api(`${path}/${id}/photos`,{token:owners[1].token,method:'PUT',body:{images:unpaidPhotos},status:404});
  changedAttributes={title:'Másik lapon időközben módosított hirdetés',price:body.price+1000000,area:65};
  await api(`${path}/${id}`,{token,method:'PUT',body:{...body,...changedAttributes,images:[]}});

  await api(purchasePath+'/credits',{token,method:'POST',body:{requestId:randomUUID()},status:402});
  assert.equal((await entities(token)).properties.length,1,'A payment failure must preserve the created property');
  assert.equal((await api('/me',{token})).data.credits,beforeCredits);assert.equal((await api(purchasePath,{token})).data.purchase.status,'pending');
  assert.equal((await api('/credits/ledger',{token})).data.length,0,'An unaffordable payment must persist no debit');
  for(const owner of owners)await api('/credits/demo-topup',{token:owner.token,method:'POST',body:{amount:20}});
  const paid=await Promise.all(Array.from({length:8},()=>api(purchasePath+'/credits',{token,method:'POST',body:{requestId:randomUUID()}})));
  assert.ok(paid.every(result=>result.data.purchase.status==='active'));photoSlots=paid[0].data.property.photoSlots;
  assert.equal(photoSlots.length,2);assert.ok(photoSlots.every(slot=>slot.url===null&&!slot.expired));
  assert.ok(paid.every(result=>JSON.stringify(result.data.property.photoSlots)===JSON.stringify(photoSlots)),'Concurrent payment retries retain the original slot identities/expiry');
  assert.equal((await api('/me',{token})).data.credits,18,'Only a confirmed payment may debit credits, exactly once');
 }
 rows.push({kind,id,ownerId:owners[0].id,creationRequestId,archived:true,...(photoSlots?{photoSlotIds:photoSlots.map(slot=>slot.id)}:{})});
 if(photoSlots){
  const photos=Array.from({length:12},(_,index)=>`https://photos.example.test/onboarding/${suffix}/${index}.webp`);
  const attached=(await api(`${path}/${id}/photos`,{token,method:'PUT',body:{images:photos}})).data;
  for(const [key,value]of Object.entries(changedAttributes))assert.equal(attached[key],value,'Finishing old photo work must preserve newer property '+key);
  assert.deepEqual(attached.images,photos);assert.deepEqual(attached.photoSlots.map(slot=>slot.id),photoSlots.map(slot=>slot.id));
  assert.deepEqual(attached.photoSlots.map(slot=>slot.expiresAt),photoSlots.map(slot=>slot.expiresAt));
  await api(`${path}/${id}/photos`,{token,method:'PUT',body:{images:photos}});
  const replay=(await api(path,{token,method:'POST',body:keyed})).data;
  assert.equal(replay.id,id);assert.deepEqual(replay.images,photos,'Replaying the original empty-photo creation receipt must preserve later attachments');
  assert.equal((await api('/me',{token})).data.credits,18,'Attaching or retrying images must reuse purchased rights without another debit');
  const charges=(await api('/credits/ledger',{token})).data.filter(entry=>entry.amount<0);
  assert.equal(charges.length,1);assert.equal(charges[0].amount,-2);
 }
 await api(path,{token,method:'POST',body:{...keyed,title:'A different draft must not overwrite the first one'},status:409});
 await api(path,{token,method:'POST',body:{...body,creationRequestId:'00000000-0000-0000-0000-000000000000'},status:400});
 assert.equal((await entities(token))[field].length,1,'Rejected requests must leave the owned count unchanged');
 await api(`${path}/${id}`,{token:owners[1].token,method:'DELETE',status:404});
 await api(`${path}/${id}`,{token,method:'DELETE',status:204});
 const archived=(await api(path,{token,method:'POST',body:keyed})).data;assert.equal(archived.id,id);assert.equal(archived.archived,true,'A retry must preserve the original archive state');
 if(kind==='property')assert.equal((await api(`/properties/creation-receipts/${creationRequestId}`,{token})).data.archived,true,'An archived creation receipt must remain recoverable without recreating the ad');
 assert.equal((await entities(token))[field].length,0,'Replaying an archived receipt must not recreate an active entity');
 let other=(await api(path,{token:owners[1].token,method:'POST',body:keyed,status:201})).data;assert.notEqual(other.id,id,'The creation key must be scoped to its owner');
 if(kind==='property')other=(await api(`${path}/${other.id}/photo-purchases/${other.pendingPhotoPurchaseIds[0]}/credits`,{token:owners[1].token,method:'POST',body:{requestId:randomUUID()}})).data.property;
 rows.push({kind,id:other.id,ownerId:owners[1].id,creationRequestId,archived:false,...(kind==='property'?{photoSlotIds:other.photoSlots.map(slot=>slot.id)}:{})});
 for(const legacyBody of [body,body,{...body,creationRequestId:null},{...body,creationRequestId:null}]){
  const fresh=(await api(path,{token,method:'POST',body:legacyBody,status:201})).data;
  assert.ok(!rows.some(row=>row.id===fresh.id),'Old clients without a key must still create independent entities');rows.push({kind,id:fresh.id,ownerId:owners[0].id,creationRequestId:null,archived:false});
 }
 assert.equal((await entities(token))[field].length,4);assert.equal((await entities(owners[1].token))[field].length,1);
}
// Publication controls use two independent disposable owners, preserving the
// original onboarding receipt/credit fixture assertions unchanged.
async function verifyPublicationControls(){
 const people=[];
 for(const [index,name]of ['Publication Seller','Publication Buyer'].entries()){
  const session=(await api('/auth/register',{method:'POST',body:{name,email:`publication-${index}-${suffix}@example.test`,password:'PublicationIntegration2026!',phone:'+36 30 555 0181',accountType:'private'}})).data;
  people.push({id:session.user.id,token:session.accessToken});
 }
 const [seller,buyer]=people;
 await api('/credits/demo-topup',{token:seller.token,method:'POST',body:{amount:20}});
 const create=async(kind,owner,title)=>(await api(kind==='property'?'/properties':'/searches',{token:owner.token,method:'POST',body:{...(kind==='property'?property:search),title},status:201})).data;
 const activate=(kind,id,owner)=>api('/me/active',{token:owner.token,method:'PUT',body:{kind,id}});
 const decide=(p,q,owner,status=200)=>api('/decisions',{token:owner.token,method:'POST',body:{propertyId:p.id,searchRequestId:q.id,liked:true,listingKey:owner===seller?q.publicListingKey:p.publicListingKey},status});
 const pause=(kind,id,owner,paused=true,status=200)=>api(`${kind==='property'?'/properties':'/searches'}/${id}/pause`,{token:owner?.token,method:'POST',body:{paused},status});
 const first=await create('property',seller,'Szüneteltethető első ingatlan'),wanted=await create('search',buyer,'Szüneteltethető első keresés');
 await activate('property',first.id,seller);await activate('search',wanted.id,buyer);
 await decide(first,wanted,buyer);
 const initial=(await api(`/properties/${first.id}/pause`,{token:seller.token})).data;
 assert.equal(initial.pendingIncomingCount,1);assert.equal(initial.paused,false);
 for(const body of [{},{paused:null}])await api(`/properties/${first.id}/pause`,{token:seller.token,method:'POST',body,status:400});
 assert.equal((await api(`/properties/${first.id}/pause`,{token:seller.token})).data.paused,false);
 await pause('property',first.id,null,true,401);await pause('property',first.id,buyer,true,404);
 const creditBefore=(await api('/me',{token:seller.token})).data.credits;
 const paused=(await pause('property',first.id,seller)).data;assert.equal(paused.entity.paused,true);assert.equal(paused.rejectedIncomingCount,1);assert.equal(paused.pendingIncomingCount,0);
 const repeated=(await pause('property',first.id,seller)).data;assert.equal(repeated.rejectedIncomingCount,0,'Repeating a pause must not append another rejection');
 assert.equal((await api('/me',{token:seller.token})).data.credits,creditBefore,'Publication controls never debit credits');
 const own=(await api('/feed',{token:seller.token})).data;assert.equal(own.stage,'paused');assert.deepEqual(own.items,[]);assert.equal(own.active.id,first.id);
 assert.ok(!(await api('/feed',{token:buyer.token})).data.items.some(row=>row.propertyId===first.id));
 assert.equal((await api(`/public/listings/property/${first.publicListingKey}`)).data.listing.paused,true,'Paused detail stays public with its state');
 const context=(await api(`/listings/property/${first.publicListingKey}/context`,{token:buyer.token})).data;assert.equal(context.unavailableReason,'paused');assert.equal(context.canDecide,false);
 const replayed=(await decide(first,wanted,buyer)).data;assert.equal(replayed.recorded,false);assert.equal(replayed.charged,0,'A committed receipt remains replayable after its target pauses');
 let inbox=(await api('/incoming-likes',{token:seller.token})).data;assert.equal(inbox.items.find(row=>row.searchRequestId===wanted.id).status,'rejected');
 const pausedRejection=inbox.items.find(row=>row.searchRequestId===wanted.id);for(const action of ['accept','reconsider']){const denied=(await api(`/decisions/${pausedRejection.myDecisionId}/change`,{token:seller.token,method:'POST',body:{action,requestId:randomUUID()},status:409})).data;assert.equal(denied.code,'listing_paused');}
 await pause('property',first.id,seller,false);inbox=(await api('/incoming-likes',{token:seller.token})).data;
 const rejection=inbox.items.find(row=>row.searchRequestId===wanted.id);assert.equal(rejection.status,'rejected','Resuming must not undo the automatic response');
 const accepted=(await api(`/decisions/${rejection.myDecisionId}/change`,{token:seller.token,method:'POST',body:{action:'accept',requestId:randomUUID()}})).data;
 assert.ok(accepted.matchId);await pause('property',first.id,seller);
 assert.equal((await api(`/listings/property/${first.publicListingKey}/connection`,{token:buyer.token})).data.connected,true,'Pausing preserves an established contact');

 const second=await create('property',seller,'Kiküldött kérelem szüneteltetett ingatlana'),secondSearch=await create('search',buyer,'Második önálló keresés');
 await activate('property',second.id,seller);await activate('search',secondSearch.id,buyer);
 assert.equal((await decide(first,secondSearch,buyer,409)).data.code,'listing_paused','A fresh pair cannot initiate contact with a paused target');
 await decide(second,secondSearch,seller);await pause('property',second.id,seller);
 inbox=(await api('/incoming-likes',{token:buyer.token})).data;
 assert.equal(inbox.items.find(row=>row.propertyId===second.id).status,'inactive');
 const summary=(await api('/me',{token:buyer.token})).data.profileActivity.find(row=>row.kind==='search'&&row.id===secondSearch.id);
 assert.equal(summary.pendingIncomingLikeCount,0);assert.equal(summary.unseenIncomingLikeCount,0,'Inactive requests never inflate actionable/new counters');
 const notifications=(await api('/notifications?limit=100',{token:buyer.token})).data.items;
 const event=notifications.find(row=>row.kind==='incoming_like'&&row.target?.propertyId===second.id);
 assert.ok(event,'Creating interest must persist its contextual notification');
 if(event){const detail=(await api(`/notifications/${event.id}/context`,{token:buyer.token})).data;assert.equal(detail.item.status,'inactive');}
 await decide(second,secondSearch,buyer,409);await pause('property',second.id,seller,false);
 inbox=(await api('/incoming-likes',{token:buyer.token})).data;assert.equal(inbox.items.find(row=>row.propertyId===second.id).status,'pending');
 assert.ok((await decide(second,secondSearch,buyer)).data.matchId);
 await pause('search',secondSearch.id,buyer);assert.equal((await api('/feed',{token:buyer.token})).data.stage,'paused');
 assert.equal((await api(`/public/listings/search/${secondSearch.publicListingKey}`)).data.listing.paused,true);
 await pause('search',secondSearch.id,buyer,false);

 const third=await create('property',seller,'Törléskor automatikusan elutasított ingatlan'),thirdSearch=await create('search',buyer,'Törlési kérelmet ellenőrző keresés');
 await activate('property',third.id,seller);await activate('search',thirdSearch.id,buyer);await decide(third,thirdSearch,buyer);
 assert.equal((await api(`/properties/${third.id}/pause`,{token:seller.token})).data.pendingIncomingCount,1);
 await api(`/properties/${third.id}`,{token:seller.token,method:'DELETE',status:204});
 assert.equal((await entities(seller.token)).decisions.find(row=>row.propertyId===third.id&&row.searchRequestId===thirdSearch.id).liked,false,'Deletion appends the pending request’s rejection atomically');

 const fourth=await create('property',seller,'Keresés szüneteltetésének ingatlana'),fourthSearch=await create('search',buyer,'Szüneteltetett bejövő keresés');
 await activate('property',fourth.id,seller);await activate('search',fourthSearch.id,buyer);await decide(fourth,fourthSearch,seller);
 const searchPause=(await pause('search',fourthSearch.id,buyer)).data;assert.equal(searchPause.rejectedIncomingCount,1);
 const automatic=(await entities(buyer.token)).decisions.find(row=>row.propertyId===fourth.id&&row.searchRequestId===fourthSearch.id);assert.equal(automatic.liked,false);
 await pause('search',fourthSearch.id,buyer,false);
 // The ordinary editor is not a publication endpoint and cannot resume a paused profile.
 await pause('property',fourth.id,seller);const edited=(await api(`/properties/${fourth.id}`,{token:seller.token,method:'PUT',body:{...property,title:fourth.title,price:property.price+1}})).data;assert.equal(edited.paused,true);
 const racing=await create('property',seller,'Párhuzamos szüneteltetés ingatlana'),racingSearch=await create('search',buyer,'Párhuzamos elfogadás keresése');
 await activate('property',racing.id,seller);await activate('search',racingSearch.id,buyer);await decide(racing,racingSearch,seller);
 const [pauseRace,acceptRace]=await Promise.all([pause('property',racing.id,seller),decide(racing,racingSearch,buyer,[200,409])]);
 assert.equal(pauseRace.data.entity.paused,true);const pairMatches=(await api('/matches',{token:buyer.token})).data;
 const matched=Array.isArray(pairMatches)?pairMatches:pairMatches.items;
 assert.equal(matched.some(row=>row.property?.id===racing.id||row.propertyId===racing.id),acceptRace.status===200,'Pause and acceptance serialize to either an existing match or an inactive request');
 if(acceptRace.status===409){assert.equal(acceptRace.data.code,'listing_paused');assert.equal((await api('/incoming-likes',{token:buyer.token})).data.items.find(row=>row.propertyId===racing.id).status,'inactive');}
 const deleting=await create('property',seller,'Keresés törlésekor elutasított ingatlan'),deletingSearch=await create('search',buyer,'Törlésre váró keresés');
 await activate('property',deleting.id,seller);await activate('search',deletingSearch.id,buyer);await decide(deleting,deletingSearch,seller);
 assert.equal((await api(`/searches/${deletingSearch.id}/pause`,{token:buyer.token})).data.pendingIncomingCount,1);
 await api(`/searches/${deletingSearch.id}`,{token:buyer.token,method:'DELETE',status:204});
 assert.equal((await entities(buyer.token)).decisions.find(row=>row.propertyId===deleting.id&&row.searchRequestId===deletingSearch.id).liked,false);
 return {seller,buyer,pausedPropertyId:first.id,pausedPropertyKey:first.publicListingKey,matchId:accepted.matchId};
}
const publication=await verifyPublicationControls();
const landing=(await api('/public/landing')).data;
const serialized=JSON.stringify(landing);assert.ok(!serialized.includes(creationRequestId));assert.ok(!serialized.includes('PRIVATE-ONBOARDING-DESCRIPTION'));assert.ok(!serialized.includes('OTTHONRA TEST'));
for(const row of rows)assert.ok(!serialized.includes(row.id),'Anonymous teasers must not reveal source entity IDs');
for(const owner of owners)owner.credits=(await api('/me',{token:owner.token})).data.credits;
await mkdir(resolve('.local'),{recursive:true});await writeFile(fixturePath,JSON.stringify({owners,rows,publication}),{mode:0o600});await chmod(fixturePath,0o600);
console.log('Onboarding MySQL API: concurrent/repeated creation, atomic inactive paid-place allocation, payment-only debit, insufficient-payment preservation, attachment/replay without extra billing, archived replay, conflict rejection, empty key, owner/kind scoping, old clients, immediate registration and DTO privacy passed.');
