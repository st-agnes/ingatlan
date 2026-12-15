import test from 'node:test';
import assert from 'node:assert/strict';
import {createPropertyPhotoSession,propertyPhotoCapacityPlan,validatePropertyPhotoFile,inspectPropertyPhoto,prepareStoredPropertyPhotos,MAX_PROPERTY_PHOTO_BYTES} from '../dist/property-photo-editor.js';

const file=(name='otthon.jpg',type='image/jpeg')=>Object.assign(new Blob(['photo'],{type}),{name});
const png=(width,height)=>{const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQr7f/DwADewHd7G6LTwAAAABJRU5ErkJggg==','base64');bytes.writeUInt32BE(width,16);bytes.writeUInt32BE(height,20);return Object.assign(new Blob([bytes],{type:'image/png'}),{name:'original.png'});};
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

test('capacity pricing keeps ten free places and allows single paid places without a pack',()=>{
 assert.deepEqual(propertyPhotoCapacityPlan(0,10),{count:0,currentCapacity:10,photoCapacity:10,cost:0});
 assert.equal(propertyPhotoCapacityPlan(11,10).photoCapacity,11);assert.equal(propertyPhotoCapacityPlan(11,10).cost,1);
 assert.equal(propertyPhotoCapacityPlan(21,10).cost,11);assert.equal(propertyPhotoCapacityPlan(21,20).cost,1);
 assert.equal(propertyPhotoCapacityPlan(1,25).photoCapacity,25);assert.equal(propertyPhotoCapacityPlan(1,25).cost,0);
 assert.throws(()=>propertyPhotoCapacityPlan(111,10));
});

test('file validation rejects unsupported and empty files while allowing large originals for resizing',()=>{
 assert.equal(validatePropertyPhotoFile(file()),true);assert.equal(validatePropertyPhotoFile(file('photo.webp','image/webp')),true);
 assert.throws(()=>validatePropertyPhotoFile(file('photo.gif','image/gif')),reason=>reason.code==='PHOTO_TYPE_INVALID');
 assert.throws(()=>validatePropertyPhotoFile(new Blob([],{type:'image/png'})),reason=>reason.code==='PHOTO_EMPTY');
 assert.equal(validatePropertyPhotoFile({type:'image/jpeg',size:MAX_PROPERTY_PHOTO_BYTES+1,arrayBuffer(){}}),true);
 assert.throws(()=>validatePropertyPhotoFile({type:'image/jpeg',size:1.5,arrayBuffer(){}}),reason=>reason.code==='PHOTO_TYPE_INVALID');
});

test('small decoded originals stay unchanged and oversized images use bounded native decoding before WebP encoding',async()=>{
 const originalBitmap=globalThis.createImageBitmap,originalCanvas=globalThis.OffscreenCanvas,decodes=[],draws=[],encodes=[],canvases=[];let closed=0;
 globalThis.createImageBitmap=async(source,options)=>{decodes.push({source,options});return {width:options.resizeWidth??200,height:options.resizeWidth?1200:100,close(){closed++;}};};
 globalThis.OffscreenCanvas=class{constructor(width,height){this.width=width;this.height=height;canvases.push(this);}getContext(){return {drawImage:(...args)=>draws.push(args)};}async convertToBlob(options){encodes.push(options);return new Blob(['optimized WebP'],{type:options.type});}};
 try{
  const small=png(200,100);assert.deepEqual(await inspectPropertyPhoto(small),{width:200,height:100});assert.deepEqual(decodes[0].options,{imageOrientation:'from-image'});assert.equal(canvases.length,0,'A small valid original needs no extra encoding');
  const original=png(8001,5000),prepared=await inspectPropertyPhoto(original);assert.deepEqual(decodes[1].options,{imageOrientation:'from-image',resizeWidth:1920,resizeQuality:'high'});assert.equal(decodes[1].source,original);assert.equal(prepared.width,1920);assert.equal(prepared.height,1200);assert.equal(prepared.file.type,'image/webp');assert.ok(prepared.file.size<=MAX_PROPERTY_PHOTO_BYTES);assert.notEqual(prepared.file,original);assert.deepEqual(encodes,[{type:'image/webp',quality:.85}]);assert.deepEqual(draws[0].slice(1),[0,0,1920,1200]);assert.equal(closed,2);assert.equal(canvases[0].width,0);assert.equal(canvases[0].height,0,'The encoding canvas releases its backing pixels');
 }finally{if(originalBitmap)globalThis.createImageBitmap=originalBitmap;else delete globalThis.createImageBitmap;if(originalCanvas)globalThis.OffscreenCanvas=originalCanvas;else delete globalThis.OffscreenCanvas;}
});

test('a failed resized encoding closes its bitmap and clears the canvas before rejecting',async()=>{
 const originalBitmap=globalThis.createImageBitmap,originalCanvas=globalThis.OffscreenCanvas;let closed=0,canvas;
 globalThis.createImageBitmap=async()=>({width:1920,height:1080,close(){closed++;}});globalThis.OffscreenCanvas=class{constructor(){canvas=this;}getContext(){return {drawImage(){},fillRect(){}};}async convertToBlob(){throw new Error('Encoder unavailable');}};
 try{await assert.rejects(inspectPropertyPhoto(png(8001,5000)),reason=>reason.code==='PHOTO_DECODE_FAILED'||reason.code==='PHOTO_RESIZE_UNAVAILABLE');assert.equal(closed,1);assert.equal(canvas.width,0);assert.equal(canvas.height,0);}finally{if(originalBitmap)globalThis.createImageBitmap=originalBitmap;else delete globalThis.createImageBitmap;if(originalCanvas)globalThis.OffscreenCanvas=originalCanvas;else delete globalThis.OffscreenCanvas;}
});

test('selection, accessible reorder and removal persist originals and expose only server URLs to JSON callers',async()=>{
 const f=fixture(),session=createPropertyPhotoSession({...f.options,images:['https://photos.test/existing']});await session.ready;
 await session.addFiles([file('first.jpg'),file('second.jpg')]);assert.equal(f.uploads.length,0);assert.equal(f.record.photos.length,3);assert.ok(f.record.photos[1].file instanceof Blob);
 const before=session.getPhotos(),second=before[2].id,secondUrl=before[2].src,firstUrl=before[1].src;await session.move(second,-1);assert.equal(f.record.photos[1].name,'second.jpg');assert.equal(session.getPhotos()[1].index,1);
 assert.deepEqual(session.getStoredImages(),['https://photos.test/existing']);assert.deepEqual(f.changes.at(-1),{images:['https://photos.test/existing'],photoCapacity:10,photoPurchaseCredits:0});
 await session.remove(second);assert.equal(f.record.photos.length,2);assert.ok(f.revoked.includes(secondUrl));
 session.cleanup();assert.equal(f.clears,0);assert.ok(f.record.photos[1].file instanceof Blob);assert.ok(f.revoked.includes(firstUrl));
});

test('resized bytes replace the original before durable storage and use the same immutable upload receipt',async()=>{
 const f=fixture(),original=file('large-original.png','image/png'),optimized=new Blob(['optimized WebP bytes'],{type:'image/webp'}),session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',inspect:async()=>({width:1920,height:1200,file:optimized})});await session.ready;await session.addFiles([original]);
 const saved=f.record.photos[0];assert.equal(await saved.file.text(),'optimized WebP bytes');assert.equal(saved.file.type,'image/webp');assert.equal(saved.type,'image/webp');assert.equal(saved.size,optimized.size);assert.deepEqual([saved.width,saved.height],[1920,1200]);assert.equal(saved.name,original.name);assert.equal(f.uploads.length,0);
 await session.prepareForSave();assert.equal(f.uploads.length,1);assert.equal(f.uploads[0].requestId,saved.id);assert.equal(f.uploads[0].photo.name,original.name);assert.equal(f.uploads[0].photo.type,'image/webp');assert.equal(await f.uploads[0].photo.text(),'optimized WebP bytes');assert.equal(await f.record.photos[0].file.text(),'optimized WebP bytes');session.cleanup();
});

test('flush waits for decoding and durable writes before leaving the anonymous form',async()=>{
 const f=fixture(),pending=deferred(),session=createPropertyPhotoSession({...f.options,inspect:()=>pending.promise});await session.ready;
 const adding=session.addFiles([file()]);let flushed=false;const flush=session.flush().then(()=>{flushed=true;});await Promise.resolve();assert.equal(flushed,false);
 pending.resolve({width:20,height:10});await adding;await flush;assert.equal(f.record.photos.length,1);assert.equal(f.uploads.length,0);
 await assert.rejects(session.prepareForSave(),reason=>reason.code==='PHOTO_AUTH_REQUIRED');session.cleanup();
});

test('local selection reports queued, per-file decode and durable-save progress before any upload',async()=>{
 const f=fixture(),first=deferred(),second=deferred(),firstStarted=deferred(),secondStarted=deferred(),saving=deferred(),saveStarted=deferred(),networkProgress=[],seen=[],save=f.store.save;
 f.store.save=async(...args)=>{saveStarted.resolve();await saving.promise;return save(...args);};
 const session=createPropertyPhotoSession({...f.options,onProgress:update=>networkProgress.push(update),inspect:photo=>{seen.push(photo.name);if(seen.length===1){firstStarted.resolve();return first.promise;}secondStarted.resolve();return second.promise;}});await session.ready;
 assert.equal(session.getSelectionProgress(),null);assert.equal(session.isSelecting(),false);
 const selected=[file('first.jpg'),file('second.jpg')],adding=session.addFiles(selected);
 assert.equal(session.isSelecting(),true,'Choosing files enters the busy state synchronously');assert.equal(session.isPreparing(),true);
 assert.deepEqual(session.getSelectionProgress(),{phase:'queued',completed:0,total:2,current:0,name:'',percent:0});
 // File input DOM can be replaced while decoding. Capture its batch at invocation.
 selected.splice(0,selected.length,file('unrelated.jpg'));await firstStarted.promise;
 assert.deepEqual(seen,['first.jpg']);assert.deepEqual(session.getSelectionProgress(),{phase:'processing',completed:0,total:2,current:1,name:'first.jpg',percent:0});
 const snapshot=session.getSelectionProgress();first.resolve({width:20,height:10});
 await secondStarted.promise;assert.deepEqual(seen,['first.jpg','second.jpg']);
 assert.equal(snapshot.completed,0,'Previously observed progress remains a stable snapshot');
 assert.deepEqual(session.getSelectionProgress(),{phase:'processing',completed:1,total:2,current:2,name:'second.jpg',percent:50});
 second.resolve({width:20,height:10});await saveStarted.promise;
 assert.deepEqual(session.getSelectionProgress(),{phase:'saving',completed:2,total:2,current:2,name:'',percent:100});
 assert.equal(session.getPhotos().length,0,'A pending local save cannot publish unacknowledged files');assert.equal(f.record,null);assert.equal(session.isSelecting(),true);assert.equal(f.uploads.length,0);assert.deepEqual(networkProgress,[],'Local names and progress never enter the network-upload callback');
 saving.resolve();await adding;await session.flush();assert.deepEqual(session.getPhotos().map(photo=>photo.name),['first.jpg','second.jpg']);assert.equal(session.getSelectionProgress(),null);assert.equal(session.isSelecting(),false);assert.equal(session.isPreparing(),false);assert.equal(f.uploads.length,0);session.cleanup();
});

test('a later decode failure preserves the entire acknowledged batch and selection can recover',async()=>{
 const f=fixture(),networkProgress=[],session=createPropertyPhotoSession({...f.options,onProgress:value=>networkProgress.push(value),inspect:async photo=>{if(photo.name==='broken.jpg')throw new Error('Nem olvasható fénykép');return {width:20,height:10};}});await session.ready;
 await session.addFiles([file('kept.jpg')]);const before=structuredClone(f.record),kept=session.getPhotos();
 await assert.rejects(session.addFiles([file('valid.jpg'),file('broken.jpg')]),/Nem olvasható/);
 assert.deepEqual(f.record,before);assert.deepEqual(session.getPhotos(),kept);assert.equal(session.isSelecting(),false);assert.equal(session.isPreparing(),false);
 assert.deepEqual(session.getSelectionProgress(),{phase:'error',completed:1,total:2,current:2,name:'broken.jpg',percent:50});await assert.rejects(session.flush(),/Nem olvasható/);
 await session.addFiles([file('recovered.jpg')]);await session.flush();assert.deepEqual(session.getPhotos().map(photo=>photo.name),['kept.jpg','recovered.jpg']);assert.equal(session.getSelectionProgress(),null);assert.deepEqual(networkProgress,[]);assert.equal(f.uploads.length,0);session.cleanup();
});

test('paid selection approval is durable, distinct from the unpaid baseline and reused after authentication',async()=>{
 const f=fixture(),session=createPropertyPhotoSession(f.options);await session.ready;await session.addFiles(Array.from({length:10},(_,i)=>file(`free-${i}.jpg`)));await session.addPaidFiles([file('paid-a.jpg'),file('paid-b.jpg')]);
 assert.equal((await session.validateForSave()).confirmed,true);assert.equal(f.record.basePhotoCapacity,10);assert.equal(f.record.consentedCapacity,12);assert.equal(f.record.consentedCredits,2);
 await session.flush();session.cleanup();
 const prepared=await prepareStoredPropertyPhotos('draft-a',{...f.options,photoCapacity:12,basePhotoCapacity:10,ownerKey:'owner-a'});
 assert.equal(prepared.photoCapacity,12);assert.equal(prepared.images.length,12);assert.equal(f.uploads.length,12);assert.equal(f.record.basePhotoCapacity,10);assert.equal(f.record.consentedCapacity,12);assert.ok(f.record.photos[0].file instanceof Blob);assert.equal(f.clears,0);
});

test('an unpaid desired capacity cannot become paid merely by reloading its draft value',async()=>{
 const f=fixture(),first=createPropertyPhotoSession(f.options);await first.ready;await first.addFiles(Array.from({length:10},(_,i)=>file(`free-${i}.jpg`)));await first.addPaidFiles([file('paid.jpg')]);first.cleanup();
 // A legacy or explicitly revoked approval still needs a fresh paid selection.
 f.record.consentedCapacity=null;f.record.consentedCredits=null;
 const reloaded=createPropertyPhotoSession({...f.options,photoCapacity:12,basePhotoCapacity:10,ownerKey:'owner-a'});await reloaded.ready;
 assert.equal(reloaded.getPlan().cost,1);assert.equal(reloaded.getPlan().confirmed,false);await assert.rejects(reloaded.prepareForSave(),reason=>reason.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');assert.equal(f.uploads.length,0);await reloaded.confirmCapacity(true);assert.equal((await reloaded.validateForSave()).confirmed,true,'The legacy explicit approval API remains usable');reloaded.cleanup();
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
 assert.deepEqual(session.getSelectionProgress(),{phase:'error',completed:1,total:1,current:1,name:'',percent:100});assert.equal(session.isSelecting(),false);assert.equal(session.isPreparing(),false);
 f.store.save=original;await session.addFiles([file('retry.jpg')]);await session.flush();assert.equal(session.getSelectionProgress(),null);assert.deepEqual(session.getPhotos().map(photo=>photo.name),['kept.jpg','retry.jpg']);await session.remove(session.getPhotos()[0].id);await session.remove(session.getPhotos()[0].id);await session.flush();assert.equal(f.record.photos.length,0);session.cleanup();
});

test('queued edits never change a prepared upload snapshot or let its receipt erase newer ordering',async()=>{
 const f=fixture(),pending=deferred();let first=true;const original=f.options.upload;
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',upload:async(photo,options)=>{if(first){first=false;await pending.promise;}return original(photo,options);}});await session.ready;await session.addFiles([file('first.jpg'),file('second.jpg')]);const ids=f.record.photos.map(photo=>photo.id);
 const saving=session.prepareForSave();await new Promise(resolve=>setImmediate(resolve));const moving=session.move(ids[1],-1);pending.resolve();const prepared=await saving;await moving;
 assert.deepEqual(prepared.images,ids.map(id=>'https://photos.test/'+id));assert.deepEqual(f.record.photos.map(photo=>photo.id),[ids[1],ids[0]]);assert.ok(prepared.revision<f.record.revision);await assert.rejects(session.commit(),/revision conflict/);assert.equal(f.clears,0);assert.ok(f.record.photos.every(photo=>photo.file instanceof Blob));session.cleanup();
});

test('the free picker keeps the first available files and paid selection approves only retained extra photos',async()=>{
 const f=fixture(),session=createPropertyPhotoSession(f.options);await session.ready;
 const chosen=Array.from({length:12},(_,i)=>file(`free-${i}.jpg`));assert.equal(session.getSelectionNotice(),null);await session.addFiles(chosen);await session.flush();
 assert.deepEqual(session.getPhotos().map(photo=>photo.name),chosen.slice(0,10).map(photo=>photo.name));assert.equal(session.getPlan().availableSlots,0);assert.equal(session.getPlan().cost,0);assert.equal(f.record.photos.length,10);assert.equal(f.uploads.length,0);
 const notice=session.getSelectionNotice();assert.equal(notice.accepted,10);assert.equal(notice.skipped,2);assert.match(notice.message,/10/);assert.equal(session.getSelectionProgress(),null);assert.deepEqual(session.getSelectionNotice(),notice,'The warning survives successful local persistence without blocking save');assert.equal((await session.validateForSave()).confirmed,true);
 await session.addPaidFiles([file('paid-first.jpg'),file('paid-second.jpg')]);assert.equal(session.getSelectionNotice(),null);assert.equal(session.getPlan().cost,2);assert.equal(session.getPhotoCapacity(),12);assert.equal(session.getPlan().confirmed,true);assert.equal(f.record.consentedCredits,2);
 const paid=session.getPhotos().at(-1);await session.remove(paid.id);
 assert.equal(session.getPlan().cost,1);assert.equal(session.getPhotoCapacity(),11);assert.equal(f.record.photoCapacity,11);assert.equal(f.record.consentedCapacity,11);assert.equal(f.record.consentedCredits,1);assert.equal((await session.validateForSave()).confirmed,true,'Removing a pending paid image retains approval for the smaller actual charge');
 await session.remove(session.getPhotos().at(-1).id);assert.equal(session.getPlan().cost,0);assert.equal(session.getPhotoCapacity(),10);session.cleanup();
});

test('free overflow uses only the remaining places and never decodes skipped files',async()=>{
 const f=fixture(),seen=[],session=createPropertyPhotoSession({...f.options,images:Array.from({length:8},(_,i)=>`https://photos.test/free-${i}`),inspect:async photo=>{seen.push(photo.name);if(photo.name==='skipped.jpg')throw new Error('Skipped files must never be decoded');return {width:20,height:10};}});await session.ready;
 await session.addFiles([file('first.jpg'),file('second.jpg'),file('skipped.jpg')]);await session.flush();assert.deepEqual(seen,['first.jpg','second.jpg']);assert.deepEqual(session.getPhotos().slice(-2).map(photo=>photo.name),seen);assert.equal(session.getPlan().cost,0);assert.equal(session.getSelectionNotice().accepted,2);assert.equal(session.getSelectionNotice().skipped,1);assert.equal(f.record.consentedCredits,null);session.cleanup();
});

test('a free selection cannot authorize a paid charge when its existing slot expires during decoding',async()=>{
 let clock=Date.parse('2026-06-01T11:59:59Z');const f=fixture(),pending=deferred(),started=deferred(),slot={id:'00000000-0000-4000-8000-000000000001',url:null,expiresAt:'2026-06-01T12:00:00Z'};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:[slot],now:()=>clock,images:Array.from({length:10},(_,i)=>`https://photos.test/free-${i}`),inspect:()=>{started.resolve();return pending.promise;}});await session.ready;
 const adding=session.addFiles([file('replacement.jpg')]);await started.promise;clock+=2000;pending.resolve({width:20,height:10});await assert.rejects(adding,reason=>reason.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');assert.equal(session.getPhotos().length,10);assert.equal(f.record,null);assert.equal(session.getPlan().cost,0);assert.equal(f.uploads.length,0);session.cleanup();
});

test('paid selection cannot approve more than its previous charge plus the files selected',async()=>{
 let clock=Date.parse('2026-06-01T11:59:59Z');const f=fixture(),pending=deferred(),started=deferred(),slot={id:'00000000-0000-4000-8000-000000000001',url:null,expiresAt:'2026-06-01T12:00:00Z'};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:[slot],now:()=>clock,images:Array.from({length:11},(_,i)=>`https://photos.test/existing-${i}`),inspect:()=>{started.resolve();return pending.promise;}});await session.ready;assert.equal(session.getPlan().cost,0);
 const adding=session.addPaidFiles([file('new-paid.jpg')]);await started.promise;clock+=2000;pending.resolve({width:20,height:10});await assert.rejects(adding,reason=>reason.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');assert.equal(session.getPhotos().length,11);assert.equal(f.record,null);assert.equal(session.getPlan().cost,1);assert.equal(session.getPlan().confirmed,false);assert.equal(f.uploads.length,0);session.cleanup();
});

test('an active empty paid place is reusable, expired images keep their slot when dragged into the first position',async()=>{
 const f=fixture(),past='2026-01-01T00:00:00Z',future='2027-01-01T00:00:00Z';
 const slots=[{id:'00000000-0000-4000-8000-000000000001',url:'https://photos.test/expired',expiresAt:past,expired:true},{id:'00000000-0000-4000-8000-000000000002',url:null,expiresAt:future,expired:false}];
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',now:()=>Date.parse('2026-06-01T00:00:00Z'),photoSlots:slots,photoCapacity:11,basePhotoCapacity:11,images:[...Array.from({length:10},(_,i)=>`https://photos.test/free-${i}`),'https://photos.test/expired']});
 await session.ready;assert.equal(session.getPlan().availableSlots,1);assert.equal(session.getPlan().cost,0);
 const expiredImage=session.getPhotos().at(-1);assert.equal(expiredImage.expired,true);await session.moveTo(expiredImage.id,0);
 assert.equal(session.getPhotos()[0].slotId,slots[0].id);assert.equal(session.getPhotos()[0].expired,true);assert.equal(session.getPhotos()[0].isPaid,true);
 await session.addFiles([file('replacement.jpg')]);assert.equal(session.getPlan().cost,0);assert.equal(session.getPhotoCapacity(),11);assert.equal(session.getPlan().availableSlots,0);
 await session.remove(session.getPhotos().at(-1).id);assert.equal(session.getPhotoCapacity(),11);assert.equal(session.getPlan().availableSlots,1);session.cleanup();
});

test('a removed existing paid image leaves its valid place reusable without paying again',async()=>{
 const f=fixture(),slot={id:'00000000-0000-4000-8000-000000000001',url:'https://photos.test/paid',expiresAt:'2027-01-01T00:00:00Z'};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',now:()=>Date.parse('2026-06-01T00:00:00Z'),photoSlots:[slot],images:[...Array.from({length:10},(_,i)=>`https://photos.test/free-${i}`),slot.url]});await session.ready;
 await session.remove(session.getPhotos().at(-1).id);assert.equal(session.getPlan().availableSlots,1);assert.equal(session.getPhotoCapacity(),11);
 await session.addFiles([file('replacement.jpg')]);assert.equal(session.getPlan().cost,0);assert.equal(session.getPhotoCapacity(),11);session.cleanup();
});

test('the hundred-paid-place cap includes retained expired images but allows replacing one removed expired image in the same save',async()=>{
 const f=fixture(),slots=Array.from({length:100},(_,i)=>({id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,url:`https://photos.test/expired-${i}`,expiresAt:'2026-01-01T00:00:00Z',expired:true}));
 const session=createPropertyPhotoSession({...f.options,photoSlots:slots,images:[...Array.from({length:10},(_,i)=>`https://photos.test/free-${i}`),...slots.map(slot=>slot.url)],now:()=>Date.parse('2026-06-01T00:00:00Z')});await session.ready;
 await assert.rejects(session.addPaidFiles([file()]),reason=>reason.code==='PHOTO_LIMIT');assert.equal(session.getPhotos().length,110);
 await session.remove(session.getPhotos().at(-1).id);assert.equal(session.getPlan().remainingPaid,1);await session.addPaidFiles([file('replacement.jpg')]);assert.equal(session.getPhotos().length,110);assert.equal(session.getPlan().cost,1);assert.equal(session.getPlan().paidCount,100);session.cleanup();
});

test('renewal keeps an immutable request identity across a lost response and reload, then refreshes expiry',async()=>{
 const f=fixture(),slot={id:'00000000-0000-4000-8000-000000000001',url:'https://photos.test/expired',expiresAt:'2026-01-01T00:00:00Z',expired:true},requests=[];
 const options={...f.options,ownerKey:'owner-a',photoSlots:[slot],now:()=>Date.parse('2026-06-01T00:00:00Z'),images:[slot.url]};
 const first=createPropertyPhotoSession({...options,onRenew:async(_slot,request)=>{requests.push(request.requestId);throw new Error('lost renewal response');}});await first.ready;
 await assert.rejects(first.renew(first.getPhotos()[0].id),/lost renewal response/);assert.ok(f.record.photos[0].renewalRequestId);first.cleanup();
 const next=createPropertyPhotoSession({...options,onRenew:async(slotId,request)=>{requests.push(request.requestId);assert.equal(slotId,slot.id);return {property:{photoSlots:[{...slot,expired:false,expiresAt:'2026-12-01T00:00:00Z'}]},credits:10,charged:1};}});await next.ready;
 await next.renew(next.getPhotos()[0].id);assert.equal(requests[0],requests[1]);assert.equal(next.getPhotos()[0].expired,false);assert.equal(next.getPhotoCapacity(),11);assert.equal(f.record.photos[0].renewalRequestId,undefined);next.cleanup();
});

test('progress counts resumed receipts and reports the held current file before upload completion',async()=>{
 const f=fixture(),held=deferred(),updates=[],original=f.options.upload;
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',onProgress:update=>updates.push(update),upload:async(photo,options)=>{if(photo.name==='second.jpg')await held.promise;return original(photo,options);}});await session.ready;await session.addFiles([file('first.jpg'),file('second.jpg')]);
 const saving=session.prepareForSave();await new Promise(resolve=>setImmediate(resolve));assert.equal(updates.at(-1).completed,1);assert.equal(updates.at(-1).current,2);assert.equal(updates.at(-1).percent,50);assert.equal(updates.at(-1).total,2);
 held.resolve();await saving;assert.equal(updates.at(-1).phase,'saving');assert.equal(updates.at(-1).percent,100);assert.equal(updates.at(-1).completed,2);session.cleanup();
});

test('expiry while an editor is open does not silently buy a replacement place or revive the image',async()=>{
 let clock=Date.parse('2026-06-01T11:59:59Z');const f=fixture(),slot={id:'00000000-0000-4000-8000-000000000001',url:'https://photos.test/paid',expiresAt:'2026-06-01T12:00:00Z',expired:false};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:[slot],photoCapacity:11,basePhotoCapacity:11,now:()=>clock,images:[...Array.from({length:10},(_,i)=>`https://photos.test/free-${i}`),slot.url]});await session.ready;
 assert.equal(session.getPhotoCapacity(),11);clock+=2000;const plan=session.getPlan();assert.equal(plan.currentCapacity,10);assert.equal(plan.photoCapacity,10);assert.equal(plan.cost,0);assert.equal(session.getPhotos().at(-1).expired,true);
 const prepared=await session.prepareForSave();assert.equal(prepared.photoCapacity,10);assert.ok(prepared.images.includes(slot.url),'The owner retains expired-image history until explicit deletion or server purge.');assert.equal(f.uploads.length,0);session.cleanup();
});

test('a rejected renewal keeps retry identity but does not block saving unrelated property edits',async()=>{
 const f=fixture(),slot={id:'00000000-0000-4000-8000-000000000001',url:'https://photos.test/expired',expiresAt:'2026-01-01T00:00:00Z',expired:true};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:[slot],images:[slot.url],onRenew:async()=>{throw Object.assign(new Error('Nincs elegendő kredit'),{status:402});}});await session.ready;
 await assert.rejects(session.renew(session.getPhotos()[0].id),reason=>reason.status===402);assert.ok(f.record.photos[0].renewalRequestId);
 await session.validateForSave();const prepared=await session.prepareForSave();assert.equal(prepared.photoPurchaseCredits,0);assert.deepEqual(prepared.images,[slot.url]);session.cleanup();
});

test('a newly expired empty place invalidates a smaller credit approval even when the desired capacity is unchanged',async()=>{
 let clock=Date.parse('2026-06-01T11:59:59Z');const f=fixture(),slot={id:'00000000-0000-4000-8000-000000000001',url:null,expiresAt:'2026-06-01T12:00:00Z',expired:false};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:[slot],now:()=>clock,images:Array.from({length:10},(_,i)=>`https://photos.test/free-${i}`)});await session.ready;await session.addPaidFiles([file('replacement.jpg'),file('paid.jpg')]);
 assert.equal(session.getPlan().photoCapacity,12);assert.equal(session.getPlan().cost,1);assert.equal(f.record.consentedCredits,1);clock+=2000;
 assert.equal(session.getPlan().photoCapacity,12);assert.equal(session.getPlan().cost,2);assert.equal(session.getPlan().confirmed,false);await assert.rejects(session.prepareForSave(),reason=>reason.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');assert.equal(f.uploads.length,0);session.cleanup();
});

test('the upload receipt freezes the approved budget before network waits so expiry cannot authorize a larger debit',async()=>{
 let clock=Date.parse('2026-06-01T11:59:59Z');const f=fixture(),held=deferred(),slot={id:'00000000-0000-4000-8000-000000000001',url:null,expiresAt:'2026-06-01T12:00:00Z',expired:false};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:[slot],now:()=>clock,images:Array.from({length:10},(_,i)=>`https://photos.test/free-${i}`),upload:async(photo,request)=>{await held.promise;return f.options.upload(photo,request);}});await session.ready;await session.addFiles([file('replacement.jpg')]);assert.equal(session.getPlan().cost,0);
 const saving=session.prepareForSave();await new Promise(resolve=>setImmediate(resolve));clock+=2000;held.resolve();const prepared=await saving;
 assert.equal(prepared.photoPurchaseCredits,0);assert.equal(session.getPlan().cost,1);assert.equal(session.getPlan().confirmed,false);session.cleanup();
});

test('server-purged paid images disappear from a resumed owned draft instead of becoming free photos',async()=>{
 const slot={id:'00000000-0000-4000-8000-000000000001',url:'https://photos.test/purged',expiresAt:'2026-01-01T00:00:00Z',expired:true},oldPhoto={id:'00000000-0000-4000-8000-000000000002',url:slot.url,file:null,name:'Lejárt kép',slotId:slot.id,expiresAt:slot.expiresAt,expired:true};
 const f=fixture({ownerKey:'owner-a',revision:1,photoCapacity:10,basePhotoCapacity:10,photoSlots:[slot],photos:[oldPhoto]});
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:[],images:[]});await session.ready;
 assert.equal(session.getPhotos().length,0);assert.equal(session.getPlan().cost,0);assert.deepEqual((await session.prepareForSave()).images,[]);session.cleanup();
});
