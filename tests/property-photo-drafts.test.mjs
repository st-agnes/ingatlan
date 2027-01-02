import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createPropertyPhotoDraftStore, PROPERTY_PHOTO_MAX_FILE_BYTES, propertyPhotoDraftStorageDiagnostic} from '../dist/property-photo-drafts.js';
import {createPropertyPhotoSession,prepareStoredPropertyPhotos} from '../dist/property-photo-editor.js';

// Transactional IndexedDB double: requests finish asynchronously, transactions
// serialize across independently opened connections, and aborted writes roll back.
function indexedDatabase() {
 const tables = new Map(), keyPaths = new Map(), queue = []; let running = null, writeError = null, failedTable, requestErrorOnly = false, transactionErrors = [], openError = null, blocked = false;
 const tableKey = key => Array.isArray(key) ? JSON.stringify(key) : key;
 const namedError = name => Object.assign(new Error(), {name});
 const schedule = () => { if (!running && queue.length) { running = queue.shift(); running.start(); } };
 const factory = {
  transactionModes: [], opens: 0, closes: 0, payloadReads: 0, payloadWrites: 0, tables,
  failWrite(error = Object.assign(new Error('disk full'), {name: 'QuotaExceededError'}), options = {}) { writeError = error; failedTable = options.table; requestErrorOnly = options.requestErrorOnly === true; },
  failTransaction(...errors) { transactionErrors.push(...errors); },
  failOpen(error) { openError = error; },
  blockOpen() { blocked = true; },
  open() {
   factory.opens++;
   const request = {};
   queueMicrotask(() => {
    if (openError) { request.error = openError; openError = null; request.onerror?.({target: request}); return; }
    let closed = false;
    request.result = {
     objectStoreNames: {contains: name => tables.has(name)},
     createObjectStore(name, {keyPath}) { keyPaths.set(name, keyPath); tables.set(name, new Map()); },
     close() { closed = true; factory.closes++; },
     transaction(names, mode) {
      if (transactionErrors.length) throw transactionErrors.shift();
      if (closed) throw namedError('InvalidStateError');
      factory.transactionModes.push(mode);
      let active = false, ended = false, count = 0, timer, copy;
      const operations = [];
      const release = () => { clearTimeout(timer); running = null; schedule(); };
      const finish = () => {
       clearTimeout(timer);
       if (active && !ended && !count) timer = setTimeout(() => {
        if (ended || count) return;
        ended = true; if (mode === 'readwrite') for (const [name, rows] of copy) tables.set(name, rows);
        tx.oncomplete?.(); release();
       }, 0);
      };
      const operation = fn => {
       const request = {}; count++; clearTimeout(timer);
       const run = () => queueMicrotask(() => {
        if (ended) return;
        try { request.result = fn(); count--; request.onsuccess?.(); finish(); }
        catch (error) { request.error = error; tx.error = requestErrorOnly ? namedError('AbortError') : error; requestErrorOnly = false; request.onerror?.({target: request}); tx.onerror?.({target: request}); tx.abort(); }
       });
       if (active) run(); else operations.push(run);
       return request;
      };
      const tx = {
       error: null,
       start() { active = true; copy = structuredClone(new Map(names.map(name => [name, tables.get(name)]))); operations.splice(0).forEach(run => run()); finish(); },
       objectStore(name) {
        return {
         get: key => operation(() => {
          if (name === 'payloads') factory.payloadReads++;
          return structuredClone(copy.get(name).get(tableKey(key)));
         }),
         getAll: () => operation(() => structuredClone([...copy.get(name).values()])),
         put: value => operation(() => {
          if (writeError && (!failedTable || failedTable === name)) { const error = writeError; writeError = null; throw error; }
          if (name === 'payloads') factory.payloadWrites++;
          const path = keyPaths.get(name), key = Array.isArray(path) ? path.map(field => value[field]) : value[path];
          copy.get(name).set(tableKey(key), structuredClone(value)); return key;
         }),
         delete: key => operation(() => copy.get(name).delete(tableKey(key)))
        };
       },
       abort() { if (ended) return; ended = true; queueMicrotask(() => { tx.onabort?.(); release(); }); }
      };
      queue.push(tx); queueMicrotask(schedule); return tx;
     }
    };
    if (blocked) { blocked = false; request.onblocked?.(); }
    request.onupgradeneeded?.(); request.onsuccess?.();
   });
   return request;
  }
 };
 return factory;
}
const id = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const photo = (number, text = `original ${number}`) => ({id: id(number), file: new Blob([text], {type: 'image/jpeg'}), name: `photo-${number}.jpg`});
const remote = number => ({id: id(number), file: null, url: `https://photos.example/${number}.jpg`});
const processed=async source=>({version:1,sourceSha256:createHash('sha256').update(Buffer.from(await source.arrayBuffer())).digest('hex'),width:200,height:100,fingerprint:null,variants:await Promise.all([['gallery.webp','image/webp'],['thumb.webp','image/webp'],['preview.jpg','image/jpeg']].map(async([name,contentType])=>{const file=new Blob([source],{type:contentType});return{name,contentType,bytes:file.size,sha256:createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex'),file};}))});
const setup = options => { const indexedDB = indexedDatabase(); return {indexedDB, store: createPropertyPhotoDraftStore({indexedDB, ...options})}; };
const rejects = (promise, code) => assert.rejects(promise, error => error.code === code && !!error.message);

test('ordered originals survive reload and anonymous authentication without localStorage or uploads', async () => {
 const {indexedDB, store} = setup();
 const saved = await store.save('draft-a', {photos: [photo(2), photo(1)], photoCapacity: 20, consentedCapacity: 20, revision: 0});
 assert.equal(saved.revision, 1); await store.close();
 const reopened = createPropertyPhotoDraftStore({indexedDB});
 const loaded = await reopened.load('draft-a');
 assert.deepEqual(loaded.photos.map(row => row.id), [id(2), id(1)]); assert.equal(await loaded.photos[0].file.text(), 'original 2');
 const claimed = await reopened.load('draft-a', {ownerKey: 'owner-a'});
 assert.equal(claimed.ownerKey, 'owner-a'); assert.equal(claimed.photoCapacity, 20); assert.equal(claimed.basePhotoCapacity, 10); assert.equal(claimed.consentedCapacity, 20); assert.equal(claimed.revision, 2);
 assert.equal(await claimed.photos[1].file.text(), 'original 1');
});

test('verification handoff inspection returns metadata through a readonly transaction without claiming photos', async () => {
 const {indexedDB, store} = setup({now: () => 123});
 const staged = {...photo(1), url: 'https://photos.example/owner-a/large', previewUrl: 'https://photos.example/owner-a/preview', uploadedOwnerKey: 'owner-a'};
 const saved = await store.save('inspect-owned', {ownerKey: 'owner-a', photos: [staged, photo(2)], photoCapacity: 12, consentedCapacity: 12, consentedCredits: 2});
 const snapshot = await store.inspect('inspect-owned');
 assert.equal(indexedDB.transactionModes.at(-1), 'readonly');
 assert.deepEqual(snapshot, {scopeId: 'inspect-owned', ownerKey: 'owner-a', revision: 1, updatedAt: 123, photoIds: [id(1), id(2)], photoCapacity: 12, basePhotoCapacity: 10, consentedCapacity: 12, consentedCredits: 2});
 assert.doesNotMatch(JSON.stringify(snapshot), /https:|original|photo-1|previewUrl|uploadedOwnerKey|\"file\"/);
 assert.deepEqual(await store.load('inspect-owned', {ownerKey: 'owner-a'}), saved);
 const anonymous = await store.save('inspect-anonymous', {photos: [photo(3)]});
 assert.equal((await store.inspect('inspect-anonymous')).ownerKey, null);
 assert.deepEqual(await store.load('inspect-anonymous'), anonymous);
 assert.equal(await store.inspect('absent'), null);
 assert.equal(indexedDB.transactionModes.at(-1), 'readonly');
 await rejects(store.inspect('invalid scope'), 'PHOTO_DRAFT_INVALID');
});

test('verification photo snapshots detect sibling changes to order, consent, ownership and removal', async () => {
 let clock = 123;
 const {indexedDB, store} = setup({now: () => clock++});
 const other = createPropertyPhotoDraftStore({indexedDB, now: () => clock++});
 const saved = await store.save('inspect-tabs', {photos: [photo(1), photo(2)], photoCapacity: 12});
 const first = await store.inspect('inspect-tabs');
 const reordered = await other.save('inspect-tabs', {...saved, photos: [saved.photos[1], saved.photos[0]]});
 const second = await store.inspect('inspect-tabs');
 assert.notDeepEqual(second, first); assert.deepEqual(second.photoIds, [id(2), id(1)]);
 await other.save('inspect-tabs', {...reordered, consentedCapacity: 12, consentedCredits: 2});
 const approved = await store.inspect('inspect-tabs');
 assert.notDeepEqual(approved, second); assert.equal(approved.consentedCredits, 2);
 await other.load('inspect-tabs', {ownerKey: 'owner-a'});
 const owned = await store.inspect('inspect-tabs');
 assert.notDeepEqual(owned, approved); assert.equal(owned.ownerKey, 'owner-a');
 await other.clear('inspect-tabs', {ownerKey: 'owner-a', revision: owned.revision});
 assert.equal(await store.inspect('inspect-tabs'), null);
 await other.save('inspect-tabs', {photos: [photo(1), photo(2)], photoCapacity: 12});
 assert.notDeepEqual(await store.inspect('inspect-tabs'), first);
});

test('upload results are reusable only for their exact owner and always retain originals', async () => {
 const {store} = setup();
 const staged = {...photo(1), url: 'https://photos.example/large', previewUrl: 'https://photos.example/preview', thumbnailUrl: 'https://photos.example/thumb', width: 1200, height: 800, uploadedOwnerKey: 'owner-a'};
 await store.save('staged', {ownerKey: 'owner-a', photos: [staged]});
 const same = await store.load('staged', {ownerKey: 'owner-a'});
 assert.equal(same.photos[0].url, staged.url); assert.equal(same.photos[0].previewUrl, staged.previewUrl); assert.equal(await same.photos[0].file.text(), 'original 1');
 await rejects(store.load('staged', {ownerKey: 'owner-b'}), 'PHOTO_DRAFT_OWNER_MISMATCH');
 await rejects(store.load('staged'), 'PHOTO_DRAFT_OWNER_MISMATCH');
 await rejects(store.save('staged', {ownerKey: 'owner-b', photos: [photo(2)]}), 'PHOTO_DRAFT_OWNER_MISMATCH');
 assert.equal((await store.load('staged', {ownerKey: 'owner-a'})).photos[0].id, id(1));
 await store.save('anonymous', {photos: [staged]});
 const anonymous = await store.load('anonymous');
 for (const field of ['url', 'thumbnailUrl', 'previewUrl', 'uploadedOwnerKey']) assert.equal(Object.hasOwn(anonymous.photos[0], field), false);
 assert.equal(await anonymous.photos[0].file.text(), 'original 1');
});

test('the first authenticated tab claims an anonymous draft atomically', async () => {
 const {indexedDB, store} = setup(); await store.save('claim', {photos: [photo(1)]});
 const other = createPropertyPhotoDraftStore({indexedDB});
 const settled = await Promise.allSettled([store.load('claim', {ownerKey: 'owner-a'}), other.load('claim', {ownerKey: 'owner-b'})]);
 assert.equal(settled.filter(row => row.status === 'fulfilled').length, 1);
 assert.equal(settled.find(row => row.status === 'rejected').reason.code, 'PHOTO_DRAFT_OWNER_MISMATCH');
});

test('optimistic revisions reject stale tab writes without resurrecting removed photos', async () => {
 const {indexedDB, store} = setup(); await store.save('tabs', {photos: [photo(1), photo(2)]});
 const other = createPropertyPhotoDraftStore({indexedDB});
 const first = await store.load('tabs'), stale = await other.load('tabs');
 const next = await store.save('tabs', {...first, photos: [first.photos[1]]});
 assert.equal(next.revision, first.revision + 1);
 await rejects(other.save('tabs', {...stale, photos: [stale.photos[1], stale.photos[0]]}), 'PHOTO_DRAFT_CONFLICT');
 assert.deepEqual((await store.load('tabs')).photos.map(row => row.id), [id(2)]);
});

test('scope and global byte bounds fail visibly without evicting existing originals', async () => {
 const {store} = setup({maxBytes: 16});
 await store.save('first', {photos: [photo(1, '12345678')]});
 await store.save('second', {photos: [photo(2, 'abcdefgh')]});
 const explicitLimit = error => error.code === 'PHOTO_DRAFT_QUOTA' && /legfeljebb 16 bájt/.test(error.message) && /nem mentettük el/.test(error.message);
 await assert.rejects(store.save('first', {photos: [photo(1, '123456789')]}), explicitLimit);
 await assert.rejects(store.save('too-large', {photos: [photo(3, '12345678901234567')]}), explicitLimit);
 assert.equal(await (await store.load('first')).photos[0].file.text(), '12345678');
 assert.equal(await store.load('too-large'), null);
 await store.clear('second');
 await store.save('first', {photos: [photo(1, '1234567890123456')]});
 assert.equal(await (await store.load('first')).photos[0].file.text(), '1234567890123456', 'Explicit cleanup releases the matching usage entry');
});

test('IndexedDB write quota errors roll back blob data and accounting together', async () => {
 const {indexedDB, store} = setup({maxBytes: 30});
 await store.save('quota', {photos: [photo(1, 'old original')]});
 indexedDB.failWrite();
 await assert.rejects(store.save('quota', {photos: [photo(2, 'replacement')]}), error => error.code === 'PHOTO_DRAFT_QUOTA' && /Nincs elég szabad tárhely/.test(error.message) && !/legfeljebb 30 bájt/.test(error.message));
 assert.equal(await (await store.load('quota')).photos[0].file.text(), 'old original');
 await store.save('another', {photos: [photo(3, 'still available')]});
});

test('explicit clear removes only its scoped originals and survives repeated cleanup', async () => {
 const {store} = setup();
 await store.save('kept', {photos: [photo(1)]}); await store.save('removed', {photos: [photo(2)]});
 await store.clear('removed'); await store.clear('removed');
 assert.equal(await store.load('removed'), null); assert.equal(await (await store.load('kept')).photos[0].file.text(), 'original 1');
});

test('save completion cleanup cannot erase a newer tab snapshot or another account draft', async () => {
 const {store} = setup();
 const first = await store.save('commit', {ownerKey: 'owner-a', photos: [photo(1)]});
 const latest = await store.save('commit', {...first, photos: [photo(1), photo(2)]});
 await rejects(store.clear('commit', {ownerKey: 'owner-a', revision: first.revision}), 'PHOTO_DRAFT_CONFLICT');
 await rejects(store.clear('commit', {ownerKey: 'owner-b', revision: latest.revision}), 'PHOTO_DRAFT_OWNER_MISMATCH');
 assert.equal((await store.load('commit', {ownerKey: 'owner-a'})).photos.length, 2);
 await store.clear('commit', {ownerKey: 'owner-a', revision: latest.revision});
 await store.clear('commit', {ownerKey: 'owner-a', revision: latest.revision});
 assert.equal(await store.load('commit', {ownerKey: 'owner-a'}), null);
});

test('remote images consume no original byte allowance and unsafe temporary URLs are not persisted', async () => {
 const {store} = setup({maxBytes: 1});
 await store.save('remote', {ownerKey: 'owner-a', photos: [remote(1), remote(2)]});
 assert.equal((await store.load('remote', {ownerKey: 'owner-a'})).photos.length, 2);
 await rejects(store.save('unsafe', {photos: [{...remote(1), url: 'blob:temporary'}]}), 'PHOTO_DRAFT_INVALID');
 await rejects(store.save('unsafe', {photos: [{...remote(1), url: 'javascript:alert(1)'}]}), 'PHOTO_DRAFT_INVALID');
});

test('validation rejects duplicate upload identities, unsupported blobs, excess photos and blanket consent', async () => {
 const {store} = setup();
 await rejects(store.save('duplicate', {photos: [photo(1), photo(1)]}), 'PHOTO_DRAFT_INVALID');
 await rejects(store.save('invalid-id', {photos: [{...photo(1), id: 'plain-file-name'}]}), 'PHOTO_DRAFT_INVALID');
 await rejects(store.save('mime', {photos: [{...photo(1), file: new Blob(['gif'], {type: 'image/gif'})}]}), 'PHOTO_DRAFT_FILE');
 await rejects(store.save('oversize', {photos: [{...photo(1), file: new Blob([new Uint8Array(PROPERTY_PHOTO_MAX_FILE_BYTES + 1)], {type: 'image/jpeg'})}]}), 'PHOTO_DRAFT_FILE');
 await rejects(store.save('count', {photos: Array.from({length: 111}, (_, index) => remote(index))}), 'PHOTO_DRAFT_LIMIT');
 await rejects(store.save('capacity', {photos: [], photoCapacity: 111}), 'PHOTO_DRAFT_INVALID');
 const one = await store.save('one-paid', {photos: [], photoCapacity: 11}); assert.equal(one.photoCapacity, 11);
 await rejects(store.save('consent', {photos: [], photoCapacity: 20, consentedCapacity: true}), 'PHOTO_DRAFT_INVALID');
 await rejects(store.save('consent', {photos: [], photoCapacity: 20, consentedCapacity: 21}), 'PHOTO_DRAFT_INVALID');
 await rejects(store.save('base', {photos: [], photoCapacity: 20, basePhotoCapacity: 21}), 'PHOTO_DRAFT_INVALID');
 const paid = await store.save('paid', {photos: [], photoCapacity: 22, basePhotoCapacity: 20, consentedCapacity: 22});
 assert.equal(paid.basePhotoCapacity, 20); assert.equal(paid.photoCapacity, 22); assert.equal(paid.consentedCapacity, 22);
 const empty = await store.save('empty', {photos: []}); assert.deepEqual(empty.photos, []); assert.equal(empty.consentedCapacity, null);
});

test('unavailable browser storage fails explicitly instead of pretending files are saved', async () => {
 const store = createPropertyPhotoDraftStore({indexedDB: null});
 await rejects(store.save('unavailable', {photos: [photo(1)]}), 'PHOTO_DRAFT_STORAGE');
});

test('paid slot expiry and immutable renewal identity survive IndexedDB reload with their image', async () => {
 const {indexedDB,store}=setup(),slot={id:id(70),url:'https://photos.example/70.jpg',expiresAt:'2026-07-14T12:00:00Z',expired:true,isFree:false};
 await store.save('expired',{ownerKey:'owner-a',photos:[{...remote(70),slotId:slot.id,expiresAt:slot.expiresAt,expired:true,renewalRequestId:id(71)}],photoSlots:[slot]});await store.close();
 const reloaded=await createPropertyPhotoDraftStore({indexedDB}).load('expired',{ownerKey:'owner-a'});
 assert.equal(reloaded.photos[0].slotId,slot.id);assert.equal(reloaded.photos[0].renewalRequestId,id(71));assert.equal(reloaded.photos[0].expired,true);assert.equal(reloaded.photos[0].expiresAt,'2026-07-14T12:00:00.000Z');assert.deepEqual(reloaded.photoSlots,[{...slot,expiresAt:'2026-07-14T12:00:00.000Z'}]);
});


test('an uncommitted onboarding draft can recover anonymously and upload every original to the newly authenticated account', async () => {
 const {store}=setup(),uploads=[],objectUrls={createObjectURL:photo=>'blob:local-'+photo.size,revokeObjectURL(){}};
 const staged={...photo(1),url:'https://photos.example/owner-a/1',previewUrl:'https://photos.example/owner-a/preview',thumbnailUrl:'https://photos.example/owner-a/thumb',uploadedOwnerKey:'owner-a'};
 const old=await store.save('onboarding-handoff',{ownerKey:'owner-a',photos:[photo(2),staged]});
 const anonymous=createPropertyPhotoSession({scopeId:'onboarding-handoff',store,allowOwnerChange:true,objectUrls,upload:async()=>{throw new Error('Anonymous recovery must never upload');}});
 await anonymous.ready;
 assert.deepEqual(anonymous.getPhotos().map(row=>row.id),[id(2),id(1)]);assert.deepEqual(anonymous.getStoredImages(),[]);
 await assert.rejects(anonymous.prepareForSave(),error=>error.code==='PHOTO_AUTH_REQUIRED');anonymous.cleanup();
 const recovered=await store.load('onboarding-handoff');assert.equal(recovered.ownerKey,null);assert.equal(await recovered.photos[1].file.text(),'original 1');
 const options={scopeId:'onboarding-handoff',propertyId:'created-property',process:processed,store,allowOwnerChange:true,ownerKey:'owner-b',objectUrls,upload:async(bundle,request)=>{uploads.push({id:request.requestId,bytes:await bundle.variants[0].file.text()});return {url:'https://photos.example/owner-b/'+request.requestId};}};
 await assert.rejects(prepareStoredPropertyPhotos('onboarding-handoff',options),error=>error.code==='PHOTO_PAYMENT_REQUIRED');assert.equal(uploads.length,0);
 const prepared=await prepareStoredPropertyPhotos('onboarding-handoff',{...options,basePhotoCapacity:10,photoSlots:[]});
 assert.deepEqual(uploads,[{id:id(2),bytes:'original 2'},{id:id(1),bytes:'original 1'}]);
 assert.deepEqual(prepared.images,[id(2),id(1)].map(value=>'https://photos.example/owner-b/'+value));
 assert.ok((await store.load('onboarding-handoff',{ownerKey:'owner-b'})).photos.every(row=>row.uploadedOwnerKey==='owner-b'));
 await rejects(store.save('onboarding-handoff',{...old,photos:[photo(1)]}),'PHOTO_DRAFT_OWNER_MISMATCH');
});

test('explicit onboarding handoff discards account-scoped slot metadata and preserves only approved per-image purchases', async () => {
 const {store}=setup(),slot={id:id(200),url:'https://photos.example/owner-a/paid',expiresAt:'2026-07-14T12:00:00Z',expired:true,isFree:false};
 const photos=Array.from({length:12},(_,index)=>({...photo(index+1),url:slot.url,thumbnailUrl:slot.url,previewUrl:slot.url,uploadedOwnerKey:'owner-a',slotId:slot.id,expiresAt:slot.expiresAt,expired:true,renewalRequestId:id(201)}));
 const original=await store.save('onboarding-paid',{ownerKey:'owner-a',photos,photoSlots:[slot],photoCapacity:14,basePhotoCapacity:12,consentedCapacity:14,consentedCredits:4});
 const next=await store.load('onboarding-paid',{ownerKey:'owner-b',allowOwnerChange:true});
 assert.equal(next.revision,original.revision+1);assert.equal(next.ownerKey,'owner-b');assert.equal(next.basePhotoCapacity,10);assert.equal(next.photoCapacity,12);assert.equal(next.photoSlots,null);assert.equal(next.consentedCapacity,12);assert.equal(next.consentedCredits,2);
 assert.deepEqual(next.photos.map(row=>row.id),photos.map(row=>row.id));
 for(const row of next.photos){assert.ok(row.file instanceof Blob);for(const field of ['url','thumbnailUrl','previewUrl','uploadedOwnerKey','slotId','expiresAt','expired','renewalRequestId'])assert.equal(Object.hasOwn(row,field),false,field);}
 await rejects(store.clear('onboarding-paid',{ownerKey:'owner-a',revision:original.revision}),'PHOTO_DRAFT_OWNER_MISMATCH');
});

test('onboarding handoff never transfers remote-only property images and leaves an unusable source intact', async () => {
 const {store}=setup(),original=await store.save('owned-property',{ownerKey:'owner-a',photos:[photo(1),remote(2)]});
 await rejects(store.load('owned-property',{ownerKey:'owner-b',allowOwnerChange:true}),'PHOTO_DRAFT_OWNER_MISMATCH');
 await rejects(store.load('owned-property',{allowOwnerChange:true}),'PHOTO_DRAFT_OWNER_MISMATCH');
 const retained=await store.load('owned-property',{ownerKey:'owner-a'});assert.equal(retained.revision,original.revision);assert.equal(retained.photos[1].url,remote(2).url);assert.equal(await retained.photos[0].file.text(),'original 1');
});


test('processed variants and original UUID are durable across reload and owner changes drop reservations only',async()=>{
 const {indexedDB,store}=setup(),original=photo(1),bundle=await processed(original.file),context={ownerKey:'owner-a',propertyId:'property-a',retainedImages:['https://photos.example/old.webp']},reservation={id:id(2),propertyId:'property-a',expiresAt:'2099-01-01T00:00:00Z'};
 await store.save('processed',{ownerKey:'owner-a',photos:[{...original,processed:bundle,uploadContext:context,reservation,url:'https://photos.example/staged.webp',uploadedOwnerKey:'owner-a'}]});await store.close();
 const reloaded=createPropertyPhotoDraftStore({indexedDB}),kept=await reloaded.load('processed',{ownerKey:'owner-a'});assert.equal(kept.photos[0].id,original.id);assert.equal(await kept.photos[0].file.text(),'original 1');assert.deepEqual(kept.photos[0].uploadContext,context);assert.equal(kept.photos[0].reservation.id,reservation.id);assert.deepEqual(kept.photos[0].processed.variants.map(value=>value.sha256),bundle.variants.map(value=>value.sha256));
 const moved=await reloaded.load('processed',{ownerKey:'owner-b',allowOwnerChange:true});assert.equal(moved.photos[0].url,undefined);assert.equal(moved.photos[0].reservation,undefined);assert.equal(moved.photos[0].uploadContext,undefined);assert.equal(await moved.photos[0].processed.variants[0].file.text(),'original 1');assert.equal(moved.photos[0].processed.sourceSha256,bundle.sourceSha256);
});

test('draft quota includes every processed blob and malformed bundles never persist',async()=>{
 const original=photo(1),bundle=await processed(original.file),total=bundle.variants.reduce((sum,value)=>sum+value.bytes,0),{store}=setup({maxBytes:total-1});await rejects(store.save('too-large',{photos:[{...original,processed:bundle}]}),'PHOTO_DRAFT_QUOTA');
 const {store:valid}=setup({maxBytes:total});const saved=await valid.save('fits',{photos:[{...original,processed:bundle}]});assert.equal(saved.photos[0].processed.variants.length,3);for(const mutate of [value=>value.variants[0].bytes++,value=>value.variants[0].sha256='bad',value=>value.variants[1].name=value.variants[0].name,value=>value.fingerprint={version:1,differenceHash:'0',averageHash:'0'}]){const changed=structuredClone(bundle);mutate(changed);await rejects(valid.save('invalid',{photos:[{...original,processed:changed}]}),'PHOTO_PROCESSED_INVALID');}
});

test('ten prepared photos persist only canonical sanitized blobs and never read expired source Files', async () => {
 const {indexedDB,store}=setup({maxBytes:330});let sourceReads=0;
 const photos=Array.from({length:10},(_,index)=>{
  const source=new File(['a'.repeat(1000)],`source-${index}.jpg`,{type:'image/jpeg'});
  source.arrayBuffer=async()=>{sourceReads++;throw new DOMException('private source pathname','NotReadableError');};
  const variants=[['gallery.webp','image/webp',20],['thumb.webp','image/webp',5],['preview.jpg','image/jpeg',8]].map(([name,contentType,bytes])=>{
   const file=new Blob(['x'.repeat(bytes)],{type:contentType});return{name,contentType,bytes,sha256:createHash('sha256').update('x'.repeat(bytes)).digest('hex'),file};
  });
  return{id:id(index+1),file:source,name:`photo-${index}.jpg`,processed:{version:1,sourceSha256:'a'.repeat(64),width:200,height:100,fingerprint:null,variants}};
 });
 const saved=await store.save('ten-prepared',{photos,revision:0});assert.equal(saved.photos.length,10);assert.equal(sourceReads,0);assert.equal(saved.revision,1);
 for(const row of saved.photos){const gallery=row.processed.variants.find(v=>v.name==='gallery.webp');assert.equal(row.file,gallery.file);assert.equal(row.type,'image/webp');assert.equal(row.size,20);assert.equal(row.processed.sourceSha256,'a'.repeat(64));}
 await store.close();const reloaded=await createPropertyPhotoDraftStore({indexedDB,maxBytes:330}).load('ten-prepared');
 assert.equal(reloaded.photos.length,10);assert.deepEqual(reloaded.photos.map(row=>row.id),photos.map(row=>row.id));
 assert.ok(reloaded.photos.every(row=>row.file===row.processed.variants.find(v=>v.name==='gallery.webp').file));
 await rejects(store.save('over-global-limit',{photos:[remote(11),photo(12,'x')]}),'PHOTO_DRAFT_QUOTA');
});

test('raw legacy Files become exact owned byte snapshots outside IndexedDB without changing receipts', async () => {
 const {store}=setup();let reads=0;
 const file=new File(['unchanged source bytes'],'original.jpg',{type:'image/jpeg'}),read=file.arrayBuffer.bind(file);
 file.arrayBuffer=async()=>{reads++;return read();};
 const saved=await store.save('legacy-file',{ownerKey:'owner-a',photos:[{id:id(1),file,name:'original.jpg',url:'https://photos.example/acknowledged.webp',uploadedOwnerKey:'owner-a'}]});
 assert.equal(reads,1);assert.equal(saved.photos[0].file instanceof File,false);assert.equal(await saved.photos[0].file.text(),'unchanged source bytes');assert.equal(saved.photos[0].id,id(1));assert.equal(saved.photos[0].name,'original.jpg');assert.equal(saved.photos[0].uploadedOwnerKey,'owner-a');assert.equal(saved.photos[0].url,'https://photos.example/acknowledged.webp');
 await store.save('legacy-file',{...saved});assert.equal(reads,1,'Owned Blob snapshots are not copied again on metadata writes');
});

test('unreadable legacy Files fail before a transaction and retain the prior revision', async () => {
 const {indexedDB,store}=setup(),previous=await store.save('unreadable',{photos:[photo(1)]}),count=indexedDB.transactionModes.length;
 const file=new File(['missing'],'removed.jpg',{type:'image/jpeg'});file.arrayBuffer=async()=>{throw new DOMException('private filename@example.test','NotReadableError');};
 await assert.rejects(store.save('unreadable',{photos:[{id:id(2),file}],revision:previous.revision}),reason=>{
  assert.equal(reason.code,'PHOTO_DRAFT_STORAGE');assert.equal(reason.causeName,'NotReadableError');assert.equal(reason.storageCategory,'unreadable');assert.doesNotMatch(reason.message,/filename|example|OCR/);return true;
 });
 assert.equal(indexedDB.transactionModes.length,count);const kept=await store.load('unreadable');assert.equal(kept.revision,previous.revision);assert.equal(kept.photos[0].id,id(1));
});

test('request-target IndexedDB failures retain the real cause and atomically roll back both stores', async () => {
 const {indexedDB,store}=setup({maxBytes:15}),previous=await store.save('request-error',{photos:[photo(1,'old')]}),opens=indexedDB.opens,count=indexedDB.transactionModes.length;
 indexedDB.failWrite(new DOMException('private byte contents','UnknownError'),{requestErrorOnly:true});
 await assert.rejects(store.save('request-error',{photos:[photo(2,'replacement')],revision:previous.revision}),reason=>{
  assert.equal(reason.code,'PHOTO_DRAFT_STORAGE');assert.equal(reason.causeName,'UnknownError');assert.deepEqual(propertyPhotoDraftStorageDiagnostic(reason),{causeName:'UnknownError',category:'unknown'});assert.doesNotMatch(reason.message,/private byte contents/);return true;
 });
 assert.equal(indexedDB.opens,opens);assert.equal(indexedDB.transactionModes.length,count+1,'An aborted write is never silently replayed');
 const kept=await store.load('request-error');assert.equal(kept.revision,previous.revision);assert.equal(await kept.photos[0].file.text(),'old');
 await store.save('other-after-abort',{photos:[photo(3,'remaining12!')]});
});

test('only an InvalidStateError before transaction creation reopens once and rechecks revisions', async () => {
 const {indexedDB,store}=setup(),first=await store.save('reopen',{photos:[photo(1)]}),other=createPropertyPhotoDraftStore({indexedDB});
 const latest=await other.save('reopen',{...first,photos:[photo(2)]});let opens=indexedDB.opens;
 indexedDB.failTransaction(new DOMException('connection closed','InvalidStateError'));
 await rejects(store.save('reopen',{...first,photos:[photo(3)]}),'PHOTO_DRAFT_CONFLICT');assert.equal(indexedDB.opens,opens+1);assert.equal((await store.load('reopen')).photos[0].id,id(2));
 indexedDB.failTransaction(new DOMException('connection closed','InvalidStateError'));
 const saved=await store.save('reopen',{...latest,photos:[photo(4)]});assert.equal(saved.revision,latest.revision+1);
 opens=indexedDB.opens;indexedDB.failTransaction(new DOMException('closed','InvalidStateError'),new DOMException('still closed','InvalidStateError'));
 await assert.rejects(store.save('reopen',{...saved}),reason=>reason.code==='PHOTO_DRAFT_STORAGE'&&reason.causeName==='InvalidStateError');assert.equal(indexedDB.opens,opens+1,'One failed reopen cannot create an unbounded retry loop');
});

test('quota, clone and abort failures are not retried and diagnostics contain names only', async () => {
 for(const name of ['QuotaExceededError','DataCloneError','AbortError']){
  const {indexedDB,store}=setup();await store.save('not-replayed',{photos:[photo(1)]});const opens=indexedDB.opens,count=indexedDB.transactionModes.length;
  indexedDB.failWrite(new DOMException('private photo contents',name),{requestErrorOnly:true});
  await assert.rejects(store.save('not-replayed',{photos:[photo(2)]}),reason=>reason.causeName===name);
  assert.equal(indexedDB.opens,opens);assert.equal(indexedDB.transactionModes.length,count+1);assert.equal((await store.load('not-replayed')).photos[0].id,id(1));
 }
 assert.deepEqual(propertyPhotoDraftStorageDiagnostic({name:'contact@example.test',message:'private'}),{causeName:'UnknownError',category:'unknown'});
 const {indexedDB,store}=setup();indexedDB.failOpen(new DOMException('private backend details','SecurityError'));
 await assert.rejects(store.save('open-error',{photos:[photo(1)]}),reason=>reason.causeName==='SecurityError'&&reason.storageCategory==='unavailable');
 await store.save('open-error',{photos:[photo(1)]});assert.equal(indexedDB.opens,2,'A later explicit attempt can reopen after an open failure');
 const blocked=setup();blocked.indexedDB.blockOpen();await assert.rejects(blocked.store.save('blocked',{photos:[photo(1)]}),reason=>reason.causeName==='BlockedError'&&reason.storageCategory==='unavailable');assert.equal(blocked.indexedDB.closes,1,'A late blocked-open success releases its unused connection');
});

test('compacted prepared bytes still enforce aggregate quota across concurrent connections', async () => {
 const indexedDB=indexedDatabase(),first=createPropertyPhotoDraftStore({indexedDB,maxBytes:40}),second=createPropertyPhotoDraftStore({indexedDB,maxBytes:40});
 const source=photo(1,'12345678'),bundle=await processed(source.file);
 const settled=await Promise.allSettled([first.save('parallel-first',{photos:[{...source,processed:bundle}]}),second.save('parallel-second',{photos:[{...source,id:id(2),processed:bundle}]})]);
 assert.equal(settled.filter(row=>row.status==='fulfilled').length,1);assert.equal(settled.find(row=>row.status==='rejected').reason.code,'PHOTO_DRAFT_QUOTA');
});

test('110 incremental saves write 110 payloads, with no rereads for order, inspection or upload receipts', async () => {
 const {indexedDB, store} = setup();
 let draft = {revision: 0, photos: [], photoCapacity: 110};
 for (let n = 1; n <= 110; n++) {
  const next = photo(n);
  next.processed = await processed(next.file);
  draft = await store.save('batch', {...draft, photos: [...draft.photos, next]});
 }
 const manifest = indexedDB.tables.get('drafts').get('batch');
 assert.equal(manifest.photos.length, 110);
 assert.ok(manifest.photos.every(item => !item.file && item.processed.variants.every(variant => !variant.file)));
 assert.equal(indexedDB.tables.get('payloads').size, 110);
 for (const row of indexedDB.tables.get('payloads').values()) assert.equal(row.files.length, 3, 'No fourth copy of the gallery');
 await store.save('batch', {...draft, photos: draft.photos.slice().reverse()});
 assert.equal((await store.inspect('batch')).photoIds[0], id(110));
 assert.equal(indexedDB.payloadWrites, 110);
 assert.equal(indexedDB.payloadReads, 0);
 await store.close();
 const reopened = createPropertyPhotoDraftStore({indexedDB});
 const owned = await reopened.load('batch', {ownerKey: 'owner-a'});
 assert.equal(indexedDB.payloadReads, 110);
 assert.deepEqual(owned.photos.map(row => row.id), draft.photos.map(row => row.id).reverse());
 assert.equal(await owned.photos[0].file.text(), 'original 110');
 owned.photos[0].uploadedOwnerKey = 'owner-a';
 owned.photos[0].url = 'https://photos.example/110/receipt';
 await reopened.save('batch', owned);
 assert.equal(indexedDB.payloadReads, 110);
 assert.equal(indexedDB.payloadWrites, 110);
 assert.equal((await reopened.load('batch', {ownerKey: 'owner-a'})).photos[0].url, owned.photos[0].url);
});

test('same-ID replacements, removals and cleanup are scoped and atomic with a draft write', async () => {
 const {indexedDB, store} = setup();
 const saved = await store.save('one', {photos: [photo(1, 'old'), photo(2)]});
 await store.save('two', {photos: [photo(1, 'other')]});
 const next = {...saved, photos: [photo(1, 'new'), remote(2)]};
 indexedDB.failWrite(undefined, {table: 'drafts'});
 await rejects(store.save('one', next), 'PHOTO_DRAFT_QUOTA');
 const kept = await store.load('one');
 assert.equal(kept.revision, saved.revision);
 assert.equal(await kept.photos[0].file.text(), 'old');
 assert.equal(await kept.photos[1].file.text(), 'original 2');
 await store.save('one', next);
 assert.equal(indexedDB.tables.get('payloads').size, 2);
 const changed = await store.load('one');
 assert.equal(await changed.photos[0].file.text(), 'new');
 assert.equal(changed.photos[1].file, null);
 await store.clear('one');
 assert.equal(indexedDB.tables.get('payloads').size, 1);
 assert.equal(await (await store.load('two')).photos[0].file.text(), 'other');
});

test('v1 inline photos load before migration and survive a failed first split write', async () => {
 const {indexedDB, store} = setup();
 await store.inspect('init');
 const original = photo(1);
 const bundle = await processed(original.file);
 const legacy = {scopeId: 'legacy', ownerKey: null, photos: [{...original, processed: bundle}], photoCapacity: 10, revision: 7};
 indexedDB.tables.get('drafts').set('legacy', legacy);
 indexedDB.tables.get('usage').set('legacy', {scopeId: 'legacy', bytes: original.file.size * 3});
 const before = await store.load('legacy');
 assert.equal(before.revision, 7);
 assert.equal(await before.photos[0].file.text(), 'original 1');
 assert.equal(indexedDB.payloadWrites, 0);
 indexedDB.failWrite(undefined, {table: 'usage'});
 await rejects(store.save('legacy', before), 'PHOTO_DRAFT_QUOTA');
 assert.equal(indexedDB.tables.get('payloads').size, 0);
 assert.equal((await store.load('legacy')).revision, 7);
 const claimed = await store.load('legacy', {ownerKey: 'owner-a'});
 assert.equal(claimed.revision, 8);
 assert.equal(indexedDB.tables.get('payloads').size, 1);
 assert.equal(indexedDB.tables.get('drafts').get('legacy').photos[0].file, undefined);
 const restored = await store.load('legacy', {ownerKey: 'owner-a'});
 assert.equal(restored.photos[0].file, restored.photos[0].processed.variants[0].file);
 assert.equal(await restored.photos[0].file.text(), 'original 1');
 indexedDB.tables.get('payloads').clear();
 await rejects(store.load('legacy', {ownerKey: 'owner-a'}), 'PHOTO_DRAFT_INVALID');
});

test('large processed bundles switch to committed Blob handles without rewriting on metadata edits', async () => {
 const {indexedDB,store}=setup(),source=photo(1,'x'.repeat(70000)),bundle=await processed(source.file);
 // Exercise noncanonical order: the gallery must still be the local file.
 bundle.variants.reverse();
 const saved=await store.save('large',{photos:[{...source,processed:bundle}]});
 const item=saved.photos[0];
 assert.equal(indexedDB.payloadReads,1);
 assert.equal(item.file,item.processed.variants[2].file);
 for(const [index,v] of item.processed.variants.entries()){
  assert.notEqual(v.file,bundle.variants[index].file);
  assert.equal(await v.file.text(),'x'.repeat(70000));
 }
 const updated=await store.save('large',{...saved,ownerKey:'owner-a'});
 assert.equal(indexedDB.payloadReads,1);
 assert.equal(indexedDB.payloadWrites,1);
 assert.equal(updated.photos[0].file,item.file);
});

test('a failed optional read after a committed large write preserves the saved revision and original handles',async()=>{
 const {indexedDB,store}=setup(),source=photo(1,'x'.repeat(70000)),bundle=await processed(source.file);
 const open=indexedDB.open;
 indexedDB.open=(...args)=>{
  const request=open(...args);
  queueMicrotask(()=>{
   const db=request.result,transaction=db.transaction;
   db.transaction=(names,mode)=>{
    if(mode==='readonly')throw new DOMException('unavailable','UnknownError');
    return transaction(names,mode);
   };
  });
  return request;
 };
 const saved=await store.save('busy',{photos:[{...source,processed:bundle}]});
 assert.equal(saved.revision,1);
 assert.equal(saved.photos[0].file,bundle.variants[0].file);
 assert.equal((await store.load('busy')).revision,1);
 assert.equal(indexedDB.payloadWrites,1);
});

test('a concurrent same-ID replacement cannot supply bytes to the first write during handle refresh',async()=>{
 const {indexedDB,store}=setup(),other=createPropertyPhotoDraftStore({indexedDB});
 const first=photo(1,'a'.repeat(70000)),second=photo(1,'b'.repeat(70000));
 first.processed=await processed(first.file);
 second.processed=await processed(second.file);
 const [one,two]=await Promise.all([
  store.save('race',{revision:0,photos:[first]}),
  other.save('race',{revision:1,photos:[second]})
 ]);
 assert.equal(one.revision,1);
 assert.equal(two.revision,2);
 assert.equal(await one.photos[0].file.text(),'a'.repeat(70000));
 assert.equal(await two.photos[0].file.text(),'b'.repeat(70000));
 assert.equal(await (await store.load('race')).photos[0].file.text(),'b'.repeat(70000));
 await rejects(store.save('race',one),'PHOTO_DRAFT_CONFLICT');
});
