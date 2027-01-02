import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {decodePropertyPhoto} from '../dist/property-photo-input.js';
import {createPropertyPhotoSession,propertyPhotoCapacityPlan,validatePropertyPhotoFile,inspectPropertyPhoto,prepareStoredPropertyPhotoTerms,prepareStoredPropertyPhotos,MAX_PROPERTY_PHOTO_BYTES} from '../dist/property-photo-editor.js';

const file=(name='otthon.jpg',type='image/jpeg')=>Object.assign(new Blob(['photo'],{type}),{name});
const png=(width,height)=>{const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQr7f/DwADewHd7G6LTwAAAABJRU5ErkJggg==','base64');bytes.writeUInt32BE(width,16);bytes.writeUInt32BE(height,20);return Object.assign(new Blob([bytes],{type:'image/png'}),{name:'original.png'});};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const processed=async(source,{width=200,height=100,file:optimized=source}={})=>({version:1,sourceSha256:createHash('sha256').update(Buffer.from(await source.arrayBuffer())).digest('hex'),width,height,fingerprint:null,variants:await Promise.all([['gallery.webp','image/webp'],['thumb.webp','image/webp'],['preview.jpg','image/jpeg']].map(async([name,contentType])=>{const file=new Blob([optimized],{type:contentType});return{name,contentType,bytes:file.size,sha256:createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex'),file};}))});
const processing=inspect=>async photo=>processed(photo,await inspect(photo));
function fixture(initial=null){
 let record=initial,clears=0,urlSequence=0;const uploads=[],changes=[],revoked=[];
 const store={
  async load(scopeId,{ownerKey}){if(record?.ownerKey&&record.ownerKey!==ownerKey)throw Object.assign(new Error('owner mismatch'),{code:'PHOTO_DRAFT_OWNER_MISMATCH'});if(record&&!record.ownerKey&&ownerKey)record={...record,ownerKey,revision:record.revision+1};return record?structuredClone(record):null;},
  async save(scopeId,value){if(value.revision!==(record?.revision||0))throw Object.assign(new Error('revision conflict'),{code:'PHOTO_DRAFT_CONFLICT'});record=structuredClone({...value,scopeId,revision:value.revision+1});return structuredClone(record);},
  async clear(_scope,{revision}={}){if(record&&revision!==record.revision)throw Object.assign(new Error('revision conflict'),{code:'PHOTO_DRAFT_CONFLICT'});record=null;clears++;}
 };
 const options={scopeId:'draft-a',propertyId:'property-a',store,basePhotoCapacity:10,photoSlots:[],process:photo=>processed(photo),objectUrls:{createObjectURL:()=>'blob:test-'+(++urlSequence),revokeObjectURL:url=>revoked.push(url)},upload:async(bundle,{requestId,...options})=>{const photo=Object.assign(bundle.variants[0].file,{name:bundle.name});uploads.push({photo,processed:bundle,requestId,...options});return {url:'https://photos.test/'+requestId,thumbnailUrl:'https://photos.test/thumb/'+requestId};},onChange:value=>changes.push(value)};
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

test('processed variants share one canonical local file in durable storage and use the same immutable upload receipt',async()=>{
 const f=fixture(),original=file('large-original.png','image/png'),optimized=new Blob(['optimized WebP bytes'],{type:'image/webp'}),session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',process:processing(async()=>({width:1920,height:1200,file:optimized}))});await session.ready;await session.addFiles([original]);
 const saved=f.record.photos[0];assert.equal(await saved.file.text(),'optimized WebP bytes');assert.equal(saved.file.type,'image/webp');assert.equal(saved.type,'image/webp');assert.equal(saved.size,optimized.size);assert.equal(saved.file,saved.processed.variants[0].file);assert.equal(saved.processed.sourceSha256,createHash('sha256').update(Buffer.from(await original.arrayBuffer())).digest('hex'));assert.equal(await saved.processed.variants[0].file.text(),'optimized WebP bytes');assert.deepEqual([saved.width,saved.height],[1920,1200]);assert.equal(saved.name,original.name);assert.equal(f.uploads.length,0);
 await session.prepareForSave();assert.equal(f.uploads.length,1);assert.equal(f.uploads[0].requestId,saved.id);assert.equal(f.uploads[0].photo.name,original.name);assert.equal(f.uploads[0].photo.type,'image/webp');assert.equal(await f.uploads[0].photo.text(),'optimized WebP bytes');assert.equal(await f.record.photos[0].file.text(),'optimized WebP bytes');session.cleanup();
});

test('a byte-heavy image within 1920 pixels is optimized once before its immutable file and upload identity are stored',async()=>{
 const originalBitmap=globalThis.createImageBitmap,originalCanvas=globalThis.OffscreenCanvas,decodes=[],encodes=[],attempts=[];let closed=0,fail=true,session;
 globalThis.createImageBitmap=async(source,options)=>{decodes.push({source,options});return {width:1920,height:1080,close(){closed++;}};};
 globalThis.OffscreenCanvas=class{constructor(width,height){this.width=width;this.height=height;}getContext(){return {drawImage(){}};}async convertToBlob(options){encodes.push(options);return new Blob(['optimized-small-edge-WebP'],{type:'image/webp'});}};
 try{
  const f=fixture(),original=Object.assign(new Blob([png(1920,1080),new Uint8Array(1024*1024+1)],{type:'image/png'}),{name:'large-bytes-small-edge.png'});
  assert.ok(original.size>1024*1024&&original.size<MAX_PROPERTY_PHOTO_BYTES);
  const upload=async(photo,options)=>{attempts.push({id:options.requestId,name:photo.name,type:photo.variants[0].contentType,bytes:await photo.variants[0].file.text()});if(fail){fail=false;throw Object.assign(new Error('Átmeneti feltöltési hiba'),{status:503});}return f.options.upload(photo,options);};
  session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',process:processing(inspectPropertyPhoto),upload});await session.ready;await session.addFiles([original]);
  assert.equal(decodes.length,1);assert.equal(decodes[0].source,original);assert.deepEqual(decodes[0].options,{imageOrientation:'from-image'},'Re-encoding does not invent a resize for an already bounded image');assert.deepEqual(encodes,[{type:'image/webp',quality:.85}]);assert.equal(closed,1);
  const stored=f.record.photos[0];assert.equal(stored.file.type,'image/webp');assert.ok(stored.file.size<original.size);assert.equal(stored.file,stored.processed.variants[0].file);assert.equal(await stored.processed.variants[0].file.text(),'optimized-small-edge-WebP');assert.equal(stored.name,original.name);assert.deepEqual([stored.width,stored.height],[1920,1080]);
  await assert.rejects(session.prepareForSave(),reason=>reason.status===503);session.cleanup();
  const saved=await prepareStoredPropertyPhotos('draft-a',{...f.options,ownerKey:'owner-a',process:processing(inspectPropertyPhoto),upload});
  assert.deepEqual(attempts.map(item=>item.id),[stored.id,stored.id]);assert.deepEqual(attempts[1],attempts[0]);assert.equal(attempts[0].bytes,'optimized-small-edge-WebP');assert.equal(encodes.length,1,'Frozen/retried files must never be optimized under an existing request ID');assert.equal(decodes.length,1);assert.deepEqual(saved.images,['https://photos.test/'+stored.id]);
 }finally{session?.cleanup();if(originalBitmap)globalThis.createImageBitmap=originalBitmap;else delete globalThis.createImageBitmap;if(originalCanvas)globalThis.OffscreenCanvas=originalCanvas;else delete globalThis.OffscreenCanvas;}
});

test('flush waits for decoding and durable writes before leaving the anonymous form',async()=>{
 const f=fixture(),pending=deferred(),session=createPropertyPhotoSession({...f.options,process:processing(()=>pending.promise)});await session.ready;
 const adding=session.addFiles([file()]);let flushed=false;const flush=session.flush().then(()=>{flushed=true;});await Promise.resolve();assert.equal(flushed,false);
 pending.resolve({width:20,height:10});await adding;await flush;assert.equal(f.record.photos.length,1);assert.equal(f.uploads.length,0);
 await assert.rejects(session.prepareForSave(),reason=>reason.code==='PHOTO_AUTH_REQUIRED');session.cleanup();
});

test('local selection persists each prepared file before processing the next and reports only durable progress',async()=>{
 const f=fixture(),first=deferred(),second=deferred(),firstStarted=deferred(),secondStarted=deferred(),firstSave=deferred(),secondSave=deferred(),firstSaveStarted=deferred(),secondSaveStarted=deferred(),networkProgress=[],seen=[],save=f.store.save;
 f.store.save=async(...args)=>{if(args[1].photos.length===1){firstSaveStarted.resolve();await firstSave.promise;}else{secondSaveStarted.resolve();await secondSave.promise;}return save(...args);};
 const session=createPropertyPhotoSession({...f.options,onProgress:update=>networkProgress.push(update),process:processing(photo=>{seen.push(photo.name);if(seen.length===1){firstStarted.resolve();return first.promise;}secondStarted.resolve();return second.promise;})});await session.ready;
 assert.equal(session.getSelectionProgress(),null);assert.equal(session.isSelecting(),false);
 const selected=[file('first.jpg'),file('second.jpg')],adding=session.addFiles(selected);assert.equal(networkProgress[0].phase,'preparing');assert.equal(session.isSelecting(),true);assert.equal(session.isPreparing(),true);
 assert.deepEqual(session.getSelectionProgress(),{phase:'queued',completed:0,total:2,current:0,name:'',percent:0});
 selected.splice(0,selected.length,file('unrelated.jpg'));await firstStarted.promise;assert.deepEqual(seen,['first.jpg']);
 const snapshot=session.getSelectionProgress();first.resolve({width:20,height:10});await firstSaveStarted.promise;
 assert.deepEqual(session.getSelectionProgress(),{phase:'saving',completed:0,total:2,current:1,name:'first.jpg',percent:0});assert.equal(session.getPhotos().length,0);assert.equal(f.record,null);assert.deepEqual(seen,['first.jpg'],'The next OCR never runs before the first durable acknowledgement');
 firstSave.resolve();await secondStarted.promise;assert.deepEqual(seen,['first.jpg','second.jpg']);assert.equal(f.record.photos.length,1);assert.equal(session.getPhotos().length,1);assert.equal(snapshot.completed,0);
 assert.deepEqual(session.getSelectionProgress(),{phase:'processing',completed:1,total:2,current:2,name:'second.jpg',percent:50});
 second.resolve({width:20,height:10});await secondSaveStarted.promise;assert.deepEqual(session.getSelectionProgress(),{phase:'saving',completed:1,total:2,current:2,name:'second.jpg',percent:50});assert.equal(f.record.photos.length,1,'A second pending save cannot roll back the first photo or claim100%');assert.ok(networkProgress.every(value=>value.phase!=='uploading'));
 secondSave.resolve();await adding;await session.flush();assert.deepEqual(session.getPhotos().map(photo=>photo.name),['first.jpg','second.jpg']);assert.equal(f.record.revision,2);assert.equal(session.getSelectionProgress(),null);assert.equal(session.isSelecting(),false);assert.equal(session.isPreparing(),false);assert.equal(f.uploads.length,0);assert.equal(networkProgress.at(-1).phase,'selection-done');session.cleanup();
});

test('a later decode failure retains every good file, continues the batch and leaves saved photos usable',async()=>{
 const f=fixture(),networkProgress=[],seen=[];let fail=true;const session=createPropertyPhotoSession({...f.options,onProgress:value=>networkProgress.push(value),process:processing(async photo=>{seen.push(photo.name);if(photo.name==='broken.jpg'&&fail)throw new Error('PRIVATE decoder cause');return {width:20,height:10};})});await session.ready;
 await session.addFiles([file('kept.jpg')]);const kept=f.record.photos[0].id;
 await assert.rejects(session.addFiles([file('valid.jpg'),file('broken.jpg'),file('later.jpg')]),reason=>{assert.equal(reason.code,'PHOTO_SELECTION_PARTIAL');assert.deepEqual(reason.propertyPhotoSelection,{completed:2,total:3,failed:1,failures:session.getSelectionErrors()});assert.doesNotMatch(reason.message,/PRIVATE/);return true;});
 assert.deepEqual(f.record.photos.map(photo=>photo.name),['kept.jpg','valid.jpg','later.jpg']);assert.equal(f.record.photos[0].id,kept);assert.equal(session.isSelecting(),false);assert.equal(session.isPreparing(),false);assert.equal(session.getSelectionErrors()[0].name,'broken.jpg');assert.equal(session.getSelectionErrors()[0].stage,'processing');assert.doesNotMatch(session.getSelectionErrors()[0].message,/PRIVATE/);
 assert.deepEqual(session.getSelectionProgress(),{phase:'error',completed:2,total:3,current:3,name:'later.jpg',percent:67});await session.flush();assert.equal((await session.validateForSave()).confirmed,true);
 fail=false;await session.retrySelectionFailures();await session.flush();assert.deepEqual(session.getPhotos().map(photo=>photo.name),['kept.jpg','valid.jpg','broken.jpg','later.jpg'],'Retry inserts only the missing file into its selected position');assert.deepEqual(seen,['kept.jpg','valid.jpg','broken.jpg','later.jpg','broken.jpg']);assert.deepEqual(session.getSelectionErrors(),[]);assert.equal(session.getSelectionProgress(),null);assert.ok(networkProgress.some(value=>value.phase==='selection-error'));assert.equal(networkProgress.at(-1).phase,'selection-done');assert.equal(f.uploads.length,0);session.cleanup();
});

test('paid selection approval is durable, distinct from the unpaid baseline and reused after authentication',async()=>{
 const f=fixture(),session=createPropertyPhotoSession(f.options);await session.ready;await session.addFiles(Array.from({length:10},(_,i)=>file(`free-${i}.jpg`)));await session.addPaidFiles([file('paid-a.jpg'),file('paid-b.jpg')]);
 assert.equal((await session.validateForSave()).confirmed,true);assert.equal(f.record.basePhotoCapacity,10);assert.equal(f.record.consentedCapacity,12);assert.equal(f.record.consentedCredits,2);
 await session.flush();session.cleanup();
 await assert.rejects(prepareStoredPropertyPhotos('draft-a',{...f.options,photoCapacity:12,basePhotoCapacity:10,ownerKey:'owner-a'}),error=>error.code==='PHOTO_PAYMENT_REQUIRED');assert.equal(f.uploads.length,0);
 const slots=Array.from({length:2},(_,i)=>({id:'activated-'+i,url:null,expiresAt:'2099-01-01T00:00:00Z',expired:false}));
 const prepared=await prepareStoredPropertyPhotos('draft-a',{...f.options,photoCapacity:12,basePhotoCapacity:12,photoSlots:slots,ownerKey:'owner-a'});
 assert.equal(prepared.photoCapacity,12);assert.equal(prepared.photoPurchaseCredits,0);assert.equal(prepared.images.length,12);assert.equal(f.uploads.length,12);assert.equal(f.record.basePhotoCapacity,12);assert.equal(f.record.consentedCapacity,12);assert.ok(f.record.photos[0].file instanceof Blob);assert.equal(f.clears,0);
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

test('a seventh-photo 503 identifies the failed file and a new authenticated session resumes only the remaining immutable uploads',async()=>{
 const f=fixture(),anonymous=createPropertyPhotoSession(f.options);await anonymous.ready;
 await anonymous.addFiles(Array.from({length:8},(_,index)=>file(`photo-${index+1}.jpg`)));const ids=f.record.photos.map(photo=>photo.id);anonymous.cleanup();
 const failure=Object.assign(new Error('Átmenetileg nem elérhető (503).'),{status:503,code:'PHOTO_STORAGE_UNAVAILABLE',diagnosticId:'safe-reference'}),calls=[],progress=[];let fail=true;
 const upload=async(photo,options)=>{calls.push({name:photo.name,id:options.requestId,bytes:await photo.variants[0].file.text()});if(photo.name==='photo-7.jpg'&&fail){fail=false;throw failure;}return f.options.upload(photo,options);};
 const options={...f.options,ownerKey:'owner-a',upload,onProgress:update=>progress.push({...update})};
 await assert.rejects(prepareStoredPropertyPhotos('draft-a',options),reason=>{
  assert.equal(reason.status,503);assert.equal(reason.code,'PHOTO_STORAGE_UNAVAILABLE');assert.equal(reason.diagnosticId,'safe-reference');assert.equal(reason.cause,failure);
  assert.deepEqual(reason.propertyPhotoUpload,{completed:f.record.photos.filter(photo=>photo.url).length,total:8,current:7,name:'photo-7.jpg'});assert.ok(reason.propertyPhotoUpload.completed>=6&&reason.propertyPhotoUpload.completed<=7);
  assert.match(reason.message,/7\. kép \(photo-7\.jpg\)/);assert.match(reason.message,/503/);assert.match(reason.message,/feltöltött [67] kép megmaradt/);return true;
 });
 assert.equal(calls.filter(call=>call.name==='photo-7.jpg').length,1,'An uncertain 503 never starts an automatic POST retry');assert.deepEqual(calls.slice(0,7).map(call=>call.name),Array.from({length:7},(_,index)=>`photo-${index+1}.jpg`));
 assert.equal(f.record.ownerKey,'owner-a');const durable=f.record.photos.filter(photo=>photo.uploadedOwnerKey==='owner-a'&&photo.url).length;assert.ok(durable>=6&&durable<=7);assert.ok(f.record.photos.every(photo=>photo.file instanceof Blob));assert.equal(f.clears,0);
 assert.equal(progress.at(-1).phase,'error');assert.equal(progress.at(-1).name,'photo-7.jpg');assert.equal(progress.at(-1).current,7);assert.equal(progress.at(-1).completed,durable);
 const prepared=await prepareStoredPropertyPhotos('draft-a',options);
 assert.deepEqual(calls.map(call=>call.name).sort(),['photo-1.jpg','photo-2.jpg','photo-3.jpg','photo-4.jpg','photo-5.jpg','photo-6.jpg','photo-7.jpg','photo-7.jpg','photo-8.jpg'].sort());
 assert.deepEqual(calls.filter(call=>call.name==='photo-7.jpg').map(call=>call.id),[ids[6],ids[6]]);assert.equal(new Set(calls.filter(call=>call.name==='photo-7.jpg').map(call=>call.bytes)).size,1);
 assert.deepEqual(prepared.images,ids.map(id=>'https://photos.test/'+id));assert.equal(progress.at(-1).phase,'saving');assert.equal(progress.at(-1).completed,8);assert.equal(f.clears,0,'Photo originals remain until the property acknowledges creation');
});

test('a failed durable upload-receipt write keeps the file identity and never claims the unrecorded photo completed',async()=>{
 const f=fixture(),session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a'});await session.ready;await session.addFiles([file('kept-original.jpg')]);const id=f.record.photos[0].id,save=f.store.save;
 f.store.save=async(...args)=>{if(args[1].photos.some(photo=>photo.url))throw new Error('Nincs elég szabad tárhely');return save(...args);};
 await assert.rejects(session.prepareForSave(),reason=>{assert.match(reason.message,/tárhely/);assert.deepEqual(reason.propertyPhotoUpload,{completed:0,total:1,current:1,name:'kept-original.jpg'});return true;});
 assert.equal(f.record.photos[0].url,undefined);assert.equal(f.record.photos[0].id,id);assert.ok(f.record.photos[0].file instanceof Blob);assert.equal(session.getProgress().completed,0);session.cleanup();
 f.store.save=save;const result=await prepareStoredPropertyPhotos('draft-a',{...f.options,ownerKey:'owner-a'});
 assert.deepEqual(f.uploads.map(upload=>upload.requestId),[id,id]);assert.deepEqual(result.images,['https://photos.test/'+id]);assert.equal(f.clears,0);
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

test('recoverable storage failure preserves good photos without blocking their save and retries the failed bundle',async()=>{
 const f=fixture(),seen=[],session=createPropertyPhotoSession({...f.options,process:async source=>{seen.push(source.name);return processed(source);}});await session.ready;await session.addFiles([file('kept.jpg')]);const original=f.store.save;
 f.store.save=async()=>{throw Object.assign(new Error('PRIVATE storage cause'),{code:'PHOTO_DRAFT_QUOTA'});};await assert.rejects(session.addFiles([file('rejected.jpg')]),reason=>reason.code==='PHOTO_SELECTION_PARTIAL');assert.equal(session.getPhotos().length,1);assert.equal(f.record.photos.length,1);await session.flush();assert.equal((await session.validateForSave()).confirmed,true);
 assert.deepEqual(session.getSelectionProgress(),{phase:'error',completed:0,total:1,current:1,name:'rejected.jpg',percent:0});assert.equal(session.isSelecting(),false);assert.equal(session.getSelectionErrors()[0].stage,'saving');assert.doesNotMatch(session.getSelectionErrors()[0].message,/PRIVATE/);
 f.store.save=original;await session.retrySelectionFailures();await session.flush();assert.deepEqual(seen,['kept.jpg','rejected.jpg'],'Retrying storage never repeats OCR');assert.equal(session.getSelectionProgress(),null);assert.deepEqual(session.getPhotos().map(photo=>photo.name),['kept.jpg','rejected.jpg']);await session.remove(session.getPhotos()[0].id);await session.remove(session.getPhotos()[0].id);await session.flush();assert.equal(f.record.photos.length,0);session.cleanup();
});

test('queued edits never change a prepared upload snapshot or let its receipt erase newer ordering',async()=>{
 const f=fixture(),pending=deferred();let first=true;const original=f.options.upload;
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',upload:async(photo,options)=>{if(first){first=false;await pending.promise;}return original(photo,options);}});await session.ready;await session.addFiles([file('first.jpg'),file('second.jpg')]);const ids=f.record.photos.map(photo=>photo.id);
 const saving=session.prepareForSave();await new Promise(resolve=>setImmediate(resolve));const moving=session.move(ids[1],-1);pending.resolve();const prepared=await saving;await moving;
 assert.deepEqual(prepared.images,ids.map(id=>'https://photos.test/'+id));assert.deepEqual(f.record.photos.map(photo=>photo.id),[ids[1],ids[0]]);assert.ok(prepared.revision<f.record.revision);await assert.rejects(session.commit(),/revision conflict/);assert.equal(f.clears,0);assert.ok(f.record.photos.every(photo=>photo.file instanceof Blob));session.cleanup();
});

test('two continuous upload workers refill a freed slot before its slower partner finishes and preserve selected order',async()=>{
 const f=fixture(),replies=new Map(),starts=[],started=new Map(),updates=[];let active=0,peak=0,settled=false;
 const names=['first.jpg','second.jpg','third.jpg','fourth.jpg'];for(const name of names){replies.set(name,deferred());started.set(name,deferred());}
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',onProgress:value=>updates.push({...value}),upload:async(photo,options)=>{
  starts.push(photo.name);active++;peak=Math.max(peak,active);started.get(photo.name).resolve();
  try{await replies.get(photo.name).promise;return await f.options.upload(photo,options);}finally{active--;}
 }});await session.ready;await session.addFiles(names.map(name=>file(name)));const ids=f.record.photos.map(photo=>photo.id);
 const saving=session.prepareForSave().finally(()=>{settled=true;});await started.get(names[1]).promise;
 assert.deepEqual(starts,names.slice(0,2));assert.equal(active,2);
 replies.get(names[1]).resolve();await started.get(names[2]).promise;
 assert.deepEqual(starts,names.slice(0,3),'The third image starts while the first image remains held');assert.equal(f.record.photos[0].url,undefined);assert.equal(f.record.photos[1].url,'https://photos.test/'+ids[1]);
 replies.get(names[2]).resolve();await started.get(names[3]).promise;
 replies.get(names[3]).resolve();await tick();assert.equal(settled,false);assert.equal(session.getProgress().completed,3);assert.equal(session.getProgress().active,1);assert.equal(session.getProgress().name,names[0]);
 assert.ok(updates.every(update=>!Number.isInteger(update.active)||update.active<=2));assert.ok(updates.every(update=>update.phase!=='saving'),'A held upload prevents final save even when later images are durable');
 replies.get(names[0]).resolve();const prepared=await saving;
 assert.equal(peak,2);assert.deepEqual(prepared.images,ids.map(id=>'https://photos.test/'+id));assert.deepEqual(f.record.photos.map(photo=>photo.id),ids);assert.equal(f.record.revision,12);session.cleanup();
});

test('out-of-order network completions serialize durable receipt writes and merge against the latest acknowledged revision',async()=>{
 const f=fixture(),replyA=deferred(),replyB=deferred(),saveGate=deferred(),saveStarted=deferred(),save=f.store.save,retries=new Map(),updates=[];let holds=true,writing=0,peakWriting=0;
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',onProgress:value=>updates.push(value),upload:async(photo,options)=>{retries.set(photo.name,options.onRetry);await (photo.name==='first.jpg'?replyA:replyB).promise;return f.options.upload(photo,options);}});await session.ready;await session.addFiles([file('first.jpg'),file('second.jpg')]);const ids=f.record.photos.map(photo=>photo.id);
 f.store.save=async(...args)=>{writing++;peakWriting=Math.max(peakWriting,writing);try{if(holds&&args[1].photos.some(photo=>photo.url)){holds=false;saveStarted.resolve();await saveGate.promise;}return await save(...args);}finally{writing--;}};
 const saving=session.prepareForSave();await tick();replyB.resolve();await saveStarted.promise;replyA.resolve();await tick();
 const beforeLateRetry=updates.length;retries.get('second.jpg')({attempt:2,maxAttempts:4});assert.equal(updates.length,beforeLateRetry,'A completed network request cannot restart retry feedback while its receipt waits for local persistence');
 assert.equal(writing,1);assert.equal(f.record.photos.filter(photo=>photo.url).length,0);assert.equal(session.getProgress().completed,0,'A network response is not a completed photo until its receipt is durable');
 saveGate.resolve();const prepared=await saving;
 assert.equal(peakWriting,1);assert.equal(f.record.revision,6);assert.deepEqual(prepared.images,ids.map(id=>'https://photos.test/'+id));assert.deepEqual(f.record.photos.map(photo=>photo.url),prepared.images);session.cleanup();
});

test('a failed upload stops new scheduling but waits for an already-started successful receipt and resumes only missing images',async()=>{
 const f=fixture(),first=deferred(),second=deferred(),starts=[],failure=Object.assign(new Error('storage unavailable'),{status:503});let failing=true,finished=false;
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',upload:async(photo,options)=>{starts.push(photo.name);if(failing)await (photo.name==='first.jpg'?first:second).promise;return f.options.upload(photo,options);}});await session.ready;await session.addFiles([file('first.jpg'),file('second.jpg'),file('third.jpg')]);const ids=f.record.photos.map(photo=>photo.id);
 const saving=session.prepareForSave().finally(()=>{finished=true;}),rejected=assert.rejects(saving,reason=>{assert.equal(reason.status,503);assert.deepEqual(reason.propertyPhotoUpload,{completed:1,total:3,current:1,name:'first.jpg'});return true;});
 await tick();assert.deepEqual(starts,['first.jpg','second.jpg']);first.reject(failure);await tick();assert.equal(finished,false);assert.equal(session.isPreparing(),true);assert.deepEqual(starts,['first.jpg','second.jpg']);
 second.resolve();await rejected;assert.equal(session.isPreparing(),false);assert.equal(f.record.photos[0].url,undefined);assert.equal(f.record.photos[1].url,'https://photos.test/'+ids[1]);assert.equal(f.record.photos[2].url,undefined);assert.equal(session.getProgress().name,'first.jpg');assert.equal(session.getProgress().completed,1);
 failing=false;const prepared=await session.prepareForSave();assert.deepEqual(starts,['first.jpg','second.jpg','first.jpg','third.jpg']);assert.deepEqual(prepared.images,ids.map(id=>'https://photos.test/'+id));session.cleanup();
});

test('one failed durable receipt does not discard another started upload or overwrite its acknowledged revision',async()=>{
 const f=fixture(),save=f.store.save;let fail=true;const starts=[];
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',upload:async(photo,options)=>{starts.push(photo.name);return f.options.upload(photo,options);}});await session.ready;await session.addFiles([file('first.jpg'),file('second.jpg'),file('third.jpg')]);const ids=f.record.photos.map(photo=>photo.id);
 f.store.save=async(...args)=>{if(fail&&args[1].photos.some(photo=>photo.url)){fail=false;throw new Error('receipt storage failed');}return save(...args);};
 await assert.rejects(session.prepareForSave(),reason=>{assert.deepEqual(reason.propertyPhotoUpload,{completed:1,total:3,current:1,name:'first.jpg'});return /receipt storage/.test(reason.message);});
 assert.deepEqual(starts,['first.jpg','second.jpg']);assert.equal(f.record.photos[0].url,undefined);assert.equal(f.record.photos[1].url,'https://photos.test/'+ids[1]);assert.equal(f.record.photos[2].url,undefined);
 const prepared=await session.prepareForSave();assert.deepEqual(starts,['first.jpg','second.jpg','first.jpg','third.jpg']);assert.deepEqual(prepared.images,ids.map(id=>'https://photos.test/'+id));session.cleanup();
});

test('external cancellation aborts both upload workers without starting queued images or publishing late receipts',async()=>{
 const f=fixture(),controller=new AbortController(),started=[],aborted=[],updates=[];
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',signal:controller.signal,onProgress:value=>updates.push(value),upload:async(photo,{signal})=>{
  started.push(photo.name);await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{aborted.push(photo.name);reject(Object.assign(new Error('cancelled'),{code:'API_READ_CANCELLED'}));},{once:true}));
  return {url:'https://photos.test/late'};
 }});await session.ready;await session.addFiles([file('first.jpg'),file('second.jpg'),file('third.jpg')]);
 const saving=session.prepareForSave(),rejected=assert.rejects(saving,reason=>reason.code==='API_READ_CANCELLED'||reason.code==='PHOTO_EDITOR_STALE');await tick();assert.deepEqual(started,['first.jpg','second.jpg']);const observed=updates.length;
 controller.abort();await rejected;assert.deepEqual(aborted,['first.jpg','second.jpg']);assert.equal(updates.length,observed);assert.equal(f.record.photos.filter(photo=>photo.url).length,0);assert.equal(session.isPreparing(),false);session.cleanup();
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
 const f=fixture(),seen=[],session=createPropertyPhotoSession({...f.options,images:Array.from({length:8},(_,i)=>`https://photos.test/free-${i}`),process:processing(async photo=>{seen.push(photo.name);if(photo.name==='skipped.jpg')throw new Error('Skipped files must never be decoded');return {width:20,height:10};})});await session.ready;
 await session.addFiles([file('first.jpg'),file('second.jpg'),file('skipped.jpg')]);await session.flush();assert.deepEqual(seen,['first.jpg','second.jpg']);assert.deepEqual(session.getPhotos().slice(-2).map(photo=>photo.name),seen);assert.equal(session.getPlan().cost,0);assert.equal(session.getSelectionNotice().accepted,2);assert.equal(session.getSelectionNotice().skipped,1);assert.equal(f.record.consentedCredits,null);session.cleanup();
});

test('a free selection cannot authorize a paid charge when its existing slot expires during decoding',async()=>{
 let clock=Date.parse('2026-06-01T11:59:59Z');const f=fixture(),pending=deferred(),started=deferred(),slot={id:'00000000-0000-4000-8000-000000000001',url:null,expiresAt:'2026-06-01T12:00:00Z'};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:[slot],now:()=>clock,images:Array.from({length:10},(_,i)=>`https://photos.test/free-${i}`),process:processing(()=>{started.resolve();return pending.promise;})});await session.ready;
 const adding=session.addFiles([file('replacement.jpg')]);await started.promise;clock+=2000;pending.resolve({width:20,height:10});await assert.rejects(adding,reason=>reason.propertyPhotoSelection?.failures[0]?.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');assert.equal(session.getPhotos().length,10);assert.equal(f.record,null);assert.equal(session.getPlan().cost,0);assert.equal(f.uploads.length,0);session.cleanup();
});

test('paid selection cannot approve more than its previous charge plus the files selected',async()=>{
 let clock=Date.parse('2026-06-01T11:59:59Z');const f=fixture(),pending=deferred(),started=deferred(),slot={id:'00000000-0000-4000-8000-000000000001',url:null,expiresAt:'2026-06-01T12:00:00Z'};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:[slot],now:()=>clock,images:Array.from({length:11},(_,i)=>`https://photos.test/existing-${i}`),process:processing(()=>{started.resolve();return pending.promise;})});await session.ready;assert.equal(session.getPlan().cost,0);
 const adding=session.addPaidFiles([file('new-paid.jpg')]);await started.promise;clock+=2000;pending.resolve({width:20,height:10});await assert.rejects(adding,reason=>reason.propertyPhotoSelection?.failures[0]?.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');assert.equal(session.getPhotos().length,11);assert.equal(f.record,null);assert.equal(session.getPlan().cost,1);assert.equal(session.getPlan().confirmed,false);assert.equal(f.uploads.length,0);session.cleanup();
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

test('retry progress retains the current file and durable count and late callbacks cannot reactivate a retired session',async()=>{
 const f=fixture(),held=deferred(),started=deferred(),updates=[];let retry;
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',onProgress:update=>updates.push({...update}),upload:async(photo,options)=>{
  if(photo.name==='second.jpg'){retry=options.onRetry;retry({attempt:2,maxAttempts:4,delayMs:1000});started.resolve();await held.promise;}
  return f.options.upload(photo,options);
 }});await session.ready;await session.addFiles([file('first.jpg'),file('second.jpg')]);
 const saving=session.prepareForSave();await started.promise;
 assert.deepEqual(updates.at(-1),{completed:0,total:2,current:2,name:'second.jpg',percent:0,active:2,phase:'uploading',retryAttempt:2,retryLimit:4});
 await tick();retry({attempt:3,maxAttempts:4});
 assert.deepEqual(updates.at(-1),{completed:1,total:2,current:2,name:'second.jpg',percent:50,active:1,phase:'uploading',retryAttempt:3,retryLimit:4});
 const beforeInvalid=updates.length;retry({attempt:0,maxAttempts:4});retry({attempt:5,maxAttempts:4});assert.equal(updates.length,beforeInvalid);
 session.cleanup();const retired=updates.length;retry({attempt:3,maxAttempts:4});assert.equal(updates.length,retired,'An old upload retry cannot remount the blocking dialog');held.resolve();await assert.rejects(saving,reason=>reason.code==='PHOTO_EDITOR_STALE');assert.equal(updates.length,retired);
 assert.equal(f.record.photos.filter(photo=>photo.url).length,1);assert.equal(f.record.photos[1].url,undefined);assert.equal(f.clears,0);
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

// Independent format fixtures exercise metadata, orientation and resource bounds.
{
const join=(...arrays)=>Uint8Array.from(arrays.flatMap(bytes=>Array.from(bytes)));
const text=value=>Uint8Array.from(value,char=>char.charCodeAt(0));
const u32=(value,little=false)=>{const bytes=new Uint8Array(4);new DataView(bytes.buffer).setUint32(0,value,little);return bytes;};
const exif=orientation=>{const bytes=new Uint8Array(26),view=new DataView(bytes.buffer);bytes.set(text('II'));view.setUint16(2,42,true);view.setUint32(4,8,true);view.setUint16(8,1,true);view.setUint16(10,0x112,true);view.setUint16(12,3,true);view.setUint32(14,1,true);view.setUint16(18,orientation,true);return bytes;};
const blob=(bytes,type,name='original.jpg')=>Object.assign(new Blob([bytes],{type}),{name});
const pngChunk=(type,data=new Uint8Array())=>join(u32(data.length),text(type),data,new Uint8Array(4));
function png(width,height,{orientation,extraChunks=[]}={}){
 const header=join(u32(width),u32(height),[8,2,0,0,0]);
 return blob(join(text('\x89PNG\r\n\x1a\n'),pngChunk('IHDR',header),orientation?pngChunk('eXIf',exif(orientation)):[],...extraChunks,pngChunk('IEND')),'image/png','original.png');
}
const jpegSegment=(marker,data)=>join([0xff,marker,(data.length+2)>>8,(data.length+2)&255],data);
function jpeg(width,height,{orientation,extraSegments=[]}={}){
 const frame=join([8,height>>8,height&255,width>>8,width&255,3],[1,0x11,0,2,0x11,1,3,0x11,1]);
 return blob(join([0xff,0xd8],orientation?jpegSegment(0xe1,join(text('Exif\0\0'),exif(orientation))):[],...extraSegments,jpegSegment(0xc0,frame),[0xff,0xda,0,2,0xff,0xd9]),'image/jpeg');
}
const webpChunk=(type,data)=>join(text(type),u32(data.length,true),data,data.length%2?[0]:[]);
function webp(width,height,{kind='VP8X',orientation}={}){
 let frame;
 if(kind==='VP8X')frame=join([0,0,0,0],u32(width-1,true).slice(0,3),u32(height-1,true).slice(0,3));
 if(kind==='VP8 ')frame=join([0,0,0,0x9d,1,0x2a,width&255,width>>8,height&255,height>>8]);
 if(kind==='VP8L')frame=join([0x2f,(width-1)&255,((width-1)>>8)|(((height-1)&3)<<6),((height-1)>>2)&255,(height-1)>>10]);
 const body=join(text('WEBP'),webpChunk(kind,frame),orientation?webpChunk('EXIF',exif(orientation)):[]);
 return blob(join(text('RIFF'),u32(body.length,true),body),'image/webp','original.webp');
}

async function globals(values,action){
 const descriptors=new Map(Object.keys(values).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
 try{for(const [key,value]of Object.entries(values))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});return await action();}
 finally{for(const [key,descriptor]of descriptors)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}
}

function codec(width,height,{types=['image/webp'],fail=false,ignoreResize=false}={}){
 let closed=0;const options=[],canvases=[],encodes=[],fills=[];
 class Canvas{
  constructor(){canvases.push(this);}
  getContext(){return {drawImage(){},fillRect(...args){fills.push(args);}};}
  async convertToBlob(settings){encodes.push(settings);if(fail)throw Error('encode failed');return new Blob(['optimized'],{type:types[Math.min(encodes.length-1,types.length-1)]});}
 }
 return {options,canvases,encodes,fills,get closed(){return closed;},values:{document:undefined,OffscreenCanvas:Canvas,createImageBitmap:async(_file,value)=>{options.push(value);let w=width,h=height;if(!ignoreResize){const scale=value.resizeWidth?value.resizeWidth/w:value.resizeHeight?value.resizeHeight/h:1;w=Math.max(1,Math.round(w*scale));h=Math.max(1,Math.round(h*scale));}return {width:w,height:h,close(){closed++;}};}}};
}



test('animated PNG and WebP are rejected before any pixel decoding',async()=>{
 const animatedPng=png(200,100,{extraChunks:[pngChunk('acTL',join(u32(2),u32(0)))]});
 const extended=join(text('WEBP'),webpChunk('VP8X',join([2,0,0,0],[199,0,0,99,0,0])));
 const animationChunk=join(text('WEBP'),webpChunk('ANIM',new Uint8Array(6)));
 const candidates=[animatedPng,...[extended,animationChunk].map(body=>blob(join(text('RIFF'),u32(body.length,true),body),'image/webp'))];
 let decodes=0;
 await globals({createImageBitmap:async()=>{decodes++;}},async()=>{for(const candidate of candidates)await assert.rejects(inspectPropertyPhoto(candidate),reason=>reason.code==='PHOTO_DECODE_FAILED');});
 assert.equal(decodes,0,'The browser must never silently select the first animation frame');
});

test('48MP JPEG is decoded with only the longest resize axis and encoded before returning',async()=>{
 const f=codec(8000,6000);await globals(f.values,async()=>{
  const result=await inspectPropertyPhoto(jpeg(8000,6000));assert.equal(result.width,1920);assert.equal(result.height,1440);assert.equal(result.file.type,'image/webp');
  assert.deepEqual(f.options,[{imageOrientation:'from-image',resizeWidth:1920,resizeQuality:'high'}]);assert.deepEqual(f.encodes,[{type:'image/webp',quality:.85}]);
 });assert.equal(f.closed,1);assert.equal(f.canvases[0].width,0);assert.equal(f.canvases[0].height,0);
});

for(const [format,make]of [['JPEG',jpeg],['PNG',png],['WebP',webp]])test(`${format} EXIF6 rotation chooses portrait axis without stretching a panorama`,async()=>{
 const f=codec(1000,10800);await globals(f.values,async()=>{
  const result=await inspectPropertyPhoto(make(10800,1000,{orientation:6}));assert.deepEqual([result.width,result.height],[178,1920]);
  assert.equal(f.options[0].resizeHeight,1920);assert.equal(f.options[0].resizeWidth,undefined);
 });assert.equal(f.closed,1);
});

for(const kind of ['VP8X','VP8 ','VP8L'])test(`WebP ${kind.trim()} dimensions preserve an already-small original`,async()=>{
 const f=codec(200,100);await globals(f.values,async()=>{assert.deepEqual(await inspectPropertyPhoto(webp(200,100,{kind})),{width:200,height:100});});assert.equal(f.encodes.length,0);assert.equal(f.closed,1);
});

test('minimal26byte VP8L header remains readable',async()=>{
 const f=codec(1,1);await globals(f.values,async()=>{const file=webp(1,1,{kind:'VP8L'});assert.equal(file.size,26);assert.deepEqual(await inspectPropertyPhoto(file),{width:1,height:1});});
});

test('large metadata payloads are skipped and the whole original is never arrayBuffer-read',async()=>{
 const payload=new Uint8Array(65500),raw=jpeg(8000,6000,{extraSegments:Array.from({length:100},()=>jpegSegment(0xe2,payload))});let readBytes=0;
 const file={type:raw.type,size:raw.size,arrayBuffer(){throw Error('whole-file read');},slice(start,end){readBytes+=end-start;return raw.slice(start,end);}};
 const f=codec(8000,6000);await globals(f.values,async()=>{assert.equal((await inspectPropertyPhoto(file)).file.type,'image/webp');});assert.ok(readBytes<2048);assert.ok(raw.size>6*1024*1024);
});

test('large PNG with more than256 IDAT chunks is still processed',async()=>{
 const file=png(8001,5000,{extraChunks:Array.from({length:600},()=>pngChunk('IDAT',new Uint8Array(32768)))}),f=codec(8001,5000);assert.ok(file.size>MAX_PROPERTY_PHOTO_BYTES);
 await globals(f.values,async()=>{const result=await inspectPropertyPhoto(file);assert.equal(result.file.type,'image/webp');assert.equal(result.width,1920);assert.ok(result.file.size<file.size);});assert.equal(f.closed,1);
});

test('worker reuses bounded hash blocks across hundreds of PNG fields',async()=>{
 const block=1024*1024,chunk=pngChunk('IDAT',new Uint8Array(4096));
 const raw=new Blob([png(200,100).slice(0,-12),...Array(300).fill(chunk),pngChunk('IEND')],{type:'image/png'});
 const reads=[],hash=createHash('sha256'),f=codec(200,100);
 const file={type:raw.type,size:raw.size,arrayBuffer(){throw Error('whole-file read');},slice(start,end){reads.push([start,end]);return raw.slice(start,end);}};
 await globals(f.values,async()=>{const image=await decodePropertyPhoto(file,hash);image.release();});
 assert.deepEqual(reads,[[0,block],[block,raw.size]]);
 assert.equal(hash.digest('hex'),createHash('sha256').update(new Uint8Array(await raw.arrayBuffer())).digest('hex'));
 assert.equal(f.closed,1);
});

test('worker reads a PNG chunk header across a block boundary and rejects late animation before decode',async()=>{
 const prefix=png(10800,1000).slice(0,-12);
 // Leave just four bytes of the next chunk header in the first hash block.
 const padding=1024*1024-prefix.size-12-4;
 const padded=chunk=>new Blob([prefix,u32(padding),text('IDAT'),new Uint8Array(padding+4),chunk,pngChunk('IEND')],{type:'image/png'});
 const rotated=padded(pngChunk('eXIf',exif(6)));
 const animated=padded(pngChunk('acTL',join(u32(2),u32(0))));
 const f=codec(1000,10800),hash=createHash('sha256');
 await globals(f.values,async()=>{
  const image=await decodePropertyPhoto(rotated,hash);image.release();
  await assert.rejects(decodePropertyPhoto(animated,createHash('sha256')),error=>error.code==='PHOTO_DECODE_FAILED');
 });
 assert.equal(f.options.length,1);assert.equal(f.options[0].resizeHeight,1920);
 assert.equal(hash.digest('hex'),createHash('sha256').update(new Uint8Array(await rotated.arrayBuffer())).digest('hex'));
});

test('worker hashes JPEG scan data past the header and respects WebP field offsets',async()=>{
 const frame=jpeg(10800,1000,{orientation:6});
 const large=new Blob([frame.slice(0,-2),new Uint8Array(2*1024*1024),frame.slice(-2)],{type:frame.type});
 const f=codec(1000,10800);
 await globals(f.values,async()=>{
  for(const raw of [large,webp(10800,1000,{orientation:6})]){
   const hash=createHash('sha256');
   const image=await decodePropertyPhoto(raw,hash);image.release();
   assert.equal(f.options.at(-1).resizeHeight,1920);
   assert.equal(hash.digest('hex'),createHash('sha256').update(new Uint8Array(await raw.arrayBuffer())).digest('hex'));
  }
 });
 assert.equal(f.closed,2);
});

test('unsupported WebP encoder falls back to JPEG and flattens transparency',async()=>{
 const f=codec(4000,3000,{types:['image/png','image/jpeg']});await globals(f.values,async()=>{assert.equal((await inspectPropertyPhoto(png(4000,3000))).file.type,'image/jpeg');});
 assert.deepEqual(f.encodes.map(value=>value.type),['image/webp','image/jpeg']);assert.deepEqual(f.fills,[[0,0,1920,1440]]);assert.equal(f.closed,1);assert.equal(f.canvases[0].width,0);
});



test('unknown or corrupt headers never trigger a full-size decode',async()=>{
 let calls=0;await globals({createImageBitmap:async()=>{calls++;}},async()=>{await assert.rejects(inspectPropertyPhoto(blob(text('corrupt'),'image/jpeg')),reason=>reason.code==='PHOTO_DECODE_FAILED');});assert.equal(calls,0);
});

test('a browser ignoring resize on48MP input releases it and reports unsupported processing',async()=>{
 const f=codec(8000,6000,{ignoreResize:true});await globals(f.values,async()=>{await assert.rejects(inspectPropertyPhoto(jpeg(8000,6000)),reason=>reason.code==='PHOTO_RESIZE_UNAVAILABLE');});assert.equal(f.closed,1);assert.equal(f.canvases.length,0);
});

test('a browser without scaled bitmap decoding never falls back to full-size48MP Image',async()=>{
 let calls=0;await globals({createImageBitmap:undefined,Image:class{constructor(){calls++;}}},async()=>{await assert.rejects(inspectPropertyPhoto(jpeg(8000,6000)),reason=>reason.code==='PHOTO_RESIZE_UNAVAILABLE');});assert.equal(calls,0);
});

test('legacy Image load listener is installed before src and its URL is released',async()=>{
 const f=codec(3000,2000),revoked=[];class Image{naturalWidth=3000;naturalHeight=2000;set src(value){if(value)this.onload();}}
 await globals({...f.values,createImageBitmap:undefined,Image,URL:{createObjectURL:()=>'blob:legacy',revokeObjectURL:url=>revoked.push(url)}},async()=>{assert.equal((await inspectPropertyPhoto(png(3000,2000))).file.type,'image/webp');});assert.deepEqual(revoked,['blob:legacy']);assert.equal(f.canvases[0].width,0);
});

}

 test('empty selections never start progress and disposal releases held local preparation',async()=>{
 const f=fixture(),held=deferred(),started=deferred(),updates=[],session=createPropertyPhotoSession({...f.options,onProgress:value=>updates.push(value),process:processing(()=>{started.resolve();return held.promise;})});await session.ready;await session.addFiles([]);assert.deepEqual(updates,[]);const adding=session.addFiles([file()]);await started.promise;session.cleanup();assert.equal(updates.at(-1).phase,'selection-done');held.resolve({width:20,height:10});await assert.rejects(adding,reason=>reason.code==='PHOTO_EDITOR_STALE');assert.equal(updates.at(-1).phase,'selection-done','A stale async result cannot reactivate a retired overlay');assert.equal(f.record,null);
 });


test('authenticated photo terms validate the exact paid selection before property creation without uploads',async()=>{
 const f=fixture(),session=createPropertyPhotoSession(f.options);await session.ready;
 await session.addFiles(Array.from({length:10},(_,i)=>file(`free-${i}.jpg`)));await session.addPaidFiles([file('paid-a.jpg'),file('paid-b.jpg')]);session.cleanup();
 const terms=await prepareStoredPropertyPhotoTerms('draft-a',{...f.options,ownerKey:'owner-a',photoCapacity:12,basePhotoCapacity:10});
 assert.deepEqual(terms,{photoCapacity:12,photoPurchaseCredits:2});assert.equal(f.uploads.length,0);assert.equal(f.record.photos.length,12);assert.ok(f.record.photos.every(photo=>photo.file instanceof Blob&&!photo.url));assert.equal(f.record.consentedCredits,2);assert.equal(f.clears,0);
 const slots=[1,2].map(n=>({id:`80000000-0000-4000-8000-${String(n).padStart(12,'0')}`,url:null,expiresAt:'2099-01-01T00:00:00Z',expired:false}));
 const prepared=await prepareStoredPropertyPhotos('draft-a',{...f.options,ownerKey:'owner-a',photoCapacity:12,basePhotoCapacity:12,photoSlots:slots});
 assert.equal(f.uploads.length,12);assert.equal(prepared.photoCapacity,12);assert.equal(prepared.photoPurchaseCredits,0,'Already purchased empty places are reused without a second purchase');assert.equal(f.record.basePhotoCapacity,12);assert.equal(f.record.consentedCredits,0);
});

test('photo term validation requires authentication and durable approval but never calls the upload adapter',async()=>{
 const f=fixture(),session=createPropertyPhotoSession(f.options);await session.ready;await session.addFiles(Array.from({length:10},(_,i)=>file(`free-${i}.jpg`)));await session.addPaidFiles([file('paid.jpg')]);session.cleanup();
 await assert.rejects(prepareStoredPropertyPhotoTerms('draft-a',{...f.options}),error=>error.code==='PHOTO_AUTH_REQUIRED');
 f.record.consentedCapacity=null;f.record.consentedCredits=null;
 await assert.rejects(prepareStoredPropertyPhotoTerms('draft-a',{...f.options,ownerKey:'owner-a',photoCapacity:11}),error=>error.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');assert.equal(f.uploads.length,0);assert.equal(f.clears,0);
 const prior=globalThis.indexedDB;try{delete globalThis.indexedDB;await assert.rejects(prepareStoredPropertyPhotoTerms('missing',{ownerKey:'owner-a',photoCapacity:11,basePhotoCapacity:10}),error=>error.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');assert.deepEqual(await prepareStoredPropertyPhotoTerms('missing',{ownerKey:'owner-a',photoCapacity:10,basePhotoCapacity:10}),{photoCapacity:10,photoPurchaseCredits:0});}finally{if(prior!==undefined)globalThis.indexedDB=prior;else delete globalThis.indexedDB;}
});


test('a cached or requested paid capacity cannot grant upload rights without server-confirmed active slots',async()=>{
 const f=fixture(),session=createPropertyPhotoSession(f.options);await session.ready;await session.addFiles(Array.from({length:10},(_,i)=>file(`free-${i}.jpg`)));await session.addPaidFiles([file('paid.jpg')]);session.cleanup();
 f.record.basePhotoCapacity=11;f.record.photoCapacity=11;f.record.photoSlots=[{id:'cached-unpaid',url:null,expiresAt:'2099-01-01T00:00:00Z',expired:false}];
 await assert.rejects(prepareStoredPropertyPhotos('draft-a',{...f.options,ownerKey:'owner-a',photoCapacity:11,basePhotoCapacity:11}),error=>error.code==='PHOTO_PAYMENT_REQUIRED');assert.equal(f.uploads.length,0);
 const restored=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:null,basePhotoCapacity:11});await restored.ready;assert.equal(restored.getPlan().currentCapacity,10);await assert.rejects(restored.prepareForSave(),error=>error.code==='PHOTO_PAYMENT_REQUIRED');assert.equal(f.uploads.length,0);restored.cleanup();
});

test('an existing editor accepts authoritative activation before uploading a previously approved paid selection',async()=>{
 const f=fixture(),session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a'});await session.ready;await session.addFiles(Array.from({length:10},(_,i)=>file(`free-${i}.jpg`)));await session.addPaidFiles([file('paid.jpg')]);await assert.rejects(session.prepareForSave(),error=>error.code==='PHOTO_PAYMENT_REQUIRED');assert.equal(f.uploads.length,0);
 const property={id:'existing-property',ownerId:'owner-a',photoCapacity:11,photoSlots:[{id:'active-after-payment',url:null,expiresAt:'2099-01-01T00:00:00Z',expired:false}]};await assert.rejects(session.setActivePhotoRights({...property,ownerId:'other'}),error=>error.code==='PHOTO_PAYMENT_REQUIRED');
 await session.setActivePhotoRights(property);const receipt=await session.prepareForSave();assert.equal(receipt.photoCapacity,11);assert.equal(receipt.photoPurchaseCredits,0);assert.equal(f.uploads.length,11);session.cleanup();
});

test('every upload has a real property and persists the immutable processed bundle and manifest context before reserving',async()=>{
 const f=fixture(),requests=[];let processes=0;
 const session=createPropertyPhotoSession({...f.options,propertyId:null,ownerKey:'owner-a',images:['https://photos.test/kept'],process:async source=>{processes++;return processed(source);},upload:async(bundle,options)=>{
  const stored=f.record.photos.find(photo=>photo.id===options.requestId);assert.ok(stored.file instanceof Blob);assert.equal(stored.processed.sourceSha256,bundle.sourceSha256);assert.deepEqual(stored.uploadContext,{ownerKey:'owner-a',propertyId:'created-property',retainedImages:['https://photos.test/kept']});requests.push({bundle,options});
  await options.onReservation({id:'10000000-0000-4000-8000-000000000001',expiresAt:'2099-01-01T00:00:00Z'});assert.equal(f.record.photos.find(photo=>photo.id===options.requestId).reservation.id,'10000000-0000-4000-8000-000000000001');return f.options.upload(bundle,options);
 }});await session.ready;await session.addFiles([file('local.jpg')]);await assert.rejects(session.prepareForSave(),reason=>reason.code==='PHOTO_PROPERTY_REQUIRED');assert.equal(requests.length,0);
 const result=await session.prepareForSave({propertyId:'created-property'});assert.equal(result.images.length,2);assert.equal(processes,1);assert.equal(requests[0].options.propertyId,'created-property');session.cleanup();
 const resumed=createPropertyPhotoSession({...f.options,propertyId:'created-property',ownerKey:'owner-a',process:()=>{throw new Error('Already processed originals must never be re-encoded');}});await resumed.ready;await resumed.prepareForSave();assert.equal(f.uploads.length,1);resumed.cleanup();
});

test('explicit staged removal records cancellation intent before release and a lost local deletion cannot replay the reservation',async()=>{
 const f=fixture();let canceled=0,failDeletion=true;const originalSave=f.store.save;
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',upload:async(bundle,options)=>{await options.onReservation({id:'10000000-0000-4000-8000-000000000001',expiresAt:'2099-01-01T00:00:00Z'});return f.options.upload(bundle,options);},cancelUpload:async(assetId,options)=>{canceled++;assert.equal(assetId,'10000000-0000-4000-8000-000000000001');assert.equal(options.propertyId,'property-a');assert.equal(f.record.photos[0].cancelPending,true);}});await session.ready;await session.addFiles([file()]);await session.prepareForSave();const id=session.getPhotos()[0].id;
 f.store.save=async(scope,value)=>{if(!value.photos.length&&failDeletion){failDeletion=false;throw new Error('Local deletion failed');}return originalSave(scope,value);};await assert.rejects(session.remove(id),/Local deletion failed/);assert.equal(canceled,1);assert.equal(f.record.photos[0].cancelPending,true);await assert.rejects(session.prepareForSave(),/Local deletion failed/);await session.remove(id);assert.equal(canceled,2);assert.equal(f.record.photos.length,0);session.cleanup();
});


test('removing a local receipt already bound by a lost property-save acknowledgement uses the final photo update instead of canceling its server asset',async()=>{
 const f=fixture(),source=file(),url='https://photos.test/confirmed';const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',images:[url],upload:async(bundle,options)=>{await options.onReservation({id:'10000000-0000-4000-8000-000000000001',expiresAt:'2099-01-01T00:00:00Z'});return{url};}});await session.ready;await session.addFiles([source]);await session.remove(session.getPhotos()[0].id);await session.prepareForSave();session.cleanup();
 const reloaded=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',images:[url],cancelUpload:()=>{throw new Error('Bound photos are removed by the final property update');}});await reloaded.ready;await reloaded.remove(reloaded.getPhotos()[0].id);assert.deepEqual(reloaded.getStoredImages(),[]);reloaded.cleanup();
});


test('same-owner legacy ready receipts remain complete without re-encoding and count as retained images for subsequent direct reservations',async()=>{
 const legacyId='10000000-0000-4000-8000-000000000001',legacyUrl='https://photos.test/legacy',f=fixture({ownerKey:'owner-a',revision:1,photos:[{id:legacyId,file:file('legacy.jpg'),name:'legacy.jpg',url:legacyUrl,uploadedOwnerKey:'owner-a'}]}),requests=[];
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',process:async source=>{assert.notEqual(source.name,'legacy.jpg','An acknowledged legacy image is no longer pending');return processed(source);},upload:async(bundle,options)=>{requests.push(options);assert.deepEqual(options.retainedImages,[legacyUrl]);return f.options.upload(bundle,options);}});await session.ready;await session.addFiles([file('new.jpg')]);const prepared=await session.prepareForSave();assert.equal(requests.length,1);assert.notEqual(requests[0].requestId,legacyId);assert.deepEqual(prepared.images,[legacyUrl,'https://photos.test/'+requests[0].requestId]);assert.equal(f.record.photos[0].id,legacyId);assert.equal(f.record.photos[0].processed,undefined);session.cleanup();
});

test('third and seventh storage failures keep eight durable photos and retry only their frozen bundles in selected order',async()=>{
 const f=fixture(),save=f.store.save,names=Array.from({length:10},(_,index)=>`photo-${index+1}.jpg`),fail=new Set([names[2],names[6]]),seen=[],attempts=new Map();
 f.store.save=async(scope,value)=>{const added=value.photos.find(photo=>!f.record?.photos.some(existing=>existing.id===photo.id));if(added){const rows=attempts.get(added.name)||[];rows.push({id:added.id,source:added.processed.sourceSha256,hashes:added.processed.variants.map(variant=>variant.sha256)});attempts.set(added.name,rows);if(fail.delete(added.name))throw Object.assign(new Error('PRIVATE provider path/contact/stack'),{code:'PHOTO_DRAFT_STORAGE',causeName:added.name===names[2]?'DataCloneError':'UnknownError'});}return save(scope,value);};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',process:async source=>{seen.push(source.name);return processed(source);}});await session.ready;
 await assert.rejects(session.addFiles(names.map(name=>file(name))),reason=>{assert.equal(reason.code,'PHOTO_SELECTION_PARTIAL');assert.equal(reason.propertyPhotoSelection.completed,8);assert.equal(reason.propertyPhotoSelection.failed,2);assert.doesNotMatch(JSON.stringify(reason.propertyPhotoSelection),/PRIVATE|provider path|stack/);return true;});
 assert.deepEqual(f.record.photos.map(photo=>photo.name),names.filter((_,index)=>![2,6].includes(index)));assert.equal(f.record.revision,8);assert.equal(session.getSelectionProgress().completed,8);assert.equal(session.getSelectionProgress().percent,80);assert.equal(f.uploads.length,0);
 const errors=session.getSelectionErrors();assert.deepEqual(errors.map(({index,stage,causeName,category})=>({index,stage,causeName,category})),[{index:3,stage:'saving',causeName:'DataCloneError',category:'data'},{index:7,stage:'saving',causeName:'UnknownError',category:'unknown'}]);errors[0].message='tampered';assert.notEqual(session.getSelectionErrors()[0].message,'tampered');
 await session.flush();assert.equal((await session.validateForSave()).confirmed,true);const partial=await session.prepareForSave();assert.equal(partial.images.length,8,'Good photos can be saved while other files remain retryable');
 await session.retrySelectionFailures();assert.deepEqual(seen,names,'Only local persistence is retried after a storage failure');assert.deepEqual(f.record.photos.map(photo=>photo.name),names);for(const name of [names[2],names[6]])assert.deepEqual(attempts.get(name)[1],attempts.get(name)[0],'Retry retains the same UUID/source hash/variant bytes');assert.deepEqual(session.getSelectionErrors(),[]);
 await session.prepareForSave();assert.equal(f.uploads.length,10,'Already uploaded successful files never repeat');session.cleanup();
});

test('a revision conflict after two saves stops the batch and fences later mutations without overwriting the other tab',async()=>{
 const f=fixture(),save=f.store.save,seen=[];let writes=0,otherOrder;
 f.store.save=async(scope,value)=>{writes++;const added=value.photos.find(photo=>!f.record?.photos.some(existing=>existing.id===photo.id));if(added?.name==='third.jpg'){otherOrder=[...f.record.photos].reverse();await save(scope,{...f.record,photos:otherOrder,revision:f.record.revision});}return save(scope,value);};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',process:async source=>{seen.push(source.name);return processed(source);}});await session.ready;
 await assert.rejects(session.addFiles(['first.jpg','second.jpg','third.jpg','fourth.jpg'].map(name=>file(name))),reason=>reason.code==='PHOTO_DRAFT_CONFLICT');assert.deepEqual(seen,['first.jpg','second.jpg','third.jpg']);assert.deepEqual(f.record.photos.map(photo=>photo.id),otherOrder.map(photo=>photo.id));assert.equal(session.getPhotos().length,2);
 const fencedWrites=writes;await assert.rejects(session.flush(),reason=>reason.code==='PHOTO_DRAFT_CONFLICT');await assert.rejects(session.addFiles([file('fifth.jpg')]),reason=>reason.code==='PHOTO_DRAFT_CONFLICT');await assert.rejects(session.remove(session.getPhotos()[0].id),reason=>reason.code==='PHOTO_DRAFT_CONFLICT');assert.equal(writes,fencedWrites);assert.deepEqual(f.record.photos.map(photo=>photo.id),otherOrder.map(photo=>photo.id));session.cleanup();
});

test('an account change during a later file preserves acknowledged photos and cancels all remaining batch work',async()=>{
 const f=fixture(),held=deferred(),started=deferred(),seen=[];const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',process:async source=>{seen.push(source.name);if(source.name==='second.jpg'){started.resolve();await held.promise;}return processed(source);}});await session.ready;
 const adding=session.addFiles(['first.jpg','second.jpg','third.jpg'].map(name=>file(name)));await started.promise;assert.deepEqual(f.record.photos.map(photo=>photo.name),['first.jpg']);await assert.rejects(session.setOwnerKey('owner-b'),reason=>reason.code==='PHOTO_EDITOR_STALE');held.resolve();await assert.rejects(adding,reason=>reason.code==='PHOTO_EDITOR_STALE');assert.deepEqual(seen,['first.jpg','second.jpg']);assert.equal(f.record.ownerKey,'owner-a');assert.deepEqual(f.record.photos.map(photo=>photo.name),['first.jpg']);session.cleanup();
});

test('paid approval follows only durable successes across processing and storage failures and their retries',async()=>{
 const f=fixture(),save=f.store.save,seen=[];let processingFails=true,storageFails=true;
 const session=createPropertyPhotoSession({...f.options,process:async source=>{seen.push(source.name);if(source.name==='paid-second.jpg'&&processingFails)throw new Error('Cannot read image');return processed(source);}});await session.ready;await session.addFiles(Array.from({length:10},(_,index)=>file(`free-${index}.jpg`)));
 f.store.save=async(scope,value)=>{const added=value.photos.find(photo=>!f.record.photos.some(existing=>existing.id===photo.id));if(added?.name==='paid-third.jpg'&&storageFails)throw Object.assign(new Error('Cannot save image'),{code:'PHOTO_DRAFT_STORAGE',causeName:'UnknownError'});return save(scope,value);};
 await assert.rejects(session.addPaidFiles(['paid-first.jpg','paid-second.jpg','paid-third.jpg','paid-fourth.jpg'].map(name=>file(name))),reason=>reason.propertyPhotoSelection?.completed===2&&reason.propertyPhotoSelection.failed===2);assert.equal(f.record.consentedCredits,2);assert.equal(f.record.consentedCapacity,12);assert.equal((await session.validateForSave()).photoCapacity,12);assert.equal(session.getPlan().cost,2);
 processingFails=false;storageFails=false;await session.retrySelectionFailures();assert.deepEqual(f.record.photos.slice(10).map(photo=>photo.name),['paid-first.jpg','paid-second.jpg','paid-third.jpg','paid-fourth.jpg']);assert.equal(f.record.consentedCredits,4);assert.equal(f.record.consentedCapacity,14);assert.equal(seen.filter(name=>name==='paid-second.jpg').length,2);assert.equal(seen.filter(name=>name==='paid-third.jpg').length,1);assert.equal(session.getPlan().confirmed,true);session.cleanup();
});

test('a failed paid file cannot approve an unrelated increase when a prior slot expires later in the batch',async()=>{
 let clock=Date.parse('2026-06-01T11:59:59Z');const f=fixture(),slot={id:'00000000-0000-4000-8000-000000000001',url:null,expiresAt:'2026-06-01T12:00:00Z'};
 const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',photoSlots:[slot],now:()=>clock,images:Array.from({length:11},(_,index)=>`https://photos.test/old-${index}`),process:async source=>{if(source.name==='failed.jpg')throw new Error('Cannot decode');if(source.name==='after-expiry.jpg')clock+=2000;return processed(source);}});await session.ready;
 await assert.rejects(session.addPaidFiles(['first.jpg','failed.jpg','after-expiry.jpg'].map(name=>file(name))),reason=>reason.propertyPhotoSelection?.completed===1&&reason.propertyPhotoSelection.failed===2);assert.equal(f.record.photos.length,12);assert.equal(f.record.photos.at(-1).name,'first.jpg');assert.equal(f.record.consentedCredits,1,'A failed selected image never grants extra fee approval');assert.equal(session.getSelectionErrors()[1].code,'PHOTO_CAPACITY_CONSENT_REQUIRED');await assert.rejects(session.validateForSave(),reason=>reason.code==='PHOTO_CAPACITY_CONSENT_REQUIRED');session.cleanup();
});

test('retry-held failed bundles have a bounded byte budget and unavailable failures stay visible after other retries succeed',async()=>{
 const f=fixture(),save=f.store.save,seen=[],gallery=new Blob([new Uint8Array(12*1024*1024)],{type:'image/webp'}),thumb=new Blob([new Uint8Array(4*1024*1024)],{type:'image/webp'}),preview=new Blob([new Uint8Array(4*1024*1024)],{type:'image/jpeg'}),template={version:1,sourceSha256:'a'.repeat(64),width:100,height:50,fingerprint:null,variants:[['gallery.webp',gallery],['thumb.webp',thumb],['preview.jpg',preview]].map(([name,file])=>({name,file,contentType:file.type,bytes:file.size,sha256:'b'.repeat(64)}))};
 f.store.save=async()=>{throw Object.assign(new Error('PRIVATE storage details'),{code:'PHOTO_DRAFT_STORAGE',causeName:'UnknownError'});};const session=createPropertyPhotoSession({...f.options,process:async source=>{seen.push(source.name);return template;}});await session.ready;
 await assert.rejects(session.addFiles(['one.jpg','two.jpg','three.jpg','four.jpg'].map(name=>file(name))),reason=>reason.code==='PHOTO_SELECTION_PARTIAL');assert.deepEqual(session.getSelectionErrors().map(({retryable})=>retryable),[true,true,true,false]);assert.equal(f.record,null);
 f.store.save=save;await assert.rejects(session.retrySelectionFailures(),reason=>reason.propertyPhotoSelection?.completed===3&&reason.propertyPhotoSelection.total===4&&reason.propertyPhotoSelection.failed===1);assert.equal(seen.length,4);assert.equal(f.record.photos.length,3);assert.equal(session.getSelectionErrors()[0].name,'four.jpg');assert.equal(session.getSelectionErrors()[0].retryable,false);await session.flush();assert.equal((await session.validateForSave()).confirmed,true);session.cleanup();
});

test('a reload keeps the acknowledged subset and never promises recovery of files that were not stored',async()=>{
 const f=fixture(),save=f.store.save;f.store.save=async(scope,value)=>{if(value.photos.some(photo=>photo.name==='not-stored.jpg'))throw Object.assign(new Error('Unavailable'),{code:'PHOTO_DRAFT_STORAGE',causeName:'UnknownError'});return save(scope,value);};const session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a'});await session.ready;
 await assert.rejects(session.addFiles(['before.jpg','not-stored.jpg','after.jpg'].map(name=>file(name))),reason=>reason.code==='PHOTO_SELECTION_PARTIAL');assert.deepEqual(f.record.photos.map(photo=>photo.name),['before.jpg','after.jpg']);session.cleanup();
 const restored=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',process:()=>{throw new Error('Durable images must not be reprocessed');}});await restored.ready;assert.deepEqual(restored.getPhotos().map(photo=>photo.name),['before.jpg','after.jpg']);assert.deepEqual(restored.getSelectionErrors(),[]);await restored.flush();await restored.prepareForSave();assert.equal(f.uploads.length,2);restored.cleanup();
});

test('a durable partial selection clears an earlier recoverable mutation barrier while preserving genuine fences',async()=>{
 const f=fixture(),save=f.store.save,prior=Object.assign(new Error('Earlier local reorder failed'),{code:'PHOTO_DRAFT_STORAGE',causeName:'UnknownError'}),session=createPropertyPhotoSession({...f.options,ownerKey:'owner-a',process:async source=>{if(source.name==='bad.jpg')throw new Error('Cannot decode');return processed(source);}});await session.ready;await session.addFiles([file('existing-first.jpg'),file('existing-second.jpg')]);
 f.store.save=async()=>{throw prior;};await assert.rejects(session.move(session.getPhotos()[0].id,1),reason=>reason===prior);await assert.rejects(session.flush(),reason=>reason===prior);f.store.save=save;
 await assert.rejects(session.addFiles([file('good.jpg'),file('bad.jpg')]),reason=>reason.propertyPhotoSelection?.completed===1&&reason.propertyPhotoSelection.failed===1);assert.deepEqual(f.record.photos.map(photo=>photo.name),['existing-first.jpg','existing-second.jpg','good.jpg']);await session.flush();assert.equal((await session.validateForSave()).confirmed,true);const prepared=await session.prepareForSave();assert.equal(prepared.images.length,3);session.cleanup();
});

test('all110 local cards use immutable thumbnail previews and keep object URLs bounded through renders and edits',async()=>{
 const f=fixture(),created=[],active=new Set(),revoked=[];let peak=0,session;
 const objectUrls={createObjectURL:blob=>{const url='blob:small-preview-'+created.length;created.push({blob,url});active.add(url);peak=Math.max(peak,active.size);return url;},revokeObjectURL:url=>{revoked.push(url);active.delete(url);}};
 const process=async source=>{const bundle=await processed(source,{width:1920,height:1920}),text='small-thumbnail-'+source.name,thumb=new Blob([text],{type:'image/webp'});bundle.variants[1]={...bundle.variants[1],file:thumb,bytes:thumb.size,sha256:createHash('sha256').update(text).digest('hex')};return bundle;};
 session=createPropertyPhotoSession({...f.options,process,objectUrls,onChange:()=>{session.getPhotos();}});await session.ready;await session.addFiles(Array.from({length:10},(_,index)=>file(`free-${index}.jpg`)));await session.addPaidFiles(Array.from({length:100},(_,index)=>file(`paid-${index}.jpg`)));
 const photos=session.getPhotos(),images=session.getImages();assert.equal(photos.length,110);assert.equal(created.length,110);assert.equal(peak,110);assert.equal(active.size,110);assert.deepEqual(photos.map(photo=>photo.src),images);assert.equal(await created[0].blob.text(),'small-thumbnail-free-0.jpg');assert.equal(await created.at(-1).blob.text(),'small-thumbnail-paid-99.jpg');
 const priorUrls=new Map(photos.map(photo=>[photo.id,photo.src]));await session.moveTo(photos.at(-1).id,0);assert.equal(created.length,110,'Reordering and full view renders reuse each existing thumbnail URL');assert.ok(session.getPhotos().every(photo=>photo.src===priorUrls.get(photo.id)));assert.equal(f.record.photos[0].processed.sourceSha256,createHash('sha256').update('photo').digest('hex'),'The original source hash and stored gallery manifest stay unchanged');
 for(const photo of photos.slice(0,55))await session.remove(photo.id);assert.equal(active.size,55);assert.equal(created.length,110);assert.equal(revoked.length,55);session.cleanup();assert.equal(active.size,0);assert.equal(revoked.length,110);
});

test('saved managed cards derive small thumbnails while retaining original attachment URLs and unchanged external images',async()=>{
 const f=fixture(),managed='https://photos.example/property-photos/'+'a'.repeat(32)+'/gallery.webp?version=1',external='https://legacy.example/old-image.jpg?original=1#photo',explicit='https://legacy.example/small-image.jpg',session=createPropertyPhotoSession({...f.options,images:[managed,external,{url:'https://legacy.example/second.jpg',thumbnailUrl:explicit}]});await session.ready;
 assert.deepEqual(session.getPhotos().map(photo=>photo.src),[managed.replace('/gallery.webp','/thumb.webp'),external,explicit]);assert.deepEqual(session.getStoredImages(),[managed,external,'https://legacy.example/second.jpg']);assert.deepEqual(session.serialize().images,session.getStoredImages());assert.deepEqual(session.getImages(),session.getStoredImages(),'Gallery/attachment callers retain their established saved-image semantics');session.cleanup();
});

test('headless resume creates no thumbnail URLs, and partial views retain absolute positions and pricing',async()=>{
 const f=fixture(),first=createPropertyPhotoSession(f.options);
 await first.ready;
 await first.addFiles(Array.from({length:10},(_,i)=>file('free-'+i)));
 await first.addPaidFiles([file('extra-1'),file('extra-2')]);
 first.cleanup();
 const previews=[];
 const options={...f.options,ownerKey:'owner-a',objectUrls:{createObjectURL:blob=>{previews.push(blob);return 'blob:preview-'+previews.length;},revokeObjectURL:()=>{}}};
 assert.deepEqual(await prepareStoredPropertyPhotoTerms('draft-a',options),{photoCapacity:12,photoPurchaseCredits:2});
 const session=createPropertyPhotoSession(options);await session.ready;
 assert.equal(previews.length,0);
 const tail=session.getPhotos(9);
 assert.deepEqual(tail.map(({index,isPaid})=>[index,isPaid]),[[9,false],[10,true],[11,true]]);
 assert.equal(previews.length,3);
 assert.deepEqual(session.getPhotos().slice(9),tail);
 session.cleanup();
 assert.deepEqual(session.getPhotos(),[]);
});

test('paid selection retry keeps the original insertion order after multiple failures and a removed successor',async()=>{
 const f=fixture(),fail=new Set(['b','d','e']);
 const session=createPropertyPhotoSession({...f.options,process:async source=>{
  if(fail.has(source.name))throw Error('failed image');
  return processed(source);
 }});
 await session.ready;
 await session.addFiles(Array.from({length:10},(_,i)=>file('free-'+i)));
 await assert.rejects(session.addPaidFiles(['a','b','c','d','e','f'].map(name=>file(name))),{code:'PHOTO_SELECTION_PARTIAL'});
 await session.remove(session.getPhotos().find(row=>row.name==='c').id);
 fail.delete('e');
 await assert.rejects(session.retrySelectionFailures(),{code:'PHOTO_SELECTION_PARTIAL'});
 fail.clear();
 await session.retrySelectionFailures();
 assert.deepEqual(session.getPhotos(10).map(p=>p.name),['a','b','d','e','f']);
 assert.equal((await session.validateForSave()).cost,5);
 session.cleanup();
});
