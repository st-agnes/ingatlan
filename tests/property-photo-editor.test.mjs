import test from 'node:test';
import assert from 'node:assert/strict';
import {createPropertyPhotoSession,propertyPhotoCapacityPlan,validatePropertyPhotoFile,inspectPropertyPhoto,prepareStoredPropertyPhotos,MAX_PROPERTY_PHOTO_BYTES} from '../dist/property-photo-editor.js';

const file=(name='otthon.jpg',type='image/jpeg')=>Object.assign(new Blob(['photo'],{type}),{name});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function fixture(initial=null){
 let record=initial,clears=0,urlSequence=0;const uploads=[],changes=[],revoked=[];
 const store={
  async load(scopeId,{ownerKey}){if(record?.ownerKey&&record.ownerKey!==ownerKey)throw new Error('owner mismatch');if(record&&!record.ownerKey&&ownerKey)record={...record,ownerKey,revision:record.revision+1};return record?structuredClone(record):null;},
  async save(scopeId,value){if(value.revision!==(record?.revision||0))throw new Error('revision conflict');record=structuredClone({...value,scopeId,revision:value.revision+1});return structuredClone(record);},
  async clear(_scope,{revision}={}){if(record&&revision!==record.revision)throw new Error('revision conflict');record=null;clears++;}
 };
 const options={scopeId:'draft-a',store,inspect:async()=>({width:200,height:100}),objectUrls:{createObjectURL:()=>'blob:test-'+(++urlSequence),revokeObjectURL:url=>revoked.push(url)},upload:async(photo,{requestId})=>{uploads.push({photo,requestId});return {url:'https://photos.test/'+requestId,thumbnailUrl:'https://photos.test/thumb/'+requestId};},onChange:value=>changes.push(value)};
 return {store,options,uploads,changes,revoked,get record(){return record;},get clears(){return clears;}};
}

test('capacity pricing keeps the first ten free and prices persistent slots independently of image count',()=>{
 assert.deepEqual(propertyPhotoCapacityPlan(0,10),{count:0,currentCapacity:10,photoCapacity:10,cost:0});
 assert.equal(propertyPhotoCapacityPlan(11,10).photoCapacity,20);assert.equal(propertyPhotoCapacityPlan(11,10).cost,10);
 assert.equal(propertyPhotoCapacityPlan(21,10).cost,11);assert.equal(propertyPhotoCapacityPlan(21,20).cost,1);
 assert.equal(propertyPhotoCapacityPlan(1,25).photoCapacity,25);assert.equal(propertyPhotoCapacityPlan(1,25).cost,0);
 assert.throws(()=>propertyPhotoCapacityPlan(201,10));
});

test('file validation rejects unsupported, empty and oversized files without attempting an upload',()=>{
 assert.equal(validatePropertyPhotoFile(file()),true);assert.equal(validatePropertyPhotoFile(file('photo.webp','image/webp')),true);
 assert.throws(()=>validatePropertyPhotoFile(file('photo.gif','image/gif')),reason=>reason.code==='PHOTO_TYPE_INVALID');
 assert.throws(()=>validatePropertyPhotoFile(new Blob([],{type:'image/png'})),reason=>reason.code==='PHOTO_EMPTY');
 assert.throws(()=>validatePropertyPhotoFile({type:'image/jpeg',size:MAX_PROPERTY_PHOTO_BYTES+1,arrayBuffer(){}}),reason=>reason.code==='PHOTO_TOO_LARGE');
});

test('decoded dimensions allow exactly forty megapixels and always release the decoded bitmap',async()=>{
 const original=globalThis.createImageBitmap;let width=8000,closed=0;globalThis.createImageBitmap=async()=>({width,height:5000,close(){closed++;}});
 try{assert.deepEqual(await inspectPropertyPhoto(file()),{width:8000,height:5000});width++;await assert.rejects(inspectPropertyPhoto(file()),reason=>reason.code==='PHOTO_PIXELS_EXCEEDED');assert.equal(closed,2);}finally{if(original)globalThis.createImageBitmap=original;else delete globalThis.createImageBitmap;}
});

test('selection, accessible reorder and removal persist originals and expose only server URLs to JSON callers',async()=>{
 const f=fixture(),session=createPropertyPhotoSession({...f.options,images:['https://photos.test/existing']});await session.ready;
 await session.addFiles([file('first.jpg'),file('second.jpg')]);assert.equal(f.uploads.length,0);assert.equal(f.record.photos.length,3);assert.ok(f.record.photos[1].file instanceof Blob);
 const before=session.getPhotos(),second=before[2].id,secondUrl=before[2].src,firstUrl=before[1].src;await session.move(second,-1);assert.equal(f.record.photos[1].name,'second.jpg');assert.equal(session.getPhotos()[1].index,1);
 assert.deepEqual(session.getStoredImages(),['https://photos.test/existing']);assert.deepEqual(f.changes.at(-1),{images:['https://photos.test/existing'],photoCapacity:10});
 await session.remove(second);assert.equal(f.record.photos.length,2);assert.ok(f.revoked.includes(secondUrl));
 session.cleanup();assert.equal(f.clears,0);assert.ok(f.record.photos[1].file instanceof Blob);assert.ok(f.revoked.includes(firstUrl));
});

test('flush waits for decoding and durable writes before leaving the anonymous form',async()=>{
 const f=fixture(),pending=deferred(),session=createPropertyPhotoSession({...f.options,inspect:()=>pending.promise});await session.ready;
 const adding=session.addFiles([file()]);let flushed=false;const flush=session.flush().then(()=>{flushed=true;});await Promise.resolve();assert.equal(flushed,false);
 pending.resolve({width:20,height:10});await adding;await flush;assert.equal(f.record.photos.length,1);assert.equal(f.uploads.length,0);
 await assert.rejects(session.prepareForSave(),reason=>reason.code==='PHOTO_AUTH_REQUIRED');session.cleanup();
});

test('anonymous capacity consent is durable, distinct from the unpaid baseline and reused after authentication',async()=>{
 const f=fixture(),session=createPropertyPhotoSession(f.options);await session.ready;await session.addFiles([file()]);await session.setPhotoCapacity(20);
 await assert.rejects(session.validateForSave(),reason=>reason.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');assert.equal(f.record.basePhotoCapacity,10);assert.equal(f.record.consentedCapacity,null);
 await session.confirmCapacity(true);await session.flush();assert.equal(f.record.consentedCapacity,20);session.cleanup();
 const prepared=await prepareStoredPropertyPhotos('draft-a',{...f.options,photoCapacity:20,basePhotoCapacity:10,ownerKey:'owner-a'});
 assert.equal(prepared.photoCapacity,20);assert.equal(prepared.images.length,1);assert.equal(f.uploads.length,1);assert.equal(f.record.basePhotoCapacity,10);assert.equal(f.record.consentedCapacity,20);assert.ok(f.record.photos[0].file instanceof Blob);assert.equal(f.clears,0);
});

test('an unpaid desired capacity cannot become paid merely by reloading its draft value',async()=>{
 const f=fixture(),first=createPropertyPhotoSession(f.options);await first.ready;await first.setPhotoCapacity(20);first.cleanup();
 const reloaded=createPropertyPhotoSession({...f.options,photoCapacity:20,basePhotoCapacity:10,ownerKey:'owner-a'});await reloaded.ready;
 assert.equal(reloaded.getPlan().cost,10);assert.equal(reloaded.getPlan().confirmed,false);await assert.rejects(reloaded.prepareForSave(),reason=>reason.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');assert.equal(f.uploads.length,0);reloaded.cleanup();
});

test('uploads use per-file immutable request IDs, retain originals and resume successful stages after interruption',async()=>{
 const f=fixture();let fail=true;const original=f.options.upload;
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',upload:async(photo,options)=>{if(photo.name==='second.jpg'&&fail){fail=false;throw new Error('temporary upload failure');}return original(photo,options);}});
 await session.ready;await session.addFiles([file('first.jpg'),file('second.jpg')]);const ids=f.record.photos.map(photo=>photo.id);
 await assert.rejects(session.prepareForSave(),/temporary/);assert.equal(f.uploads.length,1);assert.ok(f.record.photos.every(photo=>photo.file instanceof Blob));
 const prepared=await session.prepareForSave();assert.equal(f.uploads.length,2);assert.deepEqual(f.uploads.map(row=>row.requestId),ids);assert.deepEqual(prepared.images,ids.map(id=>'https://photos.test/'+id));assert.equal(f.clears,0);
 await session.commit();assert.equal(f.clears,1);assert.equal(f.record,null);session.cleanup();
});

test('account replacement and late upload receipts never publish staged URLs in another session',async()=>{
 const f=fixture(),reply=deferred();let active=true;
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',isCurrent:()=>active,upload:()=>reply.promise});await session.ready;await session.addFiles([file()]);const count=f.changes.length;
 const pending=session.prepareForSave();await new Promise(resolve=>setImmediate(resolve));active=false;reply.resolve({url:'https://photos.test/stale'});
 await assert.rejects(pending,reason=>reason.code==='PHOTO_EDITOR_STALE');assert.equal(f.changes.length,count);assert.equal(f.record.photos[0].url,undefined);assert.ok(f.record.photos[0].file instanceof Blob);session.cleanup();
});

test('setOwnerKey permits the first authenticated owner but invalidates a later account switch',async()=>{
 const f=fixture(),session=createPropertyPhotoSession(f.options);await session.ready;await session.addFiles([file()]);await session.setOwnerKey('owner-a');assert.equal(f.record.ownerKey,'owner-a');
 await assert.rejects(session.setOwnerKey('owner-b'),reason=>reason.code==='PHOTO_EDITOR_STALE');await assert.rejects(session.prepareForSave(),reason=>reason.code==='PHOTO_EDITOR_STALE');assert.equal(f.uploads.length,0);session.cleanup();
});

test('quota failures preserve the acknowledged order and block silent form completion',async()=>{
 const f=fixture(),session=createPropertyPhotoSession(f.options);await session.ready;await session.addFiles([file('kept.jpg')]);const original=f.store.save;
 f.store.save=async()=>{throw new Error('Nincs elég szabad tárhely');};await assert.rejects(session.addFiles([file('rejected.jpg')]),/tárhely/);assert.equal(session.getPhotos().length,1);assert.equal(f.record.photos.length,1);await assert.rejects(session.flush(),/tárhely/);
 f.store.save=original;await session.remove(session.getPhotos()[0].id);await session.flush();assert.equal(f.record.photos.length,0);session.cleanup();
});

test('queued edits never change a prepared upload snapshot or let its receipt erase newer ordering',async()=>{
 const f=fixture(),pending=deferred();let first=true;const original=f.options.upload;
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',upload:async(photo,options)=>{if(first){first=false;await pending.promise;}return original(photo,options);}});await session.ready;await session.addFiles([file('first.jpg'),file('second.jpg')]);const ids=f.record.photos.map(photo=>photo.id);
 const saving=session.prepareForSave();await new Promise(resolve=>setImmediate(resolve));const moving=session.move(ids[1],-1);pending.resolve();const prepared=await saving;await moving;
 assert.deepEqual(prepared.images,ids.map(id=>'https://photos.test/'+id));assert.deepEqual(f.record.photos.map(photo=>photo.id),[ids[1],ids[0]]);assert.ok(prepared.revision<f.record.revision);await assert.rejects(session.commit(),/revision conflict/);assert.equal(f.clears,0);assert.ok(f.record.photos.every(photo=>photo.file instanceof Blob));session.cleanup();
});
