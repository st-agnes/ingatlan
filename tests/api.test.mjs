import test, { afterEach } from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {locations,MAX_SEARCH_LOCATIONS} from '../dist/locations.js';
import { ApiModel, API_CONFIG_KEY, connectApi, getModel, disconnectApi, hostedMode, deploymentEnvironment, fetchLanding, fetchLandingBatch, fetchPublicListing, publicListingFromApi, detectLandingRegion, getListingMap, listingContextFromApi,listingProfilesFromApi,listingConnectionFromApi,listingEntryFromApi,findPublicLocations,findPublicStreets,validatePublicPropertyAddress,requestAccountEmailAction } from '../dist/api.js';

const creditsTarget={page:'credits',entityKind:null,entityId:null,propertyId:null,searchRequestId:null,matchId:null};
// Valid seller facts shared by unrelated write-flow fixtures; required-field tests override these explicitly.
const exactAddress={condition:'Jó',floor:1,buildingFloors:12,street:'Fiktív teszt utca',houseNumber:'12',postalCode:'1234'};
const originalFetch = globalThis.fetch;
const originalStorage = globalThis.localStorage;
const originalRuntime = globalThis.OTTHONRA_CONFIG;
const originalLocation = globalThis.location;
afterEach(() => { globalThis.fetch = originalFetch; globalThis.localStorage = originalStorage;globalThis.OTTHONRA_CONFIG=originalRuntime;globalThis.location=originalLocation; });
const storage = () => {
  const values = new Map();
  return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
};
const ids = {
  user: '11111111-1111-1111-1111-111111111111',
  property: '22222222-2222-2222-2222-222222222222',
  search: '33333333-3333-3333-3333-333333333333',
  match: '44444444-4444-4444-4444-444444444444'
};
const property = { id: ids.property, ownerId: 'other', title: 'Újlipótvárosi lakás', city: 'Budapest', district: 'XIII.', type: 'Lakás', price: 72900000, area: 64, rooms: 3, balcony: true, elevator: true, images: [], archived: false };
const search = { id: ids.search, ownerId: ids.user, title: 'Első közös otthonunk', city: 'Budapest', districts: ['XIII.'], type: 'Lakás', minPrice: 55000000, maxPrice: 85000000, minArea: 50, maxArea: 85, minRooms: 2, maxRooms: 4, balcony: false, elevator: false };
const profile = { id: ids.user, name: 'Nagy Anna', email: 'anna@example.hu', phone: '', credits: 24, activeKind: 'search', activeEntityId: ids.search };
const match = { id: ids.match, property, searchRequest: search, contact: { id: 'other', name: 'Kovács Péter', email: 'peter@example.hu', phone: '+36 30 555 0101' }, messages: [{ id: 'msg', matchId: ids.match, senderId: 'other', text: 'Szia!', createdAt: '2026-11-01T08:00:00Z' }], unread: 0 };
const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => body == null ? '' : JSON.stringify(body) });
const adapter = () => new ApiModel({ baseUrl: 'https://api.example.hu', token: 'sample-token' });

test('pending email sessions persist without fetching private state and cannot issue ordinary API requests',async()=>{
 globalThis.localStorage=storage();globalThis.location={origin:'https://api.example.hu'};globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};const calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return response({accessToken:'pending-token',verificationRequired:true,deliveryAvailable:true,user:{...profile,emailVerified:false}});};
 const api=await connectApi('https://api.example.hu',profile.email,'secret-password',{firstName:'Anna',lastName:'Nagy',phone:'+36305550191',accountType:'private'});
 assert.equal(api.verificationRequired,true);assert.deepEqual(api.pendingUser,{id:profile.id,email:profile.email});assert.equal(calls.length,1);assert.equal(calls[0].url,'https://api.example.hu/api/auth/register');
 const reloaded=getModel();assert.equal(reloaded.verificationRequired,true);assert.deepEqual(reloaded.pendingUser,api.pendingUser);
 await assert.rejects(reloaded.getState(),error=>error.code==='EMAIL_VERIFICATION_REQUIRED');await assert.rejects(reloaded.call('/properties','POST',{}),error=>error.code==='EMAIL_VERIFICATION_REQUIRED');assert.equal(calls.length,1,'No private read or write starts before verification');
});
test('six-digit email verification changes only the exact pending session after a valid full acknowledgement',async()=>{
 globalThis.localStorage=storage();const config={baseUrl:'https://api.example.hu',token:'pending-token',verificationRequired:true,pendingUser:{id:profile.id,email:profile.email}};globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify(config));const api=new ApiModel(config);let calls=0;
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(url,'https://api.example.hu/api/auth/verify-email');assert.equal(options.headers.Authorization,'Bearer pending-token');assert.deepEqual(JSON.parse(options.body),{code:'123456'});return response({accessToken:'verified-token',verified:true,verificationRequired:false,user:{...profile,emailVerified:true}});};
 for(const code of ['12345','1234567','12a456',123456])await assert.rejects(api.verifyEmailCode(code));assert.equal(calls,0);
 const receipt=await api.verifyEmailCode('123456');assert.equal(receipt.verified,true);assert.equal(receipt.model,api);assert.equal(api.verificationRequired,false);assert.equal(api.pendingUser,null);assert.equal(api.token,'verified-token');assert.equal(JSON.parse(globalThis.localStorage.getItem(API_CONFIG_KEY)).token,'verified-token');assert.equal(calls,1);
});
test('verification links post only the explicit opaque token under the existing account session',async()=>{
 globalThis.localStorage=storage();const token='v'.repeat(64),config={baseUrl:'https://api.example.hu',token:'pending-token',verificationRequired:true,pendingUser:{id:profile.id,email:profile.email}};globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify(config));globalThis.localStorage.setItem('otthonra.auth.attempt','current-login-generation');const api=new ApiModel(config),calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return response({accessToken:'verified-token',verified:true,verificationRequired:false,user:{...profile,emailVerified:true}});};
 for(const invalid of ['', 'short', 'v'.repeat(1025), token+'.',null])await assert.rejects(api.verifyEmailLink(invalid));assert.equal(calls.length,0);
 const receipt=await api.verifyEmailLink(token);assert.equal(calls.length,1);assert.equal(calls[0].url,'https://api.example.hu/api/auth/verify-email-link');assert.equal(calls[0].options.method,'POST');assert.equal(calls[0].options.headers.Authorization,'Bearer pending-token');assert.deepEqual(JSON.parse(calls[0].options.body),{token});assert.equal(receipt.verified,true);assert.equal(receipt.user.id,profile.id);assert.equal(api.verificationRequired,false);assert.equal(globalThis.localStorage.getItem('otthonra.auth.attempt'),'current-login-generation');assert.doesNotMatch(globalThis.localStorage.getItem(API_CONFIG_KEY),new RegExp(token));
});
test('expired or wrong-account links preserve the current session and late links cannot replace another login',async()=>{
 for(const fail of ['invalid','wrong-account','logout','nonce','sibling']){
  globalThis.localStorage=storage();const config={baseUrl:'https://api.example.hu',token:'pending-token',verificationRequired:true,pendingUser:{id:profile.id,email:profile.email}},raw=JSON.stringify(config);globalThis.localStorage.setItem(API_CONFIG_KEY,raw);globalThis.localStorage.setItem('otthonra.auth.attempt','login-one');const api=new ApiModel(config);let finish;
  globalThis.fetch=async()=>await new Promise(resolve=>{finish=()=>resolve(fail==='invalid'?response({message:'Ez a hivatkozás érvénytelen vagy lejárt. Kérj újat.'},400):response({accessToken:'verified-token',verified:true,verificationRequired:false,user:{...profile,id:fail==='wrong-account'?'another-account':profile.id,emailVerified:true}}));});
  const pending=api.verifyEmailLink('l'.repeat(64));await Promise.resolve();if(fail==='logout')disconnectApi();if(fail==='nonce')globalThis.localStorage.setItem('otthonra.auth.attempt','login-two');if(fail==='sibling')globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({baseUrl:config.baseUrl,token:'sibling-full-session'}));finish();await assert.rejects(pending);assert.equal(api.token,'pending-token');assert.equal(api.verificationRequired,true);if(['invalid','wrong-account'].includes(fail))assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY),raw);assert.notEqual(JSON.parse(globalThis.localStorage.getItem(API_CONFIG_KEY)||'null')?.token,'verified-token');
 }
});
test('a late OTP response cannot replace a different login or resurrect a logged-out session',async()=>{
 for(const logout of [false,true]){
  globalThis.localStorage=storage();const config={baseUrl:'https://api.example.hu',token:'pending-token',verificationRequired:true,pendingUser:{id:profile.id,email:profile.email}};globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify(config));const api=new ApiModel(config);let release;
  globalThis.fetch=async()=>await new Promise(resolve=>{release=()=>resolve(response({accessToken:'verified-token',verified:true,verificationRequired:false,user:{...profile,emailVerified:true}}));});
  const pending=api.verifyEmailCode('123456');await Promise.resolve();if(logout)disconnectApi();else globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({baseUrl:config.baseUrl,token:'another-login'}));release();await assert.rejects(pending,error=>error.code==='AUTH_ATTEMPT_SUPERSEDED');
  assert.equal(api.token,'pending-token');assert.equal(api.verificationRequired,true);assert.notEqual(JSON.parse(globalThis.localStorage.getItem(API_CONFIG_KEY)||'null')?.token,'verified-token');
 }
});
test('email confirmation rejects inconsistent receipts without promoting the pending session',async()=>{
 for(const receipt of [{emailVerified:false},{emailVerified:undefined},{emailVerified:true,id:'different-user'}]){
  globalThis.localStorage=storage();const config={baseUrl:'https://api.example.hu',token:'pending-token',verificationRequired:true,pendingUser:{id:profile.id,email:profile.email}};globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify(config));const api=new ApiModel(config);
  globalThis.fetch=async()=>response({accessToken:'verified-token',verified:true,verificationRequired:false,user:{...profile,...receipt}});
  await assert.rejects(api.verifyEmailCode('123456'),/érvényes visszaigazolás/);assert.equal(api.verificationRequired,true);assert.equal(JSON.parse(globalThis.localStorage.getItem(API_CONFIG_KEY)).token,'pending-token');
 }
});
test('email changes and legacy verification errors do not overwrite a newer authentication attempt',async()=>{
 for(const change of [false,true])for(const competingLogin of [false,true]){
  globalThis.localStorage=storage();const config={baseUrl:'https://api.example.hu',token:'sample-token'};globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify(config));const api=new ApiModel(config);api.userId=ids.user;let release;
  globalThis.fetch=async()=>await new Promise(resolve=>{release=()=>resolve(change?response({...profile,email:'new@example.hu',emailVerified:false}):response({code:'email_verification_required'},403));});
  const pending=change?api.updateProfile({firstName:'Anna',lastName:'Nagy',email:'new@example.hu',phone:'+36305550199'}):api.getState();
  await Promise.resolve();if(competingLogin)globalThis.localStorage.setItem('otthonra.auth.attempt','new-login-in-flight');release();
  if(change)await pending;else await assert.rejects(pending,error=>error.code==='EMAIL_VERIFICATION_REQUIRED');
  assert.equal(api.verificationRequired,!competingLogin);const saved=JSON.parse(globalThis.localStorage.getItem(API_CONFIG_KEY));assert.equal(saved.verificationRequired,competingLogin?undefined:true);
  if(change&&!competingLogin)assert.deepEqual(saved.pendingUser,{id:profile.id,email:'new@example.hu'});
 }
});
test('public email actions stay same-origin, anonymous, bounded and never retry uncertain writes',async()=>{
 globalThis.location={origin:'https://public.example.test'};globalThis.localStorage=storage();globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({baseUrl:'https://outside.test',token:'private-token'}));const token='a'.repeat(64),calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,options});const body=JSON.parse(options.body);assert.equal(options.headers.Authorization,undefined);assert.equal(new URL(url).origin,globalThis.location.origin);assert.equal(options.method,'POST');assert.equal(new URL(url).search,'');return response(body.email?{deliveryAvailable:false}:body.password?{reset:true}:{unsubscribed:true});};
 assert.deepEqual(await requestAccountEmailAction('forgot-password',{email:' pelda@example.test ',returnUrl:'https://outside.test'}),{deliveryAvailable:false});assert.deepEqual(JSON.parse(calls[0].options.body),{email:'pelda@example.test'});
 assert.deepEqual(await requestAccountEmailAction('reset-password',{token,password:'new-password',email:'other@example.test'}),{reset:true});assert.deepEqual(JSON.parse(calls[1].options.body),{token,password:'new-password'});
 assert.deepEqual(await requestAccountEmailAction('email-unsubscribe',{token}),{unsubscribed:true});
 for(const [mode,data]of [['verify-email',{token}],['reset-password',{token,password:'short'}],['reset-password',{token:'bad',password:'good-password'}],['forgot-password',{email:'bad\n@example.test'}]])await assert.rejects(requestAccountEmailAction(mode,data));assert.equal(calls.length,3);
 globalThis.fetch=async()=>{calls.push({});return response({message:'Átmeneti hiba'},503);};await assert.rejects(requestAccountEmailAction('reset-password',{token,password:'new-password'}),error=>error.status===503);assert.equal(calls.length,4);
});
test('owner email preferences preserve false and resend replies never fabricate a sent email',async()=>{
 const api=adapter(),preferences={contactRequests:true,matches:false,messages:true,accountActivity:true},settings={email:profile.email,emailVerified:true,deliveryAvailable:false,preferences},calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,options});assert.equal(options.headers.Authorization,'Bearer sample-token');return response(url.endsWith('/resend-verification')?{deliveryAvailable:false}:settings);};
 assert.deepEqual(await api.getEmailSettings(),settings);assert.deepEqual(await api.updateEmailSettings({...preferences,discovery:false}),settings);assert.deepEqual(JSON.parse(calls[1].options.body),{preferences});assert.deepEqual(await api.resendEmailVerification(),{deliveryAvailable:false});
 await assert.rejects(api.updateEmailSettings({messages:true}));assert.equal(calls.length,3);globalThis.fetch=async()=>response({...settings,emailVerified:'true'});await assert.rejects(api.getEmailSettings(),/beállításai/);
});

test('listing pause uses explicit owner-scoped state operations without changing the active profile',async()=>{
 for(const [kind,id,entity]of [['property',ids.property,{...property,ownerId:ids.user}],['search',ids.search,search]]){
  const api=adapter();api.userId=ids.user;api.active={kind,id};const calls=[];
  globalThis.fetch=async(url,options)=>{calls.push(options);assert.equal(new URL(url).pathname,`/api/${kind==='property'?'properties':'searches'}/${id}/pause`);assert.equal(options.headers.Authorization,'Bearer sample-token');const paused=options.method==='POST'?JSON.parse(options.body).paused:false;return response({kind,id,paused,pendingIncomingCount:paused?0:3,...(options.method==='POST'?{rejectedIncomingCount:paused?3:0,entity:{...entity,paused}}:{})});};
  assert.deepEqual(await api.getListingPauseInfo(kind,id),{kind,id,paused:false,pendingIncomingCount:3});
  const receipt=await api.setListingPaused(kind,id,true);assert.equal(receipt.entity.paused,true);assert.equal(receipt.rejectedIncomingCount,3);assert.equal(receipt.entity.id,id);assert.deepEqual(JSON.parse(calls[1].body),{paused:true});assert.equal(calls[1].method,'POST');assert.deepEqual(api.active,{kind,id});
  assert.equal((await api.setListingPaused(kind,id,false)).entity.paused,false);
 }
});

test('listing pause rejects stale targets, malformed acknowledgements and uncertain writes without replay',async()=>{
 const api=adapter();api.userId=ids.user;let calls=0;
 globalThis.fetch=async()=>{calls++;return response({message:'Bizonytalan válasz'},503);};
 for(const args of [['user',ids.property,true],['property','',true],['property',ids.property,'true']])await assert.rejects(api.setListingPaused(...args),/Érvénytelen/);
 const signal=new AbortController();signal.abort();await assert.rejects(api.getListingPauseInfo('property',ids.property,{signal:signal.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(calls,0);
 await assert.rejects(api.setListingPaused('property',ids.property,true),error=>error.status===503);assert.equal(calls,1);
 const receipt={kind:'property',id:ids.property,paused:true,pendingIncomingCount:0,rejectedIncomingCount:2,entity:{...property,ownerId:ids.user,paused:true}};
 for(const change of [{id:ids.search},{kind:'search'},{paused:false},{pendingIncomingCount:-1},{rejectedIncomingCount:'2'},{entity:{...receipt.entity,ownerId:'another-owner'}},{entity:{...receipt.entity,paused:false}}]){globalThis.fetch=async()=>response({...receipt,...change});await assert.rejects(api.setListingPaused('property',ids.property,true),/visszaigazolás/);}
});

test('paused public listings retain their gallery and prefills while incoming rows remain explicitly inactive',async()=>{
 const api=adapter();api.active={kind:'search',id:ids.search};const key='property-'+'a'.repeat(64),images=['https://photos.example.test/one.webp'];
 const detail=publicListingFromApi('property',key,{kind:'property',sourceKey:key,listing:{...property,paused:true,images},prefill:{type:'Lakás',price:72900000}});assert.equal(detail.listing.paused,true);assert.deepEqual(detail.listing.images,images);assert.equal(Object.hasOwn(detail.prefill,'paused'),false);
 const raw={active:api.active,available:true,compatible:true,canDecide:true,item:{property:{...property,publicListingKey:key,paused:true},propertyId:ids.property,searchRequestId:ids.search}};
 assert.equal(listingContextFromApi('property',raw,key).canDecide,false);
 const ownPaused={...raw,active:{...api.active,paused:true},item:{...raw.item,property:{...property,publicListingKey:key}}};assert.equal(listingContextFromApi('property',ownPaused,key).canDecide,false);
 const blocked=listingContextFromApi('property',{...raw,unavailableReason:'paused'},key);assert.equal(blocked.unavailableReason,'paused');assert.equal(blocked.canDecide,false);
 globalThis.fetch=async()=>response({active:api.active,items:[{...raw.item,status:'inactive',compatible:false,likedAt:'2026-12-29T10:00:00Z'}],total:1});const inbox=await api.incomingLikes();assert.equal(inbox.items[0].status,'inactive');assert.equal(inbox.items[0].paused,true);assert.equal(inbox.items[0].compatible,false);
});

test('only the stable paused-listing error can trigger stale recommendation recovery',async()=>{
 for(const [code,expected]of [['listing_paused','LISTING_PAUSED'],['API_READ_CANCELLED',undefined],['unknown',undefined]]){
  let calls=0;globalThis.fetch=async()=>{calls++;return response({message:'A hirdetés jelenleg szünetel.',code},409);};
  await assert.rejects(adapter().call('/decisions','POST',{}),error=>error.status===409&&error.code===expected);assert.equal(calls,1);
 }
});

test('a paused discovery stage remains authoritative without another account read',async()=>{
 const api=adapter();api.active={kind:'search',id:ids.search};let calls=0;
 globalThis.fetch=async(url)=>{calls++;assert.equal(new URL(url).pathname,'/api/feed');return response({active:api.active,stage:'paused',items:[],hasApproximate:false});};
 const page=await api.recommendations();assert.equal(page.stage,'paused');assert.deepEqual(page.items,[]);assert.deepEqual(page.active,api.active);assert.equal(calls,1);
});

const photoRetryKey='1d581964-9b99-4c45-906a-578bc83917ee';
const photoR2Origin=`https://${'a'.repeat(32)}.r2.cloudflarestorage.com`;
const photoBundle=(text='immutable-photo')=>({version:1,sourceSha256:createHash('sha256').update(text).digest('hex'),width:100,height:50,fingerprint:null,variants:[['gallery.webp','image/webp'],['thumb.webp','image/webp'],['preview.jpg','image/jpeg']].map(([name,contentType])=>{const file=new Blob([text],{type:contentType});return{name,contentType,bytes:file.size,sha256:createHash('sha256').update(text).digest('hex'),file};})});
const photoRetryReceipt={id:photoRetryKey,propertyId:ids.property,url:'https://photos.example.test/gallery.webp',thumbnailUrl:'https://photos.example.test/thumb.webp',previewUrl:'https://photos.example.test/preview.jpg',width:100,height:50};
const photoReservation=(bundle,{ready=false,...overrides}={})=>({...photoRetryReceipt,status:ready?'ready':'uploading',expiresAt:new Date(Date.now()+300000).toISOString(),uploads:ready?[]:bundle.variants.map(variant=>({name:variant.name,url:`${photoR2Origin}/photos-dev/property-photos/${photoRetryKey.replaceAll('-','')}/${variant.name}?X-Amz-Signature=signed`,headers:{'Content-Type':variant.contentType,'x-amz-checksum-sha256':Buffer.from(variant.sha256,'hex').toString('base64'),'If-None-Match':'*'}})),...overrides});
const photoUploadOptions={propertyId:ids.property,requestId:photoRetryKey};
const opaquePhotoFailure=()=>({ok:false,status:503,text:async()=>'<html>Connection to the instance had an error</html>'});
// Preserve real transport timeouts; accelerate only explicitly bounded backoff.
async function withoutPhotoRetryDelay(work){
 const original=globalThis.setTimeout;globalThis.setTimeout=(callback,delay,...args)=>original(callback,delay<=5000?0:delay,...args);
 try{return await work();}finally{globalThis.setTimeout=original;}
}

test('photo upload reserves metadata then sends only processed variants directly to R2 and completes the original UUID',async()=>{
 const bundle=photoBundle('test-photo-bytes'),calls=[],reservation=photoReservation(bundle),api=adapter();let persisted=false;
 globalThis.fetch=async(url,options)=>{
  calls.push({url,options});if(url.startsWith(photoR2Origin)){
   assert.equal(persisted,true,'Reservation metadata is durable before the first PUT');assert.equal(options.method,'PUT');assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,undefined);assert.equal(options.headers.Cookie,undefined);assert.equal(await options.body.text(),'test-photo-bytes');assert.ok(bundle.variants.some(variant=>variant.file===options.body));return response(null,200);
  }
  assert.equal(options.headers.Authorization,'Bearer sample-token');assert.equal(options.headers['Content-Type'],'application/json');const body=JSON.parse(options.body);assert.ok(!(options.body instanceof FormData));
  if(url.endsWith('/complete')){assert.deepEqual(body,{requestId:photoRetryKey});return response(photoRetryReceipt);}
  assert.equal(url,`https://api.example.hu/api/properties/${ids.property}/photo-uploads`);assert.deepEqual(body,{requestId:photoRetryKey,sourceSha256:bundle.sourceSha256,width:100,height:50,fingerprint:null,retainedImages:[],variants:bundle.variants.map(({file,...metadata})=>metadata)});return response(reservation);
 };
 assert.deepEqual(await api.uploadPropertyPhoto(bundle,{...photoUploadOptions,onReservation:async value=>{assert.equal(value.id,photoRetryKey);persisted=true;}}),photoRetryReceipt);assert.equal(calls.length,5);
});

test('photo upload rejects oversized or invalid requests locally and never automatically replays an uncertain application POST',async()=>{
 let calls=0;globalThis.fetch=async()=>{calls++;return response({message:'Bizonytalan feltöltési válasz'},503);};const api=adapter(),oversized=photoBundle();oversized.variants[0]={...oversized.variants[0],file:new Blob([new Uint8Array(15*1024*1024+1)],{type:'image/webp'}),bytes:15*1024*1024+1};
 await assert.rejects(api.uploadPropertyPhoto(new Blob([]),photoUploadOptions),error=>error.code==='PHOTO_PROCESSED_INVALID');
 await assert.rejects(api.uploadPropertyPhoto(photoBundle(),{...photoUploadOptions,requestId:'bad'}),/azonosító/);
 await assert.rejects(api.uploadPropertyPhoto(oversized,photoUploadOptions),error=>error.code==='PHOTO_PROCESSED_INVALID');await assert.rejects(api.uploadPropertyPhoto(photoBundle(),{requestId:photoRetryKey}),/ingatlanazonosító/);assert.equal(calls,0);
 await assert.rejects(api.uploadPropertyPhoto(photoBundle(),photoUploadOptions),error=>error.status===503);assert.equal(calls,1);
});

test('an opaque Cloud Run photo503 can resume through an active reservation without changing metadata or consuming the busy retry budget',async()=>withoutPhotoRetryDelay(async()=>{
 let calls=0,body;const retries=[],bundle=photoBundle(),receipt=photoReservation(bundle,{ready:true});
 globalThis.fetch=async(_url,options)=>{calls++;if(body)assert.equal(options.body,body);else body=options.body;assert.equal(JSON.parse(options.body).requestId,photoRetryKey);if(calls===1)return opaquePhotoFailure();if(calls<=4)return response({message:'A kép feltöltése folyamatban van.'},429);return response(receipt);};
 assert.deepEqual(await adapter().uploadPropertyPhoto(bundle,{...photoUploadOptions,onRetry:value=>retries.push(value)}),receipt);assert.equal(calls,5);assert.deepEqual(retries.map(value=>value.attempt),[2,3,4,5]);assert.deepEqual(retries.map(value=>value.delayMs),[1000,400,800,1600]);
}));

test('opaque photo failures have a finite independent retry budget and report the last HTTP failure',async()=>withoutPhotoRetryDelay(async()=>{
 let calls=0;const sequence=[503,429,503,429,429,503],retries=[];globalThis.fetch=async()=>sequence[calls++]===503?opaquePhotoFailure():response({message:'Feldolgozás folyamatban'},429);
 await assert.rejects(adapter().uploadPropertyPhoto(photoBundle(),{...photoUploadOptions,onRetry:value=>retries.push(value)}),error=>error.status===503&&error.responseFormat==='non-json');assert.equal(calls,6);assert.deepEqual(retries.map(value=>value.attempt),[2,3,4,5,6]);assert.ok(retries.every(value=>value.maxAttempts===18));
}));

test('photo retry cancellation stops before another POST even when canceled in the progress callback',async()=>withoutPhotoRetryDelay(async()=>{
 const controller=new AbortController();let calls=0;globalThis.fetch=async()=>{calls++;return opaquePhotoFailure();};await assert.rejects(adapter().uploadPropertyPhoto(photoBundle(),{...photoUploadOptions,signal:controller.signal,onRetry:()=>controller.abort()}),error=>error.code==='API_READ_CANCELLED');assert.equal(calls,1);
}));

test('slow photo retries share one time budget rather than starting a fresh minute on every attempt',async()=>withoutPhotoRetryDelay(async()=>{
 const original=Date.now;let time=0,calls=0;const timeouts=[],api=adapter();Date.now=()=>time;api.call=async(_path,_method,_body,options)=>{timeouts.push(options.timeoutMs);time+=calls++===0?60000:30000;throw Object.assign(new Error('Upstream503'),{status:503,responseFormat:'non-json'});};
 try{await assert.rejects(api.uploadPropertyPhoto(photoBundle(),{...photoUploadOptions,onRetry:({delayMs})=>{time+=delayMs;}}),error=>error.status===503);assert.equal(calls,2);assert.deepEqual(timeouts,[60000,29000]);}finally{Date.now=original;}
}));

test('opaque503 does not make arbitrary application or financial writes automatically retry',async()=>{
 let calls=0;globalThis.fetch=async()=>{calls++;return opaquePhotoFailure();};await assert.rejects(adapter().call('/properties','POST',{}),error=>error.status===503);assert.equal(calls,1);await assert.rejects(adapter().renewPropertyPhotoSlot(ids.property,'40000000-0000-4000-8000-000000000001',{requestId:photoRetryKey}),error=>error.status===503);assert.equal(calls,2);
});

test('a busy image reservation may reject a retryable upload without changing its manifest or receipt identity',async()=>withoutPhotoRetryDelay(async()=>{
 const bundle=photoBundle('jpeg'),asset=photoReservation(bundle,{ready:true});let calls=0,first;globalThis.fetch=async(_url,options)=>{calls++;first??=options.body;assert.equal(options.body,first);assert.equal(JSON.parse(options.body).requestId,photoRetryKey);return calls===1?response({message:'Feldolgozás folyamatban'},429):response(asset);};assert.deepEqual(await adapter().uploadPropertyPhoto(bundle,photoUploadOptions),asset);assert.equal(calls,2);
}));

test('direct photo PUT rejects foreign origins paths and credential headers before any bytes leave the browser',async()=>{
 const bundle=photoBundle();for(const mutate of [value=>value.uploads[0].url='https://evil.test/photo',value=>value.uploads[0].url=value.uploads[0].url.replace('/property-photos/','/private/'),value=>value.uploads[0].headers.Authorization='Bearer secret',value=>value.uploads[0].headers['x-amz-checksum-sha256']='wrong',value=>value.uploads[0].url=value.uploads[0].url.replace('https:','http:'),value=>value.uploads[0].url=value.uploads[0].url.replace('https://','https://user:pass@')]){let calls=0;const reservation=photoReservation(bundle);mutate(reservation);globalThis.fetch=async()=>{calls++;return response(reservation);};await assert.rejects(adapter().uploadPropertyPhoto(bundle,photoUploadOptions),error=>error.code==='PHOTO_UPLOAD_INVALID');assert.equal(calls,1);}
});

test('direct photo conditional acknowledgement completes with authoritative checksum verification and transient retries keep exact blobs',async()=>withoutPhotoRetryDelay(async()=>{
 const bundle=photoBundle(),attempts=new Map();let completes=0;globalThis.fetch=async(url,options)=>{if(url.startsWith(photoR2Origin)){const old=attempts.get(url)||[];old.push(options.body);attempts.set(url,old);if(url.includes('gallery.webp')&&old.length===1)throw new TypeError('Connection lost');return response(null,url.includes('gallery.webp')?412:200);}if(url.endsWith('/complete')){completes++;return response(photoRetryReceipt);}return response(photoReservation(bundle));};assert.deepEqual(await adapter().uploadPropertyPhoto(bundle,photoUploadOptions),photoRetryReceipt);assert.equal(completes,1);const gallery=[...attempts].find(([url])=>url.includes('gallery.webp'))[1];assert.equal(gallery.length,2);assert.equal(gallery[0],gallery[1]);
}));

test('expired direct upload URLs remint the same immutable manifest without repeating completed assets',async()=>{
 const bundle=photoBundle(),bodies=[];let reserves=0,puts=0;globalThis.fetch=async(url,options)=>{if(url.startsWith(photoR2Origin)){puts++;return response(null,200);}if(url.endsWith('/complete'))return response(photoRetryReceipt);bodies.push(options.body);return response(photoReservation(bundle,reserves++===0?{expiresAt:new Date(Date.now()-1000).toISOString()}:{}));};await adapter().uploadPropertyPhoto(bundle,photoUploadOptions);assert.equal(reserves,2);assert.equal(puts,3);assert.equal(bodies[0],bodies[1]);
});

test('explicit photo cancellation is authenticated and bound to property asset and original request UUID',async()=>{
 let calls=0;globalThis.fetch=async(url,options)=>{calls++;assert.equal(url,`https://api.example.hu/api/properties/${ids.property}/photo-uploads/${photoRetryKey}`);assert.equal(options.method,'DELETE');assert.deepEqual(JSON.parse(options.body),{requestId:photoRetryKey});return response(null,204);};await adapter().cancelPropertyPhotoUpload(photoRetryKey,photoUploadOptions);assert.equal(calls,1);
});

test('direct variant requests share three continuous slots across uploads and canceled waiters release no foreign slot',async()=>{
 const bundle=photoBundle(),releases=[],controller=new AbortController();let active=0,peak=0,puts=0;
 globalThis.fetch=async(url)=>{if(url.startsWith(photoR2Origin)){puts++;active++;peak=Math.max(peak,active);return new Promise(resolve=>releases.push(()=>{active--;resolve(response(null,200));}));}if(url.endsWith('/complete'))return response(photoRetryReceipt);return response(photoReservation(bundle));};
 const first=adapter().uploadPropertyPhoto(bundle,photoUploadOptions),second=adapter().uploadPropertyPhoto(bundle,{...photoUploadOptions,signal:controller.signal}),secondRejected=assert.rejects(second,reason=>reason.code==='API_READ_CANCELLED');await new Promise(resolve=>setImmediate(resolve));assert.equal(puts,3);assert.equal(active,3);controller.abort();await secondRejected;assert.equal(puts,3,'Canceled queued variants never start a request');releases.splice(0).forEach(release=>release());await first;
 const third=adapter().uploadPropertyPhoto(bundle,photoUploadOptions),fourth=adapter().uploadPropertyPhoto(bundle,photoUploadOptions);await new Promise(resolve=>setImmediate(resolve));assert.equal(active,3);releases.shift()();await new Promise(resolve=>setImmediate(resolve));assert.equal(active,3,'A waiting variant immediately fills the freed slot');while(puts<9||releases.length){releases.splice(0).forEach(release=>release());await new Promise(resolve=>setImmediate(resolve));}await Promise.all([third,fourth]);assert.equal(peak,3);assert.equal(active,0);assert.equal(puts,9);
});

test('photo writes keep linear selected capacity and leave mixed expired ownership validation to the server',async()=>{
 const images=Array.from({length:12},(_,index)=>`https://photos.example.test/${index}.webp`),data={...exactAddress,title:'Sok fényképes ingatlan',locationId:'district:Budapest:13',type:'Lakás',price:72.9,area:64,rooms:3,images,photoCapacity:12,photoPurchaseCredits:2};let sent;
 globalThis.fetch=async(_url,options)=>{sent=JSON.parse(options.body);return response({...property,ownerId:ids.user,images,photoCapacity:12});};
 const saved=await adapter().saveEntity('property',data,ids.property);assert.equal(sent.photoCapacity,12);assert.equal(sent.photoPurchaseCredits,2);assert.deepEqual(sent.images,images);assert.equal(saved.photoCapacity,12);assert.equal(saved.images.length,12);
 await adapter().saveEntity('property',{...data,photoCapacity:10},ids.property);assert.equal(sent.photoCapacity,10,'Expired own images may exceed active capacity; only the backend knows purchased rights');
 await assert.rejects(adapter().saveEntity('property',{...data,photoCapacity:111},ids.property),/10 és 110/);
 await assert.rejects(adapter().saveEntity('property',{...data,images:Array.from({length:111},(_,index)=>`https://photos.example.test/${index}.webp`),photoCapacity:110},ids.property),/110/);
 await assert.rejects(adapter().saveEntity('property',{...data,images:[images[0],images[0]]},ids.property),/csak egyszer/);
 const publicDetail=publicListingFromApi('property','property-'+'a'.repeat(64),{kind:'property',sourceKey:'property-'+'a'.repeat(64),title:property.title,listing:{...property,photoCapacity:12,photoSlots:[{id:'secret-slot',url:images[11]}],expiredPhotoCount:1,availablePhotoSlots:0,images}});for(const field of ['photoCapacity','photoSlots','expiredPhotoCount','availablePhotoSlots'])assert.equal(Object.hasOwn(publicDetail.listing,field),false);assert.equal(publicDetail.listing.images.length,12);
});

test('owned photo slots retain only safe renewal metadata and are never forwarded as editable rights',async()=>{
 const slot={id:'55555555-5555-5555-5555-555555555555',url:'https://photos.example.test/expired.webp',expiresAt:'2026-12-01T10:00:00Z',expired:true,isFree:false,ownerEmail:'PRIVATE',renewalRequestId:'PRIVATE'};
 const api=adapter(),calls=routes(accountRoutes({'/api/me/entities':{properties:[{...property,ownerId:ids.user,images:[slot.url],photoCapacity:10,photoSlots:[slot,{...slot,id:'bad',expiresAt:'invalid'}],expiredPhotoCount:1,availablePhotoSlots:10}],searchRequests:[search]}}));
 const saved=(await api.getState()).properties[0];assert.deepEqual(saved.photoSlots,[{id:slot.id,url:slot.url,expiresAt:slot.expiresAt,expired:true,isFree:false}]);assert.equal(saved.expiredPhotoCount,1);assert.equal(saved.availablePhotoSlots,10);assert.doesNotMatch(JSON.stringify(saved),/PRIVATE|renewalRequestId|ownerEmail/);
 routes({['/api/properties/'+ids.property]:options=>{const body=JSON.parse(options.body);for(const field of ['photoSlots','expiredPhotoCount','availablePhotoSlots'])assert.equal(Object.hasOwn(body,field),false);return response({...property,ownerId:ids.user,...body});}});
 await api.saveEntity('property',{...saved,...exactAddress,photoSlots:[{...slot,expiresAt:'2099-01-01T00:00:00Z'}]},ids.property);
 assert.equal(calls.length,3);
});

test('photo renewal sends one explicit authenticated receipt and validates property and slot binding',async()=>{
 const api=adapter(),slotId='55555555-5555-5555-5555-555555555555',requestId='66666666-6666-4666-8666-666666666666',slot={id:slotId,url:'https://photos.example.test/paid.webp',expiresAt:'2027-06-14T10:00:00Z',expired:false,isFree:false};let count=0;
 globalThis.fetch=async(url,options)=>{count++;assert.equal(url,`https://api.example.hu/api/properties/${ids.property}/photo-slots/${slotId}/renew`);assert.equal(options.method,'POST');assert.equal(options.headers.Authorization,'Bearer sample-token');assert.deepEqual(JSON.parse(options.body),{requestId});return response({property:{...property,ownerId:ids.user,photoSlots:[slot],photoCapacity:11,images:[slot.url]},credits:23,charged:1,slot});};
 const receipt=await api.renewPropertyPhotoSlot(ids.property,slotId,{requestId});assert.equal(receipt.credits,23);assert.equal(receipt.charged,1);assert.equal(receipt.slot.expiresAt,slot.expiresAt);assert.equal(receipt.property.photoSlots[0].id,slotId);assert.equal(count,1);
 for(const args of [['',slotId,{requestId}],[ids.property,'',{requestId}],[ids.property,slotId,{requestId:'bad'}]])await assert.rejects(api.renewPropertyPhotoSlot(...args),/azonosító/);assert.equal(count,1);
 globalThis.fetch=async()=>response({property:{...property,id:'other'},credits:23,charged:1,slot});await assert.rejects(api.renewPropertyPhotoSlot(ids.property,slotId,{requestId}),/válasza/);
 globalThis.fetch=async()=>response({message:'Nincs elegendő kredit.'},402);await assert.rejects(api.renewPropertyPhotoSlot(ids.property,slotId,{requestId}),error=>error.status===402);
});

test('photo renewal never retries an uncertain debit and respects a cancelled owner view',async()=>{
 const api=adapter(),slotId='55555555-5555-5555-5555-555555555555',requestId='66666666-6666-4666-8666-666666666666';let count=0;
 globalThis.fetch=async()=>{count++;return response({message:'Bizonytalan válasz'},503);};await assert.rejects(api.renewPropertyPhotoSlot(ids.property,slotId,{requestId}),error=>error.status===503);assert.equal(count,1);
 const controller=new AbortController();controller.abort();await assert.rejects(api.renewPropertyPhotoSlot(ids.property,slotId,{requestId,signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(count,1);
});

test('photo expiry notifications preserve the exact owned photo editor target without an incoming pair',async()=>{
 const target={page:'photos',entityKind:'property',entityId:ids.property,propertyId:ids.property,searchRequestId:null,matchId:null};
 routes({'/api/notifications/n1/context':{notification:{id:'n1',kind:'photo_expired',target},target,available:true,canActivate:true}});
 const context=await adapter().getNotificationContext('n1');assert.equal(context.available,true);assert.equal(context.canActivate,true);assert.deepEqual(context.target,target);assert.equal(context.item,null);
});

test('matched-card metadata preserves server perspective and never invents a perfect historical score',async()=>{
 for(const metadata of [{score:100,isExact:true,compatible:true},{score:76,isExact:false,compatible:true},{score:null,isExact:false,compatible:false},{score:null,compatibilityScore:100,isExact:true},{}]){
  const calls=routes({'/api/matches':[ {...match,...metadata} ]}),row=(await adapter().matches())[0];
  assert.equal(row.score,metadata.score??null);assert.equal(row.isExact,metadata.score!=null&&metadata.isExact===true);assert.equal(row.compatible,metadata.compatible??null);assert.equal(row.partner.email,match.contact.email);assert.equal(row.messages.length,1);assert.equal(calls.length,1,'Card relevance is part of the existing match read');
 }
});

// All requests are intercepted; these tests do not connect to the network.
function routes(values) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    calls.push({ path, ...options });
    assert.ok(path in values, `Unexpected API request: ${path}`);
    const value = values[path];
    return typeof value === 'function' ? value(options) : response(value);
  };
  return calls;
}
function accountRoutes(extra = {}) {
  return {
    '/api/me': profile,
    '/api/me/entities': { properties: [], searchRequests: [search], active: { kind: 'search', id: ids.search } },
    '/api/credits/ledger': [{ id: 'credit', amount: 24, description: 'Demó', createdAt: '2026-11-01T08:00:00Z' }],
    ...extra
  };
}

test('property form strings become correctly typed .NET JSON and prices round-trip in HUF', async () => {
  const calls = routes({ '/api/properties': options => response({ id: ids.property, ...JSON.parse(options.body) }, 201) });
  const result = await adapter().saveEntity('property', {...exactAddress,  title: 'Otthon', city: 'Budapest', district: 'XI.', type: 'Lakás', price: '72.9', area: '64.5', rooms: '2.5', floor: '3', balcony: false, elevator: 'false', images: ['https://images.example.hu/home.jpg'], ownerId: 'not-authoritative' });
  const body = JSON.parse(calls[0].body);
  assert.deepEqual([body.price, body.area, body.rooms, body.floor], [72900000, 64.5, 2.5, 3]);
  assert.equal(body.balcony, false);
  assert.equal(body.elevator, false);
  assert.equal('ownerId' in body, false);
  assert.equal(result.price, 72.9);
  assert.equal(body.locationId, 'district:Budapest:11');
  assert.equal(result.location.label, 'Budapest XI. kerület');
  assert.equal(calls[0].headers.Authorization, 'Bearer sample-token');
  await assert.rejects(adapter().saveEntity('property', {...exactAddress,  price: 'invalid', area: 5, rooms: 1 }), /érvényes szám/);
  await assert.rejects(adapter().saveEntity('property', {...exactAddress,  price: 5, area: 5, rooms: 1, floor: 1.5 }), /emelet|magasföldszint/);
  await assert.rejects(adapter().saveEntity('property', {...exactAddress,  price: 5, area: 5, rooms: 1, images: ['/assets/home.jpg'] }), /HTTPS/);
  assert.equal(calls.length, 1, 'invalid form data is rejected before sending');
});

test('search form serializes nullable bounds, district arrays, and boolean DTO fields', async () => {
  const calls = routes({ '/api/searches': options => response({ id: ids.search, ...JSON.parse(options.body) }, 201) });
  await adapter().saveEntity('search', { title: 'Keresés', city: 'Budapest', type: 'Lakás', districts: 'XI., XIII.', minPrice: '55', maxPrice: '85', minArea: '', maxArea: '85', minRooms: '2', maxRooms: '4', balcony: 'on', elevator: false });
  const body = JSON.parse(calls[0].body);
  assert.deepEqual(body.districts, ['XI.', 'XIII.']);
  assert.deepEqual(body.locationIds, ['district:Budapest:11', 'district:Budapest:13']);
  assert.deepEqual([body.minPrice, body.maxPrice, body.minArea, body.maxArea, body.minRooms, body.maxRooms], [55000000, 85000000, null, 85, 2, 4]);
  assert.equal(body.balcony, true);
  assert.equal(body.elevator, false);
});

test('authentication accepts accessToken and saves no password after verifying account routes', async () => {
  globalThis.localStorage = storage();
  const calls = routes(accountRoutes({ '/api/auth/login': { accessToken: 'verified-token', expiresIn: 43200, user: profile } }));
  const api = await connectApi('https://api.example.hu/api', ' anna@example.hu ', 'sample-password');
  assert.equal(api.mode, 'api');
  assert.equal(api.baseUrl, 'https://api.example.hu');
  assert.deepEqual(JSON.parse(calls[0].body), { email: 'anna@example.hu', password: 'sample-password' });
  const saved = JSON.parse(globalThis.localStorage.getItem(API_CONFIG_KEY));
  assert.deepEqual(saved, { baseUrl: 'https://api.example.hu', token: 'verified-token' });
  assert.equal(getModel().mode, 'api');
  disconnectApi();
  assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY), null);
  assert.notEqual(getModel().mode, 'api');
});

test('authentication verifies the account before publishing its token without fetching historical decisions or ledger',async()=>{
 globalThis.localStorage=storage();const calls=[];
 globalThis.fetch=async(url,options)=>{
  const target=new URL(url);calls.push({target,...options});
  assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY),null,'No unverified credential is published during account verification');
  if(target.pathname==='/api/auth/login')return response({accessToken:'verified-lean-token'});
  if(target.pathname==='/api/me')return response(profile);
  assert.equal(target.pathname,'/api/me/entities','Authentication does not need the private credit ledger');
  assert.equal(target.searchParams.get('includeDecisions'),'false');
  return response({properties:[],searches:[search],active:{kind:'search',id:ids.search},decisions:[],decisionsIncluded:false});
 };
 const api=await connectApi('https://api.example.hu','anna@example.hu','sample-password');
 assert.deepEqual(calls.map(call=>call.target.pathname),['/api/auth/login','/api/me','/api/me/entities']);
 assert.equal(api.userId,ids.user);assert.deepEqual(api.active,{kind:'search',id:ids.search});
 assert.deepEqual(JSON.parse(globalThis.localStorage.getItem(API_CONFIG_KEY)),{baseUrl:'https://api.example.hu',token:'verified-lean-token'});
});

test('failed registration, login and account verification never publish an unverified session',async()=>{
  globalThis.localStorage=storage();
  const registration={firstName:'Anna',phone:'+36301234567'};
  routes({'/api/auth/register':()=>response({message:'Ezzel az e-mail-címmel már létezik fiók.'},409)});
  await assert.rejects(connectApi('https://api.example.hu','existing@example.hu','password123',registration),error=>error.status===409);
  assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY),null);
  routes({'/api/auth/register':()=>response({message:'Bizonytalan szerverhiba'},503)});
  await assert.rejects(connectApi('https://api.example.hu','anna@example.hu','password123',registration),error=>error.status===503);
  assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY),null);
  routes(accountRoutes({'/api/auth/register':{accessToken:'registered-token'},'/api/me':()=>response({message:'Account lookup conflict'},409)}));
  await assert.rejects(connectApi('https://api.example.hu','anna@example.hu','password123',registration),error=>error.status===409);
  assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY),null,'A failed verification must not publish the unverified session');
  routes({'/api/auth/login':()=>response({message:'Login conflict'},409)});
  await assert.rejects(connectApi('https://api.example.hu','anna@example.hu','password123'),error=>error.status===409);
  assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY),null);
});

test('a stale rejected registration cannot invalidate a newer verified session',async()=>{
  globalThis.localStorage=storage();let rejectOld;
  routes(accountRoutes({'/api/auth/register':()=>new Promise(resolve=>{rejectOld=()=>resolve(response({message:'Email already exists'},409));}),'/api/auth/login':{accessToken:'new-session'}}));
  const old=connectApi('https://api.example.hu','old@example.hu','password123',{firstName:'Anna',phone:'+36301234567'});
  await connectApi('https://api.example.hu','anna@example.hu','password123');rejectOld();
  await assert.rejects(old,error=>error.code==='AUTH_ATTEMPT_SUPERSEDED');
  assert.equal(JSON.parse(globalThis.localStorage.getItem(API_CONFIG_KEY)).token,'new-session');
});

test('authentication errors retain their status without publishing failed or uncertain credentials',async()=>{
 const registration={firstName:'Anna',phone:'+36301234567'};
 for(const [register,status] of [[true,400],[true,409],[true,401],[true,429],[true,503],[false,400],[false,401],[false,409],[false,503]]){
  globalThis.localStorage=storage();const endpoint=register?'/api/auth/register':'/api/auth/login';
  routes({[endpoint]:()=>response({message:'Elutasított hitelesítés'},status)});
  await assert.rejects(connectApi('https://api.example.hu','anna@example.hu','password123',register?registration:undefined),error=>error.status===status,`${endpoint}: ${status}`);
  assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY),null);
 }
 for(const status of [400,401,409]){
  globalThis.localStorage=storage();routes(accountRoutes({'/api/auth/register':{accessToken:'registered-token'},'/api/me':()=>response({message:'Account verification failed'},status)}));
  await assert.rejects(connectApi('https://api.example.hu','anna@example.hu','password123',registration),error=>error.status===status,'Account verification must preserve its actual error status');
  assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY),null,'A failed account lookup must not publish the token');
 }
 globalThis.localStorage=storage();globalThis.fetch=async()=>{throw new TypeError('Network interrupted');};
 await assert.rejects(connectApi('https://api.example.hu','anna@example.hu','password123',registration));
 assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY),null,'An uncertain network outcome must not publish credentials');
});

test('invalid login credentials and an expired authenticated session have distinct messages',async()=>{
 globalThis.localStorage=storage();routes({'/api/auth/login':()=>response({message:'Unauthorized'},401)});
 await assert.rejects(connectApi('https://api.example.hu','anna@example.hu','incorrect'),error=>error.status===401&&error.message==='Hibás e-mail-cím vagy jelszó.'&&!/lejárt/.test(error.message));
 routes(accountRoutes({'/api/me':()=>response({message:'Unauthorized'},401)}));
 await assert.rejects(adapter().getState(),error=>error.status===401&&/munkameneted lejárt/.test(error.message)&&!/hibás/i.test(error.message));
});

test('workspace snapshots omit credit history explicitly while balances, ownership and incoming counts remain fresh',async()=>{
 let credits=24,pending=62;
 const calls=routes(accountRoutes({'/api/me':()=>response({...profile,credits,pendingIncomingLikeCount:pending}),
  '/api/me/entities':{properties:[{...property,ownerId:ids.user}],searchRequests:[search],active:{kind:'search',id:ids.search},decisions:[{id:'saved-choice',actorKind:'search',actorId:ids.search,propertyId:ids.property,searchId:ids.search,liked:true,property,search}]}}));
 const api=adapter(),first=await api.getState({includeLedger:false});
 assert.deepEqual(calls.map(call=>call.path).sort(),['/api/me','/api/me/entities']);
 assert.equal(first.credits,24);assert.equal(first.pendingIncomingLikeCount,62);assert.equal(first.ledgerLoaded,false);assert.deepEqual(first.ledger,[]);
 assert.equal(first.decisions.length,1);assert.equal(first.properties[0].ownerId,ids.user);assert.equal(first.searches[0].maxPrice,85,'Private owned search bounds remain hydrated');
 credits=21;pending=59;const second=await api.getState({includeLedger:false});
 assert.equal(second.credits,21);assert.equal(second.pendingIncomingLikeCount,59);assert.equal(calls.length,4,'Omitting unused history never caches the balance or owned profiles');
 const complete=await api.getState();assert.equal(complete.ledgerLoaded,true);assert.equal(complete.ledger.length,1);assert.equal(complete.credits,21);assert.equal(calls.length,7,'The default complete snapshot still requests fresh credit history');
});

test('ordinary workspace snapshots omit historical foreign profiles while explicit saved-interest views retain the full contract',async()=>{
 const calls=[],history={id:'historical-interest',actorKind:'search',actorId:ids.search,propertyId:ids.property,searchRequestId:ids.search,liked:true,property,searchRequest:search};
 globalThis.fetch=async(url)=>{
  const target=new URL(url);calls.push(target);
  if(target.pathname==='/api/me')return response({...profile,pendingIncomingLikeCount:62});
  if(target.pathname==='/api/credits/ledger')return response([]);
  assert.equal(target.pathname,'/api/me/entities');const included=target.searchParams.get('includeDecisions')!=='false';
  return response({properties:[{...property,ownerId:ids.user}],searchRequests:[search],active:{kind:'search',id:ids.search},decisions:included?[history]:[],decisionsIncluded:included});
 };
 const api=adapter(),lean=await api.getState({includeLedger:false,includeDecisions:false});
 assert.equal(calls.length,2);assert.equal(calls.find(item=>item.pathname==='/api/me/entities').search,'?includeDecisions=false');
 assert.equal(lean.decisionsLoaded,false);assert.deepEqual(lean.decisions,[]);assert.equal(lean.properties.length,1);assert.equal(lean.searches.length,1);assert.equal(lean.searches[0].maxPrice,85);assert.equal(lean.pendingIncomingLikeCount,62);
 const complete=await api.getState();assert.equal(calls.length,5);assert.equal(complete.decisionsLoaded,true);assert.equal(complete.decisions.length,1);assert.equal(complete.decisions[0].property.price,72.9);assert.equal(complete.decisions[0].search.maxPrice,85);
 assert.equal(calls.filter(item=>item.pathname==='/api/me/entities').at(-1).search,'','Legacy complete snapshots keep the unmodified endpoint and history semantics');
});

test('sparse workspace state cancels both actual requests without requesting or inventing a ledger',async()=>{
 const api=adapter(),controller=new AbortController(),pending=[];
 globalThis.fetch=(url,options)=>new Promise(resolve=>pending.push({url,options,resolve}));
 const reading=api.getState({signal:controller.signal,includeLedger:false});assert.equal(pending.length,2);
 assert.ok(pending.every(item=>!item.url.endsWith('/credits/ledger')));
 controller.abort();await assert.rejects(reading,error=>error.code==='API_READ_CANCELLED');assert.ok(pending.every(item=>item.options.signal.aborted));assert.equal(api.userId,null);assert.equal(api.active,null);
 pending.forEach(item=>item.resolve(response(item.url.endsWith('/me')?profile:{properties:[],searchRequests:[search]})));
 await Promise.resolve();assert.equal(api.userId,null,'A late cancelled state cannot publish a previous account');
});

test('profile state maps active GUIDs and historical decision snapshots from HUF to UI units', async () => {
  routes(accountRoutes({ '/api/me/entities': { properties: [property], searchRequests: [search], active: { kind: 'search', id: ids.search }, decisions: [{ id: 'decision', actorKind: 'search', actorId: ids.search, propertyId: ids.property, searchRequestId: ids.search, liked: true, property, searchRequest: search }] } }));
  const state = await adapter().getState();
  assert.equal(state.user.id, ids.user);
  assert.equal(state.credits, 24);
  assert.deepEqual(state.active, { kind: 'search', id: ids.search });
  assert.equal(state.properties[0].price, 72.9);
  assert.equal(state.properties[0].locationId, 'district:Budapest:13');
  assert.deepEqual(state.searches[0].locationIds, ['district:Budapest:13']);
  assert.equal(state.searches[0].maxPrice, 85);
  assert.equal(state.decisions[0].property.price, 72.9);
  assert.equal(state.decisions[0].search.minPrice, 55);
  assert.equal(state.decisions[0].searchId, ids.search);
  assert.equal(state.decisions[0].liked, true);
  assert.equal(state.ledger[0].amount, 24);
});

test('feed keeps GUID pairs and resolves matchId to contact and message DTOs after a decision', async () => {
  const calls = routes(accountRoutes({
    '/api/feed': { items: [{ property: { ...property, owner: { email: 'private@example.hu' } }, searchRequest: search, propertyId: ids.property, searchRequestId: ids.search, compatibilityScore: 98, reasons: ['Árkereten belül'], likedYou: true }], sellerLikeCost: 2 },
    '/api/decisions': { matchId: ids.match, charged: 0, credits: 24 },
    '/api/matches': [match]
  }));
  const targets=[],transport=globalThis.fetch;globalThis.fetch=(url,options)=>{targets.push(new URL(url));return transport(url,options);};
  const api = adapter();
  const card = (await api.feed())[0];
  assert.equal(card.price, 72.9);
  assert.equal(card.score, 98);
  assert.equal(card.likedYou, true);
  assert.deepEqual(card.pair, { propertyId: ids.property, searchId: ids.search });
  assert.equal('owner' in card, false);
  assert.equal('email' in card, false);
  const result = await api.decide(card, true);
  assert.deepEqual(JSON.parse(calls.find(call => call.path === '/api/decisions').body), { propertyId: ids.property, searchRequestId: ids.search, liked: true });
  assert.equal(result.charged, 0);
  assert.equal(result.credits, 24);
  assert.equal(result.matchId, ids.match);
  assert.equal(result.match.id, ids.match);
  assert.equal(result.match.partner.email, 'peter@example.hu');
  assert.equal(result.match.messages[0].senderId, 'other');
  assert.equal(result.match.search.id, ids.search);
  const hydration=targets.find(target=>target.pathname==='/api/matches');assert.equal(hydration.searchParams.get('activeOnly'),'true');assert.equal(hydration.searchParams.get('matchId'),ids.match);assert.equal(hydration.searchParams.has('messageMode'),false,'Legacy decision hydration retains full history for the exact authorized thread only');
});

test('direct recommendation bootstrap reads active identity without fetching decision or credit histories',async()=>{
 const calls=[];
 globalThis.fetch=async(url,options)=>{
  const target=new URL(url);calls.push({target,...options});
  if(target.pathname==='/api/me')return response(profile);
  if(target.pathname==='/api/me/entities'){
   assert.equal(target.searchParams.get('includeDecisions'),'false');
   return response({properties:[],searches:[search],active:{kind:'search',id:ids.search},decisions:[],decisionsIncluded:false});
  }
  assert.equal(target.pathname,'/api/feed','Standalone recommendations never need the private credit ledger');
  return response({active:{kind:'search',id:ids.search},items:[{property,searchRequest:search,propertyId:ids.property,searchRequestId:ids.search,compatibilityScore:100,isExact:true}]});
 };
 const api=adapter(),page=await api.recommendations();
 assert.deepEqual(api.active,{kind:'search',id:ids.search});assert.equal(api.userId,ids.user);assert.equal(page.items.length,1);
 assert.equal(calls.length,3);assert.ok(calls.every(call=>call.method==='GET'));
 await api.recommendations();assert.equal(calls.length,4,'The initialized adapter only requests fresh recommendations on the next explicit call');
});

test('authenticated and public autocomplete lookups cancel obsolete transport work without replaying it',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://test.example.hu'};
 const operations=[
  ['locations',true,(api,signal)=>api.findLocations('Deb',12,{kind:'search',signal})],
  ['streets',true,(api,signal)=>api.findStreets('Hatvan','city:Debrecen',12,{signal})],
  ['locations',false,(_api,signal)=>findPublicLocations('Deb',12,{kind:'search',signal})],
  ['streets',false,(_api,signal)=>findPublicStreets('Hatvan','city:Debrecen',12,{signal})]
 ];
 for(const [path,authenticated,lookup]of operations){
  const calls=[],controller=new AbortController(),api=adapter();let finish;
  globalThis.fetch=(url,options)=>{calls.push({url:new URL(url),...options});return new Promise(resolve=>{finish=resolve;});};
  const pending=lookup(api,controller.signal);assert.equal(calls.length,1);assert.equal(calls[0].url.pathname,'/api/'+path);assert.equal(calls[0].method,'GET');
  assert.equal(!!calls[0].headers.Authorization,authenticated,'Public autocomplete never forwards an authenticated credential');
  controller.abort();await assert.rejects(pending,error=>error.code==='API_READ_CANCELLED');assert.equal(calls[0].signal.aborted,true);
  finish(response({items:[]}));await Promise.resolve();assert.equal(calls.length,1,'Retired lookup requests are not retried');
  await assert.rejects(lookup(api,controller.signal),error=>error.code==='API_READ_CANCELLED');assert.equal(calls.length,1,'An already retired query never reaches the network');
 }
});

test('checkout uses numeric credit amount and accepts only a secure redirect URL', async () => {
  const calls = routes({ '/api/credits/checkout': { checkoutUrl: 'https://checkout.stripe.com/c/pay/example' } });
  const api = adapter();
  assert.deepEqual(await api.createCheckout('50'), { checkoutUrl: 'https://checkout.stripe.com/c/pay/example' });
  assert.deepEqual(JSON.parse(calls[0].body), { amount: 50 });
  await assert.rejects(api.createCheckout('5.5'), /pozitív egész/);
  assert.equal(calls.length, 1);
  routes({ '/api/credits/checkout': { checkoutUrl: 'javascript:alert(1)' } });
  await assert.rejects(api.createCheckout(50), /HTTPS/);
});

test('expired-session and network failures surface while preserving configured API mode', async () => {
  globalThis.localStorage = storage();
  globalThis.localStorage.setItem(API_CONFIG_KEY, JSON.stringify({ baseUrl: 'https://api.example.hu', token: 'expired' }));
  routes({ '/api/me': () => response({ message: 'Expired' }, 401), '/api/me/entities': {}, '/api/credits/ledger': [] });
  await assert.rejects(getModel().getState(), /munkameneted lejárt/);
  assert.equal(getModel().mode, 'api');
  globalThis.fetch = async () => { throw new TypeError('Network error'); };
  await assert.rejects(getModel().getState(), /API nem érhető el/);
  assert.equal(getModel().mode, 'api');
  assert.ok(globalThis.localStorage.getItem(API_CONFIG_KEY));
});

test('a failed connection check never replaces a previously working saved connection', async () => {
  globalThis.localStorage = storage();
  const original = JSON.stringify({ baseUrl: 'https://old.example.hu', token: 'old-token' });
  globalThis.localStorage.setItem(API_CONFIG_KEY, original);
  routes(accountRoutes({ '/api/auth/login': { accessToken: 'new-token' }, '/api/me': () => response({ message: 'Unavailable' }, 503) }));
  await assert.rejects(connectApi('https://api.example.hu', 'anna@example.hu', 'sample-password'), /Unavailable/);
  assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY), original);
});

test('mixed canonical locations and blank optional limits round-trip without changing their meaning', async () => {
  const calls = routes({ '/api/searches': options => response({ id: ids.search, ...JSON.parse(options.body) }, 201) });
  const selected = ['district:Budapest:5', 'district:Budapest:9', 'city:Solymár', 'city:Pilisvörösvár'];
  const result = await adapter().saveEntity('search', { title: 'Több helyen keresek', locationIds: selected, city: 'Szeged', type: 'Ház', minPrice: '', maxPrice: '99.9', minArea: '60', maxArea: null, minRooms: '2', maxRooms: '' });
  const body = JSON.parse(calls[0].body);
  assert.deepEqual(body.locationIds, selected);
  assert.deepEqual(body.districts, ['V.', 'IX.']);
  assert.equal(body.city, 'Budapest');
  assert.deepEqual([body.minPrice, body.maxPrice, body.maxArea, body.maxRooms], [null, 99900000, null, null]);
  assert.deepEqual(result.locationIds, selected);
  assert.deepEqual(result.locations.map(location => location.label), ['Budapest V. kerület', 'Budapest IX. kerület', 'Solymár', 'Pilisvörösvár']);
  assert.deepEqual([result.minPrice, result.maxPrice, result.maxArea, result.maxRooms], [null, 99.9, null, null]);
  const towns = ['city:Debrecen', 'city:Hajdúszoboszló', 'city:Hajdúsámson'];
  const townResult = await adapter().saveEntity('search', { title: 'Hajdúsági otthon', locationIds: towns, maxPrice: 80 });
  assert.deepEqual(townResult.locationIds, towns);
  assert.deepEqual(townResult.districts, []);
});

test('unknown and unselected canonical locations cannot be posted, even alongside valid legacy fields', async () => {
  const calls = routes({});
  const data = { title: 'Hibás választás', city: 'Budapest', price: 70, area: 60, rooms: 3 };
  for (const locationId of ['', 'city:Nemlétező']) await assert.rejects(adapter().saveEntity('property', {...exactAddress,  ...data, locationId }), /találati listából/);
  for (const locationIds of [[], ['city:Nemlétező'], ['city:Debrecen', 'city:Nemlétező']]) await assert.rejects(adapter().saveEntity('search', { ...data, locationIds }), /találati listából/);
  await assert.rejects(adapter().saveEntity('search', { title: 'Nincs kiválasztva' }), /találati listából/);
  assert.equal(calls.length, 0);
});

test('house plot area is required on save and is cleared for apartments', async () => {
  const calls = routes({ '/api/properties': options => response({ id: ids.property, ...JSON.parse(options.body) }, 201) });
  const data = { title: 'Kertes ház', locationId: 'city:Solymár', type: 'Ház', price: '105.5', area: '115', rooms: '4', lotArea: '720.5' };
  const house = await adapter().saveEntity('property', {...exactAddress,...data});
  assert.equal(JSON.parse(calls[0].body).lotArea, 720.5);
  assert.equal(house.lotArea, 720.5);
  assert.equal(house.locationId, 'city:Solymár');
  for (const lotArea of ['',null,undefined]) await assert.rejects(adapter().saveEntity('property', {...exactAddress,  ...data, lotArea }), /telekméret/);
  const apartment = await adapter().saveEntity('property', {...exactAddress,  ...data, type: 'Lakás' });
  assert.equal(apartment.lotArea, null);
  await assert.rejects(adapter().saveEntity('property', {...exactAddress,  ...data, lotArea: 0 }), /telekméret/);
  await assert.rejects(adapter().saveEntity('property', {...exactAddress,  ...data, lotArea: 'hibás' }), /érvényes szám/);
  assert.equal(calls.length, 2);
});

test('canonical location DTO objects work when reading an API response without legacy fields', async () => {
  routes(accountRoutes({ '/api/me/entities': { properties: [{ ...property, city: undefined, district: undefined, location: { id: 'district:Budapest:9' } }], searchRequests: [{ ...search, city: undefined, districts: undefined, locations: [{ id: 'city:Debrecen' }, { id: 'city:Hajdúszoboszló' }], minPrice: null, maxArea: null, maxRooms: null }] } }));
  const state = await adapter().getState();
  assert.equal(state.properties[0].locationId, 'district:Budapest:9');
  assert.equal(state.properties[0].city, 'Budapest');
  assert.deepEqual(state.searches[0].locationIds, ['city:Debrecen', 'city:Hajdúszoboszló']);
  assert.deepEqual([state.searches[0].minPrice, state.searches[0].maxArea, state.searches[0].maxRooms], [null, null, null]);
});

function hostedSession(){
  globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};
  globalThis.location={origin:'https://test.example.hu'};
  globalThis.localStorage=storage();
}

test('hosted runtime starts unauthenticated without falling back to browser demo data',()=>{
  hostedSession();let calls=0;globalThis.fetch=async()=>{calls++;throw new Error('Guest must not fetch before login');};
  assert.equal(hostedMode(),true);assert.equal(deploymentEnvironment(),'test');
  assert.equal(getModel(),null);assert.equal(disconnectApi(),null);assert.equal(calls,0);
});

test('hosted sessions cannot send a saved bearer token to another origin',()=>{
  hostedSession();
  globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({baseUrl:'https://foreign.example.hu',token:'foreign-token'}));
  assert.equal(getModel(),null);
  globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({baseUrl:'https://test.example.hu',token:'own-token'}));
  assert.equal(getModel().baseUrl,'https://test.example.hu');assert.equal(getModel().token,'own-token');
});

test('hosted login rejects a different API address before sending credentials',async()=>{
  hostedSession();const calls=routes({});
  await assert.rejects(connectApi('https://foreign.example.hu','anna@example.hu','password1234'),/saját webcímén/);
  assert.equal(calls.length,0);assert.equal(globalThis.localStorage.getItem(API_CONFIG_KEY),null);
});

test('hosted registration and logout use a verified same-origin API session',async()=>{
  hostedSession();
  const calls=routes(accountRoutes({'/api/auth/register':{accessToken:'new-user-token'}}));
  const api=await connectApi(globalThis.location.origin,'anna@example.hu','password1234',{name:'Teszt Anna',phone:' +36 30 555 0199 '});
  assert.equal(api.baseUrl,globalThis.location.origin);assert.equal(api.mode,'api');
  assert.deepEqual(JSON.parse(calls[0].body),{firstName:'Anna',lastName:'Teszt',phone:'+36305550199',accountType:'private',email:'anna@example.hu',password:'password1234'});
  const saved=JSON.parse(globalThis.localStorage.getItem(API_CONFIG_KEY));
  assert.deepEqual(saved,{baseUrl:'https://test.example.hu',token:'new-user-token'});
  assert.equal(getModel().mode,'api');assert.equal(disconnectApi(),null);assert.equal(getModel(),null);
});

test('hosted API errors preserve HTTP status for login expiry and never downgrade to demo',async()=>{
  hostedSession();globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({baseUrl:globalThis.location.origin,token:'expired'}));
  routes(accountRoutes({'/api/me':()=>response({message:'Expired'},401)}));
  await assert.rejects(getModel().getState(),error=>error.status===401&&/lejárt/.test(error.message));
  assert.equal(getModel().mode,'api');
  routes(accountRoutes({'/api/me':()=>response({message:'Unavailable'},503)}));
  await assert.rejects(getModel().getState(),error=>error.status===503&&error.message==='Unavailable');
  assert.equal(getModel().mode,'api');
});

test('a new authenticated account without an active entity has an empty feed',async()=>{
  const calls=routes(accountRoutes({'/api/me/entities':{properties:[],searchRequests:[],active:{kind:'search',id:null}}}));
  const api=adapter();assert.deepEqual(await api.feed(),[]);
  assert.equal(calls.some(call=>call.path==='/api/feed'),false);
});

test('all optional seller details round-trip through DTOs preserving null, false, ground floor and modern or legacy text',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201)});
 const result=await adapter().saveEntity('property',{...exactAddress,title:'Részletes lakás',locationId:'district:Budapest:13',type:'Lakás',price:78,area:68,rooms:3,condition:'Jó állapotú',building:'Tégla',constructionAge:'10–30 év közötti',view:'Kertre néző',ceilingHeight:'3 m feletti',floor:'0',heatingType:'Hőszivattyú',secondaryHeatingType:'Klíma',insulated:'false',energyRating:'BB',airConditioning:'true',solarPanels:null,parkingType:'Udvari beálló'});
 const body=JSON.parse(calls[0].body);
 assert.deepEqual([body.condition,body.building,body.floor],['Jó','Tégla',0]);
 assert.deepEqual([body.insulated,body.airConditioning,body.solarPanels],[false,true,null]);
 for(const field of ['condition','building','constructionYear','constructionYearExact','view','ceilingHeight','floor','heatingType','insulated','energyRating','airConditioning','solarPanels','parkingType'])assert.deepEqual(result[field],body[field],field);
 assert.equal(body.constructionAge,null);assert.equal(body.constructionYear,new Date().getUTCFullYear()-20);assert.equal(result.constructionAge,'10–30 év közötti');
 const blank=await adapter().saveEntity('property',{...exactAddress,title:'Ismeretlen részletek',locationId:'city:Debrecen',type:'Lakás',price:40,area:50,rooms:2,insulated:'',airConditioning:'',solarPanels:''});
 assert.deepEqual([blank.condition,blank.building,blank.floor,blank.insulated,blank.airConditioning,blank.solarPanels],['Jó','',1,null,null,null]);
});

test('multiselect search attributes serialize as deduplicated arrays and can all be cleared',async()=>{
 const calls=routes({'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)});
 const result=await adapter().saveEntity('search',{title:'Szűrt keresés',locationIds:['city:Budapest'],conditions:['Jó','Felújított','Jó'],buildings:['Panel','Tégla'],constructionAges:['10 évnél fiatalabb','10–30 év közötti'],views:['Kertre néző','Panorámás'],ceilingHeight:'3 m alatti',floors:['-1','0','11']});
 const body=JSON.parse(calls[0].body);
 assert.deepEqual(body.conditions,['Jó','Új/felújított']);assert.deepEqual(body.buildings,['Panel','Tégla']);assert.deepEqual(body.floors,[-1,0,8]);
 for(const field of ['conditions','buildings','constructionAges','views','ceilingHeight','floors'])assert.deepEqual(result[field],body[field],field);
 const cleared=await adapter().saveEntity('search',{...result,conditions:[],buildings:[],constructionAges:[],views:[],ceilingHeight:'',floors:[]});
 assert.deepEqual([cleared.conditions,cleared.buildings,cleared.constructionAges,cleared.views,cleared.floors],[[],[],[],[],[]]);assert.equal(cleared.ceilingHeight,'');
});

test('invalid enums and missing required facts reject before sending while valid conditions retain unrelated legacy wall labels',async()=>{
 const calls=routes({['/api/properties/'+ids.property]:options=>response({id:ids.property,...JSON.parse(options.body)})});
 const base={title:'Meglévő lakás',locationId:'city:Budapest',price:50,area:60,rooms:3};
 await assert.rejects(adapter().saveEntity('property',{...exactAddress,...base,view:'Ismeretlen'}),/Érvénytelen/);
 await assert.rejects(adapter().saveEntity('property',{...exactAddress,...base,condition:'Ismeretlen'}),/Érvénytelen/);
 await assert.rejects(adapter().saveEntity('property',{...exactAddress,...base,insulated:'talán'}),/igen, nem/);
 await assert.rejects(adapter().saveEntity('search',{title:'Hibás keresés',locationIds:['city:Budapest'],conditions:'Jó'}),/listaként/);
 await assert.rejects(adapter().saveEntity('search',{title:'Hibás keresés',locationIds:['city:Budapest'],floors:[12]}),/Érvénytelen/);
 assert.equal(calls.length,0);
 await assert.rejects(adapter().saveEntity('property',{...exactAddress,...base,condition:'Régi egyedi állapot',building:'Régi egyedi szerkezet'},ids.property),/Érvénytelen/);
 const updated=await adapter().saveEntity('property',{...exactAddress,...base,condition:'Jó',building:'Régi egyedi szerkezet'},ids.property);
 assert.equal(updated.condition,'Jó');assert.equal(updated.building,'Régi egyedi szerkezet');assert.equal(calls.length,1);
});


test('area searches post stable compact IDs and retain counted labels on API reads',async()=>{
 const selected=['area:Budapest','area:Debrecen','district:Budapest:5','city:Szeged'];
 const calls=routes({'/api/searches':options=>response({...search,...JSON.parse(options.body),id:ids.search},201)});
 const saved=await adapter().saveEntity('search',{title:'Nagyvárosok és környékük',locationIds:selected,maxPrice:100});
 const body=JSON.parse(calls[0].body);assert.deepEqual(body.locationIds,selected);assert.equal(body.locationIds.length,4);
 assert.deepEqual(saved.locationIds,selected);assert.equal(saved.locations[0].kind,'area');assert.equal(saved.locations[0].settlementCount,81);
 assert.equal(saved.locations[1].settlementCount,13);assert.match(saved.locations[1].label,/Debrecen és környéke \(13 település\)/);
});

test('the API adapter rejects area property locations and selections above the shared location limit before a request',async()=>{
 const calls=routes({});const api=adapter();const data={title:'Lakás pontos településsel',locationId:'area:Budapest',city:'Budapest',price:60,area:60,rooms:3};
 await assert.rejects(api.saveEntity('property',{...exactAddress,...data}),/találati listából/);
 const towns=locations.filter(value=>value.kind==='city').slice(0,MAX_SEARCH_LOCATIONS).map(value=>value.id);
 await assert.rejects(api.saveEntity('search',{title:'Túl sok hely',locationIds:['area:Budapest',...towns]}),/találati listából/);
 assert.equal(calls.length,0);
});

test('a property response with an invalid area ID does not become an exact town location',async()=>{
 routes(accountRoutes({'/api/me/entities':{properties:[{...property,locationId:'area:Budapest',city:'Budapest'}],searchRequests:[{...search,locationIds:['area:Budapest']}],active:{kind:'search',id:ids.search}}}));
 const state=await adapter().getState();assert.equal(state.properties[0].location,null);assert.equal(state.properties[0].locationId,'area:Budapest');
 assert.equal(state.searches[0].locations[0].kind,'area');assert.equal(state.searches[0].locations[0].settlementCount,81);
});

test('new seller details use typed arrays and explicit room composition throughout API round trips',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201)});
 const saved=await adapter().saveEntity('property',{...exactAddress,title:'Fél szobás lakás',locationId:'city:Debrecen',type:'Lakás',price:'65.5',area:'80',wholeRooms:'2',halfRooms:'3',heatingType:'Gázkazán',secondaryHeatingType:'Kandalló',parkingTypes:['Garázs','Udvari beálló','Garázs']});
 const body=JSON.parse(calls[0].body);
 assert.deepEqual([body.wholeRooms,body.halfRooms,body.rooms],[2,3,3.5]);
 assert.deepEqual([saved.wholeRooms,saved.halfRooms,saved.rooms],[2,3,3.5]);
 assert.deepEqual(body.parkingTypes,['Garázs','Udvari beálló']);assert.deepEqual(saved.parkingTypes,body.parkingTypes);
 for(const value of [body,saved])for(const field of ['secondaryHeatingType','sharedGarden'])assert.equal(Object.hasOwn(value,field),false,field);
 const legacy=await adapter().saveEntity('property',{...exactAddress,title:'Régi API adat',locationId:'city:Debrecen',price:55,area:50,rooms:3.2});
 const legacyBody=JSON.parse(calls[1].body);
 assert.deepEqual([legacyBody.rooms,legacyBody.wholeRooms,legacyBody.halfRooms],[3.2,null,null]);
 assert.deepEqual([legacy.rooms,legacy.wholeRooms,legacy.halfRooms],[3.2,null,null]);
});

test('legacy-only API updates leave explicit composition to the server and allow unchanged public legacy descriptions',async()=>{
 const calls=routes({['/api/properties/'+ids.property]:options=>response({id:ids.property,...JSON.parse(options.body)})});
 const updated=await adapter().saveEntity('property',{...exactAddress,title:'Változatlan részletek',locationId:'city:Debrecen',price:55,area:50,rooms:3.5,heatingType:'Hőszivattyú és padlófűtés',parkingType:'Régi garázs, kapubeállóval'},ids.property);
 const body=JSON.parse(calls[0].body);
 assert.deepEqual([body.wholeRooms,body.halfRooms],[null,null],'do not invent a different breakdown for old-client updates');
 assert.equal(updated.heatingType,'Hőszivattyú és padlófűtés');assert.deepEqual(updated.parkingTypes,['Régi garázs, kapubeállóval']);
});

test('invalid counts, negative numeric values and newly introduced heating or parking choices do not reach the API',async()=>{
 const calls=routes({}),api=adapter(),base={title:'Érvényes lakás',locationId:'city:Debrecen',price:55,area:50,wholeRooms:2,halfRooms:1};
 for(const changes of [{price:-1},{area:-1},{wholeRooms:-1},{halfRooms:-1},{halfRooms:1.5},{wholeRooms:0,halfRooms:0},{rooms:4},{rooms:-1},{heatingType:'Új egyedi fűtés'},{parkingTypes:['Ismeretlen']},{parkingTypes:['Garázs',null]}])await assert.rejects(api.saveEntity('property',{...exactAddress,...base,...changes}));
 for(const key of ['minPrice','maxPrice','minArea','maxArea','minRooms','maxRooms'])await assert.rejects(api.saveEntity('search',{title:'Hibás keresés',locationIds:['city:Debrecen'],[key]:-1}));
 await assert.rejects(api.saveEntity('search',{title:'Hibás fűtés',locationIds:['city:Debrecen'],heatingTypes:['Ismeretlen']}));
 assert.equal(calls.length,0);
});

test('house API saves remove hidden controls while search heating remains an optional multi-selection',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201),'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)});
 const house=await adapter().saveEntity('property',{...exactAddress,title:'Kertes ház',locationId:'city:Solymár',type:'Ház',price:95,area:110,wholeRooms:4,halfRooms:0,lotArea:700,floor:'invalid',balcony:true,elevator:true});
 assert.deepEqual([house.floor,house.balcony,house.elevator],[null,null,false]);
 const saved=await adapter().saveEntity('search',{title:'Házat keresünk',locationIds:['city:Solymár'],type:'Ház',floors:[3],balcony:true,elevator:true,heatingTypes:['Gázkazán','Klíma','Gázkazán'],minRooms:3,maxRooms:5});
 assert.deepEqual([saved.floors,saved.balcony,saved.elevator],[[],false,false]);
 assert.deepEqual(saved.heatingTypes,['Gázkazán / cirkó','Fűtő klíma']);
 assert.deepEqual([saved.minRooms,saved.maxRooms],[3,5]);
 const body=JSON.parse(calls[1].body);assert.deepEqual(body.heatingTypes,saved.heatingTypes);
});

test('search API writes reject fractional or zero room bounds but frozen creation receipts retain their original payload',async()=>{
 const calls=routes({'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)}),api=adapter();
 const base={title:'Egész szobás keresés',locationIds:['city:Debrecen'],type:'Lakás'};
 for(const change of [{minRooms:0},{maxRooms:0},{minRooms:2.5},{maxRooms:.5}])await assert.rejects(api.saveEntity('search',{...base,...change}),/pozitív egész/);
 assert.equal(calls.length,0,'Ordinary invalid writes must stop before transport');
 const creationRequestId='1252f520-aefe-4a9c-b1b6-932ef64fe38a';
 await api.saveEntity('search',{...base,minRooms:2.5,maxRooms:4.5},undefined,{creationRequestId});
 const payload=JSON.parse(calls[0].body);assert.deepEqual([payload.minRooms,payload.maxRooms],[2.5,4.5]);assert.equal(payload.creationRequestId,creationRequestId);
 routes({'/api/searches':()=>response({message:'A szobaszám pozitív egész szám legyen.'},400)});
 await assert.rejects(api.saveEntity('search',{...base,minRooms:2.5},undefined,{creationRequestId}),error=>error.status===400,'A genuinely new keyed request still receives authoritative server validation');
});

test('agent declarations register explicitly while invalid choices never send credentials',async()=>{
 globalThis.localStorage=storage();
 const calls=routes(accountRoutes({'/api/auth/register':{accessToken:'registered-agent-token'},'/api/me':{...profile,accountType:'agent'}}));
 const api=await connectApi('https://api.example.hu','agent@example.hu','password1234',{name:'Közvetítő Anna',phone:'+36 30 555 0199',accountType:'agent'});
 assert.equal(JSON.parse(calls[0].body).accountType,'agent');assert.equal((await api.getState()).user.accountType,'agent');assert.equal((await api.getState()).likeCost,1);
 const before=calls.length;for(const accountType of ['',false,'unknown'])await assert.rejects(connectApi('https://api.example.hu','agent@example.hu','password1234',{name:'Közvetítő Anna',accountType}),/fióktípust/);
 assert.equal(calls.length,before);
});

test('API owner metadata persists through own lists, public feeds, history and matches without using the viewer account type',async()=>{
 const agentProperty={...property,ownerAccountType:'agent',ownerFirstName:'Péter'},privateSearch={...search,ownerAccountType:'private',ownerFirstName:'Anna'};
 routes(accountRoutes({'/api/me':{...profile,accountType:'agent'},'/api/me/entities':{properties:[agentProperty],searchRequests:[privateSearch],reportedOwnerIds:['other','other'],active:{kind:'search',id:ids.search},decisions:[{id:'choice',actorId:ids.search,actorKind:'search',propertyId:ids.property,searchRequestId:ids.search,property:agentProperty,searchRequest:privateSearch}]},'/api/feed':{likeCost:1,items:[{property:agentProperty,searchRequest:privateSearch}]},'/api/matches':[{...match,property:agentProperty,searchRequest:privateSearch,contact:{...match.contact,accountType:'agent'}}]}));
 const api=adapter(),state=await api.getState();assert.equal(state.user.accountType,'agent');assert.equal(state.likeCost,1);assert.deepEqual(state.reportedOwnerIds,['other']);
 assert.equal(state.properties[0].ownerAccountType,'agent');assert.equal(state.searches[0].ownerAccountType,'private');assert.equal(state.decisions[0].property.ownerAccountType,'agent');assert.equal(state.decisions[0].search.ownerAccountType,'private');
 const card=(await api.feed())[0];assert.equal(card.ownerAccountType,'agent');assert.equal(card.ownerFirstName,'Péter');assert.equal(state.searches[0].ownerFirstName,'Anna');assert.equal(state.decisions[0].property.ownerFirstName,'Péter');assert.equal('email' in card,false);assert.equal('phone' in card,false);
 const result=(await api.matches())[0];assert.equal(result.partner.accountType,'agent');assert.equal(result.property.ownerAccountType,'agent');assert.equal(result.search.ownerAccountType,'private');assert.equal(result.property.ownerFirstName,'Péter');
});

test('legacy API responses retain private/free defaults and no-active accounts have no like cost',async()=>{
 routes(accountRoutes());let state=await adapter().getState();assert.equal(state.user.accountType,'private');assert.equal(state.likeCost,0);assert.deepEqual(state.reportedOwnerIds,[]);
 routes(accountRoutes({'/api/me':{...profile,accountType:'agent',activeKind:null,activeEntityId:null},'/api/me/entities':{properties:[],searchRequests:[],active:null}}));state=await adapter().getState();assert.equal(state.likeCost,0);
 routes(accountRoutes({'/api/me':{...profile,accountType:'agent'},'/api/me/entities':{properties:[property],searchRequests:[],active:{kind:'property',id:ids.property}}}));state=await adapter().getState();assert.equal(state.likeCost,2);assert.equal(state.properties[0].ownerAccountType,'private','a viewer declaration cannot label another owner');
});

test('report requests use source entities only and preserve idempotent acknowledgements and retryable API failures',async()=>{
 const receipt={id:'receipt',reported:true,reportedOwnerId:'other',alreadyReported:false};let sent=0;
 const calls=routes({'/api/reports':options=>{sent++;return response({...receipt,alreadyReported:sent>1},sent===1?201:200);}}),api=adapter();
 assert.deepEqual(await api.reportAccount('property',ids.property),receipt);assert.deepEqual(JSON.parse(calls[0].body),{entityKind:'property',entityId:ids.property,reason:'suspected_agent'});
 assert.equal((await api.reportAccount('search',ids.search)).alreadyReported,true);assert.equal('createdAt' in receipt,false);
 const before=calls.length;for(const [kind,id] of [['user','other'],['property',''],['search',null]])await assert.rejects(api.reportAccount(kind,id),/jelentési profil/);assert.equal(calls.length,before);
 routes({'/api/reports':()=>response({message:'Átmeneti hiba'},503)});await assert.rejects(api.reportAccount('property',ids.property),error=>error.status===503&&error.message==='Átmeneti hiba');
});

test('public listing reports send only a validated opaque key and selected reason',async()=>{
 const propertyKey='property-'+'a'.repeat(64),searchKey='search-'+'b'.repeat(64),receipt={id:'listing-report',reported:true,reportedOwnerId:'other',alreadyReported:false};
 const calls=routes({['/api/listings/property/'+propertyKey+'/reports']:()=>response(receipt,201),['/api/listings/search/'+searchKey+'/reports']:()=>response({...receipt,alreadyReported:true},200)}),api=adapter();
 assert.deepEqual(await api.reportListing('property',propertyKey,'misleading_content'),receipt);assert.deepEqual(JSON.parse(calls[0].body),{reason:'misleading_content'});assert.equal(calls[0].method,'POST');
 assert.equal((await api.reportListing('search',searchKey,'no_longer_current')).alreadyReported,true);
 const before=calls.length;for(const [kind,key]of [['user',propertyKey],['search',propertyKey],['property','unknown'],['property','property-'+('x'.repeat(64))],['property',null]])await assert.rejects(api.reportListing(kind,key,'other_violation'),/jelentési hirdetés/);
 await assert.rejects(api.reportListing('property',propertyKey,'invalid_reason'),/jelentési ok/);assert.equal(calls.length,before);
 routes({['/api/listings/property/'+propertyKey+'/reports']:()=>response({message:'Átmeneti jelentési hiba'},503)});await assert.rejects(api.reportListing('property',propertyKey,'other_violation'),error=>error.status===503);
});

test('owner declarations cannot be set through property or search save payloads or profile updates',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201),'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201),'/api/me':options=>response({...profile,...JSON.parse(options.body)})});
 const api=adapter();await api.saveEntity('property',{...exactAddress,title:'Saját ingatlan',locationId:'city:Debrecen',price:50,area:50,rooms:2,ownerAccountType:'agent'});
 await api.saveEntity('search',{title:'Saját keresés',locationIds:['city:Debrecen'],ownerAccountType:'agent'});await api.updateProfile({name:'Nagy Anna',email:'anna@example.hu',phone:'+36 30 555 0199',accountType:'agent'});
 for(const call of calls){const body=JSON.parse(call.body);assert.equal('ownerAccountType' in body,false);assert.equal('accountType' in body,false);}
});

test('report reasons and contextual summaries round-trip without exposing audit timestamps',async()=>{
 const calls=routes(accountRoutes({'/api/me/entities':{properties:[],searchRequests:[search],active:{kind:'search',id:ids.search},reportedOwnerIds:['other'],reportedEntities:[{entityKind:'property',entityId:ids.property,reason:'misleading_content',createdAt:'PRIVATE-TIME',reporterId:'PRIVATE-REPORTER'},{entityKind:'property',entityId:ids.property,reason:'misleading_content'},{entityKind:'user',entityId:'other',reason:'other_violation'}]},'/api/reports':options=>response({id:'receipt',reported:true,reportedOwnerId:'other',alreadyReported:false},201)}));
 const api=adapter(),state=await api.getState();assert.deepEqual(state.reportedEntities,[{entityKind:'property',entityId:ids.property,reason:'misleading_content'}]);assert.equal(JSON.stringify(state).includes('PRIVATE-TIME'),false);assert.equal(JSON.stringify(state).includes('PRIVATE-REPORTER'),false);
 await api.reportAccount('property',ids.property,'misleading_content');assert.deepEqual(JSON.parse(calls.at(-1).body),{entityKind:'property',entityId:ids.property,reason:'misleading_content'});
 await api.reportAccount('search',ids.search,'other_violation');assert.equal(JSON.parse(calls.at(-1).body).reason,'other_violation');const before=calls.length;
 for(const reason of ['',false,'unknown'])await assert.rejects(api.reportAccount('property',ids.property,reason),/jelentési ok/);assert.equal(calls.length,before);
});

test('incoming API pages preserve server-active context and handled status while exposing only public candidate fields',async()=>{
 const incoming={active:{kind:'search',id:ids.search},total:3,offset:1,limit:2,hasMore:false,likeCost:1,items:[{property:{...property,ownerAccountType:'agent',address:'Private street',email:'hidden@example.test',phone:'+36 30 0000000'},searchRequest:search,propertyId:ids.property,searchRequestId:ids.search,likedAt:'2026-11-07T12:00:00Z',likedYou:true,myDecision:'passed',matchId:null,compatible:false,compatibilityScore:95,reasons:['Megfelelő méret']},{property,searchRequest:search,propertyId:ids.property,searchRequestId:ids.search,likedAt:'2026-11-06T12:00:00Z',myDecision:'liked',matchId:ids.match,compatible:true}]};
 let requested;routes({'/api/incoming-likes':options=>{requested=options;return response(incoming);}});const api=adapter();api.active={kind:'property',id:'stale-active'};
 const page=await api.incomingLikes({offset:1,limit:2});assert.deepEqual(page.active,{kind:'search',id:ids.search});assert.deepEqual([page.total,page.offset,page.limit,page.hasMore,page.likeCost],[3,1,2,false,1]);assert.equal(page.items.length,2);
 const item=page.items[0];assert.equal(item.kind,'property');assert.deepEqual(item.pair,{propertyId:ids.property,searchId:ids.search});assert.equal(item.address,'');assert.equal(item.ownerAccountType,'agent');assert.equal(item.myDecision,'passed');assert.equal(item.compatible,false);assert.equal(item.likedAt,incoming.items[0].likedAt);assert.equal('phone' in item,false);assert.equal('email' in item,false);assert.equal('contact' in item,false);assert.equal(page.items[1].matchId,ids.match);assert.equal(page.items[1].myDecision,'liked');assert.equal(requested.method,'GET');
 const before=JSON.stringify(page);item.title='Tampered';assert.equal(JSON.stringify(incoming).includes('Tampered'),false);assert.ok(before.includes('Újlipótvárosi lakás'));
});

test('incoming pagination uses encoded query parameters, validates before requests and retains empty active state',async()=>{
 const calls=[];globalThis.fetch=async(url,options)=>{calls.push({url,options});return response({active:null,items:[],total:0,offset:10,limit:5,hasMore:false,likeCost:0});};
 const api=adapter();assert.deepEqual(await api.incomingLikes({offset:10,limit:5}),{active:null,items:[],total:0,offset:10,limit:5,hasMore:false,likeCost:0});const url=new URL(calls[0].url);assert.equal(url.pathname,'/api/incoming-likes');assert.equal(url.searchParams.get('offset'),'10');assert.equal(url.searchParams.get('limit'),'5');
 for(const options of [{offset:-1},{offset:1000001},{offset:'1'},{limit:0},{limit:101}])await assert.rejects(api.incomingLikes(options),/lapozási/);assert.equal(calls.length,1);
});
test('incoming cursor reads round-trip stable page metadata and expiry without exposing sender receipt internals',async()=>{
 const snapshotAt='2026-12-13T10:00:00.000Z',expiresAt='2026-12-12T10:00:00.000Z',cursor='opaque +/&?=next',calls=routes({'/api/incoming-likes':{active:{kind:'search',id:ids.search},items:[{...match,propertyId:ids.property,searchRequestId:ids.search,incomingDecisionId:ids.match,incomingSeenAt:null,expiresAt,isExpired:true,recipientSeenAt:'PRIVATE-SEEN',ownerPhone:'PRIVATE-PHONE'}],total:71,hasMore:true,nextCursor:cursor,snapshotAt,offset:0,limit:50}}),api=adapter();
 const urls=[],routed=globalThis.fetch;globalThis.fetch=(url,options)=>{urls.push(new URL(url));return routed(url,options);};
 const first=await api.incomingLikes();assert.equal(first.nextCursor,cursor);assert.equal(first.snapshotAt,snapshotAt);assert.equal(first.items[0].expiresAt,expiresAt);assert.equal(first.items[0].isExpired,true);assert.doesNotMatch(JSON.stringify(first),/PRIVATE|recipientSeenAt/);await api.incomingLikes({cursor:first.nextCursor});const url=urls[1];assert.equal(url.searchParams.get('cursor'),cursor);assert.equal(url.searchParams.get('limit'),'50');assert.equal(calls[1].method,'GET');const before=calls.length;for(const value of ['',false,1,{},'x'.repeat(4097),'line\nfeed'])await assert.rejects(api.incomingLikes({cursor:value}),/kurzor/);assert.equal(calls.length,before);
 const controller=new AbortController();controller.abort();await assert.rejects(api.incomingLikes({signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(calls.length,before);
});
test('outgoing API pages retain sent dates and reply states without incoming acknowledgements or private fields',async()=>{
 const sentAt='2026-12-20T10:00:00.000Z',expiresAt='2027-01-03T10:00:00.000Z',cursor='sent +/&?=next',snapshotAt='2026-12-20T11:00:00.000Z';
 const calls=[],payload={active:{kind:'search',id:ids.search},total:3,offset:0,limit:50,hasMore:true,nextCursor:cursor,snapshotAt,items:[null,'liked','passed'].map((replyDecision,index)=>({property:{...property,email:'PRIVATE',phone:'PRIVATE',latitude:'PRIVATE',longitude:'PRIVATE'},searchRequest:search,propertyId:ids.property,searchRequestId:ids.search,outgoingDecisionId:'sent-'+index,sentAt,likedAt:sentAt,expiresAt,isExpired:false,charged:index,refundedAt:index===2?expiresAt:null,replyDecision,matchId:replyDecision==='liked'?ids.match:null,compatibilityScore:91,likedYou:true,contact:{email:'PRIVATE'},recipientSeenAt:index===0?sentAt:'PRIVATE',rejectedAt:index===2?expiresAt:null,status:index===2?'rejected':'pending'}))};
 globalThis.fetch=async(url,options)=>{calls.push({url:new URL(url),...options});return response(payload);};
 const api=adapter();api.active={kind:'property',id:'stale-active'};const page=await api.outgoingRequests();
 assert.deepEqual(page.active,{kind:'search',id:ids.search});assert.equal(page.nextCursor,cursor);assert.equal(page.snapshotAt,snapshotAt);assert.equal(page.hasMore,true);assert.equal(page.total,3);
 assert.deepEqual(page.items.map(row=>row.replyDecision),[null,'liked','passed']);assert.equal(page.items[1].matchId,ids.match);
 for(const [index,row] of page.items.entries()){assert.equal(row.kind,'property');assert.equal(row.sentAt,sentAt);assert.equal(row.likedAt,sentAt);assert.equal(row.expiresAt,expiresAt);assert.equal(row.outgoingDecisionId,'sent-'+index);assert.equal(row.myDecision,'liked');assert.equal(row.likedYou,false);assert.equal(row.charged,index);assert.equal(row.refundedAt,index===2?expiresAt:null);}
 assert.equal(page.items[0].recipientSeenAt,sentAt);assert.equal(page.items[1].recipientSeenAt,null);assert.equal(page.items[2].rejectedAt,expiresAt);assert.equal(page.items[2].status,'rejected');assert.equal(page.sort,'status');
 assert.doesNotMatch(JSON.stringify(page),/PRIVATE|"contact"|"email"|"phone"/);
 assert.equal(calls[0].url.searchParams.get('sort'),'status');
 await api.outgoingRequests({limit:10,cursor,sort:'date'});assert.equal(calls[1].url.searchParams.get('sort'),'date');assert.equal(calls[1].url.pathname,'/api/outgoing-likes');assert.equal(calls[1].url.searchParams.get('cursor'),cursor);assert.equal(calls[1].url.searchParams.get('limit'),'10');assert.ok(calls.every(call=>call.method==='GET'&&!call.body));
 const before=calls.length;for(const options of [{sort:'unknown'},{offset:-1},{limit:101},{cursor:''},{cursor:'bad\nline'}])await assert.rejects(api.outgoingRequests(options),/lapozási|kurzor|rendez/);
 const controller=new AbortController();controller.abort();await assert.rejects(api.outgoingRequests({signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(calls.length,before);
});
test('matched-card pages use one bounded active-profile request and exclude accidental histories while legacy thread reads remain intact',async()=>{
 const cursor='next +&/?=',snapshotAt='2026-12-13T10:00:00.000Z',calls=routes({'/api/matches':{active:{kind:'search',id:ids.search},items:[{...match,lastMessage:match.messages[0],messagesIncluded:true}],total:65,hasMore:true,nextCursor:cursor,snapshotAt}}),api=adapter(),urls=[],routed=globalThis.fetch;globalThis.fetch=(url,options)=>{urls.push(new URL(url));return routed(url,options);};
 const first=await api.matchesPage();assert.deepEqual(first.active,{kind:'search',id:ids.search});assert.equal(first.total,65);assert.equal(first.hasMore,true);assert.equal(first.nextCursor,cursor);assert.equal(first.snapshotAt,snapshotAt);assert.equal(first.items.length,1);assert.deepEqual(first.items[0].messages,[]);assert.equal(first.items[0].messagesIncluded,false);assert.equal(Object.hasOwn(first.items[0],'lastMessage'),false);assert.equal(first.items[0].partner.email,match.contact.email);assert.equal(calls.length,1);let url=urls[0];for(const [key,value]of Object.entries({paged:'true',activeOnly:'true',messageMode:'none',limit:'50'}))assert.equal(url.searchParams.get(key),value);
 await api.getMatchesPage({limit:10,cursor});url=urls[1];assert.equal(url.searchParams.get('cursor'),cursor);assert.equal(url.searchParams.get('limit'),'10');const before=calls.length;for(const options of [{limit:51},{cursor:''},{cursor:false}])await assert.rejects(api.matchesPage(options),/lapozási|kurzor/);assert.equal(calls.length,before);const cancel=new AbortController();cancel.abort();await assert.rejects(api.matchesPage({signal:cancel.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(calls.length,before);
 routes({'/api/matches':[match]});const full=await api.matches({activeOnly:true,matchId:ids.match});assert.equal(full[0].messages[0].id,match.messages[0].id);assert.equal(full[0].messages[0].text,match.messages[0].text);
});

test('notification pages map recipient-safe fields and keep unread and since-visit counts separate',async()=>{
 const notification={id:'refund-notification',kind:'like_refund',amount:2,text:'2 kredit visszatérítve.',decisionId:'paid-decision',createdAt:'2026-11-15T12:00:00Z',readAt:null,userId:'PRIVATE-OWNER',privateField:'PRIVATE-AUDIT'};
 const through='2026-11-15T13:00:00Z',calls=routes(accountRoutes({'/api/me':{...profile,unreadNotificationCount:3,newNotificationCount:5,notificationLastVisitAt:'2026-11-14T13:00:00Z'},'/api/notifications':{items:[notification],total:8,unreadCount:3,newCount:5,visitThrough:through,visitedAt:'2026-11-14T13:00:00Z',offset:2,limit:1,hasMore:true}}));
 const api=adapter(),state=await api.getState();assert.equal(state.unreadNotificationCount,3);assert.equal(state.newNotificationCount,5);assert.equal(state.notificationLastVisitAt,'2026-11-14T13:00:00Z');
 const page=await api.notifications({offset:2,limit:1});
 assert.deepEqual(page,{items:[{id:notification.id,kind:'like_refund',amount:2,text:notification.text,decisionId:'paid-decision',feedbackPackageId:null,createdAt:notification.createdAt,readAt:null,target:creditsTarget}],total:8,unreadCount:3,newCount:5,visitThrough:through,visitedAt:'2026-11-14T13:00:00Z',offset:2,limit:1,hasMore:true});
 assert.equal(JSON.stringify(page).includes('PRIVATE-'),false);
 const request=calls.find(call=>call.path==='/api/notifications');assert.equal(request.headers.Authorization,'Bearer sample-token');
 assert.ok(calls.every(call=>!call.method||call.method==='GET'),'Fetching state and a page must not record a visit');
 const before=calls.length;for(const options of [{offset:-1},{limit:0},{limit:101}])await assert.rejects(api.notifications(options),/lapozási/);assert.equal(calls.length,before);
});

test('notification visits send only the captured boundary and preserve the server remaining-new count',async()=>{
 const through='2026-11-15T13:00:00Z',calls=routes({'/api/notifications/visit':{newCount:2,visitedAt:through,unreadCount:99,ownerId:'PRIVATE-OWNER'}}),api=adapter();
 assert.deepEqual(await api.markNotificationsVisited({through}),{newCount:2,visitedAt:through});
 assert.equal(calls[0].method,'POST');assert.equal(calls[0].headers.Authorization,'Bearer sample-token');assert.deepEqual(JSON.parse(calls[0].body),{through});
 for(const value of ['',null,1,'not a date'])await assert.rejects(api.markNotificationsVisited({through:value}),/értesítési időpont/);
 assert.equal(calls.length,1);
 routes({'/api/notifications/visit':()=>response({message:'A munkameneted lejárt.'},401)});
 await assert.rejects(api.markNotificationsVisited({through}),error=>error.status===401);
});

test('notification read calls are authenticated and encoded, preserve the server timestamp, and surface access failures',async()=>{
 const item={id:'notice/id',kind:'like_refund',amount:1,text:'Visszatérítés',decisionId:'decision',createdAt:'2026-11-15T12:00:00Z',readAt:'2026-11-16T12:00:00Z'};
 const calls=routes({'/api/notifications/notice%2Fid/read':item}),api=adapter();
 assert.deepEqual(await api.markNotificationRead('notice/id'),{...item,feedbackPackageId:null,target:creditsTarget});assert.equal(calls[0].method,'PUT');assert.equal(calls[0].headers.Authorization,'Bearer sample-token');assert.equal(calls[0].body,undefined);
 for(const id of ['',null,1])await assert.rejects(api.markNotificationRead(id),/értesítés/);assert.equal(calls.length,1);
 routes({'/api/notifications/unknown/read':()=>response({message:'Az értesítés nem található.'},404)});
 await assert.rejects(api.markNotificationRead('unknown'),error=>error.status===404&&/nem található/.test(error.message));
});

test('notification context opens the exact inactive-profile like without loading state or leaking private source fields',async()=>{
 const target={page:'incoming',entityKind:'search',entityId:ids.search,propertyId:ids.property,searchRequestId:ids.search,matchId:null};
 const notice={id:'notice/id',kind:'incoming_like',text:'Új kedvelés',createdAt:'2026-11-19T10:00:00Z',target,eventKey:'PRIVATE-RECEIPT',userId:'PRIVATE-RECIPIENT'};
 const raw={notification:notice,target:{...target,privateField:'PRIVATE-TARGET'},available:true,canActivate:true,
  item:{propertyId:ids.property,searchRequestId:ids.search,property:{...property,address:'PRIVATE-ADDRESS',email:'PRIVATE-EMAIL',phone:'PRIVATE-PHONE',addressDetails:{street:'PRIVATE-STREET',houseNumber:'PRIVATE-HOUSE'},latitude:47.123,longitude:19.123},likedAt:notice.createdAt,myDecision:'passed',matchId:null,compatible:false,compatibilityScore:68,partner:{email:'PRIVATE-PARTNER'}}};
 const calls=routes({'/api/notifications/notice%2Fid/context':raw}),api=adapter();api.active={kind:'property',id:'another-profile'};
 const before={...api.active},context=await api.getNotificationContext('notice/id');
 assert.deepEqual(context.target,target);assert.deepEqual(context.notification.target,target);assert.equal(context.available,true);assert.equal(context.canActivate,true);
 assert.deepEqual(context.item.pair,{propertyId:ids.property,searchId:ids.search});assert.equal(context.item.id,ids.property);assert.equal(context.item.kind,'property');
 assert.equal(context.item.price,72.9);assert.equal(context.item.score,68);assert.equal(context.item.myDecision,'passed');assert.equal(context.item.compatible,false);assert.equal(context.item.address,'');
 assert.doesNotMatch(JSON.stringify(context),/PRIVATE-|latitude|longitude|addressDetails|eventKey|userId/);
 assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');assert.equal(calls[0].headers.Authorization,'Bearer sample-token');assert.deepEqual(api.active,before);
 for(const id of ['',null,1])await assert.rejects(api.getNotificationContext(id),/értesítés/);assert.equal(calls.length,1);
});

test('notification contexts map both profile sides and retain unavailable history with safe known destinations',async()=>{
 const target={page:'incoming',entityKind:'property',entityId:ids.property,propertyId:ids.property,searchRequestId:ids.search,matchId:null};
 const notice={id:'incoming',kind:'incoming_like',target};
 routes({'/api/notifications/incoming/context':{notification:notice,target,available:true,canActivate:true,item:{propertyId:ids.property,searchRequestId:ids.search,searchRequest:{...search,phone:'PRIVATE-PHONE'},myDecision:'liked',matchId:ids.match,compatible:true}}});
 const api=adapter(),context=await api.getNotificationContext('incoming');assert.equal(context.item.kind,'search');assert.equal(context.item.id,ids.search);assert.equal(context.item.maxPrice,85);assert.equal(context.item.matchId,ids.match);assert.doesNotMatch(JSON.stringify(context),/PRIVATE-/);
 const archivedTarget={...target,page:'messages',matchId:ids.match};
 routes({'/api/notifications/history/context':{notification:{id:'history',kind:'message_received',target:archivedTarget},target:archivedTarget,available:true,canActivate:false,item:{partner:{email:'PRIVATE-CONTACT'}}}});
 const history=await api.getNotificationContext('history');assert.equal(history.available,true);assert.equal(history.canActivate,false);assert.equal(history.item,null);assert.equal(history.target.matchId,ids.match);
 routes({'/api/notifications/gone/context':{notification:notice,target,available:false,canActivate:true,item:{property}}});
 const gone=await api.getNotificationContext('gone');assert.equal(gone.available,false);assert.equal(gone.canActivate,false);assert.equal(gone.item,null);
 routes({'/api/notifications/invalid/context':{notification:{id:'invalid',kind:'incoming_like'},target:{page:'https://foreign.invalid',entityKind:'search',entityId:ids.search},available:true,canActivate:true,item:{property}}});
 const invalid=await api.getNotificationContext('invalid');assert.equal(invalid.target,null);assert.equal(invalid.available,false);assert.equal(invalid.canActivate,false);
 routes({'/api/notifications/foreign/context':()=>response({message:'Az értesítés nem található.'},404)});
 await assert.rejects(api.getNotificationContext('foreign'),error=>error.status===404);
});

test('notification read responses preserve only authoritative nonnegative integer unread counts',async()=>{
 for(const count of [0,5,-1,1.5,'5',null]){
  routes({'/api/notifications/read-count/read':{id:'read-count',kind:'credit_added',amount:10,unreadCount:count,ownerId:'PRIVATE-OWNER',target:{...creditsTarget,addressDetails:'PRIVATE-ADDRESS'}}});
  const item=await adapter().markNotificationRead('read-count');assert.equal('unreadCount' in item,Number.isSafeInteger(count)&&count>=0);
  if('unreadCount' in item)assert.equal(item.unreadCount,count);assert.deepEqual(item.target,creditsTarget);assert.doesNotMatch(JSON.stringify(item),/PRIVATE-/);
 }
});

test('hosted landing is anonymous and same-origin, converts HUF and discards private or raw listing fields',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://dev.otthonra.hu'};
 globalThis.localStorage={getItem:()=>{throw new Error('Anonymous landing must not read authentication storage');}};
 let captured;
 globalThis.fetch=async(url,options)=>{captured={url,options};return response({regions:[{id:'untrusted',label:'Private'}],region:{id:'HU110',label:'wrong'},scope:'region',searches:[{key:'search-1',title:'Lakást keresnek',type:'Lakás',locations:['Budapest XI. kerület'],minPrice:null,maxPrice:85000000,minArea:50,maxArea:null,minRooms:2,maxRooms:null,ownerAccountType:'agent',id:'PRIVATE-ID',ownerId:'PRIVATE-OWNER',description:'PRIVATE-CONTACT',phone:'PRIVATE-PHONE'}],properties:[{key:'property-1',title:'Eladó lakás',type:'Lakás',location:'Budapest',price:72900000,area:64,wholeRooms:2,halfRooms:2,rooms:3,lotArea:null,ownerAccountType:'private',address:'PRIVATE-ADDRESS',images:['PRIVATE-IMAGE'],email:'PRIVATE-EMAIL'}]});};
 const data=await fetchLanding({region:'HU110'});
 assert.equal(captured.url,'https://dev.otthonra.hu/api/public/landing?region=HU110');assert.equal(captured.options.headers.Authorization,undefined);
 assert.equal(data.regions.length,20);assert.deepEqual(data.region,{id:'HU110',label:'Budapest'});assert.equal(data.scope,'region');
 assert.equal(data.searches[0].maxPrice,85);assert.equal(data.searches[0].minPrice,null);assert.equal(data.properties[0].price,72.9);
 assert.equal(JSON.stringify(data).includes('PRIVATE-'),false);assert.equal('id' in data.searches[0],false);assert.equal('images' in data.properties[0],false);
});
test('hosted landing retains up to sixteen public cards of both kinds',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://dev.otthonra.hu'};globalThis.fetch=async()=>response({searches:Array.from({length:22},(_,index)=>({title:'Keresés '+index,type:'Lakás',locations:['Budapest']})),properties:Array.from({length:22},(_,index)=>({title:'Ingatlan '+index,type:'Lakás',price:50000000,area:50,rooms:2}))});const data=await fetchLanding();assert.equal(data.searches.length,16);assert.equal(data.properties.length,16);assert.equal(data.properties.at(-1).title,'Ingatlan 15');
});

test('public carousel batches are bounded, anonymous and use the same safe teaser adapters',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://dev.otthonra.hu'};globalThis.localStorage={getItem:()=>{throw new Error('Public carousel must not read account storage');}};
 const calls=[];globalThis.fetch=async(url,options)=>{calls.push({url,options});return response({kind:'property',region:{id:'HU321'},items:Array.from({length:32},(_,index)=>({sourceKey:'property-'+index.toString(16).padStart(64,'0'),title:'Világos otthon',type:'Lakás',location:'Debrecen',price:50000000,area:60,rooms:2,ownerFirstName:'Anna',ownerAccountType:'private',id:'PRIVATE-ID',email:'PRIVATE-EMAIL',address:'PRIVATE-ADDRESS'})),hasMore:true,nextCursor:'opaque-next-page'});};
 const page=await fetchLandingBatch({kind:'property',region:'HU321'});assert.equal(page.items.length,24);assert.equal(page.items[0].price,50);assert.equal(page.hasMore,true);assert.equal(page.nextCursor,'opaque-next-page');assert.equal(JSON.stringify(page).includes('PRIVATE-'),false);assert.equal(calls[0].options.headers.Authorization,undefined);assert.equal(calls[0].url,'https://dev.otthonra.hu/api/public/landing/batch?kind=property&limit=24&region=HU321');
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return response({kind:'property',region:{id:'HU321'},items:[],hasMore:false,nextCursor:null});};
 await fetchLandingBatch({kind:'property',region:'HU321',cursor:page.nextCursor});assert.equal(new URL(calls[1].url).searchParams.get('cursor'),'opaque-next-page');
});
test('public carousel batch validation rejects malformed requests and non-progressing responses',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://dev.otthonra.hu'};let calls=0;globalThis.fetch=async()=>{calls++;return response({kind:'search',region:null,items:[],hasMore:true,nextCursor:'cursor'});};
 for(const input of [{kind:'owner'},{kind:'search',region:'unknown'},{kind:'search',limit:49},{kind:'search',limit:0},{kind:'search',limit:1.5},{kind:'search',cursor:'x'.repeat(1025)},{kind:'search',cursor:'x y'}])await assert.rejects(fetchLandingBatch(input));assert.equal(calls,0);
 const aborted=new AbortController();aborted.abort();await assert.rejects(fetchLandingBatch({kind:'search',signal:aborted.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(calls,0);
 await assert.rejects(fetchLandingBatch({kind:'search',cursor:'cursor'}),/folytatása/);assert.equal(calls,1);
 for(const value of [{kind:'property',region:null,hasMore:false},{kind:'search',region:{id:'HU321'},hasMore:false},{kind:'search',region:null,hasMore:true}]){globalThis.fetch=async()=>response({...value,items:[]});await assert.rejects(fetchLandingBatch({kind:'search'}));}
});
test('public demo carousel can page beyond its initial showcase without reading private profiles',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'demo'};globalThis.localStorage={getItem:()=>{throw new Error('Do not inspect saved accounts');}};globalThis.fetch=async()=>{throw new Error('Demo paging is local');};
 for(const kind of ['search','property']){const seen=new Set();let cursor=null,pages=0;do{const page=await fetchLandingBatch({kind,limit:3,cursor});assert.ok(page.items.length<=3);for(const item of page.items){assert.ok(!seen.has(item.sourceKey));seen.add(item.sourceKey);}cursor=page.nextCursor;assert.equal(page.hasMore,!!cursor);assert.ok(++pages<30);}while(cursor);assert.ok(seen.size>3);if(kind==='search')assert.ok(seen.size>16,'Demo searches are not limited to their initial sixteen-card sample');}
});
test('public landing errors never turn into hosted demo data and invalid regions never make a request',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://dev.otthonra.hu'};
 let requests=0;globalThis.fetch=async()=>{requests++;return response({message:'A szolgáltatás nem érhető el.'},503);};
 await assert.rejects(fetchLanding(),error=>error.status===503);assert.equal(requests,1);
 for(const region of ['unknown','HU110&private=1',false,123])await assert.rejects(fetchLanding({region}),/régió/);assert.equal(requests,1);
 globalThis.fetch=async()=>{throw new TypeError('offline');};await assert.rejects(fetchLanding(),/API nem érhető/);
});

test('local public preview returns sixteen safe fictional cards of each kind and honest regional emptiness',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'demo'};globalThis.fetch=async()=>{throw new Error('Local preview must not fetch');};
 globalThis.localStorage={getItem:()=>{throw new Error('Public preview must not read saved users');}};
 const national=await fetchLanding();assert.equal(national.scope,'national');assert.equal(national.region,null);assert.equal(national.regions.length,20);
 assert.equal(national.searches.length,16);assert.equal(national.properties.length,16);
 assert.equal(JSON.stringify(national).includes('@'),false);assert.equal(JSON.stringify(national).includes('Pozsonyi'),false);
 const selected=await fetchLanding({region:'HU110'});assert.equal(selected.scope,'region');assert.ok(selected.searches.length);
 const empty=await fetchLanding({region:'HU321'});assert.equal(empty.region.label,'Hajdú-Bihar vármegye');assert.deepEqual(empty.searches,[]);assert.deepEqual(empty.properties,[]);
});

test('coarse region detection uses only Hungarian country and region, with privacy-preserving request settings',async()=>{
 let captured;globalThis.localStorage={setItem:()=>{throw new Error('IP payload must not be persisted');}};
 const privatePayload={country_code:'HU',region:'Hajdu-Bihar County',ip:'PRIVATE-IP',latitude:'PRIVATE-LAT',longitude:'PRIVATE-LONG',city:'PRIVATE-CITY'};
 globalThis.fetch=async(url,options)=>{captured={url,options};return {ok:true,json:async()=>privatePayload};};
 assert.equal(await detectLandingRegion(),'HU321');assert.equal(captured.url,'https://get.geojs.io/v1/ip/geo.json');
 for(const [key,value] of Object.entries({credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',redirect:'error'}))assert.equal(captured.options[key],value);
 assert.equal(captured.options.headers.Authorization,undefined);assert.ok(captured.options.signal instanceof AbortSignal);
 for(const region of ['Csongrad County','Csongrád-Csanád vármegye']){globalThis.fetch=async()=>({ok:true,json:async()=>({country_code:'HU',region})});assert.equal(await detectLandingRegion(),'HU333');}
 globalThis.fetch=async()=>({ok:true,json:async()=>({country_code:'HU',region:'Budapest'})});assert.equal(await detectLandingRegion([{id:'HU110',label:'Budapest'}]),'HU110');
 assert.equal(await detectLandingRegion([{id:'HU321',label:'Hajdú-Bihar vármegye'}]),null);
});

test('coarse region lookup fails closed to national for foreign, unknown, malformed, blocked and unavailable providers',async()=>{
 for(const payload of [{country_code:'US',region:'Budapest'},{country_code:'HU',region:'Unknown'},{country_code:'HU',region:null},null]){
  globalThis.fetch=async()=>({ok:true,json:async()=>payload});assert.equal(await detectLandingRegion(),null);
 }
 globalThis.fetch=async()=>({ok:false,json:async()=>{throw new Error('must not parse');}});assert.equal(await detectLandingRegion(),null);
 globalThis.fetch=async()=>{throw new TypeError('network blocked');};assert.equal(await detectLandingRegion(),null);
 globalThis.fetch=async()=>({ok:true,json:async()=>{throw new SyntaxError('invalid JSON');}});assert.equal(await detectLandingRegion(),null);
});

test('coarse region detection aborts after three seconds and leaves timeout failures as national',async()=>{
 const originalSetTimeout=globalThis.setTimeout,originalClearTimeout=globalThis.clearTimeout;let cleared;
 try {
  globalThis.setTimeout=(callback,ms)=>{assert.equal(ms,3000);queueMicrotask(callback);return 'coarse-region-timeout';};
  globalThis.clearTimeout=id=>{cleared=id;};
  globalThis.fetch=async(url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));
  assert.equal(await detectLandingRegion(),null);assert.equal(cleared,'coarse-region-timeout');
 } finally {globalThis.setTimeout=originalSetTimeout;globalThis.clearTimeout=originalClearTimeout;}
});

test('recommendation stages preserve consent metadata, zero scores and specialization without exposing private fields',async()=>{
 const calls=[];
 globalThis.fetch=async(url,options)=>{const target=new URL(url);calls.push({target,options});return response(target.searchParams.get('includeApproximate')==='true'?{
  active:{kind:'search',id:ids.search},stage:'approximate',hasApproximate:true,requiresApproximateConsent:false,
  items:[{property:{...property,owner:{email:'private@example.test'}},searchRequest:search,compatibilityScore:0,isExact:false,searchSpecificity:67,valueForMoney:1.25,reasons:['Az ár meghaladja a keretet']}]
 }:{active:{kind:'search',id:ids.search},items:[],stage:'empty',hasApproximate:true,requiresApproximateConsent:true});};
 const api=adapter();api.active={kind:'search',id:ids.search};
 const exact=await api.recommendations();assert.deepEqual(exact.items,[]);assert.equal(exact.requiresApproximateConsent,true);assert.equal(calls[0].target.search,'');
 const approximate=await api.recommendations({includeApproximate:true});assert.equal(approximate.stage,'approximate');assert.equal(calls[1].target.searchParams.get('includeApproximate'),'true');
 assert.equal(approximate.items[0].score,0);assert.equal(approximate.items[0].isExact,false);assert.equal(approximate.items[0].searchSpecificity,67);assert.equal(approximate.items[0].valueForMoney,1.25);assert.equal('owner' in approximate.items[0],false);
 assert.deepEqual(approximate.active,{kind:'search',id:ids.search});
});

test('approximate decision authorization is sent only with an explicit boolean opt-in',async()=>{
 const calls=routes({'/api/decisions':{charged:0}}),api=adapter(),candidate={pair:{propertyId:ids.property,searchId:ids.search}};
 await api.decide(candidate,false);assert.equal('allowApproximate' in JSON.parse(calls[0].body),false);
 await api.decide(candidate,true,{allowApproximate:true});assert.equal(JSON.parse(calls[1].body).allowApproximate,true);
 await api.decide(candidate,true,{allowApproximate:'false'});assert.equal('allowApproximate' in JSON.parse(calls[2].body),false);
});

test('direct detail decisions bind an explicit validated opposite listing key without changing discovery requests',async()=>{
 const calls=routes({'/api/decisions':{charged:0}}),api=adapter(),key='property-'+'a'.repeat(64),candidate={kind:'property',pair:{propertyId:ids.property,searchId:ids.search}};
 await api.decide(candidate,false,{resolveMatch:false});assert.equal('listingKey' in JSON.parse(calls[0].body),false);
 await api.decide(candidate,true,{listingKey:key,resolveMatch:false});
 assert.equal(JSON.parse(calls[1].body).listingKey,key);assert.equal('allowApproximate' in JSON.parse(calls[1].body),false);
 for(const invalid of ['../private','search-'+'a'.repeat(64),'property-short',''])await assert.rejects(api.decide(candidate,true,{listingKey:invalid,resolveMatch:false}),/hirdetésazonosító/);
 assert.equal(calls.length,2,'Invalid or wrong-kind public keys are rejected before network access');
});

test('recommendations keep the requested active kind while a later activation changes the adapter',async()=>{
 let finish;
 globalThis.fetch=async()=>new Promise(resolve=>{finish=()=>resolve(response({active:{kind:'search',id:ids.search},stage:'exact',items:[{property,searchRequest:search,compatibilityScore:100,isExact:true}]}));});
 const api=adapter();api.active={kind:'search',id:ids.search};const pending=api.recommendations();
 api.active={kind:'property',id:ids.property};finish();const result=await pending;
 assert.deepEqual(result.active,{kind:'search',id:ids.search});assert.equal(result.items[0].kind,'property');
});

test('search specialization is preserved from authoritative own-search DTOs',async()=>{
 routes(accountRoutes({'/api/me/entities':{searchRequests:[{...search,searchSpecificity:81}],active:{kind:'search',id:ids.search}}}));
 const state=await adapter().getState();assert.equal(state.searches[0].searchSpecificity,81);
});

test('invalid nonempty API location selections stay invalid rather than reviving through legacy city fields',async()=>{
 const {evaluateMatch}=await import('../dist/matching.js');
 for(const invalidId of ['city:Nemlétező','area:Budapest']){
  routes(accountRoutes({'/api/me/entities':{properties:[{...property,locationId:invalidId,city:'Budapest'}],searchRequests:[{...search,locationIds:['city:Budapest']}],active:{kind:'search',id:ids.search}}}));
  const state=await adapter().getState();assert.equal(state.properties[0].locationId,invalidId);assert.equal(evaluateMatch(state.properties[0],state.searches[0]).eligible,false);
 }
 for(const locationIds of [['city:Nemlétező'],['city:Budapest','city:Nemlétező']]){
  routes(accountRoutes({'/api/me/entities':{properties:[{...property,locationId:'city:Budapest'}],searchRequests:[{...search,city:'Budapest',locationIds}],active:{kind:'search',id:ids.search}}}));
  const state=await adapter().getState();assert.deepEqual(state.searches[0].locationIds,locationIds);assert.equal(evaluateMatch(state.properties[0],state.searches[0]).eligible,false);
 }
});

test('blank legacy API selections retain their canonical city and district fallback without changing save validation',async()=>{
 const {evaluateMatch}=await import('../dist/matching.js');
 routes(accountRoutes({'/api/me/entities':{properties:[{...property,locationId:'',city:'Budapest',district:'XIII.'}],searchRequests:[{...search,city:'Budapest',districts:['XIII.'],locationIds:[]}],active:{kind:'search',id:ids.search}}}));
 const state=await adapter().getState();assert.equal(state.properties[0].locationId,'district:Budapest:13');assert.deepEqual(state.searches[0].locationIds,['district:Budapest:13']);assert.equal(evaluateMatch(state.properties[0],state.searches[0]).eligible,true);
});

test('match criteria expose only concrete public comparison fields on discovery and incoming cards',async()=>{
 const details=[{key:'rooms',label:'Szobaszám',expected:'legalább 3 szoba',actual:'2 szoba',matches:false,privateOwner:{email:'hidden@example.test'}},
  {key:'area',label:'Alapterület',expected:'legalább 50 m²',actual:'64 m²',matches:true},
  {key:'privatePhone',label:'private',expected:'private',actual:'private',matches:false},{key:'floor',label:[],expected:'Földszint',actual:'1. emelet',matches:false}];
 const item={property:{...property,ownerFirstName:'Péter',owner:{name:'Kovács Péter',phone:'PRIVATE-PHONE'}},searchRequest:search,compatibilityScore:75,isExact:false,matchDetails:details};
 routes({'/api/feed':{items:[item]},'/api/incoming-likes':{active:{kind:'search',id:ids.search},items:[{...item,compatible:true}],total:1,offset:0,limit:50,hasMore:false}});
 const api=adapter();api.active={kind:'search',id:ids.search};
 for(const card of [(await api.feed())[0],(await api.incomingLikes()).items[0]]){
  assert.equal(card.ownerFirstName,'Péter');assert.equal(card.matchDetails.length,2);
  assert.deepEqual(card.matchDetails[0],{key:'rooms',label:'Szobaszám',expected:'legalább 3 szoba',actual:'2 szoba',matches:false});
  assert.equal(card.matchDetails[1].matches,true);assert.doesNotMatch(JSON.stringify(card),/hidden@example|PRIVATE-PHONE|privateOwner|Kovács/);
 }
});

test('public landing preserves real titles and first names while omitting contacts and all private fields',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://dev.otthonra.hu'};
 globalThis.fetch=async()=>response({searches:[{title:'Kertes családi otthont keresünk',ownerFirstName:'Anna',type:'Ház',locations:['Debrecen'],maxPrice:95000000,ownerName:'Nagy Anna',email:'PRIVATE-EMAIL'}],
  properties:[{title:'Világos otthon a belvárosban',ownerFirstName:'Péter',type:'Lakás',location:'Debrecen',price:65000000,area:60,rooms:3,ownerId:'PRIVATE-ID',phone:'PRIVATE-PHONE'}]});
 const result=await fetchLanding();
 assert.equal(result.searches[0].title,'Kertes családi otthont keresünk');assert.equal(result.searches[0].ownerFirstName,'Anna');
 assert.equal(result.properties[0].title,'Világos otthon a belvárosban');assert.equal(result.properties[0].ownerFirstName,'Péter');
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE-|Nagy Anna/);
 globalThis.fetch=async()=>response({searches:[{title:'Hívj: +36 30 123 4567',ownerFirstName:'anna@example.test'}],properties:[{title:'Írj: peter@example.test',ownerFirstName:'+36 30 123 4567'}]});
 const unsafe=await fetchLanding();assert.equal(unsafe.searches[0].title,'Ingatlant keresnek');assert.equal(unsafe.properties[0].title,'Eladó ingatlan');assert.equal(unsafe.searches[0].ownerFirstName,'');assert.equal(unsafe.properties[0].ownerFirstName,'');
});


test('anonymous teaser source identities accept only opaque keys of the matching kind and never infer identity from a slot',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://dev.otthonra.hu'};
 const searchKey='search-'+'a'.repeat(64),propertyKey='property-'+'b'.repeat(64);
 globalThis.fetch=async()=>response({searches:[{key:'search-3',sourceKey:searchKey},{key:'search-1',sourceKey:propertyKey},{key:'search-2',sourceKey:'11111111-1111-1111-1111-111111111111'}],properties:[{key:'property-4',sourceKey:propertyKey},{key:'property-2',sourceKey:'private@example.hu'},{key:'property-1'}]});
 const value=await fetchLanding();
 assert.deepEqual(value.searches.map(item=>item.sourceKey),[searchKey,null,null]);
 assert.deepEqual(value.properties.map(item=>item.sourceKey),[propertyKey,null,null]);
 assert.equal(value.searches[0].key,'search-3');assert.equal(value.properties[0].key,'property-4');
 assert.doesNotMatch(JSON.stringify(value),/11111111-1111|private@example/);
});

test('superseded view state reads settle immediately and cannot overwrite a newer active account snapshot',async()=>{
 const model=adapter(),controller=new AbortController(),pending=[];
 globalThis.fetch=(url,options)=>new Promise(resolve=>pending.push({path:new URL(url).pathname,options,resolve}));
 const previous=model.getState({signal:controller.signal});
 assert.equal(pending.length,3);
 controller.abort();
 await assert.rejects(previous,error=>error.code==='API_READ_CANCELLED'&&error.status===undefined);
 assert.ok(pending.every(item=>item.options.signal.aborted),'Every read in the old view is cancelled');
 routes(accountRoutes());const current=await model.getState();
 for(const item of pending)item.resolve(response(item.path==='/api/me'?{...profile,id:'previous-user'}:item.path==='/api/me/entities'?{properties:[],searchRequests:[],active:{kind:'property',id:'previous-active'}}:[]));
 for(let index=0;index<8;index++)await Promise.resolve();
 assert.equal(model.userId,current.user.id);assert.deepEqual(model.active,current.active);
 assert.notEqual(model.userId,'previous-user');assert.notEqual(model.active.id,'previous-active');
});

test('all scoped view reads reject an already cancelled signal without sending a request',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://dev.otthonra.hu'};
 const model=adapter(),controller=new AbortController();controller.abort();let calls=0;
 globalThis.fetch=async()=>{calls++;throw new Error('A cancelled view must not start network work');};
 for(const read of [
  ()=>model.getState({signal:controller.signal}),()=>model.recommendations({signal:controller.signal}),
  ()=>model.feed({signal:controller.signal}),()=>model.matches({signal:controller.signal}),
  ()=>model.pendingFeedback({signal:controller.signal}),()=>model.getFeedbackScenario({signal:controller.signal}),
  ()=>model.incomingLikes({signal:controller.signal}),()=>model.notifications({signal:controller.signal}),
  ()=>model.getNotificationContext('notice',{signal:controller.signal}),
  ()=>model.getPropertyInsights(ids.property,{signal:controller.signal}),()=>fetchLanding({signal:controller.signal})
 ])await assert.rejects(read(),error=>error.code==='API_READ_CANCELLED');
 assert.equal(calls,0);
});

test('cancelling a view aborts its GET but neither aborts nor replays submitted writes',async()=>{
 const model=adapter(),controller=new AbortController(),pending=[];
 globalThis.fetch=(url,options)=>new Promise(resolve=>pending.push({url,options,resolve}));
 const read=model.matches({signal:controller.signal});
 const writes=['POST','PUT','DELETE'].map(method=>model.call('/write-test',method,{example:true},{signal:controller.signal}));
 controller.abort();
 await assert.rejects(read,error=>error.code==='API_READ_CANCELLED');
 const submitted=pending.filter(item=>item.options.method!=='GET');
 assert.equal(submitted.length,3);assert.ok(submitted.every(item=>!item.options.signal.aborted));
 submitted.forEach((item,index)=>item.resolve(response({accepted:index})));
 assert.deepEqual(await Promise.all(writes),[{accepted:0},{accepted:1},{accepted:2}]);
 assert.equal(pending.length,4,'Cancellation never retries a mutation');
});

test('a cancelled response body cannot hold a view open and completed reads detach their cancellation listener',async()=>{
 const model=adapter(),controller=new AbortController();let bodyStarted=false,resolveBody;
 globalThis.fetch=async()=>({ok:true,status:200,text:()=>{bodyStarted=true;return new Promise(resolve=>{resolveBody=resolve;});}});
 const pending=model.matches({signal:controller.signal});
 for(let index=0;index<4&&!bodyStarted;index++)await Promise.resolve();assert.equal(bodyStarted,true);
 controller.abort();await assert.rejects(pending,error=>error.code==='API_READ_CANCELLED');
 resolveBody('[]');await Promise.resolve();
 const fresh=new AbortController();let transportSignal;
 globalThis.fetch=async(_url,options)=>{transportSignal=options.signal;return response([]);};
 assert.deepEqual(await model.matches({signal:fresh.signal}),[]);fresh.abort();
 assert.equal(transportSignal.aborted,false,'A finished request releases its view listener');
});

test('the original twenty-second request deadline remains bounded for reads and writes without automatic retry',async()=>{
 const originalSetTimeout=globalThis.setTimeout,originalClearTimeout=globalThis.clearTimeout;
 const timers=new Map(),cleared=[];let nextTimer=0,calls=0;
 try{
  globalThis.setTimeout=(callback,delay)=>{assert.equal(delay,20000);const id=++nextTimer;timers.set(id,callback);return id;};
  globalThis.clearTimeout=id=>{cleared.push(id);timers.delete(id);};
  globalThis.fetch=async()=>{calls++;return await new Promise(()=>{});};
  const model=adapter();
  for(const method of ['GET','POST']){
   const pending=model.call('/deadline-test',method,method==='POST'?{example:true}:undefined);
   const [timer,callback]=[...timers.entries()][0];callback();
   await assert.rejects(pending,error=>error.code!=='API_READ_CANCELLED'&&/20 másodperc/.test(error.message));
   assert.ok(cleared.includes(timer));assert.equal(timers.size,0);
  }
  assert.equal(calls,2,'An expired write is not replayed');
 }finally{globalThis.setTimeout=originalSetTimeout;globalThis.clearTimeout=originalClearTimeout;}
});

test('an acknowledged mutual like can return before optional match hydration without retrying the accepted decision',async()=>{
 const candidate={pair:{propertyId:ids.property,searchId:ids.search}},api=adapter();
 for(const lookup of ['held','failed']){
  const calls=[];
  globalThis.fetch=async(url,options)=>{
   const path=new URL(url).pathname;calls.push({path,...options});
   if(path==='/api/decisions')return response({matchId:ids.match,charged:2});
   if(lookup==='held')return await new Promise(()=>{});
   return response({message:'Temporary match lookup failure'},503);
  };
  const result=await api.decide(candidate,true,{allowApproximate:true,resolveMatch:false});
  assert.equal(result.match,null);assert.equal(result.matchId,ids.match);assert.equal(result.charged,2);
  assert.equal(calls.length,1,'The already accepted write never waits for or retries optional hydration');
  assert.equal(calls[0].path,'/api/decisions');assert.equal(calls[0].method,'POST');
  assert.deepEqual(JSON.parse(calls[0].body),{propertyId:ids.property,searchRequestId:ids.search,liked:true,allowApproximate:true});
 }
 const calls=routes({'/api/decisions':{match,charged:0}});
 const inline=await api.decide(candidate,true,{resolveMatch:false});
 assert.equal(inline.matchId,ids.match);assert.equal(inline.match.id,ids.match);assert.equal(calls.length,1);
 const emptyCalls=routes({'/api/decisions':{matchId:null,charged:0}});
 assert.equal((await api.decide(candidate,false,{resolveMatch:false})).matchId,null);assert.equal(emptyCalls.length,1);
});

test('decision receipts retain authoritative balances and thin authorized match metadata without another request',async()=>{
 const candidate={kind:'property',pair:{propertyId:ids.property,searchId:ids.search}},api=adapter();api.userId=ids.user;
 for(const credits of [0,21,24]){
  const calls=routes({'/api/decisions':{charged:2,credits,recorded:true,matchCreated:true,matchId:ids.match,match:{...match,messages:[],messagesIncluded:false,unread:3}}});
  const result=await api.decide(candidate,true);
  assert.equal(result.credits,credits,'The total is the receipt value, never a locally subtracted charge');assert.equal(result.charged,2);
  assert.equal(result.recorded,true);assert.equal(result.matchCreated,true);
  assert.equal(result.match.id,ids.match);assert.equal(result.matchId,ids.match);assert.equal(result.match.messagesIncluded,false);assert.deepEqual(result.match.messages,[]);assert.equal(result.match.unread,3);
  assert.equal(result.match.partner.email,match.contact.email);assert.equal(calls.length,1,'Inline authorization avoids rereading all matches and their message histories');
  assert.equal(calls[0].path,'/api/decisions');
 }
 for(const credits of [undefined,null,'24',-1,1.5,Number.MAX_SAFE_INTEGER+1]){
  const calls=routes({'/api/decisions':{charged:0,credits,recorded:1,matchCreated:'true'}}),result=await api.decide(candidate,false,{resolveMatch:false});
  assert.equal(Object.hasOwn(result,'credits'),false,'Unknown legacy totals remain unknown rather than clearing the displayed balance');assert.equal(calls.length,1);
  assert.equal(Object.hasOwn(result,'recorded'),false);assert.equal(Object.hasOwn(result,'matchCreated'),false);
 }
 const calls=routes({'/api/decisions':{charged:0,credits:24,recorded:false,matchCreated:false,matchId:ids.match,match:{...match,messages:[],messagesIncluded:false}}});
 const replay=await api.decide(candidate,true);assert.equal(replay.recorded,false);assert.equal(replay.matchCreated,false);assert.equal(replay.charged,0);assert.equal(replay.credits,24);assert.equal(calls.length,1,'Replay flags stay false so the client never increments counts twice');
});

test('decision receipts expose only authoritative changed counters for their exact owned actor',async()=>{
 const api=adapter(),candidate={kind:'property',pair:{propertyId:ids.property,searchId:ids.search}},visitedAt='2026-12-13T10:00:00.123456Z';
 const activity={kind:'search',id:ids.search,pendingIncomingLikeCount:0,unseenMatchCount:4,unreadMessageCount:777,ownerPhone:'PRIVATE-EXTRA'};
 const notificationSummary={unreadCount:7,newCount:2,visitedAt,userEmail:'PRIVATE-EXTRA'};
 const calls=routes({'/api/decisions':{recorded:true,matchCreated:true,credits:20,activity,notificationSummary}}),receipt=await api.decide(candidate,true,{resolveMatch:false});
 assert.deepEqual(receipt.activity,{kind:'search',id:ids.search,pendingIncomingLikeCount:0,unseenMatchCount:4});
 assert.deepEqual(receipt.notificationSummary,{unreadCount:7,newCount:2,visitedAt});assert.doesNotMatch(JSON.stringify(receipt),/PRIVATE-EXTRA|unreadMessageCount/);assert.equal(calls.length,1);
 for(const value of [null,{},[],{...activity,id:ids.property},{...activity,kind:'property'},{...activity,pendingIncomingLikeCount:-1,unseenMatchCount:'4'}]){
  routes({'/api/decisions':{recorded:true,activity:value}});assert.equal(Object.hasOwn(await api.decide(candidate,false,{resolveMatch:false}),'activity'),false);
 }
 routes({'/api/decisions':{recorded:true,activity:{kind:'property',id:ids.property,pendingIncomingLikeCount:3},notificationSummary:{unreadCount:0,newCount:0,visitedAt:null}}});
 const seller=await api.decide({kind:'search',pair:candidate.pair},true,{resolveMatch:false});assert.deepEqual(seller.activity,{kind:'property',id:ids.property,pendingIncomingLikeCount:3});assert.deepEqual(seller.notificationSummary,{unreadCount:0,newCount:0,visitedAt:null});
 for(const value of [null,{},[],{...notificationSummary,unreadCount:-1},{...notificationSummary,newCount:'2'},{...notificationSummary,visitedAt:'not-a-date'}]){
  routes({'/api/decisions':{recorded:true,notificationSummary:value}});assert.equal(Object.hasOwn(await api.decide(candidate,false,{resolveMatch:false}),'notificationSummary'),false);
 }
});

test('thin account reconciliation returns the same current profile fields without loading entities or histories',async()=>{
 let currentCredits=19;const activity=[{kind:'search',id:ids.search,pendingIncomingLikeCount:2,unreadMessageCount:4,unseenMatchCount:3}];
 const calls=routes(accountRoutes({'/api/me':()=>response({...profile,credits:currentCredits,profileActivity:activity,newNotificationCount:5,unreadNotificationCount:6,pendingIncomingLikeCount:2,notificationLastVisitAt:'2026-12-13T10:00:00Z'})})),api=adapter();
 const first=await api.getProfileSummary();assert.equal(calls.length,1);assert.equal(calls[0].path,'/api/me');assert.equal(first.credits,19);assert.deepEqual(first.profileActivity,activity);assert.equal(first.newNotificationCount,5);assert.equal(first.unreadNotificationCount,6);assert.deepEqual(first.active,{kind:'search',id:ids.search});
 for(const field of ['properties','searches','decisions','ledger','reportedEntities','reportedOwnerIds'])assert.equal(Object.hasOwn(first,field),false,'Summary omission never pretends that '+field+' is empty');
 const complete=await api.getState({includeLedger:false,includeDecisions:false});for(const key of Object.keys(first))assert.deepEqual(first[key],complete[key],'Summary and full snapshot share the '+key+' projection');
 currentCredits=17;const latest=await api.getProfileSummary();assert.equal(latest.credits,17);assert.equal(calls.length,4,'The summary is one fresh request with no account cache');assert.equal(api.userId,ids.user);assert.deepEqual(api.active,first.active);
});

test('an aborted thin account reconciliation cannot overwrite a newer active account reference',async()=>{
 const api=adapter(),controller=new AbortController();let finish;
 globalThis.fetch=async()=>await new Promise(resolve=>{finish=resolve;});const pending=api.getProfileSummary({signal:controller.signal});
 controller.abort();await assert.rejects(pending,error=>error.code==='API_READ_CANCELLED');
 api.userId='new-user';api.active={kind:'property',id:'new-active'};finish(response({...profile,id:'retired-user',activeEntityId:'retired-active'}));
 await Promise.resolve();await Promise.resolve();assert.equal(api.userId,'new-user');assert.deepEqual(api.active,{kind:'property',id:'new-active'});
 let calls=0;globalThis.fetch=async()=>{calls++;throw new Error('Already cancelled');};await assert.rejects(api.getProfileSummary({signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(calls,0);
});

test('a late successful thin summary is a snapshot and cannot roll back a newer acknowledged adapter selection',async()=>{
 const api=adapter();api.userId=ids.user;api.active={kind:'search',id:ids.search};let finish;
 globalThis.fetch=async()=>await new Promise(resolve=>{finish=resolve;});const pending=api.getProfileSummary();
 api.active={kind:'property',id:ids.property};const latest=api.active;
 finish(response(profile));const summary=await pending;
 assert.deepEqual(summary.active,{kind:'search',id:ids.search});assert.equal(api.active,latest,'Only the view may accept or discard the returned old-profile snapshot');assert.equal(api.userId,ids.user);
});

test('thin inline match receipts do not pretend to include an existing conversation history',async()=>{
 const api=adapter(),candidate={kind:'property',pair:{propertyId:ids.property,searchId:ids.search}};
 const calls=routes({'/api/decisions':{credits:24,matchId:ids.match,match:{...match,messagesIncluded:false,unread:7}},'/api/matches':[{...match,messagesIncluded:true}]});
 const receipt=await api.decide(candidate,true);assert.equal(receipt.match.messagesIncluded,false);assert.deepEqual(receipt.match.messages,[]);assert.equal(receipt.match.unread,7);assert.equal(calls.length,1);
 const loaded=(await api.matches())[0];assert.equal(loaded.messagesIncluded,true);assert.equal(loaded.messages.length,1);assert.equal(loaded.messages[0].id,match.messages[0].id);
});

test('deleting an inactive profile keeps the selected profile without fetching state again',async()=>{
 const calls=routes({['/api/properties/'+ids.property]:null,['/api/searches/'+ids.search]:null}),api=adapter();
 api.active={kind:'search',id:ids.search};const selected=api.active;
 assert.equal(await api.deleteEntity('property',ids.property),null);assert.equal(api.active,selected);
 api.active={kind:'property',id:ids.property};const propertySelected=api.active;
 await api.deleteEntity('search',ids.search);assert.equal(api.active,propertySelected);
 await api.deleteEntity('property',ids.property);assert.equal(api.active,null);
 assert.equal(calls.length,3);assert.ok(calls.every(call=>call.method==='DELETE'),'Deleting a profile needs no follow-up account read');
});

test('delete acknowledgement cannot clear a newer selection and a failed delete preserves its active profile',async()=>{
 const api=adapter();let accept;globalThis.fetch=async()=>await new Promise(resolve=>{accept=resolve;});
 api.active={kind:'search',id:ids.search};const pending=api.deleteEntity('search',ids.search);
 api.active={kind:'property',id:ids.property};const replacement=api.active;accept(response(null,204));await pending;
 assert.equal(api.active,replacement,'Only the exact deleted active reference is invalidated after acknowledgement');
 const calls=routes({['/api/properties/'+ids.property]:()=>response({message:'Temporary delete failure'},503)});
 await assert.rejects(api.deleteEntity('property',ids.property),error=>error.status===503);assert.equal(api.active,replacement);assert.equal(calls.length,1);
});

test('apartment height and private garden round-trip while the retired shared garden and derived floor state stay inactive',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201)});
 const input={...exactAddress,title:'Kerti lakás',city:'Debrecen',type:'Lakás',price:60,area:60,rooms:3,floor:'0',buildingFloors:'0',privateGarden:'false',sharedGarden:'true',airConditioning:false,isTopFloor:true};
 const saved=await adapter().saveEntity('property',input),body=JSON.parse(calls[0].body);
 assert.deepEqual([body.floor,body.buildingFloors,body.privateGarden,body.sharedGarden,body.airConditioning],[0,0,false,undefined,false]);
 assert.deepEqual([saved.floor,saved.buildingFloors,saved.privateGarden,saved.sharedGarden],[0,0,false,undefined]);
 assert.equal('isTopFloor' in body,false);
 await assert.rejects(adapter().saveEntity('property',{...input,floor:2,buildingFloors:1}),/magasabb/);
 await assert.rejects(adapter().saveEntity('property',{...input,buildingFloors:true}),/épület/);
 assert.equal(calls.length,1);
});

test('new search requirements serialize as opt-in booleans and old responses keep absent amenities unrestricted',async()=>{
 const calls=routes({'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)});
 const saved=await adapter().saveEntity('search',{title:'Emeleti kerti lakás',city:'Debrecen',type:'Lakás',excludeTopFloor:true,excludeGroundFloorAndBelow:'false',airConditioning:'true',privateGarden:true,sharedGarden:false});
 const body=JSON.parse(calls[0].body);
 assert.deepEqual([body.excludeTopFloor,body.excludeGroundFloorAndBelow,body.airConditioning,body.privateGarden,body.sharedGarden],[true,false,true,true,undefined]);
 assert.deepEqual([saved.excludeTopFloor,saved.excludeGroundFloorAndBelow,saved.airConditioning,saved.privateGarden,saved.sharedGarden],[true,false,true,true,undefined]);
 const calls2=routes(accountRoutes());const old=(await adapter().getState()).searches[0];
 assert.ok(calls2.length);for(const key of ['excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'])assert.equal(old[key],false,key);assert.equal(Object.hasOwn(old,'sharedGarden'),false);
});

test('house saves clear building height and apartment gardens while retaining an all-type aircon requirement',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201),'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)});
 await adapter().saveEntity('property',{...exactAddress,title:'Kertes ház',city:'Debrecen',type:'Ház',price:60,area:80,rooms:3,lotArea:400,floor:5,buildingFloors:2,privateGarden:true,sharedGarden:true,airConditioning:true});
 const p=JSON.parse(calls[0].body);assert.deepEqual([p.floor,p.buildingFloors,p.privateGarden,p.sharedGarden,p.airConditioning],[null,null,null,undefined,true]);
 await adapter().saveEntity('search',{title:'Ház',city:'Debrecen',type:'Ház',excludeTopFloor:true,excludeGroundFloorAndBelow:true,airConditioning:true,privateGarden:true,sharedGarden:true});
 const q=JSON.parse(calls[1].body);assert.deepEqual([q.excludeTopFloor,q.excludeGroundFloorAndBelow,q.airConditioning,q.privateGarden,q.sharedGarden],[false,false,true,false,undefined]);
});

test('new public match detail keys preserve server facts and discard unrelated or private metadata',async()=>{
 const keys=['excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden','sharedGarden'];
 routes({'/api/feed':{items:[{property:{...property,buildingFloors:3,privateGarden:false,sharedGarden:true},searchRequest:search,matchDetails:[...keys.map(key=>({key,label:key,expected:'Van',actual:'Nincs',matches:false})),{key:'addressDetails',label:'private',expected:'private',actual:'private',matches:false}]}]}});
 const api=adapter();api.active={kind:'search',id:ids.search};const feed=await api.feed();
 assert.deepEqual(feed[0].matchDetails.map(x=>x.key),keys.filter(key=>key!=='sharedGarden'));assert.equal(feed[0].privateGarden,false);assert.equal(Object.hasOwn(feed[0],'sharedGarden'),false);assert.equal(feed[0].buildingFloors,3);
});


test('old keyed creation payloads preserve retired garden bytes while returned facts remain inactive',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201),'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)});
 const creationRequestId='1252f520-aefe-4a9c-b1b6-932ef64fe38a';
 const p={...exactAddress,title:'Korábbi lezárt kerti lakás',city:'Debrecen',type:'Lakás',price:60,area:60,rooms:3,sharedGarden:'true'};
 const saved=await adapter().saveEntity('property',p,undefined,{creationRequestId});
 assert.equal(JSON.parse(calls[0].body).sharedGarden,true,'The original keyed request must retain its hashed boolean');assert.equal(Object.hasOwn(saved,'sharedGarden'),false);
 const q={title:'Korábbi lezárt keresés',city:'Debrecen',type:'Lakás',sharedGarden:true};
 const search=await adapter().saveEntity('search',q,undefined,{creationRequestId});
 assert.equal(JSON.parse(calls[1].body).sharedGarden,true);assert.equal(Object.hasOwn(search,'sharedGarden'),false);
 await adapter().saveEntity('search',{...q,type:'Ház'},undefined,{creationRequestId});assert.equal(JSON.parse(calls[2].body).sharedGarden,false,'The old house serialization also ignored shared garden');
 await adapter().saveEntity('property',p);assert.equal(Object.hasOwn(JSON.parse(calls[3].body),'sharedGarden'),false,'Ordinary creates have no retired preference');
 await adapter().saveEntity('search',q);assert.equal(Object.hasOwn(JSON.parse(calls[4].body),'sharedGarden'),false);
});


test('raised floor and an upper-range choice round-trip without losing old exact heights',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201),'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)});
 const base={...exactAddress,title:'Magasföldszinti otthon',locationId:'city:Debrecen',type:'Lakás',price:60,area:60,rooms:3};
 const raised=await adapter().saveEntity('property',{...base,floor:0.5,buildingFloors:0});assert.equal(raised.floor,0.5);assert.equal(raised.floorIsUpperRange,false);
 const grouped=await adapter().saveEntity('property',{...base,floor:9,floorIsUpperRange:true,buildingFloors:12});assert.equal(grouped.floorIsUpperRange,true);
 const exact=await adapter().saveEntity('property',{...base,floor:12,floorIsUpperRange:false,buildingFloors:12});assert.equal(exact.floor,12);assert.equal(exact.floorIsUpperRange,false);
 await assert.rejects(adapter().saveEntity('property',{...base,floor:8,floorIsUpperRange:true}),/9 vagy/);
 const q={title:'Régebbi emeleti keresés',locationIds:['city:Debrecen'],type:'Lakás',floors:[11]};
 const key='1252f520-aefe-4a9c-b1b6-932ef64fe38a';
 const replay=await adapter().saveEntity('search',q,undefined,{creationRequestId:key});assert.deepEqual(JSON.parse(calls[3].body).floors,[11],'A frozen old input keeps its original wire hash');assert.deepEqual(replay.floors,[8]);
 await adapter().saveEntity('search',q);assert.deepEqual(JSON.parse(calls[4].body).floors,[8],'Ordinary writes use the current eighth-plus key');
});

test('ordinary entity writes reject obfuscated description contacts before sending requests while old keyed receipts remain replayable',async()=>{
 const calls=routes({'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)});
 const base={title:'Elérhetőség nélküli keresés',locationIds:['city:Debrecen'],type:'Lakás'};
 await assert.rejects(adapter().saveEntity('search',{...base,description:'Anna kukac pelda pont hu'}),/Elérhetőséget/);assert.equal(calls.length,0);
 await adapter().saveEntity('search',{...base,description:'Világos, 60 négyzetméteres lakást keresek.',moveIn:''});assert.equal(JSON.parse(calls[0].body).moveIn,'');
 await adapter().saveEntity('search',{...base,description:'Anna kukac pelda pont hu'},undefined,{creationRequestId:'1252f520-aefe-4a9c-b1b6-932ef64fe38a'});assert.equal(calls.length,2,'The server must be able to acknowledge an old successful creation before applying the new policy');
});

test('new seller controls retain true, false and unknown values and send privacy/certificate facts explicitly',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201)});
 for(const balcony of [null,false,true]){
  const result=await adapter().saveEntity('property',{...exactAddress,title:'Részletes otthon',locationId:'city:Debrecen',type:'Lakás',price:80,area:60,rooms:3,balcony,hideStreet:false,hideHouseNumber:false,isAttic:false,energyRating:'A+',energyRatingScheme:'2023',heatingType:'Gázcirkó'});
  const body=JSON.parse(calls.at(-1).body);assert.equal(body.balcony,balcony);assert.equal(result.balcony,balcony);
  assert.equal(body.hideStreet,false);assert.equal(body.hideHouseNumber,false);assert.equal(body.isAttic,false);assert.equal(body.energyRatingScheme,'2023');assert.equal(body.heatingType,'Gázkazán / cirkó');
 }
 const result=await adapter().saveEntity('property',{...exactAddress,title:'Rejtett cím',locationId:'city:Debrecen',price:80,area:60,rooms:3,hideStreet:true,hideHouseNumber:false});
 assert.equal(JSON.parse(calls.at(-1).body).hideHouseNumber,true);assert.equal(result.hideHouseNumber,true);
});

test('frozen creations replay their historical heating labels and do not invent newly added request fields',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201),'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)});
 const creationRequestId='aa853da8-ac30-4b3d-8d3c-a6d348ffda09';
 const saved=await adapter().saveEntity('property',{...exactAddress,title:'Régi piszkozat',locationId:'city:Debrecen',price:80,area:60,rooms:3,heatingType:'Gázcirkó',secondaryHeatingType:'Klíma'},undefined,{creationRequestId});
 const body=JSON.parse(calls[0].body);assert.equal(body.heatingType,'Gázcirkó');assert.equal(body.secondaryHeatingType,'Klíma');assert.equal(saved.heatingType,'Gázkazán / cirkó');
 for(const field of ['hideStreet','hideHouseNumber','isAttic','energyRatingScheme'])assert.equal(Object.hasOwn(body,field),false);
 await adapter().saveEntity('search',{title:'Régi keresési piszkozat',locationIds:['city:Debrecen'],heatingTypes:['Gázcirkó','Klíma']},undefined,{creationRequestId});
 assert.deepEqual(JSON.parse(calls[1].body).heatingTypes,['Gázcirkó','Klíma']);
});

test('anonymous detail reads whitelist every public field, convert prices once and honor address visibility',async()=>{
 const key='property-'+'a'.repeat(64);globalThis.OTTHONRA_CONFIG={mode:'api'};globalThis.location={origin:'https://dev.otthonra.hu'};globalThis.localStorage=storage();globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({baseUrl:'https://private.example.hu',token:'NEVER-SEND'}));
 const base={kind:'property',key,sourceKey:key,title:'Világos otthon',ownerFirstName:'Anna',ownerAccountType:'agent',listing:{type:'Lakás',description:'Kellemes, világos otthon.',price:85000000,area:62,rooms:2.5,location:'Debrecen',city:'Debrecen',street:'Titkos utca',houseNumber:'18/A',address:'Titkos utca 18/A',hideStreet:true,hideHouseNumber:false,energyRating:'B',energyRatingScheme:'2023',balcony:null,isAttic:true,images:['https://images.example.hu/home.jpg','javascript:secret'],ownerId:'PRIVATE-ID',email:'PRIVATE-EMAIL',phone:'PRIVATE-PHONE',addressDetails:{latitude:47.5,longitude:19.1}},prefill:{type:'Lakás',locations:[locations.find(x=>x.id==='city:Debrecen')],price:85000000,area:62,rooms:2.5,energyRating:'B',energyRatingScheme:'2023'}};
 let captured;globalThis.fetch=async(url,options)=>{captured={url,options};return response(base);};
 const detail=await fetchPublicListing('property',key);assert.equal(captured.url,`https://dev.otthonra.hu/api/public/listings/property/${key}`);assert.equal(captured.options.headers.Authorization,undefined);
 assert.equal(detail.listing.price,85);assert.equal(detail.prefill.price,85);assert.equal(detail.listing.balcony,null);assert.equal(detail.listing.address,'');assert.equal(detail.listing.houseNumber,'');assert.equal(detail.listing.hideHouseNumber,true);
 assert.deepEqual(detail.listing.images,['https://images.example.hu/home.jpg']);assert.doesNotMatch(JSON.stringify(detail),/PRIVATE-|Titkos|18\/A|latitude|longitude|addressDetails/);
 base.listing.hideStreet=false;base.listing.hideHouseNumber=true;
 const streetOnly=await fetchPublicListing('property',key);assert.equal(streetOnly.listing.address,'Titkos utca');assert.equal(streetOnly.listing.houseNumber,'');
 base.listing.hideHouseNumber=false;assert.equal((await fetchPublicListing('property',key)).listing.address,'Titkos utca 18/A');
});

test('search detail cloning retains optional criteria without advertiser prose, identities or repeated HUF conversion',async()=>{
 const key='search-'+'b'.repeat(64),city=locations.find(x=>x.id==='city:Debrecen');globalThis.OTTHONRA_CONFIG={mode:'api'};globalThis.location={origin:'https://dev.otthonra.hu'};
 const source={type:'Lakás',locations:[city],minPrice:50000000,maxPrice:90000000,minArea:55,maxArea:95,minRooms:1.5,maxRooms:4,heatingTypes:['Gázcirkó'],atticPreference:'exclude',minEnergyRating:'C',description:'Világos otthont keresek.',moveIn:'Azonnal',financing:'Önerő',balcony:true};
 globalThis.fetch=async()=>response({kind:'search',key,sourceKey:key,title:'Keresésem',ownerFirstName:'Péter',listing:{...source,ownerId:'PRIVATE'},prefill:source,clonePrefill:source});
 const detail=await fetchPublicListing('search',key);assert.equal(detail.listing.maxPrice,90);assert.equal(detail.clonePrefill.maxPrice,90);assert.equal(detail.clonePrefill.minPrice,50);assert.equal(detail.clonePrefill.minRooms,2);assert.equal(Object.hasOwn(detail.clonePrefill,'description'),false);assert.equal(detail.listing.description,source.description);assert.equal(detail.clonePrefill.atticPreference,'exclude');assert.equal(detail.clonePrefill.minEnergyRating,'C');assert.deepEqual(detail.clonePrefill.heatingTypes,['Gázkazán / cirkó']);assert.doesNotMatch(JSON.stringify(detail),/PRIVATE|ownerId/);
});

test('missing or malformed anonymous listings fail without demo fallback or private authentication',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api'};globalThis.location={origin:'https://dev.otthonra.hu'};let count=0;
 globalThis.fetch=async()=>{count++;return response({message:'A hirdetés nem található.'},404);};
 await assert.rejects(fetchPublicListing('property','property-'+'a'.repeat(64)),error=>error.status===404);assert.equal(count,1);
 for(const [kind,key]of [['private','search-'+'a'.repeat(64)],['property','../private'],['search','property-'+'a'.repeat(64)]])await assert.rejects(fetchPublicListing(kind,key),/hirdetés/);
 assert.equal(count,1);
});

test('own public budget round-trips in HUF while invalid public caps are rejected before network writes',async()=>{
 const calls=routes({'/api/searches':options=>response({...search,...JSON.parse(options.body)},201)});
 const api=adapter(),data={title:'Védett árkeret',locationIds:['city:Debrecen'],type:'Lakás',minPrice:20,maxPrice:80,publicMaxPrice:70,minArea:20};
 const saved=await api.saveEntity('search',data);assert.equal(saved.maxPrice,80);assert.equal(saved.publicMaxPrice,70);
 assert.equal(JSON.parse(calls[0].body).maxPrice,80000000);assert.equal(JSON.parse(calls[0].body).publicMaxPrice,70000000);
 for(const publicMaxPrice of [-1,0,19,81,'rossz'])await assert.rejects(api.saveEntity('search',{...data,publicMaxPrice}),/publikus maximumár/);
 await assert.rejects(api.saveEntity('search',{...data,maxPrice:2000000,publicMaxPrice:1000001}),/publikus maximumár/);
 assert.equal(calls.length,1);
 await api.saveEntity('search',{...data,publicMaxPrice:null});assert.equal(JSON.parse(calls[1].body).publicMaxPrice,null);
 const old={...data};delete old.publicMaxPrice;await api.saveEntity('search',old);assert.equal('publicMaxPrice' in JSON.parse(calls[2].body),false,'Old frozen creation payloads must keep their old shape');
});

test('API adapter retains private budget only for the owner, including history and matches',async()=>{
 const protectedSearch={...search,maxPrice:123456000,publicMaxPrice:70000000};
 routes(accountRoutes({'/api/me/entities':{searches:[protectedSearch],properties:[],decisions:[{id:'decision',actorId:ids.search,propertyId:ids.property,searchId:ids.search,searchRequest:protectedSearch}]},'/api/matches':[{...match,searchRequest:protectedSearch}]}));
 const api=adapter(),own=await api.getState();assert.equal(own.searches[0].maxPrice,123.456);assert.equal(own.searches[0].publicMaxPrice,70);
 assert.equal(own.decisions[0].search.maxPrice,123.456);assert.equal('searchRequest' in own.decisions[0],false);
 assert.equal((await api.matches())[0].search.maxPrice,123.456);
 const foreign={...protectedSearch,ownerId:'other'};
 routes(accountRoutes({'/api/me/entities':{searches:[],properties:[],decisions:[{id:'d',actorId:ids.property,propertyId:ids.property,searchId:ids.search,searchRequest:foreign}]},'/api/matches':[{...match,searchRequest:foreign}],'/api/feed':{active:{kind:'property',id:ids.property},items:[{search:foreign,propertyId:ids.property,searchId:ids.search,score:93}]}}));
 const foreignState=await api.getState();api.active={kind:'property',id:ids.property};
 for(const row of [foreignState.decisions[0].search,(await api.matches())[0].search,(await api.feed())[0]]){assert.equal(row.maxPrice,70);assert.equal('publicMaxPrice' in row,false);}
 assert.equal(JSON.stringify(await api.matches()).includes('123456000'),false);
});

test('anonymous details and public search-copy seeds never reuse a supplied private cap',()=>{
 const key='search-'+'a'.repeat(64),value={kind:'search',sourceKey:key,title:'Védett keresés',listing:{type:'Lakás',locations:['Debrecen'],maxPrice:123456000,publicMaxPrice:70000000},prefill:{type:'Lakás',locations:[locations.find(x=>x.id==='city:Debrecen')],maxPrice:123456000,publicMaxPrice:70000000},clonePrefill:{type:'Lakás',locations:[locations.find(x=>x.id==='city:Debrecen')],maxPrice:123456000,publicMaxPrice:70000000}};
 const data=publicListingFromApi('search',key,value);assert.equal(data.listing.maxPrice,70);assert.equal(data.prefill.maxPrice,70);assert.equal(data.clonePrefill.maxPrice,70);assert.equal(data.clonePrefill.publicMaxPrice,null);assert.equal(data.clonePrefill.hideMaxPrice,false);
 assert.equal(JSON.stringify(data).includes('123456000'),false);assert.equal(JSON.stringify(data).includes('123.456'),false);
});

test('registration and profile writes require a trimmed phone without sending empty contact data',async()=>{
 globalThis.localStorage=storage();const calls=routes(accountRoutes({'/api/auth/register':{accessToken:'registered-with-phone'},'/api/me':options=>response({...profile,...(options.body?JSON.parse(options.body):{})})}));
 for(const phone of [undefined,null,'',' \t ',false,12345,'1'.repeat(41)]){
  await assert.rejects(connectApi('https://api.example.hu','phone@example.hu','password1234',{name:'Telefonszámos Anna',phone}),/telefonszám/);
 }
 assert.equal(calls.length,0,'Invalid registration does not send credentials or replace a session');
 const api=await connectApi('https://api.example.hu','phone@example.hu','password1234',{name:'Telefonszámos Anna',phone:'  +36 30 555 0199  '});
 assert.equal(JSON.parse(calls[0].body).phone,'+36305550199');
 const before=calls.length;
 for(const phone of [undefined,null,'','  '])await assert.rejects(api.updateProfile({name:'Telefonszámos Anna',email:'phone@example.hu',phone}),/telefonszám/);
 assert.equal(calls.length,before);
 await api.updateProfile({name:'Telefonszámos Anna',email:'phone@example.hu',phone:' +36 30 555 0188 '});
 assert.equal(JSON.parse(calls.at(-1).body).phone,'+36305550188');
});

test('listing context retains authoritative scores, pair identifiers and safe public links',async()=>{
 const key='property-'+'e'.repeat(64),searchKey='search-'+'d'.repeat(64);
 const raw={available:true,active:{kind:'search',id:ids.search,title:'Saját keresésem',type:'Lakás',locations:['Budapest'],locationIds:['city:Budapest'],maxPrice:85000000,minArea:50,phone:'PRIVATE-CONTEXT'},
  item:{property:{...property,publicListingKey:key,addressDetails:{latitude:47.5,provider:'PRIVATE-PROVIDER'}},searchRequest:{...search,publicListingKey:searchKey},compatibilityScore:73,isExact:false,propertyId:ids.property,searchRequestId:ids.search},
  compatible:true,isExact:false,compatibilityScore:73,myDecision:null,matchId:null,likeCost:2,credits:12,canDecide:true,requiresApproximateConsent:true,hasUnseenExact:false};
 const calls=routes({['/api/listings/property/'+key+'/context']:raw});
 const context=await adapter().getListingContext('property',key);
 assert.equal(context.active.maxPrice,85);assert.equal(context.compatibilityScore,73);assert.equal(context.item.score,73);assert.equal(context.item.price,72.9);
 assert.equal(context.item.publicListingKey,key);assert.deepEqual(context.item.pair,{propertyId:ids.property,searchId:ids.search});assert.equal(context.canDecide,true);assert.equal(context.requiresApproximateConsent,true);
 assert.equal(calls[0].headers.Authorization,'Bearer sample-token');assert.doesNotMatch(JSON.stringify(context),/PRIVATE-CONTEXT|PRIVATE-PROVIDER|latitude/);
 assert.equal(listingContextFromApi('property',{...raw,hasUnseenExact:true}).canDecide,true,'Legacy discovery metadata does not block a valid direct-detail decision');
 assert.equal(listingContextFromApi('property',{...raw,matchId:'already-matched'}).canDecide,false);
 assert.equal(listingContextFromApi('property',{...raw,myDecision:'liked'}).canDecide,false);
 assert.equal(listingContextFromApi('property',{...raw,available:false}).canDecide,false);
 assert.equal(listingContextFromApi('property',{...raw,item:{...raw.item,property:{...property,publicListingKey:searchKey}}}).item.publicListingKey,null);
 assert.equal(listingContextFromApi('property',{...raw,active:{...raw.active,kind:'property'}}).canDecide,false);
 await assert.rejects(adapter().getListingContext('property','search-'+'d'.repeat(64)),/hirdetés/);
});
test('public detail retains only the safe pending incoming receipt fields in its existing read',async()=>{
 const key='property-'+'e'.repeat(64),at='2026-12-13T10:00:00.000Z',raw={available:true,active:{kind:'search',id:ids.search,title:'Saját keresésem'},item:{property:{...property,publicListingKey:key},propertyId:ids.property,searchRequestId:ids.search,likedYou:true,incomingDecisionId:ids.match,incomingSeenAt:at,recipientSeenAt:'PRIVATE-RAW',viewerId:'PRIVATE-VIEWER'},compatible:true,isExact:true,compatibilityScore:100,canDecide:true};
 const calls=routes({['/api/listings/property/'+key+'/context']:raw}),context=await adapter().getListingContext('property',key);assert.equal(context.item.incomingDecisionId,ids.match);assert.equal(context.item.incomingSeenAt,at);assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');assert.doesNotMatch(JSON.stringify(context),/PRIVATE|recipientSeenAt|viewerId|email|phone/);
 assert.equal(listingContextFromApi('property',{...raw,item:{...raw.item,incomingSeenAt:'invalid'}},key).item.incomingSeenAt,null);
});
test('public context retains zero percent and explicit failed criteria even when the pair is ineligible',()=>{
 const key='property-'+'e'.repeat(64),details=[{key:'type',label:'Ingatlan típusa',expected:'Ház',actual:'Lakás',matches:false},{key:'price',label:'Ár',expected:'90 M Ft-ig',actual:'72,9 M Ft',matches:true}],raw={active:{kind:'search',id:ids.search},available:true,item:{property:{...property,publicListingKey:key},propertyId:ids.property,searchRequestId:ids.search,compatibilityScore:0,matchDetails:details},compatibilityScore:0,compatible:false,isExact:false,canDecide:false};const context=listingContextFromApi('property',raw,key);assert.equal(context.compatibilityScore,0);assert.equal(context.item.score,0);assert.deepEqual(context.item.matchDetails,details);assert.equal(context.canDecide,false);
});

test('listing profile pages keep owner budgets, authoritative scores and bounded authenticated pagination',async()=>{
 const key='property-'+'e'.repeat(64),calls=[],controller=new AbortController();
 globalThis.fetch=async(url,options)=>{calls.push({url,...options});return response({kind:'search',offset:50,limit:50,total:101,hasMore:true,items:[
  {profile:{kind:'search',id:ids.search,title:'Másik saját keresésem',type:'Lakás',locations:['Budapest'],locationIds:['city:Budapest'],minPrice:55000000,maxPrice:85000000,minArea:50,phone:'PRIVATE PROFILE PHONE',privateAddress:'PRIVATE ADDRESS'},score:73,isExact:false,compatible:true,isActive:false},
  {profile:{kind:'search',id:'house-search',title:'Saját házkeresésem',type:'Ház'},score:99,isExact:true,compatible:false,isActive:false},
  {profile:{kind:'property',id:ids.property,title:'Wrong kind'},score:100,isExact:true,compatible:true,isActive:true}
 ]});};
 const page=await adapter().getListingProfiles('property',key,{offset:50,limit:50,signal:controller.signal});
 assert.equal(calls.length,1);assert.equal(calls[0].url,`https://api.example.hu/api/listings/property/${key}/profiles?offset=50&limit=50`);assert.equal(calls[0].method,'GET');assert.equal(calls[0].headers.Authorization,'Bearer sample-token');assert.ok(calls[0].signal instanceof AbortSignal);assert.equal(calls[0].signal.aborted,false);
 assert.equal(page.kind,'search');assert.equal(page.offset,50);assert.equal(page.limit,50);assert.equal(page.total,101);assert.equal(page.hasMore,true);assert.equal(page.items.length,2);
 assert.equal(page.items[0].profile.minPrice,55);assert.equal(page.items[0].profile.maxPrice,85);assert.equal(page.items[0].score,73);assert.equal(page.items[0].isExact,false);assert.equal(page.items[1].score,0);assert.equal(page.items[1].isExact,false);assert.doesNotMatch(JSON.stringify(page),/PRIVATE PROFILE PHONE|PRIVATE ADDRESS/);
 const before=calls.length;await assert.rejects(adapter().getListingProfiles('property','../private'),/hirdetés/);await assert.rejects(adapter().getListingProfiles('property',key,{offset:-1}),/lapozás|offset|érvényes/i);assert.equal(calls.length,before,'Invalid listing keys and pagination fail before network access');
});

test('property profile summaries and malformed profile pages cannot leak arbitrary fields or pagination',()=>{
 const page=listingProfilesFromApi('search',{kind:'property',offset:-10,limit:1000,total:-5,hasMore:true,items:[
  {profile:{kind:'property',id:ids.property,title:'Saját lakás',type:'Lakás',price:72900000,email:'PRIVATE EMAIL',latitude:47.5},score:1000,isExact:true,compatible:true,isActive:true},
  {profile:{kind:'property',id:'second',title:'Másik lakás'},score:-10,isExact:false,compatible:true},
  {profile:{kind:'property',title:'Missing ID'},score:100,compatible:true}
 ]},{offset:0,limit:50});
 assert.equal(page.kind,'property');assert.equal(page.items.length,2);assert.equal(page.items[0].profile.price,72.9);assert.equal(page.items[0].score,100);assert.equal(page.items[1].score,0);assert.equal(page.items[0].isActive,true);assert.equal(page.offset,0);assert.equal(page.limit,50);assert.equal(page.total,2);assert.equal(page.hasMore,false);assert.doesNotMatch(JSON.stringify(page),/PRIVATE EMAIL|latitude/);
 for(const unavailableReason of ['own_listing','agent_pair_forbidden'])assert.equal(listingProfilesFromApi('property',{items:[],unavailableReason}).unavailableReason,unavailableReason);
 assert.equal(listingProfilesFromApi('property',{items:[],unavailableReason:'ARBITRARY PRIVATE REASON'}).unavailableReason,null);
});

test('listing profile reads preserve expired-session and cancellation semantics without activation',async()=>{
 const key='property-'+'e'.repeat(64);let calls=0;
 globalThis.fetch=async()=>{calls++;return response({message:'A munkamenet lejárt.'},401);};
 await assert.rejects(adapter().getListingProfiles('property',key),error=>error.status===401);
 const controller=new AbortController();controller.abort();await assert.rejects(adapter().getListingProfiles('property',key,{signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(calls,1);
});

test('listing map descriptors use an anonymous endpoint and whitelist geometry references or a Google address link',async()=>{
 globalThis.OTTHONRA_CONFIG={mode:'api'};globalThis.location={origin:'https://dev.otthonra.hu'};
 const key='property-'+'e'.repeat(64),place=locations.find(item=>item.kind==='city');
 assert.ok(place);
 let value={kind:'property',available:true,locationIds:[place.id,place.id,'street-not-public','not-a-location'],externalUrl:null,latitude:47.5,privateAddress:'PRIVATE-ADDRESS'};
 const calls=routes({['/api/public/listings/property/'+key+'/map']:()=>response(value)});
 let map=await getListingMap('property',key);assert.deepEqual(map,{kind:'property',available:true,locationIds:[place.id],externalUrl:null});assert.equal(calls[0].headers.Authorization,undefined);
 value={...value,locationIds:[],externalUrl:'https://www.google.com/maps/search/?api=1&query=Budapest%20N%C3%A1dor%20utca%2012'};
 map=await getListingMap('property',key);assert.equal(map.available,true);assert.match(map.externalUrl,/google\.com\/maps\/search/);
 for(const externalUrl of ['javascript:alert(1)','https://evil.test/maps?token=PRIVATE','https://www.google.com.evil.test/maps','https://user:secret@www.google.com/maps','https://www.google.com/search']){
  value={...value,externalUrl};assert.equal((await getListingMap('property',key)).available,false);
 }
 value={kind:'search',available:false,locationIds:[]};assert.equal((await getListingMap('property',key)).available,false);
 await assert.rejects(getListingMap('property','../secret'),/hirdetés/);
});

test('configured API map reads retain their API origin without attaching the private session token',async()=>{
 const key='property-'+'e'.repeat(64),place=locations.find(item=>item.kind==='city');
 let captured;
 globalThis.OTTHONRA_CONFIG=undefined;
 globalThis.fetch=async(url,options)=>{captured={url,options};return response({kind:'property',available:true,locationIds:[place.id]});};
 const map=await adapter().getListingMap('property',key);
 assert.equal(captured.url,`https://api.example.hu/api/public/listings/property/${key}/map`);assert.equal(captured.options.headers.Authorization,undefined);assert.equal(map.available,true);
});

test('matched listing contacts are authenticated, target-bound and strictly projected',async()=>{
 const key='property-'+'a'.repeat(64),searchKey='search-'+'b'.repeat(64),raw={connected:true,matchId:ids.match,
  contact:{id:'other',name:'Kovács Péter',email:'peter@example.test',phone:'+36 30 555 0101',accountType:'agent',passwordHash:'PRIVATE-HASH',token:'PRIVATE-TOKEN'},
  property:{id:ids.property,title:'A kapcsolódó ingatlan',publicListingKey:key,latitude:47.5,addressDetails:{secret:'PRIVATE-ADDRESS'}},
  searchRequest:{id:ids.search,title:'Saját keresésem',publicListingKey:searchKey,maxPrice:123456789,privateBudget:'PRIVATE-BUDGET'},
  ownerPhone:'PRIVATE-OUTSIDE-CONTACT'};
 const calls=routes({['/api/listings/property/'+key+'/connection']:raw});
 const connection=await adapter().getListingConnection('property',key);
 assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');assert.equal(calls[0].headers.Authorization,'Bearer sample-token');
 assert.equal(connection.connected,true);assert.equal(connection.matchId,ids.match);assert.equal(connection.contact.email,'peter@example.test');assert.equal(connection.contact.accountType,'agent');
 assert.deepEqual(Object.keys(connection.contact).sort(),['accountType','email','id','name','phone']);
 assert.deepEqual(Object.keys(connection.property).sort(),['id','publicListingKey','title']);
 assert.doesNotMatch(JSON.stringify(connection),/PRIVATE|latitude|maxPrice|passwordHash|token/);
 for(const value of [{...raw,connected:false},{...raw,matchId:null},{...raw,contact:null},{...raw,property:{...raw.property,publicListingKey:'property-'+'c'.repeat(64)}}]){
  assert.deepEqual(listingConnectionFromApi('property',key,value),{connected:false},'No contact survives an absent, malformed or different-listing receipt');
 }
 const count=calls.length;await assert.rejects(adapter().getListingConnection('search',key),/hirdetés/);assert.equal(calls.length,count);
});


test('active-only match requests are explicit and default conversation reads remain account-wide',async()=>{
 const seen=[];globalThis.fetch=async url=>{seen.push(new URL(url));return response([match]);};
 const api=adapter();assert.equal((await api.matches({activeOnly:true}))[0].id,ids.match);assert.equal(seen[0].pathname,'/api/matches');assert.equal(seen[0].search,'?activeOnly=true');
 assert.equal((await api.matches())[0].partner.name,match.contact.name);assert.equal(seen[1].search,'');
});

test('match cards and chat lists request only their necessary message projection while an exact thread keeps full history',async()=>{
 const calls=[],lastMessage={id:'latest-message',userId:'other',body:'A legutóbbi egyeztetés',createdAt:'2026-12-13T10:00:00Z',readAt:null};
 globalThis.fetch=async(url,options)=>{
  const target=new URL(url),mode=target.searchParams.get('messageMode')||'full';calls.push({target,...options});
  return response([{...match,messagesIncluded:mode==='full',messages:match.messages,...(mode==='full'?{}:{lastMessage})}]);
 };
 const api=adapter(),latest=(await api.matches({activeOnly:true,messageMode:'latest'}))[0];
 assert.deepEqual([...calls[0].target.searchParams],[['activeOnly','true'],['messageMode','latest']]);assert.equal(latest.messagesIncluded,false);assert.deepEqual(latest.messages,[]);assert.equal(latest.lastMessage.senderId,'other');assert.equal(latest.lastMessage.text,lastMessage.body);assert.equal(latest.lastMessage.readAt,null);
 const none=(await api.matches({activeOnly:true,messageMode:'none'}))[0];assert.equal(none.messagesIncluded,false);assert.deepEqual(none.messages,[]);assert.equal(Object.hasOwn(none,'lastMessage'),false,'Matched cards never retain an accidental last-message body either');assert.equal(none.partner.email,match.contact.email);
 const thread=(await api.matches({activeOnly:true,matchId:ids.match}))[0];assert.equal(calls[2].target.searchParams.get('matchId'),ids.match);assert.equal(calls[2].target.searchParams.has('messageMode'),false);assert.equal(thread.messagesIncluded,true);assert.equal(thread.messages[0].text,match.messages[0].text);assert.equal(thread.messages[0].createdAt,match.messages[0].createdAt);
 await api.matches();assert.equal(calls[3].target.search,'','The default account-wide full-history contract remains unchanged');
});

test('exact match query identifiers are bounded and encoded without changing their meaning or exposing a broader fallback',async()=>{
 const calls=[];globalThis.fetch=async(url,options)=>{calls.push({target:new URL(url),...options});return response([]);};
 const api=adapter(),id='match/with space&other=true';assert.deepEqual(await api.matches({messageMode:'latest',activeOnly:true,matchId:id}),[]);
 assert.equal(calls[0].target.pathname,'/api/matches');assert.equal(calls[0].target.searchParams.get('matchId'),id);assert.equal(calls[0].target.searchParams.has('other'),false);
 assert.deepEqual(await api.matches({activeOnly:true,matchId:'not-a-hosted-guid'}),[],'An invalid or unavailable server target stays an empty exact result');
 const before=calls.length;for(const messageMode of [null,'','all','LATEST',false,[]])await assert.rejects(api.matches({messageMode}),/beszélgetés-lekérdezés/);
 for(const matchId of ['',false,1,[], 'x'.repeat(201),'bad\nid'])await assert.rejects(api.matches({matchId}),/beszélgetésazonosító/);
 assert.equal(calls.length,before,'Invalid projections and identifiers do not start HTTP work');
});

test('legacy latest-mode responses keep one actual latest preview while explicit modern emptiness remains authoritative',async()=>{
 const messages=[{...match.messages[0],id:'newest',text:'A legutóbbi üzenet',createdAt:'2026-12-13T10:00:00Z'},{...match.messages[0],id:'older-array-tail',text:'Régi üzenet a tömb végén',createdAt:'2026-12-12T10:00:00Z'}];
 const api=adapter(),calls=routes({'/api/matches':[{...match,messages,unread:2}]}),legacy=(await api.matches({messageMode:'latest'}))[0];
 assert.equal(legacy.lastMessage.id,'newest');assert.equal(legacy.lastMessage.text,'A legutóbbi üzenet');assert.deepEqual(legacy.messages,[]);assert.equal(legacy.messagesIncluded,false);assert.equal(legacy.unread,2);assert.equal(calls.length,1);
 routes({'/api/matches':[{...match,messages,lastMessage:null,messagesIncluded:false}]});const modern=(await api.matches({messageMode:'latest'}))[0];assert.equal(modern.lastMessage,null);assert.deepEqual(modern.messages,[],'An explicitly empty modern preview is never reconstructed from unrelated legacy payload fields');
});


test('structured registration accepts a given name without a family name and sends only canonical names',async()=>{
 globalThis.localStorage=storage();
 const current={...profile,firstName:'Á',lastName:'',name:'Stale private name'};
 const calls=routes(accountRoutes({'/api/auth/register':{accessToken:'structured-names-token'},'/api/me':current}));
 const api=await connectApi('https://api.example.hu','anna@example.hu','abc123',{firstName:' Á ',lastName:'',name:'Ignore this old full name',phone:'06 30 555 0199'});
 assert.deepEqual(JSON.parse(calls[0].body),{firstName:'Á',lastName:'',accountType:'private',phone:'+36305550199',email:'anna@example.hu',password:'abc123'});
 const user=(await api.getState()).user;
 assert.equal(user.firstName,'Á');assert.equal(user.lastName,'');assert.equal(user.name,'Á');
 const before=calls.length;
 await assert.rejects(connectApi('https://api.example.hu','anna@example.hu','abc123',{firstName:'',lastName:'Nagy',name:'Old fallback',phone:'+36305550199'}),/keresztnév/);
 assert.equal(calls.length,before,'An explicit missing given name cannot fall back to the old full-name field');
 await api.updateProfile({firstName:'Anna Mária',lastName:'',email:'anna@example.hu',phone:'+36305550199'});
 assert.deepEqual(JSON.parse(calls.at(-1).body),{firstName:'Anna Mária',lastName:'',email:'anna@example.hu',phone:'+36305550199'});
});

test('API cards preserve a declared multiword given name without admitting family-name fields',async()=>{
 const calls=routes(accountRoutes({'/api/feed':{items:[{...property,ownerFirstName:'Anna Mária',ownerLastName:'PRIVATE FAMILY NAME',lastName:'PRIVATE FAMILY NAME'}]}}));
 const api=adapter(),card=(await api.feed())[0];
 assert.ok(calls.length);assert.equal(card.ownerFirstName,'Anna Mária');
 assert.equal(JSON.stringify(card).includes('PRIVATE FAMILY NAME'),false);
});


test('API feedback prompts preserve an explicit compound given name and discard private surname fields',async()=>{
 routes({'/api/feedback/pending':{feedbackPrompt:{id:'feedback-name',propertyId:ids.property,sellerFirstName:'Anna Mária',sellerLastName:'PRIVATE FAMILY NAME',name:'PRIVATE FULL NAME',expiresAt:'2026-12-10T12:15:00Z'}}});
 const prompt=await adapter().pendingFeedback();
 assert.equal(prompt.sellerFirstName,'Anna Mária');assert.equal(prompt.title,'Segíts Anna Máriának egy visszajelzéssel');
 assert.doesNotMatch(JSON.stringify(prompt),/PRIVATE FAMILY NAME|PRIVATE FULL NAME|sellerLastName/);
});


test('required seller facts block ordinary API writes while a frozen old receipt can retain its original missing fields',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201)});
 const base={...exactAddress,title:'Kötelező eladói adatok',locationId:'city:Debrecen',type:'Lakás',price:40,area:50,rooms:2};
 for(const field of ['condition','floor','buildingFloors'])for(const missing of [undefined,null,''])await assert.rejects(adapter().saveEntity('property',{...base,[field]:missing}),/kötelező/);
 assert.equal(calls.length,0);
 const saved=await adapter().saveEntity('property',{...base,floor:0,buildingFloors:0});assert.equal(saved.floor,0);assert.equal(saved.buildingFloors,0);
 const old={...base,condition:undefined,floor:undefined,buildingFloors:undefined};
 await adapter().saveEntity('property',old,undefined,{creationRequestId:'1252f520-aefe-4a9c-b1b6-932ef64fe38a'});
 const replay=JSON.parse(calls.at(-1).body);assert.equal(replay.condition,'');assert.equal(replay.floor,null);assert.equal(replay.buildingFloors,null);
});

test('land creations and updates share canonical facts without historical residential clauses',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201)});
 const value={...exactAddress,title:'Önálló telek',locationId:'city:Debrecen',type:'Telek',price:40,area:500,rooms:3,condition:'invalid',floor:'invalid',buildingFloors:8,wholeRooms:-1,landType:'Lakóövezeti telek',landPosition:'Belterület',landZone:'Lke',maxBuildability:30,maxBuildingHeight:7.5,landElectricity:'plot',landWater:'street',landGas:'none'};
 const saved=await adapter().saveEntity('property',value);const body=JSON.parse(calls.at(-1).body);
 for(const field of ['landType','landPosition','landZone','maxBuildability','maxBuildingHeight','landElectricity','landWater','landGas'])assert.equal(saved[field],value[field],field);
 assert.deepEqual([body.rooms,body.wholeRooms,body.halfRooms,body.condition,body.floor,body.buildingFloors,body.lotArea],[0,null,null,'',null,null,null]);
 const count=calls.length;await assert.rejects(adapter().saveEntity('property',{...value,landElectricity:'available'}),/telekadat/);assert.equal(calls.length,count);
});

test('message reads send only explicit deduplicated IDs and preserve per-message timestamps',async()=>{
 const messageId='55555555-5555-5555-5555-555555555555',at='2026-12-12T10:00:00Z';
 const calls=routes({'/api/matches':[{...match,unread:2,messages:[{...match.messages[0],id:messageId,readAt:at}]}],['/api/matches/'+ids.match+'/messages/read']:{matchId:ids.match,unread:1}}),api=adapter();
 assert.equal((await api.matches())[0].messages[0].readAt,at);
 assert.deepEqual(await api.markRead(ids.match,[messageId,messageId]),{matchId:ids.match,unread:1});
 const sent=calls.at(-1);assert.equal(sent.method,'POST');assert.equal(sent.headers.Authorization,'Bearer sample-token');assert.deepEqual(JSON.parse(sent.body),{messageIds:[messageId]});
 assert.deepEqual(await api.markRead(ids.match,[]),{matchId:ids.match,unread:1});assert.deepEqual(JSON.parse(calls.at(-1).body),{messageIds:[]});
 const before=calls.length;for(const value of [undefined,null,'all',[null],[''],Array(501).fill(messageId)])await assert.rejects(api.markRead(ids.match,value),/500/);assert.equal(calls.length,before);
});

test('displayed-message acknowledgements abort with the view and never retry an uncertain POST',async()=>{
 const api=adapter(),controller=new AbortController(),pending=[];
 globalThis.fetch=(url,options)=>new Promise(resolve=>pending.push({url,options,resolve}));
 const reading=api.markRead('match/with space',['message-id'],{signal:controller.signal});assert.equal(pending.length,1);assert.match(pending[0].url,/match%2Fwith%20space\/messages\/read$/);
 controller.abort();await assert.rejects(reading,error=>error.code==='API_READ_CANCELLED');assert.equal(pending[0].options.signal.aborted,true);
 pending[0].resolve(response({matchId:'match/with space',unread:0}));await Promise.resolve();assert.equal(pending.length,1);
 await assert.rejects(api.markRead(ids.match,[],{signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(pending.length,1);
});

test('account activity summaries preserve zero profiles and explicit recipient match receipts without fetching conversations',async()=>{
 const at='2026-12-12T10:00:00Z',activity=[{kind:'search',id:ids.search,pendingIncomingLikeCount:4,unreadMessageCount:7,unseenMatchCount:2},{kind:'property',id:ids.property,pendingIncomingLikeCount:0,unreadMessageCount:0,unseenMatchCount:0},{kind:'outsider',id:'foreign',unreadMessageCount:999}];
 const calls=routes(accountRoutes({'/api/me':{...profile,profileActivity:activity},'/api/matches':[{...match,seenAt:at}],'/api/matches/seen':{items:[{id:ids.match,seenAt:at}]}})),api=adapter(),state=await api.getState({includeLedger:false,includeDecisions:false});
 assert.deepEqual(state.profileActivity,activity.slice(0,2));assert.equal(calls.some(call=>call.path==='/api/matches'),false,'Counts are part of the account summary');
 assert.equal((await api.matches())[0].seenAt,at);assert.deepEqual(await api.markMatchesSeen([ids.match,ids.match]),{items:[{id:ids.match,seenAt:at}]});
 const sent=calls.at(-1);assert.equal(sent.method,'POST');assert.equal(sent.headers.Authorization,'Bearer sample-token');assert.deepEqual(JSON.parse(sent.body),{matchIds:[ids.match]});
 const before=calls.length;for(const value of [undefined,null,'all',[null],[''],Array(501).fill(ids.match)])await assert.rejects(api.markMatchesSeen(value),/500/);assert.equal(calls.length,before);
});

test('match-seen acknowledgements cancel only their explicit rendered snapshot without replay',async()=>{
 const api=adapter(),controller=new AbortController(),pending=[];
 globalThis.fetch=(url,options)=>new Promise(resolve=>pending.push({url,options,resolve}));
 const reading=api.markMatchesSeen([ids.match],{signal:controller.signal});assert.equal(pending.length,1);assert.match(pending[0].url,/\/api\/matches\/seen$/);
 controller.abort();await assert.rejects(reading,error=>error.code==='API_READ_CANCELLED');assert.equal(pending[0].options.signal.aborted,true);
 pending[0].resolve(response({items:[{id:ids.match,seenAt:'2026-12-12T10:00:00Z'}]}));await Promise.resolve();assert.equal(pending.length,1);
 await assert.rejects(api.markMatchesSeen([],{signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(pending.length,1);
});

test('listing profile queries are bounded and retain the unfiltered threshold alongside filtered totals',async()=>{
 const key='property-'+'a'.repeat(64),calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url:new URL(url),options});return response({items:[],total:0,unfilteredTotal:14,offset:0,limit:50,hasMore:false});};
 const api=adapter(),page=await api.getListingProfiles('property',key,{q:'  Árnyas otthon  '});assert.equal(calls[0].url.searchParams.get('q'),'Árnyas otthon');assert.equal(page.total,0);assert.equal(page.unfilteredTotal,14);
 await assert.rejects(api.getListingProfiles('property',key,{q:'x'.repeat(121)}),/120/);assert.equal(calls.length,1);
});

test('public mutual connections carry only the viewer first-seen evidence and retain unknown legacy absence',()=>{
 const key='property-'+'a'.repeat(64),value={connected:true,matchId:ids.match,seenAt:'2026-12-12T10:00:00Z',propertySeenAt:'PRIVATE-PARTNER-TIMESTAMP',searchSeenAt:'PRIVATE-PARTNER-TIMESTAMP',contact:{id:'other',name:'Péter'},property:{id:ids.property,title:'Ingatlan',publicListingKey:key},searchRequest:{id:ids.search,title:'Keresés',publicListingKey:'search-'+'b'.repeat(64)}};
 const result=listingConnectionFromApi('property',key,value);assert.equal(result.seenAt,value.seenAt);assert.doesNotMatch(JSON.stringify(result),/PRIVATE-PARTNER/);
 assert.equal(listingConnectionFromApi('property',key,{...value,seenAt:null}).seenAt,null);delete value.seenAt;assert.equal(Object.hasOwn(listingConnectionFromApi('property',key,value),'seenAt'),false);
});


test('listing context admits only authorized fixed-profile connection receipts and keeps exact match IDs separate',async()=>{
 const key='property-'+'a'.repeat(64),otherKey='property-'+'c'.repeat(64),searchKey='search-'+'b'.repeat(64);
 const connection={connected:true,matchId:ids.match,contact:{id:'other',name:'Kovács Péter',email:'peter@example.test',phone:'+36305550101',accountType:'private',token:'PRIVATE-TOKEN'},property:{id:ids.property,title:'Eredeti ingatlan',publicListingKey:key,coordinates:'PRIVATE-POINT'},searchRequest:{id:'old-own-search',title:'Korábbi keresésem',publicListingKey:searchKey,maxPrice:123456789}};
 const raw={available:true,active:{kind:'search',id:ids.search,title:'Másik keresésem',publicListingKey:'search-'+'d'.repeat(64)},item:{property:{...property,publicListingKey:key},searchRequest:search,propertyId:ids.property,searchRequestId:ids.search},compatible:true,isExact:true,canDecide:true,unavailableReason:'already_connected',matchId:null,existingConnection:connection};
 const calls=routes({['/api/listings/property/'+key+'/context']:raw}),context=await adapter().getListingContext('property',key);
 assert.equal(calls.length,1);assert.equal(context.canDecide,false);assert.equal(context.unavailableReason,'already_connected');assert.equal(context.matchId,null);assert.equal(context.existingConnection.matchId,ids.match);assert.equal(context.existingConnection.searchRequest.id,'old-own-search');
 assert.equal(context.active.publicListingKey,raw.active.publicListingKey);assert.doesNotMatch(JSON.stringify(context),/PRIVATE|123456789/);
 const inverse={...raw,existingConnection:{...connection,property:{...connection.property,id:'old-other-property',publicListingKey:otherKey},searchRequest:{...connection.searchRequest,id:ids.search}}};
 const inverted=listingContextFromApi('property',inverse,key);assert.equal(inverted.existingConnection.property.publicListingKey,otherKey);assert.equal(inverted.existingConnection.searchRequest.id,ids.search);assert.equal(inverted.canDecide,false);assert.equal(inverted.matchId,null);
 assert.deepEqual(listingConnectionFromApi('property',key,inverse.existingConnection),{connected:false},'The standalone contact endpoint remains strictly bound to the viewed listing');
 for(const value of [
  {...inverse,existingConnection:{...inverse.existingConnection,searchRequest:{...connection.searchRequest,id:'unrelated-own-search'}}},
  {...raw,existingConnection:{...connection,contact:{...connection.contact,id:'different-owner'}}},
  {...raw,existingConnection:{...connection,searchRequest:{...connection.searchRequest,publicListingKey:key}}},
  {...raw,existingConnection:{...connection,property:{...connection.property,id:''}}},
  {...raw,existingConnection:{...connection,connected:false}},
  {...raw,available:false},
  {...raw,item:{...raw.item,property:{...raw.item.property,publicListingKey:otherKey}}},
  {...raw,active:null},
  {...raw,active:{...raw.active,kind:'property'}}
 ]){const rejected=listingContextFromApi('property',value,key);assert.equal(rejected.existingConnection,undefined);assert.equal(rejected.canDecide,false,'Even a malformed connection cannot reenable a server-blocked decision');}
 assert.equal(listingContextFromApi('property',raw).existingConnection,undefined,'Unbound projections must not disclose a cross-profile contact');
 const searchListingKey='search-'+'f'.repeat(64),sellerConnection={...connection,property:{...connection.property,id:'old-own-property'},searchRequest:{...connection.searchRequest,id:ids.search,publicListingKey:searchListingKey}};
 const seller={...raw,active:{kind:'property',id:ids.property,title:'Másik saját ingatlanom'},item:{property,searchRequest:{...search,ownerId:'other',publicListingKey:searchListingKey},propertyId:ids.property,searchRequestId:ids.search},existingConnection:sellerConnection};
 assert.equal(listingContextFromApi('search',seller,searchListingKey).existingConnection.matchId,ids.match);
 const sellerInverse={...seller,existingConnection:{...sellerConnection,property:{...sellerConnection.property,id:ids.property},searchRequest:{...sellerConnection.searchRequest,id:'old-search',publicListingKey:searchKey}}};
 assert.equal(listingContextFromApi('search',sellerInverse,searchListingKey).existingConnection.searchRequest.id,'old-search');
});

test('listing entry reads one authenticated summary and strictly projects globally ranked own-profile cards',async()=>{
 const key='property-'+'a'.repeat(64),searchKey='search-'+'b'.repeat(64);
 const option=(id,score,extra={})=>({profile:{kind:'search',id,title:'Saját keresésem',type:'Lakás',locations:['Budapest'],maxPrice:85000000,publicListingKey:searchKey,password:'PRIVATE-SECRET',email:'PRIVATE-EMAIL'},score,compatible:true,isExact:score===100,isActive:false,alreadyConnected:false,matchDetails:[{key:'area',label:'Alapterület',expected:'Legalább 60 m²',actual:'50 m²',matches:false}],...extra});
 const raw={kind:'search',active:option(ids.search,75,{isActive:true}),alternatives:[option('best-own',100),option('second-own',90)],total:77,connection:null};
 const calls=routes({['/api/listings/property/'+key+'/entry']:raw}),summary=await adapter().getListingEntry('property',key);
 assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');assert.equal(calls[0].headers.Authorization,'Bearer sample-token');assert.equal(summary.total,77);assert.equal(summary.active.profile.maxPrice,85);assert.equal(summary.active.profile.publicListingKey,searchKey);assert.deepEqual(summary.alternatives.map(row=>row.score),[100,90]);assert.equal(summary.alternatives[0].matchDetails[0].actual,'50 m²');assert.doesNotMatch(JSON.stringify(summary),/PRIVATE|password|email/);
 const connected={connected:true,matchId:ids.match,contact:{id:'other',name:'Péter',email:'contact@example.test',phone:'+36305550101'},property:{id:ids.property,title:'Forrás ingatlan',publicListingKey:key},searchRequest:{id:ids.search,title:'Saját keresésem',publicListingKey:searchKey}};
 assert.equal(listingEntryFromApi('property',key,{...raw,connection:connected}).connection.matchId,ids.match);
 assert.equal(listingEntryFromApi('property',key,{...raw,connection:{...connected,property:{...connected.property,publicListingKey:'property-'+'c'.repeat(64)}}}).connection,null,'An inverse different-source connection cannot ban all other owned profiles');
 const excluded=listingEntryFromApi('property',key,{...raw,alternatives:[option('worse',70),option('blocked',95,{alreadyConnected:true})]});assert.deepEqual(excluded.alternatives,[]);
 const noActive=listingEntryFromApi('property',key,{...raw,active:null,alternatives:[option('blocked',95,{alreadyConnected:true})]});assert.equal(noActive.alternatives[0].alreadyConnected,true,'Without a relevant active profile, an existing inverse profile remains viewable');
 const before=calls.length;await assert.rejects(adapter().getListingEntry('property',searchKey),/hirdetés/);assert.equal(calls.length,before);
});

test('ranked entry pagination is an explicit read option and comparison data never requires activation',async()=>{
 const key='search-'+'c'.repeat(64),calls=[];globalThis.fetch=async(url,options)=>{calls.push({url:new URL(url),...options});return response({items:[{profile:{kind:'property',id:ids.property,title:'Saját ingatlan',type:'Lakás',price:75000000,area:65,rooms:3,image:'/assets/home.jpg',publicListingKey:'property-'+'d'.repeat(64)},score:91,compatible:true,isExact:false,alreadyConnected:false,matchDetails:[{key:'price',label:'Ár',expected:'70 M Ft-ig',actual:'75 M Ft',matches:false}]}],total:100,unfilteredTotal:101,offset:50,limit:50,hasMore:false});};
 const result=await adapter().getListingProfiles('search',key,{rank:true,offset:50,q:'saját'});
 assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');assert.equal(calls[0].url.searchParams.get('rank'),'true');assert.equal(calls[0].url.searchParams.get('offset'),'50');assert.equal(calls[0].url.searchParams.get('q'),'saját');assert.equal(result.items[0].profile.price,75);assert.equal(result.items[0].profile.area,65);assert.equal(result.items[0].profile.rooms,3);assert.equal(result.items[0].profile.image,'/assets/home.jpg');assert.equal(result.items[0].matchDetails[0].expected,'70 M Ft-ig');
});

test('account activity totals remain authoritative optional scalars without extra entity or conversation reads',async()=>{
 const current={kind:'search',id:ids.search,pendingIncomingLikeCount:4,unreadMessageCount:2,unseenMatchCount:1,unseenIncomingLikeCount:2,totalMatchCount:7,conversationCount:3,recipientSeenAt:'PRIVATE-STAMP',ownerEmail:'PRIVATE-EMAIL'};
 const legacy={kind:'property',id:ids.property,pendingIncomingLikeCount:0,unreadMessageCount:0,unseenMatchCount:0};
 const calls=routes(accountRoutes({'/api/me':{...profile,profileActivity:[current,legacy]}})),api=adapter(),summary=await api.getProfileSummary();
 assert.equal(calls.length,1);assert.equal(summary.profileActivity[0].unseenIncomingLikeCount,2);assert.equal(summary.profileActivity[0].totalMatchCount,7);assert.equal(summary.profileActivity[0].conversationCount,3);assert.deepEqual(summary.profileActivity[1],legacy,'An absent old total is not an authoritative invented zero');assert.doesNotMatch(JSON.stringify(summary),/PRIVATE|recipientSeenAt|ownerEmail/);
 const invalid={...current,unseenIncomingLikeCount:-1,totalMatchCount:'7',conversationCount:1.5};routes({'/api/me':{...profile,profileActivity:[invalid]}});const row=(await api.getProfileSummary()).profileActivity[0];for(const field of ['unseenIncomingLikeCount','totalMatchCount','conversationCount'])assert.equal(Object.hasOwn(row,field),false);
});
test('decision activity acknowledges only its supplied changed incoming and total-match counters',async()=>{
 const candidate={kind:'property',pair:{propertyId:ids.property,searchId:ids.search}},activity={kind:'search',id:ids.search,pendingIncomingLikeCount:2,unseenIncomingLikeCount:1,unseenMatchCount:3,totalMatchCount:5,conversationCount:777,unreadMessageCount:888};
 const calls=routes({'/api/decisions':{recorded:true,matchCreated:true,credits:20,activity}}),receipt=await adapter().decide(candidate,true,{resolveMatch:false});
 assert.deepEqual(receipt.activity,{kind:'search',id:ids.search,pendingIncomingLikeCount:2,unseenMatchCount:3,totalMatchCount:5,unseenIncomingLikeCount:1});assert.equal(calls.length,1);assert.doesNotMatch(JSON.stringify(receipt),/conversationCount|unreadMessageCount|777|888/);
 routes({'/api/decisions':{recorded:true,activity:{kind:'search',id:ids.search,unseenIncomingLikeCount:0}}});const partial=await adapter().decide(candidate,false,{resolveMatch:false});assert.deepEqual(partial.activity,{kind:'search',id:ids.search,unseenIncomingLikeCount:0});assert.equal(Object.hasOwn(partial.activity,'totalMatchCount'),false);
});
test('incoming cards carry private recipient receipts but a list GET never acknowledges them',async()=>{
 const at='2026-12-13T10:00:00.000Z',calls=routes({'/api/incoming-likes':{active:{kind:'search',id:ids.search},items:[{...match,propertyId:ids.property,searchRequestId:ids.search,incomingDecisionId:ids.match,incomingSeenAt:at,recipientSeenAt:'PRIVATE-RAW',viewerId:'PRIVATE-VIEWER'}],total:1}});
 const page=await adapter().incomingLikes();assert.equal(page.items[0].incomingDecisionId,ids.match);assert.equal(page.items[0].incomingSeenAt,at);assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');assert.doesNotMatch(JSON.stringify(page),/PRIVATE|recipientSeenAt|viewerId|email|phone/);
});
test('painted incoming receipts post bounded deduplicated IDs, project only their counter and preserve current adapter state',async()=>{
 const at='2026-12-13T10:00:00.000Z',api=adapter();api.active={kind:'property',id:ids.property};
 const calls=routes({'/api/incoming-likes/seen':{items:[{id:ids.match,seenAt:at,userEmail:'PRIVATE'},{id:'unrequested',seenAt:at},{id:ids.search,seenAt:'bad'}],activity:{kind:'search',id:ids.search,unseenIncomingLikeCount:3,pendingIncomingLikeCount:5,unseenMatchCount:8,totalMatchCount:10,conversationCount:12}}});
 const result=await api.markIncomingLikesSeen('search',ids.search,[ids.match,ids.match]);assert.deepEqual(result,{items:[{id:ids.match,seenAt:at}],activity:{kind:'search',id:ids.search,unseenIncomingLikeCount:3}});assert.equal(calls.length,1);assert.equal(calls[0].method,'POST');assert.deepEqual(JSON.parse(calls[0].body),{kind:'search',id:ids.search,decisionIds:[ids.match]});assert.deepEqual(api.active,{kind:'property',id:ids.property});
 for(const args of [['other',ids.search,[ids.match]],['search','',[ids.match]],['search',ids.search,null],['search',ids.search,[null]],['search',ids.search,['']],['search',ids.search,Array(501).fill(ids.match)]])await assert.rejects(api.markIncomingLikesSeen(...args),/500/);assert.equal(calls.length,1);
 routes({'/api/incoming-likes/seen':{items:[],activity:{kind:'property',id:ids.property,unseenIncomingLikeCount:0}}});assert.deepEqual(await api.markIncomingLikesSeen('search',ids.search,[]),{items:[]},'An unrelated counter receipt cannot reset the captured profile');
});
test('incoming receipt cancellation abandons late acknowledgements without automatically retrying a write',async()=>{
 const api=adapter(),controller=new AbortController();let finish,calls=0;globalThis.fetch=async()=>{calls++;return await new Promise(resolve=>{finish=resolve;});};
 const pending=api.markIncomingLikesSeen('search',ids.search,[ids.match],{signal:controller.signal});controller.abort();await assert.rejects(pending,error=>error.code==='API_READ_CANCELLED');finish(response({items:[{id:ids.match,seenAt:'2026-12-13T10:00:00Z'}],activity:{kind:'search',id:ids.search,unseenIncomingLikeCount:0}}));assert.equal(calls,1);
 const cancelled=new AbortController();cancelled.abort();await assert.rejects(api.markIncomingLikesSeen('search',ids.search,[ids.match],{signal:cancelled.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(calls,1);
});
test('search insights use one owner-authenticated read and strictly aggregate without feedback or private respondent details',async()=>{
 const raw={searchRequestId:ids.search,stats:{uniqueViewers:3,sellerLikes:2,buyerLikes:4,matchedViewers:1,matchRate:33.3,respondents:['PRIVATE']},feedback:{ownerEmail:'PRIVATE'},viewerUserId:'PRIVATE'};
 const calls=routes({['/api/searches/'+ids.search+'/insights']:raw}),api=adapter(),before={...api},result=await api.getSearchInsights(ids.search);
 assert.deepEqual(result,{searchRequestId:ids.search,stats:{uniqueViewers:3,sellerLikes:2,buyerLikes:4,matchedViewers:1,matchRate:33.3}});assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');assert.equal(calls[0].headers.Authorization,'Bearer sample-token');assert.equal(api.active,before.active);assert.equal(api.userId,before.userId);assert.doesNotMatch(JSON.stringify(result),/PRIVATE|feedback|viewerUserId|respondent/);
 await assert.rejects(api.getSearchInsights(''),/keresésazonosító/);assert.equal(calls.length,1);const controller=new AbortController();controller.abort();await assert.rejects(api.getSearchInsights(ids.search,{signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(calls.length,1);
});

test('photo purchase authorization preserves zero versus historical absence and rejects unbounded budgets',async()=>{
 const data={...exactAddress,title:'Kifejezetten jóváhagyott költség',locationId:'district:Budapest:13',type:'Lakás',price:70,area:60,rooms:3,images:[]};let calls=0,last;
 globalThis.fetch=async(_url,options)=>{calls++;last=JSON.parse(options.body);return response({...property,ownerId:ids.user});};
 await adapter().saveEntity('property',data,ids.property);assert.equal(Object.hasOwn(last,'photoPurchaseCredits'),false,'Old frozen receipt payloads retain the missing field');
 await adapter().saveEntity('property',{...data,photoPurchaseCredits:0},ids.property);assert.equal(last.photoPurchaseCredits,0);
 await adapter().saveEntity('property',{...data,photoPurchaseCredits:'100'},ids.property);assert.equal(last.photoPurchaseCredits,100);
 for(const photoPurchaseCredits of [-1,0.5,101,'bad',true])await assert.rejects(adapter().saveEntity('property',{...data,photoPurchaseCredits},ids.property),/kredit|fénykép/);assert.equal(calls,3);
});


test('detail decision preflight requests one read-only owner-scoped actionable profile summary',async()=>{
 const key='property-'+'e'.repeat(64),calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,...options});return response({kind:'search',active:null,alternatives:[],total:2});};
 const api=adapter();
 await api.getListingEntry('property',key,{forDecision:true});
 assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');assert.equal(calls[0].headers.Authorization,'Bearer sample-token');
 assert.equal(calls[0].url,`https://api.example.hu/api/listings/property/${key}/entry?forDecision=true`);
 await api.getListingEntry('property',key,{forDecision:'false'});
 assert.equal(calls[1].url,`https://api.example.hu/api/listings/property/${key}/entry`,'Only an explicit boolean changes the existing browsing summary');
});

test('early property address validation posts only scoped address data and returns a canonical coordinate-free result',async()=>{
 const input={locationId:'city:Debrecen',street:'Böszörményi út',houseNumber:'1.c.',postalCode:'4027',latitude:47.5,ownerId:'untrusted'};
 const canonical={locationId:'city:Debrecen',city:'Debrecen',district:'',street:'Böszörményi út',streetId:'street:aae22ff8e2d0fa698c0291dc',houseNumber:'1/C',postalCode:'4027',addressValidation:'fixture-address-verification',addressValidationExpiresAt:'2099-01-01T00:00:00.000Z'};
 const calls=routes({'/api/property-address/validate':{...canonical,latitude:47.5,geocodingPlaceId:'PRIVATE'}});
 assert.deepEqual(await adapter().validatePropertyAddress(input),canonical);assert.equal(calls.length,1);assert.equal(calls[0].method,'POST');assert.equal(calls[0].headers.Authorization,'Bearer sample-token');
 const body=JSON.parse(calls[0].body);assert.equal(body.streetId,null);assert.equal(body.city,'Debrecen');assert.equal(body.houseNumber,'1.c.');assert.equal(Object.hasOwn(body,'ownerId'),false);assert.equal(Object.hasOwn(body,'latitude'),false);
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://dev.otthonra.hu'};
 await validatePublicPropertyAddress(input);assert.equal(calls.length,2);assert.equal(calls[1].headers.Authorization,undefined,'An anonymous address check needs no registration or API credential');
});
test('early address validation is cancellable and rejects malformed or cross-city response data',async()=>{
 const input={locationId:'city:Debrecen',street:'Böszörményi út',houseNumber:'1/C',postalCode:'4027'},valid={...input,city:'Debrecen',district:'',streetId:'street:aae22ff8e2d0fa698c0291dc',addressValidation:'fixture-address-verification',addressValidationExpiresAt:'2099-01-01T00:00:00.000Z'};
 for(const invalid of [{...valid,locationId:'city:Szeged'},{...valid,streetId:'forged'},{...valid,street:''},{...valid,houseNumber:''},{...valid,postalCode:'invalid'}]){globalThis.fetch=async()=>response(invalid);await assert.rejects(adapter().validatePropertyAddress(input),/érvénytelen/);}
 let finish,calls=0;globalThis.fetch=async()=>{calls++;return await new Promise(resolve=>{finish=resolve;});};const controller=new AbortController(),pending=adapter().validatePropertyAddress(input,{signal:controller.signal});controller.abort();await assert.rejects(pending,error=>error.code==='API_READ_CANCELLED');finish(response(valid));assert.equal(calls,1);
});


test('construction year writes use canonical values and frozen category requests retain their original wire identity',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201),'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)});
 const data={...exactAddress,title:'Pontos építésű lakás',city:'Debrecen',type:'Lakás',price:60,area:65,rooms:3,constructionYear:2004,constructionYearExact:true,constructionAge:'Több mint 50 éves'};
 const result=await adapter().saveEntity('property',data);
 const body=JSON.parse(calls[0].body);assert.equal(body.constructionYear,2004);assert.equal(body.constructionYearExact,true);assert.equal(body.constructionAge,null);assert.equal(result.constructionYear,2004);assert.equal(result.constructionYearExact,true);
 const key='aa853da8-ac30-4b3d-8d3c-a6d348ffda09',old={...exactAddress,title:'Régi lezárt lakás',city:'Debrecen',type:'Lakás',price:60,area:65,rooms:3,constructionAge:'10–30 év közötti'};
 await adapter().saveEntity('property',old,undefined,{creationRequestId:key});const frozen=JSON.parse(calls[1].body);
 assert.equal(frozen.constructionAge,old.constructionAge);assert.equal(Object.hasOwn(frozen,'constructionYear'),false);assert.equal(Object.hasOwn(frozen,'constructionYearExact'),false);
 await adapter().saveEntity('property',data,undefined,{creationRequestId:key});const modern=JSON.parse(calls[2].body);assert.equal(modern.constructionYear,2004);assert.equal(modern.constructionYearExact,true);assert.equal(modern.constructionAge,null);
 const searchData={title:'Feljebb is költöznék',city:'Debrecen',type:'Lakás',floors:[1,3],higherFloorWithElevator:true};
 const search=await adapter().saveEntity('search',searchData);assert.equal(JSON.parse(calls[3].body).higherFloorWithElevator,true);assert.equal(search.higherFloorWithElevator,true);
 await adapter().saveEntity('search',{...searchData,type:'Ház'});assert.equal(JSON.parse(calls[4].body).higherFloorWithElevator,false);
 const {higherFloorWithElevator,...legacySearch}=searchData;await adapter().saveEntity('search',legacySearch,undefined,{creationRequestId:key});assert.equal(Object.hasOwn(JSON.parse(calls[5].body),'higherFloorWithElevator'),false);
});

test('land search requests and safe public detail keep every land criterion and discard residential constraints',async()=>{
 const calls=routes({'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)});
 const data={title:'Telket keresek',type:'Telek',locationIds:['city:Debrecen'],maxPrice:70,minArea:600,landTypes:['Lakóövezeti telek','Egyéb telek'],landPositions:['Belterület'],landZones:['Lke'],minBuildability:0,minBuildingHeight:6,landElectricityOptions:['plot','street'],landWaterOptions:['plot'],landGasOptions:['none'],landSewerOptions:[],minRooms:4,conditions:['invalid'],floors:['invalid'],balcony:true,elevator:true};
 const saved=await adapter().saveEntity('search',data),body=JSON.parse(calls.at(-1).body);
 for(const field of ['landTypes','landPositions','landZones','minBuildability','minBuildingHeight','landElectricityOptions','landWaterOptions','landGasOptions','landSewerOptions'])assert.deepEqual(saved[field],data[field],field);
 assert.deepEqual([body.minRooms,body.conditions,body.floors,body.balcony,body.elevator],[null,[],[],false,false]);
 const detail=publicListingFromApi('search','search-'+'a'.repeat(64),{kind:'search',sourceKey:'search-'+'a'.repeat(64),listing:{...body,title:'Telket keresek',ownerId:'secret',phone:'secret'}});
 assert.deepEqual(detail.listing.landTypes,data.landTypes);assert.equal(detail.listing.minBuildability,0);assert.equal(Object.hasOwn(detail.listing,'phone'),false);
});

test('map-only land writes send one explicit point without postal data or foreign geocoding metadata',async()=>{
 const input={title:'Csendes külterületi telek',type:'Telek',locationId:'city:Debrecen',price:25,area:800,noPostalAddress:true,mapLatitude:'47.53',mapLongitude:'21.63',street:'STALE STREET',streetId:'stale',houseNumber:'STALE HOUSE',postalCode:'bad',latitude:1,longitude:2,provider:'PRIVATE'};
 const calls=routes({'/api/properties':options=>{const body=JSON.parse(options.body);return response({id:ids.property,ownerId:ids.user,...body,addressDetails:{noPostalAddress:true,latitude:body.mapLatitude,longitude:body.mapLongitude,street:'',houseNumber:'',postalCode:'',provider:'manual-map',quality:'USER_SELECTED'}},201);}});
 const saved=await adapter().saveEntity('property',input),body=JSON.parse(calls[0].body);
 assert.equal(body.noPostalAddress,true);assert.equal(body.mapLatitude,47.53);assert.equal(body.mapLongitude,21.63);
 for(const field of ['street','houseNumber','postalCode','address'])assert.equal(body[field],'',field);
 for(const field of ['streetId','latitude','longitude','provider','addressDetails'])assert.equal(Object.hasOwn(body,field),false,field);
 assert.equal(saved.addressDetails.noPostalAddress,true);assert.equal(saved.addressDetails.latitude,47.53);assert.equal(saved.addressDetails.longitude,21.63);
 for(const field of ['noPostalAddress','mapLatitude','mapLongitude','latitude','longitude'])assert.equal(Object.hasOwn(saved,field),false,'Owner point is stored in one private address object: '+field);
 for(const invalid of [{...input,type:'Ház',lotArea:800,condition:'Jó',rooms:2},{...input,mapLatitude:''},{...input,mapLongitude:Infinity}])await assert.rejects(adapter().saveEntity('property',invalid),/telek|térkép/);
 assert.equal(calls.length,1);
 const publicKey='property-'+'f'.repeat(64),raw={...body,id:ids.property,publicListingKey:publicKey,ownerId:'other',hideStreet:true,hideHouseNumber:true,addressDetails:saved.addressDetails};
 const detail=publicListingFromApi('property',publicKey,{kind:'property',sourceKey:publicKey,listing:raw});
 const api=adapter();api.active={kind:'search',id:ids.search};routes({'/api/feed':{items:[{...raw,kind:'property',score:85}]}});const candidate=(await api.feed())[0];
 for(const visible of [detail.listing,candidate])for(const field of ['noPostalAddress','mapLatitude','mapLongitude','latitude','longitude','addressDetails'])assert.equal(Object.hasOwn(visible,field),false,'Foreign projection: '+field);
});

test('early map validation scopes the selected point and never accepts a changed or postal response',async()=>{
 const input={type:'Telek',noPostalAddress:true,locationId:'city:Debrecen',mapLatitude:'47.53',mapLongitude:'21.63',street:'STALE',ownerId:'PRIVATE'};
 const canonical={locationId:'city:Debrecen',city:'Debrecen',district:'',noPostalAddress:true,street:'',streetId:null,houseNumber:'',postalCode:'',mapLatitude:47.53,mapLongitude:21.63};
 const calls=routes({'/api/property-address/validate':{...canonical,provider:'PRIVATE',latitude:1,longitude:2}});
 assert.deepEqual(await adapter().validatePropertyAddress(input),canonical);assert.deepEqual(JSON.parse(calls[0].body),{...canonical,type:'Telek'});
 globalThis.OTTHONRA_CONFIG={mode:'api',environment:'test'};globalThis.location={origin:'https://dev.otthonra.hu'};
 assert.deepEqual(await validatePublicPropertyAddress(input),canonical);assert.equal(calls[1].headers.Authorization,undefined);
 for(const invalid of [{...canonical,locationId:'city:Szeged'},{...canonical,noPostalAddress:false},{...canonical,streetId:'street:aae22ff8e2d0fa698c0291dc'},{...canonical,houseNumber:'1'},{...canonical,mapLatitude:null},{...canonical,mapLongitude:21.64}]){
  globalThis.fetch=async()=>response(invalid);await assert.rejects(adapter().validatePropertyAddress(input),/érvénytelen|térkép|eltérő/);
 }
 let count=0;globalThis.fetch=async()=>{count++;return response(canonical);};const controller=new AbortController();controller.abort();
 await assert.rejects(adapter().validatePropertyAddress(input,{signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(count,0);
});

test('commercial API writes retain subtype and optional floors while excluding room criteria and supporting old frozen requests',async()=>{
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201),'/api/searches':options=>response({id:ids.search,...JSON.parse(options.body)},201)}),p={...exactAddress,title:'Kis üzlet a belvárosban',locationId:'city:Debrecen',type:'Üzlethelyiség',commercialType:'Utcai bejáratos',price:35,area:45,floor:null,buildingFloors:null,rooms:'bad',wholeRooms:-2};
 const saved=await adapter().saveEntity('property',p);let body=JSON.parse(calls.at(-1).body);assert.equal(body.commercialType,p.commercialType);assert.equal(body.rooms,0);assert.equal(body.wholeRooms,null);assert.equal(body.halfRooms,null);assert.equal(body.floor,null);assert.equal(body.buildingFloors,null);assert.equal(saved.commercialType,p.commercialType);
 const query={title:'Üzletet keresek',type:p.type,locationIds:[p.locationId],commercialTypes:['Utcai bejáratos','Egyéb'],maxPrice:45,minRooms:'bad',maxRooms:-2};const search=await adapter().saveEntity('search',query);body=JSON.parse(calls.at(-1).body);assert.deepEqual(body.commercialTypes,query.commercialTypes);assert.equal(body.minRooms,null);assert.equal(body.maxRooms,null);assert.deepEqual(search.commercialTypes,query.commercialTypes);
 const request='bc853da8-ac30-4b3d-8d3c-a6d348ffda09',old={...p,rooms:2.5,wholeRooms:2,halfRooms:1};delete old.commercialType;
 await adapter().saveEntity('property',old,undefined,{creationRequestId:request});body=JSON.parse(calls.at(-1).body);assert.equal(Object.hasOwn(body,'commercialType'),false);assert.deepEqual([body.rooms,body.wholeRooms,body.halfRooms],[2.5,2,1]);
 const legacyQuery={...query,minRooms:1.5,maxRooms:4};delete legacyQuery.commercialTypes;await adapter().saveEntity('search',legacyQuery,undefined,{creationRequestId:request});body=JSON.parse(calls.at(-1).body);assert.equal(Object.hasOwn(body,'commercialTypes'),false);assert.equal(body.minRooms,1.5);assert.equal(body.maxRooms,4);
 const detail=publicListingFromApi('property','property-'+'f'.repeat(64),{kind:'property',sourceKey:'property-'+'f'.repeat(64),listing:{...p,price:35000000,rooms:8}});assert.equal(detail.listing.commercialType,p.commercialType);assert.equal(detail.listing.rooms,0);
});

test('decision changes capture the source decision and request identity without automatically retrying uncertain charged writes',async()=>{
 const api=adapter(),item={kind:'property',myDecisionId:'source/decision',pair:{propertyId:ids.property,searchId:ids.search}},requestId='cfca6d4c-e23f-4d4a-9b1d-0616ec9a7111',at='2026-12-01T10:00:00Z',calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return response({sourceDecisionId:item.myDecisionId,decisionId:'replacement',myDecision:'liked',myDecisionAt:at,decidedAt:at,action:'resend',charged:1,credits:23,recorded:true,matchCreated:false,activity:{kind:'search',id:ids.search,pendingIncomingLikeCount:4}});};
 const result=await api.changeDecision(item,'resend',{requestId:requestId.toUpperCase()});assert.equal(calls.length,1);assert.equal(calls[0].url,'https://api.example.hu/api/decisions/source%2Fdecision/change');assert.equal(calls[0].options.method,'POST');assert.deepEqual(JSON.parse(calls[0].options.body),{action:'resend',requestId});assert.equal(result.sourceDecisionId,item.myDecisionId);assert.equal(result.myDecisionId,'replacement');assert.equal(result.myDecision,'liked');assert.equal(result.myDecisionAt,at);assert.equal(result.credits,23);assert.equal(result.charged,1);assert.equal(result.match,null);assert.deepEqual(result.activity,{kind:'search',id:ids.search,pendingIncomingLikeCount:4});
 globalThis.fetch=async()=>{calls.push({failed:true});return response({message:'Bizonytalan válasz'},503);};await assert.rejects(api.changeDecision(item,'resend',{requestId}),/Bizonytalan/);assert.equal(calls.length,2,'A failed POST is never retried automatically');
 await assert.rejects(api.changeDecision(item,'resend',{requestId:'00000000-0000-0000-0000-000000000000'}),/azonosító/);await assert.rejects(api.changeDecision({...item,myDecisionId:null},'accept',{requestId}),/döntésmódosítás/);await assert.rejects(api.changeDecision(item,'unexpected',{requestId}),/döntésmódosítás/);assert.equal(calls.length,2);
 globalThis.fetch=async()=>response({sourceDecisionId:item.myDecisionId,decisionId:null,myDecision:null,myDecisionAt:null,decidedAt:at,action:'release',charged:0,credits:23,recorded:true,matchCreated:false});const released=await api.changeDecision(item,'release',{requestId});assert.equal(released.myDecision,null);assert.equal(released.myDecisionId,null);assert.equal(released.myDecisionAt,null);assert.equal(released.decisionId,null);
});

test('reconsider posts a single explicit source-bound change and keeps its credit and match receipt',async()=>{
 const api=adapter(),item={kind:'property',myDecisionId:'source-negative',pair:{propertyId:ids.property,searchId:ids.search}},requestId='cfca6d4c-e23f-4d4a-9b1d-0616ec9a7124',calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return response({sourceDecisionId:item.myDecisionId,decisionId:'new-positive',myDecision:'liked',decidedAt:'2026-12-01T10:00:00Z',charged:1,credits:23,recorded:true,matchCreated:false});};
 const result=await api.changeDecision(item,'reconsider',{requestId,resolveMatch:false});
 assert.equal(calls.length,1);assert.equal(calls[0].url,'https://api.example.hu/api/decisions/source-negative/change');assert.deepEqual(JSON.parse(calls[0].options.body),{action:'reconsider',requestId});
 assert.equal(result.myDecision,'liked');assert.equal(result.myDecisionId,'new-positive');assert.equal(result.charged,1);assert.equal(result.credits,23);assert.equal(result.action,'reconsider');
 globalThis.fetch=async()=>{calls.push({lost:true});return response({message:'Bizonytalan válasz'},503);};await assert.rejects(api.changeDecision(item,'reconsider',{requestId}),/Bizonytalan/);assert.equal(calls.length,2,'A paid reconsideration is never automatically retried');
});

test('reviewRejected feed and listing contexts preserve current own and opposite decision metadata with safe public entities',async()=>{
 const api=adapter(),at='2026-12-01T10:00:00Z',metadata={myDecisionId:'own-negative',myDecisionAt:at,myDecision:'passed',oppositeDecisionId:'other-positive',oppositeDecisionAt:at,oppositeDecisionLiked:true},raw={property:{...property,email:'PRIVATE_EMAIL',phone:'PRIVATE_PHONE'},searchRequest:search,...metadata,likedYou:true,incomingDecisionId:'other-positive',likedAt:at,compatibilityScore:83},urls=[];
 api.active={kind:'search',id:ids.search};
 globalThis.fetch=async(url)=>{urls.push(url);return response({active:api.active,items:[raw],stage:'approximate',hasApproximate:true,hasJudged:true,hasRejected:true,reviewRejected:true,nextCursor:'review-next-safe'});};
 const page=await api.recommendations({reviewRejected:true,cursor:'review-start-safe'});assert.equal(new URL(urls[0]).searchParams.get('reviewRejected'),'true');assert.equal(new URL(urls[0]).searchParams.get('cursor'),'review-start-safe');assert.equal(page.nextCursor,'review-next-safe');assert.equal(page.hasJudged,true);assert.equal(page.hasRejected,true);assert.equal(page.reviewRejected,true);for(const [field,value]of Object.entries(metadata))assert.equal(page.items[0][field],value);assert.equal(page.items[0].score,83);assert.doesNotMatch(JSON.stringify(page),/PRIVATE_EMAIL|PRIVATE_PHONE/);
 const context=listingContextFromApi('property',{active:{kind:'search',id:ids.search},item:raw,...metadata,available:true,compatible:true,canDecide:false},'property-'+'a'.repeat(64));for(const [field,value]of Object.entries(metadata)){assert.equal(context[field],value);assert.equal(context.item[field],value);}
 globalThis.fetch=async()=>response({active:api.active,items:[{...raw,status:'rejected',rejectedAt:at}],total:1});const incoming=await api.incomingLikes();assert.equal(incoming.items[0].status,'rejected');assert.equal(incoming.items[0].rejectedAt,at);assert.equal(incoming.items[0].myDecisionId,'own-negative');assert.equal(incoming.items[0].oppositeDecisionLiked,true);
});

test('discovery alerts expose owned subscription flags and a safe discover notification destination',async()=>{
 const api=adapter(),calls=[],target={page:'discover',entityKind:'search',entityId:ids.search,propertyId:null,searchRequestId:ids.search,matchId:null};
 globalThis.fetch=async(url,options)=>{const path=new URL(url).pathname;calls.push({path,options});if(path==='/api/discovery-alerts')return response({items:[{kind:'search',id:ids.search,enabled:true},{kind:'user',id:'invalid',enabled:true}]});if(path.endsWith('/context'))return response({notification:{id:'available',kind:'discovery_available',text:'Új ajánlat',createdAt:'2026-12-01T10:00:00Z',target},target,available:true,canActivate:true,item:null});return response({kind:'search',id:ids.search,enabled:options.method==='PUT'?JSON.parse(options.body).enabled:true});};
 assert.deepEqual(await api.getDiscoveryAlerts('search',ids.search),{kind:'search',id:ids.search,enabled:true});assert.deepEqual(await api.setDiscoveryAlerts('search',ids.search,false),{kind:'search',id:ids.search,enabled:false});assert.equal(calls[1].options.method,'PUT');assert.deepEqual(JSON.parse(calls[1].options.body),{enabled:false});assert.deepEqual((await api.getDiscoveryAlerts()).items,[{kind:'search',id:ids.search,enabled:true}]);
 const context=await api.getNotificationContext('available');assert.equal(context.available,true);assert.equal(context.canActivate,true);assert.equal(context.item,null);assert.deepEqual(context.target,target);
 await assert.rejects(api.setDiscoveryAlerts('user','id',true),/beállítás/);await assert.rejects(api.setDiscoveryAlerts('search',ids.search,'true'),/beállítás/);
});

test('photo purchase status exposes only authoritative owned reservations and server payment choices',async()=>{
 const purchaseId='90000000-0000-4000-8000-000000000001',purchase={id:purchaseId,propertyId:ids.property,status:'pending',quantity:2,creditsRequired:2,amountMinor:50000,currency:'huf',creditPaymentAllowed:false,cardRequired:true,paymentMethod:null},api=adapter();api.userId=ids.user;
 globalThis.fetch=async(url,options)=>{assert.equal(url,`https://api.example.hu/api/properties/${ids.property}/photo-purchases/${purchaseId}`);assert.equal(options.method,'GET');assert.equal(options.headers.Authorization,'Bearer sample-token');return response({purchase,property:{...property,ownerId:ids.user,photoCapacity:10,photoSlots:[],pendingPhotoPurchaseIds:[purchaseId],pendingPhotoSlotCount:2},credits:5});};
 const result=await api.getPhotoPurchase(ids.property,purchaseId);assert.deepEqual(result.purchase,purchase);assert.equal(result.property.photoCapacity,10);assert.deepEqual(result.property.photoSlots,[]);assert.deepEqual(result.property.pendingPhotoPurchaseIds,[purchaseId]);assert.equal(result.property.pendingPhotoSlotCount,2);assert.equal(result.credits,5);
 const publicDetail=publicListingFromApi('property','property-'+'a'.repeat(64),{kind:'property',sourceKey:'property-'+'a'.repeat(64),title:property.title,listing:{...property,pendingPhotoPurchaseIds:[purchaseId],pendingPhotoSlotCount:2},prefill:{}});assert.equal(Object.hasOwn(publicDetail.listing,'pendingPhotoPurchaseIds'),false);assert.equal(Object.hasOwn(publicDetail.listing,'pendingPhotoSlotCount'),false);
});
test('wallet photo payment uses its stable receipt without replaying an uncertain charge automatically',async()=>{
 const purchaseId='90000000-0000-4000-8000-000000000001',requestId='80000000-0000-4000-8000-000000000001',purchase={id:purchaseId,propertyId:ids.property,status:'active',quantity:2,creditsRequired:2,amountMinor:50000,currency:'huf',creditPaymentAllowed:true,cardRequired:false,paymentMethod:'credits'},api=adapter();let calls=0;
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(url,`https://api.example.hu/api/properties/${ids.property}/photo-purchases/${purchaseId}/credits`);assert.equal(options.method,'POST');assert.deepEqual(JSON.parse(options.body),{requestId});if(calls===1)return response({message:'Bizonytalan fizetési válasz'},503);return response({purchase,property:{...property,ownerId:ids.user,photoCapacity:12,photoSlots:[]},credits:0});};
 await assert.rejects(api.payPhotoPurchaseCredits(ids.property,purchaseId,{requestId}),error=>error.status===503);assert.equal(calls,1);const paid=await api.payPhotoPurchaseCredits(ids.property,purchaseId,{requestId});assert.equal(calls,2);assert.equal(paid.purchase.status,'active');assert.equal(paid.purchase.paymentMethod,'credits');assert.equal(paid.credits,0);
 for(const args of [['',purchaseId,{requestId}],[ids.property,'bad',{requestId}],[ids.property,purchaseId,{requestId:'bad'}]])await assert.rejects(api.payPhotoPurchaseCredits(...args),/azonosító/);assert.equal(calls,2);
});
test('card photo checkout returns only a safe payment handoff and never invents activation from its return marker',async()=>{
 const purchaseId='90000000-0000-4000-8000-000000000001',requestId='80000000-0000-4000-8000-000000000001',orderId='70000000-0000-4000-8000-000000000001',api=adapter();let result={purchaseId,orderId,checkoutUrl:'https://checkout.stripe.com/c/pay-safe'};
 globalThis.fetch=async(url,options)=>{assert.equal(url,`https://api.example.hu/api/properties/${ids.property}/photo-purchases/${purchaseId}/checkout`);assert.deepEqual(JSON.parse(options.body),{requestId});return response(result);};
 assert.deepEqual(await api.checkoutPhotoPurchase(ids.property,purchaseId,{requestId}),{purchaseId,orderId,checkoutUrl:result.checkoutUrl,paid:false});result={purchaseId,orderId:null,paid:true,checkoutUrl:null};assert.deepEqual(await api.checkoutPhotoPurchase(ids.property,purchaseId,{requestId}),result,'An already-paid marker carries no property rights; the caller must fetch authoritative purchase status');
 for(const checkoutUrl of ['http://checkout.stripe.com/unsafe','javascript:alert(1)','https://user:password@checkout.stripe.com/unsafe']){result={purchaseId,orderId,checkoutUrl};await assert.rejects(api.checkoutPhotoPurchase(ids.property,purchaseId,{requestId}),/HTTPS|fizetési/);}
});
test('photo purchase receipt rejects another property or owner and malformed payment state',async()=>{
 const purchaseId='90000000-0000-4000-8000-000000000001',base={purchase:{id:purchaseId,propertyId:ids.property,status:'pending',quantity:1,creditsRequired:1,amountMinor:25000,currency:'huf',creditPaymentAllowed:true,cardRequired:false,paymentMethod:null},property:{...property,ownerId:ids.user,photoCapacity:10,photoSlots:[]},credits:2},api=adapter();api.userId=ids.user;
 for(const value of [{...base,purchase:{...base.purchase,propertyId:ids.search}},{...base,purchase:{...base.purchase,status:'paid-from-url'}},{...base,purchase:{...base.purchase,creditsRequired:0}},{...base,property:{...base.property,ownerId:'another-user'}},{...base,credits:-1}]){globalThis.fetch=async()=>response(value);await assert.rejects(api.getPhotoPurchase(ids.property,purchaseId),/visszaigazolása/);}
 const controller=new AbortController();controller.abort();let called=false;globalThis.fetch=async()=>{called=true;return response(base);};await assert.rejects(api.getPhotoPurchase(ids.property,purchaseId,{signal:controller.signal}));assert.equal(called,false);
});

test('legacy property creation lookup is a private read that distinguishes missing receipts from outages',async()=>{
 const key='80000000-0000-4000-8000-000000000001',api=adapter();api.userId=ids.user;let result=response({...property,ownerId:ids.user,photoCapacity:10,photoSlots:[]}),calls=0;
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(url,`https://api.example.hu/api/properties/creation-receipts/${key}`);assert.equal(options.method,'GET');assert.equal(options.headers.Authorization,'Bearer sample-token');return result;};assert.equal((await api.findPropertyCreation(key)).id,ids.property);result=response({message:'Nincs ilyen mentés.'},404);assert.equal(await api.findPropertyCreation(key),null);result=response({message:'Átmeneti hiba'},503);await assert.rejects(api.findPropertyCreation(key),error=>error.status===503);assert.equal(calls,3);
 result=response({...property,ownerId:'another-owner'});await assert.rejects(api.findPropertyCreation(key),/visszaigazolása/);result=response({});await assert.rejects(api.findPropertyCreation(key),/visszaigazolása/);await assert.rejects(api.findPropertyCreation('bad'),/azonosító/);
});

test('photo-only attachment sends no stale listing attributes or purchase data and validates the owned response',async()=>{
 const images=['https://photos.example.test/confirmed.webp'],api=adapter();api.userId=ids.user;let calls=0;
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(url,`https://api.example.hu/api/properties/${ids.property}/photos`);assert.equal(options.method,'PUT');assert.deepEqual(JSON.parse(options.body),{images});return response({...property,ownerId:ids.user,title:'A közben átírt cím',price:99000000,images});};const saved=await api.attachPropertyPhotos(ids.property,{images,title:'Régi cím',price:1,photoPurchaseCredits:100});assert.equal(saved.title,'A közben átírt cím');assert.equal(saved.price,99);assert.equal(calls,1);
 for(const invalid of [undefined,['http://unsafe.test/a'],[images[0],images[0]],Array.from({length:111},(_,i)=>'https://photos.test/'+i)])await assert.rejects(api.attachPropertyPhotos(ids.property,{images:invalid}));assert.equal(calls,1);
 globalThis.fetch=async()=>response({...property,ownerId:'another-owner',images});await assert.rejects(api.attachPropertyPhotos(ids.property,{images}),/visszaigazolás/);
});


test('email decision confirmation carries an optional exact incoming source while ordinary decisions omit it',async()=>{
 globalThis.localStorage=storage();const api=adapter(),item={kind:'property',pair:{propertyId:ids.property,searchId:ids.search}},source='abcdef12-3456-4789-8abc-123456789012',writes=[];api.userId=ids.user;
 globalThis.fetch=async(_url,options)=>{writes.push(JSON.parse(options.body));return response({recorded:true,charged:0});};
 await api.decide(item,false,{resolveMatch:false});assert.equal(Object.hasOwn(writes[0],'expectedIncomingDecisionId'),false);
 await api.decide(item,true,{resolveMatch:false,expectedIncomingDecisionId:source.toUpperCase()});assert.equal(writes[1].expectedIncomingDecisionId,source);assert.equal(writes[1].liked,true);
 for(const invalid of ['other','00000000-0000-0000-0000-000000000000',source+'.'])await assert.rejects(api.decide(item,true,{expectedIncomingDecisionId:invalid}));assert.equal(writes.length,2);
 globalThis.fetch=async()=>response({code:'incoming_request_unavailable',message:'Ez a kérelem már nem válaszolható meg.'},409);await assert.rejects(api.decide(item,true,{expectedIncomingDecisionId:source}),error=>error.status===409&&error.code==='INCOMING_REQUEST_UNAVAILABLE');
});

test('UI postal saves refresh expired or missing evidence before writing while preserving the original address and creation receipt',async()=>{
 const creationRequestId='55555555-5555-4555-8555-555555555555',data={...exactAddress,title:'Regisztráció alatt várakozó otthon',locationId:'city:Debrecen',street:'Böszörményi út',streetId:'street:aae22ff8e2d0fa698c0291dc',houseNumber:'1/C',postalCode:'4027',price:65,area:60,rooms:2};
 const evidence={addressValidation:'refreshed-private-evidence',addressValidationExpiresAt:'2099-01-01T00:00:00.000Z'},canonical={...evidence,locationId:data.locationId,city:'Debrecen',district:'',street:data.street,streetId:data.streetId,houseNumber:data.houseNumber,postalCode:data.postalCode};
 for(const source of [data,{...data,addressValidation:'expired-private-evidence',addressValidationExpiresAt:'2020-01-01T00:00:00Z'}]){
  let checkpoint;const before=structuredClone(source),calls=routes({'/api/property-address/validate':canonical,'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201)});
  await adapter().saveEntity('property',source,undefined,{creationRequestId,enforceAddressValidation:true,onAddressValidation:value=>{checkpoint=value;}});
  assert.deepEqual(calls.map(call=>call.path),['/api/property-address/validate','/api/properties']);assert.deepEqual(checkpoint,evidence);assert.deepEqual(source,before,'Frozen business input is never mutated to refresh transport evidence');
  const checked=JSON.parse(calls[0].body),written=JSON.parse(calls[1].body);assert.equal(checked.creationRequestId,creationRequestId);assert.equal(written.creationRequestId,creationRequestId);assert.equal(written.addressValidation,evidence.addressValidation);assert.equal(written.houseNumber,data.houseNumber);assert.equal(Object.hasOwn(written,'addressValidationExpiresAt'),false);assert.equal(Object.hasOwn(checked,'latitude'),false);
 }
 const calls=routes({'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)},201)});
 await adapter().saveEntity('property',{...data,...evidence},undefined,{creationRequestId,enforceAddressValidation:true});assert.equal(calls.length,1,'A current location-step proof needs no second provider call');
});

test('a rejected or retired address preflight cannot start creation or an owned edit',async()=>{
 const data={...exactAddress,title:'Címellenőrzésre vár',locationId:'city:Debrecen',street:'Böszörményi út',streetId:'street:aae22ff8e2d0fa698c0291dc',houseNumber:'5',postalCode:'4027',price:65,area:60,rooms:2};
 const calls=routes({'/api/property-address/validate':()=>response({message:'A megadott cím nem azonosítható pontosan.',code:'PROPERTY_ADDRESS_INVALID'},400)});
 await assert.rejects(adapter().saveEntity('property',data,ids.property,{enforceAddressValidation:true}),error=>error.addressValidation===true&&error.code==='PROPERTY_ADDRESS_INVALID');assert.equal(calls.length,1);assert.equal(JSON.parse(calls[0].body).propertyId,ids.property);
 let current=true,checkpoint=0;const guarded=routes({'/api/property-address/validate':()=>{current=false;return response({...data,city:'Debrecen',district:'',addressValidation:'private-evidence',addressValidationExpiresAt:'2099-01-01T00:00:00.000Z'});}});
 await assert.rejects(adapter().saveEntity('property',data,ids.property,{enforceAddressValidation:true,isCurrent:()=>current,onAddressValidation:()=>{checkpoint++;}}),error=>error.code==='API_READ_CANCELLED');assert.equal(guarded.length,1);assert.equal(checkpoint,0,'A replaced editor cannot checkpoint late evidence or write a property');
});

test('an uncertain creation checks its immutable receipt before refreshing old address evidence',async()=>{
 const creationRequestId='55555555-5555-4555-8555-555555555555',data={...exactAddress,title:'Bizonytalan mentés',locationId:'city:Debrecen',price:65,area:60,rooms:2,addressValidation:'expired-evidence',addressValidationExpiresAt:'2020-01-01T00:00:00Z'};
 const calls=routes({['/api/properties/creation-receipts/'+creationRequestId]:{id:ids.property,ownerId:ids.user,...property},'/api/properties':options=>response({id:ids.property,...JSON.parse(options.body)})});
 await adapter().saveEntity('property',data,undefined,{creationRequestId,replayingCreation:true,enforceAddressValidation:true});assert.deepEqual(calls.map(call=>call.path),['/api/properties/creation-receipts/'+creationRequestId,'/api/properties']);assert.equal(JSON.parse(calls[1].body).addressValidation,data.addressValidation,'A successful receipt bypasses expired transport evidence without another provider charge');
});
