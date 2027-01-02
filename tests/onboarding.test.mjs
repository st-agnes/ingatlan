import test from 'node:test';
import assert from 'node:assert/strict';
import {createDraft,updateDraft,saveDraft,loadDraft,clearDraft,prepareDraftForAuth,bindDraft,prepareDraftSave,prepareLegacyDraftCreation,acknowledgeDraftCreation,acknowledgeDraftPhotoPayment,prepareDraftPhotos,markDraftSaved,prefillFromTeaser,suggestEntityTitle,sanitizeTeaserPrefill,normalizeDraftOrigin,originFromListing,originFromSearchCopy,prefillFromSearchClone,originFromLocations,originBlank,sameDraftOrigin,isEmptySearchDraft,DRAFT_STORAGE_KEY,DRAFT_TTL_MS,DRAFT_EDITOR_LAYOUT_VERSION} from '../dist/onboarding.js';
import {getLocation,locations,MAX_SEARCH_LOCATIONS} from '../dist/locations.js';
import {createModel,STORAGE_KEY,demoLanding} from '../dist/model.js';
import {ApiModel,findPublicLocations,findPublicStreets,fetchLanding,getModel,connectApi,disconnectApi,API_CONFIG_KEY,AUTH_ATTEMPT_KEY} from '../dist/api.js';

const NOW='2026-11-18T10:00:00Z';
const USER={id:'account-one',email:'anna@example.hu'};
const requestId='1252f520-aefe-4a9c-b1b6-932ef64fe38a';
const store=()=>{const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};};
const response=(body,status=200)=>({ok:status>=200&&status<300,status,text:async()=>JSON.stringify(body)});
const city=getLocation('city:Debrecen'),district=getLocation('district:Budapest:11');
const deferred=()=>{let resolve;const promise=new Promise(accept=>{resolve=accept;});return {promise,resolve};};
async function authScenario(run) {
  const previous={fetch:globalThis.fetch,storage:globalThis.localStorage,config:globalThis.OTTHONRA_CONFIG};
  globalThis.localStorage=store();globalThis.OTTHONRA_CONFIG={mode:'demo'};
  try {await run(globalThis.localStorage);} finally {globalThis.fetch=previous.fetch;globalThis.localStorage=previous.storage;globalThis.OTTHONRA_CONFIG=previous.config;}
}
function authResponse(url,options) {
  const path=new URL(url).pathname,identity=options.headers.Authorization?.replace('Bearer ','');
  if(path==='/api/me')return response({id:identity,email:identity,name:'Teszt Anna',credits:0});
  if(path==='/api/me/entities')return response({properties:[],searches:[]});
  if(path==='/api/credits/ledger')return response([]);
  throw new Error('Unexpected auth test path: '+path);
}

test('draft reload preserves incomplete form, exact owner-entered address, selection metadata, step and title choice',()=>{
  const storage=store();
  let draft=createDraft('property',{title:'Otthonom',locationId:city.id,price:'-',street:'Kossuth utca',houseNumber:'12/A',postalCode:'4024',condition:'Jó',insulated:false},{now:NOW,editor:{query:'Debre',streetQuery:'Kossuth',locations:[city],completedSteps:[0,1],titleGenerated:true}});
  draft=updateDraft(draft,{step:2,editor:{titleGenerated:false}},{now:NOW});saveDraft(draft,storage);
  const reloaded=loadDraft(storage,{now:NOW});
  assert.equal(reloaded.id,draft.id);assert.equal(reloaded.version,1);assert.equal(reloaded.phase,'editing');assert.equal(reloaded.step,2);
  assert.deepEqual(reloaded.data,draft.data);assert.equal(reloaded.data.price,'-');assert.equal(reloaded.data.insulated,false);
  assert.deepEqual(reloaded.editor,{layoutVersion:DRAFT_EDITOR_LAYOUT_VERSION,query:'Debre',streetQuery:'Kossuth',titleGenerated:false,completedSteps:[0,1],locations:[{id:city.id,label:city.label,city:city.city,district:null,kind:'city',settlementCount:null}]});
  assert.equal(Date.parse(reloaded.expiresAt)-Date.parse(reloaded.updatedAt),DRAFT_TTL_MS);
});

test('an untouched search stays usable in memory without leaving a draft after reload',()=>{
  const storage=store(),blank=createDraft('search',{title:suggestEntityTitle('search',{}),type:'',locationIds:[],maxPrice:null,minArea:'',minRooms:null,balcony:false,elevator:'false',excludeTopFloor:false,conditions:[],floors:[],atticPreference:''},{now:NOW,origin:originBlank('search'),editor:{titleGenerated:true}});
  const moved=saveDraft(updateDraft(blank,{step:1,editor:{completedSteps:[0]}},{now:NOW}),storage);
  assert.equal(moved.id,blank.id);assert.equal(moved.step,1);assert.equal(isEmptySearchDraft(moved),true);
  assert.equal(storage.getItem(DRAFT_STORAGE_KEY),null);assert.equal(loadDraft(storage,{now:NOW}),null);
  storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(moved));
  assert.equal(loadDraft(storage,{now:NOW}),null,'Previously stored empty searches are cleaned on read');
  assert.equal(storage.getItem(DRAFT_STORAGE_KEY),null);
  const property=saveDraft(createDraft('property',{}, {now:NOW}),storage);
  assert.equal(loadDraft(storage,{now:NOW}).id,property.id,'Property draft persistence stays unchanged');
});

test('real criteria, a typed location query or a custom title start a search draft and clearing all fields removes it',()=>{
  for(const [data,editor] of [[{type:'Lakás'},{}],[{maxPrice:'0'},{}],[{minRooms:'1.5'},{}],[{floors:[0]},{}],[{elevator:true},{}],[{description:'Kertkapcsolatot szeretnék.'},{}],[{title:'Saját cím'},{titleGenerated:false}],[{}, {query:'Debre'}],[{locationIds:[city.id]},{}]]){
    const storage=store(),blank=createDraft('search',{title:suggestEntityTitle('search',{}),locationIds:[]},{now:NOW,editor:{titleGenerated:true}});
    const started=saveDraft(updateDraft(blank,{data,editor},{now:NOW}),storage);
    assert.equal(loadDraft(storage,{now:NOW})?.id,started.id,JSON.stringify([data,editor]));
    const empty=updateDraft(started,{data:Object.fromEntries(Object.keys(started.data).map(field=>[field,Array.isArray(started.data[field])?[]:typeof started.data[field]==='boolean'?false:null])),editor:{query:'',titleGenerated:true,locations:[]}},{now:NOW});
    saveDraft(empty,storage);assert.equal(loadDraft(storage,{now:NOW}),null,'Cleared input must not survive a reload');
  }
  const storage=store(),seed=createDraft('search',{title:'Automatikus cím',locationIds:[city.id],city:city.city,locations:[city]},{now:NOW,editor:{titleGenerated:true,locations:[city]}});
  saveDraft(seed,storage);saveDraft(updateDraft(seed,{data:{locationIds:[]},editor:{locations:[]}},{now:NOW}),storage);
  assert.equal(loadDraft(storage,{now:NOW}),null,'Clearing canonical locations also ignores stale seed metadata');
  const metadataOnly=createDraft('search',{locations:[city]},{now:NOW,editor:{titleGenerated:true}});
  saveDraft(metadataOnly,storage);assert.equal(loadDraft(storage,{now:NOW}).id,metadataOnly.id,'Older drafts that contain only canonical location metadata still represent entered input');
});

test('empty cleanup never removes a replacement or a frozen creation receipt from another tab',()=>{
  const storage=store(),first=createDraft('search',{locationIds:[city.id]},{now:NOW}),replacement=createDraft('search',{description:'Másik lapon szerkesztett keresés'},{now:NOW});
  saveDraft(first,storage);saveDraft(replacement,storage);
  saveDraft(updateDraft(first,{data:{locationIds:[]},editor:{titleGenerated:true}},{now:NOW}),storage);
  assert.equal(loadDraft(storage,{now:NOW}).id,replacement.id);
  const completed=prepareDraftForAuth(createDraft('search',{}, {now:NOW}),{now:NOW});
  for(const pending of [completed,prepareDraftSave(completed,USER,{now:NOW}),markDraftSaved(prepareDraftSave(completed,USER,{now:NOW}),'created-search',{now:NOW})]){
    saveDraft(pending,storage);const restored=loadDraft(storage,{now:NOW});
    assert.equal(restored.id,pending.id);assert.equal(restored.phase,pending.phase);assert.deepEqual(restored.completedData,pending.completedData);assert.equal(restored.creationRequestId,pending.creationRequestId);
    saveDraft(updateDraft(first,{data:{locationIds:[]}},{now:NOW}),storage);
    assert.equal(loadDraft(storage,{now:NOW}).id,pending.id,'A stale empty editor cannot acknowledge a different receipt');
    const staleSameIdentity=updateDraft(pending,{phase:'editing',data:{},editor:{titleGenerated:true}},{now:NOW});
    saveDraft(staleSameIdentity,storage);
    assert.deepEqual(loadDraft(storage,{now:NOW}),restored,'Empty cleanup cannot erase a finalized receipt with the same identity');
  }
  const newer=updateDraft(first,{data:{description:'Másik lapon már módosítva'}},{now:Date.parse(NOW)+1000});
  saveDraft(newer,storage);saveDraft(updateDraft(first,{data:{locationIds:[]}},{now:NOW}),storage);
  assert.equal(loadDraft(storage,{now:NOW}).data.description,newer.data.description,'Stale empty cleanup cannot erase newer user input');
});

test('expanded map selections preserve every supported location through save, reload and origin matching',()=>{
  const entries=locations.filter(location=>location.kind==='city').slice(0,MAX_SEARCH_LOCATIONS);
  const storage=store(),draft=createDraft('search',{locationIds:entries.map(item=>item.id),conditions:Array(60).fill('Jó'),images:Array(220).fill('https://example.hu/home.jpg')},{now:NOW,origin:originFromLocations(entries),editor:{locations:entries}});
  saveDraft(draft,storage);const restored=loadDraft(storage,{now:NOW});
  assert.equal(restored.data.locationIds.length,MAX_SEARCH_LOCATIONS);assert.equal(restored.editor.locations.length,MAX_SEARCH_LOCATIONS);
  assert.equal(sameDraftOrigin(restored,'search',originFromLocations([...entries].reverse())),true);
  assert.equal(restored.data.conditions.length,50);assert.equal(restored.data.images.length,110);
});

test('legacy five-topic drafts migrate navigation and editable whole-room bounds consistently across tabs',()=>{
  for(const kind of ['property','search'])for(let step=0;step<5;step++){
    const storage=store(),data=kind==='property'?{title:'Saját címem',locationId:city.id,type:'Ház',street:'Saját utca',houseNumber:'12/A',postalCode:'4024',price:'-',lotArea:'123',images:'https://images.example.hu/home.jpg'}:{title:'Pontos keresésem',locationIds:[city.id,district.id],type:'Lakás',maxPrice:'',minRooms:'2.5',conditions:['Jó','Átlagos']};
    const original=createDraft(kind,data,{now:NOW,origin:originBlank(kind),editor:{query:'Debre',streetQuery:'Saját',locations:[city],titleGenerated:false}});
    const legacy=structuredClone(original);delete legacy.editor.layoutVersion;legacy.step=step;legacy.editor.completedSteps=[-1,0,2,4,'3',5,2];
    storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(legacy));const before=storage.getItem(DRAFT_STORAGE_KEY);
    const firstTab=loadDraft(storage,{now:NOW}),otherTab=loadDraft(storage,{now:NOW});
    assert.deepEqual(firstTab,otherTab,'Tabs must agree before the first migrated save');
    assert.equal(firstTab.step,step===0?(kind==='property'?1:0):step+1);assert.equal(firstTab.editor.layoutVersion,DRAFT_EDITOR_LAYOUT_VERSION);
    assert.deepEqual(firstTab.editor.completedSteps,[0,1,3,5]);
    for(const field of ['id','creationRequestId','kind','origin','phase','createdAt','updatedAt','expiresAt'])assert.deepEqual(firstTab[field],legacy[field],field+' must survive a navigation migration');
    assert.deepEqual(firstTab.data,kind==='search'?{...legacy.data,minRooms:3}:legacy.data,'Only editable legacy search room bounds round upward');
    assert.equal(firstTab.editor.query,'Debre');assert.equal(firstTab.editor.streetQuery,'Saját');assert.equal(firstTab.editor.titleGenerated,false);assert.deepEqual(firstTab.editor.locations,original.editor.locations);
    assert.equal(storage.getItem(DRAFT_STORAGE_KEY),before,'Reading a legacy draft must not mutate storage or extend its lifetime');
    saveDraft(firstTab,storage);assert.deepEqual(loadDraft(storage,{now:NOW}),firstTab,'A saved migration must not shift topics again');
  }
});

test('six-topic seller drafts swap only type and location while buyer topics stay put',()=>{
  for(const kind of ['property','search'])for(let step=0;step<6;step++){
    const storage=store(),data={title:'Megőrzött saját cím',type:'Ház',locationId:city.id,locationIds:[city.id]};
    const legacy=createDraft(kind,data,{now:NOW});legacy.editor.layoutVersion=2;legacy.step=step;legacy.editor.completedSteps=[step];
    storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(legacy));const restored=loadDraft(storage,{now:NOW});
    const expected=kind==='property'&&step<2?1-step:step;
    assert.equal(restored.step,expected);assert.deepEqual(restored.editor.completedSteps,[expected]);
    assert.equal(restored.creationRequestId,legacy.creationRequestId);assert.deepEqual(restored.data,legacy.data);
    saveDraft(restored,storage);assert.deepEqual(loadDraft(storage,{now:NOW}),restored);
  }
});

test('the new type topic and final sixth topic preserve their exact positions and completion state',()=>{
  const storage=store();let draft=createDraft('search',{locationIds:[city.id],type:'Ház'},{now:NOW});
  assert.equal(draft.editor.layoutVersion,DRAFT_EDITOR_LAYOUT_VERSION);
  draft=updateDraft(draft,{step:1,editor:{completedSteps:[0]}},{now:NOW});saveDraft(draft,storage);
  assert.equal(loadDraft(storage,{now:NOW}).step,1,'The new type topic must never become the price topic on reload');
  draft=updateDraft(draft,{step:5,editor:{completedSteps:[0,1,2,3,4,5]}},{now:NOW});saveDraft(draft,storage);
  assert.equal(loadDraft(storage,{now:NOW}).step,5);assert.deepEqual(loadDraft(storage,{now:NOW}).editor.completedSteps,[0,1,2,3,4,5]);
  const identity=draft.creationRequestId;
  draft=updateDraft(draft,{step:1,data:{type:'Lakás'}},{now:NOW});saveDraft(draft,storage);draft=loadDraft(storage,{now:NOW});
  assert.equal(draft.step,1);assert.equal(draft.data.type,'Lakás');assert.equal(draft.creationRequestId,identity);
  assert.equal(updateDraft(draft,{step:99},{now:NOW}).step,5);
});

test('legacy completed and pending drafts keep frozen input, account binding and creation receipts through migration',()=>{
  const data={title:'Mentésre váró keresés',type:'Lakás',locationIds:[city.id],maxPrice:'80',minRooms:'2'};
  const origin=originFromListing('property','property-'+'a'.repeat(64));
  const editing=updateDraft(createDraft('search',data,{now:NOW,origin}),{step:5,editor:{completedSteps:[0,1,2,3,4,5]}},{now:NOW});
  const authenticating=prepareDraftForAuth(editing,{now:NOW}),saving=prepareDraftSave(authenticating,USER,{now:NOW}),saved=markDraftSaved(saving,'existing-search',{now:NOW});
  for(const original of [authenticating,saving,saved]){
    const storage=store(),legacy=structuredClone(original);delete legacy.editor.layoutVersion;legacy.step=4;legacy.editor.completedSteps=[0,1,2,3,4];
    storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(legacy));const restored=loadDraft(storage,{now:NOW});
    assert.equal(restored.step,5);assert.deepEqual(restored.editor.completedSteps,[0,1,2,3,4,5]);
    for(const field of ['id','creationRequestId','phase','ownerId','savedEntityId','origin','data','completedData','createdAt','updatedAt','expiresAt'])assert.deepEqual(restored[field],original[field],field+' must not change for '+original.phase);
    assert.equal(Object.isFrozen(restored.completedData),true);
    if(restored.ownerId)assert.throws(()=>prepareDraftSave(restored,{id:'other'},{now:NOW}),/másik fiók/);
    else assert.equal(prepareDraftSave(restored,{id:'other'},{now:NOW}).ownerId,'other');
    const retry=prepareDraftSave(restored,USER,{now:NOW});assert.equal(retry.creationRequestId,original.creationRequestId);assert.deepEqual(retry.completedData,original.completedData);
    saveDraft(restored,storage);assert.deepEqual(loadDraft(storage,{now:NOW}),restored);
  }
});

test('draft allowlist excludes credentials, source identity and all geocoding metadata',()=>{
  const storage=store(),draft=createDraft('property',{id:'source-property',ownerId:'other-owner',password:'secret',token:'secret',accessToken:'secret',latitude:47,longitude:19,provider:'Google',neighborhoodIds:['secret'],street:'Saját utca',houseNumber:'1',addressDetails:{street:'Saját utca',houseNumber:'1',latitude:47,longitude:19,provider:'Google',placeId:'private'},locations:[{...city,latitude:47,longitude:19}]},{now:NOW});
  saveDraft(draft,storage);const raw=JSON.parse(storage.getItem(DRAFT_STORAGE_KEY));
  for (const field of ['id','ownerId','password','token','accessToken','latitude','longitude','provider','neighborhoodIds']) assert.equal(field in raw.data,false,field);
  assert.deepEqual(raw.data.addressDetails,{street:'Saját utca',houseNumber:'1'});
  assert.equal('latitude' in raw.data.locations[0],false);
  assert.equal(loadDraft(store(),{now:NOW}),null);
});

test('owned map-point land drafts retain editable coordinates without admitting them to source prefills or searches',()=>{
  const storage=store(),input={title:'Külterületi telkem',type:'Telek',locationId:city.id,noPostalAddress:true,mapLatitude:'47.53',mapLongitude:'21.63',latitude:1,longitude:2,provider:'PRIVATE'};
  const original=createDraft('property',input,{now:NOW}),saved=saveDraft(original,storage),restored=loadDraft(storage,{now:NOW});
  assert.deepEqual(restored.data,saved.data);assert.equal(restored.data.noPostalAddress,true);assert.equal(restored.data.mapLatitude,'47.53');assert.equal(restored.data.mapLongitude,'21.63');
  for(const field of ['latitude','longitude','provider'])assert.equal(Object.hasOwn(restored.data,field),false);
  const owned=createDraft('property',{type:'Telek',addressDetails:{noPostalAddress:true,latitude:47.53,longitude:21.63,provider:'PRIVATE'}},{now:NOW});
  assert.deepEqual(owned.data.addressDetails,{noPostalAddress:true});assert.equal(owned.data.mapLatitude,47.53);assert.equal(owned.data.mapLongitude,21.63);
  for(const draft of [createDraft('search',input,{now:NOW}),createDraft('property',{...input,type:'Ház'},{now:NOW}),createDraft('property',{...input,noPostalAddress:false},{now:NOW})])
    for(const field of ['mapLatitude','mapLongitude'])assert.equal(Object.hasOwn(draft.data,field),false);
  for(const source of [sanitizeTeaserPrefill('property',input),prefillFromTeaser('property',input)])
    for(const field of ['noPostalAddress','mapLatitude','mapLongitude','latitude','longitude'])assert.equal(Object.hasOwn(source,field),false,field);
  const frozen=prepareDraftForAuth(original,{now:NOW});saveDraft(frozen,storage);const pending=loadDraft(storage,{now:NOW});
  assert.deepEqual(pending.completedData,prepareDraftSave(frozen,USER,{now:NOW}).completedData);assert.equal(pending.completedData.mapLatitude,input.mapLatitude);assert.equal(pending.completedData.mapLongitude,input.mapLongitude);assert.equal(pending.creationRequestId,original.creationRequestId);assert.equal(Object.isFrozen(pending.completedData),true);
});

test('draft storage preserves the full supported description and twelve image URLs while stripping secrets',()=>{
  const storage=store(),description='Á'.repeat(6000),image='https://images.example.hu/'+ 'a'.repeat(2000-'https://images.example.hu/'.length),images=Array(12).fill(image).join('\n');
  const draft=createDraft('property',{title:'Teljes leírás',description,images,password:'do-not-store',token:'do-not-store',addressDetails:{street:'Saját utca',houseNumber:'12',latitude:47}},{now:NOW});
  saveDraft(draft,storage);const loaded=loadDraft(storage,{now:NOW});
  assert.equal(loaded.data.description,description);assert.equal(loaded.data.description.length,6000);assert.equal(loaded.data.images,images);
  assert.equal('password' in loaded.data,false);assert.equal('token' in loaded.data,false);assert.equal('latitude' in loaded.data.addressDetails,false);
});

test('corrupt/expired drafts recover safely and cleanup cannot erase a replacement draft',()=>{
  const storage=store();storage.setItem(DRAFT_STORAGE_KEY,'invalid JSON');assert.equal(loadDraft(storage,{now:NOW}),null);
  const first=createDraft('search',{title:'Első'},{now:NOW}),second=createDraft('search',{title:'Második'},{now:NOW});
  saveDraft(first,storage);saveDraft(second,storage);assert.equal(clearDraft(first.id,storage),false);assert.equal(loadDraft(storage,{now:NOW}).id,second.id);
  assert.equal(loadDraft(storage,{now:Date.parse(NOW)+DRAFT_TTL_MS}),null);assert.equal(storage.getItem(DRAFT_STORAGE_KEY),null);
});

test('completed draft freezes its payload and creation identity across reload, retry and auth interruption',()=>{
  const storage=store();let draft=createDraft('search',{title:'Lakás keresés',locationIds:[city.id],maxPrice:'80',minRooms:null},{now:NOW});
  draft=prepareDraftForAuth(draft,{now:NOW});
  assert.equal(draft.phase,'awaiting-auth');assert.equal(Object.hasOwn(draft,'expectedEmail'),false);assert.equal(Object.isFrozen(draft.completedData),true);
  const identity=draft.creationRequestId;saveDraft(draft,storage);draft=loadDraft(storage,{now:NOW});
  assert.throws(()=>{draft.completedData.maxPrice=90;},TypeError);
  assert.throws(()=>updateDraft(draft,{data:{maxPrice:90}},{now:NOW}),/lezárt/);
  draft=prepareDraftSave(draft,USER,{now:NOW});assert.equal(draft.phase,'saving');assert.equal(draft.ownerId,USER.id);assert.equal(draft.creationRequestId,identity);
  draft=prepareDraftForAuth(draft,{now:NOW});draft=prepareDraftSave(draft,USER,{now:NOW});assert.equal(draft.creationRequestId,identity);assert.equal(draft.completedData.maxPrice,'80');
  const saved=markDraftSaved(draft,'saved-search',{now:NOW});assert.equal(saved.phase,'saved');assert.equal(saved.savedEntityId,'saved-search');
  const reopened=updateDraft(draft,{phase:'editing',data:{maxPrice:90}},{now:NOW});assert.equal(reopened.creationRequestId,identity);assert.equal(reopened.completedData,undefined);
  assert.equal(prepareDraftSave(reopened,USER,{now:NOW}).creationRequestId,identity);
});

test('editing after an uncertain creation retains the lifetime request ID and cannot duplicate the saved entity',()=>{
  const storage=store(),model=createModel(storage),user=model.getState().user,before=model.getState().searches.length;
  let draft=createDraft('search',{title:'Válasz nélkül mentett keresés',locationIds:[city.id],maxPrice:80},{now:NOW});
  const identity=draft.creationRequestId;assert.equal(identity,draft.id);
  draft=prepareDraftSave(draft,user,{now:NOW});
  const saved=model.saveEntity(draft.kind,draft.completedData,undefined,{creationRequestId:identity});
  // The response was lost: reopening and reloading may change the form, never its creation identity.
  draft=updateDraft(draft,{phase:'editing',data:{maxPrice:81}},{now:NOW});saveDraft(draft,storage);draft=loadDraft(storage,{now:NOW});
  assert.equal(draft.completedData,undefined);assert.equal(draft.creationRequestId,identity);
  draft=prepareDraftSave(prepareDraftForAuth(draft,{now:NOW}),user,{now:NOW});
  assert.equal(draft.creationRequestId,identity);
  assert.throws(()=>model.saveEntity(draft.kind,draft.completedData,undefined,{creationRequestId:draft.creationRequestId}),/másik kitöltés/);
  assert.equal(model.getState().searches.length,before+1);assert.equal(model.getState().searches.filter(item=>item.id===saved.id).length,1);
  assert.notEqual(createDraft('search',{}, {now:NOW}).creationRequestId,identity);
});

test('authentication freezes the draft without selecting an email or an account',()=>{
  const draft=prepareDraftForAuth(createDraft('search',{title:'Bármely saját fiókba menthető',locationIds:[city.id],maxPrice:80},{now:NOW}),{now:NOW});
  const retried=prepareDraftForAuth(draft,{now:Date.parse(NOW)+1000});
  for(const candidate of [draft,retried]){
    assert.equal(Object.hasOwn(candidate,'expectedEmail'),false);assert.equal(Object.hasOwn(candidate,'ownerId'),false);
    assert.equal(candidate.creationRequestId,draft.creationRequestId);assert.deepEqual(candidate.completedData,draft.completedData);
    assert.equal(prepareDraftSave(candidate,{id:'other-account'},{now:Date.parse(NOW)+1000}).ownerId,'other-account');
    assert.equal(prepareDraftSave(candidate,USER,{now:Date.parse(NOW)+1000}).ownerId,USER.id);
  }
  assert.throws(()=>bindDraft(draft,{email:USER.email},{now:NOW}),/jelentkezz be/);
});

test('legacy email hints are discarded without losing data or a pending creation receipt',()=>{
  const original=prepareDraftForAuth(createDraft('search',{title:'Megőrzött keresés',locationIds:[city.id],maxPrice:80},{now:NOW}),{now:NOW});
  for(const pending of [original,prepareDraftSave(original,USER,{now:NOW})]){
    const storage=store(),legacy={...pending,expectedEmail:'original@example.hu'};
    storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(legacy));
    const restored=loadDraft(storage,{now:NOW});
    assert.equal(Object.hasOwn(restored,'expectedEmail'),false);assert.equal(restored.ownerId,pending.ownerId);
    assert.equal(restored.id,original.id);assert.equal(restored.creationRequestId,original.creationRequestId);
    assert.equal(restored.phase,pending.phase);assert.deepEqual(restored.completedData,original.completedData);
    const migrated=JSON.parse(storage.getItem(DRAFT_STORAGE_KEY));
    assert.equal(Object.hasOwn(migrated,'expectedEmail'),false);assert.deepEqual(migrated,pending,'Loading drops only the retired hint from storage');
    if(pending.ownerId)assert.throws(()=>prepareDraftSave(restored,{id:'different-account'},{now:NOW}),/másik fiók/);
    else assert.equal(prepareDraftSave(restored,{id:'different-account'},{now:NOW}).ownerId,'different-account');
    saveDraft(restored,storage);assert.equal(Object.hasOwn(JSON.parse(storage.getItem(DRAFT_STORAGE_KEY)),'expectedEmail'),false);
  }
});

test('ordinary reads never rewrite storage and retiring an email hint cannot replace a sibling draft',()=>{
  const original=prepareDraftForAuth(createDraft('search',{title:'Régi helyi keresés',locationIds:[city.id],maxPrice:80},{now:NOW}),{now:NOW});
  const replacement=createDraft('search',{title:'Másik lap keresése',locationIds:[city.id],maxPrice:95},{now:NOW});
  for(const legacy of [false,true]){
    let raw=JSON.stringify({...original,...(legacy?{expectedEmail:'old@example.hu'}:{})}),reads=0,writes=0;
    const storage={getItem:()=>{if(legacy&&++reads===2)raw=JSON.stringify(replacement);return raw;},setItem:(_key,value)=>{writes++;raw=value;}};
    assert.equal(loadDraft(storage,{now:NOW}).id,original.id);
    assert.equal(writes,0,'A normal read or detected sibling replacement must not write storage');
    assert.equal(JSON.parse(raw).id,legacy?replacement.id:original.id);
  }
});

test('a newly frozen land payload remains identical through save, reload and failed authentication retries',()=>{
  const storage=store(),original=createDraft('property',{title:'Megőrzött telek',type:'Telek',locationId:city.id,price:30,area:450,images:[]},{now:NOW});
  let pending=prepareDraftForAuth(original,{now:NOW});
  const frozen=structuredClone(pending.completedData);
  for(let attempt=0;attempt<3;attempt++){
    saveDraft(pending,storage);pending=loadDraft(storage,{now:NOW});
    assert.deepEqual(pending.completedData,frozen);assert.deepEqual(JSON.parse(storage.getItem(DRAFT_STORAGE_KEY)).completedData,frozen);
    pending=prepareDraftForAuth(pending,{now:NOW});assert.deepEqual(pending.completedData,frozen);
  }
});

test('verified ownership remains stable across saving retries without retaining an email',()=>{
  const original=prepareDraftForAuth(createDraft('search',{title:'Bizonytalan mentés',locationIds:[city.id],maxPrice:80},{now:NOW}),{now:NOW});
  const saving=prepareDraftSave(original,{id:USER.id},{now:NOW});
  assert.equal(saving.ownerId,USER.id);assert.equal(Object.hasOwn(saving,'expectedEmail'),false);
  const storage=store();saveDraft(saving,storage);const restored=loadDraft(storage,{now:NOW});
  assert.throws(()=>prepareDraftSave(restored,{id:'different-account',email:USER.email},{now:NOW}),/másik fiók/);
  const retry=prepareDraftSave(restored,{id:USER.id,email:'changed-address@example.hu'},{now:NOW});
  assert.equal(retry.creationRequestId,saving.creationRequestId);assert.deepEqual(retry.completedData,saving.completedData);
  assert.equal(retry.ownerId,USER.id);assert.equal(Object.hasOwn(retry,'expectedEmail'),false);
});

test('an explicit uncommitted account handoff preserves input while saving receipts remain owner-bound',()=>{
  const original=createDraft('property',{title:'Félbehagyott telek',type:'Telek',locationId:city.id,price:50,area:600},{now:NOW});
  for(const initial of [original,prepareDraftForAuth(original,{now:NOW})]){
    const claimed=bindDraft(initial,{id:'previous-account'},{now:NOW});
    assert.throws(()=>bindDraft(claimed,{id:'new-account'},{now:NOW}),/másik fiók/);
    const transferred=bindDraft(claimed,{id:'new-account'},{now:NOW,allowOwnerChange:true});
    assert.equal(transferred.ownerId,'new-account');assert.equal(transferred.phase,claimed.phase);
    assert.equal(transferred.creationRequestId,claimed.creationRequestId);assert.deepEqual(transferred.data,claimed.data);
    assert.deepEqual(transferred.completedData,claimed.completedData);
  }
  const saving=prepareDraftSave(original,{id:'previous-account'},{now:NOW});
  for(const immutable of [saving,markDraftSaved(saving,'created-property',{now:NOW})]){
    assert.throws(()=>bindDraft(immutable,{id:'new-account'},{now:NOW,allowOwnerChange:true}),/másik fiók/);
    const awaiting=prepareDraftForAuth(immutable,{now:NOW});
    assert.equal(awaiting.phase,immutable.phase,'Authentication cannot downgrade an immutable save receipt');
    assert.throws(()=>bindDraft(awaiting,{id:'new-account'},{now:NOW,allowOwnerChange:true}),/másik fiók/);
  }
});

test('new property creation freezes requested unpaid places with an empty-photo request before uploads',()=>{
  const storage=store(),images=['https://images.example.test/first.webp','https://images.example.test/second.webp'];
  const original=prepareDraftForAuth(createDraft('property',{title:'Fényképes telek',type:'Telek',locationId:city.id,price:50,area:600,images,photoCapacity:12,photoPurchaseCredits:2},{now:NOW}),{now:NOW});
  const saving=prepareDraftSave(original,USER,{now:NOW}),expected={...original.completedData,images:[],photoCapacity:12,photoPurchaseCredits:2};
  assert.equal(saving.phase,'saving');assert.deepEqual(saving.creationData,expected);assert.deepEqual(saving.completedData,original.completedData);
  assert.equal(Object.isFrozen(saving.creationData),true);assert.equal(Object.isFrozen(saving.creationData.images),true);
  // A lost creation acknowledgement must replay the same empty-photo POST.
  saveDraft(saving,storage);const retry=prepareDraftSave(loadDraft(storage,{now:NOW}),USER,{now:NOW});
  assert.equal(retry.creationRequestId,original.creationRequestId);assert.deepEqual(retry.creationData,expected);assert.deepEqual(retry.completedData.images,images);
  assert.throws(()=>bindDraft(retry,{id:'different-account'},{now:NOW,allowOwnerChange:true}),/másik fiók/);
  const search=prepareDraftSave(createDraft('search',{title:'Keresésem',locationIds:[city.id],maxPrice:70},{now:NOW}),USER,{now:NOW});
  assert.equal(Object.hasOwn(search,'creationData'),false,'Search creation retains its single-request contract');
  const terms={photoCapacity:11,photoPurchaseCredits:1};
  const withTerms=prepareDraftSave(original,USER,{now:NOW,photoTerms:terms});
  assert.equal(withTerms.creationData.photoCapacity,11);assert.equal(withTerms.creationData.photoPurchaseCredits,1);
  assert.deepEqual(withTerms.completedData,original.completedData,'Reading consent does not rewrite the original form');
  const fixed=prepareDraftSave(withTerms,USER,{now:NOW,photoTerms:{photoCapacity:20,photoPurchaseCredits:10}});
  assert.deepEqual(fixed.creationData,withTerms.creationData,'A retry cannot change the initial reservation quote');
});

test('legacy uncertain property creation replays its original full photo payload without inventing a new request',()=>{
  const storage=store(),original=prepareDraftSave(createDraft('property',{title:'Korábbi fényképes ingatlan',type:'Telek',locationId:city.id,price:50,area:600,images:['https://images.example.test/accepted.webp'],photoCapacity:11,photoPurchaseCredits:1},{now:NOW}),USER,{now:NOW});
  const legacy=structuredClone(original);delete legacy.creationData;
  storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(legacy));const restored=loadDraft(storage,{now:NOW}),retry=prepareDraftSave(restored,USER,{now:NOW});
  assert.equal(Object.hasOwn(retry,'creationData'),false);assert.equal(retry.creationRequestId,legacy.creationRequestId);assert.deepEqual(retry.completedData,legacy.completedData);
});

test('a created-property checkpoint survives reload and cannot be reassigned or reopened',()=>{
  const storage=store(),saving=prepareDraftSave(createDraft('property',{title:'Már létrehozott telek',type:'Telek',locationId:city.id,price:50,area:600,images:[]},{now:NOW}),USER,{now:NOW});
  const checkpoint=acknowledgeDraftCreation(saving,'created-property',{now:NOW});
  saveDraft(checkpoint,storage);const restored=loadDraft(storage,{now:NOW});
  assert.equal(restored.phase,'uploading-photos');assert.equal(restored.savedEntityId,'created-property');assert.equal(restored.ownerId,USER.id);
  assert.equal(restored.creationRequestId,saving.creationRequestId);assert.deepEqual(restored.creationData,saving.creationData);assert.deepEqual(restored.completedData,saving.completedData);
  assert.equal(prepareDraftForAuth(restored,{now:NOW}).phase,'uploading-photos');assert.equal(prepareDraftSave(restored,USER,{now:NOW}).phase,'uploading-photos');
  assert.throws(()=>bindDraft(restored,{id:'other-account'},{now:NOW,allowOwnerChange:true}),/másik fiók/);
  assert.throws(()=>updateDraft(restored,{phase:'editing'},{now:NOW}),/már létrejött/);
  assert.deepEqual(acknowledgeDraftCreation(restored,'created-property',{now:NOW}),restored);
  assert.throws(()=>acknowledgeDraftCreation(restored,'different-property',{now:NOW}),/azonosítója/);
  for(const invalid of [{...checkpoint,savedEntityId:''},{...checkpoint,ownerId:null},{...checkpoint,kind:'search'}]){
    storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(invalid));assert.equal(loadDraft(storage,{now:NOW}),null,'Invalid checkpoints must not resume photo writes');
  }
});

test('photo attachment freezes only photo fields and retries the same created entity',()=>{
  const storage=store(),saving=prepareDraftSave(createDraft('property',{title:'Készülő képgaléria',type:'Telek',locationId:city.id,price:50,area:600},{now:NOW}),USER,{now:NOW});
  const checkpoint=acknowledgeDraftCreation(saving,'created-property',{now:NOW,property:{id:'created-property',ownerId:USER.id,photoCapacity:11,photoSlots:[{id:'80000000-0000-4000-8000-000000000001',url:null,expiresAt:'2027-01-01T00:00:00Z',expired:false}]}});
  const receipt={images:['https://images.example.test/uploaded.webp'],photoCapacity:11,photoPurchaseCredits:0,ownerId:'forged-owner',title:'Nem fotóadat',slotId:'private'};
  const pending=prepareDraftPhotos(checkpoint,receipt,{now:NOW});
  assert.deepEqual(pending.photoData,{images:receipt.images,photoCapacity:11,photoPurchaseCredits:0});
  assert.equal(Object.isFrozen(pending.photoData),true);assert.equal(Object.isFrozen(pending.photoData.images),true);
  assert.deepEqual(pending.creationData,saving.creationData);assert.deepEqual(pending.completedData,saving.completedData);
  saveDraft(pending,storage);const restored=loadDraft(storage,{now:NOW});
  assert.deepEqual(prepareDraftPhotos(restored,receipt,{now:NOW}),restored);assert.equal(restored.savedEntityId,'created-property');
  assert.throws(()=>prepareDraftPhotos(restored,{...receipt,images:[]},{now:NOW}),/már nem módosíthatók/);
  assert.throws(()=>prepareDraftPhotos(saving,receipt,{now:NOW}),/Előbb hozd létre/);
  assert.throws(()=>prepareDraftPhotos(checkpoint,{...receipt,photoPurchaseCredits:-1},{now:NOW}),/érvénytelenek/);
  const saved=markDraftSaved(restored,'created-property',{now:NOW});
  assert.equal(saved.phase,'saved');assert.deepEqual(saved.creationData,restored.creationData);assert.deepEqual(saved.photoData,restored.photoData);
  assert.equal(saved.creationRequestId,restored.creationRequestId);assert.equal(saved.ownerId,restored.ownerId);
  assert.throws(()=>markDraftSaved(restored,'different-property',{now:NOW}),/azonosítója eltér/);
});

test('listing-origin drafts retain one opaque source identity across edits, reload and authentication',()=>{
  const storage=store(),propertyKey='property-'+'a'.repeat(64),otherPropertyKey='property-'+'b'.repeat(64);
  const origin=originFromListing('property',propertyKey);
  let draft=createDraft('search',{title:'Saját keresésem',locationIds:[city.id],maxPrice:80},{now:NOW,origin});
  const identity=draft.creationRequestId;
  assert.deepEqual(draft.origin,{kind:'property',key:propertyKey});
  assert.equal(sameDraftOrigin(draft,'search',origin),true);
  draft=updateDraft(draft,{data:{title:'Átírt saját keresés',locationIds:[district.id],maxPrice:90},step:3,origin:originFromListing('property',otherPropertyKey)},{now:NOW});
  assert.deepEqual(draft.origin,origin,'Changing the current criteria must not rewrite the original listing identity');
  assert.equal(sameDraftOrigin(draft,'search',origin),true,'The same source resumes even after criteria or source display values change');
  assert.equal(sameDraftOrigin(draft,'search',originFromListing('property',otherPropertyKey)),false);
  assert.equal(sameDraftOrigin(draft,'property',origin),false);
  saveDraft(draft,storage);draft=loadDraft(storage,{now:NOW});
  assert.deepEqual(draft.origin,origin);assert.equal(draft.step,3);assert.equal(draft.creationRequestId,identity);
  draft=prepareDraftSave(prepareDraftForAuth(draft,{now:NOW}),USER,{now:NOW});
  assert.deepEqual(draft.origin,origin);assert.equal(draft.creationRequestId,identity);
  assert.equal('origin' in draft.data,false);assert.equal('origin' in draft.completedData,false);assert.equal('sourceKey' in draft.completedData,false);
  assert.equal(JSON.stringify(draft.completedData).includes(propertyKey),false,'Public source identity is local draft metadata, never creation input');
  assert.notEqual(createDraft('search',{}, {now:NOW,origin:originFromListing('property',otherPropertyKey)}).creationRequestId,identity);
  const searchOrigin=originFromListing('search','search-'+'c'.repeat(64));
  assert.equal(sameDraftOrigin(createDraft('property',{}, {now:NOW,origin:searchOrigin}),'property',searchOrigin),true);
});

test('location starts compare the current exact canonical set independently of order, duplicates and original source',()=>{
  const origin=originFromLocations([district,city,district]);
  assert.deepEqual(origin,{kind:'locations',locationIds:[city.id,district.id].sort()});
  const original=originFromListing('property','property-'+'d'.repeat(64));
  let draft=createDraft('search',{locationIds:[district.id,city.id,city.id]},{now:NOW,origin:original});
  assert.equal(sameDraftOrigin(draft,'search',origin),true,'A location start may resume a search originally seeded from a listing');
  assert.equal(sameDraftOrigin(draft,'search',originFromLocations([city.id])),false,'A subset is a different search');
  assert.equal(sameDraftOrigin(draft,'search',originFromLocations([city.id,district.id,'city:Szeged'])),false,'An extra selected location starts a new draft');
  draft=updateDraft(draft,{data:{locationIds:[city.id]}},{now:NOW});
  assert.equal(sameDraftOrigin(draft,'search',origin),false,'The old originating choices do not override edited current choices');
  assert.equal(sameDraftOrigin(draft,'search',originFromLocations([city.id])),true);
  assert.equal(sameDraftOrigin({...draft,data:{locationIds:[city.id,'unknown-location']}},'search',originFromLocations([city.id])),false);
  assert.equal(sameDraftOrigin(createDraft('property',{locationId:city.id},{now:NOW}),'search',originFromLocations([city.id])),false);
  const storage=store(),fromPicker=createDraft('search',{locationIds:[city.id]},{now:NOW,origin});
  saveDraft(fromPicker,storage);assert.deepEqual(loadDraft(storage,{now:NOW}).origin,origin);
});

test('origin sanitization rejects positional keys and private IDs while preserving older drafts without false listing matches',()=>{
  const sourceId='1252f520-aefe-4a9c-b1b6-932ef64fe38a',opaque='property-'+'e'.repeat(64);
  for(const key of ['property-1',sourceId,'property-'+sourceId,'property-'+'E'.repeat(64),'search-'+'e'.repeat(64),opaque+'extra',null])assert.equal(originFromListing('property',key),null);
  assert.equal(normalizeDraftOrigin({kind:'property',key:opaque},'property'),null,'A property draft originates from a search teaser, never another property');
  assert.equal(normalizeDraftOrigin({kind:'locations',locationIds:[city.id]},'property'),null);
  assert.equal(originFromLocations([]),null);assert.equal(originFromLocations([city.id,'unknown-location']),null);assert.equal(originFromLocations(new Array(1)),null);
  assert.equal(originFromLocations(Array(MAX_SEARCH_LOCATIONS+1).fill(city.id)),null);
  const storage=store(),draft=createDraft('search',{title:'Régebbi piszkozat',locationIds:[city.id],origin:{key:sourceId},sourceKey:sourceId},{now:NOW,origin:{kind:'property',key:opaque,id:sourceId,ownerId:USER.id,street:'Titkos utca',latitude:47}});
  saveDraft(draft,storage);const raw=JSON.parse(storage.getItem(DRAFT_STORAGE_KEY));
  assert.deepEqual(raw.origin,{kind:'property',key:opaque});assert.equal(JSON.stringify(raw).includes(sourceId),false);assert.equal('origin' in raw.data,false);assert.equal('sourceKey' in raw.data,false);
  delete raw.origin;storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(raw));const legacy=loadDraft(storage,{now:NOW});
  assert.ok(legacy);assert.equal(legacy.origin,undefined);assert.equal(sameDraftOrigin(legacy,'search',originFromListing('property',opaque)),false);
  assert.equal(sameDraftOrigin(legacy,'search',originFromLocations([city.id])),true,'A legacy draft still has verifiable current location choices');
  assert.equal(sameDraftOrigin(legacy,'search',originBlank('search')),false,'Missing provenance never silently becomes a blank-source identity');
});

test('blank-origin drafts resume only the same empty-start flow and retain their original request identity',()=>{
  const origin=originBlank('search'),draft=createDraft('search',{title:'Elkezdett keresés',locationIds:[city.id]},{now:NOW,origin});
  assert.deepEqual(origin,{kind:'blank',entityKind:'search'});assert.equal(sameDraftOrigin(draft,'search',origin),true);
  assert.equal(sameDraftOrigin(draft,'property',originBlank('property')),false);
  assert.equal(sameDraftOrigin(draft,'search',originFromListing('property','property-'+'f'.repeat(64))),false);
  const reopened=updateDraft(prepareDraftForAuth(draft,{now:NOW}),{phase:'editing',data:{maxPrice:90}},{now:NOW});
  assert.equal(reopened.creationRequestId,draft.creationRequestId);assert.deepEqual(reopened.origin,origin);
  assert.equal(originBlank('unknown'),null);assert.equal(normalizeDraftOrigin({kind:'blank',entityKind:'property'},'search'),null);
});

test('property teaser seeds a relaxed search using chosen canonical locations and safe attributes',()=>{
  const source={prefill:{locations:[district],type:'Lakás',price:72.9,area:64,rooms:3,condition:'Felújított',building:'Tégla',constructionAge:'10–30 év közötti',view:'Kertre néző',ceilingHeight:'3 m feletti',floor:14,heatingType:'Hőszivattyú',balcony:true,elevator:false},title:'Más címe',description:'Más leírása',address:'Titkos cím',id:'source'};
  const data=prefillFromTeaser('search',source,{locations:[city,district]});
  assert.deepEqual(data.locationIds,[city.id,district.id]);assert.deepEqual([data.minPrice,data.maxPrice,data.minRooms,data.maxRooms],[null,85,3,null]);assert.deepEqual([data.minArea,data.maxArea],[55,null]);
  assert.deepEqual(data.conditions,['Új/felújított']);assert.deepEqual(data.buildings,['Tégla']);assert.deepEqual(data.heatingTypes,['Hőszivattyú']);assert.deepEqual(data.floors,[8]);
  assert.equal(data.balcony,true);assert.equal(data.elevator,false);assert.equal('address' in data,false);assert.equal('description' in data,false);assert.notEqual(data.title,source.title);assert.ok(data.title.includes('+1'));
});

test('property-to-search rounds relaxed price upward and area downward without inventing upper room or area bounds',()=>{
  for (const [price,area,maxPrice,minArea] of [[165,64,185,55],[50,60,55,50],[100,50,110,45],[45.454545,100,50,90],[45.454546,100,55,90],[0.000001,5,5,null],[null,null,null,null]]) {
    const data=prefillFromTeaser('search',{prefill:{type:'Lakás',locations:[city],price,area,rooms:2.5}});
    assert.deepEqual([data.maxPrice,data.minArea],[maxPrice,minArea],`price=${price}, area=${area}`);
    assert.deepEqual([data.minPrice,data.maxArea,data.minRooms,data.maxRooms],[null,null,2,null]);
    if(maxPrice!=null)assert.equal(maxPrice%5,0);if(minArea!=null)assert.equal(minArea%5,0);
  }
  const source=sanitizeTeaserPrefill('property',{locations:[city],type:'Lakás',price:165000000,area:64,rooms:3},{pricesInHuf:true});
  const converted=prefillFromTeaser('search',{prefill:source});
  assert.equal(converted.maxPrice,185,'API HUF prices convert once, then round in million-HUF units');
  const empty=prefillFromTeaser('search');
  assert.equal(empty.type,undefined);assert.deepEqual([empty.minPrice,empty.maxPrice,empty.minArea,empty.maxArea,empty.minRooms,empty.maxRooms],[null,null,null,null,null,null]);
  const invalid=prefillFromTeaser('search',{prefill:{price:-5,area:0}});
  assert.deepEqual([invalid.maxPrice,invalid.minArea],[null,null]);
  assert.equal(prefillFromTeaser('search',{prefill:{rooms:.5}}).minRooms,null,'A source property below one room must not invent a minimum that excludes itself');
});

test('editable search drafts ceil legacy bounds while frozen creation payloads keep their original receipt fields',()=>{
 const storage=store(),legacy=createDraft('search',{type:'Lakás',locationIds:[city.id],minRooms:2.5,maxRooms:'4.5'},{now:NOW});
 saveDraft(legacy,storage);assert.deepEqual([loadDraft(storage,{now:NOW}).data.minRooms,loadDraft(storage,{now:NOW}).data.maxRooms],[3,5]);
 const pending=structuredClone(prepareDraftSave(createDraft('search',{type:'Lakás',locationIds:[city.id],minRooms:3,maxRooms:5},{now:NOW}),USER,{now:NOW}));
 pending.data.minRooms=2.5;pending.data.maxRooms='4.5';pending.completedData.minRooms=2.5;pending.completedData.maxRooms='4.5';
 storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(pending));
 const restored=loadDraft(storage,{now:NOW});assert.deepEqual(restored.completedData,pending.completedData);
 assert.deepEqual(prepareDraftSave(restored,USER,{now:NOW}).completedData,pending.completedData,'Accepted old requests must retry the exact original payload');
 assert.deepEqual([restored.data.minRooms,restored.data.maxRooms],[2.5,'4.5']);
});

test('suggested editable names summarize canonical place and entered price/size within seventy characters',()=>{
  const search=suggestEntityTitle('search',{type:'Lakás',locations:[city],maxPrice:'85',minArea:'55',minRooms:'3'});
  assert.match(search,/Lakást keresek/);assert.match(search,/Debrecen/);assert.match(search,/85 M Ft-ig/);assert.match(search,/55\+ m²/);assert.ok(search.length<=70);
  const property=suggestEntityTitle('property',{type:'Ház',locationId:city.id,price:'165',area:'120'});
  assert.match(property,/^Eladó ház/);assert.match(property,/Debrecen/);assert.match(property,/165 M Ft/);assert.match(property,/120 m²/);assert.ok(property.length<=70);
  for(const [type,start]of [['Lakás','Eladó lakás'],['Ház','Eladó ház'],['Telek','Eladó telek'],['Nyaraló','Eladó nyaraló'],['Garázs','Eladó garázs'],['Iroda','Eladó iroda'],['Üzlethelyiség','Eladó üzlethelyiség'],['Egyéb','Eladó egyéb ingatlan'],['ismeretlen','Eladó ingatlan']]){
    const data={type,locationId:city.id,price:58,area:65},title=suggestEntityTitle('property',data);
    assert.ok(title.startsWith(start+' – Debrecen'),type);assert.ok(title.length<=70);assert.deepEqual(data,{type,locationId:city.id,price:58,area:65},'A suggestion must not rewrite profile data');
  }
  const originalTitle='Telek eladó – saját megfogalmazás',memory=store(),draft=createDraft('property',{title:originalTitle,type:'Telek',locationId:city.id},{now:NOW,editor:{titleGenerated:false}});
  saveDraft(updateDraft(draft,{data:{price:35}},{now:NOW}),memory);assert.equal(loadDraft(memory,{now:NOW}).data.title,originalTitle,'Existing and manually supplied titles must keep their original wording');
  assert.equal(suggestEntityTitle('search',{type:'Lakás',locations:[city],maxPrice:'',minArea:null,minRooms:''}),'Lakást keresek – Debrecen');
  assert.match(suggestEntityTitle('search',{type:'Lakás',locations:[city],minRooms:2.5}),/2,5\+ szoba/);
  const longPlace=locations.filter(location=>location.kind==='neighborhood').sort((a,b)=>b.label.length-a.label.length)[0];
  const compact=suggestEntityTitle('search',{type:'Üzlethelyiség',locations:[longPlace,city,district],maxPrice:999.99,minArea:12345});
  assert.ok(compact.length<=70);assert.match(compact,/\+2 helyszín/);assert.equal(compact.includes('NaN'),false);
  assert.ok(suggestEntityTitle('property',{type:'Üzlethelyiség',locationId:city.id,price:1e50,area:1e50}).length<=70);
});

test('search teaser copies only unambiguous property values and never invents an exact address',()=>{
  const neighborhood=locations.find(location=>location.kind==='neighborhood');
  const source={prefill:{locations:[city,district],type:'Ház',minPrice:60,maxPrice:90,minArea:100,maxArea:100,minRooms:3,maxRooms:3,conditions:['Jó'],buildings:['Tégla','Panel'],constructionAges:[],views:['Panorámás'],heatingTypes:['Gázkazán'],floors:[11],balcony:true,elevator:true},title:'Más neve',description:'Más szövege',buyerName:'Más neve',street:'Titkos utca'};
  const data=prefillFromTeaser('property',source);
  assert.equal(data.type,'Ház');assert.equal(data.locationId,undefined);assert.equal(data.price,undefined);assert.equal(data.area,100);assert.equal(data.rooms,3);assert.equal(data.condition,'Jó');assert.equal(data.building,undefined);assert.equal(data.view,'Panorámás');assert.equal(data.floor,undefined);assert.equal(data.balcony,false);
  for (const field of ['description','buyerName','street','address','houseNumber']) assert.equal(field in data,false,field);
  assert.equal(prefillFromTeaser('property',{prefill:{...source.prefill,locations:[neighborhood]}}).locationId,undefined);
  assert.equal(prefillFromTeaser('property',{prefill:{...source.prefill,locations:[city]}}).locationId,city.id);
});

test('public seed normalization converts HUF once, strips private data and generates short editable names',()=>{
  const safe=sanitizeTeaserPrefill('property',{...city,locations:[city],type:'Lakás',price:72900000,condition:'Ismeretlen',building:'Tégla',street:'Titkos',id:'source',latitude:47},{pricesInHuf:true});
  assert.equal(safe.price,72.9);assert.equal(safe.condition,'');assert.equal(safe.building,'Tégla');assert.equal('street' in safe,false);assert.equal('id' in safe,false);assert.equal('latitude' in safe,false);
  const name=suggestEntityTitle('search',{type:'Lakás',locations:[city,district]});assert.ok(name.includes('Lakás'));assert.ok(name.includes('Debrecen'));assert.ok(name.includes('+1'));assert.ok(name.length<=70);
  for (const teaser of [...demoLanding().properties,...demoLanding().searches]) {assert.ok(teaser.prefill.locations.length);assert.equal('id' in teaser.prefill,false);assert.equal('addressDetails' in teaser.prefill,false);}
});

test('demo creation requests survive reload and another tab without duplicating or accepting changed payload',()=>{
  const storage=store(),first=createModel(storage),otherTab=createModel(storage),data={title:'Új keresés',locationIds:[city.id],maxPrice:80,minRooms:null,floors:[11]};
  const before=first.getState().searches.length,saved=first.saveEntity('search',data,undefined,{creationRequestId:requestId});assert.deepEqual(saved.floors,[8],'Persisted current selection changes without changing the original creation signature');
  const replay=otherTab.saveEntity('search',{...data},undefined,{creationRequestId:requestId});assert.equal(replay.id,saved.id);assert.equal(otherTab.getState().searches.length,before+1);
  assert.equal(createModel(storage).saveEntity('search',data,undefined,{creationRequestId:requestId}).id,saved.id);
  assert.throws(()=>otherTab.saveEntity('search',{...data,maxPrice:81},undefined,{creationRequestId:requestId}),/másik kitöltés/);
  const raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.userId='u1';storage.setItem(STORAGE_KEY,JSON.stringify(raw));
  const otherOwner=createModel(storage).saveEntity('search',data,undefined,{creationRequestId:requestId});assert.notEqual(otherOwner.id,saved.id);assert.equal(otherOwner.ownerId,'u1');
});

test('API sends creation identity on POST only and reads live stored sessions',async()=>{
  const calls=[];globalThis.fetch=async(url,options)=>{calls.push({url,options});return response({id:'saved-search',...JSON.parse(options.body)});};
  const api=new ApiModel({baseUrl:'https://api.example.hu',token:'token'}),data={title:'Keresés',locationIds:[city.id],maxPrice:80,minRooms:null};
  await api.saveEntity('search',data,undefined,{creationRequestId:requestId});assert.equal(JSON.parse(calls[0].options.body).creationRequestId,requestId);assert.equal(JSON.parse(calls[0].options.body).maxPrice,80000000);
  await assert.rejects(api.saveEntity('search',data,'existing',{creationRequestId:requestId}),/létrehozási/);
  const previousStorage=globalThis.localStorage,previousConfig=globalThis.OTTHONRA_CONFIG;globalThis.localStorage=store();globalThis.OTTHONRA_CONFIG={mode:'demo'};
  try {globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({baseUrl:'https://api.example.hu',token:'first'}));assert.equal(getModel().token,'first');globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({baseUrl:'https://api.example.hu',token:'second'}));assert.equal(getModel().token,'second');} finally {globalThis.localStorage=previousStorage;globalThis.OTTHONRA_CONFIG=previousConfig;}
});

test('last initiated login wins when older authentication responses arrive after a newer login',async()=>authScenario(async storage=>{
  const oldGate=deferred(),newGate=deferred();
  globalThis.fetch=async(url,options)=>{
    if(new URL(url).pathname==='/api/auth/login'){const identity=JSON.parse(options.body).email;await (identity==='old@example.hu'?oldGate:newGate).promise;return response({token:identity});}
    return authResponse(url,options);
  };
  const oldLogin=connectApi('https://api.example.hu','old@example.hu','old-password');
  const oldRejected=assert.rejects(oldLogin,error=>error.code==='AUTH_ATTEMPT_SUPERSEDED');
  const newLogin=connectApi('https://api.example.hu','new@example.hu','new-password');
  newGate.resolve();const newest=await newLogin;assert.equal(newest.token,'new@example.hu');
  oldGate.resolve();await oldRejected;
  assert.equal(getModel().token,'new@example.hu');assert.equal(JSON.parse(storage.getItem(API_CONFIG_KEY)).token,'new@example.hu');
  const marker=storage.getItem(AUTH_ATTEMPT_KEY);assert.ok(marker);assert.equal(marker.includes('@'),false);assert.equal(marker.includes('password'),false);
}));

test('an older login cannot become active while a newer initiated login is still pending',async()=>authScenario(async storage=>{
  const oldGate=deferred(),newGate=deferred();
  globalThis.fetch=async(url,options)=>{
    if(new URL(url).pathname==='/api/auth/login'){const identity=JSON.parse(options.body).email;await (identity==='old@example.hu'?oldGate:newGate).promise;return response({token:identity});}
    return authResponse(url,options);
  };
  const oldLogin=connectApi('https://api.example.hu','old@example.hu','old-password'),oldRejected=assert.rejects(oldLogin,error=>error.code==='AUTH_ATTEMPT_SUPERSEDED');
  const newLogin=connectApi('https://api.example.hu','new@example.hu','new-password');
  oldGate.resolve();await oldRejected;assert.equal(storage.getItem(API_CONFIG_KEY),null);
  newGate.resolve();assert.equal((await newLogin).token,'new@example.hu');assert.equal(getModel().token,'new@example.hu');
}));

test('logout invalidates a pending login even while authenticated account verification is delayed',async()=>authScenario(async storage=>{
  const verifying=deferred(),release=deferred();
  globalThis.fetch=async(url,options)=>{
    const path=new URL(url).pathname;
    if(path==='/api/auth/login')return response({token:'delayed@example.hu'});
    if(path==='/api/me'){verifying.resolve();await release.promise;}
    return authResponse(url,options);
  };
  const login=connectApi('https://api.example.hu','delayed@example.hu','test-password'),rejected=assert.rejects(login,error=>error.code==='AUTH_ATTEMPT_SUPERSEDED');
  await verifying.promise;const oldMarker=storage.getItem(AUTH_ATTEMPT_KEY);disconnectApi();assert.notEqual(storage.getItem(AUTH_ATTEMPT_KEY),oldMarker);
  release.resolve();await rejected;assert.equal(storage.getItem(API_CONFIG_KEY),null);assert.notEqual(getModel().mode,'api');
}));

test('an external session change also invalidates an older pending login without updating the auth nonce',async()=>authScenario(async storage=>{
  const verifying=deferred(),release=deferred();
  globalThis.fetch=async(url,options)=>{
    const path=new URL(url).pathname;
    if(path==='/api/auth/login')return response({token:'old@example.hu'});
    if(path==='/api/me'){verifying.resolve();await release.promise;}
    return authResponse(url,options);
  };
  const login=connectApi('https://api.example.hu','old@example.hu','test-password'),rejected=assert.rejects(login,error=>error.code==='AUTH_ATTEMPT_SUPERSEDED');
  await verifying.promise;const marker=storage.getItem(AUTH_ATTEMPT_KEY),newer=JSON.stringify({baseUrl:'https://api.example.hu',token:'external-newer-token'});storage.setItem(API_CONFIG_KEY,newer);
  release.resolve();await rejected;assert.equal(storage.getItem(API_CONFIG_KEY),newer);assert.equal(storage.getItem(AUTH_ATTEMPT_KEY),marker);assert.equal(getModel().token,'external-newer-token');
}));

test('anonymous API lookups and landing seeds use public endpoints without authentication',async()=>{
  const previousConfig=globalThis.OTTHONRA_CONFIG,previousLocation=globalThis.location,previousFetch=globalThis.fetch,calls=[];
  globalThis.OTTHONRA_CONFIG={mode:'api'};globalThis.location={origin:'https://otthonra.example.hu'};
  globalThis.fetch=async(url,options)=>{calls.push({url,options});return response(new URL(url).pathname.endsWith('/public/landing')?{properties:[{prefill:{locations:[city],type:'Lakás',price:72900000,area:64,rooms:3}}],searches:[{prefill:{locations:[city],type:'Lakás',minPrice:null,maxPrice:80000000,minRooms:null,maxRooms:3}}]}:{items:[city]});};
  try {
    assert.equal((await findPublicLocations('Debrecen',12,{kind:'property'}))[0].id,city.id);assert.deepEqual(await findPublicStreets('utca',city.id),[]);
    const landing=await fetchLanding();assert.equal(landing.properties[0].prefill.price,72.9);assert.equal(landing.searches[0].prefill.maxPrice,80);assert.equal(landing.searches[0].prefill.minPrice,null);
    assert.ok(calls.every(call=>!call.options.headers.Authorization));assert.ok(calls.some(call=>call.url.includes('/api/locations?')));assert.ok(calls.some(call=>call.url.includes('/api/streets?')));assert.ok(calls.every(call=>!call.url.includes('.gz')));
  } finally {globalThis.OTTHONRA_CONFIG=previousConfig;globalThis.location=previousLocation;globalThis.fetch=previousFetch;}
});

test('new floor and garden fields survive draft reload and completed payload freezing without source identity',()=>{
 const storage=store(),data={type:'Lakás',floor:'2',buildingFloors:'5',excludeTopFloor:true,excludeGroundFloorAndBelow:false,airConditioning:true,privateGarden:false,sharedGarden:true,ownerId:'private-owner',accessToken:'private-token'};
 let draft=createDraft('property',data,{now:NOW});draft=saveDraft(draft,storage);
 const restored=loadDraft(storage,{now:NOW});
 assert.deepEqual([restored.data.buildingFloors,restored.data.privateGarden,restored.data.sharedGarden],['5',false,true]);
 assert.equal('ownerId' in restored.data,false);assert.equal('accessToken' in restored.data,false);
 const pending=prepareDraftForAuth(restored,{now:NOW});assert.equal(pending.completedData.buildingFloors,'5');assert.equal(pending.completedData.privateGarden,false);assert.equal(pending.completedData.sharedGarden,true,'Retain retired fields in an old frozen creation receipt without using them as an active criterion');
 const search=createDraft('search',data,{now:NOW});saveDraft(search,storage);const q=loadDraft(storage,{now:NOW});
 assert.deepEqual([q.data.excludeTopFloor,q.data.excludeGroundFloorAndBelow,q.data.airConditioning,q.data.privateGarden,q.data.sharedGarden],[true,false,true,false,true]);
});

test('teaser amenities seed only known positive requirements and never infer a building height or exclusion preference',()=>{
 const property={prefill:{type:'Lakás',locations:[city],floor:2,buildingFloors:5,airConditioning:true,privateGarden:false,sharedGarden:true,excludeTopFloor:true}};
 const q=prefillFromTeaser('search',property);
 assert.deepEqual([q.excludeTopFloor,q.excludeGroundFloorAndBelow,q.airConditioning,q.privateGarden,q.sharedGarden],[false,false,true,false,undefined]);
 assert.equal('buildingFloors' in q,false);assert.deepEqual(q.floors,[2]);
 const p=prefillFromTeaser('property',{prefill:{type:'Lakás',locations:[city],excludeTopFloor:true,excludeGroundFloorAndBelow:true,airConditioning:true,privateGarden:true,sharedGarden:false}});
 assert.equal(p.airConditioning,true);assert.equal(p.privateGarden,true);assert.equal('sharedGarden' in p,false);assert.equal('buildingFloors' in p,false);assert.equal('floor' in p,false);
});

test('public prefills bound building heights, keep false distinct from unknown and discard inapplicable gardens',()=>{
 const p=sanitizeTeaserPrefill('property',{type:'Lakás',locations:[city],floor:0,buildingFloors:0,privateGarden:false,sharedGarden:true,airConditioning:null,addressDetails:{street:'private'}});
 assert.deepEqual([p.buildingFloors,p.privateGarden,p.sharedGarden,p.airConditioning],[0,false,undefined,null]);assert.equal('addressDetails' in p,false);assert.equal(Object.hasOwn(p,'sharedGarden'),false);
 for(const buildingFloors of [-1,1.5,201,true])assert.equal(sanitizeTeaserPrefill('property',{type:'Lakás',buildingFloors}).buildingFloors,null);
 assert.equal(sanitizeTeaserPrefill('property',{type:'Lakás',floor:3,buildingFloors:2}).buildingFloors,null);
 const house=sanitizeTeaserPrefill('property',{type:'Ház',floor:2,buildingFloors:3,privateGarden:true,sharedGarden:true,airConditioning:true});
 assert.deepEqual([house.floor,house.buildingFloors,house.privateGarden,house.sharedGarden,house.airConditioning],[null,null,null,undefined,true]);
 const h=sanitizeTeaserPrefill('search',{type:'Ház',excludeTopFloor:true,excludeGroundFloorAndBelow:true,privateGarden:true,sharedGarden:true,airConditioning:true});
 assert.deepEqual([h.excludeTopFloor,h.excludeGroundFloorAndBelow,h.privateGarden,h.sharedGarden,h.airConditioning],[false,false,false,undefined,true]);
});


test('raised and upper-range floor metadata persist in drafts while interval-only search seeds never invent an exact upper floor',()=>{
 const storage=store(),data={title:'Magas emeleti otthon',type:'Lakás',floor:9,floorIsUpperRange:true,buildingFloors:12};
 const d=saveDraft(createDraft('property',data,{now:NOW}),storage);const restored=loadDraft(storage,{now:NOW});assert.equal(restored.data.floorIsUpperRange,true);
 const frozen=prepareDraftForAuth(restored,{now:NOW});assert.equal(frozen.completedData.floorIsUpperRange,true);
 const raised=sanitizeTeaserPrefill('property',{type:'Lakás',locations:[city],floor:0.5,buildingFloors:0});assert.equal(raised.floor,0.5);assert.equal(raised.buildingFloors,0);
 assert.deepEqual(prefillFromTeaser('search',{prefill:{...raised,rooms:2}}).floors,[0.5]);
 assert.deepEqual(prefillFromTeaser('search',{prefill:{type:'Lakás',locations:[city],floor:12,floorIsUpperRange:false}}).floors,[8]);
 const grouped=prefillFromTeaser('property',{prefill:{type:'Lakás',locations:[city],floors:[8]}});assert.equal('floor' in grouped,false,'An eighth-plus preference is not a known exact property floor');
 const exact=prefillFromTeaser('property',{prefill:{type:'Lakás',locations:[city],floors:[0.5]}});assert.equal(exact.floor,0.5);assert.equal(d.creationRequestId,frozen.creationRequestId);
});

test('alternative floors or attic criteria never invent one branch when seeding a seller draft',()=>{
 for(const floors of [[3],[0.5,2]]){
  const seed=prefillFromTeaser('property',{prefill:{type:'Lakás',locations:[city],floors,atticPreference:'only'}});
  assert.equal(seed.floor,undefined);assert.equal(seed.isAttic,undefined,'Floors OR attic does not establish that the offered property is an attic');
 }
 assert.equal(prefillFromTeaser('property',{prefill:{type:'Lakás',locations:[city],floors:[],atticPreference:'only'}}).isAttic,true);
 const excluded=prefillFromTeaser('property',{prefill:{type:'Lakás',locations:[city],floors:[3],atticPreference:'exclude'}});
 assert.equal(excluded.floor,3);assert.equal(excluded.isAttic,false);
});


test('a completed demo creation receipt is acknowledged before newly tightened description validation',()=>{
 const storage=store(),first=createModel(storage),safe={title:'Régebben elmentett keresés',locationIds:[city.id],type:'Lakás',maxPrice:80,floors:[11],description:'Csendes otthont keresek.'};
 const saved=first.saveEntity('search',safe,undefined,{creationRequestId:requestId});
 const legacy={...safe,description:'Anna kukac pelda pont hu'};
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));const row=raw.searches.find(x=>x.id===saved.id);row.description=legacy.description;
 const frozen=createDraft('search',legacy,{now:NOW}).data;
 raw.creationRequests.find(x=>x.requestId===requestId).signature=JSON.stringify(frozen,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const restored=createModel(storage),count=restored.getState().searches.length;assert.equal(restored.saveEntity('search',legacy,undefined,{creationRequestId:requestId}).id,saved.id);assert.equal(restored.getState().searches.length,count);
 assert.throws(()=>restored.saveEntity('search',legacy),/Elérhetőséget/,'A fresh create cannot use the old receipt exemption');
});

test('copying a public search has a distinct resumable origin and clones criteria without its description',()=>{
 const sourceKey='search-'+'a'.repeat(64),origin=originFromSearchCopy(sourceKey);
 assert.deepEqual(origin,{kind:'search',key:sourceKey,mode:'copy'});
 assert.equal(normalizeDraftOrigin(origin,'property'),null);
 assert.equal(normalizeDraftOrigin({kind:'search',key:sourceKey},'search'),null);
 const original={locations:[city],type:'Lakás',minPrice:45,maxPrice:90,minArea:45,maxArea:120,minRooms:1.5,maxRooms:4.5,conditions:['Jó'],buildings:['Panel','Tégla'],floors:[0.5,9],heatingTypes:['Gázcirkó'],atticPreference:'exclude',minEnergyRating:'B',description:'Világos otthont keresünk.',moveIn:'Azonnal',financing:'Önerő',balcony:true,airConditioning:true,privateGarden:true};
 const data=prefillFromSearchClone({clonePrefill:original});
 for(const field of ['minPrice','maxPrice','minArea','maxArea','conditions','buildings','atticPreference','minEnergyRating','moveIn','financing','balcony','airConditioning','privateGarden'])assert.deepEqual(data[field],original[field],field);
 assert.deepEqual([data.minRooms,data.maxRooms],[2,5],'Legacy search criteria clone as rounded-up whole room bounds');
 assert.equal(Object.hasOwn(data,'description'),false,'The new search starts with its own description');
 assert.equal(data.publicMaxPrice,null);assert.equal(data.hideMaxPrice,false);
 assert.deepEqual(data.floors,[0.5,8],'Legacy ninth-plus criteria clone into the current eighth-plus control');
 assert.deepEqual(data.heatingTypes,['Gázkazán / cirkó']);assert.deepEqual(data.locationIds,[city.id]);assert.match(data.title,/Debrecen/);
 const draft=createDraft('search',data,{origin,now:NOW});assert.equal(sameDraftOrigin(draft,'search',origin),true);
 assert.equal(sameDraftOrigin(draft,'property',origin),false);
});

test('new privacy, certificate and attic fields plus incomplete other-floor choices survive draft and frozen payload round trips',()=>{
 const storage=store(),draft=createDraft('property',{type:'Lakás',locationId:city.id,hideStreet:false,hideHouseNumber:true,balcony:null,isAttic:false,energyRating:'A+',energyRatingScheme:'2023'},{now:NOW,editor:{floorMode:'other',floorOther:'1',buildingFloorsMode:'other',buildingFloorsOther:'20'}});
 saveDraft(draft,storage);const saved=loadDraft(storage,{now:NOW});assert.deepEqual(saved.data,draft.data);
 assert.equal(saved.editor.floorMode,'other');assert.equal(saved.editor.floorOther,'1');assert.equal(saved.editor.buildingFloorsOther,'20');
 const completed=prepareDraftSave(prepareDraftForAuth(saved,{now:NOW}),USER,{now:NOW});assert.equal(completed.completedData.balcony,null);assert.equal(completed.completedData.isAttic,false);assert.equal(completed.completedData.hideStreet,false);
});


test('private and public budgets persist in own drafts while public seeds and automatic names use only the public cap',()=>{
 const source={type:'Lakás',locationIds:['city:Debrecen'],locations:[getLocation('city:Debrecen')],maxPrice:80,publicMaxPrice:70,hideMaxPrice:true,minArea:30};
 const draft=createDraft('search',source,{now:NOW});
 assert.equal(draft.data.maxPrice,80);assert.equal(draft.data.publicMaxPrice,70);assert.equal(draft.data.hideMaxPrice,true);
 assert.match(suggestEntityTitle('search',source),/70 M Ft/);assert.doesNotMatch(suggestEntityTitle('search',source),/80 M Ft/);
 const seed=sanitizeTeaserPrefill('search',source);assert.equal(seed.maxPrice,70);assert.equal(Object.hasOwn(seed,'publicMaxPrice'),false);
 const copied=prefillFromSearchClone(source);assert.equal(copied.maxPrice,70);assert.equal(copied.publicMaxPrice,null);assert.equal(copied.hideMaxPrice,false);
 const fromProperty=prefillFromTeaser('search',{prefill:{type:'Lakás',price:75,area:60,rooms:2,locations:[getLocation('city:Debrecen')]}});
 assert.equal(fromProperty.maxPrice,85);assert.equal(fromProperty.publicMaxPrice,null);assert.equal(fromProperty.hideMaxPrice,false);
});

test('editing a saved private-budget draft retains the hide switch without cloning it into new searches',()=>{
 const storage=store(),source={locations:[city],locationIds:[city.id],type:'Lakás',maxPrice:80,publicMaxPrice:80,hideMaxPrice:true,description:'Saját megfogalmazás.'};
 const original=createDraft('search',source,{now:NOW});saveDraft(original,storage);
 const resumed=loadDraft(storage,{now:NOW});assert.equal(resumed.data.hideMaxPrice,true);assert.equal(resumed.data.publicMaxPrice,80);assert.equal(resumed.data.description,source.description);
 const modified=updateDraft(resumed,{data:{...resumed.data,hideMaxPrice:false,publicMaxPrice:null}},{now:NOW});saveDraft(modified,storage);
 const shown=loadDraft(storage,{now:NOW});assert.equal(shown.data.hideMaxPrice,false);assert.equal(shown.data.publicMaxPrice,null);assert.equal(shown.data.maxPrice,80);
 const copy=prefillFromSearchClone(source);assert.equal(copy.maxPrice,80);assert.equal(copy.hideMaxPrice,false);assert.equal(copy.publicMaxPrice,null);assert.equal(Object.hasOwn(copy,'description'),false);
});


test('blank public budgets fall back to the actual cap in automatic titles and public seeds while zero never falls back',()=>{
 const source={type:'Lakás',locationIds:['city:Debrecen'],locations:[getLocation('city:Debrecen')],maxPrice:80};
 for(const publicMaxPrice of [undefined,null,'']){
  assert.match(suggestEntityTitle('search',{...source,publicMaxPrice}),/80 M Ft/);
  assert.equal(sanitizeTeaserPrefill('search',{...source,publicMaxPrice}).maxPrice,80);
 }
 assert.doesNotMatch(suggestEntityTitle('search',{...source,publicMaxPrice:0}),/80 M Ft/);
 assert.equal(sanitizeTeaserPrefill('search',{...source,publicMaxPrice:0}).maxPrice,0);
});


test('paid photo draft quantities preserve single-place purchases without rounding to a pack',()=>{
 const memory=store();for(const photoCapacity of [10,11,12,110]){const draft=createDraft('property',{title:'Fényképes ingatlan',photoCapacity,photoPurchaseCredits:photoCapacity-10,images:Array.from({length:photoCapacity},(_,index)=>`https://photos.example.test/${index}.webp`)},{now:NOW});saveDraft(draft,memory);const saved=loadDraft(memory,{now:NOW});assert.equal(saved.data.photoCapacity,photoCapacity);assert.equal(saved.data.photoPurchaseCredits,photoCapacity-10);assert.equal(saved.data.images.length,photoCapacity);}
});


test('public year seeds preserve exactness, derive search age and never invent a seller year from a search interval',()=>{
 const year=new Date().getUTCFullYear(),property={type:'Lakás',locations:[city],price:50,area:60,rooms:3,constructionYear:year-8,constructionYearExact:true};
 const publicSeed=sanitizeTeaserPrefill('property',property);assert.equal(publicSeed.constructionYear,year-8);assert.equal(publicSeed.constructionYearExact,true);
 const search=prefillFromTeaser('search',{prefill:publicSeed});assert.deepEqual(search.constructionAges,['10 évnél fiatalabb']);assert.equal(search.higherFloorWithElevator,false);
 const seller=prefillFromTeaser('property',{prefill:{type:'Lakás',locations:[city],constructionAges:['10–30 év közötti']}});assert.equal(seller.constructionYear,undefined);assert.equal(seller.constructionAge,undefined);
 const clone=prefillFromSearchClone({prefill:{type:'Lakás',locations:[city],floors:[1,3],higherFloorWithElevator:true,financing:'Főként önerő'}});assert.equal(clone.higherFloorWithElevator,true);assert.equal(clone.financing,'Főként önerő');
 for(const [type,start]of [['Lakás','Lakást keresek'],['Ház','Házat keresek'],['Telek','Telket keresek'],['Nyaraló','Nyaralót keresek'],['Garázs','Garázst keresek'],['Iroda','Irodát keresek'],['Üzlethelyiség','Üzlethelyiséget keresek']])assert.ok(suggestEntityTitle('search',{type}).startsWith(start));
});

test('land drafts, safe teaser seeds and search copies retain all land facts and discard residential constraints',()=>{
 const memory=store(),data={title:'Telek eladó',type:'Telek',locationId:city.id,locations:[city],price:30,area:800,landType:'Lakóövezeti telek',landPosition:'Belterület',landZone:'Lke',maxBuildability:0,maxBuildingHeight:7.5,landElectricity:'plot',landWater:'street',landGas:'none',landSewer:'',rooms:4,condition:'Jó',floor:2};
 const draft=createDraft('property',data,{now:NOW});saveDraft(draft,memory);const restored=loadDraft(memory,{now:NOW});assert.equal(restored.data.landType,data.landType);assert.equal(restored.data.maxBuildability,0);assert.deepEqual([restored.data.rooms,restored.data.condition,restored.data.floor],[0,'',null]);
 const safe=sanitizeTeaserPrefill('property',{...data,phone:'private',street:'private'});assert.equal(safe.landWater,'street');assert.equal(Object.hasOwn(safe,'phone'),false);
 const request=prefillFromTeaser('search',{prefill:safe});assert.deepEqual(request.landTypes,[data.landType]);assert.equal(request.minBuildability,0);assert.equal(request.minBuildingHeight,7.5);assert.equal(request.minRooms,null);assert.deepEqual(request.conditions,[]);
 const copy=prefillFromSearchClone({prefill:{...request,maxPrice:40,landElectricityOptions:['plot','street'],minBuildability:0}});assert.deepEqual(copy.landElectricityOptions,['plot','street']);assert.equal(copy.minBuildability,0);
 const offer=prefillFromTeaser('property',{prefill:{...copy,minArea:800,maxArea:800}});assert.equal(offer.landType,data.landType);assert.equal(offer.landElectricity,'');assert.equal(offer.maxBuildability,null,'A requested minimum is not an authoritative seller maximum');assert.equal(offer.rooms,0);
 const home=updateDraft(draft,{data:{type:'Lakás'}},{now:NOW});assert.equal(Object.hasOwn(home.data,'landType'),false);assert.equal(Object.hasOwn(home.data,'maxBuildability'),false);
});

test('commercial drafts and safe prefills retain optional subtypes without rooms or private source data',()=>{
 const property={type:'Üzlethelyiség',commercialType:'Utcai bejáratos',rooms:99,wholeRooms:99,halfRooms:99,locationId:city.id,locations:[city],price:40,area:65,condition:'Jó'},query=prefillFromTeaser('search',property);
 assert.deepEqual(query.commercialTypes,['Utcai bejáratos']);assert.equal(query.minRooms,null);assert.equal(query.maxRooms,null);assert.doesNotMatch(suggestEntityTitle('search',{...query,minRooms:9}),/szoba/);
 const source={...query,commercialTypes:['Utcai bejáratos','Egyéb'],description:'Nem klónozható',minRooms:3,maxRooms:3},clone=prefillFromSearchClone(source);assert.deepEqual(clone.commercialTypes,source.commercialTypes);assert.equal(clone.minRooms,null);assert.equal(clone.maxRooms,null);assert.equal(clone.description,undefined);
 const scalar=prefillFromTeaser('property',{...source,commercialTypes:['Egyéb']});assert.equal(scalar.commercialType,'Egyéb');assert.deepEqual([scalar.rooms,scalar.wholeRooms,scalar.halfRooms],[0,null,null]);assert.equal(prefillFromTeaser('property',source).commercialType,'');
 const storage=store(),draft=createDraft('property',property,{now:NOW});saveDraft(draft,storage);const restored=loadDraft(storage,{now:NOW});assert.equal(restored.data.commercialType,property.commercialType);assert.equal(restored.data.rooms,0);
 const switched=updateDraft(restored,{data:{type:'Lakás'}},{now:NOW});assert.equal(Object.hasOwn(switched.data,'commercialType'),false);assert.equal(Object.hasOwn(switched.data,'commercialTypes'),false);
 const oldData={title:'Korábbi üzlethelyiség',type:'Üzlethelyiség',locationId:city.id,rooms:2.5,wholeRooms:2,halfRooms:1},legacy={...createDraft('property',oldData,{now:NOW}),phase:'awaiting-auth',expectedEmail:USER.email,completedData:oldData};
 storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(legacy));const pending=loadDraft(storage,{now:NOW});assert.deepEqual(pending.completedData,oldData);assert.equal(pending.creationRequestId,legacy.creationRequestId);assert.equal(Object.hasOwn(pending.completedData,'commercialType'),false,'Frozen pre-subtype receipts keep their original field set');
});

const purchaseIds=['90000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000002'];
const activatedSlots=count=>Array.from({length:count},(_,index)=>({id:`80000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`,url:null,expiresAt:'2027-01-20T10:00:00.000Z',expired:false}));
function pendingPhotoDraft({quantity=2,editingExisting=false}={}){
 const original=prepareDraftSave(createDraft('property',{title:'Fizetésre váró telek',type:'Telek',locationId:city.id,price:50,area:600,photoCapacity:10+quantity,images:[]},{now:NOW}),USER,{now:NOW,photoTerms:{photoCapacity:10+quantity,photoPurchaseCredits:quantity}});
 return acknowledgeDraftCreation(original,'created-property',{now:NOW,purchaseId:purchaseIds[0],property:{id:'created-property',ownerId:USER.id,photoCapacity:10,photoSlots:[],pendingPhotoPurchaseIds:[purchaseIds[0]]},...(editingExisting?{editingExisting:true,photoScopeId:`property:${USER.id}:created-property`}:{})});
}
test('unpaid server reservations retain their property and stable payment identity without granting upload rights',()=>{
 const memory=store(),pending=pendingPhotoDraft();assert.equal(pending.phase,'awaiting-photo-payment');assert.equal(pending.savedEntityId,'created-property');assert.equal(pending.photoPurchaseId,purchaseIds[0]);assert.match(pending.paymentRequestId,/^[a-f0-9-]{36}$/);assert.equal(pending.activePhotoCapacity,10);assert.deepEqual(pending.activePhotoSlots,[]);
 saveDraft(pending,memory);const restored=loadDraft(memory,{now:NOW});assert.equal(restored.paymentRequestId,pending.paymentRequestId);assert.equal(restored.creationRequestId,pending.creationRequestId);assert.equal(prepareDraftForAuth(restored,{now:NOW}).phase,'awaiting-photo-payment');assert.equal(prepareDraftSave(restored,USER,{now:NOW}).phase,'awaiting-photo-payment');assert.throws(()=>bindDraft(restored,{id:'other'},{allowOwnerChange:true,now:NOW}),/másik fiók/);assert.throws(()=>updateDraft(restored,{phase:'editing'},{now:NOW}),/már létrejött/);assert.throws(()=>prepareDraftPhotos(restored,{images:[],photoCapacity:12,photoPurchaseCredits:0},{now:NOW}));assert.throws(()=>markDraftSaved(restored,'created-property',{now:NOW}),/fizetés/);
 const active={purchase:{id:purchaseIds[0],propertyId:'created-property',status:'active'},property:{id:'created-property',ownerId:USER.id,photoCapacity:12,photoSlots:activatedSlots(2)}};
 for(const invalid of [{...active,purchase:{...active.purchase,status:'pending'}},{...active,purchase:{...active.purchase,id:purchaseIds[1]}},{...active,property:{...active.property,ownerId:'other'}},{...active,property:{...active.property,photoCapacity:20}}])assert.throws(()=>acknowledgeDraftPhotoPayment(restored,invalid,{now:NOW}));
 const paid=acknowledgeDraftPhotoPayment(restored,active,{now:NOW});assert.equal(paid.phase,'uploading-photos');assert.equal(paid.activePhotoCapacity,12);assert.deepEqual(paid.activePhotoSlots,activatedSlots(2).map(slot=>({...slot,isFree:false})));assert.equal(paid.paymentRequestId,pending.paymentRequestId);assert.equal(prepareDraftPhotos(paid,{images:['https://images.example.test/photo.webp'],photoCapacity:12,photoPurchaseCredits:0},{now:NOW}).photoData.photoCapacity,12);assert.throws(()=>prepareDraftPhotos(paid,{images:[],photoCapacity:12,photoPurchaseCredits:2},{now:NOW}),/aktiváld/);
});
test('separate pending photo purchases advance only until the desired capacity is active',()=>{
 const pending=pendingPhotoDraft(),first={purchase:{id:purchaseIds[0],propertyId:'created-property',status:'active'},property:{id:'created-property',ownerId:USER.id,photoCapacity:11,photoSlots:activatedSlots(1),pendingPhotoPurchaseIds:[purchaseIds[1]]}};
 const next=acknowledgeDraftPhotoPayment(pending,first,{now:NOW});assert.equal(next.phase,'awaiting-photo-payment');assert.equal(next.photoPurchaseId,purchaseIds[1]);assert.notEqual(next.paymentRequestId,pending.paymentRequestId);assert.equal(next.ownerId,USER.id);
 const enough=acknowledgeDraftPhotoPayment(pending,{...first,property:{...first.property,photoCapacity:12,photoSlots:activatedSlots(2)}},{now:NOW});assert.equal(enough.phase,'uploading-photos');assert.equal(enough.photoPurchaseId,purchaseIds[0]);
});
test('existing-editor payment checkpoints accept only the exact owned photo scope',()=>{
 const memory=store(),pending=pendingPhotoDraft({editingExisting:true});saveDraft(pending,memory);const restored=loadDraft(memory,{now:NOW});assert.equal(restored.editingExisting,true);assert.equal(restored.photoScopeId,`property:${USER.id}:created-property`);
 for(const photoScopeId of ['property:other:created-property',`property:${USER.id}:different`, 'unrelated']){assert.throws(()=>acknowledgeDraftCreation(prepareDraftSave(createDraft('property',{title:'Tulajdonolt telek'},{now:NOW}),USER,{now:NOW}),'created-property',{now:NOW,photoScopeId}));memory.setItem(DRAFT_STORAGE_KEY,JSON.stringify({...pending,photoScopeId}));assert.equal(loadDraft(memory,{now:NOW}),null);}
});

test('a server-confirmed missing legacy creation adopts the new empty-image request with its original receipt and owner',()=>{
 const original=prepareDraftSave(createDraft('property',{title:'Régi lezárt képes hirdetés',type:'Telek',photoCapacity:12,photoPurchaseCredits:2,images:['https://images.example.test/legacy.webp']},{now:NOW}),USER,{now:NOW}),legacy={...original};delete legacy.creationData;
 const migrated=prepareLegacyDraftCreation(legacy,{now:NOW});assert.equal(migrated.phase,'saving');assert.equal(migrated.creationRequestId,legacy.creationRequestId);assert.equal(migrated.id,legacy.id);assert.equal(migrated.ownerId,legacy.ownerId);assert.deepEqual(migrated.completedData,legacy.completedData);assert.deepEqual(migrated.creationData.images,[]);assert.equal(migrated.creationData.photoCapacity,12);assert.equal(migrated.creationData.photoPurchaseCredits,2);assert.equal(Object.isFrozen(migrated.creationData),true);
 assert.throws(()=>prepareLegacyDraftCreation(migrated,{now:NOW}));assert.throws(()=>prepareLegacyDraftCreation(prepareDraftForAuth(createDraft('property',{title:'Még nem mentett'},{now:NOW}),{now:NOW}),{now:NOW}));
});

test('opaque postal evidence survives authentication and creation snapshots but never crosses an existing owner or a map/search draft',()=>{
 const evidence={addressValidation:'opaque-private-evidence',addressValidationExpiresAt:'2026-11-19T10:00:00.000Z'},data={title:'Várakozó otthon',locationId:city.id,street:'Böszörményi út',houseNumber:'1/C',...evidence};
 const initial=createDraft('property',data,{now:NOW}),auth=prepareDraftForAuth(initial,{now:NOW}),owned=bindDraft(auth,USER,{now:NOW}),saving=prepareDraftSave(owned,USER,{now:NOW});
 for(const snapshot of [saving.data,saving.completedData,saving.creationData]){assert.equal(snapshot.addressValidation,evidence.addressValidation);assert.equal(snapshot.addressValidationExpiresAt,evidence.addressValidationExpiresAt);assert.equal(snapshot.houseNumber,'1/C');}
 assert.equal(saving.creationRequestId,initial.creationRequestId);const storage=store();saveDraft(saving,storage);assert.equal(loadDraft(storage,{now:NOW}).creationData.addressValidation,evidence.addressValidation);
 const rebound=bindDraft(owned,{id:'different-owner'},{now:NOW,allowOwnerChange:true});assert.equal(rebound.data.addressValidation,undefined);assert.equal(rebound.completedData.addressValidation,undefined);assert.equal(owned.completedData.addressValidation,evidence.addressValidation,'The previous immutable snapshot remains unchanged');
 const cleared=updateDraft(initial,{data:{addressValidation:null,addressValidationExpiresAt:null}},{now:NOW});assert.equal(cleared.data.addressValidation,undefined);
 for(const draft of [createDraft('search',data,{now:NOW}),createDraft('property',{...data,type:'Telek',noPostalAddress:true,mapLatitude:47.53,mapLongitude:21.63},{now:NOW})])assert.equal(draft.data.addressValidation,undefined);
});
