import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createPropertyPhotoDraftStore, PROPERTY_PHOTO_MAX_FILE_BYTES} from '../dist/property-photo-drafts.js';
import {createPropertyPhotoSession,prepareStoredPropertyPhotos} from '../dist/property-photo-editor.js';

// Transactional IndexedDB double: requests finish asynchronously, transactions
// serialize across independently opened connections, and aborted writes roll back.
function indexedDatabase() {
 const tables = new Map(), queue = []; let running = null, writeError = null;
 const schedule = () => { if (!running && queue.length) { running = queue.shift(); running.start(); } };
 const factory = {
  transactionModes: [],
  failWrite(error = Object.assign(new Error('disk full'), {name: 'QuotaExceededError'})) { writeError = error; },
  open() {
   const request = {};
   queueMicrotask(() => {
    request.result = {
     objectStoreNames: {contains: name => tables.has(name)},
     createObjectStore(name) { tables.set(name, new Map()); },
     close() {},
     transaction(names, mode) {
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
        catch (error) { request.error = error; tx.error = error; request.onerror?.(); tx.onerror?.(); tx.abort(); }
       });
       if (active) run(); else operations.push(run);
       return request;
      };
      const tx = {
       error: null,
       start() { active = true; copy = structuredClone(new Map(names.map(name => [name, tables.get(name)]))); operations.splice(0).forEach(run => run()); finish(); },
       objectStore(name) {
        return {
         get: key => operation(() => structuredClone(copy.get(name).get(key))),
         getAll: () => operation(() => structuredClone([...copy.get(name).values()])),
         put: value => operation(() => { if (writeError) { const error = writeError; writeError = null; throw error; } copy.get(name).set(value.scopeId, structuredClone(value)); return value.scopeId; }),
         delete: key => operation(() => copy.get(name).delete(key))
        };
       },
       abort() { if (ended) return; ended = true; queueMicrotask(() => { tx.onabort?.(); release(); }); }
      };
      queue.push(tx); queueMicrotask(schedule); return tx;
     }
    };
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
 const original=photo(1),bundle=await processed(original.file),total=original.file.size+bundle.variants.reduce((sum,value)=>sum+value.bytes,0),{store}=setup({maxBytes:total-1});await rejects(store.save('too-large',{photos:[{...original,processed:bundle}]}),'PHOTO_DRAFT_QUOTA');
 const {store:valid}=setup({maxBytes:total});const saved=await valid.save('fits',{photos:[{...original,processed:bundle}]});assert.equal(saved.photos[0].processed.variants.length,3);for(const mutate of [value=>value.variants[0].bytes++,value=>value.variants[0].sha256='bad',value=>value.variants[1].name=value.variants[0].name,value=>value.fingerprint={version:1,differenceHash:'0',averageHash:'0'}]){const changed=structuredClone(bundle);mutate(changed);await rejects(valid.save('invalid',{photos:[{...original,processed:changed}]}),'PHOTO_PROCESSED_INVALID');}
});
