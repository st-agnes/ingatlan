import {COMMERCIAL_PROPERTY_FIELDS,COMMERCIAL_SEARCH_FIELDS,hasRoomParameters} from './commercial-attributes.js';
import {LAND_PROPERTY_FIELDS,LAND_SEARCH_FIELDS,isLandProperty,normalizePropertyLand,normalizeSearchLand} from './land-attributes.js';
import {MAX_PROPERTY_PHOTOS,normalizePhotoCapacity} from './property-photo-policy.js';
import {assertDescriptionContactFree} from './contact-policy.js';
import {normalizeUserNames,userDisplayName,publicUserFirstName} from './user-names.js';
import {normalizeHungarianPhone} from './phone-number.js';
import { MAX_SEARCH_LOCATIONS, locations, getLocation, resolveLegacyLocations, isPropertyLocation, registerLocations, searchLocations, searchStreets, resolveStreetLocation, isStreetId } from './locations.js';
import {demoPropertyAddresses} from './demo-property-addresses.js';
import {streetDemoData} from './street-demo-data.js';
import {validateCataloguePropertyAddress,hasNoPostalAddress,validateMapPropertyAddress} from './property-address.js';
import {normalizePropertyAttributes, normalizeSearchAttributes} from './attributes.js';
import {normalizeAccountType,likeCost,canInteract,normalizeReportReason,normalizeListingProfilePagination,normalizeIncomingPagination} from './accounts.js';
import {prepareSearch,evaluateMatch,exactLocationMatch,valueForMoney,searchSpecificity,publicMaxPrice} from './matching.js';
import {publicTitle} from './public-profile.js';
import {FEEDBACK_OPTIONS,FEEDBACK_QUESTION,FEEDBACK_PACKAGE_SIZES,FEEDBACK_DURATION_DAYS,FEEDBACK_PROMPT_SPACING,FEEDBACK_INVITATION_MINUTES,feedbackTitle} from './feedback.js';
import {sanitizeDraftData,sanitizeTeaserPrefill} from './onboarding.js';

/** Browser-only demonstration store. Real deployments use the authenticated .NET API. */
export const STORAGE_KEY = 'otthonra.demo.v3';
export const SELLER_LIKE_COST = 2;
export const LIKE_RESPONSE_DAYS = 14;
const LIKE_RESPONSE_WINDOW = LIKE_RESPONSE_DAYS * 86400000;
const clone = value => JSON.parse(JSON.stringify(value));
const uid = prefix => `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
const userProfile=user=>user?{...user,...normalizeUserNames(user),name:userDisplayName(user)}:user;
const photos = ['/assets/home.jpg','/assets/living.jpg','/assets/bedroom.jpg','/assets/kitchen.jpg','/assets/terrace.jpg','/assets/living.jpg'];
const numeric = (value, fallback) => value === '' || value == null ? fallback : typeof value === 'boolean' ? NaN : Number(value);
const currentDecision=row=>!row.retiredAt;
const listingPausedError=()=>Object.assign(new Error('Ez a hirdetés jelenleg szünetel.'),{status:409,code:'LISTING_PAUSED'});
const decisionMetadata=(mine,opposite)=>({myDecisionId:mine?.id??null,myDecisionAt:mine?.createdAt??null,myDecision:mine?(mine.liked?'liked':'passed'):null,oppositeDecisionId:opposite?.id??null,oppositeDecisionAt:opposite?.createdAt??null,oppositeDecisionLiked:typeof opposite?.liked==='boolean'?opposite.liked:null});
const storedInstant = value => typeof value==='string'&&value.trim()?Date.parse(value):NaN;
const incomingExpiry=(decision,at)=>{const created=storedInstant(decision?.createdAt),deadline=created+LIKE_RESPONSE_WINDOW;return Number.isFinite(created)?{expiresAt:new Date(deadline).toISOString(),isExpired:storedInstant(at)>=deadline}:{};};
const pageCursor=(type,userId,active,snapshotAt,last)=>'demo:'+encodeURIComponent(JSON.stringify({version:1,type,userId,kind:active.kind,id:active.id,snapshotAt,...last}));
function demoPageSnapshot(options,type,userId,active,at){
 const cursor=options?.cursor;if(cursor==null)return {snapshotAt:at,last:null};
 let data;try{if(typeof cursor!=='string'||cursor.length>4096||!cursor.startsWith('demo:'))throw new Error();data=JSON.parse(decodeURIComponent(cursor.slice(5)));}catch{throw new Error('Érvénytelen lapozási kurzor.');}
 const elapsed=storedInstant(at)-storedInstant(data.snapshotAt);
 if(data.version!==1||data.type!==type||data.userId!==userId||data.kind!==active?.kind||data.id!==active?.id||!Number.isFinite(elapsed)||elapsed<0||elapsed>86400000||typeof data.lastId!=='string'||!Number.isFinite(storedInstant(data.lastAt))||['incoming','outgoing-status'].includes(type)&&![0,1,2,...(type==='incoming'?[3,4]:[])].includes(data.lastGroup))throw new Error('Érvénytelen vagy lejárt lapozási kurzor.');
 return {snapshotAt:data.snapshotAt,last:data};
}
const createdOrder=(a,b)=>String(a.createdAt)===String(b.createdAt)?(String(a.id)===String(b.id)?0:String(a.id)>String(b.id)?-1:1):String(a.createdAt)>String(b.createdAt)?-1:1;
const locationError = () => new Error('Válassz érvényes települést vagy budapesti kerületet a találati listából.');
const stablePayload = value => JSON.stringify(value,(_,item)=>item && typeof item==='object' && !Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
// This tiny source-backed subset makes the fictional seed usable without downloading the nationwide catalogue.
const demoAddressStreets=new Map();
for(const address of demoPropertyAddresses){
 if(streetDemoData.some(street=>street.id===address.streetId))continue;
 const street=demoAddressStreets.get(address.streetId)||{id:address.streetId,city:address.city,district:address.district,
  streetName:address.streetName,label:`${address.city}${address.district?' '+address.district+' kerület':''}, ${address.streetName}`,kind:'street',postalCodes:[]};
 if(!street.postalCodes.includes(address.postalCode))street.postalCodes.push(address.postalCode);demoAddressStreets.set(address.streetId,street);
}
const demoStreets=registerLocations([...streetDemoData,...demoAddressStreets.values()]);
function withLocations(entity, kind, strict = false) {
  let locations,invalidPropertyId,invalidSearchIds;
  if (kind === 'property' && ((Object.hasOwn(entity, 'locationId') && (strict || entity.locationId != null)) || entity.location?.id)) {
    const id=Object.hasOwn(entity,'locationId')&&(strict||entity.locationId!=null)?entity.locationId:entity.location.id;
    const location=getLocation(id);
    locations=isPropertyLocation(location)?[location]:[];
    if(strict&&!isPropertyLocation(location))throw locationError();
    if(!strict&&!locations.length){
      if(id==null||typeof id==='string'&&!id.trim())locations=resolveLegacyLocations(entity);
      else invalidPropertyId=id;
    }
  } else if (kind === 'search' && Object.hasOwn(entity, 'locationIds') && (strict || entity.locationIds != null)) {
    const ids = Array.isArray(entity.locationIds) ? [...new Set(entity.locationIds)] : [];
    const tooMany = Array.isArray(entity.locationIds) && entity.locationIds.length > MAX_SEARCH_LOCATIONS;
    locations=ids.map(getLocation).filter(Boolean);
    if(strict&&(!ids.length||tooMany||locations.length!==ids.length))throw locationError();
    if(!strict){
      if(!Array.isArray(entity.locationIds)||tooMany||locations.length!==ids.length){invalidSearchIds=entity.locationIds;locations=[];}
      else if(!ids.length)locations=resolveLegacyLocations(entity);
    }
  } else {
    locations = resolveLegacyLocations(entity);
  }
  if (strict && !locations.length) throw locationError();
  if (kind === 'property') {
    const location = locations[0] || null;
    return {...entity, locationId:location?.id ?? invalidPropertyId ?? '', location:clone(location), city:location?.city ?? entity.city ?? '', district:location ? location.district || '' : entity.district ?? '', lotArea:entity.type === 'Ház' ? numeric(entity.lotArea, null) : null};
  }
  return {...entity, locationIds:invalidSearchIds===undefined?locations.map(location=>location.id):clone(invalidSearchIds), locations:clone(locations), city:locations[0]?.city ?? entity.city ?? '', districts:locations.filter(location=>location.city === locations[0]?.city && location.district).map(location=>location.district)};
}
function migrateLocations(state) {
  state.users=state.users.map(user=>{const {name,displayName,...stored}=user;return {...stored,...normalizeUserNames(user),accountType:normalizeAccountType(user.accountType),feedbackPassCounter:Number.isSafeInteger(user.feedbackPassCounter)?Math.max(0,Math.min(FEEDBACK_PROMPT_SPACING,user.feedbackPassCounter)):0};});
  state.reports=Array.isArray(state.reports)?state.reports.map(report=>({...report,reason:report.reason??'suspected_agent'})):[];
  state.notifications=Array.isArray(state.notifications)?state.notifications:[];
  state.photoRenewalReceipts=Array.isArray(state.photoRenewalReceipts)?state.photoRenewalReceipts:[];
  state.decisionChangeReceipts=Array.isArray(state.decisionChangeReceipts)?state.decisionChangeReceipts:[];
  state.discoveryAlerts=Array.isArray(state.discoveryAlerts)?state.discoveryAlerts:[];
  for(const key of ['propertyImpressions','searchImpressions','feedbackPackages','feedbackInvitations'])state[key]=Array.isArray(state[key])?state[key]:[];
  // Saved search metadata is the bounded subset chosen from the demo's public catalogue.
  for (const search of state.searches) registerLocations(search.locations);
  state.properties = state.properties.map(entity=>{
    const property=normalizePropertyAttributes(withLocations({...entity,paused:entity.paused===true}, 'property'));
    const details=property.addressDetails;
    if(isLandProperty(property)&&details?.noPostalAddress===true){property.streetId=null;property.address='';property.hideStreet=property.hideHouseNumber=true;Object.assign(details,{street:'',streetId:null,houseNumber:'',postalCode:''});return property;}
    const savedId=details?.streetId ?? property.streetId;
    const street=getLocation(savedId);
    const exact=details&&resolveStreetLocation(details.street,property.location,details.postalCode,street?[street]:[]);
    // An unchanged private association survives a reload before its public metadata is queried again.
    // Unknown IDs still cannot match until the search/picker registers the real catalogue choice.
    property.streetId=street?exact?.id??null:isStreetId(savedId)?savedId:null;
    if(details)details.streetId=property.streetId;
    return property;
  });
  state.searches = state.searches.map(entity=>normalizeSearchAttributes(withLocations({...entity,paused:entity.paused===true}, 'search')));
  for(const match of state.matches){
    const received=(match.messages||[]).filter(message=>message.senderId!==state.userId&&!Object.hasOwn(message,'readAt'));
    const legacyUnread=Math.max(0,Math.floor(Number(match.unread)||0)),unread=new Set(received.slice(Math.max(0,received.length-legacyUnread)).map(message=>message.id));
    for(const message of match.messages||[])if(!Object.hasOwn(message,'readAt'))message.readAt=message.senderId===state.userId||unread.has(message.id)?null:message.createdAt||match.createdAt;
    delete match.unread;
  }
  return state;
}
const PHOTO_GRACE_MS=14*86400000;
function photoTermEnd(at){const date=new Date(at),day=date.getUTCDate();date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()+6);const end=new Date(date);end.setUTCMonth(end.getUTCMonth()+1);end.setUTCDate(0);date.setUTCDate(Math.min(day,end.getUTCDate()));return date.toISOString();}
function paidPhotoSlots(entity){return (Array.isArray(entity?.photoSlots)?entity.photoSlots:[]).filter(slot=>slot&&typeof slot.id==='string'&&Number.isFinite(storedInstant(slot.expiresAt))).slice(0,100).map(slot=>({id:slot.id,url:typeof slot.url==='string'&&slot.url?slot.url:null,expiresAt:slot.expiresAt}));}
function photoFields(entity,at){
 const time=storedInstant(at),photoSlots=paidPhotoSlots(entity).map(slot=>({...slot,expired:storedInstant(slot.expiresAt)<=time,isFree:false}));
 const paidUrls=new Set(photoSlots.map(slot=>slot.url).filter(Boolean)),freeCount=(Array.isArray(entity.images)?entity.images:[]).filter(url=>!paidUrls.has(url)).length;
 return {photoSlots,photoCapacity:10+photoSlots.filter(slot=>!slot.expired).length,expiredPhotoCount:photoSlots.filter(slot=>slot.expired&&slot.url).length,
 availablePhotoSlots:Math.max(0,10-freeCount)+photoSlots.filter(slot=>!slot.expired&&!slot.url).length};
}
function visiblePhotoImages(entity,at){const hidden=new Set(paidPhotoSlots(entity).filter(slot=>storedInstant(slot.expiresAt)<=storedInstant(at)).map(slot=>slot.url).filter(Boolean));return (Array.isArray(entity.images)?entity.images:[]).filter(url=>!hidden.has(url));}
function photoBudgetError(){return Object.assign(new Error('Nincs elegendő kredited a fizetett fényképekhez.'),{status:402});}
const privatePropertyFields = ['streetId','streetMetadata','streetLocation','street','houseNumber','postalCode','latitude','longitude','coordinates','geocodingStatus','geocodingProvider','geocodedAt','formattedAddress','provider','quality','geocodingPlaceId','geocodingAddressKey','geocodingQuality','creationRequestId','creationRequestHash','creationRequestHashVersion','addressDetails','noPostalAddress','mapLatitude','mapLongitude'];
const visibleEntity = (entity,users,specificity,viewerId,at=new Date().toISOString()) => {
  if(!entity)return null;
  const result = clone(entity);
  result.publicListingKey=demoSourceKey(Array.isArray(entity.locationIds)?'search':'property',entity.id);
  delete result.email; delete result.phone;
  delete result.discoveryAlertsEnabled;
  for(const field of privatePropertyFields)if(field!=='addressDetails')delete result[field];
  if(entity.ownerId!==viewerId){
    delete result.photoCapacity;delete result.photoSlots;delete result.expiredPhotoCount;delete result.availablePhotoSlots;
    if(Array.isArray(entity.images))result.images=visiblePhotoImages(entity,at);
    for(const field of privatePropertyFields)delete result[field];
    if(Object.hasOwn(entity,'locationId')){const street=entity.hideStreet===false?String(entity.addressDetails?.street||''):'',number=entity.hideStreet===false&&entity.hideHouseNumber===false?String(entity.addressDetails?.houseNumber||''):'';if(entity.hideStreet===false)result.street=street;if(entity.hideStreet===false&&entity.hideHouseNumber===false)result.houseNumber=number;result.address=[street,number].filter(Boolean).join(' ');}
  }
  if(entity.ownerId===viewerId&&Array.isArray(entity.images))Object.assign(result,photoFields(entity,at));
  const owner=users?.find(user=>user.id===entity.ownerId);
  result.ownerAccountType=normalizeAccountType(owner?.accountType);
  result.ownerFirstName=publicUserFirstName(owner);
  if(Array.isArray(entity.locationIds)){
    const own=entity.ownerId===viewerId;
    if(!own){result.maxPrice=publicMaxPrice(entity);delete result.publicMaxPrice;}
    result.searchSpecificity=specificity??searchSpecificity(entity,{perspective:own?'buyer':'seller'});
  }
  return result;
};

function seed(now) {
  const time = now();
  const users = [
    {id:'me',firstName:'Anna',lastName:'Nagy',email:'anna@example.hu',phone:'+36 30 555 0123',avatar:'NA'},
    {id:'u1',firstName:'Péter',lastName:'Kovács',email:'peter@example.hu',phone:'+36 30 555 0141',avatar:'KP'},
    {id:'u2',accountType:'agent',firstName:'Eszter',lastName:'Szabó',email:'eszter@example.hu',phone:'+36 20 555 0142',avatar:'SZE'},
    {id:'u3',firstName:'Dániel',lastName:'Varga',email:'daniel@example.hu',phone:'+36 70 555 0143',avatar:'VD'},
    {id:'u4',firstName:'Réka',lastName:'Tóth',email:'reka@example.hu',phone:'+36 30 555 0144',avatar:'TR'},
    {id:'u5',firstName:'Bence',lastName:'Farkas',email:'bence@example.hu',phone:'+36 20 555 0145',avatar:'FB'},
    {id:'u6',firstName:'Júlia',lastName:'Molnár',email:'julia@example.hu',phone:'+36 70 555 0146',avatar:'MJ'}
  ];
  const pointName=value=>String(value).normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('hu').replace(/[\s-]/g,'');
  let demoAddressNumber=0;
  const property = (id,ownerId,title,district,neighborhood,price,area,rooms,image,extras={}) => {
    // Address and position come from the same public source record; only the advertisement is fictional.
    const districtAddresses=demoPropertyAddresses.filter(address=>address.district===district);
    const preferred=districtAddresses.filter(address=>address.neighborhoodNames.some(name=>pointName(name)===pointName(neighborhood)));
    const available=preferred.length?preferred:districtAddresses;
    const point=available[demoAddressNumber++%available.length];
    if(!point)throw new Error('A demóingatlan nyilvános forrásból származó címe hiányzik.');
    const street=demoStreets.find(value=>value.id===point.streetId);
    if(!street)throw new Error('A demóingatlan katalógusbeli utcája hiányzik.');
    const actualNeighborhood=preferred.length?neighborhood:point.neighborhoodNames[0]||'';
    const addressDetails={street:street.streetName,streetId:street.id,houseNumber:point.houseNumber,postalCode:point.postalCode,
      latitude:point.latitude,longitude:point.longitude,geocodedAt:null,provider:'public-osm-demo-address',quality:'source-address-point',geocodingStatus:'demo-source-address',sourceUrl:point.sourceUrl};
    return {id,ownerId,title,city:'Budapest',district,neighborhood,type:'Lakás',price,area,rooms,floor:3,buildingFloors:5,condition:'Új/felújított',building:'Tégla',balcony:true,balconyArea:6,elevator:true,description:'Világos, átgondolt elrendezésű otthon, kellemes környezetben. A nappalit nagy ablakok teszik igazán napfényessé. Kiváló közlekedés, kedvenc kávézók és zöldterületek néhány perc sétára.',images:[photos[image],photos[(image+1)%photos.length],photos[(image+2)%photos.length]],archived:false,createdAt:time,...extras,neighborhood:actualNeighborhood,addressDetails,neighborhoodIds:[...point.neighborhoodIds]};
  };
  const properties = [
    property('own-p1','me','Napfényes lakás a Bartók-negyedben','XI.','Szentimreváros',67.9,58,2,3),
    property('p1','u1','A következő fejezeted itt kezdődik','XIII.','Újlipótváros',72.9,64,3,0,{address:'Pozsonyi út környéke',description:'Reggeli fények, tágas terek és egy igazán szerethető környék. Ez a felújított, erkélyes újlipótvárosi lakás készen áll a következő történetére. Amerikai konyhás nappali, két külön nyíló hálószoba és rengeteg természetes fény vár. A Duna-part és a Szent István park csak egy rövid séta.'}),
    property('p2','u2','Zöldre néző otthon a Feneketlen-tónál','XI.','Szentimreváros',78.5,71,3,1,{floor:2}),
    property('p3','u3','Csendes sziget a város felett','II.','Országút',81.9,68,3,2,{floor:1}),
    property('p4','u4','Kis ékszerdoboz a Duna közelében','XIII.','Vizafogó',62.5,54,2,4),
    property('p5','u5','Tágas terek, új lehetőségek','XI.','Albertfalva',69.9,76,4,5,{floor:4}),
    property('p6','u6','Letisztult elegancia Pasaréten','II.','Pasarét',84.5,82,3,3),
    property('matched-p1','u2','Otthonos zug a Palatinus-házban','XIII.','Újlipótváros',74.9,66,3,2),
    property('matched-p2','u3','Világos, erkélyes lakás Budán','XI.','Lágymányos',68.9,61,3,1),
    property('matched-p3','u4','Kilátás a Rózsadombra','II.','Rózsadomb',82.9,74,3,4),
    property('incompatible-p1','u5','Belvárosi garzon','V.','Belváros',42.5,29,1,5),
    property('incompatible-p2','u6','Panorámás penthouse','XIII.','Marina-part',129.9,118,4,0)
  ];
  const search = (id,ownerId,title,extras={}) => ({id,ownerId,title,city:'Budapest',districts:['XIII.','XI.','II.'],type:'Lakás',minPrice:55,maxPrice:85,minArea:50,maxArea:85,minRooms:2,maxRooms:4,description:'Egy világos, szerethető otthont keresünk jó közlekedéssel. Fontos a praktikus elrendezés és a kellemes környék.',moveIn:'3 hónapon belül',balcony:false,elevator:false,archived:false,createdAt:time,...extras});
  const searches = [
    search('own-s1','me','Első közös otthonunk'),
    search('own-s2','me','Befektetés Budán',{districts:['XI.','II.'],minPrice:35,maxPrice:65,minArea:25,maxArea:55,minRooms:1,maxRooms:2,description:'Jól kiadható, kisebb lakást keresek Budán, hosszú távú befektetésként.'}),
    search('s1','u1','Közös otthonunkat keressük',{districts:['XI.','XIII.'],maxPrice:75,minArea:50,maxArea:75,maxRooms:3,buyerName:'Péter és Lilla',description:'Fiatal párként a következő közös fejezetünkhöz keresünk napfényes otthont. Szeretünk a környéken sétálni, ezért örülnénk közeli zöldterületnek.',financing:'Előminősített lakáshitel',moveIn:'1–3 hónapon belül'}),
    search('s2','u2','Kisebb, de saját otthon Budán',{districts:['XI.','II.'],minPrice:45,maxPrice:72,minArea:40,maxArea:65,maxRooms:3,buyerName:'Eszter',financing:'Önerő'}),
    search('s3','u3','Lakásból otthont',{districts:['XI.'],minPrice:50,maxPrice:80,minArea:55,maxArea:90,buyerName:'Dániel',balcony:true,financing:'Főként önerő'}),
    search('s4','u4','Közelebb a családhoz',{districts:['XI.','XXII.'],minPrice:55,maxPrice:78,minArea:50,maxArea:80,buyerName:'Réka',elevator:true,financing:'Önerő'}),
    search('incompatible-s1','u5','Tágas családi ház',{type:'Ház',districts:['II.'],maxPrice:150,minArea:100,maxArea:200,minRooms:4,maxRooms:7})
  ];
  properties.push(
    normalizePropertyLand(property('land-p1','u3','Építési telek csendes budai környezetben','II.','Pasarét',45,780,0,0,{type:'Telek',landType:'Lakóövezeti telek',landPosition:'Belterület',landZone:'Lke',maxBuildability:30,maxBuildingHeight:7.5,landElectricity:'plot',landWater:'plot',landGas:'street',landSewer:'street',images:[],description:'Kitalált demótelek: 780 m² terület, megadott övezet és közműállapot.'})),
    normalizePropertyLand(property('land-p2','u1','Tágas telek szabad tervekkel','II.','Pasarét',39,920,0,0,{type:'Telek',landType:'Egyéb telek',landPosition:'Zártkert',landZone:'Mk',maxBuildability:5,maxBuildingHeight:4.5,landElectricity:'street',landWater:'none',landGas:'none',landSewer:'none',images:[],description:'Kitalált demótelek: 920 m² telekterület, a közművek részletesen megadva.'}))
  );
  searches.push(
    normalizeSearchLand(search('land-s1','u3','Budai telket keresek',{type:'Telek',districts:['II.'],minPrice:null,maxPrice:55,minArea:600,maxArea:1600,landTypes:[],landPositions:['Belterület','Zártkert'],landElectricityOptions:['plot','street'],description:'Budán keresek telket önálló építési vagy kerti terveimhez.'})),
    normalizeSearchLand(search('land-s2','u1','Lakóövezeti építési telek érdekel',{type:'Telek',districts:['II.'],minPrice:null,maxPrice:60,minArea:600,maxArea:1400,landTypes:['Lakóövezeti telek'],landZones:['Lke'],minBuildability:25,minBuildingHeight:6,landWaterOptions:['plot'],description:'Építési telket keresek legalább 25% beépíthetőséggel.'}))
  );
  const decisions = [
    {id:'seed-prelike',actorKind:'property',actorId:'p1',propertyId:'p1',searchId:'own-s1',liked:true,createdAt:time},
    {id:'seed-buyer-prelike',actorKind:'search',actorId:'s1',propertyId:'own-p1',searchId:'s1',liked:true,createdAt:time}
  ];
  const matches = [];
  ['matched-p1','matched-p2','matched-p3'].forEach((propertyId,i) => {
    decisions.push({id:`seed-buy-${i}`,actorKind:'search',actorId:'own-s1',propertyId,searchId:'own-s1',liked:true,createdAt:time});
    decisions.push({id:`seed-sell-${i}`,actorKind:'property',actorId:propertyId,propertyId,searchId:'own-s1',liked:true,createdAt:time});
    matches.push({id:`m${i+1}`,propertyId,searchId:'own-s1',createdAt:new Date(new Date(time).getTime()-(i+1)*86400000).toISOString(),unread:i===0?1:0,messages:i===0?[{id:'seed-message',senderId:'u2',text:'Szia Anna! Örülök a találatnak. Szívesen megmutatom a lakást a hétvégén, ha nektek is megfelelő.',createdAt:time}]:[]});
  });
  return {version:3,users,userId:'me',credits:24,active:{kind:'search',id:'own-s1'},properties,searches,decisions,matches,ledger:[{id:'initial-credit',amount:24,type:'demo_grant',description:'Kezdő demókreditek',createdAt:time}],createdAt:time};
}

// Public preview history is in memory only and never touches the saved workspace.
const publicDemoSelections=new Map();
const publicDemoType=type=>['Lakás','Ház','Telek','Nyaraló','Garázs','Iroda','Üzlethelyiség','Egyéb'].includes(type)?type:'Ingatlan';
const publicDemoBucket=(value,limits)=>{if(value==null)return 'open';const index=limits.findIndex(limit=>Number(value)<limit);return index<0?limits.length:index;};
// Only fictional browser-demo IDs reach this deterministic identity helper.
// Hosted source identities are SHA256-derived by the backend, never generated from browser input.
function demoSourceKey(kind,id) {
  const value=`otthonra:demo-source:v1:${kind}:${id}`;
  return kind+'-'+Array.from({length:8},(_,salt)=>{
    let hash=(0x811c9dc5^Math.imul(salt+1,0x9e3779b9))>>>0;
    for(let index=0;index<value.length;index++)hash=Math.imul(hash^value.charCodeAt(index),0x01000193)>>>0;
    return hash.toString(16).padStart(8,'0');
  }).join('');
}
function samplePublicDemo(items,limit,kind,scope,random) {
  const draw=()=>{const value=Number(random());return Number.isFinite(value)?Math.max(0,Math.min(1-Number.EPSILON,value)):0;};
  const key=kind+':'+scope,previous=publicDemoSelections.get(key)||[];
  // Excluding one previous member guarantees a different set whenever there is a spare candidate.
  const excluded=items.length>limit&&previous.length?previous[Math.floor(draw()*previous.length)]:null;
  const remaining=items.filter(item=>item.id!==excluded).map(item=>{
    const locations=kind==='search'?item.locations:[item.location];
    const budget=kind==='search'?publicMaxPrice(item)??item.minPrice:item.price;
    const size=kind==='search'?item.minArea??item.maxArea:item.area;
    const rooms=kind==='search'?item.minRooms??item.maxRooms:item.rooms;
    return {item,features:[['type:'+publicDemoType(item.type),3],['budget:'+publicDemoBucket(budget,[30,60,90,150]),2],['area:'+publicDemoBucket(size,[40,70,100,160]),1.5],['rooms:'+publicDemoBucket(rooms,[2,3,4,6]),1],...locations.slice(0,3).map(location=>['location:'+location.id,1])],tie:draw()};
  });
  const selected=[],seen=new Set();
  while(remaining.length&&selected.length<limit) {
    let best=0,bestScore=-1;
    for(let i=0;i<remaining.length;i++) {
      const candidate=remaining[i],score=candidate.features.reduce((sum,[feature,weight])=>sum+(seen.has(feature)?0:weight),0)+candidate.tie*.25;
      if(score>bestScore){best=i;bestScore=score;}
    }
    const [chosen]=remaining.splice(best,1);selected.push(chosen.item);chosen.features.forEach(([feature])=>seen.add(feature));
  }
  // Shuffle the selected set too, so variety is visible in the first cards.
  for(let i=selected.length-1;i>0;i--){const j=Math.floor(draw()*(i+1));[selected[i],selected[j]]=[selected[j],selected[i]];}
  publicDemoSelections.set(key,selected.map(item=>item.id));
  return selected;
}

/** Fictional public preview: real sample titles and first names, never saved users or contacts. */
function demoPublicCatalog() {
  const sample=migrateLocations(seed(()=>new Date().toISOString()));
  // These extra examples belong solely to the public preview, never to the user's stored profiles.
  const searchExamples=[
    ['district:Budapest:8','Lakás',null,35,20,40,1,2],
    ['district:Budapest:22','Ház',60,110,85,160,3,6],
    ['district:Budapest:2','Ház',120,220,140,280,5,9],
    ['district:Budapest:5','Lakás',95,160,90,150,3,5],
    ['district:Budapest:14','Lakás',null,55,30,55,1,3],
    ['district:Budapest:17','Ház',20,null,100,null,4,null]
  ].map(([id,type,minPrice,maxPrice,minArea,maxArea,minRooms,maxRooms],index)=>({id:'public-search-'+index,title:['Első otthonomat keresem a városban','Családi házat keresünk kerttel','Tágas otthont keresünk Budán','Világos, belvárosi lakást szeretnénk','Kis lakást keresek jó közlekedéssel','Nagyobb otthonba költöznénk'][index],ownerId:index%2?'u2':'u1',type,minPrice,maxPrice,minArea,maxArea,minRooms,maxRooms,locations:[getLocation(id)]}));
  const propertyExamples=[
    ['district:Budapest:22','Ház',74.9,95,3,450],
    ['district:Budapest:2','Ház',169,180,5,1000],
    ['district:Budapest:8','Lakás',28.9,25,1,null],
    ['district:Budapest:5','Lakás',219,150,5,null],
    ['district:Budapest:13','Lakás',58,48,2,null],
    ['district:Budapest:17','Ház',119,132,4,720]
  ].map(([id,type,price,area,rooms,lotArea],index)=>({id:'public-property-'+index,title:['Kertkapcsolatos otthon nyugodt környéken','Tágas családi otthon a zöldben','Kompakt városi otthon','Nagy terek a belváros szívében','Világos kuckó, ahová jó hazatérni','Kertes családi ház csendes utcában'][index],ownerId:index%2?'u2':'u1',type,price,area,rooms,wholeRooms:rooms,halfRooms:0,lotArea,condition:'Jó',floor:type==='Lakás'?0:null,buildingFloors:type==='Lakás'?3:null,location:getLocation(id)}));
  const extraSearches=[['district:Budapest:6','Lakás',45,75,35,65,1.5,3],['district:Budapest:9','Lakás',80,140,70,110,3,5],['district:Budapest:19','Ház',40,80,65,120,2,4],['district:Budapest:23','Ház',70,150,110,210,4,7],['district:Budapest:11','Lakás',null,45,20,45,1,2],['district:Budapest:16','Ház',150,300,180,350,6,10]].map(([id,type,minPrice,maxPrice,minArea,maxArea,minRooms,maxRooms],index)=>({id:'public-search-extra-'+index,title:['Központi otthont szeretnék','Több helyet keresünk a családnak','Kertes házat keresünk','Nyugodt kertvárosba költöznénk','Kisebb otthon, nagy lehetőségek','Tágas családi otthont keresünk'][index],ownerId:index%2?'u4':'u5',type,minPrice,maxPrice,minArea,maxArea,minRooms,maxRooms,locations:[getLocation(id)],description:'Nyugodt otthont keresünk jól használható terekkel.'}));
  return {sample,searches:[...sample.searches,...searchExamples,...extraSearches].map(search=>normalizeSearchAttributes(search)),properties:[...sample.properties,...propertyExamples]};
}
export function demoLanding(region=null,random=Math.random) {
  const {sample,searches:allSearches,properties:allProperties}=demoPublicCatalog();
  const available=!region||region.id==='HU110';
  const scope=region?.id||'national';
  const searches=available?samplePublicDemo(allSearches,16,'search',scope,random):[];
  const properties=available?samplePublicDemo(allProperties,16,'property',scope,random):[];
  return demoLandingTeasers(sample,region,searches,properties);
}
function demoLandingTeasers(sample,region,searches,properties){
  const ownerType=entity=>normalizeAccountType(sample.users.find(user=>user.id===entity.ownerId)?.accountType);
  const ownerFirstName=entity=>publicUserFirstName(sample.users.find(user=>user.id===entity.ownerId));
  return {
    region:clone(region),scope:region?'region':'national',
    searches:searches.map((entity,index)=>({key:`search-${index+1}`,sourceKey:demoSourceKey('search',entity.id),href:'#listing/search/'+demoSourceKey('search',entity.id),title:publicTitle(entity.title,'Ingatlant keresnek'),type:publicDemoType(entity.type),locations:entity.locations.map(location=>location.label),minPrice:entity.minPrice,maxPrice:publicMaxPrice(entity),minArea:entity.minArea,maxArea:entity.maxArea,minRooms:hasRoomParameters(entity)?entity.minRooms:null,maxRooms:hasRoomParameters(entity)?entity.maxRooms:null,ownerAccountType:ownerType(entity),ownerFirstName:ownerFirstName(entity),prefill:sanitizeTeaserPrefill('search',entity)})),
    properties:properties.map((entity,index)=>({key:`property-${index+1}`,sourceKey:demoSourceKey('property',entity.id),href:'#listing/property/'+demoSourceKey('property',entity.id),image:Array.isArray(entity.images)?entity.images[0]||null:null,title:publicTitle(entity.title,'Eladó ingatlan'),type:publicDemoType(entity.type),location:entity.location.label,price:entity.price,area:entity.area,wholeRooms:hasRoomParameters(entity)?entity.wholeRooms??null:null,halfRooms:hasRoomParameters(entity)?entity.halfRooms??null:null,rooms:hasRoomParameters(entity)?entity.rooms:0,lotArea:entity.lotArea??null,ownerAccountType:ownerType(entity),ownerFirstName:ownerFirstName(entity),prefill:sanitizeTeaserPrefill('property',{...entity,locations:[getLocation(entity.neighborhoodIds?.[0])||entity.location]})}))
  };
}

/** Paged fictional catalogue, independent of the visitor's saved/private profiles. */
export function demoLandingBatch({kind,region=null,cursor=null,limit=24}={}){
  if(!['property','search'].includes(kind)||!Number.isInteger(limit)||limit<1||limit>48)throw new Error('Válassz érvényes hirdetéstípust és adagméretet.');
  const {sample,searches,properties}=demoPublicCatalog(),available=!region||region.id==='HU110';
  const entries=(available?(kind==='search'?searches:properties):[]).map(item=>({item,key:demoSourceKey(kind,item.id)})).sort((a,b)=>a.key.localeCompare(b.key));
  let start=0;if(cursor!=null){const index=entries.findIndex(entry=>entry.key===cursor);if(index<0)throw new Error('A lapozás hivatkozása érvénytelen.');start=index+1;}
  const page=entries.slice(start,start+limit),hasMore=start+page.length<entries.length;
  const mapped=demoLandingTeasers(sample,region,kind==='search'?page.map(entry=>entry.item):[],kind==='property'?page.map(entry=>entry.item):[]);
  return {kind,region:mapped.region,scope:mapped.scope,items:kind==='search'?mapped.searches:mapped.properties,hasMore,nextCursor:hasMore?page.at(-1).key:null};
}

/** Resolve only the fixed fictional public catalogue, never the visitor's saved private state. */
export function demoPublicListing(kind,key) {
  if(!['property','search'].includes(kind)||typeof key!=='string'||!new RegExp('^'+kind+'-[a-f0-9]{64}$').test(key))throw new Error('A hirdetés nem érhető el.');
  const {sample,searches,properties}=demoPublicCatalog(),entity=(kind==='property'?properties:searches).find(item=>!item.archived&&demoSourceKey(kind,item.id)===key);
  if(!entity)throw new Error('A hirdetés nem érhető el.');
  const owner=sample.users.find(user=>user.id===entity.ownerId),title=publicTitle(entity.title,kind==='property'?'Eladó ingatlan':'Ingatlant keresnek');
  const ownerFirstName=publicUserFirstName(owner),ownerAccountType=normalizeAccountType(owner?.accountType);
  const fields=kind==='property'?['type','description','price','area','rooms','wholeRooms','halfRooms','lotArea','floor','floorIsUpperRange','buildingFloors','isAttic','condition','building','constructionYear','constructionYearExact','constructionAge','view','ceilingHeight','heatingType','insulated','energyRating','energyRatingScheme','airConditioning','solarPanels','parkingTypes','parkingType','balcony','elevator','privateGarden','hideStreet','hideHouseNumber','images',...LAND_PROPERTY_FIELDS,...COMMERCIAL_PROPERTY_FIELDS]:['type','description','minPrice','maxPrice','minArea','maxArea','minRooms','maxRooms','conditions','buildings','constructionAges','views','ceilingHeight','floors','heatingTypes','atticPreference','minEnergyRating','excludeTopFloor','higherFloorWithElevator','excludeGroundFloorAndBelow','airConditioning','privateGarden','balcony','elevator','moveIn','financing',...LAND_SEARCH_FIELDS,...COMMERCIAL_SEARCH_FIELDS];
  const normalized=kind==='property'?normalizePropertyAttributes(entity):{...normalizeSearchAttributes(entity),maxPrice:publicMaxPrice(entity)};
  const listing={title,...Object.fromEntries(fields.filter(field=>Object.hasOwn(normalized,field)).map(field=>[field,clone(normalized[field])]))};
  if(kind==='property'){
    listing.location=entity.location?.label||getLocation(entity.locationId)?.label||'';listing.city=entity.city||'';listing.district=entity.district||'';listing.neighborhood=entity.neighborhood||'';
    listing.street=normalized.hideStreet?'':String(entity.addressDetails?.street||'');listing.houseNumber=normalized.hideHouseNumber?'':String(entity.addressDetails?.houseNumber||'');listing.address=[listing.street,listing.houseNumber].filter(Boolean).join(' ');
  }else listing.locations=(entity.locations||[]).map(location=>location.label);
  const prefill=sanitizeTeaserPrefill(kind,kind==='property'?{...normalized,locations:[getLocation(entity.neighborhoodIds?.[0])||entity.location]}:normalized);
  return {kind,key,sourceKey:key,title,ownerFirstName,ownerAccountType,listing,prefill,...(kind==='search'?{clonePrefill:{...prefill,moveIn:String(entity.moveIn||''),financing:String(entity.financing||'')}}:{})};
}

const notificationPages = new Set(['incoming','messages','insights','credits','photos','discover']);
const notificationTarget = (page,entityKind=null,entityId=null,propertyId=null,searchRequestId=null,matchId=null) => ({page,entityKind,entityId,propertyId,searchRequestId,matchId});
function safeNotificationTarget(value,kind='') {
  if(!value||!notificationPages.has(value.page))return ['like_refund','feedback_refund','credit_added'].includes(kind)?notificationTarget('credits'):null;
  const reference=value=>typeof value==='string'&&value?value:null;
  return notificationTarget(value.page,['property','search'].includes(value.entityKind)?value.entityKind:null,reference(value.entityId),reference(value.propertyId),reference(value.searchRequestId),reference(value.matchId));
}
function publicNotification(item) {
  return {id:item.id,kind:item.kind,amount:Number(item.amount||0),text:String(item.text||''),decisionId:item.decisionId??null,feedbackPackageId:item.feedbackPackageId??null,createdAt:item.createdAt,readAt:item.readAt??null,target:safeNotificationTarget(item.target,item.kind)};
}
function newNotificationCount(state) {
  const visited=Date.parse(state.users.find(user=>user.id===state.userId)?.notificationLastVisitAt||'');
  return state.notifications.filter(item=>item.userId===state.userId&&(!Number.isFinite(visited)||Date.parse(item.createdAt)>visited)).length;
}
/** Idempotent migration/live projection of fictional source events, outside the active-profile filter. */
function synchronizeActivityNotifications(s) {
  s.notifications=Array.isArray(s.notifications)?s.notifications:[];
  s.notificationLedgerOwnerId ||= s.userId;
  const existing=new Map();
  for(const item of s.notifications){
    if(!item.eventKey&&item.kind==='like_refund'&&item.decisionId)item.eventKey='like_refund:'+item.decisionId;
    if(!item.eventKey&&item.kind==='feedback_refund'&&item.feedbackPackageId)item.eventKey='feedback_refund:'+item.feedbackPackageId;
    if(item.eventKey)existing.set(item.userId+':'+item.eventKey,item);
    item.target=safeNotificationTarget(item.target,item.kind);
  }
  const propertyById=new Map(s.properties.map(item=>[item.id,item])),searchById=new Map(s.searches.map(item=>[item.id,item]));
  const userIds=new Set(s.users.map(item=>item.id));
  const add=(userId,kind,sourceId,createdAt,text,target,extra={})=>{
    if(!userIds.has(userId)||!sourceId||!Number.isFinite(storedInstant(createdAt)))return;
    const eventKey=kind+':'+sourceId,key=userId+':'+eventKey;
    if(existing.has(key))return;
    const item={id:demoSourceKey('notification',key),userId,eventKey,kind,amount:0,text,createdAt,readAt:null,target,...extra};
    s.notifications.push(item);existing.set(key,item);
  };
  const pair=(propertyId,searchId)=>{const property=propertyById.get(propertyId),search=searchById.get(searchId);return property&&search&&property.ownerId!==search.ownerId?{property,search}:null;};
  for(const decision of s.decisions){
    if(decision.liked!==true||!['property','search'].includes(decision.actorKind))continue;
    const entities=pair(decision.propertyId,decision.searchId);if(!entities)continue;
    const {property,search}=entities;
    if(decision.actorId!==(decision.actorKind==='property'?property.id:search.id))continue;
    const kind=decision.actorKind==='property'?'search':'property',ownEntity=kind==='property'?property:search;
    add(ownEntity.ownerId,'incoming_like',decision.id,decision.createdAt,`Érdeklődés érkezett a(z) „${ownEntity.title}” profilodra.`,notificationTarget('incoming',kind,ownEntity.id,property.id,search.id),{decisionId:decision.id});
  }
  for(const match of s.matches){
    const entities=pair(match.propertyId,match.searchId);if(!entities)continue;
    const {property,search}=entities;
    if(!['property','search'].every(kind=>s.decisions.some(item=>item.propertyId===property.id&&item.searchId===search.id&&item.actorKind===kind&&currentDecision(item)&&item.liked)))continue;
    for(const [kind,ownEntity] of [['property',property],['search',search]])add(ownEntity.ownerId,'match_created',match.id,match.createdAt,`Új párosításod van a(z) „${ownEntity.title}” profilodhoz.`,notificationTarget('messages',kind,ownEntity.id,property.id,search.id,match.id));
    for(const message of match.messages||[]){
      const recipient=message.senderId===property.ownerId?search.ownerId:message.senderId===search.ownerId?property.ownerId:null;
      const kind=recipient===property.ownerId?'property':'search',ownEntity=kind==='property'?property:search;
      if(recipient)add(recipient,'message_received',message.id,message.createdAt,`Új üzenetet kaptál a(z) „${ownEntity.title}” profilodhoz.`,notificationTarget('messages',kind,ownEntity.id,property.id,search.id,match.id));
    }
  }
  for(const invitation of s.feedbackInvitations||[]){
    if(!invitation.answeredAt||!invitation.reason||invitation.reason==='decline')continue;
    const property=propertyById.get(invitation.propertyId);if(!property)continue;
    add(property.ownerId,'feedback_received',invitation.id,invitation.answeredAt,`Új visszajelzés érkezett a(z) „${property.title}” ingatlanodról.`,notificationTarget('insights','property',property.id,property.id),{feedbackPackageId:invitation.packageId??null});
  }
  for(const pkg of s.feedbackPackages||[]){
    const property=propertyById.get(pkg.propertyId);if(!property)continue;
    const target=notificationTarget('insights','property',property.id,property.id);
    if(pkg.receivedCount>=pkg.size){
      const responses=(s.feedbackInvitations||[]).filter(item=>item.packageId===pkg.id&&item.answeredAt&&item.reason&&item.reason!=='decline').sort((a,b)=>String(b.answeredAt).localeCompare(String(a.answeredAt)));
      add(pkg.ownerId,'feedback_completed',pkg.id,responses[0]?.answeredAt||pkg.createdAt,`Összegyűlt a(z) „${property.title}” ingatlanhoz kért összes visszajelzés.`,target,{feedbackPackageId:pkg.id});
    }
    if(pkg.refundedAt)add(pkg.ownerId,'feedback_expired',pkg.id,pkg.refundedAt,`Lejárt a(z) „${property.title}” ingatlan visszajelzés-csomagja.`,target,{feedbackPackageId:pkg.id});
  }
  for(const entry of s.ledger||[]){
    const kind=entry.kind||entry.type;
    if(Number(entry.amount)>0&&!['like_refund','feedback_refund'].includes(kind))add(entry.userId||entry.ownerId||s.notificationLedgerOwnerId,'credit_added',entry.id,entry.createdAt,`${Number(entry.amount)} kreditet jóváírtunk a számládon.`,notificationTarget('credits'),{amount:Number(entry.amount)});
  }
}

export function isCompatible(property,search,options) {
  if (!property || !search || property.archived || search.archived || property.paused || search.paused || property.ownerId===search.ownerId) return false;
  return evaluateMatch(property,prepareSearch(search,options)).isExact;
}

let publicStreetCatalog;
async function loadPublicStreetCatalog() {
  if (!publicStreetCatalog) publicStreetCatalog=(async()=>{
    if (typeof DecompressionStream !== 'function') throw new Error('Az utcakeresőhöz frissebb böngésző szükséges.');
    const response=await fetch(new URL('./data/streets.json.gz',import.meta.url));
    if(!response.ok)throw new Error('Az utcakatalógus most nem érhető el. Próbáld újra.');
    const stream=new Blob([await response.arrayBuffer()]).stream().pipeThrough(new DecompressionStream('gzip'));
    const data=await new Response(stream).json();
    const values=Array.isArray(data)?data:data.streets??data.items;
    if(!Array.isArray(values))throw new Error('Az utcakatalógus érvénytelen.');
    return values.filter(street=>isStreetId(street?.id)).map(street=>({...street,kind:'street'}));
  })().catch(error=>{publicStreetCatalog=null;throw error;});
  return publicStreetCatalog;
}

async function loadDemoMatchingGeography(ids,options) {
  // Offline model consumers remain synchronous and need no network. Only a
  // mounted browser demo prepares public, simplified map geometry on demand.
  if(typeof window==='undefined')return null;
  const module=await import('./location-map.js');
  return {geometries:await module.loadDemoMatchingGeometries(ids,getLocation,options),distance:module.demoDistanceToGeometryKm};
}
function demoCoordinates(property) {
  const latitude=property?.addressDetails?.latitude??property?.latitude,longitude=property?.addressDetails?.longitude??property?.longitude;
  return typeof latitude==='number'&&typeof longitude==='number'&&Number.isFinite(latitude)&&Number.isFinite(longitude)
    &&latitude>=-90&&latitude<=90&&longitude>=-180&&longitude<=180?[longitude,latitude]:null;
}
const demoAreaIds=prepared=>[...[...prepared.cities].map(city=>'city:'+city),...prepared.districtIds,...prepared.neighborhoodIds];

const connectedPairKey=row=>`${row.propertyId}\0${row.searchId}`;
const newerConnection=(a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))||String(b.id).localeCompare(String(a.id));
function connectionIndex(s) {
 const properties=new Map(s.properties.map(row=>[row.id,row])),searches=new Map(s.searches.map(row=>[row.id,row])),users=new Map(s.users.map(row=>[row.id,row]));
 const propertyBuyers=new Map(),searchSellers=new Map(),judged={property:new Set(),search:new Set()};
 // These per-operation indexes also retain archived owners' profiles: removing
 // a profile must not reopen an existing connection through another profile.
 const add=(map,key,record)=>{const previous=map.get(key);if(!previous||newerConnection(record,previous)<0)map.set(key,record);};
 for(const row of s.matches){
  const property=properties.get(row.propertyId),search=searches.get(row.searchId);if(!property||!search||property.ownerId===search.ownerId)continue;
  add(propertyBuyers,`${property.id}\0${search.ownerId}`,row);add(searchSellers,`${search.id}\0${property.ownerId}`,row);
 }
 for(const row of s.decisions)if(currentDecision(row)&&judged[row.actorKind])judged[row.actorKind].add(connectedPairKey(row));
 return {properties,searches,users,propertyBuyers,searchSellers,judged};
}
function connectedPair(index,property,search) {
 const candidates=[index.propertyBuyers.get(`${property.id}\0${search.ownerId}`),index.searchSellers.get(`${search.id}\0${property.ownerId}`)].filter(Boolean);
 return candidates.sort(newerConnection)[0]||null;
}
function pendingIncomingLikeCount(s,profile=s.active,index=connectionIndex(s),unseenOnly=false,at=new Date().toISOString()) {
 const active=(profile?.kind==='property'?index.properties:profile?.kind==='search'?index.searches:new Map()).get(profile?.id);if(!active||active.ownerId!==s.userId||active.archived)return 0;
 if(!index.pendingCounts){
  index.pendingCounts=new Map();index.unseenPendingCounts=new Map();index.pendingDecisions=new Map();
  for(const row of s.decisions){
   if(!currentDecision(row)||!row.liked||!['property','search'].includes(row.actorKind))continue;
   const kind=row.actorKind==='property'?'search':'property',property=index.properties.get(row.propertyId),search=index.searches.get(row.searchId),recipient=kind==='property'?property:search;
   if(!property||!search||!recipient||recipient.ownerId!==s.userId||property.archived||search.archived||property.ownerId===search.ownerId||index.judged[kind].has(connectedPairKey(row))||connectedPair(index,property,search)||!canInteract(index.users.get(property.ownerId)?.accountType,index.users.get(search.ownerId)?.accountType))continue;
   const key=kind+':'+recipient.id;index.pendingCounts.set(key,(index.pendingCounts.get(key)||0)+1);
   if(!property.paused&&!search.paused){
    if(!Number.isFinite(storedInstant(row.recipientSeenAt))&&!incomingExpiry(row,at).isExpired)index.unseenPendingCounts.set(key,(index.unseenPendingCounts.get(key)||0)+1);
    if(typeof row.id==='string'&&row.id)index.pendingDecisions.set(row.id,{decision:row,kind,id:recipient.id});
   }
  }
 }
 return (unseenOnly?index.unseenPendingCounts:index.pendingCounts).get(profile.kind+':'+profile.id)||0;
}

function profileActivitySummary(s,selectedProfile=null,{includeUnread=true,at=new Date().toISOString()}={}){
 const index=connectionIndex(s),{properties,searches}=index,profiles=new Map();
 for(const [kind,entities] of [['property',s.properties],['search',s.searches]])for(const entity of entities)if(entity.ownerId===s.userId&&!entity.archived&&(!selectedProfile||selectedProfile.kind===kind&&selectedProfile.id===entity.id)){const profile={kind,id:entity.id};profiles.set(kind+':'+entity.id,{...profile,pendingIncomingLikeCount:pendingIncomingLikeCount(s,profile,index,false,at),unseenIncomingLikeCount:pendingIncomingLikeCount(s,profile,index,true,at),unreadMessageCount:0,unseenMatchCount:0,totalMatchCount:0,conversationCount:0});}
 const liked=new Set(s.decisions.filter(row=>currentDecision(row)&&row.liked).map(row=>`${row.actorKind}:${row.propertyId}:${row.searchId}`));
 for(const match of s.matches){
  if(selectedProfile&&(selectedProfile.kind==='property'?match.propertyId:match.searchId)!==selectedProfile.id)continue;
  const property=properties.get(match.propertyId),search=searches.get(match.searchId);if(!property||!search||![property.ownerId,search.ownerId].includes(s.userId)||!liked.has(`property:${property.id}:${search.id}`)||!liked.has(`search:${property.id}:${search.id}`))continue;
  const unread=includeUnread?(match.messages||[]).filter(message=>message.senderId!==s.userId&&!message.readAt).length:0;
  for(const [kind,entity] of [['property',property],['search',search]]){const row=profiles.get(kind+':'+entity.id);if(!row)continue;row.unreadMessageCount+=unread;row.totalMatchCount++;if(match.messages?.length)row.conversationCount++;if(!match[kind==='property'?'propertySeenAt':'searchSeenAt'])row.unseenMatchCount++;}
 }
 return [...profiles.values()];
}

export function createModel(storage=globalThis.localStorage, now=()=>new Date().toISOString(), {streetCatalog,streetLoader=loadPublicStreetCatalog,geographyLoader=loadDemoMatchingGeography}={}) {
  if (streetCatalog) registerLocations(streetCatalog);
  const mapAddresses=new Map(),mapAddressKey=address=>[address.locationId,address.mapLatitude,address.mapLongitude].join('|');
  let modelStreetCatalog=streetCatalog;
  const findStreetCatalog=async()=>modelStreetCatalog??(modelStreetCatalog=await streetLoader());
  let state;
  try {const saved=JSON.parse(storage?.getItem(STORAGE_KEY)||'null');if(saved?.version===3&&Array.isArray(saved.properties)&&Array.isArray(saved.searches)&&Array.isArray(saved.decisions)&&Array.isArray(saved.matches)&&Array.isArray(saved.users)&&Number.isFinite(saved.credits))state=saved;} catch {}
  state = migrateLocations(state || seed(now));
  for(const property of state.properties){
    if(!Array.isArray(property.photoSlots)&&Number.isInteger(property.photoCapacity)&&property.photoCapacity>10){
      const count=Math.min(100,property.photoCapacity-10);property.photoSlots=Array.from({length:count},(_,index)=>({id:uid('photo-slot'),url:property.images?.[10+index]??null,expiresAt:photoTermEnd(now())}));
    }
    delete property.photoCapacity;
  }
  state.photoRenewalReceipts=Array.isArray(state.photoRenewalReceipts)?state.photoRenewalReceipts:[];
  const photoVisibleEntity=(entity,users,specificity,viewerId)=>{const view=visibleEntity(entity,users,specificity,viewerId,now());if(view&&entity.ownerId===viewerId)view.discoveryAlertsEnabled=state.discoveryAlerts.some(row=>row.ownerId===viewerId&&row.kind===(Array.isArray(entity.locationIds)?'search':'property')&&row.id===entity.id&&row.enabled===true);return view;};
  synchronizeActivityNotifications(state);
  const own = (s,kind,id) => (kind==='property'?s.properties:s.searches).find(e=>e.id===id&&e.ownerId===s.userId);
  const ownersCanInteract=(s,property,search)=>canInteract(s.users.find(user=>user.id===property?.ownerId)?.accountType,s.users.find(user=>user.id===search?.ownerId)?.accountType);
  const pendingPauseRequests=(s,kind,id,at)=>{
    const index=connectionIndex(s),entity=own(s,kind,id);
    if(!entity||entity.archived)return [];
    return s.decisions.filter(decision=>{
      const expiry=incomingExpiry(decision,at);
      if(!currentDecision(decision)||!decision.liked||decision.actorKind===kind||!['property','search'].includes(decision.actorKind)||(kind==='property'?decision.propertyId:decision.searchId)!==id||!expiry.expiresAt||expiry.isExpired)return false;
      const property=index.properties.get(decision.propertyId),search=index.searches.get(decision.searchId);
      return !!property&&!!search&&!property.archived&&!search.archived&&property.ownerId!==search.ownerId&&ownersCanInteract(s,property,search)&&!index.judged[kind].has(connectedPairKey(decision))&&!connectedPair(index,property,search);
    });
  };
  const rejectPauseRequests=(s,kind,id,at)=>{
    const pending=pendingPauseRequests(s,kind,id,at);
    for(const request of pending)s.decisions.push({id:uid('decision'),actorKind:kind,actorId:id,propertyId:request.propertyId,searchId:request.searchId,liked:false,charged:0,createdAt:at});
    return pending.length;
  };
  let demoGeography=null;
  const distanceCache=new Map();
  const demoLocationDistance=(property,prepared)=>{
    if(exactLocationMatch(property,prepared))return 0;
    const point=demoCoordinates(property),ids=demoAreaIds(prepared);
    if(!point||!prepared.hasNonStreetLocations||!demoGeography||!ids.length||ids.some(id=>!demoGeography.geometries.has(id)))return null;
    const key=JSON.stringify([point,[...ids].sort()]);
    if(distanceCache.has(key))return distanceCache.get(key);
    const distances=ids.map(id=>demoGeography.distance(point,demoGeography.geometries.get(id)));
    const distance=distances.every(value=>typeof value==='number'&&Number.isFinite(value)&&value>=0)?Math.min(...distances):null;
    distanceCache.set(key,distance);
    if(distanceCache.size>256)distanceCache.delete(distanceCache.keys().next().value);
    return distance;
  };
  const evaluateDemoMatch=(property,prepared,options={})=>evaluateMatch(property,prepared,{...options,locationDistanceKm:demoLocationDistance(property,prepared)});
  const transact = (fn,base=state) => {
    const draft=clone(base);
    const result=fn(draft);
    synchronizeActivityNotifications(draft);
    try {storage?.setItem(STORAGE_KEY,JSON.stringify(draft));} catch {throw new Error('A böngésző tárhelye megtelt. A módosítás nem került mentésre.');}
    state=draft;
    return clone(result ?? null);
  };
  // A restored tab can acknowledge an older rendered snapshot. Apply only its
  // bounded receipt to the newest account snapshot, preserving other tabs' writes.
  const latestReceiptState=()=>{
    let saved=null;try{saved=JSON.parse(storage?.getItem(STORAGE_KEY)||'null');}catch{}
    if(saved?.version!==3||!Array.isArray(saved.users)||!Array.isArray(saved.properties)||!Array.isArray(saved.searches)||!Array.isArray(saved.matches)||!Array.isArray(saved.decisions)||!Number.isFinite(saved.credits))return state;
    if(saved.userId!==state.userId){const error=new Error('A munkamenet időközben megváltozott.');error.status=409;throw error;}
    return migrateLocations(saved);
  };
  const refundDue = (s,at) => {
    const timestamp = new Date(at).getTime();
    if(!Number.isFinite(timestamp))return [];
    return s.decisions.filter(decision=>{
      if(!decision.liked||!own(s,decision.actorKind,decision.actorId)||!Number.isSafeInteger(decision.charged)||decision.charged<=0||decision.refundedAt)return false;
      const created = storedInstant(decision.createdAt),deadline=created+LIKE_RESPONSE_WINDOW;
      if(!Number.isFinite(created)||timestamp<deadline)return false;
      const seen=storedInstant(decision.recipientSeenAt);if(Number.isFinite(seen)&&seen<=deadline)return false;
      return !s.decisions.some(response=>response.actorKind!==decision.actorKind&&response.propertyId===decision.propertyId&&response.searchId===decision.searchId&&Number.isFinite(storedInstant(response.createdAt))&&storedInstant(response.createdAt)<=deadline&&(!response.retiredAt||storedInstant(response.retiredAt)>=created));
    });
  };
  const expiringWarningsDue=(s,at)=>{
    const timestamp=storedInstant(at),index=connectionIndex(s),existing=new Set((s.notifications||[]).map(item=>item.userId+':'+item.eventKey)),warnings=[];
    if(!Number.isFinite(timestamp))return warnings;
    for(const decision of s.decisions){
      const created=storedInstant(decision.createdAt),deadline=created+LIKE_RESPONSE_WINDOW;if(!currentDecision(decision)||!decision.liked||!Number.isFinite(created)||timestamp<deadline-86400000||timestamp>=deadline||!['property','search'].includes(decision.actorKind))continue;
      const property=index.properties.get(decision.propertyId),search=index.searches.get(decision.searchId),kind=decision.actorKind==='property'?'search':'property',recipient=kind==='property'?property:search;
      if(!property||!search||!recipient||property.archived||search.archived||property.paused||search.paused||property.ownerId===search.ownerId||!ownersCanInteract(s,property,search)||index.judged[kind].has(connectedPairKey(decision))||connectedPair(index,property,search))continue;
      const eventKey='incoming_expiring:'+decision.id,key=recipient.ownerId+':'+eventKey;if(existing.has(key))continue;existing.add(key);
      warnings.push({id:uid('notification'),userId:recipient.ownerId,eventKey,decisionId:decision.id,kind:'incoming_expiring',amount:0,text:`A(z) „${recipient.title}” profilodra érkezett kapcsolatfelvételi kérelem 24 órán belül lejár.`,createdAt:at,readAt:null,target:notificationTarget('incoming',kind,recipient.id,property.id,search.id)});
    }
    return warnings;
  };
  const feedbackPackageDue=(s,at)=>s.feedbackPackages.filter(pkg=>pkg.ownerId===s.userId&&!pkg.refundedAt
    &&Number.isFinite(storedInstant(pkg.expiresAt))&&storedInstant(pkg.expiresAt)<=storedInstant(at));
  const feedbackPackageView=(pkg,at)=>pkg?{
    id:pkg.id,size:pkg.size,receivedCount:pkg.receivedCount,remaining:Math.max(0,pkg.size-pkg.receivedCount),
    enabled:!pkg.refundedAt&&storedInstant(pkg.expiresAt)>storedInstant(at)&&pkg.receivedCount<pkg.size,createdAt:pkg.createdAt,expiresAt:pkg.expiresAt,refundedAt:pkg.refundedAt??null,
    refundedCredits:pkg.refundedCredits??0,status:pkg.refundedAt||storedInstant(pkg.expiresAt)<=storedInstant(at)?'expired':pkg.receivedCount>=pkg.size?'completed':'active'
  }:null;
  const activeFeedbackPackage=(s,propertyId,at)=>s.feedbackPackages.find(pkg=>pkg.propertyId===propertyId&&!pkg.refundedAt&&storedInstant(pkg.expiresAt)>storedInstant(at));
  const liveFeedbackInvitation=(s,invitation,at)=>{
    if(invitation.answeredAt||storedInstant(invitation.expiresAt)<=storedInstant(at))return false;
    const pkg=s.feedbackPackages.find(item=>item.id===invitation.packageId);
    return !!pkg&&!pkg.refundedAt&&storedInstant(pkg.expiresAt)>storedInstant(at)&&pkg.receivedCount<pkg.size;
  };
  const pendingFeedbackInvitation=(s,at)=>s.feedbackInvitations.find(item=>item.buyerId===s.userId&&liveFeedbackInvitation(s,item,at));
  const feedbackPrompt=(s,invitation)=>{
    if(!invitation)return null;
    const property=s.properties.find(item=>item.id===invitation.propertyId),seller=s.users.find(item=>item.id===property?.ownerId);
    const sellerFirstName=publicUserFirstName(seller);
    return {id:invitation.id,propertyId:invitation.propertyId,sellerFirstName,title:feedbackTitle({firstName:sellerFirstName}),
      question:FEEDBACK_QUESTION,options:clone(FEEDBACK_OPTIONS),expiresAt:invitation.expiresAt};
  };
  const offerFeedback=(s,decision,property)=>{
    if(decision.actorKind!=='search'||decision.liked)return null;
    const at=now(),buyer=s.users.find(user=>user.id===s.userId);
    buyer.feedbackPassCounter=Math.min(FEEDBACK_PROMPT_SPACING,(buyer.feedbackPassCounter||0)+1);
    const pending=pendingFeedbackInvitation(s,at);
    if(pending)return feedbackPrompt(s,pending);
    if(buyer.feedbackPassCounter<FEEDBACK_PROMPT_SPACING)return null;
    const pkg=activeFeedbackPackage(s,property.id,at);
    if(!pkg||pkg.receivedCount>=pkg.size||s.feedbackInvitations.some(item=>item.packageId===pkg.id&&item.buyerId===s.userId))return null;
    const reservations=s.feedbackInvitations.filter(item=>item.packageId===pkg.id&&liveFeedbackInvitation(s,item,at)).length;
    if(pkg.receivedCount+reservations>=pkg.size)return null;
    const invitation={id:uid('feedback'),packageId:pkg.id,propertyId:property.id,decisionId:decision.id,buyerId:s.userId,
      createdAt:at,expiresAt:new Date(Math.min(storedInstant(at)+FEEDBACK_INVITATION_MINUTES*60000,storedInstant(pkg.expiresAt))).toISOString(),answeredAt:null,reason:null};
    s.feedbackInvitations.push(invitation);buyer.feedbackPassCounter=0;
    return feedbackPrompt(s,invitation);
  };
  const processPhotos=()=>{
    const at=now(),time=storedInstant(at);
    const due=state.properties.some(property=>paidPhotoSlots(property).some(slot=>storedInstant(slot.expiresAt)<=time&&(!slot.url||time>=storedInstant(slot.expiresAt)+PHOTO_GRACE_MS||!state.notifications.some(item=>item.userId===property.ownerId&&item.eventKey===`photo_expired:${property.id}:${slot.id}:${slot.expiresAt}`))));
    if(!due)return 0;
    return transact(s=>{let changed=0;for(const property of s.properties){if(!Array.isArray(property.photoSlots))continue;const kept=[];for(const slot of paidPhotoSlots(property)){
      const expiry=storedInstant(slot.expiresAt);if(expiry>time){kept.push(slot);continue;}
      if(slot.url){const eventKey=`photo_expired:${property.id}:${slot.id}:${slot.expiresAt}`;if(!s.notifications.some(item=>item.userId===property.ownerId&&item.eventKey===eventKey)){s.notifications.push({id:uid('notification'),userId:property.ownerId,eventKey,kind:'photo_expired',amount:0,text:`A(z) „${property.title}” ingatlanod fizetett fényképe lejárt. Két héten belül újravásárolhatod.`,createdAt:slot.expiresAt,readAt:null,target:notificationTarget('photos','property',property.id,property.id)});changed++;}}
      if(!slot.url||time>=expiry+PHOTO_GRACE_MS){if(slot.url)property.images=(property.images||[]).filter(url=>url!==slot.url);changed++;continue;}kept.push(slot);
    }property.photoSlots=kept;}return changed;});
  };
  const processRefunds = () => {
    processPhotos();const at=now();
    if(!refundDue(state,at).length&&!feedbackPackageDue(state,at).length&&!expiringWarningsDue(state,at).length)return 0;
    return transact(s=>{
      const due=refundDue(s,at);
      for(const decision of due) {
        const previous=s.ledger.find(entry=>(entry.type==='like_refund'||entry.kind==='like_refund')&&(entry.refundedDecisionId===decision.id||entry.decisionId===decision.id));
        decision.refundedAt=previous?.createdAt||at;
        if(previous)continue;
        s.credits+=decision.charged;
        const text=`${decision.charged} kreditet visszatérítettünk, mert a kapcsolatfelvételi kérelmedet 14 napon belül nem tekintették meg, és nem érkezett rá válasz.`;
        s.ledger.unshift({id:uid('credit'),userId:s.userId,amount:decision.charged,type:'like_refund',kind:'like_refund',description:text,refundedDecisionId:decision.id,propertyId:decision.propertyId,searchId:decision.searchId,createdAt:at});
        s.notifications.unshift({id:uid('notification'),userId:s.userId,eventKey:'like_refund:'+decision.id,decisionId:decision.id,kind:'like_refund',amount:decision.charged,text,createdAt:at,readAt:null});
      }
      const packages=feedbackPackageDue(s,at);
      for(const pkg of packages){
        const previous=s.ledger.find(entry=>entry.refundedFeedbackPackageId===pkg.id);
        pkg.refundedAt=previous?.createdAt||at;pkg.refundedCredits=previous?.amount??Math.max(0,pkg.size-pkg.receivedCount);
        if(previous||pkg.refundedCredits===0)continue;
        const balance=s.credits+pkg.refundedCredits;
        if(!Number.isSafeInteger(balance))throw new Error('A kreditegyenleg nem növelhető tovább.');
        s.credits=balance;
        const text=`Visszakaptál ${pkg.refundedCredits} kreditet, mert a visszajelzés-csomagod 14 nap alatt nem telt be.`;
        s.ledger.unshift({id:uid('credit'),userId:s.userId,amount:pkg.refundedCredits,type:'feedback_refund',kind:'feedback_refund',description:text,refundedFeedbackPackageId:pkg.id,propertyId:pkg.propertyId,createdAt:at});
        s.notifications.unshift({id:uid('notification'),userId:s.userId,eventKey:'feedback_refund:'+pkg.id,feedbackPackageId:pkg.id,kind:'feedback_refund',amount:pkg.refundedCredits,text,createdAt:at,readAt:null});
      }
      const warnings=expiringWarningsDue(s,at);s.notifications.push(...warnings);
      return due.length+packages.length+warnings.length;
    });
  };
  const getMatch = (s,match,{messageMode='full'}={}) => {
    const property=s.properties.find(p=>p.id===match.propertyId);
    const search=s.searches.find(q=>q.id===match.searchId);
    if(!property||!search||![property.ownerId,search.ownerId].includes(s.userId))return null;
    const reciprocal=s.decisions.some(d=>d.propertyId===property.id&&d.searchId===search.id&&d.actorKind==='property'&&currentDecision(d)&&d.liked)&&s.decisions.some(d=>d.propertyId===property.id&&d.searchId===search.id&&d.actorKind==='search'&&currentDecision(d)&&d.liked);
    if(!reciprocal)return null;
    const partner=s.users.find(u=>u.id===(property.ownerId===s.userId?search.ownerId:property.ownerId));
    const evaluation=evaluateDemoMatch(property,prepareSearch(search,{perspective:property.ownerId===s.userId?'seller':'buyer'}),{includeReasons:false});
    const seenAt=match[property.ownerId===s.userId?'propertySeenAt':'searchSeenAt']??null,{propertySeenAt:_propertySeenAt,searchSeenAt:_searchSeenAt,...publicMatch}=clone(messageMode==='full'?match:{...match,messages:[]});
    const lastMessage=messageMode==='latest'?(match.messages||[]).reduce((latest,message)=>{
      if(!latest)return message;const compared=(Date.parse(message.createdAt)||0)-(Date.parse(latest.createdAt)||0);
      return compared>0||compared===0&&String(message.id)>String(latest.id)?message:latest;
    },null):null;
    return {...publicMatch,...(messageMode==='full'?{}:{messagesIncluded:false}),...(messageMode==='latest'?{lastMessage:clone(lastMessage)}:{}),seenAt,unread:(match.messages||[]).filter(message=>message.senderId!==s.userId&&!message.readAt).length,score:evaluation.eligible?evaluation.score:null,isExact:evaluation.eligible&&evaluation.isExact,compatible:evaluation.eligible,property:photoVisibleEntity(property,s.users,undefined,s.userId),search:photoVisibleEntity(search,s.users,undefined,s.userId),partner:clone(userProfile(partner))};
  };
  const connectionFromMatch=(s,record)=>{
    const match=record&&getMatch(s,record);if(!match)return null;
    const profile=(entity,kind)=>({id:entity.id,title:entity.title,publicListingKey:demoSourceKey(kind,entity.id)}),contact=match.partner;
    if(!contact?.id)return null;
    return clone({connected:true,matchId:match.id,seenAt:match.seenAt,contact:{id:contact.id,name:userDisplayName(contact),email:contact.email,phone:contact.phone,accountType:normalizeAccountType(contact.accountType)},property:profile(match.property,'property'),searchRequest:profile(match.search,'search')});
  };
  const incomingNotificationItem=(s,property,search,kind,decision)=>{
    if(property.archived||search.archived||!ownersCanInteract(s,property,search))return null;
    const candidate=kind==='search'?property:search,prepared=prepareSearch(search,{perspective:kind==='property'?'seller':'buyer'}),specificity=searchSpecificity(prepared);
    const data=photoVisibleEntity(candidate,s.users,specificity);
    const mine=s.decisions.find(item=>currentDecision(item)&&item.propertyId===property.id&&item.searchId===search.id&&item.actorKind===kind);
    const evaluation=evaluateDemoMatch(property,prepared),match=s.matches.find(item=>item.propertyId===property.id&&item.searchId===search.id);
    const expiry=incomingExpiry(decision,now()),status=mine?.liked===false?'rejected':expiry.isExpired?'expired':candidate.paused?'inactive':'pending';
    return {...data,kind:kind==='search'?'property':'search',pair:{propertyId:property.id,searchId:search.id},score:evaluation.score,isExact:evaluation.isExact,reasons:evaluation.reasons,matchDetails:evaluation.matchDetails,searchSpecificity:specificity,valueForMoney:valueForMoney(property),likedYou:true,likedAt:decision.createdAt,incomingDecisionId:decision.id,incomingSeenAt:Number.isFinite(storedInstant(decision.recipientSeenAt))?decision.recipientSeenAt:null,...expiry,...decisionMetadata(mine,decision),status,...(mine?.liked===false?{rejectedAt:mine.createdAt}:{}),matchId:match&&getMatch(s,match)?match.id:null,compatible:evaluation.eligible};
  };
  const recommendationSnapshot = (s, options={}) => {
    const active=own(s,s.active?.kind,s.active?.id);
    const empty={items:[],hasApproximate:false,requiresApproximateConsent:false,stage:'empty',hasJudged:false,hasRejected:false,reviewRejected:options.reviewRejected===true};
    if(!active||active.archived||active.paused)return empty;
    const buyer=s.active.kind==='search',connections=connectionIndex(s),review=options.reviewRejected===true;
    const reviewScope=review?demoSourceKey('review-scope',stablePayload(active)):null;
    let reviewCursor=null,snapshotAt=now();
    if(review&&options.cursor!=null){
      try{
        if(typeof options.cursor!=='string'||options.cursor.length>4096||!options.cursor.startsWith('demo-review:'))throw new Error();
        reviewCursor=JSON.parse(decodeURIComponent(options.cursor.slice(12)));
        if(reviewCursor.version!==1||reviewCursor.userId!==s.userId||reviewCursor.kind!==s.active.kind||reviewCursor.id!==active.id||reviewCursor.scope!==reviewScope||!['exact','approximate'].includes(reviewCursor.stage)||typeof reviewCursor.propertyId!=='string'||typeof reviewCursor.searchId!=='string'||!Number.isFinite(reviewCursor.score)||!Number.isFinite(reviewCursor.valueForMoney)||!Number.isFinite(reviewCursor.searchSpecificity)||typeof reviewCursor.likedYou!=='boolean'||!Number.isFinite(storedInstant(reviewCursor.snapshotAt))||storedInstant(now())-storedInstant(reviewCursor.snapshotAt)<0||storedInstant(now())-storedInstant(reviewCursor.snapshotAt)>86400000)throw new Error();
        snapshotAt=reviewCursor.snapshotAt;
      }catch{throw new Error('Érvénytelen vagy lejárt lapozási kurzor.');}
    }
    const candidates=buyer?s.properties:s.searches;
    const seen=new Set(),rejected=new Set(),liked=new Map(),mine=new Map(),opposite=new Map();
    for(const decision of s.decisions){
      if(!currentDecision(decision)||(buyer?decision.searchId:decision.propertyId)!==active.id||review&&storedInstant(decision.createdAt)>storedInstant(snapshotAt))continue;
      const candidateId=buyer?decision.propertyId:decision.searchId;
      if(decision.actorKind===s.active.kind){seen.add(candidateId);mine.set(candidateId,decision);if(!decision.liked)rejected.add(candidateId);}
      else {opposite.set(candidateId,decision);if(decision.liked)liked.set(candidateId,decision);}
    }
    const prepared=buyer?prepareSearch(active):null;
    const activeSpecificity=buyer?searchSpecificity(prepared):null;
    const activeValue=buyer?null:valueForMoney(active);
    const exact=[],approximate=[];
    for(const candidate of candidates){
      if(candidate.ownerId===s.userId||candidate.archived||candidate.paused||(options.reviewRejected===true?!rejected.has(candidate.id):seen.has(candidate.id)))continue;
      const property=buyer?candidate:active,search=buyer?active:candidate;
      if(connectedPair(connections,property,search)||!canInteract(connections.users.get(property.ownerId)?.accountType,connections.users.get(search.ownerId)?.accountType))continue;
      const preparedCandidate=prepared||prepareSearch(search,{perspective:buyer?'buyer':'seller'});
      const evaluation=evaluateDemoMatch(property,preparedCandidate,{includeReasons:false});
      if(!evaluation.eligible||evaluation.score<20)continue;
      const item={candidate,property,search,score:evaluation.score,isExact:evaluation.isExact,reasons:evaluation.reasons,matchDetails:evaluation.matchDetails,
        likedYou:liked.has(candidate.id),valueForMoney:activeValue??valueForMoney(property),
        searchSpecificity:activeSpecificity??searchSpecificity(preparedCandidate)};
      (evaluation.isExact?exact:approximate).push(item);
    }
    const rank=(a,b)=>(buyer?b.score-a.score||Number(b.likedYou)-Number(a.likedYou)
      :Number(b.likedYou)-Number(a.likedYou)||b.score-a.score)
      ||(buyer?b.valueForMoney-a.valueForMoney:b.searchSpecificity-a.searchSpecificity)
      ||String(a.property.id).localeCompare(String(b.property.id))||String(a.search.id).localeCompare(String(b.search.id));
    exact.sort(rank);approximate.sort(rank);
    let selected=exact.length?exact:approximate,stage=exact.length?'exact':approximate.length?'approximate':'empty',nextCursor=null;
    if(review){
      const after=row=>!reviewCursor||rank(row,{...reviewCursor,property:{id:reviewCursor.propertyId},search:{id:reviewCursor.searchId}})>0;
      const exactRemaining=reviewCursor?.stage==='approximate'?[]:exact.filter(after);
      const approximateRemaining=reviewCursor?.stage==='exact'?approximate:approximate.filter(after);
      if(exactRemaining.length){selected=exactRemaining;stage='exact';}
      else {selected=approximateRemaining;stage=selected.length?'approximate':'empty';}
      const page=selected.slice(0,50),last=page.at(-1),hasMore=selected.length>page.length||stage==='exact'&&approximate.length>0;
      if(last&&hasMore)nextCursor='demo-review:'+encodeURIComponent(JSON.stringify({version:1,userId:s.userId,kind:s.active.kind,id:active.id,scope:reviewScope,snapshotAt,stage,propertyId:last.property.id,searchId:last.search.id,score:last.score,likedYou:last.likedYou,valueForMoney:last.valueForMoney,searchSpecificity:last.searchSpecificity}));
    }
    return {items:selected.slice(0,50).map(item=>{
      const {candidate,property,search,...ranking}=item;
      const data=photoVisibleEntity(candidate,s.users,ranking.searchSpecificity);
      if(!buyer){
        const person=s.users.find(user=>user.id===candidate.ownerId);
        data.buyerName ||= publicUserFirstName(person)||'Érdeklődő';
        data.avatar=person?.avatar;
      }
      const explained=evaluateDemoMatch(property,prepared||prepareSearch(search,{perspective:buyer?'buyer':'seller'}));
      const request=liked.get(candidate.id),requestMetadata=request?{incomingDecisionId:request.id,incomingSeenAt:Number.isFinite(storedInstant(request.recipientSeenAt))?request.recipientSeenAt:null,likedAt:request.createdAt,...incomingExpiry(request,now())}:{};
      return {...data,...ranking,...requestMetadata,...decisionMetadata(mine.get(candidate.id),opposite.get(candidate.id)),reasons:explained.reasons,matchDetails:explained.matchDetails,kind:buyer?'property':'search',pair:{propertyId:property.id,searchId:search.id}};
    }),hasJudged:seen.size>0,hasRejected:rejected.size>0,reviewRejected:review,...(review?{nextCursor,snapshotAt}:{}),hasApproximate:stage==='approximate'&&approximate.length>0,
      requiresApproximateConsent:false,
      stage};
  };
  const discoveryCandidates=(s,kind,entity,candidates)=>{
    if(entity.paused)return [];
    const index=connectionIndex(s),otherKind=kind==='property'?'search':'property';
    return candidates.filter(candidate=>{
      if(!candidate||candidate.archived||candidate.paused||candidate.ownerId===entity.ownerId)return false;
      const property=kind==='property'?entity:candidate,search=kind==='search'?entity:candidate;
      if(!canInteract(index.users.get(property.ownerId)?.accountType,index.users.get(search.ownerId)?.accountType)||index.judged[kind].has(connectedPairKey({propertyId:property.id,searchId:search.id}))||connectedPair(index,property,search))return false;
      const evaluation=evaluateDemoMatch(property,prepareSearch(search,{perspective:kind==='property'?'seller':'buyer'}),{includeReasons:false});
      return evaluation.eligible&&evaluation.score>=20;
    });
  };
  const processDiscoveryAlerts=(s,change)=>{
    const at=now();
    for(const subscription of s.discoveryAlerts){
      if(!subscription.enabled)continue;
      const entity=(subscription.kind==='property'?s.properties:s.searches).find(row=>row.id===subscription.id&&row.ownerId===subscription.ownerId&&!row.archived);
      if(!entity||entity.paused)continue;
      const others=subscription.kind==='property'?s.searches:s.properties;
      const candidates=change.kind===subscription.kind?(change.id===entity.id?others:[]):others.filter(row=>row.id===change.id);
      for(const candidate of discoveryCandidates(s,subscription.kind,entity,candidates)){
        const key=`discovery_available:${subscription.epoch}:${candidate.id}`;
        if(s.notifications.some(row=>row.userId===subscription.ownerId&&row.eventKey===key))continue;
        s.notifications.push({id:uid('notification'),userId:subscription.ownerId,eventKey:key,kind:'discovery_available',amount:0,text:`Új ajánlat érhető el a(z) „${entity.title}” profilodhoz.`,createdAt:at,readAt:null,target:notificationTarget('discover',subscription.kind,entity.id,subscription.kind==='property'?entity.id:null,subscription.kind==='search'?entity.id:null)});
      }
    }
  };
  const listingProfileOption=(entity,kind,candidate,connections)=>{
    const property=kind==='property'?entity:candidate,search=kind==='search'?entity:candidate;
    const evaluation=evaluateDemoMatch(property,prepareSearch(search,{perspective:kind==='property'?'seller':'buyer'}));
    const view=photoVisibleEntity(entity,state.users,undefined,state.userId),profile={kind,id:view.id,title:view.title,type:view.type,publicListingKey:view.publicListingKey,...Object.fromEntries((kind==='property'?COMMERCIAL_PROPERTY_FIELDS:COMMERCIAL_SEARCH_FIELDS).filter(field=>Object.hasOwn(view,field)).map(field=>[field,clone(view[field])])),
      locations:(kind==='search'?view.locations:[view.location]).filter(Boolean).map(place=>place.label),locationIds:kind==='search'?view.locationIds:[view.locationId],
      ...(kind==='search'?{minPrice:view.minPrice,maxPrice:view.maxPrice,minArea:view.minArea,maxArea:view.maxArea,minRooms:view.minRooms,maxRooms:view.maxRooms}:{price:view.price,area:view.area,rooms:view.rooms,image:view.images?.[0]||null})};
    return {profile,score:evaluation.eligible?evaluation.score:0,isExact:evaluation.eligible&&evaluation.isExact,compatible:evaluation.eligible,isActive:state.active?.kind===kind&&state.active.id===entity.id,
      alreadyConnected:!!connectedPair(connections,property,search),matchDetails:evaluation.matchDetails};
  };
  return {
    prepareRecommendations(options={}) {
      if(options.signal?.aborted)return false;
      if(geographyLoader===loadDemoMatchingGeography&&typeof window==='undefined')return false;
      const active=own(state,state.active?.kind,state.active?.id);
      if(!active||active.archived||active.paused)return false;
      const buyer=state.active.kind==='search',targets=new Set(),activePrepared=buyer?prepareSearch(active):null,connections=connectionIndex(state);
      for(const candidate of buyer?state.properties:state.searches){
        const property=buyer?candidate:active,search=buyer?active:candidate;
        if(candidate.archived||candidate.paused||candidate.ownerId===state.userId||connectedPair(connections,property,search)||!canInteract(connections.users.get(property.ownerId)?.accountType,connections.users.get(search.ownerId)?.accountType)||!demoCoordinates(property))continue;
        const prepared=activePrepared||prepareSearch(search,{perspective:'seller'});
        if(prepared.type&&prepared.type!==String(property.type??'').normalize('NFD').replace(/\p{M}/gu,'').trim().toUpperCase())continue;
        if(!prepared.hasNonStreetLocations||exactLocationMatch(property,prepared))continue;
        for(const id of demoAreaIds(prepared))targets.add(id);
      }
      if(!targets.size)return true;
      if(demoGeography&&[...targets].every(id=>demoGeography.geometries.has(id)))return true;
      return (async()=>{try{
        const result=await geographyLoader([...targets],options);
        if(options.signal?.aborted||!(result?.geometries instanceof Map)||typeof result.distance!=='function')return false;
        demoGeography=result;distanceCache.clear();
        return true;
      }catch{return false;}})(); // Missing demo assets never invent coordinates or make an outside location exact.
    },
    async findLocations(query,limit=8,{kind='search'}={}) {
      if(!['search','property'].includes(kind))throw new Error('Érvénytelen helyszínválasztó-típus.');
      if(kind==='property')return searchLocations(query,limit,{kind});
      if(!String(query??'').trim()||Number(limit)===0)return [];
      const streets=await findStreetCatalog();
      const selected=searchLocations(query,limit,{kind,streets});
      registerLocations(selected);
      return selected.map(location=>getLocation(location.id)).filter(Boolean);
    },
    async findStreets(query,locationId,limit=8) {
      if(!isPropertyLocation(getLocation(locationId))||!String(query??'').trim())return [];
      const selected=searchStreets(query,locationId,limit,await findStreetCatalog());
      return registerLocations(selected);
    },
    async validatePropertyAddress(input,{signal}={}) {
      if(signal?.aborted)throw Object.assign(new Error('Az elavult címellenőrzést megszakítottuk.'),{code:'API_READ_CANCELLED'});
      if(hasNoPostalAddress(input)){
        const address=validateMapPropertyAddress(input),key=mapAddressKey(address),cached=mapAddresses.get(key);if(cached)return clone(cached.address);
        const neighborhoodIds=locations.filter(place=>place.kind==='neighborhood'&&place.city===address.city).map(place=>place.id);
        const loaded=await geographyLoader([address.locationId,...neighborhoodIds],{signal});
        if(signal?.aborted)throw Object.assign(new Error('Az elavult címellenőrzést megszakítottuk.'),{code:'API_READ_CANCELLED'});
        const geometry=loaded?.geometries?.get(address.locationId),point=[address.mapLongitude,address.mapLatitude];
        if(!geometry||typeof loaded.distance!=='function')throw new Error('A településhatár most nem tölthető be. Próbáld újra.');
        if(loaded.distance(point,geometry)!==0)throw new Error('A jelölő a kiválasztott településen kívül van. Jelöld meg a telek helyét a megadott településen.');
        const neighborhoods=neighborhoodIds.filter(id=>loaded.geometries.has(id)&&loaded.distance(point,loaded.geometries.get(id))===0);
        mapAddresses.set(key,{address,neighborhoods});while(mapAddresses.size>32)mapAddresses.delete(mapAddresses.keys().next().value);
        return clone(address);
      }
      const streets=await findStreetCatalog();
      if(signal?.aborted)throw Object.assign(new Error('Az elavult címellenőrzést megszakítottuk.'),{code:'API_READ_CANCELLED'});
      const address=validateCataloguePropertyAddress(input,streets);
      registerLocations(streets.filter(street=>street.id===address.streetId));
      return address;
    },
    getState() {
      processRefunds();
      const profileActivity=profileActivitySummary(state,null,{at:now()});
      return clone({profileActivity,pendingIncomingLikeCount:pendingIncomingLikeCount(state),unreadNotificationCount:state.notifications.filter(item=>item.userId===state.userId&&!item.readAt).length,newNotificationCount:newNotificationCount(state),notificationLastVisitAt:state.users.find(user=>user.id===state.userId)?.notificationLastVisitAt??null,user:userProfile(state.users.find(u=>u.id===state.userId)),credits:state.credits,active:state.active,properties:state.properties.filter(p=>p.ownerId===state.userId).map(p=>photoVisibleEntity(p,state.users,undefined,state.userId)),searches:state.searches.filter(q=>q.ownerId===state.userId).map(q=>photoVisibleEntity(q,state.users,undefined,state.userId)),decisions:state.decisions.filter(d=>own(state,d.actorKind,d.actorId)).map(({recipientSeenAt:_recipientSeenAt,...d})=>({...d,property:photoVisibleEntity(state.properties.find(p=>p.id===d.propertyId),state.users,undefined,state.userId),search:photoVisibleEntity(state.searches.find(q=>q.id===d.searchId),state.users,undefined,state.userId)})),ledger:state.ledger,createdAt:state.createdAt,likeCost:state.active?.id?likeCost(state.users.find(user=>user.id===state.userId)?.accountType,state.active.kind):0,reportedOwnerIds:[...new Set(state.reports.filter(report=>report.reporterId===state.userId).map(report=>report.reportedUserId))],reportedEntities:state.reports.filter(report=>report.reporterId===state.userId&&['property','search'].includes(report.entityKind)&&typeof report.entityId==='string').map(({entityKind,entityId,reason})=>({entityKind,entityId,reason}))});
    },
    recommendations(options={}) {
      processRefunds();
      return recommendationSnapshot(state,options);
    },
    feed(options={}) {
      processRefunds();
      return recommendationSnapshot(state,options).items;
    },
    getListingContext(kind,key) {
      processRefunds();
      const active=own(state,state.active?.kind,state.active?.id),activeKind=state.active?.kind;
      const candidate=(kind==='property'?state.properties:kind==='search'?state.searches:[]).find(entity=>!entity.archived&&demoSourceKey(kind,entity.id)===key);
      const empty={active:null,item:null,myDecision:null,matchId:null,compatible:false,isExact:false,compatibilityScore:0,likeCost:0,credits:state.credits,canDecide:false,requiresApproximateConsent:false,hasUnseenExact:false,unavailableReason:null};
      if(!candidate)return empty;
      if(candidate.ownerId===state.userId)return {...empty,unavailableReason:'own_listing'};
      if(!active||active.archived)return {...empty,unavailableReason:'no_active_profile'};
      if(activeKind===kind)return {...empty,unavailableReason:'opposite_profile_required'};
      const property=kind==='property'?candidate:active,search=kind==='search'?candidate:active;
      if(!ownersCanInteract(state,property,search))return {...empty,unavailableReason:'agent_pair_forbidden'};
      const prepared=prepareSearch(search,{perspective:activeKind==='property'?'seller':'buyer'}),evaluation=evaluateDemoMatch(property,prepared);
      const mine=state.decisions.find(decision=>currentDecision(decision)&&decision.propertyId===property.id&&decision.searchId===search.id&&decision.actorKind===activeKind);
      const other=state.decisions.find(decision=>currentDecision(decision)&&decision.propertyId===property.id&&decision.searchId===search.id&&decision.actorKind!==activeKind);
      const match=state.matches.find(item=>item.propertyId===property.id&&item.searchId===search.id),cost=likeCost(state.users.find(user=>user.id===state.userId)?.accountType,activeKind);
      const item={...photoVisibleEntity(candidate,state.users),kind,pair:{propertyId:property.id,searchId:search.id},score:evaluation.score,isExact:evaluation.isExact,compatible:evaluation.eligible,likedYou:other?.liked===true,...decisionMetadata(mine,other),searchSpecificity:searchSpecificity(prepared),reasons:evaluation.reasons,matchDetails:evaluation.matchDetails};
      // Only the owner's active search is copied here; the candidate above is already public-price sanitized.
      const activeView={...photoVisibleEntity(active,state.users,undefined,state.userId),kind:activeKind};
      const connected=connectionIndex(state),blocker=match||connectedPair(connected,property,search),blocked=!!blocker;
      const existingConnection=blocker&&!match?connectionFromMatch(state,blocker):null;
      if(other?.liked&&!blocked)Object.assign(item,{incomingDecisionId:other.id,likedAt:other.createdAt,incomingSeenAt:Number.isFinite(storedInstant(other.recipientSeenAt))?other.recipientSeenAt:null,...incomingExpiry(other,now())});
      const paused=property.paused||search.paused;
      return {...empty,active:activeView,item,...decisionMetadata(mine,other),matchId:match&&getMatch(state,match)?match.id:null,compatible:evaluation.eligible,isExact:evaluation.isExact,compatibilityScore:evaluation.score,likeCost:cost,canDecide:!paused&&evaluation.eligible&&!mine&&!blocked,...(existingConnection?{existingConnection}:{}),...(paused?{unavailableReason:'paused'}:blocked&&!match?{unavailableReason:'already_connected'}:{})};
    },
    getListingConnection(kind,key) {
      processRefunds();
      const candidate=(kind==='property'?state.properties:kind==='search'?state.searches:[])
        .find(entity=>!entity.archived&&demoSourceKey(kind,entity.id)===key);
      if(!candidate||candidate.ownerId===state.userId)return {connected:false};
      const matches=state.matches.filter(record=>(kind==='property'?record.propertyId:record.searchId)===candidate.id)
        .sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))||String(b.id).localeCompare(String(a.id)));
      for(const record of matches){
        const connection=connectionFromMatch(state,record);if(connection)return connection;
      }
      return {connected:false};
    },
    getListingMap(kind,key) {
      processRefunds();
      const detail=demoPublicListing(kind,key),candidate=(kind==='property'?state.properties:state.searches).find(entity=>demoSourceKey(kind,entity.id)===key);
      if(kind==='search'){
        const ids=(candidate?.locationIds||detail.prefill?.locationIds||[]).filter(id=>getLocation(id)&&!isStreetId(id));
        return {kind,available:ids.length>0,locationIds:ids,externalUrl:null};
      }
      const listing=detail.listing;
      if(listing.hideStreet===false&&listing.hideHouseNumber===false&&listing.street&&listing.houseNumber){
        const address=[listing.city,listing.district,listing.street,listing.houseNumber,'Magyarország'].filter(Boolean).join(', ');
        return {kind,available:true,locationIds:[],externalUrl:'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(address)};
      }
      const id=candidate?.neighborhoodIds?.find(id=>getLocation(id))||detail.prefill?.locationIds?.find(id=>getLocation(id))||candidate?.locationId;
      return {kind,available:!!id,locationIds:id?[id]:[],externalUrl:null};
    },
    getListingProfiles(kind,key,options={}) {
      processRefunds();
      const page=normalizeListingProfilePagination(options),opposite=kind==='property'?'search':'property',q=String(options.q??'').trim();
      if(q.length>120)throw new Error('A keresés legfeljebb 120 karakter lehet.');
      const normalizedQuery=q.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('hu');
      const candidate=(kind==='property'?state.properties:kind==='search'?state.searches:[]).find(entity=>!entity.archived&&demoSourceKey(kind,entity.id)===key);
      if(!candidate)throw new Error('A hirdetés már nem érhető el.');
      const empty={kind:opposite,items:[],total:0,unfilteredTotal:0,...page,hasMore:false,unavailableReason:null};
      if(candidate.ownerId===state.userId)return {...empty,unavailableReason:'own_listing'};
      const viewer=state.users.find(user=>user.id===state.userId),owner=state.users.find(user=>user.id===candidate.ownerId);
      if(!canInteract(viewer?.accountType,owner?.accountType))return {...empty,unavailableReason:'agent_pair_forbidden'};
      const owned=(opposite==='property'?state.properties:state.searches).filter(entity=>entity.ownerId===state.userId&&!entity.archived&&!entity.paused)
        .sort((a,b)=>Number(state.active?.kind===opposite&&b.id===state.active.id)-Number(state.active?.kind===opposite&&a.id===state.active.id)||String(a.title).localeCompare(String(b.title),'hu')||String(a.id).localeCompare(String(b.id)));
      const filtered=normalizedQuery?owned.filter(entity=>String(entity.title||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('hu').includes(normalizedQuery)):owned;
      const ranked=options.rank===true,connections=ranked?connectionIndex(state):null;
      const rankedRows=ranked?filtered.map(entity=>listingProfileOption(entity,opposite,candidate,connections)).sort((a,b)=>b.score-a.score||String(a.profile.title).localeCompare(String(b.profile.title),'hu')||String(a.profile.id).localeCompare(String(b.profile.id))):null;
      const items=ranked?rankedRows.slice(page.offset,page.offset+page.limit):filtered.slice(page.offset,page.offset+page.limit).map(entity=>{
        const property=kind==='property'?candidate:entity,search=kind==='search'?candidate:entity,evaluation=evaluateDemoMatch(property,prepareSearch(search,{perspective:opposite==='property'?'seller':'buyer'}));
        const view=photoVisibleEntity(entity,state.users,undefined,state.userId),profile={kind:opposite,id:view.id,title:view.title,type:view.type,locations:(opposite==='search'?view.locations:[view.location]).filter(Boolean).map(place=>place.label),locationIds:opposite==='search'?view.locationIds:[view.locationId],
          ...(opposite==='search'?{minPrice:view.minPrice,maxPrice:view.maxPrice,minArea:view.minArea,maxArea:view.maxArea,minRooms:view.minRooms,maxRooms:view.maxRooms}:{price:view.price})};
        return {profile,score:evaluation.eligible?evaluation.score:0,isExact:evaluation.eligible&&evaluation.isExact,compatible:evaluation.eligible,isActive:state.active?.kind===opposite&&state.active.id===entity.id};
      });
      return {...empty,items,total:filtered.length,unfilteredTotal:owned.length,hasMore:page.offset+items.length<filtered.length};
    },
    getListingEntry(kind,key,options={}) {
      processRefunds();
      const opposite=kind==='property'?'search':'property',candidate=(kind==='property'?state.properties:state.searches).find(entity=>!entity.archived&&demoSourceKey(kind,entity.id)===key);
      if(!candidate)throw new Error('A hirdetés már nem érhető el.');
      const empty={kind:opposite,active:null,alternatives:[],total:0,connection:null,unavailableReason:null};
      if(candidate.ownerId===state.userId)return {...empty,unavailableReason:'own_listing'};
      const owned=(opposite==='property'?state.properties:state.searches).filter(entity=>entity.ownerId===state.userId&&!entity.archived&&!entity.paused),connection=this.getListingConnection(kind,key);
      if(connection.connected)return {...empty,total:owned.length,connection};
      if(!ownersCanInteract(state,kind==='property'?candidate:{ownerId:state.userId},kind==='search'?candidate:{ownerId:state.userId}))return {...empty,unavailableReason:'agent_pair_forbidden'};
      const connections=connectionIndex(state),rows=owned.map(entity=>listingProfileOption(entity,opposite,candidate,connections)).sort((a,b)=>b.score-a.score||String(a.profile.title).localeCompare(String(b.profile.title),'hu')||String(a.profile.id).localeCompare(String(b.profile.id)));
      const active=rows.find(row=>row.isActive)||null;
      const alternatives=rows.filter(row=>{
        if(row.isActive||active&&(row.alreadyConnected||row.score<=active.score))return false;
        if(options.forDecision!==true)return true;
        const propertyId=opposite==='property'?row.profile.id:candidate.id,searchId=opposite==='search'?row.profile.id:candidate.id;
        return row.compatible&&!row.alreadyConnected&&!connections.judged[opposite].has(connectedPairKey({propertyId,searchId}));
      }).slice(0,2);
      return {...empty,active,alternatives,total:rows.length};
    },
    incomingLikes(options={}) {
      const {offset,limit}=normalizeIncomingPagination(options);
      processRefunds();
      const active=own(state,state.active?.kind,state.active?.id);
      const empty={active:null,items:[],total:0,offset,limit,hasMore:false,likeCost:0};
      if(!active||active.archived)return empty;
      const activeKind=state.active.kind,connections=connectionIndex(state);
      const at=now(),snapshot=demoPageSnapshot(options,'incoming',state.userId,state.active,at),snapshotTime=storedInstant(snapshot.snapshotAt);
      const preparedActive=activeKind==='search'?prepareSearch(active):null;
      const items=state.decisions.filter(decision=>currentDecision(decision)&&decision.liked&&decision.actorKind===(activeKind==='property'?'search':'property')&&(activeKind==='property'?decision.propertyId===active.id:decision.searchId===active.id)).map(decision=>{
        if(storedInstant(decision.createdAt)>snapshotTime)return null;
        const property=connections.properties.get(decision.propertyId),search=connections.searches.get(decision.searchId);
        if(!property||!search||property.archived||search.archived||property.ownerId===search.ownerId||!canInteract(connections.users.get(property.ownerId)?.accountType,connections.users.get(search.ownerId)?.accountType))return null;
        const candidate=activeKind==='search'?property:search;
        if(candidate.ownerId===state.userId)return null;
        const mine=state.decisions.find(row=>currentDecision(row)&&row.actorKind===activeKind&&row.propertyId===property.id&&row.searchId===search.id);
         if(mine?.liked||connectedPair(connections,property,search))return null;
        const prepared=preparedActive||prepareSearch(search,{perspective:activeKind==='property'?'seller':'buyer'}),specificity=searchSpecificity(prepared);
        const data=photoVisibleEntity(candidate,state.users,specificity);
        const evaluation=evaluateDemoMatch(property,prepared),compatible=evaluation.eligible,expiry=incomingExpiry(decision,at),status=mine?.liked===false?'rejected':expiry.isExpired?'expired':candidate.paused?'inactive':'pending';
        return {...data,kind:activeKind==='search'?'property':'search',pair:{propertyId:property.id,searchId:search.id},
          score:evaluation.score,isExact:evaluation.isExact,reasons:evaluation.reasons,matchDetails:evaluation.matchDetails,searchSpecificity:specificity,valueForMoney:valueForMoney(property),
          likedYou:true,likedAt:decision.createdAt,incomingDecisionId:decision.id,incomingSeenAt:Number.isFinite(storedInstant(decision.recipientSeenAt))?decision.recipientSeenAt:null,...expiry,...decisionMetadata(mine,decision),status,...(mine?.liked===false?{rejectedAt:mine.createdAt}:{}),matchId:null,compatible,_decisionId:String(decision.id),_group:mine?.liked===false?3:incomingExpiry(decision,snapshot.snapshotAt).isExpired?2:candidate.paused?4:storedInstant(decision.recipientSeenAt)<snapshotTime?1:0};
      }).filter(Boolean).sort((a,b)=>a._group-b._group||createdOrder({createdAt:a.likedAt,id:a._decisionId},{createdAt:b.likedAt,id:b._decisionId}));
      const remaining=snapshot.last?items.filter(item=>item._group>snapshot.last.lastGroup||item._group===snapshot.last.lastGroup&&createdOrder({createdAt:item.likedAt,id:item._decisionId},{createdAt:snapshot.last.lastAt,id:snapshot.last.lastId})>0):items.slice(offset),selected=remaining.slice(0,limit),hasMore=remaining.length>selected.length,last=selected.at(-1),nextCursor=hasMore&&last?pageCursor('incoming',state.userId,state.active,snapshot.snapshotAt,{lastGroup:last._group,lastAt:last.likedAt,lastId:last._decisionId}):null;
      return {active:{kind:activeKind,id:active.id},items:selected.map(({_decisionId,_group,...item})=>item),total:items.length,offset,limit,hasMore,nextCursor,snapshotAt:snapshot.snapshotAt,likeCost:likeCost(state.users.find(user=>user.id===state.userId)?.accountType,activeKind)};
    },
    outgoingRequests(options={}) {
      if(options.signal?.aborted)throw Object.assign(new Error('Az elavult adatlekérést megszakítottuk.'),{code:'API_READ_CANCELLED'});
      const {offset,limit}=normalizeIncomingPagination(options),sort=options.sort??'status';
      if(!['status','date'].includes(sort))throw new Error('Válassz érvényes rendezést.');
      processRefunds();
      const active=own(state,state.active?.kind,state.active?.id);
      const empty={active:null,items:[],total:0,offset,limit,hasMore:false,likeCost:0,sort};
      if(!active||active.archived)return empty;
      const cursorType='outgoing-'+sort,activeKind=state.active.kind,index=connectionIndex(state),at=now(),snapshot=demoPageSnapshot(options,cursorType,state.userId,state.active,at),snapshotTime=storedInstant(snapshot.snapshotAt);
      const preparedActive=activeKind==='search'?prepareSearch(active):null;
      const items=state.decisions.filter(decision=>currentDecision(decision)&&decision.liked&&decision.actorKind===activeKind&&(activeKind==='property'?decision.propertyId===active.id:decision.searchId===active.id)).map(decision=>{
        if(storedInstant(decision.createdAt)>snapshotTime)return null;
        const property=index.properties.get(decision.propertyId),search=index.searches.get(decision.searchId);
        if(!property||!search||property.archived||search.archived||property.ownerId===search.ownerId||!canInteract(index.users.get(property.ownerId)?.accountType,index.users.get(search.ownerId)?.accountType))return null;
        const candidate=activeKind==='search'?property:search;
        if(candidate.ownerId===state.userId)return null;
        const prepared=preparedActive||prepareSearch(search,{perspective:'seller'}),specificity=searchSpecificity(prepared),evaluation=evaluateDemoMatch(property,prepared);
        const opposite=state.decisions.find(other=>currentDecision(other)&&other.propertyId===property.id&&other.searchId===search.id&&other.actorKind!==activeKind);
        const match=state.matches.find(row=>row.propertyId===property.id&&row.searchId===search.id);
        if(match||opposite?.liked)return null;
        const response=opposite&&storedInstant(opposite.createdAt)<=snapshotTime?opposite:null;
        const status=response?'rejected':incomingExpiry(decision,snapshot.snapshotAt).isExpired?'expired':'pending';
        return {...photoVisibleEntity(candidate,state.users,specificity),kind:activeKind==='search'?'property':'search',pair:{propertyId:property.id,searchId:search.id},
          score:evaluation.score,isExact:evaluation.isExact,reasons:evaluation.reasons,matchDetails:evaluation.matchDetails,searchSpecificity:specificity,valueForMoney:valueForMoney(property),
          likedYou:false,sentAt:decision.createdAt,likedAt:decision.createdAt,outgoingDecisionId:decision.id,recipientSeenAt:storedInstant(decision.recipientSeenAt)<=snapshotTime?decision.recipientSeenAt:null,rejectedAt:response?.createdAt??null,status,charged:Math.max(0,Number(decision.charged)||0),refundedAt:decision.refundedAt??null,refundedCredits:decision.refundedAt?Math.max(0,Number(decision.charged)||0):0,...incomingExpiry(decision,snapshot.snapshotAt),isExpired:status==='expired',...decisionMetadata(decision,opposite),replyDecision:response?'passed':null,matchId:null,compatible:evaluation.eligible,_decisionId:String(decision.id),_group:sort==='status'?({pending:0,rejected:1,expired:2})[status]:0};
      }).filter(Boolean).sort((a,b)=>a._group-b._group||createdOrder({createdAt:a.sentAt,id:a._decisionId},{createdAt:b.sentAt,id:b._decisionId}));
      const remaining=snapshot.last?items.filter(item=>item._group>(snapshot.last.lastGroup??0)||item._group===(snapshot.last.lastGroup??0)&&createdOrder({createdAt:item.sentAt,id:item._decisionId},{createdAt:snapshot.last.lastAt,id:snapshot.last.lastId})>0):items.slice(offset),selected=remaining.slice(0,limit),hasMore=remaining.length>selected.length,last=selected.at(-1),nextCursor=hasMore&&last?pageCursor(cursorType,state.userId,state.active,snapshot.snapshotAt,{lastGroup:last._group,lastAt:last.sentAt,lastId:last._decisionId}):null;
      return {active:{kind:activeKind,id:active.id},items:selected.map(({_decisionId,_group,...item})=>item),total:items.length,offset,limit,hasMore,nextCursor,snapshotAt:snapshot.snapshotAt,sort,likeCost:likeCost(state.users.find(user=>user.id===state.userId)?.accountType,activeKind)};
    },
    markIncomingLikesSeen(kind,id,decisionIds,{signal}={}) {
      if(signal?.aborted){const error=new Error('Az elavult adatlekérést megszakítottuk.');error.code='API_READ_CANCELLED';throw error;}
      if(!['property','search'].includes(kind)||typeof id!=='string'||!id.trim()||!Array.isArray(decisionIds)||decisionIds.length>500||decisionIds.some(value=>typeof value!=='string'||!value.trim()))throw new Error('Legfeljebb 500 megjelenített kapcsolatfelvételi kérelmet jelölhetsz megtekintettnek.');
      const latest=latestReceiptState();
      const active=own(latest,kind,id);if(!active||active.archived||latest.active?.kind!==kind||latest.active.id!==id){const error=new Error('Az aktív profil időközben megváltozott.');error.status=409;throw error;}
      const ids=new Set(decisionIds);
      return transact(s=>{
        const index=connectionIndex(s),at=now();pendingIncomingLikeCount(s,{kind,id},index,false,at);const items=[];
        for(const decisionId of ids){const row=index.pendingDecisions.get(decisionId);if(!row||row.kind!==kind||row.id!==id)continue;const decision=row.decision;if(!Number.isFinite(storedInstant(decision.recipientSeenAt)))decision.recipientSeenAt=at;items.push({id:decisionId,seenAt:decision.recipientSeenAt});}
        return {items,activity:{kind,id,unseenIncomingLikeCount:pendingIncomingLikeCount(s,{kind,id},connectionIndex(s),true,at)}};
      },latest);
    },
    decide(item,liked,options={}) {
      processRefunds();
      if(typeof liked!=='boolean')throw new Error('Érvénytelen döntés.');
      const pair=item?.pair;
      if(!pair?.propertyId||!pair?.searchId)throw new Error('Érvénytelen ajánlás.');
      const receipt=transact(s=>{
        const active=own(s,s.active.kind,s.active.id);
        const property=s.properties.find(p=>p.id===pair.propertyId),search=s.searches.find(q=>q.id===pair.searchId);
        if(property?.paused||search?.paused)throw listingPausedError();
        if(!active||active.archived||!property||!search||property.archived||search.archived
          ||(s.active.kind==='property'?property.id:search.id)!==active.id||!ownersCanInteract(s,property,search))throw new Error('Ez az ajánlás már nem érhető el az aktív profilodhoz.');
        const counterpartKind=s.active.kind==='property'?'search':'property',counterpart=counterpartKind==='property'?property:search;
        const directListing=options.listingKey!=null;
        if(directListing&&options.listingKey!==demoSourceKey(counterpartKind,counterpart.id))throw new Error('Érvénytelen hirdetésazonosító.');
        const evaluation=evaluateDemoMatch(property,prepareSearch(search,{perspective:s.active.kind==='property'?'seller':'buyer'}));
        if(!evaluation.eligible)throw new Error('Ez az ajánlás már nem érhető el az aktív profilodhoz.');
        if(s.decisions.some(d=>currentDecision(d)&&d.propertyId===pair.propertyId&&d.searchId===pair.searchId&&d.actorKind===s.active.kind))throw Object.assign(new Error('Erről az ajánlásról már döntöttél.'),{status:409});
        if(connectedPair(connectionIndex(s),property,search))throw new Error('Ezzel a hirdetővel ehhez a profilhoz már kapcsolatban vagytok.');
        if(!evaluation.isExact&&!directListing&&recommendationSnapshot(s).stage==='exact')
          throw new Error('Előbb nézd végig a tökéletes egyezéseket.');
        const charged=liked?likeCost(s.users.find(user=>user.id===s.userId)?.accountType,s.active.kind):0;
        if(s.credits<charged)throw new Error(`Nincs elegendő kredited. A kedveléshez ${charged} kredit szükséges.`);
        s.credits-=charged;
        if(charged)s.ledger.unshift({id:uid('credit'),userId:s.userId,amount:-charged,type:s.active.kind==='property'?'seller_like':'agent_search_like',description:s.active.kind==='property'?`Ingatlan ajánlása: ${search.title}`:`Közvetítői keresés kedvelése: ${property.title}`,propertyId:property.id,searchId:search.id,createdAt:now()});
        const decision={id:uid('decision'),actorKind:s.active.kind,actorId:active.id,...pair,liked,charged,createdAt:now()};
        s.decisions.push(decision);
        const offeredFeedback=offerFeedback(s,decision,property);
        const repliedToIncoming=s.decisions.some(d=>currentDecision(d)&&d.propertyId===pair.propertyId&&d.searchId===pair.searchId&&d.actorKind!==s.active.kind&&d.liked);
        let match=null,matchCreated=false;
        if(liked&&repliedToIncoming) {
          let record=s.matches.find(m=>m.propertyId===pair.propertyId&&m.searchId===pair.searchId);
          if(!record){record={id:uid('match'),...pair,createdAt:now(),unread:0,messages:[]};s.matches.unshift(record);matchCreated=true;}
          match=getMatch(s,record);
        }
        const activeCounts=repliedToIncoming||matchCreated?profileActivitySummary(s,s.active,{includeUnread:false,at:now()})[0]:null;
        const activity=repliedToIncoming||matchCreated?{kind:s.active.kind,id:s.active.id,...(repliedToIncoming?{pendingIncomingLikeCount:activeCounts?.pendingIncomingLikeCount??0,unseenIncomingLikeCount:activeCounts?.unseenIncomingLikeCount??0}:{}),...(matchCreated?{unseenMatchCount:activeCounts?.unseenMatchCount||0,totalMatchCount:activeCounts?.totalMatchCount||0}:{})}:null;
        return {match,matchId:match?.id??null,decisionId:decision.id,myDecisionId:decision.id,decidedAt:decision.createdAt,myDecision:liked?'liked':'passed',myDecisionAt:decision.createdAt,charged,credits:s.credits,recorded:true,matchCreated,activity,feedbackPrompt:offeredFeedback};
      });
      // Notification receipts are derived by transact before it acknowledges
      // the write. Only a newly mutual decision needs these current counters.
      return {...receipt,notificationSummary:receipt.matchCreated?{unreadCount:state.notifications.filter(item=>item.userId===state.userId&&!item.readAt).length,newCount:newNotificationCount(state),visitedAt:state.users.find(user=>user.id===state.userId)?.notificationLastVisitAt??null}:null};
    },
    getDiscoveryAlerts(kind,id,options={}) {
      if(options.signal?.aborted)throw Object.assign(new Error('Az elavult adatlekérést megszakítottuk.'),{code:'API_READ_CANCELLED'});
      if(kind==null&&id==null)return {items:state.discoveryAlerts.filter(row=>row.ownerId===state.userId&&row.enabled&&own(state,row.kind,row.id)&&!own(state,row.kind,row.id).archived).map(({kind,id})=>({kind,id,enabled:true}))};
      if(!['property','search'].includes(kind)||typeof id!=='string'||!id)throw new Error('Érvénytelen profil.');
      const entity=own(state,kind,id);if(!entity||entity.archived)throw new Error('A profil nem található.');
      return {kind,id,enabled:state.discoveryAlerts.some(row=>row.ownerId===state.userId&&row.kind===kind&&row.id===id&&row.enabled)};
    },
    setDiscoveryAlerts(kind,id,enabled) {
      if(!['property','search'].includes(kind)||typeof id!=='string'||!id||typeof enabled!=='boolean')throw new Error('Érvénytelen értesítési beállítás.');
      return transact(s=>{
        const entity=own(s,kind,id);if(!entity||entity.archived)throw new Error('A profil nem található.');
        let subscription=s.discoveryAlerts.find(row=>row.ownerId===s.userId&&row.kind===kind&&row.id===id);
        if(subscription?.enabled===enabled)return {kind,id,enabled};
        if(!subscription){subscription={ownerId:s.userId,kind,id,enabled:false};s.discoveryAlerts.push(subscription);}
        subscription.enabled=enabled;if(enabled)subscription.epoch=uid('discovery-alert');
        return {kind,id,enabled};
      },latestReceiptState());
    },
    changeDecision(item,action,{requestId}={}) {
      if(!['resend','accept','release','reconsider'].includes(action)||typeof item?.myDecisionId!=='string'||!item.myDecisionId||!item?.pair?.propertyId||!item.pair.searchId)throw new Error('Érvénytelen döntésmódosítás.');
      if(typeof requestId!=='string'||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(requestId)||/^0{8}-(?:0{4}-){3}0{12}$/.test(requestId))throw new Error('Érvénytelen döntésmódosítási azonosító.');
      state=latestReceiptState();processRefunds();requestId=requestId.toLowerCase();
      return transact(s=>{
        const conflict=message=>{throw Object.assign(new Error(message),{status:409});};
        const source=s.decisions.find(row=>row.id===item.myDecisionId);
        if(!source||!own(s,source.actorKind,source.actorId)||source.propertyId!==item.pair.propertyId||source.searchId!==item.pair.searchId)throw new Error('Ez a döntés nem módosítható.');
        const previous=s.decisionChangeReceipts.find(row=>row.ownerId===s.userId&&row.requestId===requestId);
        if(previous){
          if(previous.sourceDecisionId!==source.id||previous.action!==action)conflict('Ezt az azonosítót már másik döntésmódosításhoz használtad.');
          const record=s.matches.find(row=>row.id===previous.receipt.matchId);
          return {...previous.receipt,recorded:false,charged:0,credits:s.credits,match:record?getMatch(s,record):null};
        }
        const active=own(s,s.active?.kind,s.active?.id),property=s.properties.find(row=>row.id===source.propertyId),search=s.searches.find(row=>row.id===source.searchId);
        if(property?.paused||search?.paused)throw listingPausedError();
        if(!currentDecision(source)||!active||active.archived||s.active.kind!==source.actorKind||active.id!==source.actorId||!property||!search||property.archived||search.archived||!ownersCanInteract(s,property,search))conflict('Ez a döntés már nem módosítható az aktív profilodhoz.');
        const index=connectionIndex(s);if(connectedPair(index,property,search))conflict('Ezzel a hirdetővel ehhez a profilhoz már kapcsolatban vagytok.');
        const other=s.decisions.find(row=>currentDecision(row)&&row.propertyId===property.id&&row.searchId===search.id&&row.actorKind!==source.actorKind),at=now(),time=storedInstant(at);
        const incoming=other?.liked===true,validIncoming=incoming&&!incomingExpiry(other,at).isExpired;
        if(action==='resend'&&(!source.liked||!incomingExpiry(source,at).isExpired||other))conflict('Ez a kérelem jelenleg nem küldhető újra.');
        if(action==='accept'&&(source.liked||!validIncoming))conflict('Ez a kérelem jelenleg nem fogadható el.');
        if(action==='release'&&(source.liked||validIncoming))conflict('Ez az elutasítás jelenleg nem oldható fel.');
        if(action==='reconsider'&&source.liked)conflict('Ezt a döntést jelenleg nem gondolhatod újra.');
        let charged=0,decision=null,match=null,matchCreated=false;
        if(action!=='release'){
          const evaluation=evaluateDemoMatch(property,prepareSearch(search,{perspective:source.actorKind==='property'?'seller':'buyer'}));
          if(!evaluation.eligible||action!=='reconsider'&&evaluation.score<20)conflict('Ez az ajánlás már nem érhető el az aktív profilodhoz.');
          charged=likeCost(s.users.find(row=>row.id===s.userId)?.accountType,source.actorKind);
          if(s.credits<charged)throw new Error(`Nincs elegendő kredited. A kedveléshez ${charged} kredit szükséges.`);
          s.credits-=charged;
          if(charged)s.ledger.unshift({id:uid('credit'),userId:s.userId,amount:-charged,type:source.actorKind==='property'?'seller_like':'agent_search_like',description:source.actorKind==='property'?`Ingatlan ajánlása: ${search.title}`:`Közvetítői keresés kedvelése: ${property.title}`,propertyId:property.id,searchId:search.id,createdAt:at});
          decision={id:uid('decision'),actorKind:source.actorKind,actorId:source.actorId,propertyId:property.id,searchId:search.id,liked:true,charged,createdAt:at};s.decisions.push(decision);
          if(incoming){
            let record=s.matches.find(row=>row.propertyId===property.id&&row.searchId===search.id);
            if(!record){record={id:uid('match'),propertyId:property.id,searchId:search.id,createdAt:at,unread:0,messages:[]};s.matches.unshift(record);matchCreated=true;}
            match=record;
          }
        }
        source.retiredAt=at;
        if(match)match=getMatch(s,match);
        synchronizeActivityNotifications(s);
        const counts=profileActivitySummary(s,s.active,{includeUnread:false,at})[0];
        const receipt={sourceDecisionId:source.id,decisionId:decision?.id??null,myDecisionId:decision?.id??null,myDecision:decision?'liked':null,myDecisionAt:decision?.createdAt??null,decidedAt:at,action,match:null,matchId:match?.id??null,charged,credits:s.credits,recorded:true,matchCreated,activity:{kind:s.active.kind,id:s.active.id,pendingIncomingLikeCount:counts?.pendingIncomingLikeCount??0,unseenIncomingLikeCount:counts?.unseenIncomingLikeCount??0,...(matchCreated?{unseenMatchCount:counts?.unseenMatchCount??0,totalMatchCount:counts?.totalMatchCount??0}:{})},notificationSummary:matchCreated?{unreadCount:s.notifications.filter(row=>row.userId===s.userId&&!row.readAt).length,newCount:newNotificationCount(s),visitedAt:s.users.find(row=>row.id===s.userId)?.notificationLastVisitAt??null}:null,feedbackPrompt:null};
        s.decisionChangeReceipts.push({ownerId:s.userId,requestId,sourceDecisionId:source.id,action,receipt});
        return {...receipt,match};
      });
    },
    getPropertyInsights(propertyId,options={}) {
      const {offset,limit}=normalizeIncomingPagination(options);processRefunds();
      const property=own(state,'property',propertyId);
      if(!property)throw new Error('Az ingatlan nem található.');
      const searchOwner=id=>state.searches.find(item=>item.id===id)?.ownerId;
      const viewers=new Set(state.propertyImpressions.filter(item=>item.propertyId===propertyId).map(item=>item.viewerUserId));
      const buyerLikes=new Set(state.decisions.filter(item=>currentDecision(item)&&item.propertyId===propertyId&&item.actorKind==='search'&&item.liked)
        .map(item=>searchOwner(item.searchId)).filter(id=>id&&id!==property.ownerId)).size;
      const sellerLikes=new Set(state.decisions.filter(item=>currentDecision(item)&&item.propertyId===propertyId&&item.actorKind==='property'&&item.liked).map(item=>item.searchId)).size;
      const matchedViewers=new Set(state.matches.filter(item=>item.propertyId===propertyId).map(item=>searchOwner(item.searchId)).filter(id=>viewers.has(id))).size;
      const answers=state.feedbackInvitations.filter(item=>item.propertyId===propertyId&&item.answeredAt&&item.reason&&item.reason!=='decline')
        .sort((a,b)=>String(b.answeredAt).localeCompare(String(a.answeredAt))||String(b.id).localeCompare(String(a.id)));
      const label=reason=>FEEDBACK_OPTIONS.find(option=>option.value===reason)?.label||'';
      const at=now();
      return clone({propertyId,stats:{uniqueViewers:viewers.size,buyerLikes,sellerLikes,matchedViewers,
        matchRate:viewers.size?Math.round(matchedViewers/viewers.size*10000)/100:0},
        feedback:{total:answers.length,items:answers.slice(offset,offset+limit).map(item=>({id:item.id,reason:item.reason,label:label(item.reason),createdAt:item.answeredAt})),
          reasonCounts:FEEDBACK_OPTIONS.filter(option=>option.value!=='decline').map(option=>({reason:option.value,label:option.label,count:answers.filter(item=>item.reason===option.value).length})),
          offset,limit,hasMore:offset+limit<answers.length},
        activePackage:feedbackPackageView(activeFeedbackPackage(state,propertyId,at),at),
        packages:state.feedbackPackages.filter(pkg=>pkg.propertyId===propertyId).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))||String(b.id).localeCompare(String(a.id))).slice(0,20).map(pkg=>feedbackPackageView(pkg,at)),
        packageSizes:[...FEEDBACK_PACKAGE_SIZES],durationDays:FEEDBACK_DURATION_DAYS,creditCostPerFeedback:1});
    },
    getSearchInsights(searchRequestId,{signal}={}) {
      if(signal?.aborted){const error=new Error('Az elavult adatlekérést megszakítottuk.');error.code='API_READ_CANCELLED';throw error;}
      const search=own(state,'search',searchRequestId);if(!search)throw new Error('A keresés nem található.');
      const properties=new Map(state.properties.map(item=>[item.id,item])),viewers=new Set(state.searchImpressions.filter(item=>item.searchRequestId===searchRequestId).map(item=>item.viewerUserId));
      const sellerLikes=new Set(state.decisions.filter(item=>currentDecision(item)&&item.searchId===searchRequestId&&item.actorKind==='property'&&item.liked).map(item=>properties.get(item.propertyId)?.ownerId).filter(id=>id&&id!==search.ownerId)).size;
      const buyerLikes=new Set(state.decisions.filter(item=>currentDecision(item)&&item.searchId===searchRequestId&&item.actorKind==='search'&&item.liked).map(item=>item.propertyId)).size;
      const matchedViewers=new Set(state.matches.filter(item=>item.searchId===searchRequestId).map(item=>properties.get(item.propertyId)?.ownerId).filter(id=>id&&viewers.has(id))).size;
      return clone({searchRequestId,stats:{uniqueViewers:viewers.size,sellerLikes,buyerLikes,matchedViewers,matchRate:viewers.size?Math.round(matchedViewers/viewers.size*1000)/10:0}});
    },
    buyFeedbackPackage(propertyId,size,requestId) {
      if(!FEEDBACK_PACKAGE_SIZES.includes(size))throw new Error('Válassz 10, 20 vagy 50 visszajelzést tartalmazó csomagot.');
      if(typeof requestId!=='string'||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(requestId)||/^0{8}-(?:0{4}-){3}0{12}$/.test(requestId))throw new Error('Érvényes vásárlási azonosító szükséges.');
      requestId=requestId.toLowerCase();processRefunds();
      return transact(s=>{
        const property=own(s,'property',propertyId);
        if(!property)throw new Error('Az ingatlan nem található.');
        const previous=s.feedbackPackages.find(pkg=>pkg.ownerId===s.userId&&pkg.requestId===requestId);
        if(previous){
          if(previous.propertyId!==propertyId||previous.size!==size)throw new Error('Ezt a vásárlási azonosítót már másik csomaghoz használtad.');
          return {package:feedbackPackageView(previous,now()),charged:0,credits:s.credits};
        }
        if(property.archived)throw new Error('Archivált ingatlanhoz nem vásárolhatsz új visszajelzés-csomagot.');
        if(activeFeedbackPackage(s,propertyId,now()))throw new Error('Ehhez az ingatlanhoz már van aktív visszajelzés-csomag.');
        if(s.credits<size)throw new Error(`Nincs elegendő kredited. A csomag ára ${size} kredit.`);
        const createdAt=now(),pkg={id:uid('feedback-package'),propertyId,ownerId:s.userId,requestId,size,receivedCount:0,enabled:true,
          createdAt,expiresAt:new Date(storedInstant(createdAt)+FEEDBACK_DURATION_DAYS*86400000).toISOString(),refundedAt:null,refundedCredits:0};
        s.credits-=size;s.feedbackPackages.push(pkg);
        s.ledger.unshift({id:uid('credit'),userId:s.userId,amount:-size,type:'feedback_package',kind:'feedback_package',description:`${size} visszajelzést tartalmazó csomag: ${property.title}`,feedbackPackageId:pkg.id,propertyId,createdAt});
        return {package:feedbackPackageView(pkg,createdAt),charged:size,credits:s.credits};
      });
    },
    recordImpression(propertyId,searchRequestId) {
      const property=state.properties.find(item=>item.id===propertyId),search=state.searches.find(item=>item.id===searchRequestId),kind=state.active?.kind,buyer=kind==='search';
      const active=kind==='property'?property:buyer?search:null;
      if(!active||active.ownerId!==state.userId||state.active.id!==active.id||!search||!property||search.archived||property.archived||!ownersCanInteract(state,property,search)
        ||!evaluateDemoMatch(property,prepareSearch(search,{perspective:buyer?'buyer':'seller'}),{includeReasons:false}).eligible)throw new Error('Ez az ajánlás nem érhető el az aktív profilodhoz.');
      const collection=buyer?'propertyImpressions':'searchImpressions',target=buyer?'propertyId':'searchRequestId',targetId=buyer?propertyId:searchRequestId;
      if(state[collection].some(item=>item[target]===targetId&&item.viewerUserId===state.userId))return {recorded:false};
      return transact(s=>{s[collection].push({id:uid('impression'),propertyId,viewerUserId:s.userId,searchRequestId,createdAt:now()});return {recorded:true};});
    },
    pendingFeedback() {
      processRefunds();return clone(feedbackPrompt(state,pendingFeedbackInvitation(state,now())));
    },
    answerFeedback(invitationId,reason) {
      if(!FEEDBACK_OPTIONS.some(option=>option.value===reason))throw new Error('Válassz egy visszajelzési lehetőséget.');processRefunds();
      return transact(s=>{
        const invitation=s.feedbackInvitations.find(item=>item.id===invitationId&&item.buyerId===s.userId);
        if(!invitation)throw new Error('A visszajelzés-kérés nem található.');
        if(invitation.answeredAt)return {accepted:invitation.reason!=='decline',alreadyAnswered:true};
        if(!liveFeedbackInvitation(s,invitation,now()))return {accepted:false,alreadyAnswered:false};
        const pkg=s.feedbackPackages.find(item=>item.id===invitation.packageId);
        invitation.answeredAt=now();invitation.reason=reason;
        if(reason!=='decline')pkg.receivedCount++;
        return {accepted:reason!=='decline',alreadyAnswered:false};
      });
    },
    notifications(options={}) {
      const {offset,limit}=normalizeIncomingPagination(options);
      const visitThrough=now();
      processRefunds();
      const items=state.notifications.filter(item=>item.userId===state.userId).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))||String(b.id).localeCompare(String(a.id)));
      return clone({items:items.slice(offset,offset+limit).map(publicNotification),total:items.length,unreadCount:items.filter(item=>!item.readAt).length,newCount:newNotificationCount(state),visitThrough,visitedAt:state.users.find(user=>user.id===state.userId)?.notificationLastVisitAt??null,offset,limit,hasMore:offset+limit<items.length});
    },
    markNotificationsVisited({through}={}) {
      if(typeof through!=='string'||!Number.isFinite(Date.parse(through)))throw new Error('Érvénytelen értesítési időpont.');
      let savedVisit;
      try{savedVisit=JSON.parse(storage?.getItem(STORAGE_KEY)||'null')?.users?.find(user=>user.id===state.userId)?.notificationLastVisitAt;}catch{}
      processRefunds();
      return transact(s=>{
        const owner=s.users.find(user=>user.id===s.userId),current=Date.parse(owner.notificationLastVisitAt||''),persisted=Date.parse(savedVisit||''),cutoff=Math.max(Math.min(Date.parse(through),Date.parse(now())),Number.isFinite(current)?current:-Infinity,Number.isFinite(persisted)?persisted:-Infinity);
        owner.notificationLastVisitAt=new Date(cutoff).toISOString();
        return {newCount:newNotificationCount(s),visitedAt:owner.notificationLastVisitAt};
      });
    },
    markNotificationRead(id) {
      processRefunds();
      return transact(s=>{
        const item=s.notifications.find(notification=>notification.id===id&&notification.userId===s.userId);
        if(!item)throw new Error('Az értesítés nem található.');
        item.readAt ||= now();
        return {...publicNotification(item),unreadCount:s.notifications.filter(notification=>notification.userId===s.userId&&!notification.readAt).length};
      });
    },
    getNotificationContext(id) {
      processRefunds();
      const notification=state.notifications.find(item=>item.id===id&&item.userId===state.userId);
      if(!notification)throw new Error('Az értesítés nem található.');
      const target=safeNotificationTarget(notification.target,notification.kind);
      const result={notification:publicNotification(notification),available:false,target,canActivate:false,item:null};
      if(!target)return clone(result);
      if(target.page==='credits')return clone({...result,available:true});
      if(!['property','search'].includes(target.entityKind))return clone(result);
      const entity=own(state,target.entityKind,target.entityId);
      if(!entity)return clone(result);
      const canActivate=!entity.archived;
      if(target.page==='messages'){
        const record=state.matches.find(item=>item.id===target.matchId&&item.propertyId===target.propertyId&&item.searchId===target.searchRequestId);
        const belongs=target.entityKind==='property'?target.entityId===target.propertyId:target.entityId===target.searchRequestId;
        const available=!!record&&belongs&&!!getMatch(state,record);
        return clone({...result,available,canActivate:available&&canActivate});
      }
      if(!canActivate)return clone(result);
      if(target.page==='discover')return clone({...result,available:true,canActivate:true});
      if(target.page==='photos')return clone({...result,available:target.entityKind==='property'&&target.propertyId===entity.id,canActivate:target.entityKind==='property'&&target.propertyId===entity.id});
      if(target.page==='insights')return clone({...result,available:target.entityKind==='property'&&target.propertyId===entity.id,canActivate:target.entityKind==='property'&&target.propertyId===entity.id});
      const property=state.properties.find(item=>item.id===target.propertyId),search=state.searches.find(item=>item.id===target.searchRequestId);
      const belongs=target.entityKind==='property'?property?.id===entity.id:search?.id===entity.id;
      const decision=property&&search&&state.decisions.find(item=>currentDecision(item)&&(!notification.decisionId||item.id===notification.decisionId)&&item.propertyId===property.id&&item.searchId===search.id&&item.liked&&item.actorKind!==target.entityKind);
      if(!belongs||!decision)return clone(result);
      const item=incomingNotificationItem(state,property,search,target.entityKind,decision);
      return clone({...result,available:!!item,canActivate:!!item,item});
    },

    getListingPauseInfo(kind,id,{signal}={}) {
      if(signal?.aborted)throw Object.assign(new Error('Az elavult adatlekérést megszakítottuk.'),{code:'API_READ_CANCELLED'});
      if(!['property','search'].includes(kind)||typeof id!=='string'||!id)throw new Error('Érvénytelen profil.');
      state=latestReceiptState();const entity=own(state,kind,id);
      if(!entity||entity.archived)throw Object.assign(new Error('A profil nem található.'),{status:404});
      return {kind,id,paused:entity.paused===true,pendingIncomingCount:pendingPauseRequests(state,kind,id,now()).length};
    },
    setListingPaused(kind,id,paused,{signal}={}) {
      if(signal?.aborted)throw Object.assign(new Error('Az elavult adatlekérést megszakítottuk.'),{code:'API_READ_CANCELLED'});
      if(!['property','search'].includes(kind)||typeof id!=='string'||!id||typeof paused!=='boolean')throw new Error('Érvénytelen szüneteltetési beállítás.');
      return transact(s=>{
        const entity=own(s,kind,id);if(!entity||entity.archived)throw Object.assign(new Error('A profil nem található.'),{status:404});
        const changed=entity.paused!==paused,at=now(),rejectedIncomingCount=changed&&paused?rejectPauseRequests(s,kind,id,at):0;
        entity.paused=paused;if(changed&&!paused)processDiscoveryAlerts(s,{kind,id});
        return {kind,id,paused,pendingIncomingCount:pendingPauseRequests(s,kind,id,at).length,rejectedIncomingCount,entity:photoVisibleEntity(entity,s.users,undefined,s.userId)};
      },latestReceiptState());
    },
    activate(kind,id) {
      if(!['property','search'].includes(kind))throw new Error('Érvénytelen profiltípus.');
      return transact(s=>{const entity=own(s,kind,id);if(!entity||entity.archived)throw new Error('Ez a profil nem aktiválható.');s.active={kind,id};return s.active;});
    },
    saveEntity(kind,data,id,{creationRequestId}={}) {
      processRefunds();
      if(!['property','search'].includes(kind))throw new Error('Érvénytelen profiltípus.');
      if(creationRequestId!=null){
        if(id||typeof creationRequestId!=='string'||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(creationRequestId)||/^0{8}-(?:0{4}-){3}0{12}$/.test(creationRequestId))throw new Error('Érvénytelen létrehozási azonosító.');
        creationRequestId=creationRequestId.toLowerCase();
        // A second tab must see the first tab's receipt before attempting the same creation.
        try{const latest=JSON.parse(storage?.getItem(STORAGE_KEY)||'null');if(latest?.version===3&&latest.userId===state.userId&&Array.isArray(latest.properties)&&Array.isArray(latest.searches)&&Array.isArray(latest.users))state=migrateLocations(latest);}catch{}
      }
      const signature=creationRequestId?stablePayload(sanitizeDraftData(data,kind)):null;
      const previousReceipt=creationRequestId&&state.creationRequests?.find(receipt=>receipt.ownerId===state.userId&&receipt.requestId===creationRequestId);
      const prior=kind==='property'&&id?own(state,'property',id):null;
      const mapped=kind==='property'&&(hasNoPostalAddress(data)||data.noPostalAddress==null&&prior?.addressDetails?.noPostalAddress===true);
      const mapInput=mapped?{...data,type:data.type??prior?.type,locationId:data.locationId??prior?.locationId,noPostalAddress:true,
        mapLatitude:Object.hasOwn(data,'mapLatitude')?data.mapLatitude:data.addressDetails?.latitude??prior?.addressDetails?.latitude,
        mapLongitude:Object.hasOwn(data,'mapLongitude')?data.mapLongitude:data.addressDetails?.longitude??prior?.addressDetails?.longitude}:null;
      const mapAddress=mapped&&!previousReceipt?validateMapPropertyAddress(mapInput):null;
      const sameMap=mapAddress&&prior?.addressDetails?.noPostalAddress===true&&prior.locationId===mapAddress.locationId&&prior.addressDetails.latitude===mapAddress.mapLatitude&&prior.addressDetails.longitude===mapAddress.mapLongitude;
      if(mapped&&!sameMap&&!previousReceipt&&!mapAddresses.has(mapAddressKey(mapAddress))){const owner=state.userId;return this.validatePropertyAddress(mapInput).then(()=>{if(state.userId!==owner)throw new Error('A munkamenet megváltozott.');return this.saveEntity(kind,data,id,{creationRequestId});});}
      return transact(s=>{
        if(creationRequestId){
          s.creationRequests ||= [];
          const previous=s.creationRequests.find(receipt=>receipt.ownerId===s.userId&&receipt.requestId===creationRequestId);
          if(previous){
            if(previous.kind!==kind||previous.signature!==signature)throw new Error('Ezt a létrehozási azonosítót már másik kitöltéshez használtad.');
            const saved=own(s,kind,previous.entityId);if(!saved)throw new Error('A korábban létrehozott profil már nem érhető el.');
            return photoVisibleEntity(saved,s.users,undefined,s.userId);
          }
        }
        const existing=id?own(s,kind,id):null;
        assertDescriptionContactFree(data.description ?? existing?.description);
        if(id&&!existing)throw new Error('Ez a profil nem szerkeszthető.');
        const title=String(data.title??existing?.title??'').trim();
        if(title.length<3||title.length>150)throw new Error('Adj meg egy 3–150 karakteres nevet.');
        const incoming=clone(data);delete incoming.ownerAccountType;delete incoming.ownerFirstName;for(const field of ['photoSlots','expiredPhotoCount','availablePhotoSlots'])delete incoming[field];
        for(const field of ['searchSpecificity','valueForMoney','isExact','score','discoveryAlertsEnabled','paused'])delete incoming[field];
        if(kind==='property'){
          for(const field of [...privatePropertyFields,'neighborhoodIds','neighborhood'])delete incoming[field];
          const countsSupplied=[incoming.wholeRooms,incoming.halfRooms].some(count=>count!=null&&String(count).trim()!=='');
          if(countsSupplied){
            if(!Object.hasOwn(incoming,'wholeRooms'))incoming.wholeRooms=0;
            if(!Object.hasOwn(incoming,'halfRooms'))incoming.halfRooms=0;
            if(!Object.hasOwn(incoming,'rooms'))incoming.rooms=0;
          }else if(Object.hasOwn(incoming,'rooms')){incoming.wholeRooms=null;incoming.halfRooms=null;}
          if(!Object.hasOwn(incoming,'parkingTypes')&&Object.hasOwn(incoming,'parkingType'))incoming.parkingTypes=null;
        }
        const entity=withLocations({...existing,...incoming,id:existing?.id||uid(kind==='property'?'p':'s'),ownerId:s.userId,title,type:String(data.type??existing?.type??'Lakás'),archived:existing?.archived??false,paused:existing?.paused===true,createdAt:existing?.createdAt||now()},kind,true);
        Object.assign(entity,kind==='property'?normalizePropertyAttributes(entity,{strict:true,previous:existing}):normalizeSearchAttributes(entity,{strict:true}));
        delete entity.secondaryHeatingType; delete entity.sharedGarden;
        if(kind==='property'){
          for(const field of ['price','area',...(hasRoomParameters(entity)?['rooms']:[])]){entity[field]=numeric(entity[field],NaN);if(!Number.isFinite(entity[field])||entity[field]<=0||(field==='rooms'&&entity[field]>1000))throw new Error(isLandProperty(entity)?'Az ár és a telekterület legyen pozitív szám.':hasRoomParameters(entity)?'Az ár, az alapterület és a szobaszám legyen pozitív szám.':'Az ár és az alapterület legyen pozitív szám.');}
          entity.district=String(entity.district||'').trim();entity.neighborhood=String(entity.neighborhood||'');
          if(entity.type==='Ház'&&(!Number.isFinite(entity.lotArea)||entity.lotArea<=0||entity.lotArea>10000000))throw new Error('A telekméret pozitív szám legyen.');
          entity.images=Array.isArray(entity.images)?entity.images.filter(u=>typeof u==='string'&&/^(https?:\/\/|\/assets\/|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(u)):[];
          if(entity.images.length>MAX_PROPERTY_PHOTOS)throw new Error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fénykép adható meg.`);
          if(new Set(entity.images).size!==entity.images.length)throw new Error('Egy fénykép csak egyszer szerepelhet.');
          const at=now(),time=storedInstant(at),imageSet=new Set(entity.images),slots=paidPhotoSlots(existing).map(slot=>({...slot,url:slot.url&&imageSet.has(slot.url)?slot.url:null})).filter(slot=>slot.url||storedInstant(slot.expiresAt)>time);
          const assigned=new Set(slots.map(slot=>slot.url).filter(Boolean)),unassigned=entity.images.filter(url=>!assigned.has(url)),extra=unassigned.slice(10),active=slots.filter(slot=>storedInstant(slot.expiresAt)>time),empty=active.filter(slot=>!slot.url);
          const currentCapacity=10+active.length,desired=normalizePhotoCapacity(data.photoCapacity,currentCapacity),newCount=Math.max(0,extra.length-empty.length);
          if(extra.length>empty.length+desired-currentCapacity)throw new Error('A kiválasztott képekhez több képférőhely szükséges.');
          if(slots.length+newCount>100)throw new Error('Legfeljebb 100 fizetett fényképhely lehet.');
          const photoPurchaseCredits=data.photoPurchaseCredits==null?0:Number(data.photoPurchaseCredits);
          if(!Number.isInteger(photoPurchaseCredits)||photoPurchaseCredits<0||photoPurchaseCredits>100)throw new Error('A jóváhagyott fényképköltség 0 és 100 közötti egész kredit lehet.');
          if(newCount>photoPurchaseCredits)throw Object.assign(new Error('A fényképek jóváhagyott költsége időközben megváltozott. Ellenőrizd a fényképeket, majd ments újra.'),{status:409});
          if(s.credits<newCount)throw photoBudgetError();
          for(let index=0;index<newCount;index++){const slot={id:uid('photo-slot'),url:null,expiresAt:photoTermEnd(at)};slots.push(slot);empty.push(slot);}
          extra.forEach((url,index)=>{empty[index].url=url;});entity.photoSlots=slots;delete entity.photoCapacity;delete entity.photoPurchaseCredits;
          if(newCount){s.credits-=newCount;s.ledger.unshift({id:uid('ledger'),type:'photo_capacity',amount:-newCount,description:'Fizetett fényképhelyek hat hónapra',propertyId:entity.id,createdAt:at});}
          if(entity.type==='Ház'){entity.floor=null;entity.balcony=null;entity.elevator=false;}
          else{entity.elevator=!!entity.elevator;}
          if(mapped){
            const unchanged=existing?.addressDetails?.noPostalAddress===true&&existing.locationId===entity.locationId&&existing.addressDetails.latitude===mapAddress.mapLatitude&&existing.addressDetails.longitude===mapAddress.mapLongitude;
            const verified=mapAddresses.get(mapAddressKey(mapAddress));
            entity.address='';entity.hideStreet=entity.hideHouseNumber=true;
            entity.addressDetails=unchanged?clone(existing.addressDetails):{noPostalAddress:true,street:'',streetId:null,houseNumber:'',postalCode:'',latitude:mapAddress.mapLatitude,longitude:mapAddress.mapLongitude,geocodedAt:now(),provider:'manual-map',quality:'USER_SELECTED',geocodingStatus:'user-selected'};
            entity.neighborhoodIds=unchanged?clone(existing.neighborhoodIds||[]):clone(verified?.neighborhoods||[]);
            entity.neighborhood=entity.neighborhoodIds.map(id=>getLocation(id)?.label||'').filter(Boolean).join(', ');
          }else{
          const street=String(data.street??data.addressDetails?.street??existing?.addressDetails?.street??'').trim();
          const houseNumber=String(data.houseNumber??data.addressDetails?.houseNumber??existing?.addressDetails?.houseNumber??'').trim();
          const postalCode=String(data.postalCode??data.addressDetails?.postalCode??existing?.addressDetails?.postalCode??'').trim();
          if(!street||!houseNumber)throw new Error('Add meg az ingatlan utcáját és házszámát.');
          if(street.length>180||/\p{Cc}/u.test(street)||!/^\d[\p{L}\d./ -]{0,31}$/u.test(houseNumber)||postalCode&&!/^\d{4}$/.test(postalCode))throw new Error('Adj meg érvényes utcát, házszámot és négyjegyű irányítószámot.');
          const unchanged=existing?.addressDetails?.noPostalAddress!==true&&existing?.locationId===entity.locationId&&existing?.addressDetails?.street===street&&existing?.addressDetails?.houseNumber===houseNumber&&String(existing?.addressDetails?.postalCode||'')===postalCode;
          const selectedId=data.streetId??data.addressDetails?.streetId;
          const selected=getLocation(selectedId);
          const resolved=selectedId?resolveStreetLocation(street,entity.location,postalCode,selected?[selected]:[]):resolveStreetLocation(street,entity.location,postalCode);
          const previousStreetId=existing?.addressDetails?.streetId;
          const streetId=resolved?.id??(unchanged&&isStreetId(previousStreetId)&&!getLocation(previousStreetId)
            &&(selectedId==null||selectedId===previousStreetId)?previousStreetId:null);
          if(resolved?.district&&!entity.location.district){
            const district=resolveLegacyLocations({city:resolved.city,district:resolved.district})[0];
            entity.locationId=district.id;entity.location=clone(district);entity.district=district.district;
          }
          // Demo edits never pretend to perform Google geocoding. New addresses have no verified membership.
          entity.addressDetails=unchanged?clone(existing.addressDetails):{street,houseNumber,postalCode,latitude:null,longitude:null,geocodedAt:null,provider:'',quality:'',geocodingStatus:'demo-unverified'};
          entity.addressDetails.streetId=streetId;
          entity.neighborhoodIds=unchanged?clone(existing.neighborhoodIds||[]):[];
          entity.neighborhood=unchanged?String(existing.neighborhood||''):'';
          }
          for(const field of privatePropertyFields)if(field!=='addressDetails')delete entity[field];
          entity.streetId=entity.addressDetails?.streetId??null;
        }else{
          for(const [min,max] of [['minPrice','maxPrice'],['minArea','maxArea'],['minRooms','maxRooms']]){entity[min]=numeric(entity[min],null);entity[max]=numeric(entity[max],null);if((entity[min]!=null&&(!Number.isFinite(entity[min])||entity[min]<0))||(entity[max]!=null&&(!Number.isFinite(entity[max])||entity[max]<=0))||(entity[min]!=null&&entity[max]!=null&&entity[max]<entity[min]))throw new Error('A minimum érték nem lehet nagyobb a maximumnál; a korlátok érvényes számok legyenek.');}
          entity.publicMaxPrice=numeric(entity.publicMaxPrice,null);
          if(entity.publicMaxPrice!=null&&(!Number.isFinite(entity.publicMaxPrice)||entity.publicMaxPrice<=0||entity.publicMaxPrice>1000000||entity.maxPrice!=null&&entity.publicMaxPrice>entity.maxPrice||entity.minPrice!=null&&entity.publicMaxPrice<entity.minPrice))throw new Error('A publikus maximumár a minimumár és a saját maximumár közé essen.');
          entity.balcony=!!entity.balcony;entity.elevator=!!entity.elevator;entity.moveIn=String(entity.moveIn??'').trim();
        }
        const list=kind==='property'?s.properties:s.searches;
        if(existing)list[list.findIndex(e=>e.id===id)]=entity;else list.push(entity);
        if(creationRequestId)s.creationRequests.push({ownerId:s.userId,requestId:creationRequestId,kind,entityId:entity.id,signature});
        processDiscoveryAlerts(s,{kind,id:entity.id});
        return photoVisibleEntity(entity,s.users,undefined,s.userId);
      });
    },
    attachPropertyPhotos(id,{images}={}) {
      if(!Array.isArray(images)||images.length>MAX_PROPERTY_PHOTOS||images.some(url=>typeof url!=='string'||!url||!/^(https?:\/\/|\/assets\/|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(url)))throw new Error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} érvényes fényképet adj meg.`);
      if(new Set(images).size!==images.length)throw new Error('Egy fénykép csak egyszer szerepelhet.');
      return transact(s=>{
        const property=own(s,'property',id);if(!property||property.archived)throw new Error('Ez az ingatlan nem szerkeszthető.');
        const time=storedInstant(now()),selected=new Set(images),slots=paidPhotoSlots(property).map(slot=>({...slot,url:slot.url&&selected.has(slot.url)?slot.url:null})).filter(slot=>slot.url||storedInstant(slot.expiresAt)>time);
        const assigned=new Set(slots.map(slot=>slot.url).filter(Boolean)),extra=images.filter(url=>!assigned.has(url)).slice(10),empty=slots.filter(slot=>!slot.url&&storedInstant(slot.expiresAt)>time);
        if(extra.length>empty.length)throw new Error('Előbb aktiváld a szükséges fényképhelyeket.');
        extra.forEach((url,index)=>{empty[index].url=url;});property.images=[...images];property.photoSlots=slots;
        return photoVisibleEntity(property,s.users,undefined,s.userId);
      });
    },
    renewPropertyPhotoSlot(id,slotId,{requestId}={}) {
      if(typeof id!=='string'||!id||typeof slotId!=='string'||!slotId)throw new Error('Érvénytelen ingatlan- vagy fényképazonosító.');
      if(typeof requestId!=='string'||!/^([\da-f]{8}-([\da-f]{4}-){3}[\da-f]{12})$/i.test(requestId)||/^0{8}-(?:0{4}-){3}0{12}$/.test(requestId))throw new Error('Érvénytelen újravásárlási azonosító.');
      processRefunds();requestId=requestId.toLowerCase();
      return transact(s=>{
        const property=own(s,'property',id);if(!property||property.archived)throw new Error('Ez az ingatlan nem szerkeszthető.');
        const previous=s.photoRenewalReceipts.find(row=>row.ownerId===s.userId&&row.requestId===requestId);
        if(previous){if(previous.propertyId!==id||previous.slotId!==slotId)throw new Error('Ezt az újravásárlási azonosítót már másik fényképhez használtad.');return {...previous.receipt,credits:s.credits,property:photoVisibleEntity(property,s.users,undefined,s.userId)};}
        const at=now(),time=storedInstant(at),slots=paidPhotoSlots(property),slot=slots.find(row=>row.id===slotId);
        if(!slot?.url||!property.images.includes(slot.url)||storedInstant(slot.expiresAt)>time||time>=storedInstant(slot.expiresAt)+PHOTO_GRACE_MS)throw new Error('Ez a lejárt fénykép nem vásárolható újra.');
        if(s.credits<1)throw photoBudgetError();s.credits--;slot.expiresAt=photoTermEnd(at);property.photoSlots=slots;
        s.ledger.unshift({id:uid('ledger'),type:'photo_renewal',amount:-1,description:'Fizetett fénykép újravásárlása hat hónapra',propertyId:id,createdAt:at});
        const receipt={credits:s.credits,charged:1,slot:{...slot,expired:false,isFree:false}};
        s.photoRenewalReceipts.push({ownerId:s.userId,requestId,propertyId:id,slotId,receipt});
        return {...receipt,property:photoVisibleEntity(property,s.users,undefined,s.userId)};
      },latestReceiptState());
    },
    reportAccount(entityKind,entityId,reason) {
      if(!['property','search'].includes(entityKind))throw new Error('Érvénytelen profiltípus.');
      reason=normalizeReportReason(reason);
      return transact(s=>{
        const entity=(entityKind==='property'?s.properties:s.searches).find(item=>item.id===entityId&&!item.archived);
        if(!entity)throw new Error('A jelenteni kívánt profil nem érhető el.');
        if(entity.ownerId===s.userId)throw new Error('A saját profilodat nem jelentheted.');
        const owner=s.users.find(user=>user.id===entity.ownerId);
        if(!owner)throw new Error('A jelenteni kívánt fiók nem található.');
        if(reason==='suspected_agent'&&normalizeAccountType(owner.accountType)!=='private')throw new Error('Csak magánszemélyként megjelölt fiókot jelenthetsz emiatt.');
        const previous=s.reports.find(report=>report.reporterId===s.userId&&report.entityKind===entityKind&&report.entityId===entityId&&report.reason===reason);
        if(previous)return {id:previous.id,reported:true,reportedOwnerId:owner.id,alreadyReported:true};
        const report={id:uid('report'),reporterId:s.userId,reportedUserId:owner.id,entityKind,entityId,reason,createdAt:now()};
        s.reports.push(report);
        return {id:report.id,reported:true,reportedOwnerId:owner.id,alreadyReported:false};
      });
    },
    reportListing(kind,key,reason) {
      if(!['property','search'].includes(kind)||typeof key!=='string'||!new RegExp('^'+kind+'-[a-f0-9]{64}$').test(key))throw new Error('Érvénytelen jelentési hirdetés.');
      const entity=(kind==='property'?state.properties:state.searches).find(item=>!item.archived&&demoSourceKey(kind,item.id)===key);
      if(!entity)throw new Error('A jelenteni kívánt profil nem érhető el.');
      return this.reportAccount(kind,entity.id,reason);
    },
    deleteEntity(kind,id) {
      return transact(s=>{const entity=own(s,kind,id);if(!entity)throw new Error('A profil nem található.');rejectPauseRequests(s,kind,id,now());entity.archived=true;if(s.active.kind===kind&&s.active.id===id){const next=s.searches.find(e=>e.ownerId===s.userId&&!e.archived)||s.properties.find(e=>e.ownerId===s.userId&&!e.archived);s.active=next?{kind:s.searches.includes(next)?'search':'property',id:next.id}:{kind:'search',id:null};}return true;},latestReceiptState());
    },
    updateProfile(data) {
      return transact(s=>{const user=s.users.find(u=>u.id===s.userId),structured=Object.hasOwn(data,'firstName')||Object.hasOwn(data,'lastName');const names=normalizeUserNames(structured?{firstName:user.firstName,lastName:user.lastName,...data}:Object.hasOwn(data,'name')?{name:data.name}:user,{strict:true}),name=userDisplayName(names),email=String(data.email??user.email).trim(),phone=normalizeHungarianPhone(data.phone??user.phone);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('Érvényes e-mail-címet adj meg.');Object.assign(user,{...names,email,phone,avatar:name.split(/\s+/).map(n=>n[0]).slice(0,2).join('').toUpperCase()});delete user.name;delete user.displayName;return userProfile(user);});
    },
    buyDemoCredits(amount) {
      amount=Number(amount);if(!Number.isInteger(amount)||amount<1||amount>10000)throw new Error('Érvénytelen kreditmennyiség.');
      const receipt=transact(s=>{s.credits+=amount;const entry={id:uid('credit'),userId:s.userId,amount,type:'demo_topup',description:'Demófeltöltés – fizetés nem történt',createdAt:now()};s.ledger.unshift(entry);return {credits:s.credits,demo:true,entry};});const notification=state.notifications.find(item=>item.userId===state.userId&&item.eventKey==='credit_added:'+receipt.entry.id);return {...receipt,notification:notification?clone(publicNotification(notification)):null};
    },
    matches({activeOnly=false,messageMode='full',matchId,signal}={}) {
      if(signal?.aborted){const error=new Error('Az elavult adatlekérést megszakítottuk.');error.code='API_READ_CANCELLED';throw error;}
      if(!['none','latest','full'].includes(messageMode))throw new Error('Érvénytelen beszélgetés-lekérdezés.');
      if(matchId!=null&&(typeof matchId!=='string'||!matchId.trim()||matchId.length>200||/[\u0000-\u001f\u007f]/.test(matchId)))throw new Error('Érvénytelen beszélgetésazonosító.');
      processRefunds();return state.matches.filter(record=>(matchId==null||record.id===matchId)&&(!activeOnly||['property','search'].includes(state.active?.kind)&&!!state.active.id&&(state.active.kind==='property'?record.propertyId:record.searchId)===state.active.id)).map(m=>getMatch(state,m,{messageMode})).filter(Boolean).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
    },
    matchesPage(options={}){
      if(options.signal?.aborted){const error=new Error('Az elavult adatlekérést megszakítottuk.');error.code='API_READ_CANCELLED';throw error;}
      const {limit}=normalizeListingProfilePagination(options);processRefunds();const active=own(state,state.active?.kind,state.active?.id);
      if(!active||active.archived)return {active:null,items:[],total:0,hasMore:false,nextCursor:null,snapshotAt:now()};
      const snapshot=demoPageSnapshot(options,'matches',state.userId,state.active,now()),items=this.matches({activeOnly:true,messageMode:'none',signal:options.signal}).filter(item=>storedInstant(item.createdAt)<=storedInstant(snapshot.snapshotAt)).sort(createdOrder),remaining=snapshot.last?items.filter(item=>createdOrder(item,{createdAt:snapshot.last.lastAt,id:snapshot.last.lastId})>0):items,selected=remaining.slice(0,limit),hasMore=remaining.length>selected.length,last=selected.at(-1);
      return {active:{...state.active},items:selected,total:items.length,hasMore,nextCursor:hasMore&&last?pageCursor('matches',state.userId,state.active,snapshot.snapshotAt,{lastAt:last.createdAt,lastId:last.id}):null,snapshotAt:snapshot.snapshotAt};
    },
    getMatchesPage(options={}){return this.matchesPage(options);},
    sendMessage(matchId,text) {
      text=String(text||'').trim();if(!text||text.length>4000)throw new Error('Az üzenet 1–4000 karakter hosszú lehet.');
      return transact(s=>{const record=s.matches.find(m=>m.id===matchId);if(!record||!getMatch(s,record))throw new Error('Csak kölcsönös találat után küldhetsz üzenetet.');const message={id:uid('message'),senderId:s.userId,text,createdAt:now(),readAt:null};record.messages.push(message);return message;});
    },
    markRead(matchId,messageIds,{signal}={}){
      if(signal?.aborted){const error=new Error('Az elavult adatlekérést megszakítottuk.');error.code='API_READ_CANCELLED';throw error;}
      if(!Array.isArray(messageIds)||messageIds.length>500||messageIds.some(id=>typeof id!=='string'||!id.trim()))throw new Error('Legfeljebb 500 megjelenített üzenetet jelölhetsz olvasottnak.');
      const ids=new Set(messageIds);
      return transact(s=>{const record=s.matches.find(m=>m.id===matchId);if(!record||!getMatch(s,record))throw new Error('A találat nem érhető el.');const at=now();for(const message of record.messages)if(ids.has(message.id)&&message.senderId!==s.userId&&!message.readAt)message.readAt=at;return {matchId,unread:record.messages.filter(message=>message.senderId!==s.userId&&!message.readAt).length};},latestReceiptState());
    },
    markMatchesSeen(matchIds,{signal}={}) {
      if(signal?.aborted){const error=new Error('Az elavult adatlekérést megszakítottuk.');error.code='API_READ_CANCELLED';throw error;}
      if(!Array.isArray(matchIds)||matchIds.length>500||matchIds.some(id=>typeof id!=='string'||!id.trim()))throw new Error('Legfeljebb 500 megjelenített párosítást jelölhetsz megtekintettnek.');
      const ids=new Set(matchIds);
      return transact(s=>{const items=[],at=now();for(const record of s.matches){if(!ids.has(record.id)||!getMatch(s,record))continue;const property=s.properties.find(item=>item.id===record.propertyId),field=property.ownerId===s.userId?'propertySeenAt':'searchSeenAt';record[field] ||= at;items.push({id:record.id,seenAt:record[field]});}return {items};},latestReceiptState());
    },
    reset(){const next=migrateLocations(seed(now));try{storage?.setItem(STORAGE_KEY,JSON.stringify(next));}catch{throw new Error('A demó nem állítható vissza.');}state=next;return this.getState();}
  };
}
export const model=createModel();
