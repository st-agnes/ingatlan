import {COMMERCIAL_PROPERTY_FIELDS,COMMERCIAL_SEARCH_FIELDS,isCommercialProperty,hasRoomParameters,normalizePropertyCommercial,normalizeSearchCommercial} from './commercial-attributes.js';
import {LAND_PROPERTY_FIELDS,LAND_SEARCH_FIELDS,isLandProperty,normalizePropertyLand,normalizeSearchLand} from './land-attributes.js';
import {MAX_PROPERTY_PHOTOS} from './property-photo-policy.js';
import {getLocation, isPropertyLocation, registerLocations, MAX_SEARCH_LOCATIONS} from './locations.js';
import {CONDITION_OPTIONS, BUILDING_OPTIONS, CONSTRUCTION_AGE_OPTIONS, VIEW_OPTIONS, HEATING_OPTIONS, CEILING_HEIGHT_OPTIONS, FLOOR_OPTIONS, normalizeCondition, normalizeBuilding, normalizeHeating, normalizeSearchRoomBound, normalizeConstructionYear, constructionAgeForProperty} from './attributes.js';

import {energyCode,knownEnergyRating} from './energy-rating.js';

export const DRAFT_STORAGE_KEY = 'otthonra.onboarding.v1';
export const DRAFT_TTL_MS = 7 * 86400000;
export const DRAFT_EDITOR_LAYOUT_VERSION = 3;
const VERSION = 1;
const LAST_EDITOR_STEP = 5;
const MAX_BYTES = 100000;
const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const validUuid = value => typeof value === 'string' && uuidPattern.test(value) && !/^0{8}-(?:0{4}-){3}0{12}$/.test(value);
const kinds = ['property','search'];
const phases = ['editing','awaiting-auth','saving','awaiting-photo-payment','uploading-photos','saved'];
const publicSourceKeyPattern = /^(property|search)-[a-f0-9]{64}$/;
const clone = value => JSON.parse(JSON.stringify(value));
const text = (value, limit) => typeof value === 'string' ? value.slice(0,limit) : '';
const clock = value => { const result = typeof value === 'function' ? value() : value ?? Date.now(); const time = new Date(result).getTime(); if (!Number.isFinite(time)) throw new Error('Érvénytelen időpont.'); return time; };
function newUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let index=0; index<bytes.length; index++) bytes[index]=Math.floor(Math.random()*256);
  bytes[6]=(bytes[6]&15)|64; bytes[8]=(bytes[8]&63)|128;
  const hex=[...bytes].map(byte=>byte.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
function safeLocations(values) {
  if (!Array.isArray(values)) return [];
  return [...new Map(registerLocations(values.slice(0,MAX_SEARCH_LOCATIONS)).map(location=>[location.id,location])).values()].map(location=>{
    const result={id:location.id,label:location.label,city:location.city,district:location.district??null,kind:location.kind,settlementCount:location.settlementCount??null};
    if (location.kind === 'street') Object.assign(result,{streetName:location.streetName,postalCodes:[...location.postalCodes]});
    return result;
  });
}
function canonicalLocationIds(values) {
  if (!Array.isArray(values) || !values.length || values.length>MAX_SEARCH_LOCATIONS) return null;
  registerLocations(values.filter(value=>value && typeof value==='object'));
  const ids=Array.from(values,value=>typeof value==='string'?value:value?.id);
  if (ids.some(id=>!getLocation(id))) return null;
  return [...new Set(ids)].sort();
}
/** Draft origins contain only a public opaque listing key or canonical catalogue choices. */
export function normalizeDraftOrigin(value,entityKind) {
  if (!value || typeof value!=='object' || Array.isArray(value) || entityKind!=null && !kinds.includes(entityKind)) return null;
  if (kinds.includes(value.kind)) {
    if (typeof value.key!=='string' || !publicSourceKeyPattern.test(value.key) || !value.key.startsWith(value.kind+'-') || value.kind===entityKind && !(value.kind==='search' && value.mode==='copy')) return null;
    if(value.mode!=null && !(value.kind==='search' && value.mode==='copy' && (entityKind==null||entityKind==='search')))return null;
    return {kind:value.kind,key:value.key,...(value.mode==='copy'?{mode:'copy'}:{})};
  }
  if (value.kind==='locations') {
    if (entityKind!=null && entityKind!=='search') return null;
    const ids=canonicalLocationIds(value.locationIds);
    return ids?{kind:'locations',locationIds:ids}:null;
  }
  if (value.kind==='blank' && kinds.includes(value.entityKind) && (entityKind==null || value.entityKind===entityKind)) return {kind:'blank',entityKind:value.entityKind};
  return null;
}
export const originFromListing = (sourceKind,sourceKey) => normalizeDraftOrigin({kind:sourceKind,key:sourceKey});
export const originFromSearchCopy = sourceKey => normalizeDraftOrigin({kind:'search',key:sourceKey,mode:'copy'},'search');
export const originFromLocations = values => normalizeDraftOrigin({kind:'locations',locationIds:values});
export const originBlank = entityKind => normalizeDraftOrigin({kind:'blank',entityKind});
/** Location starts match the edited current choices; listing starts match their original identity. */
export function sameDraftOrigin(draft,entityKind,origin) {
  if (!draft || draft.kind!==entityKind || !kinds.includes(entityKind)) return false;
  const candidate=normalizeDraftOrigin(origin,entityKind);
  if (!candidate) return false;
  if (candidate.kind==='locations') {
    const current=canonicalLocationIds(draft.data?.locationIds);
    return current!=null && current.length===candidate.locationIds.length && current.every((id,index)=>id===candidate.locationIds[index]);
  }
  const previous=normalizeDraftOrigin(draft.origin,entityKind);
  return previous?.kind===candidate.kind && (candidate.kind==='blank'?previous.entityKind===candidate.entityKind:previous.key===candidate.key&&previous.mode===candidate.mode);
}
const textFields = {commercialType:80,landType:80,landPosition:40,landZone:10,landElectricity:20,landWater:20,landGas:20,landSewer:20,title:150, description:6000, type:40, city:120, district:20, locationId:200, address:500, neighborhood:180, street:180, houseNumber:32, postalCode:4, streetId:64, condition:80, building:80, constructionAge:80, view:80, ceilingHeight:80, heatingType:80, secondaryHeatingType:80, energyRating:20, energyRatingScheme:20, minEnergyRating:20, atticPreference:20, parkingType:200, moveIn:200, financing:300};
const numericFields = ['photoCapacity','photoPurchaseCredits','price','area','rooms','wholeRooms','halfRooms','lotArea','floor','buildingFloors','constructionYear','minPrice','maxPrice','publicMaxPrice','minArea','maxArea','minRooms','maxRooms','maxBuildability','maxBuildingHeight','minBuildability','minBuildingHeight','mapLatitude','mapLongitude'];
// sharedGarden is retained here only so old frozen creation payloads keep their receipt hash.
const booleanFields = ['balcony','elevator','insulated','airConditioning','solarPanels','privateGarden','sharedGarden','floorIsUpperRange','excludeTopFloor','excludeGroundFloorAndBelow','hideStreet','hideHouseNumber','hideMaxPrice','isAttic','constructionYearExact','higherFloorWithElevator','noPostalAddress'];
const listFields = ['commercialTypes','locationIds','districts','conditions','buildings','constructionAges','views','floors','heatingTypes','parkingTypes','images','landTypes','landPositions','landZones','landElectricityOptions','landWaterOptions','landGasOptions','landSewerOptions'];
/** Persist only editable form fields. Authentication and origin metadata never enter an entity payload. */
export function sanitizeDraftData(value = {}, kind = 'search') {
  const result={};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const [field,limit] of Object.entries(textFields)) if (Object.hasOwn(value,field) && (value[field] == null || typeof value[field] === 'string')) result[field]=value[field] == null ? null : text(value[field],limit);
  for (const field of numericFields) if (Object.hasOwn(value,field)) {
    const item=value[field]; if (item == null || typeof item === 'number' && Number.isFinite(item) || typeof item === 'string') result[field]=typeof item === 'string' ? item.slice(0,80) : item;
  }
  for (const field of booleanFields) if (Object.hasOwn(value,field)) {
    const item=value[field]; if (item == null || typeof item === 'boolean' || typeof item === 'string') result[field]=typeof item === 'string' ? item.slice(0,10) : item;
  }
  for (const field of listFields) if (Object.hasOwn(value,field)) {
    const items=value[field];
    if (Array.isArray(items)) result[field]=items.slice(0,field === 'images' ? MAX_PROPERTY_PHOTOS : field === 'locationIds' ? MAX_SEARCH_LOCATIONS : 50).filter(item=>typeof item === 'string' || field === 'floors' && typeof item === 'number' && Number.isFinite(item)).map(item=>typeof item === 'string' ? item.slice(0,field === 'images' ? 2000 : 200) : item);
    else if (typeof items === 'string') result[field]=items.slice(0,field === 'images' ? MAX_PROPERTY_PHOTOS * 2001 : 1000);
  }
  if(kind==='property'&&value.noPostalAddress!==true&&value.noPostalAddress!=='true'&&typeof value.addressValidation==='string'&&value.addressValidation.length<=4096&&/^[a-zA-Z0-9_-]+$/.test(value.addressValidation)&&Number.isFinite(Date.parse(value.addressValidationExpiresAt))){result.addressValidation=value.addressValidation;result.addressValidationExpiresAt=new Date(value.addressValidationExpiresAt).toISOString();}
  if (Array.isArray(value.locations)) result.locations=safeLocations(value.locations);
  if (kind === 'property' && value.addressDetails && typeof value.addressDetails === 'object') {
    result.addressDetails={};
    for (const field of ['street','houseNumber','postalCode','streetId']) if (typeof value.addressDetails[field] === 'string') result.addressDetails[field]=text(value.addressDetails[field],textFields[field]);
    if(isLandProperty(result)&&value.addressDetails.noPostalAddress===true){
      result.addressDetails.noPostalAddress=true;
      if(!Object.hasOwn(result,'noPostalAddress'))result.noPostalAddress=true;
      for(const [field,coordinate] of [['mapLatitude','latitude'],['mapLongitude','longitude']])if(!Object.hasOwn(result,field)&&Number.isFinite(value.addressDetails[coordinate]))result[field]=value.addressDetails[coordinate];
    }
  }
  if(isLandProperty(result)){const fields=kind==='property'?LAND_PROPERTY_FIELDS:LAND_SEARCH_FIELDS,raw=Object.fromEntries(fields.filter(field=>Object.hasOwn(result,field)).map(field=>[field,result[field]]));Object.assign(result,kind==='property'?normalizePropertyLand(result):normalizeSearchLand(result),raw);}
  else for(const field of [...LAND_PROPERTY_FIELDS,...LAND_SEARCH_FIELDS])delete result[field];
  if(result.type&&!isCommercialProperty(result))for(const field of [...COMMERCIAL_PROPERTY_FIELDS,...COMMERCIAL_SEARCH_FIELDS])delete result[field];
  if (kind === 'search') for (const field of ['address','neighborhood','street','houseNumber','postalCode','streetId','noPostalAddress','mapLatitude','mapLongitude','addressValidation','addressValidationExpiresAt']) delete result[field];
  if(kind==='property'&&result.type&&!isLandProperty(result))for(const field of ['noPostalAddress','mapLatitude','mapLongitude'])delete result[field];
  if(kind==='property'&&result.noPostalAddress!==true&&result.noPostalAddress!=='true')for(const field of ['mapLatitude','mapLongitude'])delete result[field];
  return result;
}
function editorState(value = {}) {
  return {...Object.fromEntries(['floorMode','buildingFloorsMode'].filter(field=>Object.hasOwn(value,field)&&['','other','legacy-upper'].includes(value[field])).map(field=>[field,value[field]])),...Object.fromEntries(['floorOther','buildingFloorsOther'].filter(field=>Object.hasOwn(value,field)&&typeof value[field]==='string').map(field=>[field,text(value[field],3)])),layoutVersion:DRAFT_EDITOR_LAYOUT_VERSION,query:text(value?.query,120),streetQuery:text(value?.streetQuery,180),titleGenerated:value?.titleGenerated===true,completedSteps:[...new Set((Array.isArray(value?.completedSteps)?value.completedSteps:[]).filter(step=>Number.isInteger(step)&&step>=0&&step<=LAST_EDITOR_STEP))].sort(),locations:safeLocations(value?.locations)};
}
function normalizedDraft(value) {
  if (!value || typeof value !== 'object' || value.version !== VERSION || !validUuid(value.id) || !kinds.includes(value.kind) || !phases.includes(value.phase)) return null;
  const layoutVersion=value.editor?.layoutVersion;
  if (layoutVersion!=null && layoutVersion!==1 && layoutVersion!==2 && layoutVersion!==DRAFT_EDITOR_LAYOUT_VERSION) return null;
  const createdAt=Date.parse(value.createdAt),updatedAt=Date.parse(value.updatedAt),expiresAt=Date.parse(value.expiresAt);
  if (![createdAt,updatedAt,expiresAt].every(Number.isFinite) || createdAt>updatedAt || expiresAt<=updatedAt || expiresAt>updatedAt+DRAFT_TTL_MS) return null;
  // The old first topic combined location and property type. Split only its
  // navigation metadata; completed inputs and pending creation receipts stay put.
  const combined=layoutVersion==null||layoutVersion===1;
  const storedStep=Number.isInteger(value.step)?Math.min(combined?4:LAST_EDITOR_STEP,Math.max(0,value.step)):0;
  const reorder=index=>value.kind==='property'&&layoutVersion!==DRAFT_EDITOR_LAYOUT_VERSION?(index===0?1:index===1?0:index):index;
  const step=reorder(combined&&storedStep>0?storedStep+1:storedStep);
  const oldCompleted=Array.isArray(value.editor?.completedSteps)?value.editor.completedSteps:[];
  const editor=layoutVersion!==DRAFT_EDITOR_LAYOUT_VERSION?{...value.editor,completedSteps:oldCompleted
    .filter(index=>Number.isInteger(index)&&index>=0&&index<=(combined?4:LAST_EDITOR_STEP))
    .flatMap(index=>combined&&index===0?[0,1]:[combined?index+1:index]).map(reorder)}:value.editor;
  const result={version:VERSION,id:value.id.toLowerCase(),kind:value.kind,data:sanitizeDraftData(value.data,value.kind),step,phase:value.phase,editor:editorState(editor),createdAt:new Date(createdAt).toISOString(),updatedAt:new Date(updatedAt).toISOString(),expiresAt:new Date(expiresAt).toISOString()};
  if(isCommercialProperty(result.data)&&result.phase==='editing'&&!value.completedData)Object.assign(result.data,result.kind==='property'?normalizePropertyCommercial(result.data):normalizeSearchCommercial(result.data));
  // Editable legacy searches adopt whole bounds. Frozen creations retain the
  // original payload so retries still match an already accepted receipt.
  if (result.kind==='search' && result.phase==='editing' && !value.completedData)
    for (const field of ['minRooms','maxRooms']) if (Object.hasOwn(result.data,field)) result.data[field]=normalizeSearchRoomBound(result.data[field]);
  if (result.kind==='property' && result.phase==='editing' && !value.completedData && (Object.hasOwn(result.data,'constructionYear') || Object.hasOwn(result.data,'constructionAge'))) {Object.assign(result.data,normalizeConstructionYear(result.data));delete result.data.constructionAge;}
  const origin=normalizeDraftOrigin(value.origin,value.kind);if (origin) result.origin=origin;
  if (typeof value.ownerId === 'string' && value.ownerId.trim()) result.ownerId=value.ownerId.slice(0,100);
  result.creationRequestId=validUuid(value.creationRequestId)?value.creationRequestId.toLowerCase():result.id;
  if (value.completedData && typeof value.completedData === 'object') result.completedData=freeze(sanitizeDraftData(value.completedData,value.kind));
  if (result.kind==='property' && value.creationData && typeof value.creationData === 'object' && !Array.isArray(value.creationData)) result.creationData=freeze(sanitizeDraftData(value.creationData,value.kind));
  if (result.kind==='property' && value.photoData != null) {
    try { result.photoData=photoAttachment(value.photoData); } catch { return null; }
  }
  if (typeof value.savedEntityId === 'string' && value.savedEntityId.trim()) result.savedEntityId=value.savedEntityId.slice(0,100);
  if(value.photoScopeId!=null){if(value.photoScopeId!==result.id&&value.photoScopeId!==`property:${result.ownerId}:${result.savedEntityId}`)return null;result.photoScopeId=value.photoScopeId;}
  if(value.editingExisting===true){if(!result.savedEntityId||!result.ownerId||!['awaiting-photo-payment','uploading-photos','saved'].includes(result.phase))return null;result.editingExisting=true;}
  if (['saving','awaiting-photo-payment','uploading-photos','saved'].includes(result.phase) && (!result.creationRequestId || !result.completedData || !result.ownerId)) return null;
  if (['awaiting-photo-payment','uploading-photos'].includes(result.phase) && (result.kind!=='property' || !result.savedEntityId)) return null;
  if (value.photoPurchaseId != null) { if (!validUuid(value.photoPurchaseId)) return null;result.photoPurchaseId=value.photoPurchaseId.toLowerCase(); }
  if (value.paymentRequestId != null) { if (!validUuid(value.paymentRequestId)) return null;result.paymentRequestId=value.paymentRequestId.toLowerCase(); }
  if (result.phase==='awaiting-photo-payment' && (!result.photoPurchaseId || !result.paymentRequestId || result.photoData)) return null;
  if (value.activePhotoCapacity != null || value.activePhotoSlots != null) {
    try { Object.assign(result,confirmedPhotoRights({id:result.savedEntityId,ownerId:result.ownerId,photoCapacity:value.activePhotoCapacity,photoSlots:value.activePhotoSlots},result)); } catch { return null; }
  }
  return result;
}
function requiredDraft(draft) { const result=normalizedDraft(draft); if (!result) throw new Error('A mentett vázlat sérült. Kezdd újra a kitöltést.'); return result; }
function touch(draft,now) { const at=Math.max(clock(now),Date.parse(draft.updatedAt));return {...draft,updatedAt:new Date(at).toISOString(),expiresAt:new Date(at+DRAFT_TTL_MS).toISOString()}; }
export function createDraft(kind,data={}, {now,id,editor,origin}={}) {
  if (!kinds.includes(kind)) throw new Error('Érvénytelen profiltípus.');
  if (id != null && !validUuid(id)) throw new Error('Érvénytelen vázlatazonosító.');
  const at=clock(now),date=new Date(at).toISOString(),draftId=(id??newUuid()).toLowerCase();
  const draft={version:VERSION,id:draftId,creationRequestId:draftId,kind,data:sanitizeDraftData(data,kind),step:0,phase:'editing',editor:editorState(editor),createdAt:date,updatedAt:date,expiresAt:new Date(at+DRAFT_TTL_MS).toISOString()};
  const safeOrigin=normalizeDraftOrigin(origin,kind);if (safeOrigin) draft.origin=safeOrigin;
  return draft;
}
export function updateDraft(draft,patch={}, {now}={}) {
  const current=requiredDraft(draft),result=touch(current,now);
  if (patch.phase != null && !phases.includes(patch.phase)) throw new Error('Érvénytelen vázlatállapot.');
  if (['awaiting-photo-payment','uploading-photos'].includes(current.phase) && patch.phase!=null && patch.phase!==current.phase) throw new Error('A hirdetés már létrejött. Folytasd a fényképek feltöltését.');
  if (patch.data && current.completedData && patch.phase !== 'editing') throw new Error('A lezárt vázlat szerkesztéséhez nyisd meg újra a kitöltést.');
  if (patch.phase === 'editing') { delete result.completedData;delete result.savedEntityId;delete result.creationData;delete result.photoData;for(const key of ['photoPurchaseId','paymentRequestId','activePhotoCapacity','activePhotoSlots','photoScopeId','editingExisting'])delete result[key]; }
  if (patch.data) result.data=sanitizeDraftData({...current.data,...patch.data},current.kind);
  if (patch.editor) result.editor=editorState({...current.editor,...patch.editor});
  if (Number.isInteger(patch.step)) result.step=Math.min(LAST_EDITOR_STEP,Math.max(0,patch.step));
  if (patch.phase) result.phase=patch.phase;
  return requiredDraft(result);
}
export function saveDraft(draft,storage=globalThis.localStorage) {
  const result=requiredDraft(draft),raw=JSON.stringify(result);
  // Navigation and the automatic title alone are not a started search. Keep
  // its in-memory editor usable without leaving an empty "recent search".
  if (isEmptySearchDraft(result)) {
    try {
      const raw=storage?.getItem(DRAFT_STORAGE_KEY),stored=raw?normalizedDraft(JSON.parse(raw)):null;
      // Another tab may already have finalized this same creation identity.
      if (stored?.id===result.id && stored.phase==='editing' && !stored.completedData && Date.parse(stored.updatedAt)<=Date.parse(result.updatedAt)) clearDraft(result.id,storage);
    } catch {}
    return result;
  }
  if (raw.length>MAX_BYTES) throw new Error('A vázlat túl nagy a helyi mentéshez.');
  try { if (!storage?.setItem) throw new Error();storage.setItem(DRAFT_STORAGE_KEY,raw); } catch { throw new Error('A vázlat nem menthető a böngészőben. Ellenőrizd a helyi tárhelyet.'); }
  return result;
}
export function clearDraft(id,storage=globalThis.localStorage) {
  try { const raw=storage?.getItem(DRAFT_STORAGE_KEY);if (!raw || JSON.parse(raw)?.id?.toLowerCase() !== String(id).toLowerCase()) return false; storage.removeItem(DRAFT_STORAGE_KEY);return true; } catch { return false; }
}
export function loadDraft(storage=globalThis.localStorage,{now}={}) {
  let raw,value;
  try { raw=storage?.getItem(DRAFT_STORAGE_KEY);if (!raw || raw.length>MAX_BYTES) return null;value=JSON.parse(raw); } catch {return null;}
  const draft=normalizedDraft(value);
  if (!draft || Date.parse(draft.expiresAt)<=clock(now) || isEmptySearchDraft(draft)) {if (value?.id) clearDraft(value.id,storage);return null;}
  if (Object.hasOwn(value,'expectedEmail')) {
    // Drop only the retired hint; retain the exact stored payload, timestamps
    // and receipt. A sibling's replacement must never be overwritten by a read.
    try {
      if (storage.getItem(DRAFT_STORAGE_KEY) === raw) {
        const migrated={...value};delete migrated.expectedEmail;
        storage.setItem(DRAFT_STORAGE_KEY,JSON.stringify(migrated));
      }
    } catch {}
  }
  return draft;
}
/** Empty editing forms are transient; completed input and save receipts remain durable. */
export function isEmptySearchDraft(draft) {
  if (draft?.kind!=='search' || draft.phase!=='editing' || draft.completedData) return false;
  const data=draft.data||{},filled=value=>value!=null&&String(value).trim()!=='';
  if (filled(draft.editor?.query) || draft.editor?.titleGenerated!==true&&filled(data.title)) return false;
  const locations=Object.hasOwn(data,'locationIds')?data.locationIds:draft.editor?.locations?.length?draft.editor.locations:data.locations;
  if (Array.isArray(locations)?locations.some(value=>filled(typeof value==='object'?value?.id:value)):filled(locations)) return false;
  // Canonical choices supersede stale city/area metadata from an earlier seed.
  if (!Object.hasOwn(data,'locationIds') && ['city','district','locationId'].some(field=>filled(data[field]))) return false;
  if (['description','type','condition','building','constructionAge','view','ceilingHeight','heatingType','minEnergyRating','atticPreference','moveIn','financing'].some(field=>filled(data[field]))) return false;
  if (['minPrice','maxPrice','publicMaxPrice','minArea','maxArea','minRooms','maxRooms','minBuildability','minBuildingHeight'].some(field=>filled(data[field]))) return false;
  if (['balcony','elevator','airConditioning','privateGarden','excludeTopFloor','excludeGroundFloorAndBelow','higherFloorWithElevator'].some(field=>data[field]===true||data[field]==='true')) return false;
  if (['conditions','buildings','constructionAges','views','floors','heatingTypes','commercialTypes','landTypes','landPositions','landZones','landElectricityOptions','landWaterOptions','landGasOptions','landSewerOptions'].some(field=>Array.isArray(data[field])?data[field].some(filled):filled(data[field]))) return false;
  return true;
}
function completed(draft) { const result={...draft};if (!result.completedData) result.completedData=freeze(sanitizeDraftData(clone(result.data),result.kind));return result; }
/** Freeze only form data while authentication selects the eventual owner. */
export function prepareDraftForAuth(draft,{now}={}) {
  const result=completed(touch(requiredDraft(draft),now));
  if (!['saving','awaiting-photo-payment','uploading-photos','saved'].includes(result.phase)) result.phase='awaiting-auth';return result;
}
export function bindDraft(draft,user,{now,allowOwnerChange=false}={}) {
  const result=touch(requiredDraft(draft),now),ownerId=typeof user?.id === 'string'?user.id:'';
  if (!ownerId.trim()) throw new Error('A vázlat mentéséhez jelentkezz be.');
  const canChangeOwner=allowOwnerChange && ['editing','awaiting-auth'].includes(result.phase);
  if (result.ownerId && result.ownerId !== ownerId && !canChangeOwner) throw new Error('A vázlat másik fiókhoz tartozik. Jelentkezz be a mentéshez használt fiókkal.');
  if(result.ownerId&&result.ownerId!==ownerId)for(const field of ['data','completedData','creationData'])if(result[field]){const source={...result[field]};delete source.addressValidation;delete source.addressValidationExpiresAt;result[field]=field==='data'?source:freeze(source);}
  result.ownerId=ownerId;return result;
}
export function prepareDraftSave(draft,user,{now,photoTerms}={}) {
  const result=completed(bindDraft(draft,user,{now}));
  if (['awaiting-photo-payment','uploading-photos','saved'].includes(result.phase)) return result;
  // An old uncertain POST must replay its original full payload. Only a new
  // property creation separates the initial ad from its later paid photos.
  if (result.kind==='property' && result.phase!=='saving' && !result.creationData) {
    const terms=photoAttachment({images:[],photoCapacity:photoTerms?.photoCapacity??result.completedData.photoCapacity??10,photoPurchaseCredits:photoTerms?.photoPurchaseCredits??result.completedData.photoPurchaseCredits??0});
    result.creationData=freeze({...clone(result.completedData),...terms});
  }
  result.phase='saving';return result;
}
/** Called only after the server confirms that the historical creation key has no saved property. */
export function prepareLegacyDraftCreation(draft,{now,photoTerms}={}) {
  const result=touch(requiredDraft(draft),now);
  if(result.kind!=='property'||result.phase!=='saving'||result.creationData||!result.ownerId||!result.completedData)throw new Error('Csak egy még nem azonosított korábbi hirdetésmentés folytatható így.');
  const terms=photoAttachment({images:[],photoCapacity:photoTerms?.photoCapacity??result.completedData.photoCapacity??10,photoPurchaseCredits:photoTerms?.photoPurchaseCredits??result.completedData.photoPurchaseCredits??0});
  result.creationData=freeze({...clone(result.completedData),...terms});return result;
}
function confirmedPhotoRights(property,draft) {
  if (!property || typeof property!=='object' || property.id!==draft.savedEntityId || property.ownerId!==draft.ownerId
      || !Number.isInteger(property.photoCapacity) || property.photoCapacity<10 || property.photoCapacity>MAX_PROPERTY_PHOTOS
      || !Array.isArray(property.photoSlots) || property.photoSlots.length>MAX_PROPERTY_PHOTOS-10)
    throw new Error('A fényképhelyek aktiválásáról nem érkezett érvényes szerveroldali visszaigazolás.');
  const ids=new Set(),slots=property.photoSlots.map(slot=>{
    if (!slot || !validUuid(slot.id) || ids.has(slot.id.toLowerCase()) || typeof slot.expiresAt!=='string' || !Number.isFinite(Date.parse(slot.expiresAt)) || typeof slot.expired!=='boolean'
        || slot.url!=null && (typeof slot.url!=='string' || slot.url.length>2000 || !/^https:\/\//i.test(slot.url)))
      throw new Error('A fényképhelyek aktiválásáról nem érkezett érvényes szerveroldali visszaigazolás.');
    ids.add(slot.id.toLowerCase());return {id:slot.id.toLowerCase(),url:slot.url??null,expiresAt:new Date(slot.expiresAt).toISOString(),expired:slot.expired,isFree:false};
  });
  if (property.photoCapacity!==10+slots.filter(slot=>!slot.expired).length)throw new Error('Az aktív fényképhelyek száma eltér a szerver visszaigazolásától.');
  return {activePhotoCapacity:property.photoCapacity,activePhotoSlots:freeze(slots)};
}
/** An ad and its unpaid reservations exist before checkout; no upload right is inferred from the quote. */
export function acknowledgeDraftCreation(draft,entityId,{now,purchaseId=null,property=null,photoScopeId,editingExisting=false}={}) {
  const result=touch(requiredDraft(draft),now);
  if (result.kind!=='property' || !['saving','awaiting-photo-payment','uploading-photos'].includes(result.phase) || !result.ownerId
      || typeof entityId!=='string' || !entityId.trim() || entityId.length>100
      || result.savedEntityId && result.savedEntityId!==entityId || purchaseId!=null && !validUuid(purchaseId)
      || result.photoPurchaseId && purchaseId!=null && result.photoPurchaseId!==purchaseId.toLowerCase()) throw new Error('A létrehozott hirdetés azonosítója hiányzik vagy eltér.');
  result.savedEntityId=entityId;
  if(property)Object.assign(result,confirmedPhotoRights(property,result));
  if(photoScopeId!=null){if(photoScopeId!==result.id&&photoScopeId!==`property:${result.ownerId}:${entityId}`)throw new Error('A fényképpiszkozat másik hirdetéshez vagy fiókhoz tartozik.');result.photoScopeId=photoScopeId;}
  if(editingExisting){if(!property)throw new Error('A meglévő hirdetés szerveroldali visszaigazolása hiányzik.');result.editingExisting=true;}
  if (purchaseId) {
    result.photoPurchaseId=purchaseId.toLowerCase();result.paymentRequestId=result.paymentRequestId||newUuid();result.phase='awaiting-photo-payment';delete result.photoData;
  } else {
    if(result.photoPurchaseId && result.phase==='awaiting-photo-payment')throw new Error('Előbb fejezd be a fényképhelyek fizetését.');
    result.phase='uploading-photos';
  }
  return result;
}
/** Only an authoritative active purchase response can release paid-photo uploads. */
export function acknowledgeDraftPhotoPayment(draft,receipt,{now}={}) {
  const result=touch(requiredDraft(draft),now),purchase=receipt?.purchase;
  if (result.kind!=='property' || !['awaiting-photo-payment','uploading-photos'].includes(result.phase) || !result.photoPurchaseId
      || !purchase || purchase.id!==result.photoPurchaseId || purchase.propertyId!==result.savedEntityId || purchase.status!=='active')
    throw new Error('A fizetést a szerver még nem igazolta vissza. A fényképeket megőriztük.');
  Object.assign(result,confirmedPhotoRights(receipt.property,result));
  const nextPurchase=result.activePhotoCapacity<Number(result.completedData.photoCapacity??10)&&Array.isArray(receipt.property.pendingPhotoPurchaseIds)?receipt.property.pendingPhotoPurchaseIds.find(id=>validUuid(id)&&id.toLowerCase()!==result.photoPurchaseId):null;
  if(nextPurchase){result.photoPurchaseId=nextPurchase.toLowerCase();result.paymentRequestId=newUuid();result.phase='awaiting-photo-payment';}else result.phase='uploading-photos';
  return result;
}
function photoAttachment(value) {
  if (!value || typeof value!=='object' || Array.isArray(value) || !Array.isArray(value.images)
      || value.images.length>MAX_PROPERTY_PHOTOS || value.images.some(item=>typeof item!=='string' || !item || item.length>2000)
      || !Number.isInteger(value.photoCapacity) || value.photoCapacity<10 || value.photoCapacity>MAX_PROPERTY_PHOTOS
      || !Number.isInteger(value.photoPurchaseCredits??0) || (value.photoPurchaseCredits??0)<0 || (value.photoPurchaseCredits??0)>MAX_PROPERTY_PHOTOS-10)
    throw new Error('A fényképek mentési adatai hiányosak vagy érvénytelenek.');
  return freeze({images:[...value.images],photoCapacity:value.photoCapacity,photoPurchaseCredits:value.photoPurchaseCredits??0});
}
export function prepareDraftPhotos(draft,receipt,{now}={}) {
  const result=touch(requiredDraft(draft),now);
  if (result.kind!=='property' || result.phase!=='uploading-photos') throw new Error('Előbb hozd létre az ingatlanhirdetést.');
  const photoData=photoAttachment(receipt);
  const expiredUrls=new Set((result.activePhotoSlots||[]).filter(slot=>slot.expired).map(slot=>slot.url));
  if (photoData.photoCapacity>(result.activePhotoCapacity??10) || photoData.images.filter(url=>!expiredUrls.has(url)).length>(result.activePhotoCapacity??10) || photoData.photoPurchaseCredits!==0) throw new Error('Előbb aktiváld a szükséges fényképhelyeket. A fizetést a szervernek kell visszaigazolnia.');
  if (result.photoData && JSON.stringify(result.photoData)!==JSON.stringify(photoData)) throw new Error('A megkezdett fényképmentés adatai már nem módosíthatók.');
  result.photoData=photoData;return result;
}
export function markDraftSaved(draft,entityId,{now}={}) {
  const result=touch(requiredDraft(draft),now);if (result.phase==='awaiting-photo-payment')throw new Error('Előbb fejezd be a fényképhelyek fizetését.');if (!result.ownerId || !result.completedData || typeof entityId !== 'string' || !entityId) throw new Error('A mentés eredménye hiányos.');
  if (result.savedEntityId && result.savedEntityId!==entityId) throw new Error('A mentett hirdetés azonosítója eltér.');
  return {...result,phase:'saved',savedEntityId:entityId.slice(0,100)};
}

const finite = value => value == null || value === '' || typeof value === 'boolean' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const selectedLocations = (source,override) => safeLocations(override ?? source?.locations);
const propertyTypes = ['Lakás','Ház','Telek','Nyaraló','Garázs','Iroda','Üzlethelyiség','Egyéb'];
const knownChoice = (value,options,normalize=value=>value) => options.includes(normalize(value)) ? normalize(value) : '';
const single = (values,options,normalize) => Array.isArray(values) && values.length===1 ? knownChoice(values[0],options,normalize) : '';
/** Strict public seed contract shared by the API adapter and the fictional demo. */
export function sanitizeTeaserPrefill(kind,value={}, {pricesInHuf=false}={}) {
  const source=value && typeof value==='object'?value:{},data={locations:safeLocations(source.locations)};
  if (propertyTypes.includes(source.type)) data.type=source.type;
  const numbers=kind==='property'?['price','area','rooms','wholeRooms','halfRooms','lotArea','floor','buildingFloors']:['minPrice','maxPrice','minArea','maxArea','minRooms','maxRooms'];
  for (const field of numbers) {const number=finite(kind==='search'&&field==='maxPrice'?(source.publicMaxPrice==null||source.publicMaxPrice===''?source.maxPrice:source.publicMaxPrice):source[field]);data[field]=number!=null && pricesInHuf && ['price','minPrice','maxPrice'].includes(field)?number/1000000:number;}
  if (kind==='search') for (const field of ['minRooms','maxRooms']) data[field]=normalizeSearchRoomBound(data[field]);
  if (kind==='property') for (const [field,options,normalize] of [['condition',CONDITION_OPTIONS,normalizeCondition],['building',BUILDING_OPTIONS,normalizeBuilding],['view',VIEW_OPTIONS],['heatingType',HEATING_OPTIONS,normalizeHeating]]) data[field]=knownChoice(source[field],options,normalize);
  else {
    for (const [field,options,normalize] of [['conditions',CONDITION_OPTIONS,normalizeCondition],['buildings',BUILDING_OPTIONS,normalizeBuilding],['constructionAges',CONSTRUCTION_AGE_OPTIONS],['views',VIEW_OPTIONS],['heatingTypes',HEATING_OPTIONS,normalizeHeating]]) data[field]=[...new Set((Array.isArray(source[field])?source[field]:[]).slice(0,50).map(value=>knownChoice(value,options,normalize)).filter(Boolean))];
    data.floors=[...new Set((Array.isArray(source.floors)?source.floors:[]).slice(0,50).map(finite).map(value=>Number.isInteger(value)&&value>=8&&value<=11?8:value).filter(value=>value!=null&&FLOOR_OPTIONS.some(option=>option.value===value)))];
  }
  data.ceilingHeight=knownChoice(source.ceilingHeight,CEILING_HEIGHT_OPTIONS);data.balcony=kind==='property'?(typeof source.balcony==='boolean'?source.balcony:null):source.balcony===true;data.elevator=source.elevator===true;
  if (kind==='property') {
    Object.assign(data,normalizeConstructionYear(source));data.constructionAge=constructionAgeForProperty(data);
    if (!Number.isInteger(data.buildingFloors) || data.buildingFloors<0 || data.buildingFloors>200 || data.floor!=null && data.floor>data.buildingFloors && !(data.floor===0.5 && data.buildingFloors===0)) data.buildingFloors=null;
    data.floorIsUpperRange=data.floor===9 && source.floorIsUpperRange===true;
    data.isAttic=data.type==='Ház'?null:typeof source.isAttic==='boolean'?source.isAttic:null;
    data.energyRating=source.energyRatingScheme==='2023'?energyCode(source.energyRating):text(source.energyRating,20);
    data.energyRatingScheme=data.energyRating&&source.energyRatingScheme==='2023'?'2023':'';
    data.airConditioning=typeof source.airConditioning==='boolean'?source.airConditioning:null;
    data.privateGarden=data.type==='Lakás' && typeof source.privateGarden==='boolean'?source.privateGarden:null;
  } else {
    data.atticPreference=data.type!=='Ház'&&['only','exclude'].includes(source.atticPreference)?source.atticPreference:'';
    data.minEnergyRating=energyCode(source.minEnergyRating);
    data.excludeTopFloor=data.type!=='Ház' && source.excludeTopFloor===true;
    data.higherFloorWithElevator=data.type!=='Ház' && source.higherFloorWithElevator===true;
    data.excludeGroundFloorAndBelow=data.type!=='Ház' && source.excludeGroundFloorAndBelow===true;
    data.airConditioning=source.airConditioning===true;
    data.privateGarden=data.type==='Lakás' && source.privateGarden===true;
  }
  if (data.type==='Ház') {data.balcony=false;data.elevator=false;if (kind==='search') data.floors=[];else {data.floor=null;data.floorIsUpperRange=false;data.buildingFloors=null;}}
  const normalized=kind==='property'?normalizePropertyLand({...data,...Object.fromEntries(LAND_PROPERTY_FIELDS.map(field=>[field,source[field]]))}):normalizeSearchLand({...data,...Object.fromEntries(LAND_SEARCH_FIELDS.map(field=>[field,source[field]]))});
  return kind==='property'?normalizePropertyCommercial({...normalized,commercialType:source.commercialType}):normalizeSearchCommercial({...normalized,commercialTypes:source.commercialTypes});
}
/** Names describe the user's new profile and remain ordinary editable form values. */
export function suggestEntityTitle(kind,data={}) {
  const locations=selectedLocations(data),ids=kind==='property'?[data.locationId]:data.locationIds;
  const places=locations.length?locations:(Array.isArray(ids)?ids:[]).map(getLocation).filter(Boolean);
  const type=propertyTypes.includes(data.type)?data.type:'Ingatlan';
  const place=places[0]?.label || '';
  const suffix=places.length>1?` +${places.length-1} helyszín`:'';
  const sought=({'Lakás':'Lakást','Ház':'Házat','Telek':'Telket','Nyaraló':'Nyaralót','Garázs':'Garázst','Iroda':'Irodát','Üzlethelyiség':'Üzlethelyiséget','Egyéb':'Ingatlant','Ingatlan':'Ingatlant'})[type];
  const start=kind==='property'?`Eladó ${type==='Egyéb'?'egyéb ingatlan':type.toLocaleLowerCase('hu-HU')}`:`${sought} keresek`;
  const number=value=>new Intl.NumberFormat('hu-HU',{maximumFractionDigits:2}).format(value);
  const detail=(value,unit)=>{const parsed=finite(value);return parsed!=null && parsed>0?`${number(parsed)}${unit}`:'';};
  const price=kind==='property'?detail(data.price,' M Ft'):detail(data.publicMaxPrice==null||data.publicMaxPrice===''?data.maxPrice:data.publicMaxPrice,' M Ft-ig');
  const area=kind==='property'?detail(data.area,' m²'):detail(data.minArea,'+ m²');
  const rooms=!hasRoomParameters(data)?'':kind==='property'?detail(data.rooms,' szoba'):detail(data.minRooms,'+ szoba');
  // Keep only two compact identifying figures, with room count as a fallback.
  const figures=[price,area,rooms].filter(Boolean).filter(value=>value.length<=20).slice(0,2);
  while (figures.length && start.length+suffix.length+figures.join(', ').length+(place?16:3)>70) figures.pop();
  const tail=figures.length?` · ${figures.join(', ')}`:'';
  const prefix=`${start}${place?' – ':''}`,available=70-prefix.length-suffix.length-tail.length;
  const label=place.length<=available?place:`${place.slice(0,Math.max(0,available-1)).trimEnd()}…`;
  return `${prefix}${label}${suffix}${tail}`;
}
/** Public teasers are seeds, never identities or an exact address for another home. Prices use the UI's million-HUF unit. */
export function prefillFromTeaser(targetKind,teaser,{locations}={}) {
  if (!kinds.includes(targetKind)) throw new Error('Érvénytelen profiltípus.');
  const source=teaser?.prefill && typeof teaser.prefill === 'object'?teaser.prefill:teaser??{};
  const chosen=selectedLocations(source,locations),data={};
  if (propertyTypes.includes(source.type)) data.type=source.type;
  if (targetKind==='search') {
    data.locations=chosen;data.locationIds=chosen.map(location=>location.id);
    const price=finite(source.price),area=finite(source.area),rooms=finite(source.rooms);
    // Multiply by integer ratios before rounding: 50 * 1.1 is not exactly 55 in JS.
    const maxPrice=price!=null && price>0?Math.ceil(price*11/50)*5:null;
    const minArea=area!=null && area>0?Math.floor(area*9/50)*5:null;
    // A new minimum must still admit the source property's half-room total.
    const minRooms=rooms!=null?Math.floor(rooms):null;
    Object.assign(data,{minPrice:null,maxPrice,publicMaxPrice:null,hideMaxPrice:false,minArea:minArea>0?minArea:null,maxArea:null,minRooms:minRooms>=1?minRooms:null,maxRooms:null});
    for (const [field,plural,options,normalize] of [['condition','conditions',CONDITION_OPTIONS,normalizeCondition],['building','buildings',BUILDING_OPTIONS,normalizeBuilding],['constructionAge','constructionAges',CONSTRUCTION_AGE_OPTIONS],['view','views',VIEW_OPTIONS],['heatingType','heatingTypes',HEATING_OPTIONS,normalizeHeating]]) {
      const choice=knownChoice(field==='constructionAge'?constructionAgeForProperty(source):source[field],options,normalize);data[plural]=choice?[choice]:[];
    }
    data.ceilingHeight=knownChoice(source.ceilingHeight,CEILING_HEIGHT_OPTIONS);
    const floor=finite(source.floor);data.floors=floor==null?[]:FLOOR_OPTIONS.some(option=>option.value===Math.min(8,floor))?[Math.min(8,floor)]:[];
    data.balcony=source.balcony===true;data.elevator=source.elevator===true;
    data.excludeTopFloor=false;data.excludeGroundFloorAndBelow=false;data.higherFloorWithElevator=false;
    data.atticPreference=typeof source.isAttic==='boolean'?(source.isAttic?'only':'exclude'):'';
    data.minEnergyRating=knownEnergyRating(source)>=0?energyCode(source.energyRating):'';
    data.airConditioning=source.airConditioning===true;
    data.privateGarden=data.type==='Lakás' && source.privateGarden===true;
  } else {
    if (chosen.length===1 && isPropertyLocation(chosen[0])) {data.locationId=chosen[0].id;data.locations=chosen;}
    for (const [min,max,target] of [['minPrice','maxPrice','price'],['minArea','maxArea','area'],['minRooms','maxRooms','rooms']]) {
      const low=finite(source[min]),high=finite(source[max]);if (low!=null && low===high) data[target]=low;
    }
    for (const [plural,field,options,normalize] of [['conditions','condition',CONDITION_OPTIONS,normalizeCondition],['buildings','building',BUILDING_OPTIONS,normalizeBuilding],['views','view',VIEW_OPTIONS],['heatingTypes','heatingType',HEATING_OPTIONS,normalizeHeating]]) {const choice=single(source[plural],options,normalize);if (choice) data[field]=choice;}
    const ceilingHeight=knownChoice(source.ceilingHeight,CEILING_HEIGHT_OPTIONS);if (ceilingHeight) data.ceilingHeight=ceilingHeight;
    if (source.atticPreference!=='only' && Array.isArray(source.floors) && source.floors.length===1 && finite(source.floors[0])!=null && finite(source.floors[0])<8) data.floor=finite(source.floors[0]);
    if(source.atticPreference==='exclude')data.isAttic=false;
    else if(source.atticPreference==='only'&&!source.floors?.length)data.isAttic=true;
    if (source.balcony===true) data.balcony=true;if (source.elevator===true) data.elevator=true;
    if (source.airConditioning===true) data.airConditioning=true;
    if (data.type==='Lakás' && source.privateGarden===true) data.privateGarden=true;
  }
  if (data.type==='Ház') {data.balcony=false;data.elevator=false;if (targetKind==='search') {data.floors=[];data.excludeTopFloor=false;data.excludeGroundFloorAndBelow=false;data.higherFloorWithElevator=false;}else {delete data.floor;delete data.floorIsUpperRange;delete data.buildingFloors;}}
  if(isLandProperty(data)){
    if(targetKind==='search'){const p=normalizePropertyLand(source);for(const [field,plural] of [['landType','landTypes'],['landPosition','landPositions'],['landZone','landZones'],['landElectricity','landElectricityOptions'],['landWater','landWaterOptions'],['landGas','landGasOptions'],['landSewer','landSewerOptions']])data[plural]=p[field]?[p[field]]:[];data.minBuildability=p.maxBuildability;data.minBuildingHeight=p.maxBuildingHeight;Object.assign(data,normalizeSearchLand(data));}
    else{const s=normalizeSearchLand(source);for(const [plural,field] of [['landTypes','landType'],['landPositions','landPosition'],['landZones','landZone'],['landElectricityOptions','landElectricity'],['landWaterOptions','landWater'],['landGasOptions','landGas'],['landSewerOptions','landSewer']])if(s[plural].length===1)data[field]=s[plural][0];Object.assign(data,normalizePropertyLand(data));}
  }
  if(isCommercialProperty(data)){if(targetKind==='search'){const p=normalizePropertyCommercial(source);data.commercialTypes=p.commercialType?[p.commercialType]:[];Object.assign(data,normalizeSearchCommercial(data));}else{const s=normalizeSearchCommercial(source);if(s.commercialTypes.length===1)data.commercialType=s.commercialTypes[0];Object.assign(data,normalizePropertyCommercial(data));}}
  data.title=suggestEntityTitle(targetKind,data);
  return sanitizeDraftData(data,targetKind);
}

/** Clone public search criteria without identity, description or a hidden budget. */
export function prefillFromSearchClone(teaser,{locations}={}) {
  const source=teaser?.clonePrefill&&typeof teaser.clonePrefill==='object'?teaser.clonePrefill:teaser?.prefill&&typeof teaser.prefill==='object'?teaser.prefill:teaser??{};
  const chosen=selectedLocations(source,locations);
  const data=sanitizeTeaserPrefill('search',{...source,locations:chosen});
  data.locationIds=chosen.map(location=>location.id);
  data.publicMaxPrice=null;data.hideMaxPrice=false;
  for(const [field,limit]of [['moveIn',200],['financing',300]])if(typeof source[field]==='string')data[field]=text(source[field],limit);
  data.title=suggestEntityTitle('search',data);
  return sanitizeDraftData(data,'search');
}
