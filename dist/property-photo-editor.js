import {loadPropertyPhotoDraft,savePropertyPhotoDraft,clearPropertyPhotoDraft,normalizeProcessedPropertyPhoto,PROPERTY_PHOTO_MAX_DRAFT_BYTES,propertyPhotoDraftStorageDiagnostic} from './property-photo-drafts.js';
import {processPropertyPhoto,releasePropertyPhotoProcessor} from './property-photo-processing.js';
import {validatePropertyPhotoFile} from './property-photo-input.js';
export {MAX_PROPERTY_PHOTO_BYTES,MAX_PROPERTY_PHOTO_PIXELS,MAX_PROPERTY_PHOTO_EDGE,validatePropertyPhotoFile,inspectPropertyPhoto} from './property-photo-input.js';
import {DEFAULT_PHOTO_CAPACITY,MAX_PAID_PROPERTY_PHOTOS,MAX_PROPERTY_PHOTOS as PHOTO_LIMIT,normalizePhotoCapacity,photoCapacityCost} from './property-photo-policy.js';
import {formatCreditPrice} from './credit-pricing.js';
import {propertyPhotoThumbnail} from './property-photo-gallery.js';

export const MAX_PROPERTY_PHOTOS=PHOTO_LIMIT;
const cancelled=()=>error('A fényképszerkesztő munkamenete megváltozott. Nyisd meg újra a hirdetést.','PHOTO_EDITOR_STALE');
const owner=value=>typeof value==='string'&&value.trim()?value.trim():null;
const safeUrl=value=>typeof value==='string'&&/^(https?:\/\/|\/(?!\/))/i.test(value)?value:null;
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function uuid(){if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();throw error('A böngésző nem támogatja a biztonságos fényképfeltöltést.','PHOTO_UUID_UNAVAILABLE');}
function capacity(value){return normalizePhotoCapacity(value??DEFAULT_PHOTO_CAPACITY);}
const date=value=>Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
const expired=(slot,now)=>slot?.expired===true||!!slot?.expiresAt&&Date.parse(slot.expiresAt)<=now;
const normalizeSlots=value=>Array.isArray(value)?value.filter(slot=>slot&&typeof slot.id==='string'&&date(slot.expiresAt)).map(slot=>({id:slot.id,url:safeUrl(slot.url),expiresAt:date(slot.expiresAt),expired:slot.expired===true,isFree:false})):null;
function uploadFailure(reason,detail){
 if(!detail||['PHOTO_EDITOR_STALE','API_READ_CANCELLED'].includes(reason?.code))return reason;
 const name=String(detail.name||'Fénykép').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,255);
 const propertyPhotoUpload={completed:detail.completed,total:detail.total,current:detail.current,name};
 const kept=detail.completed?`Az eddig feltöltött ${detail.completed} kép megmaradt; újrapróbáláskor csak a hiányzó képeket töltjük fel.`:'A kiválasztott képek megmaradtak; újra megpróbálhatod a feltöltést.';
 const message=`A(z) ${detail.current}. kép (${name}) feltöltése nem sikerült. ${reason?.message||'Próbáld újra.'} ${kept}`;
 return Object.assign(new Error(message,{cause:reason}),reason,{message,propertyPhotoUpload});
}


export function propertyPhotoCapacityPlan(count,currentCapacity=10,requestedCapacity=currentCapacity){
 if(!Number.isInteger(count)||count<0||count>MAX_PROPERTY_PHOTOS)throw error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fényképet választhatsz.`, 'PHOTO_LIMIT');
 const current=capacity(currentCapacity);
 if(!Number.isInteger(requestedCapacity)||requestedCapacity<10||requestedCapacity>MAX_PROPERTY_PHOTOS)throw error(`A fényképhelyek száma 10 és ${MAX_PROPERTY_PHOTOS} között lehet.`, 'PHOTO_CAPACITY_INVALID');
 const desired=Math.max(count,current,requestedCapacity);
 return {count,currentCapacity:current,photoCapacity:desired,cost:photoCapacityCost(current,desired)};
}

const error=(message,code)=>Object.assign(new Error(message),{code});
const propertyPhotoUploadConcurrency=2;
const propertyPhotoSelectionRetryByteLimit=Math.min(PROPERTY_PHOTO_MAX_DRAFT_BYTES,64*1024*1024);
const selectionFenceCodes=new Set(['PHOTO_DRAFT_CONFLICT','PHOTO_DRAFT_OWNER_MISMATCH','PHOTO_EDITOR_STALE','API_READ_CANCELLED']);

function confirmedActivePhotoRights(value,at=Date.now()){
 if(!value||!Number.isInteger(value.photoCapacity)||value.photoCapacity<10||value.photoCapacity>MAX_PROPERTY_PHOTOS||!Array.isArray(value.photoSlots))throw error('A fényképhelyeket még nem aktiváltuk. Fejezd be a fizetést, majd próbáld újra.','PHOTO_PAYMENT_REQUIRED');
 const slots=normalizeSlots(value.photoSlots),ids=new Set();
 if(slots.length!==value.photoSlots.length||slots.some(slot=>{if(ids.has(slot.id))return true;ids.add(slot.id);return false;})||10+slots.filter(slot=>!expired(slot,at)).length!==value.photoCapacity)throw error('A fényképhelyek szerveroldali visszaigazolása érvénytelen. Próbáld újra.','PHOTO_PAYMENT_REQUIRED');
 return{photoCapacity:value.photoCapacity,photoSlots:slots};
}
/** Prepared photos and immutable upload receipts stay local until the property acknowledges its save. */
export function createPropertyPhotoSession({scopeId,images=[],photoCapacity=10,basePhotoCapacity=10,photoSlots:initialSlots=null,ownerKey=null,allowOwnerChange=false,propertyId=null,upload,cancelUpload,onRenew,onProgress=()=>{},onChange=()=>{},onError=()=>{},isCurrent=()=>true,signal,now=Date.now,store={load:loadPropertyPhotoDraft,save:savePropertyPhotoDraft,clear:clearPropertyPhotoDraft},process=processPropertyPhoto,objectUrls=globalThis.URL}={}){
 if(typeof scopeId!=='string'||!scopeId.trim())throw error('A fényképekhez hiányzik a piszkozat azonosítója.','PHOTO_SCOPE_REQUIRED');
 let currentOwner=owner(ownerKey),disposed=false,invalidated=false,preparing=false,renewing=false,selectionCount=0,selectionProgress=null,selectionNotice=null,selectionFailures=[],selectionFailurePaid=false,mutationFenceError=null,revision=0,preparedRevision=null,photos=[],consented=null,consentedCredits=null,chain=Promise.resolve(),pendingController=null,lastMutationError=null,paidCapacity=capacity(basePhotoCapacity),slots=normalizeSlots(initialSlots),progress=null;
 let authoritativeSlots=Array.isArray(initialSlots);const boundUrls=new Set(images.map(item=>typeof item==='string'?item:item?.url));const viewUrls=new Map();let viewChanged=()=>{};
 if(authoritativeSlots){const verified=confirmedActivePhotoRights({photoCapacity:10+normalizeSlots(initialSlots).filter(slot=>!expired(slot,now())).length,photoSlots:initialSlots},now());paidCapacity=verified.photoCapacity;slots=verified.photoSlots;}else{paidCapacity=10;slots=null;}
 const current=()=>!disposed&&!invalidated&&!signal?.aborted&&isCurrent();
 const assertCurrent=()=>{if(mutationFenceError)throw mutationFenceError;if(!current())throw cancelled();};
 const attachSlot=photo=>{
  if(!slots)return photo;
  const slot=slots.find(item=>item.url&&item.url===photo.url);
  if(slot)return {...photo,slotId:slot.id,expiresAt:slot.expiresAt,expired:expired(slot,now())};
  // New uploads are not yet bound. Existing unbound URLs are the ten free images.
  const {slotId,expiresAt,expired:wasExpired,...free}=photo;return free;
 };
 const plan=(entries=photos)=>{
  if(entries.length>MAX_PROPERTY_PHOTOS)throw error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fényképet választhatsz.`,'PHOTO_LIMIT');
  const at=now(),used=new Set();
  let activePaidPhotos=0,nonpaid=0,activePaidSlots=0,emptyPaid=0,retainedExpired=0;
  for(const photo of entries){
   if(!photo.slotId){nonpaid++;continue;}
   used.add(photo.slotId);
   if(!expired(photo,at))activePaidPhotos++;
  }
  if(slots){
   for(const slot of slots){
    if(expired(slot,at)){if(slot.url&&used.has(slot.id))retainedExpired++;continue;}
    activePaidSlots++;
    if(!used.has(slot.id))emptyPaid++;
   }
  }else activePaidSlots=emptyPaid=Math.max(0,paidCapacity-10);
  const currentCapacity=10+activePaidSlots;
  const cost=Math.max(0,nonpaid-10-emptyPaid),photoCapacity=currentCapacity+cost;
  const purchasedCount=activePaidSlots+retainedExpired+cost;
  if(purchasedCount>MAX_PAID_PROPERTY_PHOTOS||photoCapacity>MAX_PROPERTY_PHOTOS)throw error('Legfeljebb 100 fizetett fényképhelyed lehet.','PHOTO_LIMIT');
  return {count:entries.length,currentCapacity,photoCapacity,cost,paidCount:purchasedCount,availableSlots:Math.max(0,currentCapacity-nonpaid-activePaidPhotos),remainingPaid:Math.max(0,MAX_PAID_PROPERTY_PHOTOS-purchasedCount)};
 };
 // Editor cards must not keep gallery-sized decoded surfaces alive.
 const urlFor=photo=>{if(photo.file){if(!viewUrls.has(photo.id))viewUrls.set(photo.id,objectUrls.createObjectURL(photo.processed?.variants.find(variant=>variant.name==='thumb.webp')?.file||photo.file));return viewUrls.get(photo.id);}return propertyPhotoThumbnail(photo.thumbnailUrl||photo.url)||photo.thumbnailUrl||photo.url||'';};
 // Authentication and upload-only sessions need the manifest, never preview URLs.
 const serialize=()=>{const {photoCapacity,cost}=plan();return {images:photos.map(photo=>photo.url).filter(Boolean),photoCapacity,photoPurchaseCredits:cost};};
 const releaseRemoved=()=>{const ids=new Set(photos.map(photo=>photo.id));for(const [id,url] of viewUrls)if(!ids.has(id)){objectUrls.revokeObjectURL(url);viewUrls.delete(id);}};
 const publish=()=>{if(current()){releaseRemoved();onChange(serialize());viewChanged();}};
 const report=reason=>{if(current()){onError(reason.message||'A fényképek mentése nem sikerült.',reason);viewChanged(reason);}return reason;};
 const progressTo=value=>{progress=value;if(current()){onProgress(value);viewChanged();}};
 const selectionTo=value=>{selectionProgress=value;if(current()){onProgress({...value,phase:value.phase==='queued'?'preparing':value.phase==='saving'?'selection-saving':value.phase==='error'?'selection-error':value.phase});viewChanged();}};
 const ready=(async()=>{
  const saved=await store.load(scopeId,{ownerKey:currentOwner,allowOwnerChange});assertCurrent();
  if(saved){revision=saved.revision;photos=saved.photos;consented=saved.consentedCapacity??null;consentedCredits=saved.consentedCredits??null;}
  else photos=images.map(value=>{const item=typeof value==='string'?{url:value}:value,url=safeUrl(item?.url);if(!url)throw error('Egy korábbi fénykép címe nem használható.','PHOTO_URL_INVALID');return {id:uuid(),file:null,name:'Fénykép',url,thumbnailUrl:safeUrl(item.thumbnailUrl)||url,previewUrl:safeUrl(item.previewUrl)||url};});
  if(authoritativeSlots){const authoritativeUrls=new Set(images.map(item=>typeof item==='string'?item:item?.url));photos=photos.filter(photo=>!photo.slotId||slots.some(slot=>slot.id===photo.slotId)||authoritativeUrls.has(photo.url));}
  if(!authoritativeSlots)photos=photos.map(photo=>{const{slotId,expiresAt,expired:wasExpired,renewalRequestId,...local}=photo;return local;});
  photos=photos.map(attachSlot);const initial=serialize();viewChanged();return initial;
 })();
 ready.catch(report);
 const persist=async(next,approval=consented,approvedCredits=consentedCredits,{notify=true}={})=>{
  assertCurrent();const nextPlan=plan(next),authorized=Number.isInteger(approval)&&approval>=10&&Number.isSafeInteger(approvedCredits)&&approvedCredits>=nextPlan.cost,consentedCapacity=authorized?nextPlan.photoCapacity:null,creditApproval=authorized?nextPlan.cost:null;
  let saved;try{saved=await store.save(scopeId,{ownerKey:currentOwner,photos:next,photoSlots:slots,photoCapacity:nextPlan.photoCapacity,basePhotoCapacity:nextPlan.currentCapacity,consentedCapacity,consentedCredits:creditApproval,revision});}catch(reason){if(selectionFenceCodes.has(reason?.code))mutationFenceError=reason;throw reason;}assertCurrent();
  revision=saved.revision;photos=saved.photos;consented=consentedCapacity;consentedCredits=creditApproval;if(notify)publish();
 };
 const change=(fn,{barrier=true,photoSelection=false}={})=>{const action=chain.then(async()=>{await ready;assertCurrent();if(preparing||renewing)throw error('Várd meg a fényképek módosítását.','PHOTO_UPLOAD_BUSY');const result=await fn();if(barrier)lastMutationError=null;return result;});chain=action.catch(()=>{});return action.catch(reason=>{if(photoSelection)reason.photoSelection=true;if(selectionFenceCodes.has(reason?.code))mutationFenceError??=reason;if(barrier){if(!reason.recoverablePhotoSelection)lastMutationError=reason;else if(reason.propertyPhotoSelection?.completed>0)lastMutationError=null;}throw report(reason);});};
 const add=(files,{paid=false,retry=false}={})=>{
  // FileList is live. Keep only this selection's entries, then release each raw
  // source as soon as its immutable processed variants exist.
  const selected=retry?[...files]:[...files].map((file,index)=>({file,name:String(file?.name||'Fénykép').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,255),index:index+1,id:null,processed:null}));
  if(!selected.length)return Promise.resolve();
  selectionCount++;if(selectionCount===1){selectionNotice=null;selectionTo({phase:'queued',completed:0,total:selected.length,current:0,name:'',percent:0});}
  const operation=change(async()=>{
   const before=plan(),eligible=selected.filter(entry=>!entry.id||!photos.some(photo=>photo.id===entry.id)),accepted=paid||retry?eligible:eligible.slice(0,before.availableSlots),total=accepted.length;
   selectionFailures=retry?selectionFailures.filter(({detail})=>!detail.retryable):[];selectionFailurePaid=paid;const unavailable=selectionFailures.length;
   if(total<eligible.length){selectionNotice={message:total?`A kiválasztott ${eligible.length} képből az első ${total} képet adjuk hozzá. A további ${eligible.length-total} kép kimaradt.`:'Már nincs szabad képhely. További képet a fizetett feltöltéssel adhatsz hozzá.',accepted:total,skipped:eligible.length-total};if(current())viewChanged();}
   if(!total)return;
   if(!retry&&photos.length+total>MAX_PROPERTY_PHOTOS)throw Object.assign(error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fényképet választhatsz.`,'PHOTO_LIMIT'),{recoverablePhotoSelection:true});
   for(const entry of accepted)entry.id??=uuid();
   // Keep one ID list for retry order. Successful first attempts always append.
   const selectionOrder=retry?accepted[0].selectionOrder:accepted.map(item=>item.id);
   let completed=0,retryBytes=0;
   for(const [index,entry]of accepted.entries()){
    assertCurrent();let stage='processing';
    selectionTo({phase:'processing',completed,total,current:index+1,name:entry.name,percent:Math.round(completed/total*100)});
    try{
     if(!entry.processed){
      validatePropertyPhotoFile(entry.file);const controller=new AbortController();pendingController=controller;const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});
      try{entry.processed=normalizeProcessedPropertyPhoto(await process(entry.file,{signal:controller.signal,onProgress:progress=>selectionTo({...selectionProgress,stage:progress})}));assertCurrent();}
      finally{signal?.removeEventListener('abort',abort);if(pendingController===controller)pendingController=null;}
      entry.file=entry.processed.variants.find(variant=>variant.name==='gallery.webp').file;
     }
     const photo={id:entry.id,file:entry.file,name:entry.name,type:entry.file.type,size:entry.file.size,width:entry.processed.width,height:entry.processed.height,processed:entry.processed},next=[...photos];
     let at=next.length;
     if(retry){
      const positions=new Map(next.map((item,position)=>[item.id,position]));
      // index is the one-based position in the original selection, even on a second retry.
      for(let i=entry.index;i<selectionOrder.length;i++){
       const position=positions.get(selectionOrder[i]);
       if(position!==undefined){at=position;break;}
      }
     }
     next.splice(at,0,photo);
     const nextPlan=plan(next),approvedBudget=before.cost+(paid?completed+1:0);
     if(nextPlan.cost>approvedBudget)throw error('A képhelyek díja időközben megváltozott. Válaszd ki újra a fizetett képeket.','PHOTO_CAPACITY_CONSENT_REQUIRED');
     stage='saving';selectionTo({phase:'saving',completed,total,current:index+1,name:entry.name,percent:Math.round(completed/total*100)});
     if(paid)await persist(next,nextPlan.photoCapacity,nextPlan.cost);else await persist(next);
     completed++;entry.file=null;entry.processed=null;
    }catch(reason){
     if(!current()||selectionFenceCodes.has(reason?.code)||stage==='processing'&&reason?.name==='AbortError'||reason?.code==='PHOTO_PROCESS_CANCELLED')throw reason;
     const code=typeof reason?.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(reason.code)?reason.code:stage==='saving'?'PHOTO_DRAFT_STORAGE':'PHOTO_PROCESSING_FAILED';
     const message=code==='PHOTO_DRAFT_QUOTA'?'Nincs elég szabad tárhely ehhez a képhez. Törölj néhány képet vagy próbáld újra.':code==='PHOTO_CAPACITY_CONSENT_REQUIRED'?'A képhelyek díja megváltozott. Válaszd ki újra a fizetett képet.':stage==='saving'?'A képet nem sikerült megőrizni a böngészőben. Próbáld újra.':code==='PHOTO_TYPE_INVALID'?'JPEG, PNG vagy WebP fényképet válassz.':code==='PHOTO_EMPTY'?'Az üres fájl nem adható hozzá.':'A képet nem sikerült előkészíteni. Próbáld újra vagy válassz másik képet.';
     const bytes=entry.processed?entry.processed.variants.reduce((sum,variant)=>sum+variant.bytes,0):entry.file?.size||0,retryable=!!entry.file&&retryBytes+bytes<=propertyPhotoSelectionRetryByteLimit;
     if(retryable){retryBytes+=bytes;entry.selectionOrder=selectionOrder;}else{entry.file=null;entry.processed=null;}
     selectionFailures.push({entry,detail:{index:entry.index,name:entry.name,stage,code,message,retryable,...(stage==='saving'?propertyPhotoDraftStorageDiagnostic(reason):{})}});
    }
    selectionTo({phase:'processing',completed,total,current:index+1,name:entry.name,percent:Math.round(completed/total*100)});
   }
   if(selectionFailures.length){
    const failures=selectionFailures.map(({detail})=>({...detail})),message=`${completed} képet hozzáadtunk, ${failures.length} kép kimaradt. A már hozzáadott képek megmaradtak.`;
    throw Object.assign(error(message,'PHOTO_SELECTION_PARTIAL'),{recoverablePhotoSelection:true,propertyPhotoSelection:{completed,total:total+unavailable,failed:failures.length,failures}});
   }
  },{photoSelection:true}).catch(reason=>{selectionTo({...selectionProgress,phase:'error'});throw reason;}).finally(()=>{
   const retained=new Set(selectionFailures.map(({entry})=>entry));for(const entry of selected)if(!retained.has(entry)){entry.file=null;entry.processed=null;}
   // The coordinator releases its single worker after 30 seconds idle, so
   // another picker batch or retry can reuse the existing WASM engine.
   // Retired or aborted sessions still release that idle heap immediately.
   if(!current())releasePropertyPhotoProcessor();selectionCount--;if(!selectionCount){const failed=selectionProgress?.phase==='error';if(!failed)selectionProgress=null;if(current())onProgress({phase:failed?'selection-error':'selection-done',completed:0,total:0});}if(current())viewChanged();
  });
  chain=operation.catch(()=>{});return operation;
 };
 const moveTo=(id,index)=>change(async()=>{const from=photos.findIndex(photo=>photo.id===id);if(!Number.isInteger(index)||from<0||index<0||index>=photos.length||from===index)return;const next=[...photos],[photo]=next.splice(from,1);next.splice(index,0,photo);await persist(next);});
 const api={
  ready,getImages:()=>photos.map(photo=>photo.file?urlFor(photo):photo.url),getStoredImages:()=>photos.map(photo=>photo.url).filter(Boolean),serialize,getPhotoCapacity:()=>plan().photoCapacity,getRevision:()=>revision,
  getPlan:()=>{
   const value=plan(),confirmed=value.cost===0||consented===value.photoCapacity&&consentedCredits===value.cost;
   return {...value,consented:confirmed,confirmed};
  },
  getPhotos:(start=0)=>{
   const cards=[];let free=0;
   for(let index=0;index<photos.length;index++){
    const photo=photos[index],isPaid=!!photo.slotId||free++>=10;
    if(index<start)continue;
    cards.push({id:photo.id,name:photo.name||'Fénykép',src:urlFor(photo),index,local:!!photo.file,uploaded:!!photo.file&&!!photo.url&&photo.uploadedOwnerKey===currentOwner,slotId:photo.slotId??null,expiresAt:photo.expiresAt??null,expired:!!photo.slotId&&expired(photo,now()),isPaid});
   }
   return cards;
  },
  getProgress:()=>progress,getSelectionProgress:()=>selectionProgress?{...selectionProgress}:null,getSelectionNotice:()=>selectionNotice?{...selectionNotice}:null,getSelectionErrors:()=>selectionFailures.map(({detail})=>({...detail})),retrySelectionFailures:()=>add(selectionFailures.filter(({detail})=>detail.retryable).map(({entry})=>entry),{paid:selectionFailurePaid,retry:true}),isSelecting:()=>selectionCount>0,isPreparing:()=>preparing||renewing||selectionCount>0,addFiles:files=>add(files),addPaidFiles:files=>add(files,{paid:true}),moveTo,
  remove:id=>change(async()=>{const photo=photos.find(photo=>photo.id===id);if(!photo)return;
   if(photo.reservation&&!boundUrls.has(photo.url)){
    if(typeof cancelUpload!=='function')throw error('A fénykép eltávolítása most nem sikerült. Próbáld újra.','PHOTO_UPLOAD_CANCEL_REQUIRED');
    // Record removal intent first: a lost local deletion acknowledgement must
    // never replay an explicitly canceled server reservation.
    await persist(photos.map(item=>item.id===id?{...item,cancelPending:true}:item));
    await cancelUpload(photo.reservation.id,{propertyId:photo.reservation.propertyId,requestId:photo.id});assertCurrent();
   }
   await persist(photos.filter(photo=>photo.id!==id));}),
  move:(id,direction)=>{const from=photos.findIndex(photo=>photo.id===id);return [-1,1].includes(direction)?moveTo(id,from+direction):Promise.resolve();},
  // Retained for old saved drafts; there is no separate place-purchase control.
  setPhotoCapacity:()=>change(()=>persist(photos)),
  confirmCapacity:value=>change(()=>persist(photos,value===true?plan().photoCapacity:null,value===true?plan().cost:null)),
  async flush(){await chain;await ready;assertCurrent();if(lastMutationError)throw lastMutationError;},
  async validateForSave(){await api.flush();const desired=plan();if(desired.cost>0&&(consented!==desired.photoCapacity||consentedCredits!==desired.cost))throw report(error(`A fizetett képekhez ${desired.cost} kredit (${formatCreditPrice(desired.cost)}) szükséges. Válaszd ki újra a fizetett képeket.`,'PHOTO_CAPACITY_CONSENT_REQUIRED'));return api.getPlan();},
  setActivePhotoRights:property=>change(async()=>{
   if(!currentOwner||property?.ownerId!==currentOwner||typeof property.id!=='string'||!property.id)throw error('A fényképhelyek másik fiókhoz tartoznak.','PHOTO_PAYMENT_REQUIRED');
   const verified=confirmedActivePhotoRights(property,now());if(Array.isArray(property.images)){boundUrls.clear();for(const url of property.images)boundUrls.add(url);}slots=verified.photoSlots;paidCapacity=verified.photoCapacity;authoritativeSlots=true;await persist(photos.map(attachSlot));return api.getPlan();
  }),
  async setOwnerKey(value){const next=owner(value);if(currentOwner&&next!==currentOwner){invalidated=true;pendingController?.abort();throw cancelled();}return change(async()=>{if(next===currentOwner)return;currentOwner=next;await persist(photos);return serialize();});},
  renew:id=>change(async()=>{
   const photo=photos.find(item=>item.id===id),slot=slots?.find(item=>item.id===photo?.slotId);
   if(!photo||!slot||!expired(slot,now())||typeof onRenew!=='function')return;
   if(!photo.renewalRequestId){await persist(photos.map(item=>item.id===id?{...item,renewalRequestId:uuid()}:item));}
   const requestId=photos.find(item=>item.id===id).renewalRequestId;renewing=true;pendingController=new AbortController();viewChanged();
   try{const receipt=await onRenew(slot.id,{requestId,signal:pendingController.signal});assertCurrent();if(!receipt)return;const property=receipt.property??receipt;
    if(!Array.isArray(property.photoSlots))throw error('A fénykép újravásárlása nem adott használható visszaigazolást. Próbáld újra.','PHOTO_RENEW_INVALID');
    slots=normalizeSlots(property.photoSlots);const next=photos.map(item=>{const {renewalRequestId,...kept}=item;return attachSlot(kept);});await persist(next);
   }finally{renewing=false;pendingController=null;if(current())viewChanged();}
  },{barrier:false}),
  prepareForSave({propertyId:targetPropertyId=propertyId}={}){const operation=chain.then(async()=>{
   await ready;assertCurrent();if(lastMutationError)throw lastMutationError;const desired=plan();if(desired.cost>0&&(consented!==desired.photoCapacity||consentedCredits!==desired.cost))throw report(error(`A fizetett képekhez ${desired.cost} kredit (${formatCreditPrice(desired.cost)}) szükséges. Válaszd ki újra a fizetett képeket.`,'PHOTO_CAPACITY_CONSENT_REQUIRED'));
   if(photos.some(photo=>photo.file)&&(!currentOwner||typeof upload!=='function'))throw report(error('A fényképek feltöltéséhez jelentkezz be. A kiválasztott képeket megőriztük.','PHOTO_AUTH_REQUIRED'));
   if(!authoritativeSlots||desired.cost>0)throw report(error('A fényképhelyeket még nem aktiváltuk. Fejezd be a fizetést, majd próbáld újra.','PHOTO_PAYMENT_REQUIRED'));
   if(photos.some(photo=>photo.cancelPending))throw report(error('Egy fénykép eltávolítása még nem fejeződött be. Távolítsd el újra, majd folytasd a mentést.','PHOTO_UPLOAD_CANCEL_PENDING'));
   if(photos.some(photo=>photo.file)&&(typeof targetPropertyId!=='string'||!targetPropertyId.trim()||targetPropertyId.length>200))throw report(error('A fényképekhez hiányzik a létrehozott ingatlan azonosítója. Próbáld újra.','PHOTO_PROPERTY_REQUIRED'));
   preparing=true;pendingController=new AbortController();const abort=()=>pendingController?.abort();signal?.addEventListener('abort',abort,{once:true});
   const capturedOwner=currentOwner,selected=photos.filter(photo=>photo.file).map((photo,index)=>({photo,current:index+1})),total=selected.length;
   const uploadedForOwner=photo=>!!photo.file&&!!photo.url&&photo.uploadedOwnerKey===capturedOwner&&(!photo.uploadContext||photo.uploadContext.propertyId===targetPropertyId);
   const pending=selected.filter(entry=>!uploadedForOwner(entry.photo)),activeUploads=new Map();
   let completed=photos.filter(uploadedForOwner).length,cursor=0,firstFailure=null,receiptChain=Promise.resolve();
   const assertUploadCurrent=()=>{assertCurrent();if(currentOwner!==capturedOwner)throw cancelled();};
   const rememberFailure=(reason,detail)=>{firstFailure??={reason,detail};};
   const uploadProgress=preferred=>{
    completed=photos.filter(uploadedForOwner).length;
    const retrying=[...activeUploads.values()].find(detail=>detail.retryAttempt);
    const detail=firstFailure?.detail||(preferred?.retryAttempt?preferred:null)||retrying||preferred||activeUploads.values().next().value||(pending[cursor]?{current:pending[cursor].current,name:pending[cursor].photo.name}:null);
    progressTo({completed,total,current:detail?.current??Math.min(completed+1,total),name:detail?.name||'',percent:total?Math.round(completed/total*100):100,active:activeUploads.size,phase:'uploading',...(detail?.retryAttempt?{retryAttempt:detail.retryAttempt,retryLimit:detail.retryLimit}:{})});
   };
   const keepLocal=(entry,value)=>{
    const saving=receiptChain.then(async()=>{assertUploadCurrent();if(!photos.some(photo=>photo.id===entry.photo.id&&photo.file))throw cancelled();await persist(photos.map(photo=>photo.id===entry.photo.id?{...photo,...value}:photo),consented,consentedCredits,{notify:false});});receiptChain=saving.catch(()=>{});return saving;
   };
   const keepReceipt=(entry,uploaded,url)=>{
    // IndexedDB revisions and parent change notifications commit in one order,
    // even when a later network upload finishes before an earlier one. Always
    // merge into the latest acknowledged array, preserving the selected order.
    const saving=receiptChain.then(async()=>{
     assertUploadCurrent();
     if(!photos.some(photo=>photo.id===entry.photo.id&&photo.file))throw cancelled();
     await persist(photos.map(photo=>photo.id===entry.photo.id?{...photo,url,thumbnailUrl:safeUrl(uploaded.thumbnailUrl)||url,previewUrl:safeUrl(uploaded.previewUrl)||url,width:uploaded.width??photo.width,height:uploaded.height??photo.height,uploadedOwnerKey:capturedOwner}:photo));
    });
    // A failed receipt does not discard another already-started upload's
    // successful receipt. Its worker still records the first failure below.
    receiptChain=saving.catch(()=>{});return saving;
   };
   const worker=async()=>{
    while(!firstFailure){
     let entry,detail;
     try{
      assertUploadCurrent();entry=pending[cursor++];if(!entry)return;
      detail={current:entry.current,name:entry.photo.name,networkPending:true};activeUploads.set(entry.photo.id,detail);uploadProgress(detail);
      let photo=photos.find(item=>item.id===entry.photo.id);
      if(!photo.processed){const processed=normalizeProcessedPropertyPhoto(await process(photo.file,{signal:pendingController.signal}));assertUploadCurrent();await keepLocal(entry,{processed,width:processed.width,height:processed.height});photo=photos.find(item=>item.id===photo.id);}
      if(photo.uploadContext&&(photo.uploadContext.ownerKey!==capturedOwner||photo.uploadContext.propertyId!==targetPropertyId))throw error('A fénykép másik hirdetés feltöltéséhez tartozik. Válaszd ki újra.','PHOTO_PROPERTY_MISMATCH');
      if(!photo.uploadContext){await keepLocal(entry,{uploadContext:{ownerKey:capturedOwner,propertyId:targetPropertyId,retainedImages:photos.filter(item=>item.url&&(!item.file||uploadedForOwner(item)&&!item.uploadContext)).map(item=>item.url)}});photo=photos.find(item=>item.id===photo.id);}
      const onRetry=({attempt,maxAttempts}={})=>{
       if(activeUploads.get(photo.id)!==detail||!detail.networkPending||!current()||currentOwner!==capturedOwner||pendingController?.signal.aborted||!Number.isSafeInteger(attempt)||!Number.isSafeInteger(maxAttempts)||attempt<2||maxAttempts<attempt)return;
       detail.retryAttempt=attempt;detail.retryLimit=maxAttempts;uploadProgress(detail);
      };
      const uploaded=await upload({...photo.processed,name:photo.name},{propertyId:targetPropertyId,retainedImages:photo.uploadContext.retainedImages,requestId:photo.id,signal:pendingController.signal,onRetry,onReservation:reservation=>keepLocal(entry,{reservation:{id:reservation.id,propertyId:targetPropertyId,expiresAt:reservation.expiresAt}})});detail.networkPending=false;delete detail.retryAttempt;delete detail.retryLimit;assertUploadCurrent();
      const url=safeUrl(uploaded?.url);if(!url)throw error('A fényképfeltöltés nem adott használható képcímet. Próbáld újra.','PHOTO_UPLOAD_INVALID');
      await keepReceipt(entry,uploaded,url);
     }catch(reason){rememberFailure(reason,detail);}
     finally{
      if(entry)activeUploads.delete(entry.photo.id);
      try{uploadProgress();}catch(reason){rememberFailure(reason,detail);}
     }
    }
   };
   try{
    uploadProgress();
    // Continuous workers refill a freed slot immediately; there is no barrier
    // between pairs. A slot includes the durable receipt acknowledgement.
    await Promise.all(Array.from({length:Math.min(propertyPhotoUploadConcurrency,pending.length)},()=>worker()));
    await receiptChain;
    if(firstFailure)throw firstFailure.reason;
    assertUploadCurrent();preparedRevision=revision;progressTo({completed:total,total,current:total,percent:100,active:0,phase:'saving'});return {images:photos.map(photo=>photo.url),photoCapacity:desired.photoCapacity,photoPurchaseCredits:desired.cost,revision};
   }catch(reason){
    completed=photos.filter(uploadedForOwner).length;
    const detail=firstFailure?.detail,failed=detail?{completed,total,current:detail.current,name:detail.name}:null;
    progressTo({...progress,...failed,completed,active:0,phase:'error'});throw report(uploadFailure(reason,failed));
   }finally{signal?.removeEventListener('abort',abort);preparing=false;pendingController=null;releasePropertyPhotoProcessor();if(current())viewChanged();}
   });chain=operation.catch(()=>{});return operation;},
  async commit(){await chain;await ready;assertCurrent();await store.clear(scopeId,{ownerKey:currentOwner,revision:preparedRevision??revision});revision=0;preparedRevision=null;},
  onViewChange(callback){viewChanged=callback;},cleanup(){if(current()&&selectionCount>0)onProgress({phase:'selection-done',completed:0,total:0});disposed=true;pendingController?.abort();selectionFailures=[];photos=[];releasePropertyPhotoProcessor();for(const url of viewUrls.values())objectUrls.revokeObjectURL(url);viewUrls.clear();viewChanged=()=>{};},dispose(){api.cleanup();}
 };
 return api;
}

const trash='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 10v7m4-7v7"/></svg>';
const grip='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01" stroke-linecap="round"/></svg>';

/** One shared picker is used during creation and later editing. */
export async function attachPropertyPhotoEditor(container,options={}){
 if(!container?.ownerDocument)throw error('A fényképszerkesztő helye nem található.','PHOTO_CONTAINER_REQUIRED');
 const session=createPropertyPhotoSession({...options,onError:(text,reason)=>{if(!reason?.photoSelection)options.onError?.(text,reason);}}),document=container.ownerDocument,view=document.defaultView||globalThis;let alive=true,message='',messageIsSelection=false,drag=null,renderedSignature='',selectionPicker='free';
 // Native lazy loading may decode several screens of thumbnails on a phone.
 // Limit local previews to the visible rows and a short scrolling buffer.
 const previews=typeof view.IntersectionObserver==='function'?new view.IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
   if(!alive||!container.contains(target))continue;
   if(isIntersecting)target.src=target.dataset.photoSrc;
   else if(target.hasAttribute('src'))target.removeAttribute('src');
  }
 },{rootMargin:'180px 0px'}):null;
 let batch=null;
 const render=reason=>{
  if(!alive||options.signal?.aborted||options.isCurrent&&options.isCurrent()===false){clearDrag({focus:false});return;}if(reason){message=reason.message||String(reason);messageIsSelection=reason.photoSelection===true;}
  const busy=session.isPreparing(),selecting=session.isSelecting(),selection=session.getSelectionProgress();
  const photoMarkup=photo=>`<li class="property-photo-item${photo.expired?' is-expired':''}" data-photo-id="${esc(photo.id)}" data-photo-index="${photo.index}"><img ${previews?'data-photo-src':'src'}="${esc(photo.src)}" alt="${photo.index===0?'Fő kép':`${photo.index+1}. fénykép`}" loading="lazy" draggable="false">${photo.expired?`<button type="button" class="property-photo-renew" data-photo-renew data-photo-id="${esc(photo.id)}"${busy?' disabled':''}>Újravásárlás</button>`:''}<div class="property-photo-caption"><div class="property-photo-number"><strong>${photo.index===0?'Fő kép':`${photo.index+1}. kép`}</strong>${photo.isPaid?`<span class="property-photo-unit-price">1 kredit (${esc(formatCreditPrice(1))})</span>`:''}</div><span>${esc(photo.name)}</span>${photo.expired?'<small class="property-photo-expired-label">Lejárt kép</small>':photo.expiresAt?`<small>Érvényes: ${esc(new Date(photo.expiresAt).toLocaleDateString('hu-HU'))}</small>`:photo.local?`<small>${photo.uploaded?'Feltöltve, mentésre vár':'Mentéskor töltjük fel'}</small>`:''}</div><div class="property-photo-actions"><button type="button" data-photo-drag data-photo-id="${esc(photo.id)}" aria-pressed="false" aria-label="${photo.index+1}. kép áthelyezése húzással; Alt és nyílbillentyűkkel is mozgatható"${busy?' disabled':''}>${grip}<span>Átrendezés</span></button><button type="button" data-photo-remove data-photo-id="${esc(photo.id)}" aria-label="${photo.index+1}. kép törlése" title="Kép törlése"${busy?' disabled':''}>${trash}</button></div></li>`;
  // The dialog owns progress while the editor is inert. Append only new
  // durable cards, then restore previews, prices and controls once at the end.
  if(batch&&busy&&batch.selecting===selecting&&!reason){
   if(!selecting&&session.getProgress()?.phase==='uploading')return;
   if(selecting&&(selection?.phase==='processing'||selection?.phase==='saving')){
    if(batch.revision!==session.getRevision()){
     batch.revision=session.getRevision();
     const [added]=session.getPhotos(batch.count);
     // A retry can insert before a surviving card. Reconcile that order once
     // the dialog closes, instead of duplicating a card during processing.
     if(added&&!batch.ids.has(added.id)){
      batch.list.insertAdjacentHTML('beforeend',photoMarkup(added));
      batch.ids.add(added.id);
      batch.heading.textContent=`${++batch.count} kép`;
     }
    }
    return;
   }
  }
  const focused=document.activeElement,focusId=container.contains(focused)?focused?.dataset?.photoId:null,focusRemove=focused?.hasAttribute?.('data-photo-remove');
  const photos=session.getPhotos(),plan=session.getPlan(),notice=session.getSelectionNotice(),selectionErrors=session.getSelectionErrors(),free=plan.availableSlots,canPaid=plan.remainingPaid>0&&photos.length<MAX_PROPERTY_PHOTOS;
  const selectionTitle=selection?(selection.phase==='error'?message||'A képek előkészítése nem sikerült.':selection.phase==='saving'?'Mentjük a képeket a böngészőben…':selection.phase==='processing'?`${selection.current} / ${selection.total} kép előkészítése…`:'Fényképek előkészítése…'):'';
  const selectionText=selection?`${selection.completed} / ${selection.total} kép előkészítve · ${selection.percent}%`:'';
  const selectionContent=selection?`<strong>${esc(selectionTitle)}</strong><span>${esc(selectionText)}</span>${selection.name?`<small>${esc(selection.name)}</small>`:''}<progress max="100" value="${selection.percent}"></progress>`:'';
  const selectionMarkup=selection&&(!options.onProgress||selection.phase==='error')?`<div class="property-photo-selection-progress${selection.phase==='error'?' is-error':''}" data-photo-selection-progress role="progressbar" aria-label="Fényképek előkészítése" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${selection.percent}" aria-valuetext="${esc(selectionTitle+' '+selectionText)}">${selectionContent}</div>`:'';
  const signature=JSON.stringify({selectionError:selection?.phase==='error',photos:photos.map(photo=>[photo.id,photo.src,photo.uploaded,photo.expired,photo.expiresAt]),plan,busy,message,messageIsSelection,notice,selectionErrors,selection:!!selection,selectionPicker});
  const existingSelection=container.querySelector('[data-photo-selection-progress]');
  // Network progress is rendered by the floating save panel; keep the editor DOM stable.
  if(signature===renderedSignature){
   if(selection&&existingSelection){existingSelection.innerHTML=selectionContent;existingSelection.classList.toggle('is-error',selection.phase==='error');existingSelection.setAttribute('aria-valuenow',String(selection.percent));existingSelection.setAttribute('aria-valuetext',selectionTitle+' '+selectionText);}
   container.setAttribute('aria-busy',String(busy));return;
  }
  // An asynchronous draft write or upload must retire the preview before replacing its DOM.
  clearDrag({focus:false});
  previews?.disconnect();
  renderedSignature=signature;container.classList.add('property-photo-editor');container.setAttribute('aria-busy',String(busy));
  const pickerLabel=free?`${free} db ingyenes kép feltöltése`:'Fizetett képek feltöltése';
  const noticeMarkup=notice&&selection?.phase!=='error'?`<p class="property-photo-selection-warning" data-photo-selection-warning role="alert">${esc(notice.message)}</p>`:'';
  const selectionErrorsMarkup=selectionErrors.length?`<div class="property-photo-status is-error" data-photo-selection-errors role="alert" aria-live="polite"><strong>${selectionErrors.length} képet nem sikerült hozzáadni. A többi hozzáadott kép megmaradt.</strong><ul>${selectionErrors.map(item=>`<li><strong>${esc(item.name)}</strong>: ${esc(item.message)}${item.retryable?'':' Válaszd ki újra a képet.'}${item.stage==='saving'&&item.causeName?`<details data-photo-selection-error-details><summary>Hiba részletei</summary><code>${esc(item.code)} / ${esc(item.causeName)}</code></details>`:''}</li>`).join('')}</ul>${selectionErrors.some(item=>item.retryable)?`<button type="button" class="btn btn-outline" data-photo-retry-selection${busy?' disabled':''}>${selectionErrors.filter(item=>item.retryable).length} kép újrapróbálása</button>`:''}</div>`:'';
  const bottomMessage=messageIsSelection||selection?.phase==='error'?'':message;
  container.innerHTML=`<div class="property-photo-heading"><strong>Az ingatlan fényképei</strong><span>${photos.length} kép</span></div><p class="property-photo-help">Az első kép lesz a fő kép. Húzd a képeket a kívánt helyre; telefonon az Átrendezés gombot fogd meg. Billentyűzettel az Alt és a nyilak rendeznek, húzás közben az Escape megszakít. JPEG, PNG vagy WebP képet válassz; a nagy képeket automatikusan webes méretre alakítjuk.</p><h3 class="property-photo-section-title">Fényképek hozzáadása</h3>${noticeMarkup}${selectionMarkup}${selectionErrorsMarkup}<input data-photo-files class="property-photo-file-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Fényképek kiválasztása a szabad képhelyekre"${busy||!free?' disabled':''}><input data-photo-paid-files class="property-photo-file-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Fizetett képek kiválasztása"${busy||free>0||!canPaid?' disabled':''}>${plan.cost>0?`<p class="property-photo-cost"><strong>${plan.cost} fizetett kép: ${plan.cost} kredit (${esc(formatCreditPrice(plan.cost))}) fél évre.</strong></p>`:''}<ol class="property-photo-list"><li class="property-photo-upload-slot${free?'':' is-paid'}"><button type="button" ${free?'data-photo-select':'data-photo-paid-select'}${busy||!free&&!canPaid?' disabled':''}><span aria-hidden="true">＋</span><strong>${esc(pickerLabel)}</strong>${free?'':`<small class="property-photo-picker-price">1 kredit (${esc(formatCreditPrice(1))}) / kép fél évre</small>`}</button></li>${photos.map(photoMarkup).join('')}</ol><p class="property-photo-sort-status" data-photo-sort-status role="status" aria-live="polite" aria-atomic="true"></p><p class="property-photo-status${bottomMessage?' is-error':''}" role="${bottomMessage?'alert':'status'}">${esc(bottomMessage)}</p>`;
  batch=busy&&options.onProgress?{selecting,revision:session.getRevision(),count:photos.length,ids:new Set(photos.map(photo=>photo.id)),list:container.querySelector('.property-photo-list'),heading:container.querySelector('.property-photo-heading>span')}:null;
  if(previews&&!(batch&&selecting))for(const image of container.querySelectorAll('img[data-photo-src]'))previews.observe(image);
  if(focusId){const button=container.querySelector(`button[data-photo-id="${focusId}"]${focusRemove?'[data-photo-remove]':'[data-photo-drag]'}:not(:disabled)`);button?.focus({preventScroll:true});}
 };
 session.onViewChange(render);
 const attempt=promise=>Promise.resolve(promise).catch(reason=>{if(alive)render(reason);});
 const change=event=>{
  const input=event.target;
  if(input.matches('[data-photo-files],[data-photo-paid-files]')){const files=[...input.files];input.value='';if(!files.length)return;message='';selectionPicker=input.matches('[data-photo-paid-files]')?'paid':'free';attempt(selectionPicker==='paid'?session.addPaidFiles(files):session.addFiles(files));}
 };
 const click=event=>{const target=event.target.closest('button');if(!target||!container.contains(target))return;if(target.hasAttribute('data-photo-retry-selection')){message='';attempt(session.retrySelectionFailures());}if(target.hasAttribute('data-photo-select'))container.querySelector('[data-photo-files]')?.click();if(target.hasAttribute('data-photo-paid-select'))container.querySelector('[data-photo-paid-files]')?.click();if(target.hasAttribute('data-photo-remove')){message='';attempt(session.remove(target.dataset.photoId));}if(target.hasAttribute('data-photo-renew')){message='';attempt(session.renew(target.dataset.photoId));}};
 const announce=text=>{const status=container.querySelector('[data-photo-sort-status]');if(status)status.textContent=text;};
 const dragIsCurrent=()=>alive&&container.isConnected&&!options.signal?.aborted&&(!options.isCurrent||options.isCurrent()!==false)&&!session.isPreparing();
 const clearDrag=({restore=true,focus=true}={})=>{
  if(!drag)return;const finished=drag;drag=null;
  finished.node.classList.remove('is-photo-armed');finished.handle.setAttribute('aria-pressed','false');
  view.cancelAnimationFrame?.(finished.frame);for(const animation of finished.animations.values())animation.cancel();
  if(finished.placeholder){
   finished.placeholder.replaceWith(finished.node);
   if(restore)for(const child of finished.order)finished.list.append(child);
   finished.node.classList.remove('is-dragging');finished.overlay.remove();container.classList.remove('is-photo-sorting');
   if(finished.temporaryTabIndex)container.removeAttribute('tabindex');
  }
  try{container.releasePointerCapture?.(finished.pointerId);}catch{}
  if(focus&&finished.moved&&alive&&container.isConnected&&document.hasFocus?.()!==false)finished.handle.focus({preventScroll:true});
 };
 // Layout coordinates ignore the FLIP transform, so animated neighbours cannot
 // make the insertion point oscillate underneath a stationary pointer.
 const slotRect=(list,node)=>{const rect=list.getBoundingClientRect();return {left:rect.left+node.offsetLeft,top:rect.top+node.offsetTop,width:node.offsetWidth,height:node.offsetHeight};};
 const preview=()=>{
  if(!drag?.moved)return;const current=drag,slots=[...current.list.children].filter(node=>node===current.placeholder||node.classList.contains('property-photo-item'));
  let destination=current.to,distanceY=Infinity,distanceX=Infinity;
  slots.forEach((node,index)=>{const rect=slotRect(current.list,node),dy=Math.max(rect.top-current.y,0,current.y-rect.top-rect.height),dx=Math.abs(current.x-rect.left-rect.width/2);if(dy<distanceY||dy===distanceY&&dx<distanceX){distanceY=dy;distanceX=dx;destination=index;}});
  if(destination===current.to)return;
  const siblings=slots.filter(node=>node!==current.placeholder),before=new Map(siblings.map(node=>[node,node.getBoundingClientRect()]));
  current.list.insertBefore(current.placeholder,siblings[destination]||null);current.to=destination;
  current.placeholder.querySelector('.property-photo-placeholder-label').textContent=`${destination+1}. helyre kerül`;
  announce(`${current.name}: ${destination+1}. hely. Elengedéssel helyezheted át, az Escape megszakítja.`);
  for(const node of siblings){
   current.animations.get(node)?.cancel();current.animations.delete(node);
   const from=before.get(node),to=node.getBoundingClientRect(),x=from.left-to.left,y=from.top-to.top;
   if((x||y)&&!view.matchMedia?.('(prefers-reduced-motion: reduce)').matches&&typeof node.animate==='function'){
    const animation=node.animate([{transform:`translate(${x}px, ${y}px)`},{transform:'translate(0, 0)'}],{duration:190,easing:'cubic-bezier(.2,.8,.2,1)'});current.animations.set(node,animation);
    animation.finished.then(()=>{if(current.animations.get(node)===animation)current.animations.delete(node);},()=>{});
   }
  }
 };
 const scrollParents=list=>{
  const parents=[];for(let node=list.parentElement;node&&node!==document.scrollingElement;node=node.parentElement)if(node.scrollHeight>node.clientHeight&&/(auto|scroll)/.test(view.getComputedStyle(node).overflowY))parents.push(node);
  if(document.scrollingElement)parents.push(document.scrollingElement);return parents;
 };
 const autoScroll=(current,elapsed)=>{
  for(const node of current.scrollParents){
   const root=node===document.scrollingElement,rect=root?{top:0,bottom:view.innerHeight}:node.getBoundingClientRect(),top=Math.max(0,rect.top),bottom=Math.min(view.innerHeight,rect.bottom),edge=Math.min(64,(bottom-top)/3);
   if(edge<=0)continue;const up=Math.max(0,Math.min(1,(top+edge-current.y)/edge)),down=Math.max(0,Math.min(1,(current.y-bottom+edge)/edge)),amount=(down-up)*18*elapsed/16.67;
   if(amount&&((amount<0&&node.scrollTop>0)||(amount>0&&node.scrollTop<node.scrollHeight-node.clientHeight))){node.scrollTop+=amount;break;}
  }
 };
 const tick=time=>{
  if(!drag?.moved)return;if(!dragIsCurrent()){clearDrag({focus:false});return;}
  const elapsed=drag.lastFrame?Math.min(32,time-drag.lastFrame):16.67;drag.lastFrame=time;autoScroll(drag,elapsed);preview();drag.frame=view.requestAnimationFrame(tick);
 };
 const lift=()=>{
  const current=drag,rect=current.node.getBoundingClientRect(),computed=view.getComputedStyle(current.node),placeholder=document.createElement('li'),overlay=document.createElement('div');
  current.order=[...current.list.children];current.offsetX=current.startX-rect.left;current.offsetY=current.startY-rect.top;current.moved=true;current.placeholder=placeholder;current.overlay=overlay;
  placeholder.className='property-photo-placeholder';placeholder.setAttribute('aria-hidden','true');placeholder.style.height=`${rect.height}px`;placeholder.innerHTML=`<span class="property-photo-placeholder-label">${current.to+1}. helyre kerül</span>`;
  overlay.className='property-photo-editor property-photo-drag-overlay';overlay.setAttribute('aria-hidden','true');overlay.setAttribute('inert','');Object.assign(overlay.style,{width:`${rect.width}px`,height:`${rect.height}px`,fontFamily:computed.fontFamily,fontSize:computed.fontSize,lineHeight:computed.lineHeight});
  // Focus stays in the editor while the real card lives in an aria-hidden overlay.
  if(current.node.contains(document.activeElement)){current.temporaryTabIndex=!container.hasAttribute('tabindex');if(current.temporaryTabIndex)container.setAttribute('tabindex','-1');container.focus({preventScroll:true});}
  current.node.replaceWith(placeholder);overlay.append(current.node);document.body.append(overlay);current.node.classList.add('is-dragging');container.classList.add('is-photo-sorting');
  current.scrollParents=scrollParents(current.list);announce(`${current.name} felemelve. ${current.to+1}. hely. Elengedéssel helyezheted át, az Escape megszakítja.`);current.frame=view.requestAnimationFrame(tick);
 };
 const positionOverlay=()=>{drag.overlay.style.transform=`translate3d(${drag.x-drag.offsetX}px, ${drag.y-drag.offsetY}px, 0)`;};
 const keydown=event=>{
  if(drag&&event.key==='Escape'){event.preventDefault();event.stopPropagation();clearDrag();announce('Az átrendezést megszakítottad.');return;}
  if(drag)return;const target=event.target.closest?.('[data-photo-drag]');if(!target||!container.contains(target)||session.isPreparing()||!event.altKey||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();message='';attempt(session.move(target.dataset.photoId,['ArrowLeft','ArrowUp'].includes(event.key)?-1:1));
 };
 const pointerdown=event=>{
  if(drag||!dragIsCurrent()||event.isPrimary===false||event.button!==0)return;
  const node=event.target.closest?.('.property-photo-item'),handle=node?.querySelector('[data-photo-drag]'),fromHandle=event.target.closest?.('[data-photo-drag]');
  if(!node||!container.contains(node)||!handle||handle.disabled||event.pointerType==='touch'&&!fromHandle||!fromHandle&&event.target.closest('button,a,input,select,textarea,label'))return;
  if(fromHandle){
   // Block native label selection/long-press before the movement threshold.
   event.preventDefault();handle.focus({preventScroll:true});
   const selection=document.getSelection?.();if(selection&&(node.contains(selection.anchorNode)||node.contains(selection.focusNode)))selection.removeAllRanges();
  }
  drag={id:node.dataset.photoId,name:node.querySelector('.property-photo-caption>span').textContent,node,handle,list:node.parentElement,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,to:[...node.parentElement.children].filter(child=>child.classList.contains('property-photo-item')).indexOf(node),moved:false,animations:new Map()};
  node.classList.add('is-photo-armed');handle.setAttribute('aria-pressed','true');announce(`${drag.name}: átrendezés aktív. Húzd a kívánt helyre.`);
  // Capture on the stationary editor: reparenting the card cannot lose capture.
  try{container.setPointerCapture?.(event.pointerId);}catch{}
 };
 const pointermove=event=>{
  if(!drag||drag.pointerId!==event.pointerId)return;if(!dragIsCurrent()){clearDrag({focus:false});return;}
  drag.x=event.clientX;drag.y=event.clientY;if(!drag.moved&&Math.hypot(drag.x-drag.startX,drag.y-drag.startY)<6)return;
  event.preventDefault();if(!drag.moved)lift();positionOverlay();preview();
 };
 const pointerup=event=>{
  if(!drag||drag.pointerId!==event.pointerId)return;const finished=drag,commit=finished.moved&&dragIsCurrent();
  if(finished.moved)event.preventDefault();
  clearDrag({restore:!commit});if(commit){message='';announce(`${finished.name}: ${finished.to+1}. helyre áthelyezve.`);attempt(session.moveTo(finished.id,finished.to));}
 };
 const pointercancel=event=>{if(drag&&(!event||event.pointerId===undefined||event.pointerId===drag.pointerId)){clearDrag({focus:dragIsCurrent()});announce('Az átrendezés megszakadt.');}};
 const visibilitychange=()=>{if(document.hidden)pointercancel();};
 const dragstart=event=>{if(event.target.closest?.('.property-photo-item'))event.preventDefault();};
 const contextmenu=event=>{if(event.target.closest?.('[data-photo-drag]')||drag)event.preventDefault();};
 const events={change,click,pointerdown,dragstart,contextmenu};for(const [name,handler]of Object.entries(events))container.addEventListener(name,handler);
 const documentEvents={pointermove,pointerup,pointercancel,keydown,visibilitychange};for(const [name,handler]of Object.entries(documentEvents))document.addEventListener(name,handler,{capture:true,passive:false});
 container.addEventListener('lostpointercapture',pointercancel);view.addEventListener?.('blur',pointercancel);options.signal?.addEventListener('abort',pointercancel,{once:true});
 const cleanup=session.cleanup;session.cleanup=session.dispose=()=>{alive=false;batch=null;previews?.disconnect();clearDrag({focus:false});for(const [name,handler]of Object.entries(events))container.removeEventListener(name,handler);for(const [name,handler]of Object.entries(documentEvents))document.removeEventListener(name,handler,true);container.removeEventListener('lostpointercapture',pointercancel);view.removeEventListener?.('blur',pointercancel);options.signal?.removeEventListener('abort',pointercancel);cleanup();};
 try{await session.ready;if(!alive)throw cancelled();render();return session;}catch(reason){message=reason.message;if(alive){container.classList.add('property-photo-editor');container.innerHTML=`<p class="property-photo-status is-error" role="alert">${esc(message)}</p>`;}session.cleanup();throw reason;}
}

/** Check the selected image places after authentication, without uploading a file. */
export async function prepareStoredPropertyPhotoTerms(scopeId,options={}){
 if(!owner(options.ownerKey))throw error('A fényképhelyek mentéséhez jelentkezz be. A kiválasztott képeket megőriztük.','PHOTO_AUTH_REQUIRED');
 const fallback=propertyPhotoCapacityPlan((options.images||[]).length,options.basePhotoCapacity??10,capacity(options.photoCapacity));
 if(!options.store&&!globalThis.indexedDB?.open){if(fallback.cost>0)throw error('A fizetett képekhez hiányzik a jóváhagyás. Nyisd meg újra a fényképszerkesztőt.','PHOTO_CAPACITY_CONSENT_REQUIRED');return {photoCapacity:fallback.photoCapacity,photoPurchaseCredits:0};}
 const session=createPropertyPhotoSession({...options,scopeId,onChange:()=>{},onError:()=>{}});try{await session.ready;const plan=await session.validateForSave();return {photoCapacity:plan.photoCapacity,photoPurchaseCredits:plan.cost};}finally{session.cleanup();}
}

/** Resume after authentication without mounting or changing the retired editor. */
export async function prepareStoredPropertyPhotos(scopeId,options={}){
 if(!owner(options.ownerKey))throw error('A fényképek feltöltéséhez jelentkezz be. A kiválasztott képeket megőriztük.','PHOTO_AUTH_REQUIRED');
 const verified=confirmedActivePhotoRights({photoCapacity:options.basePhotoCapacity,photoSlots:options.photoSlots},typeof options.now==='function'?options.now():Date.now());
 const fallback={images:[...(options.images||[])],photoCapacity:verified.photoCapacity,photoPurchaseCredits:0};
 if(!options.store&&!globalThis.indexedDB?.open){const expiredUrls=new Set(verified.photoSlots.filter(slot=>expired(slot,Date.now())).map(slot=>slot.url));if(fallback.images.filter(url=>!expiredUrls.has(url)).length>verified.photoCapacity)throw error('A fényképhelyeket még nem aktiváltuk. Fejezd be a fizetést, majd próbáld újra.','PHOTO_PAYMENT_REQUIRED');return fallback;}
 const session=createPropertyPhotoSession({...options,scopeId,onChange:()=>{},onError:()=>{}});try{await session.ready;return await session.prepareForSave({propertyId:options.propertyId});}finally{session.cleanup();}
}
export async function commitStoredPropertyPhotos(scopeId,options={}){if(globalThis.indexedDB?.open)await clearPropertyPhotoDraft(scopeId,options);}
