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
 let currentOwner=owner(ownerKey),disposed=false,invalidated=false,preparing=false,renewing=false,revision=0,preparedRevision=null,photos=[],consented=null,consentedCredits=null,chain=Promise.resolve(),pendingController=null,lastMutationError=null,paidCapacity=capacity(basePhotoCapacity),slots=normalizeSlots(initialSlots),progress=null;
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
 const add=(files,{paid=false}={})=>change(async()=>{
  const selected=[...files];if(!selected.length)return;const before=plan();
  if(!paid&&selected.length>before.availableSlots)throw error(`Most legfeljebb ${before.availableSlots} képet tölthetsz fel a meglévő szabad helyekre.`,'PHOTO_FREE_LIMIT');
  if(photos.length+selected.length>MAX_PROPERTY_PHOTOS)throw error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fényképet választhatsz.`,'PHOTO_LIMIT');
  const additions=[];for(const file of selected){validatePropertyPhotoFile(file);const dimensions=await inspect(file);assertCurrent();additions.push({id:uuid(),file,name:file.name||'Fénykép',type:file.type,size:file.size,...dimensions});}
  await persist([...photos,...additions]);
 });
 const moveTo=(id,index)=>change(async()=>{const from=photos.findIndex(photo=>photo.id===id);if(!Number.isInteger(index)||from<0||index<0||index>=photos.length||from===index)return;const next=[...photos],[photo]=next.splice(from,1);next.splice(index,0,photo);await persist(next);});
 const api={
  ready,getImages:()=>snapshot().images,getStoredImages:()=>photos.map(photo=>photo.url).filter(Boolean),serialize:()=>({images:photos.map(photo=>photo.url).filter(Boolean),photoCapacity:plan().photoCapacity,photoPurchaseCredits:plan().cost}),getPhotoCapacity:()=>plan().photoCapacity,getRevision:()=>revision,
  getPlan:()=>({...plan(),consented:plan().cost===0||consented===plan().photoCapacity&&consentedCredits===plan().cost,confirmed:plan().cost===0||consented===plan().photoCapacity&&consentedCredits===plan().cost}),
  getPhotos:()=>{let free=0;return photos.map((photo,index)=>{const isPaid=!!photo.slotId||free++>=10;return {id:photo.id,name:photo.name||'Fénykép',src:urlFor(photo),index,local:!!photo.file,uploaded:!!photo.file&&!!photo.url&&photo.uploadedOwnerKey===currentOwner,slotId:photo.slotId??null,expiresAt:photo.expiresAt??null,expired:!!photo.slotId&&expired(photo,now()),isPaid};});},
  getProgress:()=>progress,isPreparing:()=>preparing||renewing,addFiles:files=>add(files),addPaidFiles:files=>add(files,{paid:true}),moveTo,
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
 const session=createPropertyPhotoSession(options),document=container.ownerDocument;let alive=true,message='',drag=null,suppressClick=false,renderedSignature='';
 const render=reason=>{
  if(!alive||options.isCurrent&&options.isCurrent()===false)return;if(reason)message=reason.message||String(reason);
  const focused=document.activeElement,focusId=container.contains(focused)?focused?.dataset?.photoId:null,focusRemove=focused?.hasAttribute?.('data-photo-remove'),focusConsent=focused?.hasAttribute?.('data-photo-consent');
  const photos=session.getPhotos(),plan=session.getPlan(),busy=session.isPreparing(),progress=session.getProgress(),free=plan.availableSlots;
  const progressContent=progress?`<strong>${progress.phase==='saving'?'A képek feltöltve, mentjük a hirdetést…':progress.phase==='error'?'A feltöltés megszakadt. Az elkészült képeket megőriztük.':`${progress.current} / ${progress.total} kép feltöltése…`}</strong><span>${progress.completed} / ${progress.total} kép · ${progress.percent}%</span><progress max="100" value="${progress.percent}"></progress>`:'';
  const signature=JSON.stringify({photos:photos.map(photo=>[photo.id,photo.src,photo.uploaded,photo.expired,photo.expiresAt]),plan,busy,message});
  const existingProgress=container.querySelector('[data-photo-progress]');
  if(signature===renderedSignature&&progress&&existingProgress){existingProgress.innerHTML=progressContent;existingProgress.setAttribute('aria-valuenow',String(progress.percent));existingProgress.setAttribute('aria-valuetext',`${progress.completed} / ${progress.total} kép feltöltve`);return;}
  renderedSignature=signature;container.classList.add('property-photo-editor');
  const photoMarkup=photo=>`<li class="property-photo-item${photo.expired?' is-expired':''}" data-photo-id="${esc(photo.id)}" draggable="${!busy}" data-photo-index="${photo.index}"><img src="${esc(photo.src)}" alt="${photo.index===0?'Fő kép':`${photo.index+1}. fénykép`}" loading="lazy">${photo.expired?`<button type="button" class="property-photo-renew" data-photo-renew data-photo-id="${esc(photo.id)}"${busy?' disabled':''}>Újravásárlás</button>`:''}<div class="property-photo-caption"><div class="property-photo-number"><strong>${photo.index===0?'Fő kép':`${photo.index+1}. kép`}</strong>${photo.isPaid?`<span class="property-photo-unit-price">1 kredit (${esc(formatCreditPrice(1))})</span>`:''}</div><span>${esc(photo.name)}</span>${photo.expired?'<small class="property-photo-expired-label">Lejárt kép</small>':photo.expiresAt?`<small>Érvényes: ${esc(new Date(photo.expiresAt).toLocaleDateString('hu-HU'))}</small>`:photo.local?`<small>${photo.uploaded?'Feltöltve, mentésre vár':'Mentéskor töltjük fel'}</small>`:''}</div><div class="property-photo-actions"><button type="button" data-photo-drag data-photo-id="${esc(photo.id)}" aria-label="${photo.index+1}. kép áthelyezése húzással; Alt és nyílbillentyűkkel is mozgatható"${busy?' disabled':''}>${grip}<span>Átrendezés</span></button><button type="button" data-photo-remove data-photo-id="${esc(photo.id)}" aria-label="${photo.index+1}. kép törlése" title="Kép törlése"${busy?' disabled':''}>${trash}</button></div></li>`;
  container.innerHTML=`<div class="property-photo-heading"><strong>Az ingatlan fényképei</strong><span>${photos.length} kép</span></div><p class="property-photo-help">Az első kép lesz a fő kép. Húzd a képeket a kívánt sorrendbe. JPEG, PNG vagy WebP, képenként legfeljebb 15 MiB és 40 megapixel.</p><h3 class="property-photo-section-title">Ingyenes fényképek hozzáadása</h3><input data-photo-files class="property-photo-file-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Fényképek kiválasztása a szabad képhelyekre"${busy||!free?' disabled':''}><ol class="property-photo-list"><li class="property-photo-upload-slot"><button type="button" data-photo-select${busy||!free?' disabled':''}><span aria-hidden="true">＋</span><strong>${free} db kép feltöltése</strong></button></li>${photos.map(photoMarkup).join('')}</ol><section class="property-photo-paid"><h3 class="property-photo-section-title">Fizetett képek hozzáadása</h3><p>1 kép ára 1 kredit (${esc(formatCreditPrice(1))})/kép fél évre. Legfeljebb 100 fizetett képet adhatsz hozzá.</p><input data-photo-paid-files class="property-photo-file-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Fizetett képek kiválasztása"${busy||photos.length===MAX_PROPERTY_PHOTOS?' disabled':''}><button type="button" data-photo-paid-select${busy||photos.length===MAX_PROPERTY_PHOTOS?' disabled':''}>Fizetett képek kiválasztása</button>${plan.cost>0?`<p class="property-photo-cost"><strong>${plan.cost} fizetett kép: ${plan.cost} kredit (${esc(formatCreditPrice(plan.cost))}) fél évre.</strong></p><label class="property-photo-consent"><input data-photo-consent type="checkbox"${plan.consented?' checked':''}${busy?' disabled':''}>Jóváhagyom a ${plan.cost} kredit (${esc(formatCreditPrice(plan.cost))}) felhasználását a hirdetés mentésekor.</label>`:''}</section>${progress?`<div class="property-photo-upload-progress" data-photo-progress role="progressbar" aria-label="Fényképek feltöltése" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}" aria-valuetext="${progress.completed} / ${progress.total} kép feltöltve">${progressContent}</div>`:''}<p class="property-photo-status${message?' is-error':''}" role="${message?'alert':'status'}">${esc(message)}</p>`;
  if(focusId){const button=container.querySelector(`button[data-photo-id="${focusId}"]${focusRemove?'[data-photo-remove]':'[data-photo-drag]'}:not(:disabled)`);button?.focus({preventScroll:true});}else if(focusConsent)container.querySelector('[data-photo-consent]')?.focus({preventScroll:true});
 };
 session.onViewChange(render);
 const attempt=promise=>Promise.resolve(promise).catch(reason=>{if(alive){message=reason.message||'A fényképek módosítása nem sikerült.';render();}});
 const change=event=>{if(event.target.matches('[data-photo-files]')){message='';attempt(session.addFiles(event.target.files));}if(event.target.matches('[data-photo-paid-files]')){message='';attempt(session.addPaidFiles(event.target.files));}if(event.target.matches('[data-photo-consent]')){message='';attempt(session.confirmCapacity(event.target.checked));}};
 const click=event=>{if(suppressClick){event.preventDefault();suppressClick=false;return;}const target=event.target.closest('button');if(!target||!container.contains(target))return;if(target.hasAttribute('data-photo-select'))container.querySelector('[data-photo-files]')?.click();if(target.hasAttribute('data-photo-paid-select'))container.querySelector('[data-photo-paid-files]')?.click();if(target.hasAttribute('data-photo-remove')){message='';attempt(session.remove(target.dataset.photoId));}if(target.hasAttribute('data-photo-renew')){message='';attempt(session.renew(target.dataset.photoId));}};
 const keydown=event=>{const target=event.target.closest('[data-photo-drag]');if(!target||!event.altKey||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;event.preventDefault();message='';attempt(session.move(target.dataset.photoId,['ArrowLeft','ArrowUp'].includes(event.key)?-1:1));};
 const targetIndex=(x,y)=>{const node=document.elementFromPoint(x,y)?.closest('.property-photo-item');return node&&container.contains(node)?Number(node.dataset.photoIndex):null;};
 const clearDrag=()=>{if(drag?.node){drag.node.classList.remove('is-dragging');try{drag.handle.releasePointerCapture?.(drag.pointerId);}catch{}}container.querySelectorAll('.is-drop-target').forEach(node=>node.classList.remove('is-drop-target'));drag=null;};
 const pointerdown=event=>{const handle=event.target.closest('[data-photo-drag]');if(!handle||session.isPreparing()||event.button!==0)return;const node=handle.closest('.property-photo-item');drag={id:handle.dataset.photoId,node,handle,pointerId:event.pointerId,x:event.clientX,y:event.clientY,to:Number(node.dataset.photoIndex),moved:false};try{handle.setPointerCapture?.(event.pointerId);}catch{}};
 const pointermove=event=>{if(!drag||drag.pointerId!==event.pointerId)return;if(Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<6&&!drag.moved)return;event.preventDefault();drag.moved=true;drag.node.classList.add('is-dragging');const index=targetIndex(event.clientX,event.clientY);if(index!==null)drag.to=index;container.querySelectorAll('.is-drop-target').forEach(node=>node.classList.remove('is-drop-target'));container.querySelector(`.property-photo-item[data-photo-index="${drag.to}"]`)?.classList.add('is-drop-target');};
 const pointerup=event=>{if(!drag||drag.pointerId!==event.pointerId)return;const finished=drag;clearDrag();if(finished.moved){suppressClick=true;setTimeout(()=>{suppressClick=false;},100);message='';attempt(session.moveTo(finished.id,finished.to));}};
 const pointercancel=()=>clearDrag();
 const dragstart=event=>{const node=event.target.closest('.property-photo-item');if(drag||!node||session.isPreparing()){event.preventDefault();return;}event.dataTransfer.setData('text/plain',node.dataset.photoId);event.dataTransfer.effectAllowed='move';node.classList.add('is-dragging');};
 const dragover=event=>{if(event.target.closest('.property-photo-item'))event.preventDefault();};
 const drop=event=>{const node=event.target.closest('.property-photo-item');if(!node)return;event.preventDefault();const id=event.dataTransfer.getData('text/plain');clearDrag();message='';attempt(session.moveTo(id,Number(node.dataset.photoIndex)));};
 const events={change,click,keydown,pointerdown,pointermove,pointerup,pointercancel,dragstart,dragover,drop,dragend:clearDrag};for(const [name,handler]of Object.entries(events))container.addEventListener(name,handler);
 const cleanup=session.cleanup;session.cleanup=session.dispose=()=>{alive=false;clearDrag();for(const [name,handler]of Object.entries(events))container.removeEventListener(name,handler);cleanup();};
 try{await session.ready;if(!alive)throw cancelled();render();return session;}catch(reason){message=reason.message;if(alive){container.classList.add('property-photo-editor');container.innerHTML=`<p class="property-photo-status is-error" role="alert">${esc(message)}</p>`;}session.cleanup();throw reason;}
}

/** Resume after authentication without mounting or changing the retired editor. */
export async function prepareStoredPropertyPhotos(scopeId,options={}){
 const fallback={images:[...(options.images||[])],photoCapacity:capacity(options.photoCapacity),photoPurchaseCredits:0};
 if(!options.store&&!globalThis.indexedDB?.open){if(propertyPhotoCapacityPlan(fallback.images.length,options.basePhotoCapacity??10,fallback.photoCapacity).cost>0)throw error('A fizetett képekhez hiányzik a jóváhagyás. Nyisd meg újra a fényképszerkesztőt.','PHOTO_CAPACITY_CONSENT_REQUIRED');return fallback;}
 const session=createPropertyPhotoSession({...options,scopeId,onChange:()=>{},onError:()=>{}});try{await session.ready;return await session.prepareForSave();}finally{session.cleanup();}
}
export async function commitStoredPropertyPhotos(scopeId,options={}){if(globalThis.indexedDB?.open)await clearPropertyPhotoDraft(scopeId,options);}
