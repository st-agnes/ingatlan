import {COMMERCIAL_PROPERTY_FIELDS,COMMERCIAL_SEARCH_FIELDS,isCommercialProperty,hasRoomParameters,normalizePropertyCommercial,normalizeSearchCommercial} from './commercial-attributes.js';
import {hasNoPostalAddress,validateMapPropertyAddress} from './property-address.js';
import {LAND_PROPERTY_FIELDS,LAND_SEARCH_FIELDS,isLandProperty} from './land-attributes.js';
import {MAX_PROPERTY_PHOTOS,normalizePhotoCapacity} from './property-photo-policy.js';
import {assertDescriptionContactFree,containsContactDetails} from './contact-policy.js';
import {normalizeUserNames,userDisplayName,publicUserFirstName} from './user-names.js';
import {normalizeHungarianPhone} from './phone-number.js';
import {emailPreferences,normalizeEmailSettings} from './email-account.js';
import { model as demoModel, demoLanding, demoLandingBatch, demoPublicListing } from './model.js';
import {publicTitle} from './public-profile.js';
import {FEEDBACK_OPTIONS,FEEDBACK_PACKAGE_SIZES,FEEDBACK_QUESTION,feedbackTitle} from './feedback.js';
import { regions } from './regions-data.js';
import {searchSpecificity} from './matching.js';
import { getLocation, MAX_SEARCH_LOCATIONS, resolveLegacyLocations, isPropertyLocation, registerLocations, isStreetId, streetBelongsToLocation } from './locations.js';
import {normalizePropertyRooms,normalizePropertyAttributes, normalizeSearchAttributes} from './attributes.js';
import {normalizeAccountType,likeCost,normalizeReportReason,normalizeListingProfilePagination,normalizeIncomingPagination,REPORT_REASON_OPTIONS} from './accounts.js';
import {sanitizeTeaserPrefill,originFromListing,prefillFromSearchClone} from './onboarding.js';

import {normalizeProcessedPropertyPhoto} from './property-photo-drafts.js';

export const API_CONFIG_KEY = 'otthonra.api';
export const AUTH_ATTEMPT_KEY = 'otthonra.auth.attempt';
export const hostedMode = () => globalThis.OTTHONRA_CONFIG?.mode === 'api';
export const deploymentEnvironment = () => globalThis.OTTHONRA_CONFIG?.environment || 'local';
const hostedApiBase = () => apiBase(globalThis.location?.origin);

const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const MILLION = 1000000;

function apiBase(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw new Error('Adj meg egy érvényes API-címet, például https://api.pelda.hu.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Az API-cím HTTP vagy HTTPS URL lehet, felhasználónév és lekérdezési paraméterek nélkül.');
  return url.href.replace(/\/+$/, '').replace(/\/api$/, '');
}
function readConfig() {
  let raw;
  try { raw = globalThis.localStorage?.getItem(API_CONFIG_KEY); } catch { throw new Error('A böngésző helyi tárhelye nem érhető el.'); }
  if (!raw) return null;
  let config;
  try { config = JSON.parse(raw); } catch { throw new Error('Az API-kapcsolat beállítása sérült. A beállításoknál bontsd a kapcsolatot.'); }
  if (!config?.baseUrl || !config?.token) throw new Error('Az API-kapcsolat hiányos. Jelentkezz be újra a beállításoknál.');
  return { ...config, baseUrl: apiBase(config.baseUrl) };
}
// This public, credential-free nonce coordinates pending authentication across tabs.
// Logout also starts a new generation, invalidating every older in-flight login.
function beginAuthAttempt() {
  const attempt=globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  const storage=globalThis.localStorage;
  let initialConfig;
  try { if (!storage?.setItem) throw new Error();initialConfig=storage.getItem(API_CONFIG_KEY);storage.setItem(AUTH_ATTEMPT_KEY,attempt); } catch { throw new Error('A munkamenet nem menthető a böngésző helyi tárhelyére.'); }
  return {storage,attempt,initialConfig};
}
function requireCurrentAuthAttempt({storage,attempt,initialConfig}) {
  let current,currentConfig;
  try { current=storage.getItem(AUTH_ATTEMPT_KEY);currentConfig=storage.getItem(API_CONFIG_KEY); } catch { throw new Error('A böngésző helyi tárhelye nem érhető el.'); }
  if (current !== attempt || currentConfig !== initialConfig) {
    const error=new Error('A munkamenet időközben megváltozott. A legutóbbi bejelentkezést vagy kijelentkezést használjuk.');
    error.code='AUTH_ATTEMPT_SUPERSEDED';throw error;
  }
}
function errorMessage(payload, status, path) {
  if (status === 401) return path === '/auth/login' ? 'Hibás e-mail-cím vagy jelszó.' : 'A munkameneted lejárt. Jelentkezz be újra.';
  if (status === 403 && payload?.code === 'email_verification_required') return 'A kapcsolatfelvételhez előbb erősítsd meg az email-címedet.';
  if (status === 403) return 'Ehhez a művelethez nincs jogosultságod.';
  if (payload?.errors && typeof payload.errors === 'object') {
    const messages = Object.values(payload.errors).flat().filter(v => typeof v === 'string');
    if (messages.length) return messages.join(' ');
  }
  return payload?.message || payload?.detail || payload?.error || payload?.title || `Az API-kérés sikertelen (${status}).`;
}
function readCancelled() {
  const error = new Error('Az elavult adatlekérést megszakítottuk.');
  error.code = 'API_READ_CANCELLED';
  return error;
}
function requireCurrentRead(signal) { if (signal?.aborted) throw readCancelled(); }
async function request(baseUrl, token, path, method = 'GET', body, {signal,cancelAcknowledgement=false,timeoutMs=20000} = {}) {
  // Ordinary writes survive navigation. A displayed-message acknowledgement
  // may be cancelled with its view; it is never automatically retried.
  const readSignal = method === 'GET' || cancelAcknowledgement ? signal : null;
  requireCurrentRead(readSignal);
  const controller = new AbortController();
  const cancelRead = () => controller.abort();
  let abortListener;
  const aborted = new Promise((_resolve, reject) => {
    abortListener = () => {
      if (readSignal?.aborted) reject(readCancelled());
      else { const error = new Error('Request aborted'); error.name = 'AbortError'; reject(error); }
    };
    controller.signal.addEventListener('abort', abortListener, {once:true});
  });
  readSignal?.addEventListener('abort', cancelRead, {once:true});
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    requireCurrentRead(readSignal);
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
    if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
    const transport = async () => {
      const response = await fetch(`${baseUrl}/api${path}`, { method, headers, ...(body === undefined ? {} : { body: multipart ? body : JSON.stringify(body) }), signal: controller.signal });
      requireCurrentRead(readSignal);
      const raw = await response.text();
      requireCurrentRead(readSignal);
      let payload = null, jsonResponse = false;
      if (raw) { try { payload = JSON.parse(raw); jsonResponse = true; } catch { if (response.ok) throw new Error('Az API érvénytelen JSON-választ küldött.'); } }
      if (!response.ok) { const error = new Error(errorMessage(payload, response.status, path)); error.status = response.status;if(payload?.code==='listing_paused')error.code='LISTING_PAUSED';if(payload?.code==='incoming_request_unavailable')error.code='INCOMING_REQUEST_UNAVAILABLE';if(payload?.code==='email_verification_required')error.code='EMAIL_VERIFICATION_REQUIRED';if(typeof payload?.code==='string'&&/^photo_[a-z0-9_]+$/.test(payload.code))error.code=payload.code.toUpperCase();if(['PROPERTY_ADDRESS_INVALID','PROPERTY_ADDRESS_RECHECK','PROPERTY_ADDRESS_UNAVAILABLE'].includes(payload?.code))error.code=payload.code;error.responseFormat=jsonResponse?'json':'non-json';const retryAfter=Number(response.headers?.get?.('Retry-After'));if(response.status===429&&Number.isFinite(retryAfter)&&retryAfter>0)error.retryAfterMs=Math.min(5000,retryAfter*1000); throw error; }
      return payload;
    };
    return await Promise.race([transport(), aborted]);
  } catch (error) {
    if (readSignal?.aborted || error.code === 'API_READ_CANCELLED') throw readCancelled();
    if (error.name === 'AbortError') throw new Error(`Az API nem válaszolt ${Math.round(timeoutMs/1000)} másodpercen belül. Próbáld újra.`);
    if (error instanceof TypeError) throw new Error('Az API nem érhető el. Ellenőrizd a címet, a szerver futását és a CORS-beállításokat.');
    throw error;
  } finally {
    clearTimeout(timeout);
    readSignal?.removeEventListener('abort', cancelRead);
    controller.signal.removeEventListener('abort', abortListener);
  }
}

const propertyPhotoVariantTypes=Object.freeze({'gallery.webp':'image/webp','thumb.webp':'image/webp','preview.jpg':'image/jpeg'});
const propertyPhotoUuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)&&!/^0{8}-(?:0{4}-){3}0{12}$/.test(value);
const propertyPhotoTarget=id=>{if(typeof id!=='string'||!id.trim()||id.length>200)throw new Error('Érvénytelen ingatlanazonosító.');return `/properties/${encodeURIComponent(id)}/photo-uploads`;};
const invalidPhotoUpload=()=>Object.assign(new Error('A képfeltöltés válasza érvénytelen.'),{code:'PHOTO_UPLOAD_INVALID'});
function photoUploadReceipt(value,propertyId,{reservation=false}={}){
 if(!value||!propertyPhotoUuid(value.id)||value.propertyId!==propertyId||!['url','thumbnailUrl','previewUrl'].every(key=>{try{const url=new URL(value[key]);return url.protocol==='https:'&&!url.username&&!url.password&&!url.hash;}catch{return false;}})||!Number.isInteger(value.width)||!Number.isInteger(value.height)||Math.min(value.width,value.height)<1||Math.max(value.width,value.height)>1920)throw invalidPhotoUpload();
 if(reservation&&(!['uploading','ready'].includes(value.status)||!Number.isFinite(Date.parse(value.expiresAt))||!Array.isArray(value.uploads)||value.uploads.length!==(value.status==='ready'?0:3)))throw invalidPhotoUpload();
 return value;
}
function signedPhotoUploads(value,bundle){
 const seen=new Set(),asset=value.id.replaceAll('-','').toLowerCase();
 return value.uploads.map(upload=>{
  const variant=bundle.variants.find(item=>item.name===upload?.name);let url;
  try{url=new URL(upload?.url);}catch{throw invalidPhotoUpload();}
  if(!variant||seen.has(variant.name)||url.protocol!=='https:'||url.port||url.username||url.password||url.hash||!/^[a-f0-9]{32}(?:\.eu)?\.r2\.cloudflarestorage\.com$/.test(url.hostname)||!new RegExp(`^/[a-z0-9][a-z0-9-]{1,61}[a-z0-9]/property-photos/${asset}/${variant.name.replace('.', '\\.')}$`).test(url.pathname)||!url.search)throw invalidPhotoUpload();
  seen.add(variant.name);
  const headers={};if(!upload.headers||typeof upload.headers!=='object'||Array.isArray(upload.headers))throw invalidPhotoUpload();
  for(const [name,header] of Object.entries(upload.headers)){const key=name.toLowerCase();if(!['content-type','x-amz-checksum-sha256','if-none-match'].includes(key)||Object.hasOwn(headers,key)||typeof header!=='string'||/[\r\n]/.test(header))throw invalidPhotoUpload();headers[key]=header;}
  const checksum=globalThis.btoa(String.fromCharCode(...Uint8Array.from(variant.sha256.match(/../g),hex=>parseInt(hex,16))));
  if(headers['content-type']!==propertyPhotoVariantTypes[variant.name]||headers['x-amz-checksum-sha256']!==checksum||headers['if-none-match']!=='*'||Object.keys(headers).length!==3)throw invalidPhotoUpload();
  return {url:url.href,headers,file:variant.file};
 });
}
let directPhotoActive=0;
const directPhotoWaiters=[];
async function directPhotoSlot(signal){
 requireCurrentRead(signal);
 if(directPhotoActive>=3)await new Promise((resolve,reject)=>{
  const waiter={resolve:()=>{signal?.removeEventListener('abort',cancel);resolve();}};
  const cancel=()=>{const index=directPhotoWaiters.indexOf(waiter);if(index>=0)directPhotoWaiters.splice(index,1);reject(readCancelled());};
  directPhotoWaiters.push(waiter);signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
 });else directPhotoActive++;
 // A released slot transfers directly to its next waiter.
 return ()=>{const next=directPhotoWaiters.shift();if(next)next.resolve();else directPhotoActive--;};
}
async function photoRetryWait(delayMs,signal){
 requireCurrentRead(signal);
 await new Promise((resolve,reject)=>{const cancel=()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);reject(readCancelled());};const timer=setTimeout(()=>{signal?.removeEventListener('abort',cancel);resolve();},delayMs);signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();});
}
async function putDirectPropertyPhoto(upload,{signal,timeoutMs}){
 const controller=new AbortController(),cancel=()=>controller.abort(),timeoutError=()=>Object.assign(new Error('A képfeltöltés időkerete lejárt. Próbáld újra.'),{code:'PHOTO_UPLOAD_TIMEOUT'});
 let release,timer;signal?.addEventListener('abort',cancel,{once:true});timer=setTimeout(cancel,timeoutMs);
 try{
  requireCurrentRead(signal);release=await directPhotoSlot(controller.signal);requireCurrentRead(signal);
  const aborted=new Promise((_resolve,reject)=>{const abort=()=>reject(signal?.aborted?readCancelled():timeoutError());controller.signal.addEventListener('abort',abort,{once:true});if(controller.signal.aborted)abort();});
  const response=await Promise.race([fetch(upload.url,{method:'PUT',headers:upload.headers,body:upload.file,signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store'}),aborted]);
  requireCurrentRead(signal);
  // Conditional creation may have succeeded before an acknowledgement was lost.
  // Completion verifies every object's size and checksum independently.
  if(!response.ok&&response.status!==412)throw Object.assign(new Error(`A képfeltöltés nem sikerült (${response.status}). Próbáld újra.`),{status:response.status,code:'PHOTO_DIRECT_UPLOAD_FAILED'});
 }catch(reason){if(signal?.aborted)throw readCancelled();if(controller.signal.aborted)throw timeoutError();throw reason;}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);release?.();}
}

const rows = value => Array.isArray(value) ? value : (value?.items || []);
const initials = name => String(name || '').trim().split(/\s+/).filter(Boolean).map(v => v[0]).slice(0, 2).join('').toUpperCase();
const millions = value => value == null ? value : Number(value) / MILLION;
const numeric = value => value == null ? value : Number(value);
function entityLocations(value, kind, strict = false) {
  let ids;
  if (kind === 'property') {
    if (Object.hasOwn(value, 'locationId') && (strict || value.locationId != null)) ids = [value.locationId];
    else if (value.location?.id) ids = [value.location.id];
  } else {
    if (Object.hasOwn(value, 'locationIds') && (strict || value.locationIds != null)) ids = Array.isArray(value.locationIds) ? value.locationIds : [];
    else if (Array.isArray(value.locations)) ids = value.locations.map(location=>location.id);
  }
  const uniqueIds = ids == null ? null : [...new Set(ids)];
  const legacyEmpty = !strict && uniqueIds != null && (uniqueIds.length === 0 || kind === 'property' && uniqueIds.length === 1 && (uniqueIds[0] == null || typeof uniqueIds[0] === 'string' && !uniqueIds[0].trim()));
  const malformedSearchIds = kind === 'search' && value.locationIds != null
    && (!Array.isArray(value.locationIds) || value.locationIds.length > MAX_SEARCH_LOCATIONS);
  let selected = malformedSearchIds ? [] : uniqueIds == null || legacyEmpty
    ? resolveLegacyLocations(kind === 'search' ? {...value, districts:inputStrings(value.districts)} : value)
    : uniqueIds.map(getLocation).filter(Boolean);
  if(kind === 'search' && uniqueIds?.length && selected.length !== uniqueIds.length) selected=[];
  const locations = kind === 'property' ? selected.filter(isPropertyLocation) : selected;
  if (strict && (!locations.length || (kind === 'search' && locations.length > MAX_SEARCH_LOCATIONS)
      || (uniqueIds != null && locations.length !== uniqueIds.length))) throw new Error('Válassz érvényes települést vagy budapesti kerületet a találati listából.');
  return locations;
}

function propertyImages(value,{requireArray=false}={}) {
  if(requireArray&&!Array.isArray(value))throw new Error('A fényképek listáját add meg.');
  const images=Array.isArray(value)?value.map(inputText).filter(Boolean):inputText(value).split('\n').map(inputText).filter(Boolean);
  if(images.length>MAX_PROPERTY_PHOTOS||images.some(image=>{try{return new URL(image).protocol!=='https:'||image.length>2000;}catch{return true;}}))throw new Error(`Az API-hoz legfeljebb ${MAX_PROPERTY_PHOTOS} HTTPS-képhivatkozás adható meg.`);
  if(new Set(images).size!==images.length)throw new Error('Egy fénykép csak egyszer szerepelhet.');return images;
}
function privateAddressFromApi(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    ...(value.noPostalAddress===true?{noPostalAddress:true}:{}),
    street: inputText(value.street), houseNumber: inputText(value.houseNumber), postalCode: inputText(value.postalCode),
    ...(isStreetId(value.streetId) ? {streetId:value.streetId} : {}),
    latitude: value.latitude == null ? null : numeric(value.latitude), longitude: value.longitude == null ? null : numeric(value.longitude),
    geocodedAt: value.geocodedAt ?? null, provider: inputText(value.provider), quality: inputText(value.quality), geocodingStatus: inputText(value.geocodingStatus)
  };
}
function photoSlotFromApi(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.id!=='string'||!value.id.trim()||value.id.length>200||typeof value.expiresAt!=='string'||!Number.isFinite(Date.parse(value.expiresAt)))return null;
  let url=null;if(typeof value.url==='string'&&value.url.length<=2000){try{if(new URL(value.url).protocol==='https:')url=value.url;}catch{}}
  return {id:value.id,url,expiresAt:value.expiresAt,expired:value.expired===true,isFree:false};
}
const photoPurchaseUuid=value=>typeof value==='string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value) && !/^0{8}-(?:0{4}-){3}0{12}$/.test(value);
function ownedPhotoFields(value) {
  const photoSlots=rows(value?.photoSlots).slice(0,100).map(photoSlotFromApi).filter(Boolean);
  return {photoSlots,pendingPhotoPurchaseIds:[...new Set(rows(value?.pendingPhotoPurchaseIds).filter(photoPurchaseUuid).map(id=>id.toLowerCase()))].slice(0,100),pendingPhotoSlotCount:Number.isSafeInteger(value?.pendingPhotoSlotCount)&&value.pendingPhotoSlotCount>=0?Math.min(100,value.pendingPhotoSlotCount):0,photoCapacity:Number.isInteger(value.photoCapacity)&&value.photoCapacity>=10&&value.photoCapacity<=MAX_PROPERTY_PHOTOS?value.photoCapacity:10,
    expiredPhotoCount:Number.isSafeInteger(value.expiredPhotoCount)&&value.expiredPhotoCount>=0?Math.min(100,value.expiredPhotoCount):photoSlots.filter(slot=>slot.expired&&slot.url).length,
    availablePhotoSlots:Number.isSafeInteger(value.availablePhotoSlots)&&value.availablePhotoSlots>=0?Math.min(MAX_PROPERTY_PHOTOS,value.availablePhotoSlots):Math.max(0,10-rows(value.images).length)};
}
function photoPurchaseTarget(propertyId,purchaseId,requestId) {
  if(typeof propertyId!=='string'||!propertyId.trim()||propertyId.length>200||!photoPurchaseUuid(purchaseId))throw new Error('Érvénytelen ingatlan- vagy képhelyvásárlási azonosító.');
  if(requestId!==undefined&&!photoPurchaseUuid(requestId))throw new Error('Érvénytelen fizetési azonosító.');
  return `/properties/${encodeURIComponent(propertyId)}/photo-purchases/${purchaseId.toLowerCase()}`;
}
function photoPurchaseReceipt(value,propertyId,purchaseId,ownerId) {
  const p=value?.purchase,property=propertyFromApi(value?.property,true);
  if(!p||!photoPurchaseUuid(p.id)||p.id.toLowerCase()!==purchaseId.toLowerCase()||p.propertyId!==propertyId||!['pending','active'].includes(p.status)
      || !Number.isInteger(p.quantity)||p.quantity<1||p.quantity>100||p.creditsRequired!==p.quantity
      || !Number.isSafeInteger(p.amountMinor)||p.amountMinor<0||typeof p.currency!=='string'||!/^[a-z]{3}$/i.test(p.currency)
      || typeof p.creditPaymentAllowed!=='boolean'||typeof p.cardRequired!=='boolean'||![null,'credits','card'].includes(p.paymentMethod??null)
      || !property||property.id!==propertyId||ownerId&&property.ownerId!==ownerId||!Number.isSafeInteger(value.credits)||value.credits<0)
    throw new Error('A képhelyvásárlás szerveroldali visszaigazolása hiányos vagy érvénytelen.');
  return {purchase:{id:p.id.toLowerCase(),propertyId:p.propertyId,status:p.status,quantity:p.quantity,creditsRequired:p.creditsRequired,amountMinor:p.amountMinor,currency:p.currency.toLowerCase(),creditPaymentAllowed:p.creditPaymentAllowed,cardRequired:p.cardRequired,paymentMethod:p.paymentMethod??null},property,credits:value.credits};
}
function listingPauseRoute(kind,id) {
  if(!['property','search'].includes(kind)||typeof id!=='string'||!id.trim()||id.length>200)throw new Error('Érvénytelen profil.');
  return `/${kind==='property'?'properties':'searches'}/${encodeURIComponent(id)}/pause`;
}
function listingPauseReceipt(value,kind,id,{requireEntity=false,ownerId=null}={}) {
  if(value?.kind!==kind||value.id!==id||typeof value.paused!=='boolean'||!Number.isSafeInteger(value.pendingIncomingCount)||value.pendingIncomingCount<0)
    throw new Error('A hirdetés állapotáról nem érkezett érvényes visszaigazolás.');
  const receipt={kind,id,paused:value.paused,pendingIncomingCount:value.pendingIncomingCount};
  if(requireEntity){
    const entity=kind==='property'?propertyFromApi(value.entity,true):searchFromApi(value.entity,true);
    if(!entity||entity.id!==id||entity.paused!==value.paused||ownerId&&entity.ownerId!==ownerId||!Number.isSafeInteger(value.rejectedIncomingCount)||value.rejectedIncomingCount<0)
      throw new Error('A hirdetés állapotáról nem érkezett érvényes visszaigazolás.');
    receipt.entity=entity;receipt.rejectedIncomingCount=value.rejectedIncomingCount;
  }
  return receipt;
}
function propertyFromApi(value, own = false) {
  if (!value) return null;
  const location = entityLocations(value, 'property')[0] || null;
  const declaredId = value.locationId ?? value.location?.id;
  const hideStreet=value.hideStreet!==false,hideHouseNumber=hideStreet||value.hideHouseNumber!==false;
  const visibleStreet=!hideStreet?inputText(value.street):'',visibleNumber=!hideHouseNumber?inputText(value.houseNumber):'';
  const publicAddress=visibleStreet?[visibleStreet,visibleNumber].filter(Boolean).join(' '):!hideStreet&&!hideHouseNumber?inputText(value.address):'';
  return normalizePropertyAttributes({
    id: String(value.id), publicListingKey:originFromListing('property',value.publicListingKey)?.key??null, ownerId: String(value.ownerId ?? value.userId ?? ''), ownerAccountType:normalizeAccountType(value.ownerAccountType), ownerFirstName:publicUserFirstName({firstName:value.ownerFirstName}),
    title: value.title || '', locationId:location?.id ?? declaredId ?? '', location:clone(location), city: location?.city ?? value.city ?? '', district: location ? location.district || '' : value.district ?? '', neighborhood: value.neighborhood || '', address: own ? value.address || '' : publicAddress,hideStreet,hideHouseNumber,...(!own&&!hideStreet?{street:visibleStreet,...(!hideHouseNumber?{houseNumber:visibleNumber}:{})}:{}), description: value.description || '', createdAt: value.createdAt,
    neighborhoodIds: [...new Set((Array.isArray(value.neighborhoodIds) ? value.neighborhoodIds : []).filter(id => getLocation(id)?.kind === 'neighborhood'))],
    ...(own ? {addressDetails:privateAddressFromApi(value.addressDetails),...ownedPhotoFields(value),discoveryAlertsEnabled:value.discoveryAlertsEnabled===true} : {}),
    ...Object.fromEntries([...LAND_PROPERTY_FIELDS,...COMMERCIAL_PROPERTY_FIELDS].map(field=>[field,value[field]])),
    type: value.type || value.propertyType || 'Lakás',
    price: millions(value.priceHuf ?? value.price), area: numeric(value.area ?? value.areaSqm ?? value.sizeSqm), rooms: numeric(value.rooms ?? value.roomCount), wholeRooms:value.wholeRooms, halfRooms:value.halfRooms,
    lotArea: numeric(value.lotArea ?? value.lotAreaSqm ?? null), floor: numeric(value.floor), floorIsUpperRange:value.floorIsUpperRange, buildingFloors:numeric(value.buildingFloors), condition: value.condition || '', building: value.building || value.buildingMaterial || '',
    balcony: value.balcony??value.hasBalcony??null, elevator: !!(value.elevator ?? value.hasElevator),
    constructionAge:value.constructionAge, ...(Object.hasOwn(value,'constructionYear')?{constructionYear:value.constructionYear,constructionYearExact:value.constructionYearExact}:{}), view:value.view, ceilingHeight:value.ceilingHeight,
    heatingType:value.heatingType, insulated:value.insulated, energyRating:value.energyRating,energyRatingScheme:value.energyRatingScheme,isAttic:value.isAttic,
    airConditioning:value.airConditioning, privateGarden:value.privateGarden, solarPanels:value.solarPanels, parkingType:value.parkingType, parkingTypes:value.parkingTypes,
    images: clone(value.images || value.imageUrls || []), archived: !!(value.archived ?? value.isArchived), paused:value.paused===true
  });
}
function searchFromApi(value,own=false) {
  if (!value) return null;
  // Street metadata travels with selected public search locations, not a browser-wide catalogue.
  registerLocations(value.locations);
  const locations = entityLocations(value, 'search');
  // Retain explicit invalid selections so the matcher cannot revive them through a legacy city.
  const declaredIds = value.locationIds != null ? clone(value.locationIds) : Array.isArray(value.locations) ? value.locations.map(location=>location?.id) : null;
  const locationIds = declaredIds == null || Array.isArray(declaredIds) && !declaredIds.length ? locations.map(location=>location.id) : declaredIds;
  const search = normalizeSearchAttributes({
    id: String(value.id), publicListingKey:originFromListing('search',value.publicListingKey)?.key??null, ownerId: String(value.ownerId ?? value.userId ?? ''), ownerAccountType:normalizeAccountType(value.ownerAccountType), ownerFirstName:publicUserFirstName({firstName:value.ownerFirstName}),
    title: value.title || '', locationIds, locations:clone(locations), city: locations[0]?.city ?? value.city ?? '', districts: locations.filter(location=>location.city===locations[0]?.city&&location.district).map(location=>location.district), description: value.description || '', moveIn: value.moveIn || '', buyerName: value.buyerName || '', financing: value.financing || '', avatar: value.avatar || '', createdAt: value.createdAt,
    ...Object.fromEntries([...LAND_SEARCH_FIELDS,...COMMERCIAL_SEARCH_FIELDS].map(field=>[field,value[field]])),
    type: value.type || value.propertyType || 'Lakás',
    minPrice: millions(value.minPriceHuf ?? value.minPrice ?? null), maxPrice: millions(!own&&value.publicMaxPrice!=null?value.publicMaxPrice:value.maxPriceHuf ?? value.maxPrice ?? null),
    ...(own?{discoveryAlertsEnabled:value.discoveryAlertsEnabled===true}:{}),
    ...(own&&Object.hasOwn(value,'publicMaxPrice')?{publicMaxPrice:millions(value.publicMaxPrice)}:{}),
    minArea: numeric(value.minArea ?? value.minAreaSqm ?? null), maxArea: numeric(value.maxArea ?? value.maxAreaSqm ?? null),
    minRooms: numeric(value.minRooms ?? null), maxRooms: numeric(value.maxRooms ?? null),
    balcony: !!(value.balcony ?? value.requiresBalcony), elevator: !!(value.elevator ?? value.requiresElevator),
    conditions:value.conditions ?? (value.condition ? [value.condition] : []),
    buildings:value.buildings ?? (value.building ? [value.building] : []),
    constructionAges:value.constructionAges, views:value.views, ceilingHeight:value.ceilingHeight, floors:value.floors, heatingTypes:value.heatingTypes,
    excludeTopFloor:value.excludeTopFloor, higherFloorWithElevator:value.higherFloorWithElevator, excludeGroundFloorAndBelow:value.excludeGroundFloorAndBelow,atticPreference:value.atticPreference,minEnergyRating:value.minEnergyRating,
    airConditioning:value.airConditioning, privateGarden:value.privateGarden,
    archived: !!(value.archived ?? value.isArchived), paused:value.paused===true
  });
  search.searchSpecificity = Number(value.searchSpecificity ?? searchSpecificity(search));
  return search;
}
function inputNumber(value, name, nullable = false) {
  if (value === '' || value == null) {
    if (nullable) return null;
    throw new Error(`A(z) ${name} megadása kötelező.`);
  }
  const result = typeof value === 'boolean' ? NaN : Number(value);
  if (!Number.isFinite(result)) throw new Error(`A(z) ${name} érvényes szám legyen.`);
  return result;
}
const inputBoolean = value => value === true || value === 1 || ['true', '1', 'on'].includes(String(value).toLowerCase());
const inputText = value => value == null ? '' : String(value).trim();
function requiredPhone(value) { return normalizeHungarianPhone(value); }

const inputStrings = value => Array.isArray(value) ? value.map(inputText).filter(Boolean) : inputText(value).split(/[,\n]/).map(inputText).filter(Boolean);
function propertyToApi(value, updating = false, replayingCreation = false) {
  const type = inputText(value.type) || 'Lakás';
  const attributes = normalizePropertyAttributes({...value,type},{strict:true,allowLegacyUnknown:updating,replayingCreation});
  const legacyCommercial=isCommercialProperty(type)&&replayingCreation&&!Object.hasOwn(value,'commercialType');
  const roomAttributes=legacyCommercial?normalizePropertyRooms({...value,type:''},{strict:true}):attributes;
  const countsSupplied = [value.wholeRooms,value.halfRooms].some(count=>count != null && String(count).trim() !== '');
  const floor = type === 'Ház' ? null : attributes.floor;
  const images=propertyImages(value.images);
  const photoPurchaseCredits=value.photoPurchaseCredits==null?null:inputNumber(value.photoPurchaseCredits,'fényképek jóváhagyott kreditköltsége');
  if(photoPurchaseCredits!=null&&(!Number.isInteger(photoPurchaseCredits)||photoPurchaseCredits<0||photoPurchaseCredits>100))throw new Error('A jóváhagyott fényképköltség 0 és 100 közötti egész kredit lehet.');
  const price = inputNumber(value.price, 'ár'), area = inputNumber(value.area, isLandProperty(type)?'telekterület':'alapterület'), rooms = inputNumber(roomAttributes.rooms, 'szobaszám');
  if (price <= 0 || area <= 0 || hasRoomParameters(type) && (rooms <= 0 || rooms > 1000)) throw new Error(isLandProperty(type)?'Az ár és a telekterület legyen pozitív szám.':hasRoomParameters(type)?'Az ár, az alapterület és a szobaszám legyen pozitív szám.':'Az ár és az alapterület legyen pozitív szám.');
  const location = entityLocations(value, 'property', true)[0];
  const lotArea = type === 'Ház' ? inputNumber(value.lotArea, 'telekméret') : null;
  if (lotArea != null && (lotArea <= 0 || lotArea > 10000000)) throw new Error('A telekméret pozitív szám legyen.');
  const mapped=hasNoPostalAddress(value),mapAddress=mapped?validateMapPropertyAddress({...value,type,locationId:location.id}):null;
  const street = mapped?'':inputText(value.street ?? value.addressDetails?.street), houseNumber = mapped?'':inputText(value.houseNumber ?? value.addressDetails?.houseNumber);
  const postalCode = mapped?'':inputText(value.postalCode ?? value.addressDetails?.postalCode);
  if (!mapped&&(!street || !houseNumber)) throw new Error('Add meg az ingatlan utcáját és házszámát.');
  if (!mapped && (street.length > 180 || /\p{Cc}/u.test(street) || !/^\d[\p{L}\d./ -]{0,31}$/u.test(houseNumber)
      || postalCode && !/^\d{4}$/.test(postalCode))) throw new Error('Adj meg érvényes utcát, házszámot és négyjegyű irányítószámot.');
  const streetId = mapped?null:value.streetId ?? value.addressDetails?.streetId ?? null;
  if (streetId != null && streetId !== '' && (!isStreetId(streetId)
      || getLocation(streetId) && !streetBelongsToLocation(getLocation(streetId), location))) throw new Error('Válassz az ingatlan településéhez tartozó utcát.');
  return {
    title: inputText(value.title), locationId:location.id, city:location.city, district:location.district || '', street, houseNumber, postalCode,
    ...(streetId ? {streetId} : {}),...(!mapped&&typeof value.addressValidation==='string'&&value.addressValidation?{addressValidation:value.addressValidation}:{}),...(mapped?{noPostalAddress:true,mapLatitude:mapAddress.mapLatitude,mapLongitude:mapAddress.mapLongitude}:Object.hasOwn(value,'noPostalAddress')?{noPostalAddress:false}:{}),address:mapped?'':inputText(value.address), description: inputText(value.description),
    type, price: Math.round(price * MILLION), area, rooms, wholeRooms:countsSupplied?roomAttributes.wholeRooms:null, halfRooms:countsSupplied?roomAttributes.halfRooms:null, lotArea, floor, floorIsUpperRange:attributes.floorIsUpperRange, buildingFloors:attributes.buildingFloors,
    ...(isLandProperty(type)?Object.fromEntries(LAND_PROPERTY_FIELDS.map(field=>[field,attributes[field]])):{}),
    ...((!replayingCreation||Object.hasOwn(value,'commercialType'))&&isCommercialProperty(type)?{commercialType:attributes.commercialType}:{}),
    condition:attributes.condition, building:attributes.building,
    constructionAge:!isLandProperty(type)&&replayingCreation&&!Object.hasOwn(value,'constructionYear')?inputText(value.constructionAge):null,
    ...(!replayingCreation||Object.hasOwn(value,'constructionYear')?{constructionYear:attributes.constructionYear}:{}),
    ...(!replayingCreation||Object.hasOwn(value,'constructionYearExact')?{constructionYearExact:attributes.constructionYearExact}:{}), view:attributes.view, ceilingHeight:attributes.ceilingHeight,
    heatingType:attributes.heatingType, insulated:attributes.insulated, energyRating:attributes.energyRating,
    airConditioning:attributes.airConditioning, privateGarden:attributes.privateGarden,
    solarPanels:attributes.solarPanels, parkingType:attributes.parkingType, parkingTypes:attributes.parkingTypes,
    ...(Object.hasOwn(value,'hideStreet')?{hideStreet:attributes.hideStreet}:{}),...(Object.hasOwn(value,'hideHouseNumber')?{hideHouseNumber:attributes.hideHouseNumber}:{}),
    ...(Object.hasOwn(value,'isAttic')?{isAttic:attributes.isAttic}:{}),...(Object.hasOwn(value,'energyRatingScheme')?{energyRatingScheme:attributes.energyRatingScheme}:{}),
    balcony: attributes.balcony, elevator: ['Ház','Telek'].includes(type) ? false : inputBoolean(value.elevator), images, ...(value.photoCapacity!=null?{photoCapacity:normalizePhotoCapacity(value.photoCapacity)}:{}), ...(photoPurchaseCredits!=null?{photoPurchaseCredits}:{}), archived: inputBoolean(value.archived)
  };
}
function searchToApi(value,preserveOriginal=false) {
  const type = inputText(value.type) || 'Lakás';
  // Frozen requests must reach the server's receipt-first lookup unchanged.
  // A genuinely new request still receives authoritative whole-room validation.
  const attributes = normalizeSearchAttributes({...value,type,...(preserveOriginal?{minRooms:null,maxRooms:null}:{})},{strict:true});
  const minPrice = inputNumber(value.minPrice, 'minimumár', true), maxPrice = inputNumber(value.maxPrice, 'maximumár', true);
  const publicPrice=inputNumber(value.publicMaxPrice,'publikus maximumár',true);
  if(publicPrice!=null&&(publicPrice<=0||publicPrice>1000000||maxPrice!=null&&publicPrice>maxPrice||minPrice!=null&&publicPrice<minPrice))throw new Error('A publikus maximumár a minimumár és a saját maximumár közé essen.');
  const locations = entityLocations(value, 'search', true);
  const minArea = inputNumber(value.minArea, 'minimum alapterület', true), maxArea = inputNumber(value.maxArea, 'maximum alapterület', true);
  const legacyCommercial=isCommercialProperty(type)&&preserveOriginal&&!Object.hasOwn(value,'commercialTypes');
  const minRooms = !hasRoomParameters(type)&&!legacyCommercial?null:inputNumber(value.minRooms, 'minimum szobaszám', true), maxRooms = !hasRoomParameters(type)&&!legacyCommercial?null:inputNumber(value.maxRooms, 'maximum szobaszám', true);
  for (const [min,max] of [[minPrice,maxPrice],[minArea,maxArea],[minRooms,maxRooms]]) {
    if ((min != null && min < 0) || (max != null && max <= 0) || (min != null && max != null && min > max)) throw new Error('A minimum érték nem lehet nagyobb a maximumnál; a korlátok érvényes számok legyenek.');
  }
  return {
    title: inputText(value.title), locationIds:locations.map(location=>location.id), city:locations[0].city, districts:locations.filter(location=>location.city===locations[0].city&&location.district).map(location=>location.district), description: inputText(value.description), type: inputText(value.type) || 'Lakás',
    minPrice: minPrice == null ? null : Math.round(minPrice * MILLION), maxPrice: maxPrice == null ? null : Math.round(maxPrice * MILLION),
    ...(Object.hasOwn(value,'publicMaxPrice')?{publicMaxPrice:publicPrice==null?null:Math.round(publicPrice*MILLION)}:{}),
    minArea, maxArea, minRooms, maxRooms,
    ...(isLandProperty(type)?Object.fromEntries(LAND_SEARCH_FIELDS.map(field=>[field,attributes[field]])):{}),
    ...((!preserveOriginal||Object.hasOwn(value,'commercialTypes'))&&isCommercialProperty(type)?{commercialTypes:attributes.commercialTypes}:{}),
    conditions:attributes.conditions, buildings:attributes.buildings, constructionAges:attributes.constructionAges,
    views:attributes.views, ceilingHeight:attributes.ceilingHeight, floors:attributes.floors, heatingTypes:attributes.heatingTypes,
    excludeTopFloor:attributes.excludeTopFloor, excludeGroundFloorAndBelow:attributes.excludeGroundFloorAndBelow,
    ...(!preserveOriginal||Object.hasOwn(value,'higherFloorWithElevator')?{higherFloorWithElevator:attributes.higherFloorWithElevator}:{}),
    airConditioning:attributes.airConditioning, privateGarden:attributes.privateGarden,
    ...(Object.hasOwn(value,'atticPreference')?{atticPreference:attributes.atticPreference}:{}),...(Object.hasOwn(value,'minEnergyRating')?{minEnergyRating:attributes.minEnergyRating}:{}),
    balcony: ['Ház','Telek'].includes(type) ? false : inputBoolean(value.balcony), elevator: ['Ház','Telek'].includes(type) ? false : inputBoolean(value.elevator), moveIn: isLandProperty(type)?'':inputText(value.moveIn), financing: inputText(value.financing), archived: inputBoolean(value.archived)
  };
}
function reportSummaries(values) {
  const unique=new Map();
  for(const item of Array.isArray(values)?values:[]) {
    if(!['property','search'].includes(item?.entityKind)||typeof item.entityId!=='string'||!item.entityId||!REPORT_REASON_OPTIONS.some(option=>option.value===item.reason))continue;
    const value={entityKind:item.entityKind,entityId:item.entityId,reason:item.reason};
    unique.set(JSON.stringify(value),value);
  }
  return [...unique.values()];
}
const matchDetailKeys=new Set(['location','type','price','rooms','area','condition','floor','excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden','elevator','balcony','building','heatingType','atticPreference','minEnergyRating','constructionAge','ceilingHeight','view','commercialType','landType','landPosition','landZone','maxBuildability','maxBuildingHeight','minBuildability','minBuildingHeight','landElectricity','landWater','landGas','landSewer']);
function matchDetailsFromApi(value) {
  if(!Array.isArray(value))return [];
  return value.filter(item=>item&&matchDetailKeys.has(item.key)&&typeof item.matches==='boolean'
    &&['label','expected','actual'].every(field=>typeof item[field]==='string')).slice(0,30)
    .map(({key,label,expected,actual,matches})=>({key,label:label.slice(0,80),expected:expected.slice(0,3000),actual:actual.slice(0,3000),matches}));
}
function decisionMetadataFromApi(value={}) {
  const validDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?value:null;
  const validId=value=>typeof value==='string'&&value.trim()&&value.length<=200?value:null;
  return {myDecisionId:validId(value.myDecisionId),myDecisionAt:validDate(value.myDecisionAt),
    myDecision:['liked','passed'].includes(value.myDecision)?value.myDecision:null,
    oppositeDecisionId:validId(value.oppositeDecisionId),oppositeDecisionAt:validDate(value.oppositeDecisionAt),
    oppositeDecisionLiked:typeof value.oppositeDecisionLiked==='boolean'?value.oppositeDecisionLiked:null};
}
function candidateFromApi(item,activeKind) {
  const rawProperty=item.property,rawSearch=item.search||item.searchRequest;
  const propertyId=String(item.propertyId??rawProperty?.id??''),searchId=String(item.searchId??item.searchRequestId??rawSearch?.id??'');
  const property=activeKind==='search';
  const entity=property?propertyFromApi(rawProperty||item):searchFromApi(rawSearch||item);
  const score=Math.round(Number(item.compatibilityScore??item.score??100));
  return {...entity,...decisionMetadataFromApi(item),...(['rejected','inactive'].includes(item.status)?{status:item.status,rejectedAt:typeof item.rejectedAt==='string'&&Number.isFinite(Date.parse(item.rejectedAt))?item.rejectedAt:null}:{}),kind:property?'property':'search',score,isExact:item.isExact??score===100,searchSpecificity:Number(item.searchSpecificity??entity.searchSpecificity??0),valueForMoney:Number(item.valueForMoney??0),reasons:clone(item.reasons||[]),matchDetails:matchDetailsFromApi(item.matchDetails),pair:{propertyId,searchId},likedYou:!!(item.likedYou??item.hasLiked),
    ...(typeof item.incomingDecisionId==='string'&&item.incomingDecisionId.trim()?{incomingDecisionId:item.incomingDecisionId,...(Object.hasOwn(item,'incomingSeenAt')?{incomingSeenAt:typeof item.incomingSeenAt==='string'&&Number.isFinite(Date.parse(item.incomingSeenAt))?item.incomingSeenAt:null}:{})}:{}),
    ...(typeof item.expiresAt==='string'&&Number.isFinite(Date.parse(item.expiresAt))?{expiresAt:item.expiresAt}:{}),...(typeof item.isExpired==='boolean'?{isExpired:item.isExpired}:{}),
    ...(typeof item.likedAt==='string'&&Number.isFinite(Date.parse(item.likedAt))?{likedAt:item.likedAt}:{})};
}
function requestedPageCursor(value){if(value==null)return null;if(typeof value!=='string'||!value.trim()||value.length>4096||/[\u0000-\u001f\u007f]/.test(value))throw new Error('Érvénytelen lapozási kurzor.');return value;}
function pageSnapshotFromApi(value){return {...(Object.hasOwn(value||{},'nextCursor')?{nextCursor:typeof value.nextCursor==='string'&&value.nextCursor.trim()&&value.nextCursor.length<=4096&&!/[\u0000-\u001f\u007f]/.test(value.nextCursor)?value.nextCursor:null}:{}),...(typeof value?.snapshotAt==='string'&&Number.isFinite(Date.parse(value.snapshotAt))?{snapshotAt:value.snapshotAt}:{})};}
const notificationPages = new Set(['incoming','messages','insights','credits','photos','discover']);
const notificationReference = value => typeof value==='string'&&value.trim()&&value.length<=200?value:null;
function notificationTargetFromApi(value,kind='') {
  if(!value||typeof value!=='object'||Array.isArray(value))return ['like_refund','feedback_refund','credit_added'].includes(kind)?{page:'credits',entityKind:null,entityId:null,propertyId:null,searchRequestId:null,matchId:null}:null;
  if(!notificationPages.has(value.page))return null;
  return {page:value.page,entityKind:['property','search'].includes(value.entityKind)?value.entityKind:null,entityId:notificationReference(value.entityId),propertyId:notificationReference(value.propertyId),searchRequestId:notificationReference(value.searchRequestId),matchId:notificationReference(value.matchId)};
}
function notificationFromApi(value={}) {
  const kind=String(value.kind||'');
  const result={id:String(value.id),kind,amount:Number(value.amount||0),text:String(value.text||''),decisionId:value.decisionId==null?null:String(value.decisionId),feedbackPackageId:value.feedbackPackageId==null?null:String(value.feedbackPackageId),createdAt:value.createdAt,readAt:value.readAt??null,target:notificationTargetFromApi(value.target,kind)};
  if(Number.isSafeInteger(value.unreadCount)&&value.unreadCount>=0)result.unreadCount=value.unreadCount;
  return result;
}
function notificationContextFromApi(value={}) {
  const notification=notificationFromApi(value.notification),target=notificationTargetFromApi(value.target??notification.target,notification.kind);
  let item=null;
  if(value.available===true&&['incoming_like','incoming_expiring'].includes(notification.kind)&&target?.page==='incoming'&&target.entityKind&&target.entityId&&value.item){
    const raw=value.item,candidate=candidateFromApi(raw,target.entityKind);
    if(candidate.kind==='property')candidate.address='';
    item={...candidate,likedYou:true,likedAt:raw.likedAt,myDecision:['liked','passed'].includes(raw.myDecision)?raw.myDecision:null,matchId:raw.matchId==null?null:String(raw.matchId),compatible:raw.compatible!==false};
  }
  const available=value.available===true&&!!target&&(target.page!=='incoming'||!!item);
  return {notification,available,target,canActivate:available&&value.canActivate===true&&!!target.entityKind&&!!target.entityId,item};
}
const feedbackReason=reason=>FEEDBACK_OPTIONS.find(option=>option.value===reason);
const feedbackCount=value=>Number.isFinite(Number(value))?Math.max(0,Math.trunc(Number(value))):0;
function feedbackId(value,label='azonosító') {
  if(typeof value!=='string'||!value.trim())throw new Error(`Érvénytelen ${label}.`);
  return value.trim();
}
function feedbackPackageFromApi(value) {
  if(!value||typeof value!=='object')return null;
  const size=feedbackCount(value.size),receivedCount=feedbackCount(value.receivedCount);
  return {id:String(value.id??''),size,receivedCount,remaining:Math.max(0,size-receivedCount),enabled:value.enabled===true,
    createdAt:value.createdAt,expiresAt:value.expiresAt,refundedAt:value.refundedAt??null,refundedCredits:feedbackCount(value.refundedCredits),
    status:['active','completed','expired'].includes(value.status)?value.status:'expired'};
}
function feedbackPromptFromApi(value) {
  if(!value||typeof value!=='object'||typeof value.id!=='string'||!value.id||typeof value.propertyId!=='string'||!value.propertyId)return null;
  const sellerFirstName=publicUserFirstName({firstName:value.sellerFirstName});
  return {id:value.id,propertyId:value.propertyId,sellerFirstName,title:feedbackTitle({firstName:sellerFirstName}),question:FEEDBACK_QUESTION,
    options:FEEDBACK_OPTIONS.map(option=>({...option})),expiresAt:value.expiresAt};
}
function propertyInsightsFromApi(value) {
  const stats=value?.stats||{},feedback=value?.feedback||{};
  const items=rows(feedback.items).filter(item=>feedbackReason(item.reason)&&item.reason!=='decline').map(item=>({
    id:String(item.id??''),reason:item.reason,label:feedbackReason(item.reason).label,createdAt:item.createdAt
  }));
  const counts=new Map(rows(feedback.reasonCounts).filter(item=>feedbackReason(item.reason)&&item.reason!=='decline').map(item=>[item.reason,feedbackCount(item.count)]));
  return {propertyId:String(value?.propertyId??''),stats:{uniqueViewers:feedbackCount(stats.uniqueViewers),buyerLikes:feedbackCount(stats.buyerLikes),sellerLikes:feedbackCount(stats.sellerLikes),matchedViewers:feedbackCount(stats.matchedViewers),matchRate:Math.max(0,Math.min(100,Number(stats.matchRate)||0))},
    feedback:{total:feedbackCount(feedback.total),items,reasonCounts:FEEDBACK_OPTIONS.filter(option=>option.value!=='decline').map(option=>({reason:option.value,label:option.label,count:counts.get(option.value)||0})),offset:feedbackCount(feedback.offset),limit:feedbackCount(feedback.limit||50),hasMore:feedback.hasMore===true},
    activePackage:feedbackPackageFromApi(value?.activePackage),packages:rows(value?.packages).slice(0,20).map(feedbackPackageFromApi).filter(Boolean),
    packageSizes:[...FEEDBACK_PACKAGE_SIZES],durationDays:14,creditCostPerFeedback:1};
}
function searchInsightsFromApi(value) {
  const stats=value?.stats||{};
  return {searchRequestId:String(value?.searchRequestId??''),stats:{uniqueViewers:feedbackCount(stats.uniqueViewers),sellerLikes:feedbackCount(stats.sellerLikes),buyerLikes:feedbackCount(stats.buyerLikes),matchedViewers:feedbackCount(stats.matchedViewers),matchRate:Math.max(0,Math.min(100,Number(stats.matchRate)||0))}};
}
function feedbackScenarioFromApi(value) {
  if(value?.available!==true||!['buyer','seller'].includes(value.role))return {available:false};
  return {available:true,role:value.role,propertyId:String(value.propertyId??''),searchId:String(value.searchId??''),
    buyerEmail:String(value.buyerEmail??''),sellerEmail:String(value.sellerEmail??''),feedbackReady:value.feedbackReady===true};
}
function messageFromApi(value) {
  return { ...clone(value), id: String(value.id), senderId: String(value.senderId ?? value.userId ?? ''), text: value.text ?? value.body ?? '', createdAt: value.createdAt };
}
function matchFromApi(value,viewerId) {
  if (!value) return null;
  const partner = value.partner || value.contact || value.otherUser || {};
  const {searchRequest:_legacySearch,propertySeenAt:_propertySeenAt,searchSeenAt:_searchSeenAt,...safe}=clone(value);
  const rawScore=Object.hasOwn(value,'score')?value.score:value.compatibilityScore,score=typeof rawScore==='number'&&Number.isFinite(rawScore)?Math.max(0,Math.min(100,Math.round(rawScore))):null;
  return {
    ...safe, id: String(value.id), seenAt:typeof value.seenAt==='string'?value.seenAt:null,
    score,isExact:score!==null&&value.isExact===true,compatible:typeof value.compatible==='boolean'?value.compatible:null,
    property: propertyFromApi(value.property), search: searchFromApi(value.search ?? value.searchRequest,String((value.search??value.searchRequest)?.ownerId)===viewerId),
    partner: { ...clone(partner), accountType:normalizeAccountType(partner.accountType), id: String(partner.id ?? partner.userId ?? ''), name: partner.name || partner.displayName || '', avatar: partner.avatar || initials(partner.name || partner.displayName), email: partner.email || '', phone: partner.phone || partner.phoneNumber || '' },
    messages: value.messagesIncluded===false?[]:rows(value.messages).map(messageFromApi), unread: Number(value.unread ?? value.unreadCount ?? 0),
    ...(Object.hasOwn(value,'lastMessage')?{lastMessage:value.lastMessage&&typeof value.lastMessage==='object'&&!Array.isArray(value.lastMessage)?messageFromApi(value.lastMessage):null}:{})
  };
}

// The same account projection is used by a full workspace snapshot and the
// rare balance/activity-only reconciliation after a concurrent receipt/read.
// A summary intentionally has no empty placeholder entity or history arrays.
function profileSummaryFromApi(profile) {
  const user=profile.user||profile,rawActive=profile.active||profile.activeEntity;
  const active=rawActive?{kind:String(rawActive.kind).toLowerCase()==='property'?'property':'search',id:String(rawActive.id??rawActive.entityId??'')||null}:
    {kind:String(profile.activeKind).toLowerCase()==='property'?'property':'search',id:profile.activeEntityId==null?null:String(profile.activeEntityId)};
  return {
    user:{accountType:normalizeAccountType(user.accountType),id:String(user.id),...normalizeUserNames(user),name:userDisplayName(user),email:user.email||'',phone:user.phone||user.phoneNumber||'',avatar:user.avatar||initials(userDisplayName(user)),...(typeof user.emailVerified==='boolean'?{emailVerified:user.emailVerified}:{})},
    credits:Number(profile.credits??profile.creditBalance??profile.balance??user.credits??0),active,createdAt:user.createdAt,
    unreadNotificationCount:Number(profile.unreadNotificationCount??user.unreadNotificationCount??0),
    newNotificationCount:Math.max(0,Number(profile.newNotificationCount??user.newNotificationCount??0)||0),
    notificationLastVisitAt:typeof profile.notificationLastVisitAt==='string'?profile.notificationLastVisitAt:null,
    ...(Array.isArray(profile.profileActivity)?{profileActivity:profile.profileActivity.filter(row=>row&&['property','search'].includes(row.kind)&&typeof row.id==='string'&&row.id).map(row=>({kind:row.kind,id:row.id,...Object.fromEntries(['pendingIncomingLikeCount','unreadMessageCount','unseenMatchCount'].map(key=>[key,Math.max(0,Math.trunc(Number(row[key])||0))])),...Object.fromEntries(['totalMatchCount','conversationCount','unseenIncomingLikeCount'].filter(key=>Number.isSafeInteger(row[key])&&row[key]>=0).map(key=>[key,row[key]]))}))}:{}),
    pendingIncomingLikeCount:Math.max(0,Math.trunc(Number(profile.pendingIncomingLikeCount??user.pendingIncomingLikeCount??0)||0)),
    likeCost:active?.id?likeCost(user.accountType,active.kind):0
  };
}
function decisionActivityFromApi(value,kind,id) {
  if(!value||typeof value!=='object'||Array.isArray(value)||!['property','search'].includes(kind)||typeof id!=='string'||!id||id.length>200||value.kind!==kind||value.id!==id)return null;
  const fields=['pendingIncomingLikeCount','unseenMatchCount','totalMatchCount','unseenIncomingLikeCount'].filter(key=>Number.isSafeInteger(value[key])&&value[key]>=0);
  return fields.length?{kind,id:String(id),...Object.fromEntries(fields.map(key=>[key,value[key]]))}:null;
}
function decisionNotificationSummaryFromApi(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)||!['unreadCount','newCount'].every(key=>Number.isSafeInteger(value[key])&&value[key]>=0)
    ||!(value.visitedAt===null||typeof value.visitedAt==='string'&&value.visitedAt.length<=64&&Number.isFinite(Date.parse(value.visitedAt))))return null;
  return {unreadCount:value.unreadCount,newCount:value.newCount,visitedAt:value.visitedAt};
}
function emailVerificationRequired(){const error=new Error('Előbb erősítsd meg az email-címedet az emailben kapott kóddal.');error.code='EMAIL_VERIFICATION_REQUIRED';error.status=403;return error;}
function supersededEmailSession(){const error=new Error('A munkamenet időközben megváltozott. Jelentkezz be újra.');error.code='AUTH_ATTEMPT_SUPERSEDED';return error;}
function pendingEmailUser(value){
  if(!value||typeof value.id!=='string'||!value.id||value.id.length>200||typeof value.email!=='string'||!value.email||value.email.length>254||/[\u0000-\u001f]/.test(value.email))return null;
  return {id:value.id,email:value.email};
}

export class ApiModel {
  constructor(config) { this.mode = 'api'; this.baseUrl = apiBase(config.baseUrl); this.token = config.token; this.active = null; this.userId = null; this.feedbackScenarioCapability = undefined;this.verificationRequired=config.verificationRequired===true;this.pendingUser=this.verificationRequired?pendingEmailUser(config.pendingUser):null;this.deliveryAvailable=config.deliveryAvailable===true; }
  async call(path, method, body, options) {
    if(this.verificationRequired&&!['/auth/verify-email','/auth/verify-email-link','/auth/resend-verification','/auth/verification-status'].includes(path))throw emailVerificationRequired();
    let nonce;try{nonce=globalThis.localStorage?.getItem(AUTH_ATTEMPT_KEY);}catch{}
    try{return await request(this.baseUrl, this.token, path, method, body, options);}
    catch(error){
      if(error.code==='EMAIL_VERIFICATION_REQUIRED'){
        try{const config=readConfig();if(config?.token===this.token&&config.baseUrl===this.baseUrl&&globalThis.localStorage?.getItem(AUTH_ATTEMPT_KEY)===nonce){this.verificationRequired=true;globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({...config,verificationRequired:true}));}}catch{}
      }
      throw error;
    }
  }
  async getEmailVerificationStatus({signal}={}) {
    const value=await this.call('/auth/verification-status','GET',undefined,{signal});requireCurrentRead(signal);
    if(typeof value?.email!=='string'||value.email.length>254||typeof value.emailVerified!=='boolean'||typeof value.verificationRequired!=='boolean'||typeof value.deliveryAvailable!=='boolean')throw new Error('Az email-megerősítés állapota nem olvasható.');
    return {email:value.email,emailVerified:value.emailVerified,verificationRequired:value.verificationRequired,deliveryAvailable:value.deliveryAvailable};
  }
  async verifyEmailCode(code) {
    if(typeof code!=='string'||!/^\d{6}$/.test(code))throw new Error('Add meg az emailben kapott 6 számjegyű kódot.');
    return await this.confirmEmail('/auth/verify-email',{code});
  }
  async verifyEmailLink(token) {
    if(typeof token!=='string'||!/^[A-Za-z0-9_-]{32,1024}$/.test(token))throw new Error('Ez a hivatkozás érvénytelen vagy lejárt. Kérj újat.');
    return await this.confirmEmail('/auth/verify-email-link',{token});
  }
  async confirmEmail(path,payload) {
    const config=readConfig();if(!config||config.token!==this.token||config.baseUrl!==this.baseUrl)throw supersededEmailSession();
    // Confirmation continues this login generation. A different login/logout
    // or a sibling's completed verification invalidates its captured receipt.
    const storage=globalThis.localStorage,attempt={storage,attempt:storage.getItem(AUTH_ATTEMPT_KEY),initialConfig:storage.getItem(API_CONFIG_KEY)},oldToken=this.token;
    const result=await request(this.baseUrl,oldToken,path,'POST',payload);requireCurrentAuthAttempt(attempt);
    const token=result?.accessToken,user=pendingEmailUser(result?.user);
    if(result?.verified!==true||result.verificationRequired!==false||result.user?.emailVerified!==true||typeof token!=='string'||!token||!user||(this.pendingUser?.id||this.userId)&&(this.pendingUser?.id||this.userId)!==user.id)throw new Error('Az email-megerősítésről nem érkezett érvényes visszaigazolás.');
    try{attempt.storage.setItem(API_CONFIG_KEY,JSON.stringify({baseUrl:this.baseUrl,token}));}catch{throw new Error('A megerősített munkamenetet nem sikerült menteni. Jelentkezz be újra.');}
    this.token=token;this.verificationRequired=false;this.pendingUser=null;this.userId=user.id;
    return {verified:true,model:this,user,authNonce:attempt.attempt};
  }
  async findLocations(query, limit = 8, {kind = 'search',signal} = {}) {
    requireCurrentRead(signal);
    if (!['search','property'].includes(kind)) throw new Error('Érvénytelen helyszínválasztó-típus.');
    const count = Number.isFinite(Number(limit)) ? Math.max(0,Math.min(50,Math.trunc(Number(limit)))) : 8;
    if (!String(query ?? '').trim() || !count) return [];
    const parameters = new URLSearchParams({q:String(query).slice(0,120),limit:String(count),kind});
    const result = await this.call('/locations?' + parameters,'GET',undefined,{signal});
    requireCurrentRead(signal);
    const locations = registerLocations(rows(result));
    return locations.filter(location => kind === 'search' || isPropertyLocation(location)).slice(0,count);
  }
  async findStreets(query, locationId, limit = 8, {signal} = {}) {
    requireCurrentRead(signal);
    const location = getLocation(locationId);
    const count = Number.isFinite(Number(limit)) ? Math.max(0,Math.min(50,Math.trunc(Number(limit)))) : 8;
    if (!isPropertyLocation(location) || !String(query ?? '').trim() || !count) return [];
    const parameters = new URLSearchParams({q:String(query).slice(0,120),locationId,limit:String(count)});
    const result = await this.call('/streets?' + parameters,'GET',undefined,{signal});
    requireCurrentRead(signal);
    return registerLocations(rows(result))
      .filter(street => streetBelongsToLocation(street,location)).slice(0,count);
  }
  async validatePropertyAddress(input,{signal}={}) {
    requireCurrentRead(signal);
    const location=getLocation(input?.locationId);
    if(!isPropertyLocation(location))throw new Error('Válassz érvényes települést vagy budapesti kerületet.');
    const mapped=hasNoPostalAddress(input),mapAddress=mapped?validateMapPropertyAddress(input):null;
    const payload=mapped?{...mapAddress,type:'Telek'}:{locationId:location.id,city:location.city,district:location.district||'',
      street:String(input.street||'').trim(),streetId:input.streetId||null,houseNumber:String(input.houseNumber||''),postalCode:String(input.postalCode||'').trim(),
      ...(photoPurchaseUuid(input.propertyId)?{propertyId:input.propertyId}:photoPurchaseUuid(input.creationRequestId)?{creationRequestId:input.creationRequestId}:{}),
      ...(typeof input.addressValidation==='string'&&input.addressValidation?{addressValidation:input.addressValidation}:{} )};
    const result=await this.call('/property-address/validate','POST',payload,{signal,cancelAcknowledgement:true});
    requireCurrentRead(signal);
    const resolved=getLocation(result?.locationId);
    if(mapped){
      if(!isPropertyLocation(resolved)||resolved.id!==location.id||result.noPostalAddress!==true||result.streetId!=null||result.street||result.houseNumber||result.postalCode)throw new Error('A térképes helyszín ellenőrzése érvénytelen választ adott. Próbáld újra.');
      const verified=validateMapPropertyAddress({...result,type:'Telek'});
      if(verified.mapLatitude!==mapAddress.mapLatitude||verified.mapLongitude!==mapAddress.mapLongitude)throw new Error('A térképes helyszín ellenőrzése eltérő pontot adott. Próbáld újra.');
      return verified;
    }
    if(!isPropertyLocation(resolved)||resolved.city!==location.city||location.district&&resolved.district!==location.district
      ||!isStreetId(result.streetId)||typeof result.street!=='string'||!result.street.trim()||result.street.length>180
      ||typeof result.houseNumber!=='string'||!result.houseNumber.trim()||result.houseNumber.length>32
      ||typeof result.postalCode!=='string'||result.postalCode!==''&&!/^[1-9][0-9]{3}$/.test(result.postalCode)
      ||typeof result.addressValidation!=='string'||!result.addressValidation||result.addressValidation.length>4096||!/^[a-zA-Z0-9_-]+$/.test(result.addressValidation)||!Number.isFinite(Date.parse(result.addressValidationExpiresAt)))
      throw new Error('A címellenőrzés érvénytelen választ adott. Próbáld újra.');
    return {locationId:resolved.id,city:resolved.city,district:resolved.district||'',street:result.street,
      streetId:result.streetId,houseNumber:result.houseNumber,postalCode:result.postalCode,addressValidation:result.addressValidation,addressValidationExpiresAt:new Date(result.addressValidationExpiresAt).toISOString()};
  }
  async getProfileSummary({signal}={}) {
    const profile=await this.call('/me','GET',undefined,{signal});requireCurrentRead(signal);
    // The calling view accepts this snapshot under its captured account and
    // active-profile scope. A late counter read must not itself undo a newer
    // acknowledged activation on the shared adapter.
    return profileSummaryFromApi(profile);
  }
  async getState({signal,includeLedger=true,includeDecisions=true}={}) {
    // Most pages need a fresh balance and owned profiles, not every historical
    // interest snapshot or credit entry. Keep the complete snapshot for callers
    // outside the workspace, and mark intentionally omitted history clearly.
    const ledgerLoaded=includeLedger!==false,requestDecisions=includeDecisions!==false;
    const [profile, entities, ledgerResponse] = await Promise.all([this.call('/me','GET',undefined,{signal}), this.call('/me/entities'+(requestDecisions?'':'?includeDecisions=false'),'GET',undefined,{signal}), ledgerLoaded?this.call('/credits/ledger','GET',undefined,{signal}):null]);
    requireCurrentRead(signal);
    const user = profile.user || profile;
    this.userId = String(user.id);
    const rawActive = entities.active || entities.activeEntity || profile.active || profile.activeEntity;
    const active = rawActive ? { kind: String(rawActive.kind).toLowerCase() === 'property' ? 'property' : 'search', id: String(rawActive.id ?? rawActive.entityId ?? '') || null } : { kind: String(profile.activeKind).toLowerCase() === 'property' ? 'property' : 'search', id: profile.activeEntityId == null ? null : String(profile.activeEntityId) };
    this.active = active;
    const decisionsLoaded=requestDecisions&&entities.decisionsIncluded!==false;
    return {
      ...profileSummaryFromApi(profile),active,
      properties: rows(entities.properties).map(value=>propertyFromApi(value,String(value.ownerId ?? value.userId ?? '')===this.userId)), searches: rows(entities.searches || entities.searchRequests).map(value=>searchFromApi(value,String(value.ownerId??value.userId??'')===this.userId)),
      decisions: decisionsLoaded?rows(entities.decisions || profile.decisions).map(d=>({...Object.fromEntries(Object.entries(clone(d)).filter(([key])=>key!=='searchRequest')),id:String(d.id),actorId:String(d.actorId),propertyId:String(d.propertyId),searchId:String(d.searchId??d.searchRequestId),property:propertyFromApi(d.property,String(d.property?.ownerId)===this.userId),search:searchFromApi(d.search??d.searchRequest,String((d.search??d.searchRequest)?.ownerId)===this.userId)})):[],decisionsLoaded,
      ledger: rows(ledgerResponse?.ledger || ledgerResponse).map(entry => ({ ...clone(entry), amount: Number(entry.amount ?? entry.delta ?? 0), description: entry.description || entry.reason || '', createdAt: entry.createdAt })),ledgerLoaded,
      likeCost:active?.id?likeCost(user.accountType,active.kind):0,
      reportedOwnerIds:[...new Set((Array.isArray(entities.reportedOwnerIds)?entities.reportedOwnerIds:[]).map(String))],
      reportedEntities:reportSummaries(entities.reportedEntities)
    };
  }
  async recommendations({includeApproximate=false,reviewRejected=false,cursor=null,signal}={}) {
    requireCurrentRead(signal);
    if (!this.active) await this.getState({signal,includeLedger:false,includeDecisions:false});
    const requestedActive=this.active?{...this.active}:null;
    if (!requestedActive?.id) return {active:null,items:[],hasApproximate:false,requiresApproximateConsent:false,stage:'empty'};
    const query=new URLSearchParams();if(includeApproximate===true)query.set('includeApproximate','true');if(reviewRejected===true){query.set('reviewRejected','true');const next=requestedPageCursor(cursor);if(next)query.set('cursor',next);}
    const response = await this.call('/feed'+(query.size?'?'+query:''),'GET',undefined,{signal});
    const rawActive=response?.active;
    const active=Object.hasOwn(response||{},'active')?(rawActive&&['property','search'].includes(rawActive.kind)&&rawActive.id!=null?{kind:rawActive.kind,id:String(rawActive.id)}:null):requestedActive;
    const items=rows(response).map(item=>{
      const candidate=candidateFromApi(item,requestedActive.kind);
      return candidate.kind==='search'?{...candidate,buyerName:item.buyerName||candidate.buyerName||'Érdeklődő',avatar:item.avatar||candidate.avatar||'É',financing:item.financing||candidate.financing}:candidate;
    });
    return {active,items,hasApproximate:!!response?.hasApproximate,requiresApproximateConsent:!!response?.requiresApproximateConsent,
      hasJudged:response?.hasJudged===true,hasRejected:response?.hasRejected===true,reviewRejected:response?.reviewRejected===true,...(reviewRejected===true?pageSnapshotFromApi(response):{}),
      stage:['exact','approximate','empty','paused'].includes(response?.stage)?response.stage:items.length?'exact':'empty'};
  }
  async feed(options={}) { return (await this.recommendations(options)).items; }
  async getListingContext(kind,key,{signal}={}) {
    if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
    const value=await this.call(`/listings/${kind}/${key}/context`,'GET',undefined,{signal});
    requireCurrentRead(signal);
    return listingContextFromApi(kind,value,key);
  }
  async getListingConnection(kind,key,{signal}={}) {
    if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
    const value=await this.call(`/listings/${kind}/${key}/connection`,'GET',undefined,{signal});
    requireCurrentRead(signal);
    return listingConnectionFromApi(kind,key,value);
  }
  async getListingEntry(kind,key,{signal,forDecision=false}={}) {
    if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
    const value=await this.call(`/listings/${kind}/${key}/entry${forDecision===true?'?forDecision=true':''}`,'GET',undefined,{signal});
    requireCurrentRead(signal);return listingEntryFromApi(kind,key,value);
  }
  async getListingProfiles(kind,key,{offset=0,limit=50,q='',rank=false,signal}={}) {
    if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
    const page=normalizeListingProfilePagination({offset,limit}),query=new URLSearchParams({offset:String(page.offset),limit:String(page.limit)}),search=String(q??'').trim();
    if(search.length>120)throw new Error('A keresés legfeljebb 120 karakter lehet.');
    if(search)query.set('q',search);
    if(rank===true)query.set('rank','true');
    const value=await this.call(`/listings/${kind}/${key}/profiles?${query}`,'GET',undefined,{signal});
    requireCurrentRead(signal);
    return listingProfilesFromApi(kind,value,page);
  }
  async getListingMap(kind,key,{signal}={}) {
    if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
    const value=await request(this.baseUrl,null,`/public/listings/${kind}/${key}/map`,'GET',undefined,{signal});
    requireCurrentRead(signal);
    return listingMapFromApi(kind,value);
  }
  async incomingLikes(options={}) {
    requireCurrentRead(options.signal);
    const {offset,limit}=normalizeIncomingPagination(options);
    const cursor=requestedPageCursor(options.cursor),query=new URLSearchParams({offset:String(offset),limit:String(limit)});if(cursor)query.set('cursor',cursor);
    const response=await this.call('/incoming-likes?'+query,'GET',undefined,{signal:options.signal});
    requireCurrentRead(options.signal);
    const rawActive=response?.active;
    const active=rawActive&&['property','search'].includes(rawActive.kind)&&rawActive.id!=null?{kind:rawActive.kind,id:String(rawActive.id)}:null;
    const items=active?rows(response).map(item=>{
      const candidate=candidateFromApi(item,active.kind);
      if(candidate.kind==='property')candidate.address='';
      return {...candidate,...(['rejected','inactive'].includes(item.status)?{status:item.status,rejectedAt:typeof item.rejectedAt==='string'&&Number.isFinite(Date.parse(item.rejectedAt))?item.rejectedAt:null}:{}),likedYou:true,likedAt:item.likedAt,myDecision:['liked','passed'].includes(item.myDecision)?item.myDecision:null,matchId:item.matchId==null?null:String(item.matchId),compatible:item.compatible!==false};
    }):[];
    return {active,items,total:Number(response?.total??items.length),offset:Number(response?.offset??offset),limit:Number(response?.limit??limit),hasMore:!!response?.hasMore,likeCost:Number(response?.likeCost??0),...pageSnapshotFromApi(response)};
  }
  async outgoingRequests(options={}) {
    requireCurrentRead(options.signal);
    const {offset,limit}=normalizeIncomingPagination(options),sort=options.sort??'status';
    if(!['status','date'].includes(sort))throw new Error('Válassz érvényes rendezést.');
    const cursor=requestedPageCursor(options.cursor),query=new URLSearchParams({offset:String(offset),limit:String(limit),sort});if(cursor)query.set('cursor',cursor);
    const response=await this.call('/outgoing-likes?'+query,'GET',undefined,{signal:options.signal});
    requireCurrentRead(options.signal);
    if(response?.sort!=null&&response.sort!==sort)throw new Error('A kérelmek rendezése időközben megváltozott.');
    const raw=response?.active,active=raw&&['property','search'].includes(raw.kind)&&raw.id!=null?{kind:raw.kind,id:String(raw.id)}:null;
    const validDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?value:null;
    const items=active?rows(response).map(item=>({...candidateFromApi(item,active.kind),likedYou:false,
      sentAt:validDate(item.sentAt??item.likedAt),likedAt:validDate(item.sentAt??item.likedAt),
      outgoingDecisionId:typeof item.outgoingDecisionId==='string'?item.outgoingDecisionId:null,
      recipientSeenAt:validDate(item.recipientSeenAt),rejectedAt:validDate(item.rejectedAt),
      status:['pending','rejected','expired'].includes(item.status)?item.status:item.replyDecision==='passed'?'rejected':item.isExpired?'expired':'pending',
      myDecision:'liked',replyDecision:['liked','passed'].includes(item.replyDecision)?item.replyDecision:null,
      charged:Number.isSafeInteger(item.charged)&&item.charged>=0?item.charged:0,refundedAt:validDate(item.refundedAt),
      matchId:typeof item.matchId==='string'?item.matchId:null,compatible:item.compatible!==false})):[];
    return {active,items,sort,total:Number(response?.total??items.length),offset:Number(response?.offset??offset),limit:Number(response?.limit??limit),hasMore:!!response?.hasMore,...pageSnapshotFromApi(response)};
  }
  async markIncomingLikesSeen(kind,id,decisionIds,{signal}={}) {
    if(!['property','search'].includes(kind)||typeof id!=='string'||!id.trim()||!Array.isArray(decisionIds)||decisionIds.length>500||decisionIds.some(value=>typeof value!=='string'||!value.trim()))throw new Error('Legfeljebb 500 megjelenített kapcsolatfelvételi kérelmet jelölhetsz megtekintettnek.');
    const requested=[...new Set(decisionIds)],allowed=new Set(requested);
    const value=await this.call('/incoming-likes/seen','POST',{kind,id,decisionIds:requested},{signal,cancelAcknowledgement:true});requireCurrentRead(signal);
    const activity=decisionActivityFromApi(value?.activity,kind,id);
    return {items:rows(value).filter(item=>typeof item?.id==='string'&&allowed.has(item.id)&&typeof item.seenAt==='string'&&Number.isFinite(Date.parse(item.seenAt))).map(item=>({id:item.id,seenAt:item.seenAt})),...(activity&&Object.hasOwn(activity,'unseenIncomingLikeCount')?{activity:{kind,id,unseenIncomingLikeCount:activity.unseenIncomingLikeCount}}:{})};
  }
  async notifications(options={}) {
    const {offset,limit}=normalizeIncomingPagination(options);
    const query=new URLSearchParams({offset:String(offset),limit:String(limit)});
    const response=await this.call('/notifications?'+query,'GET',undefined,{signal:options.signal});
    const items=rows(response).map(notificationFromApi);
    return {items,total:Number(response?.total??items.length),unreadCount:Number(response?.unreadCount??0),newCount:Math.max(0,Number(response?.newCount??0)||0),visitThrough:typeof response?.visitThrough==='string'?response.visitThrough:null,visitedAt:typeof response?.visitedAt==='string'?response.visitedAt:null,offset:Number(response?.offset??offset),limit:Number(response?.limit??limit),hasMore:!!response?.hasMore};
  }
  async markNotificationsVisited({through}={}) {
    if(typeof through!=='string'||!Number.isFinite(Date.parse(through)))throw new Error('Érvénytelen értesítési időpont.');
    const response=await this.call('/notifications/visit','POST',{through});
    return {newCount:Math.max(0,Number(response?.newCount??0)||0),visitedAt:typeof response?.visitedAt==='string'?response.visitedAt:null};
  }
  async markNotificationRead(id) {
    if(typeof id!=='string'||!id.trim())throw new Error('Érvénytelen értesítés.');
    return notificationFromApi(await this.call(`/notifications/${encodeURIComponent(id)}/read`,'PUT'));
  }
  async getNotificationContext(id,{signal}={}) {
    if(typeof id!=='string'||!id.trim())throw new Error('Érvénytelen értesítés.');
    return notificationContextFromApi(await this.call(`/notifications/${encodeURIComponent(id)}/context`,'GET',undefined,{signal}));
  }

  async getPropertyInsights(id,options={}) {
    id=feedbackId(id,'ingatlanazonosító');
    const {offset,limit}=normalizeIncomingPagination(options);
    return propertyInsightsFromApi(await this.call(`/properties/${encodeURIComponent(id)}/insights?${new URLSearchParams({offset:String(offset),limit:String(limit)})}`,'GET',undefined,{signal:options.signal}));
  }
  async getSearchInsights(id,{signal}={}) {
    id=feedbackId(id,'keresésazonosító');requireCurrentRead(signal);
    const value=await this.call(`/searches/${encodeURIComponent(id)}/insights`,'GET',undefined,{signal});requireCurrentRead(signal);
    return searchInsightsFromApi(value);
  }
  async getFeedbackScenario({signal}={}) {
    requireCurrentRead(signal);
    if(!hostedMode()||deploymentEnvironment()!=='test')return {available:false};
    if(this.feedbackScenarioCapability===undefined){
      try{const result=await this.call('/test/feedback-scenario','GET',undefined,{signal});requireCurrentRead(signal);this.feedbackScenarioCapability=feedbackScenarioFromApi(result);}
      catch(error){if(error.status!==404)throw error;this.feedbackScenarioCapability={available:false};}
    }
    return clone(this.feedbackScenarioCapability);
  }
  async resetFeedbackScenario() {
    if(!hostedMode()||deploymentEnvironment()!=='test')throw new Error('A visszajelzés-próba csak a tesztkörnyezetben érhető el.');
    const result=feedbackScenarioFromApi(await this.call('/test/feedback-scenario/reset','POST',{}));
    this.feedbackScenarioCapability=result;
    if(result.available)this.active={kind:result.role==='buyer'?'search':'property',id:result.role==='buyer'?result.searchId:result.propertyId};
    return clone(result);
  }
  async buyFeedbackPackage(id,size,requestId) {
    id=feedbackId(id,'ingatlanazonosító');
    if(!FEEDBACK_PACKAGE_SIZES.includes(Number(size)))throw new Error('Válassz 10, 20 vagy 50 visszajelzéses csomagot.');
    if(typeof requestId!=='string'||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).test(requestId)||/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(requestId))throw new Error('Érvénytelen vásárlási azonosító.');
    const result=await this.call(`/properties/${encodeURIComponent(id)}/feedback-packages`,'POST',{size:Number(size),requestId});
    return {package:feedbackPackageFromApi(result.package),charged:feedbackCount(result.charged),credits:feedbackCount(result.credits)};
  }
  async recordImpression(propertyId,searchId) {
    propertyId=feedbackId(propertyId,'ingatlanazonosító');searchId=feedbackId(searchId,'keresésazonosító');
    const result=await this.call('/impressions','POST',{propertyId,searchRequestId:searchId});
    return {recorded:result.recorded===true};
  }
  async pendingFeedback({signal}={}) { return feedbackPromptFromApi((await this.call('/feedback/pending','GET',undefined,{signal})).feedbackPrompt); }
  async answerFeedback(id,reason) {
    id=feedbackId(id,'visszajelzés-azonosító');
    if(!feedbackReason(reason))throw new Error('Válassz egy visszajelzési lehetőséget.');
    const result=await this.call(`/feedback/${encodeURIComponent(id)}`,'POST',{reason});
    return {accepted:result.accepted===true,alreadyAnswered:result.alreadyAnswered===true};
  }
  async decide(item, liked, {allowApproximate=false,resolveMatch=true,listingKey,expectedIncomingDecisionId}={}) {
    const counterpartKind=item.kind||(this.active?.kind==='property'?'search':'property');
    if(listingKey!=null&&!originFromListing(counterpartKind,listingKey))throw new Error('Érvénytelen hirdetésazonosító.');
    if(expectedIncomingDecisionId!=null&&(typeof expectedIncomingDecisionId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(expectedIncomingDecisionId)||/^0{8}(?:-0{4}){3}-0{12}$/.test(expectedIncomingDecisionId)))throw new Error('Érvénytelen kapcsolatfelvételi kérelem.');
    const result = await this.call('/decisions', 'POST', { propertyId: item.pair.propertyId, searchRequestId: item.pair.searchId, liked: inputBoolean(liked), ...(allowApproximate===true?{allowApproximate:true}:{}), ...(listingKey!=null?{listingKey}:{}),...(expectedIncomingDecisionId!=null?{expectedIncomingDecisionId:expectedIncomingDecisionId.toLowerCase()}:{}) });
    let match = result.match ? matchFromApi(result.match,this.userId) : null;
    const matchId = match?.id ?? (result.matchId == null ? null : String(result.matchId).trim() || null);
    if (!match && matchId && resolveMatch !== false) match = (await this.matches({activeOnly:true,matchId})).find(m => m.id === matchId) || null;
    const actorKind=counterpartKind==='property'?'search':'property',activity=decisionActivityFromApi(result.activity,actorKind,actorKind==='property'?item.pair.propertyId:item.pair.searchId),notificationSummary=decisionNotificationSummaryFromApi(result.notificationSummary);
    // The accepted write already carries the authoritative balance. Omit an
    // absent/invalid legacy total rather than inventing zero or rereading all
    // owned profiles just to obtain it. Thin inline matches explicitly say
    // that their existing conversation history has not been loaded.
    return { match, matchId, charged: Number(result.charged ?? result.creditsSpent ?? result.creditCost ?? 0),
      ...(Number.isSafeInteger(result.credits)&&result.credits>=0?{credits:result.credits}:{}),
      ...Object.fromEntries(['recorded','matchCreated'].filter(key=>typeof result[key]==='boolean').map(key=>[key,result[key]])),
      ...(typeof result.decisionId==='string'?{decisionId:result.decisionId,myDecisionId:result.decisionId}:{}),
      ...(['liked','passed'].includes(result.myDecision)?{myDecision:result.myDecision,myDecisionAt:typeof result.myDecisionAt==='string'?result.myDecisionAt:result.decidedAt??null}:{}),...(typeof result.decidedAt==='string'&&Number.isFinite(Date.parse(result.decidedAt))?{decidedAt:result.decidedAt}:{}),
      ...(activity?{activity}:{}),...(notificationSummary?{notificationSummary}:{}),
      feedbackPrompt:feedbackPromptFromApi(result.feedbackPrompt) };
  }
  async changeDecision(item,action,{requestId,resolveMatch=true,signal}={}) {
    if(!['resend','accept','release','reconsider'].includes(action)||typeof item?.myDecisionId!=='string'||!item.myDecisionId.trim()||item.myDecisionId.length>200||!item?.pair?.propertyId||!item.pair.searchId)throw new Error('Érvénytelen döntésmódosítás.');
    if(typeof requestId!=='string'||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(requestId)||/^0{8}-(?:0{4}-){3}0{12}$/.test(requestId))throw new Error('Érvénytelen döntésmódosítási azonosító.');
    const counterpartKind=item.kind||(this.active?.kind==='property'?'search':'property'),actorKind=counterpartKind==='property'?'search':'property';
    const result=await this.call(`/decisions/${encodeURIComponent(item.myDecisionId)}/change`,'POST',{action,requestId:requestId.toLowerCase()},{signal});
    let match=result.match?matchFromApi(result.match,this.userId):null;
    const matchId=match?.id??(result.matchId==null?null:String(result.matchId).trim()||null);
    if(!match&&matchId&&resolveMatch!==false)match=(await this.matches({activeOnly:true,matchId})).find(m=>m.id===matchId)||null;
    const activity=decisionActivityFromApi(result.activity,actorKind,actorKind==='property'?item.pair.propertyId:item.pair.searchId),notificationSummary=decisionNotificationSummaryFromApi(result.notificationSummary);
    return {match,matchId,charged:Number(result.charged??result.creditsSpent??result.creditCost??0),
      ...(Number.isSafeInteger(result.credits)&&result.credits>=0?{credits:result.credits}:{}),
      ...Object.fromEntries(['recorded','matchCreated'].filter(key=>typeof result[key]==='boolean').map(key=>[key,result[key]])),
      sourceDecisionId:typeof result.sourceDecisionId==='string'?result.sourceDecisionId:item.myDecisionId,
      decisionId:typeof result.decisionId==='string'?result.decisionId:null,myDecisionId:typeof result.decisionId==='string'?result.decisionId:null,myDecisionAt:typeof result.myDecisionAt==='string'&&Number.isFinite(Date.parse(result.myDecisionAt))?result.myDecisionAt:action!=='release'&&typeof result.decidedAt==='string'&&Number.isFinite(Date.parse(result.decidedAt))?result.decidedAt:null,myDecision:['liked','passed'].includes(result.myDecision)?result.myDecision:null,
      decidedAt:typeof result.decidedAt==='string'&&Number.isFinite(Date.parse(result.decidedAt))?result.decidedAt:null,action,
      ...(activity?{activity}:{}),...(notificationSummary?{notificationSummary}:{}),feedbackPrompt:feedbackPromptFromApi(result.feedbackPrompt)};
  }
  async getDiscoveryAlerts(kind,id,{signal}={}) {
    requireCurrentRead(signal);
    if(kind==null&&id==null){
      const response=await this.call('/discovery-alerts','GET',undefined,{signal});requireCurrentRead(signal);
      return {items:rows(response).filter(row=>['property','search'].includes(row.kind)&&typeof row.id==='string'&&row.id&&row.enabled===true).map(({kind,id})=>({kind,id,enabled:true}))};
    }
    if(!['property','search'].includes(kind)||typeof id!=='string'||!id.trim()||id.length>200)throw new Error('Érvénytelen profil.');
    const value=await this.call(`/discovery-alerts/${kind}/${encodeURIComponent(id)}`,'GET',undefined,{signal});requireCurrentRead(signal);
    return {kind,id,enabled:value?.enabled===true};
  }
  async setDiscoveryAlerts(kind,id,enabled) {
    if(!['property','search'].includes(kind)||typeof id!=='string'||!id.trim()||id.length>200||typeof enabled!=='boolean')throw new Error('Érvénytelen értesítési beállítás.');
    const value=await this.call(`/discovery-alerts/${kind}/${encodeURIComponent(id)}`,'PUT',{enabled});
    return {kind,id,enabled:value?.enabled===true};
  }
  async getListingPauseInfo(kind,id,{signal}={}) {
    const route=listingPauseRoute(kind,id);requireCurrentRead(signal);
    const value=await this.call(route,'GET',undefined,{signal});requireCurrentRead(signal);
    return listingPauseReceipt(value,kind,id);
  }
  async setListingPaused(kind,id,paused,{signal}={}) {
    const route=listingPauseRoute(kind,id);
    if(typeof paused!=='boolean')throw new Error('Érvénytelen hirdetésállapot.');requireCurrentRead(signal);
    const value=await this.call(route,'POST',{paused},{signal,cancelAcknowledgement:true});requireCurrentRead(signal);
    const receipt=listingPauseReceipt(value,kind,id,{requireEntity:true,ownerId:this.userId});
    if(receipt.paused!==paused)throw new Error('A hirdetés állapotáról nem érkezett érvényes visszaigazolás.');return receipt;
  }
  async activate(kind, id) { const result = await this.call('/me/active', 'PUT', { kind, id }); this.active = { kind, id }; return result; }
  async attachPropertyPhotos(id,{images}={}, {signal}={}) {
    if(typeof id!=='string'||!id.trim()||id.length>200)throw new Error('Érvénytelen ingatlanazonosító.');
    const result=await this.call(`/properties/${encodeURIComponent(id)}/photos`,'PUT',{images:propertyImages(images,{requireArray:true})},{signal,cancelAcknowledgement:true}),property=propertyFromApi(result,true);
    if(!property||property.id!==id||this.userId&&property.ownerId!==this.userId)throw new Error('A fényképek csatolásáról nem érkezett érvényes visszaigazolás.');return property;
  }
  async findPropertyCreation(creationRequestId,{signal}={}) {
    if(!photoPurchaseUuid(creationRequestId))throw new Error('Érvénytelen létrehozási azonosító.');requireCurrentRead(signal);
    let raw;try{raw=await this.call(`/properties/creation-receipts/${creationRequestId.toLowerCase()}`,'GET',undefined,{signal});}catch(error){requireCurrentRead(signal);if(error.status===404)return null;throw error;}
    requireCurrentRead(signal);if(typeof raw?.id!=='string'||!raw.id.trim()||raw.id.length>200)throw new Error('A létrehozott hirdetés szerveroldali visszaigazolása érvénytelen.');const property=propertyFromApi(raw,true);
    if(!property||!property.id||this.userId&&property.ownerId!==this.userId)throw new Error('A létrehozott hirdetés szerveroldali visszaigazolása érvénytelen.');return property;
  }
  async getPhotoPurchase(id,purchaseId,{signal}={}) {
    const path=photoPurchaseTarget(id,purchaseId);requireCurrentRead(signal);
    const result=await this.call(path,'GET',undefined,{signal});requireCurrentRead(signal);
    return photoPurchaseReceipt(result,id,purchaseId,this.userId);
  }
  async payPhotoPurchaseCredits(id,purchaseId,{requestId,signal}={}) {
    const path=photoPurchaseTarget(id,purchaseId,requestId);if(!photoPurchaseUuid(requestId))throw new Error('Érvénytelen fizetési azonosító.');
    const result=await this.call(path+'/credits','POST',{requestId:requestId.toLowerCase()},{signal,cancelAcknowledgement:true});
    return photoPurchaseReceipt(result,id,purchaseId,this.userId);
  }
  async checkoutPhotoPurchase(id,purchaseId,{requestId,signal}={}) {
    const path=photoPurchaseTarget(id,purchaseId,requestId);if(!photoPurchaseUuid(requestId))throw new Error('Érvénytelen fizetési azonosító.');
    const result=await this.call(path+'/checkout','POST',{requestId:requestId.toLowerCase()},{signal,cancelAcknowledgement:true});
    if(result?.purchaseId!==purchaseId||result.orderId!=null&&!photoPurchaseUuid(result.orderId))throw new Error('A képhelyek fizetési válasza érvénytelen.');
    if(result.paid===true&&result.checkoutUrl==null)return{purchaseId,orderId:result.orderId??null,paid:true,checkoutUrl:null};
    let url;try{url=new URL(result?.checkoutUrl);}catch{throw new Error('A fizetési szolgáltató nem adott érvényes fizetési címet.');}
    if(url.protocol!=='https:'||url.username||url.password||!photoPurchaseUuid(result.orderId))throw new Error('A fizetési cím kizárólag biztonságos HTTPS-cím lehet.');
    return{purchaseId,orderId:result.orderId,paid:false,checkoutUrl:url.href};
  }
  async renewPropertyPhotoSlot(id,slotId,{requestId,signal}={}) {
    if(typeof id!=='string'||!id.trim()||id.length>200||typeof slotId!=='string'||!slotId.trim()||slotId.length>200)throw new Error('Érvénytelen ingatlan- vagy fényképazonosító.');
    if(typeof requestId!=='string'||!/^([\da-f]{8}-([\da-f]{4}-){3}[\da-f]{12})$/i.test(requestId)||/^0{8}-(?:0{4}-){3}0{12}$/.test(requestId))throw new Error('Érvénytelen újravásárlási azonosító.');
    const result=await this.call(`/properties/${encodeURIComponent(id)}/photo-slots/${encodeURIComponent(slotId)}/renew`,'POST',{requestId:requestId.toLowerCase()},{signal,cancelAcknowledgement:true});
    const property=propertyFromApi(result?.property,true),slot=photoSlotFromApi(result?.slot);
    if(!property||property.id!==id||!slot||slot.id!==slotId||!Number.isSafeInteger(result.credits)||result.credits<0||![0,1].includes(result.charged))throw new Error('Az újravásárlás válasza érvénytelen.');
    return {property,credits:result.credits,charged:result.charged,slot};
  }
  async cancelPropertyPhotoUpload(assetId,{propertyId,requestId,signal}={}) {
    if(!propertyPhotoUuid(assetId)||!propertyPhotoUuid(requestId))throw new Error('Érvénytelen képfeltöltési azonosító.');
    await this.call(`${propertyPhotoTarget(propertyId)}/${assetId.toLowerCase()}`,'DELETE',{requestId:requestId.toLowerCase()},{signal,cancelAcknowledgement:true});
  }
  async uploadPropertyPhoto(processed,{propertyId,requestId,retainedImages=[],signal,onRetry,onReservation}={}) {
    if(!propertyPhotoUuid(requestId))throw new Error('Érvénytelen képfeltöltési azonosító.');
    const path=propertyPhotoTarget(propertyId),bundle=normalizeProcessedPropertyPhoto(processed);
    const body={requestId:requestId.toLowerCase(),sourceSha256:bundle.sourceSha256,width:bundle.width,height:bundle.height,fingerprint:bundle.fingerprint,retainedImages:propertyImages(retainedImages,{requireArray:true}),variants:bundle.variants.map(({file,...metadata})=>metadata)};
    const started=Date.now(),budgetMs=90000;let busyRetries=0,upstreamRetries=0,retryCount=0,lastError;
    const remaining=()=>{requireCurrentRead(signal);const value=budgetMs-(Date.now()-started);if(value<=0)throw lastError||new Error('A képfeltöltés időkerete lejárt. Próbáld újra.');return value;};
    const waitRetry=async(delayMs)=>{if(remaining()<=delayMs)throw lastError;try{onRetry?.({attempt:++retryCount+1,maxAttempts:18,delayMs});}catch{}await photoRetryWait(delayMs,signal);};
    const api=async(route,payload)=>{
      for(;;){try{return await this.call(route,'POST',payload,{signal,cancelAcknowledgement:true,timeoutMs:Math.min(60000,remaining())});}
       catch(reason){lastError=reason;if(signal?.aborted)throw reason;
        if(reason.status===429&&busyRetries<3)await waitRetry(Math.min(5000,reason.retryAfterMs??400*2**busyRetries++));
        else if(reason.status===503&&reason.responseFormat==='non-json'&&upstreamRetries<2)await waitRetry(1000*2**upstreamRetries++);
        else throw reason;
       }
      }
    };
    for(let remint=0;;remint++){
      const reservation=photoUploadReceipt(await api(path,body),propertyId,{reservation:true});
      if(reservation.width!==bundle.width||reservation.height!==bundle.height)throw invalidPhotoUpload();
      const uploads=signedPhotoUploads(reservation,bundle);requireCurrentRead(signal);
      if(onReservation)await onReservation({id:reservation.id,propertyId,status:reservation.status,expiresAt:reservation.expiresAt});requireCurrentRead(signal);
      if(reservation.status==='ready')return reservation;
      try{
        if(Date.parse(reservation.expiresAt)<=Date.now()+1000)throw Object.assign(new Error('A feltöltési cím lejárt.'),{code:'PHOTO_UPLOAD_URL_EXPIRED'});
        let firstError;
        // Observe every started PUT before releasing the parent upload worker.
        await Promise.all(uploads.map(async upload=>{for(let attempt=0;;attempt++){
          try{await putDirectPropertyPhoto(upload,{signal,timeoutMs:Math.min(60000,remaining())});return;}
          catch(reason){lastError=reason;if(signal?.aborted){firstError??=reason;return;}
            if(attempt<2&&(reason instanceof TypeError||reason.code==='PHOTO_UPLOAD_TIMEOUT'||[408,429,500,502,503,504].includes(reason.status))){try{await waitRetry(400*2**attempt);continue;}catch(failed){firstError??=failed;return;}}
            firstError??=reason;return;
          }
        }}));
        if(firstError)throw firstError;
        const result=photoUploadReceipt(await api(`${path}/${reservation.id}/complete`,{requestId:requestId.toLowerCase()}),propertyId);
        if(result.id!==reservation.id||result.width!==bundle.width||result.height!==bundle.height)throw invalidPhotoUpload();return result;
      }catch(reason){lastError=reason;if(signal?.aborted)throw reason;
        if(remint<1&&(reason.code==='PHOTO_UPLOAD_URL_EXPIRED'||reason.status===403&&Date.parse(reservation.expiresAt)<=Date.now()+5000))continue;
        throw reason;
      }
    }
  }
  async saveEntity(kind, data, id, {creationRequestId,replayingCreation=false,enforceAddressValidation=false,isCurrent,onAddressValidation}={}) {
    if (!['property','search'].includes(kind)) throw new Error('Érvénytelen profiltípus.');
    if (creationRequestId != null && (id || typeof creationRequestId !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(creationRequestId) || /^0{8}-(?:0{4}-){3}0{12}$/.test(creationRequestId))) throw new Error('Érvénytelen létrehozási azonosító.');
    const route = kind === 'property' ? '/properties' : '/searches';
    // Keyed requests may replay a successful older receipt; the backend checks
    // that receipt before applying the current description policy to new data.
    if (!creationRequestId) assertDescriptionContactFree(data.description);
    const payload=kind === 'property' ? propertyToApi(data,!!id,!!creationRequestId) : searchToApi(data,!!creationRequestId);
    if(kind==='property'&&!hasNoPostalAddress(data)&&(enforceAddressValidation||payload.addressValidation)&&!(payload.addressValidation&&Date.parse(data.addressValidationExpiresAt)>Date.now()+5000)){
      const current=()=>{if(typeof isCurrent==='function'&&!isCurrent())throw readCancelled();};
      current();let receipt=null;
      if(creationRequestId&&replayingCreation){receipt=await this.findPropertyCreation(creationRequestId);current();}
      if(!receipt){try{
        const checked=await this.validatePropertyAddress({...data,...(id?{propertyId:id}:{creationRequestId})});current();
        if(typeof onAddressValidation==='function')await onAddressValidation({addressValidation:checked.addressValidation,addressValidationExpiresAt:checked.addressValidationExpiresAt});current();
        payload.addressValidation=checked.addressValidation;
      }catch(error){if(error.code!=='API_READ_CANCELLED')error.addressValidation=true;throw error;}}
    }
    if (creationRequestId) {
      payload.creationRequestId=creationRequestId.toLowerCase();
      // An accepted old receipt must replay its original pre-alias heating labels.
      if(kind==='property')for(const field of ['heatingType','secondaryHeatingType'])if(typeof data[field]==='string')payload[field]=data[field].trim();
      if(kind==='search'&&Array.isArray(data.heatingTypes))payload.heatingTypes=data.heatingTypes.map(inputText);
      // Preserve the historical wire selection in frozen drafts. Persistence
      // normalizes the old tenth/eleventh choices into today's ninth-plus band.
      if (kind === 'search' && Array.isArray(data.floors) && inputText(data.type) !== 'Ház')
        payload.floors=[...new Set(data.floors.map(Number))];
      // An old frozen draft must retry its original request hash. The server
      // ignores this retired field for persistence and matching.
      const legacyGarden=data.sharedGarden, legacyGardenText=String(legacyGarden).trim().toLowerCase();
      if (Object.hasOwn(data,'sharedGarden') && ([true,false,1,0].includes(legacyGarden) || ['true','false'].includes(legacyGardenText)))
        payload.sharedGarden=(inputText(data.type)||'Lakás')==='Lakás' ? legacyGarden===true || legacyGarden===1 || legacyGardenText==='true' : kind==='property' ? null : false;
    }
    const result = await this.call(`${route}${id ? `/${encodeURIComponent(id)}` : ''}`, id ? 'PUT' : 'POST', payload);
    return kind === 'property' ? propertyFromApi(result,true) : searchFromApi(result,true);
  }
  async deleteEntity(kind, id) {
    const result = await this.call(`/${kind === 'property' ? 'properties' : 'searches'}/${encodeURIComponent(id)}`, 'DELETE');
    // Deleting another owned profile does not invalidate the current one.
    // Check the acknowledged target against the latest selection too: an
    // activation may have completed while this ordinary write was in flight.
    if(this.active?.kind===kind&&this.active.id===id)this.active=null;
    return result;
  }
  async reportAccount(entityKind,entityId,reason) {
    if(!['property','search'].includes(entityKind)||typeof entityId!=='string'||!entityId.trim())throw new Error('Érvénytelen jelentési profil.');
    return this.call('/reports','POST',{entityKind,entityId,reason:normalizeReportReason(reason)});
  }
  async reportListing(kind,key,reason) {
    if(!originFromListing(kind,key))throw new Error('Érvénytelen jelentési hirdetés.');
    return this.call(`/listings/${kind}/${encodeURIComponent(key)}/reports`,'POST',{reason:normalizeReportReason(reason)});
  }
  async updateProfile(data) {
    let nonce;try{nonce=globalThis.localStorage?.getItem(AUTH_ATTEMPT_KEY);}catch{}
    const result=await this.call('/me','PUT',{...normalizeUserNames(data,{strict:true}),email:data.email,phone:requiredPhone(data.phone)});
    if(result?.emailVerified===false){
      const user=pendingEmailUser(result);if(!user||this.userId&&user.id!==this.userId)throw new Error('A fiókadatok visszaigazolása érvénytelen.');
      try{const config=readConfig();if(config?.token===this.token&&config.baseUrl===this.baseUrl&&globalThis.localStorage?.getItem(AUTH_ATTEMPT_KEY)===nonce){this.verificationRequired=true;this.pendingUser=user;globalThis.localStorage.setItem(API_CONFIG_KEY,JSON.stringify({...config,verificationRequired:true,pendingUser:user,deliveryAvailable:this.deliveryAvailable}));}}catch{}
    }
    return result;
  }
  async getEmailSettings({signal}={}) {
    const result=await this.call('/email/settings','GET',undefined,{signal});requireCurrentRead(signal);return normalizeEmailSettings(result);
  }
  async updateEmailSettings(preferences) {
    return normalizeEmailSettings(await this.call('/email/settings','PUT',{preferences:emailPreferences(preferences,{strict:true})}));
  }
  async resendEmailVerification() {
    const result=await this.call('/auth/resend-verification','POST',{});
    if(typeof result?.deliveryAvailable!=='boolean')throw new Error('A levélkérésről nem érkezett érvényes visszaigazolás.');
    return {deliveryAvailable:result.deliveryAvailable};
  }
  async buyDemoCredits(amount) { return this.call('/credits/demo-topup', 'POST', { amount: Number(amount) }); }
  async createCheckout(amount) {
    const creditAmount = inputNumber(amount, 'kreditmennyiség');
    if (!Number.isInteger(creditAmount) || creditAmount <= 0) throw new Error('A kreditmennyiség pozitív egész szám legyen.');
    const result = await this.call('/credits/checkout', 'POST', { amount: creditAmount });
    let checkoutUrl;
    try { checkoutUrl = new URL(result?.checkoutUrl); } catch { throw new Error('A fizetési szolgáltató nem adott érvényes fizetési címet.'); }
    if (checkoutUrl.protocol !== 'https:' || checkoutUrl.username || checkoutUrl.password) throw new Error('A fizetési cím kizárólag biztonságos HTTPS-cím lehet.');
    return { checkoutUrl: checkoutUrl.href };
  }
  async matches({signal,activeOnly=false,messageMode='full',matchId}={}) {
    requireCurrentRead(signal);
    if(!['none','latest','full'].includes(messageMode))throw new Error('Érvénytelen beszélgetés-lekérdezés.');
    if(matchId!=null&&(typeof matchId!=='string'||!matchId.trim()||matchId.length>200||/[\u0000-\u001f\u007f]/.test(matchId)))throw new Error('Érvénytelen beszélgetésazonosító.');
    const query=new URLSearchParams();if(activeOnly)query.set('activeOnly','true');if(messageMode!=='full')query.set('messageMode',messageMode);if(matchId!=null)query.set('matchId',matchId);
    const result=await this.call('/matches'+(query.size?'?'+query:''),'GET',undefined,{signal});requireCurrentRead(signal);
    return rows(result).map(value=>{
      if(messageMode==='full')return matchFromApi(value,this.userId);
      // The requested projection remains explicit even if an older server
      // returns a larger body. List/card consumers never receive that history.
      const {messages,lastMessage,...thin}=value;
      const preview=messageMode!=='latest'?null:Object.hasOwn(value,'lastMessage')?lastMessage:rows(messages).reduce((latest,message)=>{
        if(!latest)return message;const compared=(Date.parse(message.createdAt)||0)-(Date.parse(latest.createdAt)||0);
        return compared>0||compared===0&&String(message.id)>String(latest.id)?message:latest;
      },null);
      return matchFromApi({...thin,messages:[],messagesIncluded:false,...(messageMode==='latest'?{lastMessage:preview??null}:{})},this.userId);
    });
  }
  async matchesPage(options={}){
    requireCurrentRead(options.signal);const {limit}=normalizeListingProfilePagination(options),cursor=requestedPageCursor(options.cursor),query=new URLSearchParams({paged:'true',activeOnly:'true',messageMode:'none',limit:String(limit)});if(cursor)query.set('cursor',cursor);
    const value=await this.call('/matches?'+query,'GET',undefined,{signal:options.signal});requireCurrentRead(options.signal);
    const raw=value?.active,active=raw&&['property','search'].includes(raw.kind)&&typeof raw.id==='string'&&raw.id?{kind:raw.kind,id:raw.id}:null;
    const items=active?rows(value).map(({messages,lastMessage,...row})=>matchFromApi({...row,messages:[],messagesIncluded:false},this.userId)).filter(row=>row[active.kind]?.id===active.id):[];
    return {active,items,total:Math.max(0,Number(value?.total)||0),hasMore:value?.hasMore===true,nextCursor:null,...pageSnapshotFromApi(value)};
  }
  async getMatchesPage(options={}){return await this.matchesPage(options);}
  async sendMessage(matchId, text) { return messageFromApi(await this.call(`/matches/${encodeURIComponent(matchId)}/messages`, 'POST', { text: String(text).trim() })); }
  async markRead(matchId,messageIds,{signal}={}) {
    if(!Array.isArray(messageIds)||messageIds.length>500||messageIds.some(id=>typeof id!=='string'||!id.trim()))throw new Error('Legfeljebb 500 megjelenített üzenetet jelölhetsz olvasottnak.');
    const result=await this.call(`/matches/${encodeURIComponent(matchId)}/messages/read`,'POST',{messageIds:[...new Set(messageIds)]},{signal,cancelAcknowledgement:true});
    return {matchId:String(result.matchId),unread:Math.max(0,Number(result.unread)||0)};
  }
  async markMatchesSeen(matchIds,{signal}={}) {
    if(!Array.isArray(matchIds)||matchIds.length>500||matchIds.some(id=>typeof id!=='string'||!id.trim()))throw new Error('Legfeljebb 500 megjelenített párosítást jelölhetsz megtekintettnek.');
    const result=await this.call('/matches/seen','POST',{matchIds:[...new Set(matchIds)]},{signal,cancelAcknowledgement:true});
    return {items:rows(result).filter(item=>typeof item?.id==='string'&&typeof item.seenAt==='string').map(item=>({id:item.id,seenAt:item.seenAt}))};
  }
  async reset() { throw new Error('A valódi API-adatok a demó visszaállításával nem törölhetők. A demóhoz bontsd az API-kapcsolatot.'); }
}

/** Anonymous editors use the same bounded catalogue endpoints as authenticated editors. */
export async function findPublicLocations(query,limit=12,{kind='search',signal}={}) {
  requireCurrentRead(signal);
  if (!hostedMode()) return demoModel.findLocations(query,limit,{kind});
  return new ApiModel({baseUrl:hostedApiBase(),token:null}).findLocations(query,limit,{kind,signal});
}
export async function findPublicStreets(query,locationId,limit=12,{signal}={}) {
  requireCurrentRead(signal);
  if (!hostedMode()) return demoModel.findStreets(query,locationId,limit);
  return new ApiModel({baseUrl:hostedApiBase(),token:null}).findStreets(query,locationId,limit,{signal});
}
export async function validatePublicPropertyAddress(input,{signal}={}) {
  requireCurrentRead(signal);
  if(!hostedMode())return demoModel.validatePropertyAddress(input,{signal});
  return new ApiModel({baseUrl:hostedApiBase(),token:null}).validatePropertyAddress(input,{signal});
}

const regionById = id => regions.find(region=>region.id===id)||null;
const nullableNumber = value => value==null||value===''?null:(Number.isFinite(Number(value))?Number(value):null);

const publicListingHref=(kind,key)=>originFromListing(kind,key)?`#listing/${kind}/${key}`:null;
const publicImage=value=>{if(typeof value!=='string'||value.length>2000)return null;try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}catch{return null;}};
/** Whitelist full anonymous detail fields; never spread transport data into public state. */
export function publicListingFromApi(kind,key,value,{pricesInHuf=true}={}) {
  if(!originFromListing(kind,key)||value?.kind!==kind||value?.sourceKey!==key)throw new Error('A hirdetés nem érhető el.');
  const source=value.listing&&typeof value.listing==='object'?value.listing:{};
  const prefill=sanitizeTeaserPrefill(kind,value.prefill,{pricesInHuf});
  const price=v=>pricesInHuf?millions(nullableNumber(v)):nullableNumber(v);
  const common={paused:source.paused===true,title:containsContactDetails(value.title||source.title)?(kind==='property'?'Eladó ingatlan':'Ingatlant keresnek'):publicTitle(value.title||source.title,kind==='property'?'Eladó ingatlan':'Ingatlant keresnek'),type:inputText(source.type),description:typeof source.description==='string'&&!containsContactDetails(source.description)?source.description.slice(0,6000):'',ownerFirstName:publicUserFirstName({firstName:value.ownerFirstName}),ownerAccountType:normalizeAccountType(value.ownerAccountType)};
  let listing;
  if(kind==='property'){
    const p=normalizePropertyAttributes({...source});
    const hideStreet=p.hideStreet,hideHouseNumber=p.hideHouseNumber;
    const street=hideStreet?'':inputText(source.street),houseNumber=hideHouseNumber?'':inputText(source.houseNumber);
    listing={...common,location:inputText(source.location),city:inputText(source.city),district:inputText(source.district),neighborhood:inputText(source.neighborhood),
      price:price(source.price),area:nullableNumber(source.area),rooms:nullableNumber(p.rooms),wholeRooms:nullableNumber(p.wholeRooms),halfRooms:nullableNumber(p.halfRooms),lotArea:isLandProperty(p)?null:nullableNumber(source.lotArea),
      ...Object.fromEntries([...LAND_PROPERTY_FIELDS,...COMMERCIAL_PROPERTY_FIELDS].map(field=>[field,p[field]])),
      floor:p.floor,floorIsUpperRange:p.floorIsUpperRange,buildingFloors:p.buildingFloors,isAttic:p.isAttic,condition:p.condition,building:p.building,constructionAge:p.constructionAge,constructionYear:p.constructionYear,constructionYearExact:p.constructionYearExact,view:p.view,ceilingHeight:p.ceilingHeight,
      heatingType:p.heatingType,insulated:p.insulated,energyRating:p.energyRating,energyRatingScheme:p.energyRatingScheme,airConditioning:p.airConditioning,solarPanels:p.solarPanels,parkingTypes:[...p.parkingTypes],parkingType:p.parkingType,
      balcony:p.balcony,elevator:p.elevator===true,privateGarden:p.privateGarden,hideStreet,hideHouseNumber,street,houseNumber,address:street?[street,houseNumber].filter(Boolean).join(' '):'',
      images:(Array.isArray(source.images)?source.images:[]).slice(0,MAX_PROPERTY_PHOTOS).map(value=>!pricesInHuf&&typeof value==='string'&&/^\/assets\/[a-z0-9._/-]+$/i.test(value)?value:publicImage(value)).filter(Boolean)};
  }else{
    const s=normalizeSearchAttributes(source);
    const locations=Array.isArray(source.locations)?source.locations.slice(0,MAX_SEARCH_LOCATIONS):[];
    listing={...common,locations:locations.map(item=>typeof item==='string'?item:inputText(item?.label)).filter(Boolean),minPrice:price(source.minPrice),maxPrice:price(source.publicMaxPrice??source.maxPrice),minArea:nullableNumber(source.minArea),maxArea:nullableNumber(source.maxArea),minRooms:nullableNumber(s.minRooms),maxRooms:nullableNumber(s.maxRooms),
      ...Object.fromEntries([...LAND_SEARCH_FIELDS,...COMMERCIAL_SEARCH_FIELDS].map(field=>[field,s[field]])),
      conditions:s.conditions,buildings:s.buildings,constructionAges:s.constructionAges,views:s.views,ceilingHeight:s.ceilingHeight,floors:s.floors,heatingTypes:s.heatingTypes,atticPreference:s.atticPreference,minEnergyRating:s.minEnergyRating,
      excludeTopFloor:s.excludeTopFloor,higherFloorWithElevator:s.higherFloorWithElevator,excludeGroundFloorAndBelow:s.excludeGroundFloorAndBelow,airConditioning:s.airConditioning,privateGarden:s.privateGarden,balcony:s.balcony===true,elevator:s.elevator===true,moveIn:inputText(s.moveIn),financing:inputText(source.financing)};
  }
  const result={kind,key,sourceKey:key,title:common.title,ownerFirstName:common.ownerFirstName,ownerAccountType:common.ownerAccountType,listing,prefill,href:publicListingHref(kind,key)};
  if(kind==='search'){
    const cloneSource={...sanitizeTeaserPrefill('search',value.clonePrefill||value.prefill,{pricesInHuf}),...Object.fromEntries(['description','moveIn','financing'].map(field=>[field,typeof value.clonePrefill?.[field]==='string'&&!containsContactDetails(value.clonePrefill[field])?value.clonePrefill[field]:'']))};
    result.clonePrefill=prefillFromSearchClone(cloneSource);
  }
  return result;
}
export async function fetchPublicListing(kind,key,{signal}={}) {
  if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
  if(!hostedMode())return publicListingFromApi(kind,key,demoPublicListing(kind,key),{pricesInHuf:false});
  return publicListingFromApi(kind,key,await request(hostedApiBase(),null,`/public/listings/${kind}/${key}`,'GET',undefined,{signal}));
}

/** The authenticated endpoint computes eligibility and scores; public details cannot be rescored safely. */
export function listingContextFromApi(kind,value={},key=null) {
  const raw=value.active,active=raw&&['property','search'].includes(raw.kind)&&typeof raw.id==='string'&&raw.id?{
    kind:raw.kind,id:raw.id,paused:raw.paused===true,title:inputText(raw.title),type:inputText(raw.type),
    ...(isCommercialProperty(raw)?raw.kind==='property'?{commercialType:normalizePropertyCommercial(raw).commercialType}:{commercialTypes:normalizeSearchCommercial(raw).commercialTypes}:{}),
    ...(originFromListing(raw.kind,raw.publicListingKey)?{publicListingKey:raw.publicListingKey}:{}),
    locations:(Array.isArray(raw.locations)?raw.locations:[]).map(location=>typeof location==='string'?location:inputText(location?.label)).filter(Boolean),
    locationIds:(Array.isArray(raw.locationIds)?raw.locationIds:[]).filter(id=>typeof id==='string'&&getLocation(id)),
    price:millions(nullableNumber(raw.price)),minPrice:millions(nullableNumber(raw.minPrice)),maxPrice:millions(nullableNumber(raw.maxPrice)),
    minArea:nullableNumber(raw.minArea),maxArea:nullableNumber(raw.maxArea),minRooms:hasRoomParameters(raw)?nullableNumber(raw.minRooms):null,maxRooms:hasRoomParameters(raw)?nullableNumber(raw.maxRooms):null,
    ...(raw.kind==='property'?{area:nullableNumber(raw.area),rooms:hasRoomParameters(raw)?nullableNumber(raw.rooms):0,image:typeof raw.image==='string'&&(/^https:\/\//i.test(raw.image)||/^\/assets\/[a-z0-9._/-]+$/i.test(raw.image)&&!raw.image.split('/').includes('..'))?raw.image:null}:{})
  }:null;
  const item=active&&active.kind!==kind&&value.item?candidateFromApi(value.item,active.kind):null;
  const metadata=decisionMetadataFromApi({...value.item,...value}),hasPair=!!(item?.pair.propertyId&&item?.pair.searchId),myDecision=metadata.myDecision;
  if(item)Object.assign(item,metadata);
  const score=nullableNumber(value.compatibilityScore??item?.score),hasUnseenExact=value.hasUnseenExact===true;
  const reasons=new Set(['no_active_profile','opposite_profile_required','own_listing','agent_pair_forbidden','incompatible','exact_matches_remaining','already_liked','already_passed','already_matched','already_connected','paused']);
  const receipt=connectionReceiptFromApi(value.existingConnection),own=active?.kind==='property'?receipt.property:receipt.searchRequest,foreign=kind==='property'?receipt.property:receipt.searchRequest;
  const existingConnection=receipt.connected&&value.available!==false&&originFromListing(kind,key)&&active&&active.kind!==kind&&hasPair&&item.publicListingKey===key&&item.ownerId===receipt.contact.id&&(own.id===active.id||foreign.publicListingKey===key)?receipt:null;
  return {active,item,...metadata,available:value.available!==false,myDecision,matchId:typeof value.matchId==='string'?value.matchId:null,...(existingConnection?{existingConnection}:{}),
    compatible:value.compatible===true,isExact:value.isExact===true,compatibilityScore:score==null?null:Math.max(0,Math.min(100,Math.round(score))),
    likeCost:Math.max(0,nullableNumber(value.likeCost)??0),credits:Math.max(0,nullableNumber(value.credits)??0),
    canDecide:value.available!==false&&value.canDecide===true&&value.compatible===true&&!!active&&active.kind!==kind&&hasPair&&!myDecision&&!value.matchId&&!existingConnection&&!active.paused&&!item?.paused&&!['already_connected','paused'].includes(value.unavailableReason),
    requiresApproximateConsent:value.requiresApproximateConsent===true,hasUnseenExact,unavailableReason:reasons.has(value.unavailableReason)?value.unavailableReason:null};
}
export async function getListingContext(kind,key,options={}) {
  if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
  const model=getModel();
  return typeof model?.getListingContext==='function'?model.getListingContext(kind,key,options):null;
}
/** Contact data is admitted only from an explicit matched, listing-bound receipt. */
function connectionReceiptFromApi(value={}) {
  const absent={connected:false};
  if(value?.connected!==true)return absent;
  const text=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
  const profile=(value,profileKind)=>{
    if(!value||!text(value.id,150)||!originFromListing(profileKind,value.publicListingKey))return null;
    return {id:text(value.id,150),title:publicTitle(value.title,profileKind==='property'?'Eladó ingatlan':'Keresés'),publicListingKey:value.publicListingKey};
  };
  const property=profile(value.property,'property'),searchRequest=profile(value.searchRequest,'search');
  const matchId=text(value.matchId,150),id=text(value.contact?.id,150);
  if(!matchId||!id||!property||!searchRequest)return absent;
  return {connected:true,matchId,...(Object.hasOwn(value,'seenAt')?{seenAt:typeof value.seenAt==='string'?value.seenAt:null}:{}),contact:{id,name:text(value.contact.name,100),email:text(value.contact.email,254),phone:text(value.contact.phone,40),accountType:normalizeAccountType(value.contact.accountType)},property,searchRequest};
}
export function listingConnectionFromApi(kind,key,value={}) {
  const connection=connectionReceiptFromApi(value),target=kind==='property'?connection.property:connection.searchRequest;
  return originFromListing(kind,key)&&connection.connected&&target.publicListingKey===key?connection:{connected:false};
}
export async function getListingConnection(kind,key,options={}) {
  if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
  const model=getModel();
  return typeof model?.getListingConnection==='function'?model.getListingConnection(kind,key,options):{connected:false};
}
export function listingProfilesFromApi(kind,value={},page={offset:0,limit:50}) {
  const expected=kind==='property'?'search':'property',items=[];
  for(const row of rows(value).slice(0,50)){
    const raw=row?.profile;
    if(!raw||raw.kind!==expected||typeof raw.id!=='string'||!raw.id)continue;
    const profile=listingContextFromApi(kind,{active:raw}).active;if(!profile)continue;
    const score=nullableNumber(row.score);
    items.push({profile,score:row.compatible===true&&score!=null?Math.max(0,Math.min(100,Math.round(score))):0,isExact:row.compatible===true&&row.isExact===true,compatible:row.compatible===true,isActive:row.isActive===true,
      ...(Object.hasOwn(row,'alreadyConnected')?{alreadyConnected:row.alreadyConnected===true}:{}),...(Array.isArray(row.matchDetails)?{matchDetails:matchDetailsFromApi(row.matchDetails)}:{})});
  }
  const offset=Number.isSafeInteger(value.offset)&&value.offset>=0?value.offset:page.offset,limit=Number.isSafeInteger(value.limit)&&value.limit>0&&value.limit<=50?value.limit:page.limit;
  const total=Number.isSafeInteger(value.total)&&value.total>=0?value.total:offset+items.length;
  const unfilteredTotal=Number.isSafeInteger(value.unfilteredTotal)&&value.unfilteredTotal>=0?value.unfilteredTotal:total;
  return {kind:expected,items,total,unfilteredTotal,offset,limit,hasMore:value.hasMore===true&&items.length>0&&offset+items.length<total,unavailableReason:['own_listing','agent_pair_forbidden'].includes(value.unavailableReason)?value.unavailableReason:null};
}
export async function getListingProfiles(kind,key,options={}) {
  if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
  const model=getModel();
  if(typeof model?.getListingProfiles!=='function')throw new Error('A profilválasztó most nem érhető el.');
  return model.getListingProfiles(kind,key,options);
}
export function listingEntryFromApi(kind,key,value={}) {
  const active=listingProfilesFromApi(kind,{items:value.active?[value.active]:[]}).items[0]||null;
  const alternatives=listingProfilesFromApi(kind,{items:Array.isArray(value.alternatives)?value.alternatives.slice(0,2):[]}).items.filter(row=>row.profile.id!==active?.profile.id&&(!active||!row.alreadyConnected&&row.score>active.score));
  const connection=listingConnectionFromApi(kind,key,value.connection);
  return {kind:kind==='property'?'search':'property',active,alternatives,total:Number.isSafeInteger(value.total)&&value.total>=0?value.total:0,connection:connection.connected?connection:null,
    unavailableReason:['own_listing','agent_pair_forbidden'].includes(value.unavailableReason)?value.unavailableReason:null};
}
export async function getListingEntry(kind,key,options={}) {
  if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
  const model=getModel();if(typeof model?.getListingEntry!=='function')throw new Error('A profilválasztó most nem érhető el.');
  return model.getListingEntry(kind,key,options);
}
function listingMapFromApi(kind,value) {
  const locationIds=[...new Set((Array.isArray(value?.locationIds)?value.locationIds:[]).filter(id=>typeof id==='string'&&getLocation(id)&&!isStreetId(id)))];
  let externalUrl=null;
  if(typeof value?.externalUrl==='string')try{
    const url=new URL(value.externalUrl);
    if(url.protocol==='https:'&&['google.com','www.google.com','maps.google.com'].includes(url.hostname)&&!url.username&&!url.password&&url.pathname.startsWith('/maps'))externalUrl=url.href;
  }catch{/* An invalid external URL never becomes a navigation target. */}
  return {kind,available:value?.available===true&&!!(externalUrl||locationIds.length),locationIds,externalUrl};
}
export async function getListingMap(kind,key,{signal}={}) {
  if(!originFromListing(kind,key))throw new Error('A hirdetés nem érhető el.');
  const value=hostedMode()?await request(hostedApiBase(),null,`/public/listings/${kind}/${key}/map`,'GET',undefined,{signal})
    :typeof demoModel.getListingMap==='function'?await demoModel.getListingMap(kind,key,{signal}):null;
  requireCurrentRead(signal);
  return listingMapFromApi(kind,value);
}

function landingFromApi(value,{limit=16}={}) {
  const region=regionById(value?.region?.id);
  const publicType=value=>['Lakás','Ház','Telek','Nyaraló','Garázs','Iroda','Üzlethelyiség','Egyéb'].includes(value)?value:'Ingatlan';
  return {
    regions:regions.map(region=>({...region})),region:clone(region),scope:region?'region':'national',
    searches:rows(value?.searches).slice(0,limit).map((item,index)=>({key:String(item.key??`search-${index+1}`),sourceKey:originFromListing('search',item.sourceKey)?.key??null,href:publicListingHref('search',item.sourceKey),title:publicTitle(item.title,'Ingatlant keresnek'),type:publicType(item.type),locations:(Array.isArray(item.locations)?item.locations:[]).filter(location=>typeof location==='string').slice(0,MAX_SEARCH_LOCATIONS),minPrice:millions(nullableNumber(item.minPrice)),maxPrice:millions(nullableNumber(item.publicMaxPrice??item.maxPrice)),minArea:nullableNumber(item.minArea),maxArea:nullableNumber(item.maxArea),minRooms:hasRoomParameters(item)?nullableNumber(item.minRooms):null,maxRooms:hasRoomParameters(item)?nullableNumber(item.maxRooms):null,ownerAccountType:normalizeAccountType(item.ownerAccountType),ownerFirstName:publicUserFirstName({firstName:item.ownerFirstName}),prefill:sanitizeTeaserPrefill('search',item.prefill,{pricesInHuf:true})})),
    properties:rows(value?.properties).slice(0,limit).map((item,index)=>({key:String(item.key??`property-${index+1}`),sourceKey:originFromListing('property',item.sourceKey)?.key??null,href:publicListingHref('property',item.sourceKey),image:publicImage(item.image),title:publicTitle(item.title,'Eladó ingatlan'),type:publicType(item.type),location:String(item.location||''),price:millions(nullableNumber(item.price)),area:nullableNumber(item.area),wholeRooms:hasRoomParameters(item)?nullableNumber(item.wholeRooms):null,halfRooms:hasRoomParameters(item)?nullableNumber(item.halfRooms):null,rooms:hasRoomParameters(item)?nullableNumber(item.rooms):0,lotArea:nullableNumber(item.lotArea),ownerAccountType:normalizeAccountType(item.ownerAccountType),ownerFirstName:publicUserFirstName({firstName:item.ownerFirstName}),prefill:sanitizeTeaserPrefill('property',item.prefill,{pricesInHuf:true})}))
  };
}
export async function fetchLanding({region,signal}={}) {
  const selected=region==null||region===''?null:regionById(region);
  if(region!=null&&region!==''&&!selected)throw new Error('Válassz egy érvényes régiót.');
  if(!hostedMode())return {regions:regions.map(region=>({...region})),...demoLanding(selected)};
  const query=selected?'?'+new URLSearchParams({region:selected.id}):'';
  return landingFromApi(await request(hostedApiBase(),null,'/public/landing'+query,'GET',undefined,{signal}));
}
export async function fetchLandingBatch({kind,region,cursor=null,limit=24,signal}={}){
  if(!['property','search'].includes(kind))throw new Error('Válassz érvényes hirdetéstípust.');
  const selected=region==null||region===''?null:regionById(region);
  if(region!=null&&region!==''&&!selected)throw new Error('Válassz egy érvényes régiót.');
  if(!Number.isInteger(limit)||limit<1||limit>48)throw new Error('Az adagméret 1 és 48 közötti egész szám legyen.');
  if(cursor!=null&&(typeof cursor!=='string'||!cursor||cursor.length>1024||/[\u0000-\u0020\u007f]/.test(cursor)))throw new Error('A lapozás hivatkozása érvénytelen.');
  requireCurrentRead(signal);
  if(!hostedMode())return demoLandingBatch({kind,region:selected,cursor,limit});
  const query=new URLSearchParams({kind,limit:String(limit)});if(selected)query.set('region',selected.id);if(cursor)query.set('cursor',cursor);
  const value=await request(hostedApiBase(),null,'/public/landing/batch?'+query,'GET',undefined,{signal});
  if(value?.kind!==kind||(selected?value?.region?.id!==selected.id:value?.region!=null)||typeof value?.hasMore!=='boolean')throw new Error('A hirdetések betöltése nem sikerült. Próbáld újra később.');
  const nextCursor=value.hasMore?value.nextCursor:null;
  if(value.hasMore&&(typeof nextCursor!=='string'||!nextCursor||nextCursor===cursor||nextCursor.length>1024||/[\u0000-\u0020\u007f]/.test(nextCursor)))throw new Error('A hirdetések folytatása nem érhető el.');
  const data=landingFromApi({region:value.region,[kind==='search'?'searches':'properties']:rows(value.items)},{limit});
  return {kind,region:data.region,scope:data.scope,items:(kind==='search'?data.searches:data.properties).filter(item=>item.sourceKey),hasMore:value.hasMore,nextCursor};
}
function normalizedRegionLabel(value) {
  return String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\b(county|megye|varmegye)\b/g,'').replace(/[^a-z0-9]/g,'').replace(/^csongrad$/,'csongradcsanad');
}
/** Coarse IP lookup only; never requests device location or retains the provider payload. */
export async function detectLandingRegion(regionOptions=regions) {
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),3000);
  try {
    const response=await fetch('https://get.geojs.io/v1/ip/geo.json',{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',redirect:'error',headers:{Accept:'application/json'},signal:controller.signal});
    if(!response.ok)return null;
    const payload=await response.json();
    if(payload?.country_code!=='HU'||typeof payload.region!=='string')return null;
    const label=normalizedRegionLabel(payload.region);
    return (Array.isArray(regionOptions)?regionOptions:[]).find(region=>regionById(region?.id)&&normalizedRegionLabel(region.label)===label)?.id||null;
  } catch {return null;}
  finally {clearTimeout(timeout);}
}

export function getModel() {
  const config = readConfig();
  if (hostedMode()) return config && config.baseUrl === hostedApiBase() ? new ApiModel(config) : null;
  return config ? new ApiModel(config) : demoModel;
}
export async function connectApi(baseUrl, email, password, registerData) {
  const base = apiBase(baseUrl);
  if (hostedMode() && base !== hostedApiBase()) throw new Error('Ehhez a munkatérhez a saját webcímén jelentkezhetsz be.');
  const registration=registerData?{...normalizeUserNames(registerData,{strict:true}),accountType:normalizeAccountType(registerData.accountType,{strict:true}),phone:requiredPhone(registerData.phone)}:{};
  const attempt=beginAuthAttempt();
  let result;
  try { result = await request(base, null, registerData ? '/auth/register' : '/auth/login', 'POST', { ...registration, email: String(email).trim(), password: String(password) }); }
  catch (error) {
    requireCurrentAuthAttempt(attempt);
    throw error;
  }
  requireCurrentAuthAttempt(attempt);
  const token = result?.token || result?.accessToken;
  if (!token) throw new Error('Az API nem küldött hitelesítési tokent.');
  const pending=result.verificationRequired===true,pendingUser=pending?pendingEmailUser(result.user):null;
  if(pending&&!pendingUser)throw new Error('Az email-megerősítéshez szükséges munkamenet hiányos.');
  const config = { baseUrl: base, token,...(pending?{verificationRequired:true,pendingUser,deliveryAvailable:result.deliveryAvailable===true}:{}) };
  const adapter = new ApiModel(config);
  if(!pending)await adapter.getState({includeLedger:false,includeDecisions:false});
  requireCurrentAuthAttempt(attempt);
  try { attempt.storage.setItem(API_CONFIG_KEY, JSON.stringify(config)); } catch { throw new Error('A kapcsolat nem menthető a böngésző helyi tárhelyére.'); }
  return adapter;
}
export async function requestAccountEmailAction(mode,data,{signal}={}){
  if(!['forgot-password','reset-password','email-unsubscribe'].includes(mode))throw new Error('Érvénytelen fiókművelet.');
  let payload;
  if(mode==='forgot-password'){
    const email=typeof data?.email==='string'?data.email.trim():'';
    if(!email||email.length>254||!/^\S+@[^\s@]+$/.test(email)||/[\u0000-\u001f]/.test(email))throw new Error('Adj meg egy érvényes email-címet.');payload={email};
  }else{
    const token=data?.token,maximum=mode==='email-unsubscribe'?1024:256;
    if(typeof token!=='string'||token.length<32||token.length>maximum||!/^[A-Za-z0-9_-]+$/.test(token))throw new Error('Ez a hivatkozás nem érvényes. Kérj új levelet.');
    payload={token};if(mode==='reset-password'){
      if(typeof data.password!=='string'||data.password.length<6||data.password.length>128)throw new Error('Adj meg egy legalább 6, legfeljebb 128 karakterből álló jelszót.');payload.password=data.password;
    }
  }
  const result=await request(hostedApiBase(),null,mode==='email-unsubscribe'?'/email/unsubscribe':'/auth/'+mode,'POST',payload,{signal,cancelAcknowledgement:true});
  if(mode==='forgot-password'){
    if(typeof result?.deliveryAvailable!=='boolean')throw new Error('A levélkérésről nem érkezett érvényes visszaigazolás.');return {deliveryAvailable:result.deliveryAvailable};
  }
  const key=mode==='reset-password'?'reset':'unsubscribed';if(result?.[key]!==true)throw new Error('A fiókműveletről nem érkezett érvényes visszaigazolás.');return {[key]:true};
}
export function disconnectApi() { const attempt=beginAuthAttempt();try { attempt.storage.removeItem(API_CONFIG_KEY); } catch { throw new Error('A mentett API-kapcsolat nem törölhető.'); } return hostedMode() ? null : demoModel; }
export function getApiConnection() { const config = readConfig(); return config ? { baseUrl: config.baseUrl } : null; }
