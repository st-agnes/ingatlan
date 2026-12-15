import {loadPropertyPhotoDraft,savePropertyPhotoDraft,clearPropertyPhotoDraft} from './property-photo-drafts.js';
import {DEFAULT_PHOTO_CAPACITY,MAX_PAID_PROPERTY_PHOTOS,MAX_PROPERTY_PHOTOS as PHOTO_LIMIT,MAX_PHOTO_UPLOAD_BYTES,normalizePhotoCapacity,photoCapacityCost} from './property-photo-policy.js';
import {formatCreditPrice} from './credit-pricing.js';

export const MAX_PROPERTY_PHOTOS=PHOTO_LIMIT;
export const MAX_PROPERTY_PHOTO_BYTES=MAX_PHOTO_UPLOAD_BYTES;
export const MAX_PROPERTY_PHOTO_PIXELS=40_000_000;
const acceptedTypes=new Set(['image/jpeg','image/png','image/webp']);
const error=(message,code)=>Object.assign(new Error(message),{code});
const cancelled=()=>error('A fényképszerkesztő munkamenete megváltozott. Nyisd meg újra a hirdetést.','PHOTO_EDITOR_STALE');
const owner=value=>typeof value==='string'&&value.trim()?value.trim():null;
const safeUrl=value=>typeof value==='string'&&/^(https?:\/\/|\/(?!\/))/i.test(value)?value:null;
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function uuid(){if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();throw error('A böngésző nem támogatja a biztonságos fényképfeltöltést.','PHOTO_UUID_UNAVAILABLE');}
function capacity(value){return normalizePhotoCapacity(value??DEFAULT_PHOTO_CAPACITY);}
const date=value=>Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
const expired=(slot,now)=>slot?.expired===true||!!slot?.expiresAt&&Date.parse(slot.expiresAt)<=now;
const normalizeSlots=value=>Array.isArray(value)?value.filter(slot=>slot&&typeof slot.id==='string'&&date(slot.expiresAt)).map(slot=>({id:slot.id,url:safeUrl(slot.url),expiresAt:date(slot.expiresAt),expired:slot.expired===true,isFree:false})):null;

export function propertyPhotoCapacityPlan(count,currentCapacity=10,requestedCapacity=currentCapacity){
 if(!Number.isInteger(count)||count<0||count>MAX_PROPERTY_PHOTOS)throw error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fényképet választhatsz.`, 'PHOTO_LIMIT');
 const current=capacity(currentCapacity);
 if(!Number.isInteger(requestedCapacity)||requestedCapacity<10||requestedCapacity>MAX_PROPERTY_PHOTOS)throw error(`A fényképhelyek száma 10 és ${MAX_PROPERTY_PHOTOS} között lehet.`, 'PHOTO_CAPACITY_INVALID');
 const desired=Math.max(count,current,requestedCapacity);
 return {count,currentCapacity:current,photoCapacity:desired,cost:photoCapacityCost(current,desired)};
}

export function validatePropertyPhotoFile(file){
 if(!file||typeof file.size!=='number'||typeof file.arrayBuffer!=='function'||!acceptedTypes.has(file.type))throw error('JPEG, PNG vagy WebP fényképet válassz.','PHOTO_TYPE_INVALID');
 if(file.size<=0)throw error('Az üres fájl nem tölthető fel.','PHOTO_EMPTY');
 if(file.size>MAX_PROPERTY_PHOTO_BYTES)throw error('Egy fénykép legfeljebb 15 MiB méretű lehet.','PHOTO_TOO_LARGE');
 return true;
}

export async function inspectPropertyPhoto(file){
 validatePropertyPhotoFile(file);
 let width,height;
 try{
  if(typeof globalThis.createImageBitmap==='function'){
   const bitmap=await globalThis.createImageBitmap(file);try{width=bitmap.width;height=bitmap.height;}finally{bitmap.close();}
  }else if(typeof globalThis.Image==='function'){
   const url=URL.createObjectURL(file);try{const image=new Image();image.src=url;await image.decode();width=image.naturalWidth;height=image.naturalHeight;}finally{URL.revokeObjectURL(url);}
  }else throw error('A böngésző nem tudta ellenőrizni a fényképet.','PHOTO_DECODE_UNAVAILABLE');
 }catch(reason){if(reason?.code)throw reason;throw error('A fájl nem olvasható fényképként. Válassz másik JPEG, PNG vagy WebP képet.','PHOTO_DECODE_FAILED');}
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>MAX_PROPERTY_PHOTO_PIXELS)throw error('A fénykép felbontása legfeljebb 40 megapixel lehet.','PHOTO_PIXELS_EXCEEDED');
 return {width,height};
}

/** Originals and their immutable upload receipts stay local until the property acknowledges its save. */
export function createPropertyPhotoSession({scopeId,images=[],photoCapacity=10,basePhotoCapacity=photoCapacity,photoSlots:initialSlots=null,ownerKey=null,upload,onRenew,onProgress=()=>{},onChange=()=>{},onError=()=>{},isCurrent=()=>true,signal,now=Date.now,store={load:loadPropertyPhotoDraft,save:savePropertyPhotoDraft,clear:clearPropertyPhotoDraft},inspect=inspectPropertyPhoto,objectUrls=globalThis.URL}={}){
 if(typeof scopeId!=='string'||!scopeId.trim())throw error('A fényképekhez hiányzik a piszkozat azonosítója.','PHOTO_SCOPE_REQUIRED');
 let currentOwner=owner(ownerKey),disposed=false,invalidated=false,preparing=false,renewing=false,selectionCount=0,selectionProgress=null,revision=0,preparedRevision=null,photos=[],consented=null,consentedCredits=null,chain=Promise.resolve(),pendingController=null,lastMutationError=null,paidCapacity=capacity(basePhotoCapacity),slots=normalizeSlots(initialSlots),progress=null;
 const authoritativeSlots=Array.isArray(initialSlots),viewUrls=new Map();let viewChanged=()=>{};
 const current=()=>!disposed&&!invalidated&&!signal?.aborted&&isCurrent();
 const assertCurrent=()=>{if(!current())throw cancelled();};
 const attachSlot=photo=>{
  if(!slots)return photo;
  const slot=slots.find(item=>item.url&&item.url===photo.url);
  if(slot)return {...photo,slotId:slot.id,expiresAt:slot.expiresAt,expired:expired(slot,now())};
  // New uploads are not yet bound. Existing unbound URLs are the ten free images.
  const {slotId,expiresAt,expired:wasExpired,...free}=photo;return free;
 };
 const plan=(entries=photos)=>{
  if(entries.length>MAX_PROPERTY_PHOTOS)throw error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fényképet választhatsz.`,'PHOTO_LIMIT');
  const activeSlots=slots?.filter(slot=>!expired(slot,now()));
  const currentCapacity=activeSlots?10+activeSlots.length:paidCapacity;
  const activePaidPhotos=entries.filter(photo=>photo.slotId&&!expired(photo,now())).length;
  const nonpaid=entries.filter(photo=>!photo.slotId).length;
  const emptyPaid=activeSlots?activeSlots.filter(slot=>!entries.some(photo=>photo.slotId===slot.id)).length:Math.max(0,currentCapacity-10);
  const cost=Math.max(0,nonpaid-10-emptyPaid),photoCapacity=currentCapacity+cost;
  const retainedExpired=slots?.filter(slot=>expired(slot,now())&&slot.url&&entries.some(photo=>photo.slotId===slot.id)).length??0;
  const purchasedCount=(activeSlots?activeSlots.length+retainedExpired:Math.max(0,currentCapacity-10))+cost;
  if(purchasedCount>MAX_PAID_PROPERTY_PHOTOS||photoCapacity>MAX_PROPERTY_PHOTOS)throw error('Legfeljebb 100 fizetett fényképhelyed lehet.','PHOTO_LIMIT');
  return {count:entries.length,currentCapacity,photoCapacity,cost,paidCount:purchasedCount,availableSlots:Math.max(0,currentCapacity-nonpaid-activePaidPhotos),remainingPaid:Math.max(0,MAX_PAID_PROPERTY_PHOTOS-purchasedCount)};
 };
 const urlFor=photo=>{if(photo.file){if(!viewUrls.has(photo.id))viewUrls.set(photo.id,objectUrls.createObjectURL(photo.file));return viewUrls.get(photo.id);}return photo.thumbnailUrl||photo.url||'';};
 const snapshot=()=>({images:photos.map(photo=>photo.file?urlFor(photo):photo.url),photoCapacity:plan().photoCapacity,photoPurchaseCredits:plan().cost});
 const releaseRemoved=()=>{const ids=new Set(photos.map(photo=>photo.id));for(const [id,url] of viewUrls)if(!ids.has(id)){objectUrls.revokeObjectURL(url);viewUrls.delete(id);}};
 const publish=()=>{if(current()){releaseRemoved();onChange({images:photos.map(photo=>photo.url).filter(Boolean),photoCapacity:plan().photoCapacity,photoPurchaseCredits:plan().cost});viewChanged();}};
 const report=reason=>{if(current()){onError(reason.message||'A fényképek mentése nem sikerült.',reason);viewChanged(reason);}return reason;};
 const progressTo=value=>{progress=value;if(current()){onProgress(value);viewChanged();}};
 const selectionTo=value=>{selectionProgress=value;if(current())viewChanged();};
 const ready=(async()=>{
  const saved=await store.load(scopeId,{ownerKey:currentOwner});assertCurrent();
  if(saved){revision=saved.revision;photos=saved.photos;paidCapacity=capacity(saved.basePhotoCapacity??basePhotoCapacity);if(!authoritativeSlots&&Array.isArray(saved.photoSlots))slots=normalizeSlots(saved.photoSlots);consented=saved.consentedCapacity??null;consentedCredits=saved.consentedCredits??null;}
  else photos=images.map(value=>{const item=typeof value==='string'?{url:value}:value,url=safeUrl(item?.url);if(!url)throw error('Egy korábbi fénykép címe nem használható.','PHOTO_URL_INVALID');return {id:uuid(),file:null,name:'Fénykép',url,thumbnailUrl:safeUrl(item.thumbnailUrl)||url,previewUrl:safeUrl(item.previewUrl)||url};});
  if(authoritativeSlots){const authoritativeUrls=new Set(images.map(item=>typeof item==='string'?item:item?.url));photos=photos.filter(photo=>!photo.slotId||slots.some(slot=>slot.id===photo.slotId)||authoritativeUrls.has(photo.url));}
  photos=photos.map(attachSlot);plan();viewChanged();return snapshot();
 })();
 ready.catch(report);
 const persist=async(next,approval=consented,approvedCredits=consentedCredits)=>{
  assertCurrent();const nextPlan=plan(next),consentedCapacity=approval===nextPlan.photoCapacity&&approvedCredits===nextPlan.cost?approval:null,creditApproval=consentedCapacity===null?null:approvedCredits;
  const saved=await store.save(scopeId,{ownerKey:currentOwner,photos:next,photoSlots:slots,photoCapacity:nextPlan.photoCapacity,basePhotoCapacity:nextPlan.currentCapacity,consentedCapacity,consentedCredits:creditApproval,revision});assertCurrent();
  revision=saved.revision;photos=saved.photos;consented=consentedCapacity;consentedCredits=creditApproval;publish();
 };
 const change=(fn,{barrier=true}={})=>{const action=chain.then(async()=>{await ready;assertCurrent();if(preparing||renewing)throw error('Várd meg a fényképek módosítását.','PHOTO_UPLOAD_BUSY');const result=await fn();if(barrier)lastMutationError=null;return result;});chain=action.catch(()=>{});return action.catch(reason=>{if(barrier)lastMutationError=reason;throw report(reason);});};
 const add=(files,{paid=false}={})=>{
  // FileList is live: snapshot it before a progress render replaces the picker.
  const selected=[...files];if(!selected.length)return Promise.resolve();
  selectionCount++;if(selectionCount===1)selectionTo({phase:'queued',completed:0,total:selected.length,current:0,name:'',percent:0});
  const operation=change(async()=>{
   const before=plan(),total=selected.length;
   if(!paid&&total>before.availableSlots)throw error(`Most legfeljebb ${before.availableSlots} képet tölthetsz fel a meglévő szabad helyekre.`,'PHOTO_FREE_LIMIT');
   if(photos.length+total>MAX_PROPERTY_PHOTOS)throw error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fényképet választhatsz.`,'PHOTO_LIMIT');
   const additions=[];
   for(const [index,file] of selected.entries()){
    selectionTo({phase:'processing',completed:index,total,current:index+1,name:file.name||'Fénykép',percent:Math.round(index/total*100)});
    validatePropertyPhotoFile(file);const dimensions=await inspect(file);assertCurrent();additions.push({id:uuid(),file,name:file.name||'Fénykép',type:file.type,size:file.size,...dimensions});
    selectionTo({phase:'processing',completed:index+1,total,current:index+1,name:file.name||'Fénykép',percent:Math.round((index+1)/total*100)});
   }
   selectionTo({phase:'saving',completed:total,total,current:total,name:'',percent:100});
   await persist([...photos,...additions]);
  }).catch(reason=>{selectionTo({...selectionProgress,phase:'error'});throw reason;}).finally(()=>{
   selectionCount--;if(!selectionCount&&selectionProgress?.phase!=='error')selectionProgress=null;if(current())viewChanged();
  });
  chain=operation.catch(()=>{});return operation;
 };
 const moveTo=(id,index)=>change(async()=>{const from=photos.findIndex(photo=>photo.id===id);if(!Number.isInteger(index)||from<0||index<0||index>=photos.length||from===index)return;const next=[...photos],[photo]=next.splice(from,1);next.splice(index,0,photo);await persist(next);});
 const api={
  ready,getImages:()=>snapshot().images,getStoredImages:()=>photos.map(photo=>photo.url).filter(Boolean),serialize:()=>({images:photos.map(photo=>photo.url).filter(Boolean),photoCapacity:plan().photoCapacity,photoPurchaseCredits:plan().cost}),getPhotoCapacity:()=>plan().photoCapacity,getRevision:()=>revision,
  getPlan:()=>({...plan(),consented:plan().cost===0||consented===plan().photoCapacity&&consentedCredits===plan().cost,confirmed:plan().cost===0||consented===plan().photoCapacity&&consentedCredits===plan().cost}),
  getPhotos:()=>{let free=0;return photos.map((photo,index)=>{const isPaid=!!photo.slotId||free++>=10;return {id:photo.id,name:photo.name||'Fénykép',src:urlFor(photo),index,local:!!photo.file,uploaded:!!photo.file&&!!photo.url&&photo.uploadedOwnerKey===currentOwner,slotId:photo.slotId??null,expiresAt:photo.expiresAt??null,expired:!!photo.slotId&&expired(photo,now()),isPaid};});},
  getProgress:()=>progress,getSelectionProgress:()=>selectionProgress?{...selectionProgress}:null,isSelecting:()=>selectionCount>0,isPreparing:()=>preparing||renewing||selectionCount>0,addFiles:files=>add(files),addPaidFiles:files=>add(files,{paid:true}),moveTo,
  remove:id=>change(async()=>{if(photos.some(photo=>photo.id===id))await persist(photos.filter(photo=>photo.id!==id));}),
  move:(id,direction)=>{const from=photos.findIndex(photo=>photo.id===id);return [-1,1].includes(direction)?moveTo(id,from+direction):Promise.resolve();},
  // Retained for old saved drafts; there is no separate place-purchase control.
  setPhotoCapacity:()=>change(()=>persist(photos)),
  confirmCapacity:value=>change(()=>persist(photos,value===true?plan().photoCapacity:null,value===true?plan().cost:null)),
  async flush(){await chain;await ready;assertCurrent();if(lastMutationError)throw lastMutationError;},
  async validateForSave(){await api.flush();const desired=plan();if(desired.cost>0&&(consented!==desired.photoCapacity||consentedCredits!==desired.cost))throw report(error(`A ${desired.cost} fizetett képhez szükséges ${desired.cost} kredit (${formatCreditPrice(desired.cost)}) felhasználását külön hagyd jóvá.`,'PHOTO_CAPACITY_CONSENT_REQUIRED'));return api.getPlan();},
  async setOwnerKey(value){const next=owner(value);if(currentOwner&&next!==currentOwner){invalidated=true;pendingController?.abort();throw cancelled();}return change(async()=>{if(next===currentOwner)return;currentOwner=next;await persist(photos);return snapshot();});},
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
  prepareForSave(){const operation=chain.then(async()=>{
   await ready;assertCurrent();if(lastMutationError)throw lastMutationError;const desired=plan();if(desired.cost>0&&(consented!==desired.photoCapacity||consentedCredits!==desired.cost))throw report(error(`Hagyd jóvá a ${desired.cost} kredit (${formatCreditPrice(desired.cost)}) felhasználását a fizetett képekhez.`,'PHOTO_CAPACITY_CONSENT_REQUIRED'));
   if(photos.some(photo=>photo.file)&&(!currentOwner||typeof upload!=='function'))throw report(error('A fényképek feltöltéséhez jelentkezz be. A kiválasztott képeket megőriztük.','PHOTO_AUTH_REQUIRED'));
   preparing=true;pendingController=new AbortController();const abort=()=>pendingController?.abort();signal?.addEventListener('abort',abort,{once:true});const capturedOwner=currentOwner,total=photos.filter(photo=>photo.file).length;let completed=photos.filter(photo=>photo.file&&photo.url&&photo.uploadedOwnerKey===capturedOwner).length;
   progressTo({completed,total,current:Math.min(completed+1,total),percent:total?Math.round(completed/total*100):100,phase:'uploading'});
   try{for(let index=0;index<photos.length;index++){
     assertCurrent();if(currentOwner!==capturedOwner)throw cancelled();const photo=photos[index];if(!photo.file||photo.url&&photo.uploadedOwnerKey===capturedOwner)continue;
     progressTo({completed,total,current:completed+1,percent:Math.round(completed/total*100),phase:'uploading'});
     const uploadFile=typeof globalThis.File==='function'&&photo.file.name!==photo.name?new File([photo.file],photo.name,{type:photo.type||photo.file.type}):photo.file;
     const uploaded=await upload(uploadFile,{requestId:photo.id,signal:pendingController.signal});assertCurrent();if(currentOwner!==capturedOwner)throw cancelled();const url=safeUrl(uploaded?.url);if(!url)throw error('A fényképfeltöltés nem adott használható képcímet. Próbáld újra.','PHOTO_UPLOAD_INVALID');
     const next=[...photos];next[index]={...photo,url,thumbnailUrl:safeUrl(uploaded.thumbnailUrl)||url,previewUrl:safeUrl(uploaded.previewUrl)||url,width:uploaded.width??photo.width,height:uploaded.height??photo.height,uploadedOwnerKey:capturedOwner};await persist(next);completed++;progressTo({completed,total,current:Math.min(completed+1,total),percent:Math.round(completed/total*100),phase:'uploading'});
    }
    assertCurrent();preparedRevision=revision;progressTo({completed:total,total,current:total,percent:100,phase:'saving'});return {images:photos.map(photo=>photo.url),photoCapacity:desired.photoCapacity,photoPurchaseCredits:desired.cost,revision};
   }catch(reason){progressTo({...progress,phase:'error'});throw report(reason);}finally{signal?.removeEventListener('abort',abort);preparing=false;pendingController=null;if(current())viewChanged();}
   });chain=operation.catch(()=>{});return operation;},
  async commit(){await chain;await ready;assertCurrent();await store.clear(scopeId,{ownerKey:currentOwner,revision:preparedRevision??revision});revision=0;preparedRevision=null;},
  onViewChange(callback){viewChanged=callback;},cleanup(){disposed=true;pendingController?.abort();for(const url of viewUrls.values())objectUrls.revokeObjectURL(url);viewUrls.clear();viewChanged=()=>{};},dispose(){api.cleanup();}
 };
 return api;
}

const trash='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 10v7m4-7v7"/></svg>';
const grip='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01" stroke-linecap="round"/></svg>';

/** One shared picker is used during creation and later editing. */
export async function attachPropertyPhotoEditor(container,options={}){
 if(!container?.ownerDocument)throw error('A fényképszerkesztő helye nem található.','PHOTO_CONTAINER_REQUIRED');
 const session=createPropertyPhotoSession(options),document=container.ownerDocument,view=document.defaultView||globalThis;let alive=true,message='',drag=null,renderedSignature='',selectionPicker='free';
 const render=reason=>{
  if(!alive||options.signal?.aborted||options.isCurrent&&options.isCurrent()===false){clearDrag({focus:false});return;}if(reason)message=reason.message||String(reason);
  const focused=document.activeElement,focusId=container.contains(focused)?focused?.dataset?.photoId:null,focusRemove=focused?.hasAttribute?.('data-photo-remove'),focusConsent=focused?.hasAttribute?.('data-photo-consent');
  const photos=session.getPhotos(),plan=session.getPlan(),busy=session.isPreparing(),progress=session.getProgress(),selection=session.getSelectionProgress(),free=plan.availableSlots;
  const progressContent=progress?`<strong>${progress.phase==='saving'?'A képek feltöltve, mentjük a hirdetést…':progress.phase==='error'?'A feltöltés megszakadt. Az elkészült képeket megőriztük.':`${progress.current} / ${progress.total} kép feltöltése…`}</strong><span>${progress.completed} / ${progress.total} kép · ${progress.percent}%</span><progress max="100" value="${progress.percent}"></progress>`:'';
  const selectionTitle=selection?(selection.phase==='error'?message||'A képek előkészítése nem sikerült.':selection.phase==='saving'?'Mentjük a képeket a böngészőben…':selection.phase==='processing'?`${selection.current} / ${selection.total} kép előkészítése…`:'Fényképek előkészítése…'):'';
  const selectionText=selection?`${selection.completed} / ${selection.total} kép előkészítve · ${selection.percent}%`:'';
  const selectionContent=selection?`<strong>${esc(selectionTitle)}</strong><span>${esc(selectionText)}</span>${selection.name?`<small>${esc(selection.name)}</small>`:''}<progress max="100" value="${selection.percent}"></progress>`:'';
  const selectionMarkup=selection?`<div class="property-photo-selection-progress${selection.phase==='error'?' is-error':''}" data-photo-selection-progress role="progressbar" aria-label="Fényképek előkészítése" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${selection.percent}" aria-valuetext="${esc(selectionTitle+' '+selectionText)}">${selectionContent}</div>`:'';
  const signature=JSON.stringify({photos:photos.map(photo=>[photo.id,photo.src,photo.uploaded,photo.expired,photo.expiresAt]),plan,busy,message,selection:!!selection,selectionPicker});
  const existingProgress=container.querySelector('[data-photo-progress]'),existingSelection=container.querySelector('[data-photo-selection-progress]');
  if(signature===renderedSignature&&(progress&&existingProgress||selection&&existingSelection)){
   if(progress&&existingProgress){existingProgress.innerHTML=progressContent;existingProgress.setAttribute('aria-valuenow',String(progress.percent));existingProgress.setAttribute('aria-valuetext',`${progress.completed} / ${progress.total} kép feltöltve`);}
   if(selection&&existingSelection){existingSelection.innerHTML=selectionContent;existingSelection.classList.toggle('is-error',selection.phase==='error');existingSelection.setAttribute('aria-valuenow',String(selection.percent));existingSelection.setAttribute('aria-valuetext',selectionTitle+' '+selectionText);}
   container.setAttribute('aria-busy',String(busy));return;
  }
  // An asynchronous draft write or upload must retire the preview before replacing its DOM.
  clearDrag({focus:false});
  renderedSignature=signature;container.classList.add('property-photo-editor');container.setAttribute('aria-busy',String(busy));
  const photoMarkup=photo=>`<li class="property-photo-item${photo.expired?' is-expired':''}" data-photo-id="${esc(photo.id)}" data-photo-index="${photo.index}"><img src="${esc(photo.src)}" alt="${photo.index===0?'Fő kép':`${photo.index+1}. fénykép`}" loading="lazy" draggable="false">${photo.expired?`<button type="button" class="property-photo-renew" data-photo-renew data-photo-id="${esc(photo.id)}"${busy?' disabled':''}>Újravásárlás</button>`:''}<div class="property-photo-caption"><div class="property-photo-number"><strong>${photo.index===0?'Fő kép':`${photo.index+1}. kép`}</strong>${photo.isPaid?`<span class="property-photo-unit-price">1 kredit (${esc(formatCreditPrice(1))})</span>`:''}</div><span>${esc(photo.name)}</span>${photo.expired?'<small class="property-photo-expired-label">Lejárt kép</small>':photo.expiresAt?`<small>Érvényes: ${esc(new Date(photo.expiresAt).toLocaleDateString('hu-HU'))}</small>`:photo.local?`<small>${photo.uploaded?'Feltöltve, mentésre vár':'Mentéskor töltjük fel'}</small>`:''}</div><div class="property-photo-actions"><button type="button" data-photo-drag data-photo-id="${esc(photo.id)}" aria-pressed="false" aria-label="${photo.index+1}. kép áthelyezése húzással; Alt és nyílbillentyűkkel is mozgatható"${busy?' disabled':''}>${grip}<span>Átrendezés</span></button><button type="button" data-photo-remove data-photo-id="${esc(photo.id)}" aria-label="${photo.index+1}. kép törlése" title="Kép törlése"${busy?' disabled':''}>${trash}</button></div></li>`;
  container.innerHTML=`<div class="property-photo-heading"><strong>Az ingatlan fényképei</strong><span>${photos.length} kép</span></div><p class="property-photo-help">Az első kép lesz a fő kép. Húzd a képeket a kívánt helyre; telefonon az Átrendezés gombot fogd meg. Billentyűzettel az Alt és a nyilak rendeznek, húzás közben az Escape megszakít. JPEG, PNG vagy WebP, képenként legfeljebb 15 MiB és 40 megapixel.</p><h3 class="property-photo-section-title">Ingyenes fényképek hozzáadása</h3>${selectionPicker==='free'?selectionMarkup:''}<input data-photo-files class="property-photo-file-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Fényképek kiválasztása a szabad képhelyekre"${busy||!free?' disabled':''}><ol class="property-photo-list"><li class="property-photo-upload-slot"><button type="button" data-photo-select${busy||!free?' disabled':''}><span aria-hidden="true">＋</span><strong>${free} db kép feltöltése</strong></button></li>${photos.map(photoMarkup).join('')}</ol><section class="property-photo-paid"><h3 class="property-photo-section-title">Fizetett képek hozzáadása</h3><p>1 kép ára 1 kredit (${esc(formatCreditPrice(1))})/kép fél évre. Legfeljebb 100 fizetett képet adhatsz hozzá.</p><input data-photo-paid-files class="property-photo-file-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Fizetett képek kiválasztása"${busy||photos.length===MAX_PROPERTY_PHOTOS?' disabled':''}><button type="button" data-photo-paid-select${busy||photos.length===MAX_PROPERTY_PHOTOS?' disabled':''}>Fizetett képek kiválasztása</button>${selectionPicker==='paid'?selectionMarkup:''}${plan.cost>0?`<p class="property-photo-cost"><strong>${plan.cost} fizetett kép: ${plan.cost} kredit (${esc(formatCreditPrice(plan.cost))}) fél évre.</strong></p><label class="property-photo-consent"><input data-photo-consent type="checkbox"${plan.consented?' checked':''}${busy?' disabled':''}>Jóváhagyom a ${plan.cost} kredit (${esc(formatCreditPrice(plan.cost))}) felhasználását a hirdetés mentésekor.</label>`:''}</section>${progress?`<div class="property-photo-upload-progress" data-photo-progress role="progressbar" aria-label="Fényképek feltöltése" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}" aria-valuetext="${progress.completed} / ${progress.total} kép feltöltve">${progressContent}</div>`:''}<p class="property-photo-sort-status" data-photo-sort-status role="status" aria-live="polite" aria-atomic="true"></p><p class="property-photo-status${message?' is-error':''}" role="${message?'alert':'status'}">${esc(message)}</p>`;
  if(focusId){const button=container.querySelector(`button[data-photo-id="${focusId}"]${focusRemove?'[data-photo-remove]':'[data-photo-drag]'}:not(:disabled)`);button?.focus({preventScroll:true});}else if(focusConsent)container.querySelector('[data-photo-consent]')?.focus({preventScroll:true});
 };
 session.onViewChange(render);
 const attempt=promise=>Promise.resolve(promise).catch(reason=>{if(alive){message=reason.message||'A fényképek módosítása nem sikerült.';render();}});
 const change=event=>{
  const input=event.target;
  if(input.matches('[data-photo-files],[data-photo-paid-files]')){const files=[...input.files];input.value='';if(!files.length)return;message='';selectionPicker=input.matches('[data-photo-paid-files]')?'paid':'free';attempt(selectionPicker==='paid'?session.addPaidFiles(files):session.addFiles(files));}
  if(input.matches('[data-photo-consent]')){message='';attempt(session.confirmCapacity(input.checked));}
 };
 const click=event=>{const target=event.target.closest('button');if(!target||!container.contains(target))return;if(target.hasAttribute('data-photo-select'))container.querySelector('[data-photo-files]')?.click();if(target.hasAttribute('data-photo-paid-select'))container.querySelector('[data-photo-paid-files]')?.click();if(target.hasAttribute('data-photo-remove')){message='';attempt(session.remove(target.dataset.photoId));}if(target.hasAttribute('data-photo-renew')){message='';attempt(session.renew(target.dataset.photoId));}};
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
 const cleanup=session.cleanup;session.cleanup=session.dispose=()=>{alive=false;clearDrag({focus:false});for(const [name,handler]of Object.entries(events))container.removeEventListener(name,handler);for(const [name,handler]of Object.entries(documentEvents))document.removeEventListener(name,handler,true);container.removeEventListener('lostpointercapture',pointercancel);view.removeEventListener?.('blur',pointercancel);options.signal?.removeEventListener('abort',pointercancel);cleanup();};
 try{await session.ready;if(!alive)throw cancelled();render();return session;}catch(reason){message=reason.message;if(alive){container.classList.add('property-photo-editor');container.innerHTML=`<p class="property-photo-status is-error" role="alert">${esc(message)}</p>`;}session.cleanup();throw reason;}
}

/** Resume after authentication without mounting or changing the retired editor. */
export async function prepareStoredPropertyPhotos(scopeId,options={}){
 const fallback={images:[...(options.images||[])],photoCapacity:capacity(options.photoCapacity),photoPurchaseCredits:0};
 if(!options.store&&!globalThis.indexedDB?.open){if(propertyPhotoCapacityPlan(fallback.images.length,options.basePhotoCapacity??10,fallback.photoCapacity).cost>0)throw error('A fizetett képekhez hiányzik a jóváhagyás. Nyisd meg újra a fényképszerkesztőt.','PHOTO_CAPACITY_CONSENT_REQUIRED');return fallback;}
 const session=createPropertyPhotoSession({...options,scopeId,onChange:()=>{},onError:()=>{}});try{await session.ready;return await session.prepareForSave();}finally{session.cleanup();}
}
export async function commitStoredPropertyPhotos(scopeId,options={}){if(globalThis.indexedDB?.open)await clearPropertyPhotoDraft(scopeId,options);}
