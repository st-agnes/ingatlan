/** Local photo bytes live in IndexedDB, never in the JSON onboarding draft. */
export const PROPERTY_PHOTO_MAX_FILE_BYTES = 15 * 1024 * 1024;
export const PROPERTY_PHOTO_MAX_DRAFT_BYTES = 256 * 1024 * 1024;
export const PROPERTY_PHOTO_MAX_COUNT = 110;
const DATABASE = 'otthonra.property-photo-drafts.v1';
const RECORDS = 'drafts', USAGE = 'usage', PAYLOADS = 'payloads';
// Skip an extra transaction for small bundles. Even 110 of these total <14 MiB.
const DISK_HANDLE_THRESHOLD = 128 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const URL_FIELDS = ['url', 'thumbnailUrl', 'previewUrl'];
const VARIANTS = {'gallery.webp': 'image/webp', 'thumb.webp': 'image/webp', 'preview.jpg': 'image/jpeg'};
const SHA256 = /^[a-f0-9]{64}$/;

/** Validate the immutable client result at both persistence and API boundaries. */
export function normalizeProcessedPropertyPhoto(value) {
 if (!value || value.version !== 1 || !SHA256.test(value.sourceSha256) || !Number.isInteger(value.width) || !Number.isInteger(value.height) || value.width < 1 || value.height < 1 || Math.max(value.width, value.height) > 1920 || !Array.isArray(value.variants) || value.variants.length !== 3) throw failure('PHOTO_PROCESSED_INVALID', 'A fénykép előkészített adatai érvénytelenek. Válaszd ki újra a képet.');
 const fingerprint = value.fingerprint;
 if (fingerprint !== null && (!fingerprint || fingerprint.version !== 1 || !/^[a-f0-9]{16}$/.test(fingerprint.differenceHash) || !/^[a-f0-9]{16}$/.test(fingerprint.averageHash))) throw failure('PHOTO_PROCESSED_INVALID', 'A fénykép előkészített adatai érvénytelenek.');
 const seen = new Set(), variants = value.variants.map(variant => {
  if (!variant || seen.has(variant.name) || VARIANTS[variant.name] !== variant.contentType || !SHA256.test(variant.sha256) || !Number.isSafeInteger(variant.bytes) || variant.bytes < 1 || variant.bytes > PROPERTY_PHOTO_MAX_FILE_BYTES || !isBlob(variant.file) || variant.file.size !== variant.bytes || variant.file.type !== variant.contentType) throw failure('PHOTO_PROCESSED_INVALID', 'A fénykép előkészített változata érvénytelen.');
  seen.add(variant.name); return {name: variant.name, contentType: variant.contentType, bytes: variant.bytes, sha256: variant.sha256, file: variant.file};
 });
 if (variants.reduce((total, variant) => total + variant.bytes, 0) > 20 * 1024 * 1024) throw failure('PHOTO_PROCESSED_INVALID', 'A fénykép előkészített változatai túl nagyok.');
 return {version: 1, sourceSha256: value.sourceSha256, width: value.width, height: value.height, fingerprint: fingerprint === null ? null : {version: 1, differenceHash: fingerprint.differenceHash, averageHash: fingerprint.averageHash}, variants};
}

export class PropertyPhotoDraftError extends Error {
 constructor(code, message, cause) { super(message, {cause}); this.name = 'PropertyPhotoDraftError'; this.code = code; }
}
const failure = (code, message, cause) => new PropertyPhotoDraftError(code, message, cause);
/** Safe diagnostics contain error names/categories only, never provider messages or photo metadata. */
export function propertyPhotoDraftStorageDiagnostic(error) {
 const names = new Set(['QuotaExceededError', 'NotReadableError', 'InvalidStateError', 'AbortError', 'UnknownError', 'SecurityError', 'NotSupportedError', 'NotFoundError', 'VersionError', 'DataCloneError', 'DataError', 'ConstraintError', 'TransactionInactiveError', 'TypeError', 'BlockedError', 'Error']);
 let cause = error;
 for (let depth = 0; depth < 4 && cause; depth++, cause = cause.cause) {
  const causeName = names.has(cause.causeName) ? cause.causeName : names.has(cause.name) ? cause.name : null;
  if (!causeName || causeName === 'PropertyPhotoDraftError') continue;
  const category = causeName === 'QuotaExceededError' ? 'quota' : causeName === 'NotReadableError' ? 'unreadable'
   : ['InvalidStateError', 'SecurityError', 'NotSupportedError', 'NotFoundError', 'VersionError', 'BlockedError'].includes(causeName) ? 'unavailable'
   : ['DataCloneError', 'DataError', 'ConstraintError', 'TypeError'].includes(causeName) ? 'data'
   : ['AbortError', 'TransactionInactiveError'].includes(causeName) ? 'transaction' : 'unknown';
  return {causeName, category};
 }
 return {causeName: 'UnknownError', category: error?.code === 'PHOTO_DRAFT_QUOTA' ? 'quota' : 'unknown'};
}
function storageFailure(error) {
 if (error instanceof PropertyPhotoDraftError) return error;
 const diagnostic = propertyPhotoDraftStorageDiagnostic(error);
 const message = diagnostic.category === 'unreadable' ? 'A böngésző már nem tudja olvasni a kiválasztott fényképet. Válaszd ki újra a képet. A módosításokat nem mentettük el.'
  : diagnostic.category === 'unavailable' ? 'A böngésző helyi fényképtára most nem érhető el. Zárd be a webhely régebbi lapjait, majd próbáld újra. A módosításokat nem mentettük el.'
  : 'A fényképeket most nem tudjuk megőrizni ebben a böngészőben. A módosításokat nem mentettük el; próbáld újra.';
 const result = diagnostic.category === 'quota'
  ? failure('PHOTO_DRAFT_QUOTA', 'Nincs elég szabad tárhely a fényképek megőrzéséhez. Törölj néhány képet vagy korábbi piszkozatot, majd próbáld újra. A módosításokat nem mentettük el.', error)
  : failure('PHOTO_DRAFT_STORAGE', message, error);
 result.causeName = diagnostic.causeName; result.storageCategory = diagnostic.category;
 return result;
}

function scopeKey(value) {
 if (typeof value !== 'string' || !value || value.length > 250 || /[\u0000-\u0020\u007f]/.test(value)) throw failure('PHOTO_DRAFT_INVALID', 'A fényképek piszkozatának azonosítója hiányzik.');
 return value;
}
function ownerKey(value) {
 if (value === null || value === undefined || value === '') return null;
 if (typeof value !== 'string' || value.length > 250 || /[\u0000-\u0020\u007f]/.test(value)) throw failure('PHOTO_DRAFT_INVALID', 'A fényképekhez tartozó fiók azonosítója érvénytelen.');
 return value;
}
function safeUrl(value) {
 if (typeof value !== 'string' || value.length > 4096 || /[\u0000-\u0020\u007f]/.test(value)) return null;
 if (/^\/(?!\/)/.test(value) || /^https:\/\//i.test(value)) return value;
 return null;
}
function isBlob(value) { return value && typeof value.size === 'number' && typeof value.type === 'string' && typeof value.slice === 'function' && typeof value.arrayBuffer === 'function'; }
function normalizePhotos(photos, owner, maxPhotos) {
 if (!Array.isArray(photos) || photos.length > maxPhotos) throw failure('PHOTO_DRAFT_LIMIT', `Legfeljebb ${maxPhotos} fényképet választhatsz.`);
 const ids = new Set(); let bytes = 0;
 const items = photos.map(photo => {
  if (!photo || typeof photo.id !== 'string' || !UUID.test(photo.id) || ids.has(photo.id.toLowerCase())) throw failure('PHOTO_DRAFT_INVALID', 'Az egyik fénykép azonosítója érvénytelen.');
  const id = photo.id.toLowerCase(); ids.add(id);
  const processed = photo.processed == null ? null : normalizeProcessedPropertyPhoto(photo.processed);
  // Once processing succeeded, the sanitized gallery is the canonical local
  // upload file. Keeping its source File adds no recovery capability and can
  // leave a delayed IDB clone dependent on a mobile document-provider handle.
  const local = photo.file ?? null, file = local && processed ? processed.variants.find(variant => variant.name === 'gallery.webp').file : local;
  if (file !== null && (!isBlob(file) || !TYPES.has(file.type.toLowerCase()) || file.size <= 0 || !Number.isSafeInteger(file.size) || file.size > PROPERTY_PHOTO_MAX_FILE_BYTES)) throw failure('PHOTO_DRAFT_FILE', 'JPEG, PNG vagy WebP fényképet válassz, fájlonként legfeljebb 15 MiB méretben.');
  bytes += processed ? processed.variants.reduce((total, variant) => total + variant.bytes, 0) : file?.size || 0;
  const result = {id, file, name: String(photo.name || local?.name || 'Fénykép').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255), type: file?.type || String(photo.type || ''), size: file?.size || 0};
  if (processed) result.processed = processed;
  for (const field of ['width', 'height']) if (Number.isSafeInteger(photo[field]) && photo[field] > 0) result[field] = photo[field];
  // A purchased place follows its saved image when reordered; moving it into
  // the first ten positions must never turn an expired image into a free one.
  if (typeof photo.slotId === 'string' && UUID.test(photo.slotId)) result.slotId = photo.slotId.toLowerCase();
  if (typeof photo.renewalRequestId === 'string' && UUID.test(photo.renewalRequestId)) result.renewalRequestId = photo.renewalRequestId.toLowerCase();
  if (typeof photo.expiresAt === 'string' && Number.isFinite(Date.parse(photo.expiresAt))) result.expiresAt = new Date(photo.expiresAt).toISOString();
  if (photo.expired === true) result.expired = true;
  // Originals stay useful after an interrupted authenticated upload, but its
  // account-scoped result must never be reused by an anonymous/other session.
  const stagedOwner = ownerKey(photo.uploadedOwnerKey);
  const context = photo.uploadContext;
  if (file && owner && context?.ownerKey === owner && typeof context.propertyId === 'string' && context.propertyId && context.propertyId.length <= 200 && Array.isArray(context.retainedImages) && context.retainedImages.length <= PROPERTY_PHOTO_MAX_COUNT && context.retainedImages.every(value => safeUrl(value))) {
   result.uploadContext = {ownerKey: owner, propertyId: context.propertyId, retainedImages: [...context.retainedImages]};
   const reservation = photo.reservation;
   if (reservation && UUID.test(reservation.id) && reservation.propertyId === context.propertyId && Number.isFinite(Date.parse(reservation.expiresAt))) result.reservation = {id: reservation.id.toLowerCase(), propertyId: context.propertyId, expiresAt: new Date(reservation.expiresAt).toISOString()};
   if (photo.cancelPending === true && result.reservation) result.cancelPending = true;
  }
  if (!file || owner && stagedOwner === owner) {
   for (const field of URL_FIELDS) { const url = safeUrl(photo[field]); if (url) result[field] = url; }
   if (file && result.url) result.uploadedOwnerKey = owner;
  }
  if (!file && !result.url) throw failure('PHOTO_DRAFT_INVALID', 'Az egyik fénykép adatai hiányoznak. Válaszd ki újra a képet.');
  return result;
 });
 return {photos: items, bytes};
}
async function snapshotSourceFiles(normalized) {
 for (const photo of normalized.photos) {
  if (!photo.processed && photo.file && Object.prototype.toString.call(photo.file) === '[object File]') {
   const source = photo.file;
   try {
    const bytes = await source.arrayBuffer();
    if (bytes.byteLength !== source.size) throw Object.assign(new Error(), {name: 'NotReadableError'});
    photo.file = new Blob([bytes], {type: source.type});
   } catch (error) { throw storageFailure(error); }
  }
 }
 return normalized;
}
function creditConsent(value) {
 if (value === undefined || value === null) return null;
 if (!Number.isInteger(value) || value < 0 || value > 100) throw failure('PHOTO_DRAFT_INVALID', 'A jóváhagyott kreditösszeg érvénytelen.');
 return value;
}
function checkOwner(record, nextOwner) {
 if (record?.ownerKey && record.ownerKey !== nextOwner) throw failure('PHOTO_DRAFT_OWNER_MISMATCH', 'Ezek a fényképek másik fiók piszkozatához tartoznak. Jelentkezz be a korábban használt fiókkal.');
}
function normalizeSlots(value) {
 if (value === undefined || value === null) return null;
 if (!Array.isArray(value) || value.length > 100) throw failure('PHOTO_DRAFT_INVALID', 'A fizetett fényképhelyek adatai érvénytelenek.');
 const ids = new Set();
 return value.map(slot => {
  if (!slot || typeof slot.id !== 'string' || !UUID.test(slot.id) || ids.has(slot.id.toLowerCase()) || !Number.isFinite(Date.parse(slot.expiresAt))) throw failure('PHOTO_DRAFT_INVALID', 'A fizetett fényképhelyek adatai érvénytelenek.');
  const id = slot.id.toLowerCase(), url = slot.url == null ? null : safeUrl(slot.url); ids.add(id);
  if (slot.url != null && !url) throw failure('PHOTO_DRAFT_INVALID', 'A fizetett fényképhelyek adatai érvénytelenek.');
  return {id, url, expiresAt: new Date(slot.expiresAt).toISOString(), expired: slot.expired === true, isFree: false};
 });
}
const requestResult = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

/** Injectable database factory keeps the persistence boundary testable offline. */
export function createPropertyPhotoDraftStore({indexedDB = globalThis.indexedDB, dbName = DATABASE, maxBytes = PROPERTY_PHOTO_MAX_DRAFT_BYTES, maxPhotos = PROPERTY_PHOTO_MAX_COUNT, maxDrafts = 100, now = Date.now} = {}) {
 let databasePromise = null;
 // Track immutable Blob identity without keeping images alive. Checking only
 // photo IDs, sizes or caller-supplied digests could miss replacements.
 const identities = new WeakMap();
 function blobId(file) {
  if (!identities.has(file)) identities.set(file, crypto.randomUUID());
  return identities.get(file);
 }
 const byteLimitError = () => failure('PHOTO_DRAFT_QUOTA', `A fényképpiszkozatok legfeljebb ${maxBytes % (1024 * 1024) === 0 ? `${maxBytes / (1024 * 1024)} MiB` : `${maxBytes} bájt`} tárhelyet használhatnak. Törölj néhány képet vagy korábbi piszkozatot, majd próbáld újra. A módosításokat nem mentettük el.`);
 function database() {
  if (!databasePromise) {
   let pending;
   pending = new Promise((resolve, reject) => {
    if (!indexedDB?.open) { reject(storageFailure(Object.assign(new Error(), {name: 'NotSupportedError'}))); return; }
    let request, failed = false;
    const fail = error => { failed = true; reject(storageFailure(error)); };
    try { request = indexedDB.open(dbName, 2); } catch (error) { fail(error); return; }
    request.onupgradeneeded = () => {
     try {
      const db = request.result;
      for (const name of [RECORDS, USAGE]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, {keyPath: 'scopeId'});
      // Existing inline rows stay readable until their next ordinary write.
      if (!db.objectStoreNames.contains(PAYLOADS)) db.createObjectStore(PAYLOADS, {keyPath: ['scopeId', 'id']});
     }
     catch (error) { fail(error); try { request.transaction?.abort(); } catch {} }
    };
    request.onerror = event => fail(request.error || event?.target?.error);
    request.onblocked = () => fail(Object.assign(new Error(), {name: 'BlockedError'}));
    request.onsuccess = () => {
     const db = request.result;
     if (failed) { db.close(); return; }
     const invalidate = () => { if (databasePromise === pending) databasePromise = null; };
     db.onversionchange = () => { invalidate(); db.close(); }; db.onclose = invalidate;
     resolve(db);
    };
   }).catch(error => { if (databasePromise === pending) databasePromise = null; throw error; });
   databasePromise = pending;
  }
  return databasePromise;
 }
 async function transaction(mode, action) {
  // Only a failed transaction constructor is known to have performed no write.
  // Reopen that stale connection once; never replay an aborted/uncertain write.
  let tx;
  for (let attempt = 0; ; attempt++) {
   const pending = database(), db = await pending;
   try { tx = db.transaction([RECORDS, USAGE, PAYLOADS], mode); break; }
   catch (error) {
    if (error?.name !== 'InvalidStateError' || attempt) throw storageFailure(error);
    if (databasePromise === pending) databasePromise = null;
    try { db.close(); } catch {}
   }
  }
  return new Promise((resolve, reject) => {
   let result, problem;
   tx.oncomplete = () => resolve(result);
   tx.onabort = event => reject(storageFailure(problem || tx.error || event?.target?.error || Object.assign(new Error(), {name: 'AbortError'})));
   tx.onerror = event => { problem ||= event?.target?.error || tx.error; };
   Promise.resolve().then(() => action(tx.objectStore(RECORDS), tx.objectStore(USAGE), tx.objectStore(PAYLOADS))).then(value => { result = value; }).catch(error => { problem = error; try { tx.abort(); } catch { reject(storageFailure(error)); } });
  });
 }

 // Commit order, upload receipts, ownership and accounting atomically with
 // just the changed payloads. The gallery is already one of the three variants.
 function writeDraft(records, usage, payloads, current, draft, bytes, refresh) {
  const {scopeId, updatedAt} = draft;
  const previous = new Map(current?.photos.filter(photo => photo.blobIds).map(photo => [photo.id, photo.blobIds]));
  const requests = [];
  const photos = draft.photos.map(photo => {
   const {file, processed, ...row} = photo;
   const files = processed ? processed.variants.map(item => item.file) : file ? [file] : [];
   if (!files.length) return row;
   if (processed) row.processed = {...processed, variants: processed.variants.map(({file, ...metadata}) => metadata)};
   row.hasFile = !!file;
   row.blobIds = files.map(blobId);
   const prior = previous.get(row.id);
   previous.delete(row.id);
   if (prior?.length !== files.length || row.blobIds.some((id, i) => prior[i] !== id)) {
    requests.push(payloads.put({scopeId, id: row.id, files, blobIds: row.blobIds}));
    if (processed && files.reduce((size, blob) => size + blob.size, 0) >= DISK_HANDLE_THRESHOLD) {
     refresh?.push({photo, blobIds: row.blobIds});
    }
   }
   return row;
  });
  for (const id of previous.keys()) requests.push(payloads.delete([scopeId, id]));
  requests.push(records.put({...draft, photos}), usage.put({scopeId, bytes, updatedAt}));
  // A synchronous clone failure in a later put aborts the earlier requests.
  // Attach their promises as one group so none can reject unobserved.
  return Promise.all(requests.map(requestResult));
 }

 async function readFiles(payloads, scopeId, photo, blobIds) {
  const {files, blobIds: storedIds} = await requestResult(payloads.get([scopeId, photo.id])) || {};
  if (!Array.isArray(files) || files.length !== (photo.processed ? 3 : 1) || files.length !== blobIds.length ||
      !files.every((file, i) => isBlob(file) && storedIds?.[i] === blobIds[i])) {
   throw failure('PHOTO_DRAFT_INVALID', 'Az egyik fénykép adatai hiányoznak. Válaszd ki újra a képet.');
  }
  files.forEach((file, i) => identities.set(file, blobIds[i]));
  return files;
 }
 function attachFiles(photo, files, hasFile) {
  if (photo.processed) {
   photo.processed.variants.forEach((variant, i) => { variant.file = files[i]; });
   photo.file = hasFile ? photo.processed.variants.find(item => item.name === 'gallery.webp')?.file : null;
  } else photo.file = hasFile ? files[0] : null;
  return photo;
 }
 async function readPhoto(payloads, scopeId, row) {
  if (!row.blobIds) return row; // Remote URL or an inline v1 photo.
  const {blobIds, hasFile, ...photo} = row;
  return attachFiles(photo, await readFiles(payloads, scopeId, photo, blobIds), hasFile);
 }

 function capacity(value) {
  if (!Number.isInteger(value) || value < 10 || value > PROPERTY_PHOTO_MAX_COUNT) throw failure('PHOTO_DRAFT_INVALID', 'A kiválasztott fényképkapacitás érvénytelen.');
  return value;
 }
 function consent(value, selectedCapacity) {
  if (value === null || value === undefined) return null;
  if (capacity(value) > selectedCapacity) throw failure('PHOTO_DRAFT_INVALID', 'A jóváhagyott fényképkapacitás eltér a kiválasztott kapacitástól.');
  return value;
 }
 return {
  async inspect(scopeId) {
   const key = scopeKey(scopeId);
   return transaction('readonly', async records => {
    const current = await requestResult(records.get(key)); if (!current) return null;
    // Verification handoffs compare local metadata without claiming ownership
    // or returning image originals, file names or account-scoped image URLs.
    return {scopeId: key, ownerKey: current.ownerKey ?? null, revision: current.revision || 0, updatedAt: current.updatedAt ?? null,
     photoIds: current.photos.map(photo => photo.id), photoCapacity: current.photoCapacity, basePhotoCapacity: current.basePhotoCapacity ?? 10,
     consentedCapacity: current.consentedCapacity ?? null, consentedCredits: current.consentedCredits ?? null};
   });
  },
  async load(scopeId, {ownerKey: requestedOwner = null, allowOwnerChange = false} = {}) {
   const key = scopeKey(scopeId), owner = ownerKey(requestedOwner);
   return transaction('readwrite', async (records, usage, payloads) => {
    const current = await requestResult(records.get(key)); if (!current) return null;
    // Only an uncommitted onboarding draft may move to the account that has
    // just authenticated. Keep its local originals, never another account's
    // uploaded URLs, image places or renewal receipts. Existing-property
    // editors keep the default strict owner check.
    const reassign = !!current.ownerKey && current.ownerKey !== owner && allowOwnerChange === true;
    if (!reassign) checkOwner(current, owner);
    const photos = await Promise.all(current.photos.map(photo => readPhoto(payloads, key, photo)));
    if (reassign && photos.some(photo => !isBlob(photo?.file))) throw failure('PHOTO_DRAFT_OWNER_MISMATCH', 'Az egyik fénykép helyi példánya hiányzik. A másik fiókban való feltöltéshez válaszd ki újra a fényképeket.');
    const source = reassign ? photos.map(photo => {
     const result = {...photo};
     for (const field of [...URL_FIELDS, 'uploadedOwnerKey', 'uploadContext', 'reservation', 'cancelPending', 'slotId', 'renewalRequestId', 'expiresAt', 'expired']) delete result[field];
     return result;
    }) : photos;
    const normalized = normalizePhotos(source, owner, maxPhotos);
    const desiredCapacity = reassign ? Math.max(10, normalized.photos.length) : capacity(current.photoCapacity), baseCapacity = reassign ? 10 : capacity(current.basePhotoCapacity ?? 10);
    if (baseCapacity > desiredCapacity) throw failure('PHOTO_DRAFT_INVALID', 'A kiválasztott fényképkapacitás érvénytelen.');
    const approvedReassignment = reassign && Number.isInteger(current.consentedCapacity) && current.consentedCapacity >= desiredCapacity && Number.isInteger(current.consentedCredits) && current.consentedCredits >= desiredCapacity - 10;
    const result = {...current, scopeId: key, ownerKey: owner, photos: normalized.photos, photoSlots: reassign ? null : normalizeSlots(current.photoSlots), photoCapacity: desiredCapacity, basePhotoCapacity: baseCapacity, consentedCapacity: reassign ? (approvedReassignment ? desiredCapacity : null) : consent(current.consentedCapacity, desiredCapacity), consentedCredits: reassign ? (approvedReassignment ? desiredCapacity - 10 : null) : creditConsent(current.consentedCredits)};
    const claim = current.ownerKey !== owner, removeStaged = photos.some(photo => photo.file && ((URL_FIELDS.some(field => photo[field]) && (!owner || photo.uploadedOwnerKey !== owner)) || (photo.uploadContext && photo.uploadContext.ownerKey !== owner)));
    if (claim || removeStaged) {
     result.revision = (current.revision || 0) + 1; result.updatedAt = now();
     await writeDraft(records, usage, payloads, current, result, normalized.bytes);
    }
    return result;
   });
  },
  async save(scopeId, {ownerKey: requestedOwner = null, photos, photoSlots = null, photoCapacity = 10, basePhotoCapacity = 10, consentedCapacity = null, consentedCredits = null, revision} = {}) {
   const key = scopeKey(scopeId), owner = ownerKey(requestedOwner), normalized = normalizePhotos(photos, owner, maxPhotos), desiredCapacity = capacity(photoCapacity), baseCapacity = capacity(basePhotoCapacity), approvedCapacity = consent(consentedCapacity, desiredCapacity);
   if (baseCapacity > desiredCapacity) throw failure('PHOTO_DRAFT_INVALID', 'A kiválasztott fényképkapacitás érvénytelen.');
   if (normalized.bytes > maxBytes) throw byteLimitError();
   await snapshotSourceFiles(normalized);
   const refresh = [];
   const saved = await transaction('readwrite', async (records, usage, payloads) => {
    const [current, summaries] = await Promise.all([requestResult(records.get(key)), requestResult(usage.getAll())]);
    checkOwner(current, owner);
    if (revision !== undefined && (!Number.isSafeInteger(revision) || revision !== (current?.revision || 0))) throw failure('PHOTO_DRAFT_CONFLICT', 'A fényképek közben egy másik lapon megváltoztak. Frissítsd ezt a lapot a legutóbbi sorrend betöltéséhez.');
    const other = summaries.filter(row => row.scopeId !== key);
    if (other.length >= maxDrafts) throw storageFailure({name: 'QuotaExceededError'});
    if (other.reduce((sum, row) => sum + row.bytes, 0) + normalized.bytes > maxBytes) throw byteLimitError();
    const result = {scopeId: key, ownerKey: owner, photos: normalized.photos, photoSlots: normalizeSlots(photoSlots), photoCapacity: desiredCapacity, basePhotoCapacity: baseCapacity, consentedCapacity: approvedCapacity, consentedCredits: creditConsent(consentedCredits), revision: (current?.revision || 0) + 1, updatedAt: now()};
    await writeDraft(records, usage, payloads, current, result, normalized.bytes, refresh);
    return result;
   });
   // Only after commit can Chromium return disk-backed Blob handles. Drop
   // the worker's memory-backed handles without reading the bytes into JS.
   // A concurrent replacement must never leak its bytes into this revision.
   if (refresh.length) {
    try {
     const handles = await transaction('readonly', (_records, _usage, payloads) =>
      Promise.all(refresh.map(({photo, blobIds}) => readFiles(payloads, key, photo, blobIds))));
     refresh.forEach(({photo}, i) => attachFiles(photo, handles[i], !!photo.file));
    } catch {
     // The write already succeeded. Keep the original handles and revision.
    }
   }
   return saved;
  },
  async clear(scopeId, options = {}) {
   const key = scopeKey(scopeId), requestedOwner = Object.hasOwn(options, 'ownerKey') ? ownerKey(options.ownerKey) : undefined;
   return transaction('readwrite', async (records, usage, payloads) => {
    const current = await requestResult(records.get(key));
    if (current) {
     if (requestedOwner !== undefined) checkOwner(current, requestedOwner);
     if (Object.hasOwn(options, 'revision') && (!Number.isSafeInteger(options.revision) || options.revision !== current.revision)) throw failure('PHOTO_DRAFT_CONFLICT', 'A fényképek közben egy másik lapon megváltoztak. A legutóbbi módosításokat megőriztük.');
    }
    const removals = (current?.photos || []).filter(photo => photo.blobIds).map(photo => requestResult(payloads.delete([key, photo.id])));
    await Promise.all([...removals, requestResult(records.delete(key)), requestResult(usage.delete(key))]);
   });
  },
  async close() { const pending = databasePromise; databasePromise = null; if (pending) (await pending).close(); }
 };
}

let defaultStore;
const sharedStore = () => defaultStore ||= createPropertyPhotoDraftStore();
export const inspectPropertyPhotoDraft = scopeId => sharedStore().inspect(scopeId);
export const loadPropertyPhotoDraft = (scopeId, options) => sharedStore().load(scopeId, options);
export const savePropertyPhotoDraft = (scopeId, draft) => sharedStore().save(scopeId, draft);
export const clearPropertyPhotoDraft = (scopeId, options) => sharedStore().clear(scopeId, options);
