import {loadPropertyPhotoDraft,savePropertyPhotoDraft,clearPropertyPhotoDraft} from './property-photo-drafts.js';
import {DEFAULT_PHOTO_CAPACITY,MAX_PROPERTY_PHOTOS as PHOTO_LIMIT,MAX_PHOTO_UPLOAD_BYTES,normalizePhotoCapacity,photoCapacityCost} from './property-photo-policy.js';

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

export function propertyPhotoCapacityPlan(count,currentCapacity=10,requestedCapacity=currentCapacity){
 if(!Number.isInteger(count)||count<0||count>MAX_PROPERTY_PHOTOS)throw error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fényképet választhatsz.`, 'PHOTO_LIMIT');
 const current=capacity(currentCapacity);
 if(!Number.isInteger(requestedCapacity)||requestedCapacity<10||requestedCapacity>MAX_PROPERTY_PHOTOS)throw error(`A fényképhelyek száma 10 és ${MAX_PROPERTY_PHOTOS} között lehet.`, 'PHOTO_CAPACITY_INVALID');
 const needed=Math.max(count,current,requestedCapacity),desired=needed>10?Math.max(20,needed):10;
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

/** State and upload lifecycle are independent of the DOM; all mutations persist first. */
export function createPropertyPhotoSession({scopeId,images=[],photoCapacity=10,basePhotoCapacity=photoCapacity,ownerKey=null,upload,onChange=()=>{},onError=()=>{},isCurrent=()=>true,signal,store={load:loadPropertyPhotoDraft,save:savePropertyPhotoDraft,clear:clearPropertyPhotoDraft},inspect=inspectPropertyPhoto,objectUrls=globalThis.URL}={}){
 if(typeof scopeId!=='string'||!scopeId.trim())throw error('A fényképekhez hiányzik a piszkozat azonosítója.','PHOTO_SCOPE_REQUIRED');
 let currentOwner=owner(ownerKey),disposed=false,invalidated=false,preparing=false,revision=0,preparedRevision=null,photos=[],requested=capacity(photoCapacity),consented=null,chain=Promise.resolve(),pendingController=null,lastMutationError=null,paidCapacity=capacity(basePhotoCapacity);
 const viewUrls=new Map();let viewChanged=()=>{};
 const current=()=>!disposed&&!invalidated&&!signal?.aborted&&isCurrent();
 const assertCurrent=()=>{if(!current())throw cancelled();};
 const plan=(entries=photos,wanted=requested)=>propertyPhotoCapacityPlan(entries.length,paidCapacity,wanted);
 const urlFor=photo=>{
  if(photo.file){if(!viewUrls.has(photo.id))viewUrls.set(photo.id,objectUrls.createObjectURL(photo.file));return viewUrls.get(photo.id);}
  return photo.thumbnailUrl||photo.url||'';
 };
 const snapshot=()=>({images:photos.map(photo=>photo.file?urlFor(photo):photo.url),photoCapacity:plan().photoCapacity});
 const releaseRemoved=()=>{const ids=new Set(photos.map(photo=>photo.id));for(const [id,url] of viewUrls)if(!ids.has(id)){objectUrls.revokeObjectURL(url);viewUrls.delete(id);}};
 const publish=()=>{if(current()){releaseRemoved();onChange({images:photos.map(photo=>photo.url).filter(Boolean),photoCapacity:plan().photoCapacity});viewChanged();}};
 const report=reason=>{if(current()){onError(reason.message||'A fényképek mentése nem sikerült.',reason);viewChanged(reason);}return reason;};
 const ready=(async()=>{
  const saved=await store.load(scopeId,{ownerKey:currentOwner});assertCurrent();
  if(saved){revision=saved.revision;photos=saved.photos;paidCapacity=Math.max(paidCapacity,capacity(saved.basePhotoCapacity??basePhotoCapacity));requested=Math.max(paidCapacity,capacity(saved.photoCapacity));consented=saved.consentedCapacity??null;}
  else photos=images.map(value=>{const item=typeof value==='string'?{url:value}:value,url=safeUrl(item?.url);if(!url)throw error('Egy korábbi fénykép címe nem használható.','PHOTO_URL_INVALID');return {id:uuid(),file:null,name:'Fénykép',url,thumbnailUrl:safeUrl(item.thumbnailUrl)||url,previewUrl:safeUrl(item.previewUrl)||url};});
  plan();viewChanged();return snapshot();
 })();
 // Report initialization failures even when a caller only awaits an attached view.
 ready.catch(report);
 const persist=async(next,wanted=requested,approval=consented)=>{
  assertCurrent();const nextPlan=plan(next,wanted);
  const consentedCapacity=approval===nextPlan.photoCapacity?approval:null;
  const saved=await store.save(scopeId,{ownerKey:currentOwner,photos:next,photoCapacity:nextPlan.photoCapacity,basePhotoCapacity:paidCapacity,consentedCapacity,revision});assertCurrent();
  revision=saved.revision;photos=saved.photos;requested=nextPlan.photoCapacity;consented=consentedCapacity;publish();
 };
 const change=fn=>{
  const action=chain.then(async()=>{await ready;assertCurrent();if(preparing)throw error('Várd meg a fényképek feltöltését.','PHOTO_UPLOAD_BUSY');const result=await fn();lastMutationError=null;return result;});chain=action.catch(()=>{});return action.catch(reason=>{lastMutationError=reason;throw report(reason);});
 };
 const api={
  ready,
  getImages:()=>snapshot().images,
  getStoredImages:()=>photos.map(photo=>photo.url).filter(Boolean),
  serialize:()=>({images:photos.map(photo=>photo.url).filter(Boolean),photoCapacity:plan().photoCapacity}),
  getPhotoCapacity:()=>plan().photoCapacity,
  getRevision:()=>revision,
  getPlan:()=>({...plan(),consented:plan().cost===0||consented===plan().photoCapacity,confirmed:plan().cost===0||consented===plan().photoCapacity}),
  getPhotos:()=>photos.map((photo,index)=>({id:photo.id,name:photo.name||'Fénykép',src:urlFor(photo),index,local:!!photo.file,uploaded:!!photo.file&&!!photo.url&&photo.uploadedOwnerKey===currentOwner})),
  isPreparing:()=>preparing,
  addFiles:files=>change(async()=>{
   const selected=[...files];if(!selected.length)return;if(photos.length+selected.length>MAX_PROPERTY_PHOTOS)throw error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fényképet választhatsz.`,'PHOTO_LIMIT');
   const additions=[];for(const file of selected){validatePropertyPhotoFile(file);const dimensions=await inspect(file);assertCurrent();additions.push({id:uuid(),file,name:file.name||'Fénykép',type:file.type,size:file.size,...dimensions});}
   await persist([...photos,...additions]);
  }),
  remove:id=>change(async()=>{if(photos.some(photo=>photo.id===id))await persist(photos.filter(photo=>photo.id!==id));}),
  move:(id,direction)=>change(async()=>{const from=photos.findIndex(photo=>photo.id===id),to=from+direction;if(![-1,1].includes(direction)||from<0||to<0||to>=photos.length)return;const next=[...photos];[next[from],next[to]]=[next[to],next[from]];await persist(next);}),
  setPhotoCapacity:value=>change(()=>persist(photos,Math.max(value,paidCapacity))),
  confirmCapacity:value=>change(()=>persist(photos,requested,value===true?plan().photoCapacity:null)),
  async flush(){await chain;await ready;assertCurrent();if(lastMutationError)throw lastMutationError;},
  async validateForSave(){await api.flush();const desired=plan();if(desired.cost>0&&consented!==desired.photoCapacity)throw report(error(`A ${desired.photoCapacity} fényképhelyhez szükséges ${desired.cost} kredit felhasználását külön hagyd jóvá.`,'PHOTO_CAPACITY_CONSENT_REQUIRED'));return api.getPlan();},
  async setOwnerKey(value){
   const next=owner(value);if(currentOwner&&next!==currentOwner){invalidated=true;pendingController?.abort();throw cancelled();}
   return change(async()=>{if(next===currentOwner)return;currentOwner=next;await persist(photos);return snapshot();});
  },
  prepareForSave(){
   const operation=chain.then(async()=>{
   await ready;assertCurrent();if(lastMutationError)throw lastMutationError;
   const desired=plan();if(desired.cost>0&&consented!==desired.photoCapacity)throw report(error(`A ${desired.photoCapacity} fényképhelyhez szükséges ${desired.cost} kredit felhasználását külön hagyd jóvá.`,'PHOTO_CAPACITY_CONSENT_REQUIRED'));
   if(photos.some(photo=>photo.file)&&(!currentOwner||typeof upload!=='function'))throw report(error('A fényképek feltöltéséhez jelentkezz be. A kiválasztott képeket megőriztük.','PHOTO_AUTH_REQUIRED'));
   preparing=true;pendingController=new AbortController();const abort=()=>pendingController?.abort();signal?.addEventListener('abort',abort,{once:true});const capturedOwner=currentOwner;viewChanged();
   try{
    for(let index=0;index<photos.length;index++){
     assertCurrent();if(currentOwner!==capturedOwner)throw cancelled();const photo=photos[index];if(!photo.file||photo.url&&photo.uploadedOwnerKey===capturedOwner)continue;
     const uploadFile=typeof globalThis.File==='function'&&photo.file.name!==photo.name?new File([photo.file],photo.name,{type:photo.type||photo.file.type}):photo.file;
     const uploaded=await upload(uploadFile,{requestId:photo.id,signal:pendingController.signal});assertCurrent();if(currentOwner!==capturedOwner)throw cancelled();
     const url=safeUrl(uploaded?.url);if(!url)throw error('A fényképfeltöltés nem adott használható képcímet. Próbáld újra.','PHOTO_UPLOAD_INVALID');
     const next=[...photos];next[index]={...photo,url,thumbnailUrl:safeUrl(uploaded.thumbnailUrl)||url,previewUrl:safeUrl(uploaded.previewUrl)||url,width:uploaded.width??photo.width,height:uploaded.height??photo.height,uploadedOwnerKey:capturedOwner};await persist(next);
    }
    assertCurrent();preparedRevision=revision;return {images:photos.map(photo=>photo.url),photoCapacity:desired.photoCapacity,revision};
   }catch(reason){throw report(reason);}finally{signal?.removeEventListener('abort',abort);preparing=false;pendingController=null;if(current())viewChanged();}
   });chain=operation.catch(()=>{});return operation;
  },
  async commit(){await chain;await ready;assertCurrent();await store.clear(scopeId,{ownerKey:currentOwner,revision:preparedRevision??revision});revision=0;preparedRevision=null;},
  onViewChange(callback){viewChanged=callback;},
  cleanup(){disposed=true;pendingController?.abort();for(const url of viewUrls.values())objectUrls.revokeObjectURL(url);viewUrls.clear();viewChanged=()=>{};},
  dispose(){api.cleanup();}
 };
 return api;
}

/** Mount one independent photo field. Call commit only after the property save succeeds. */
export async function attachPropertyPhotoEditor(container,options={}){
 if(!container?.ownerDocument)throw error('A fényképszerkesztő helye nem található.','PHOTO_CONTAINER_REQUIRED');
 const session=createPropertyPhotoSession(options),document=container.ownerDocument;let alive=true,message='';
 const render=reason=>{
  if(!alive||options.isCurrent&&options.isCurrent()===false)return;if(reason)message=reason.message||String(reason);
  const focused=document.activeElement,focusId=container.contains(focused)?focused?.dataset?.photoId:null,focusMove=focused?.dataset?.photoMove,focusRemove=focused?.hasAttribute?.('data-photo-remove'),focusConsent=focused?.hasAttribute?.('data-photo-consent');
  const photos=session.getPhotos(),plan=session.getPlan(),busy=session.isPreparing();
  container.classList.add('property-photo-editor');
  container.innerHTML=`<div class="property-photo-heading"><strong>Az ingatlan fényképei</strong><span>${photos.length} / ${plan.currentCapacity} fényképhely</span></div><p class="property-photo-help">Az első kép lesz a fő kép. JPEG, PNG vagy WebP, képenként legfeljebb 15 MiB és 40 megapixel.</p><div class="property-photo-picker"><label>Fényképek hozzáadása<input data-photo-files type="file" multiple accept="image/jpeg,image/png,image/webp"${busy?' disabled':''}></label></div><ol class="property-photo-list">${photos.map(photo=>`<li class="property-photo-item" data-photo-id="${esc(photo.id)}"><img src="${esc(photo.src)}" alt="${photo.index===0?'Fő kép':`${photo.index+1}. fénykép`}" loading="lazy"><div class="property-photo-caption"><strong>${photo.index===0?'Fő kép':`${photo.index+1}. kép`}</strong><span>${esc(photo.name)}</span>${photo.local?`<small>${photo.uploaded?'Feltöltve, mentésre vár':'Mentéskor töltjük fel'}</small>`:''}</div><div class="property-photo-actions"><button type="button" data-photo-move="-1" data-photo-id="${esc(photo.id)}" aria-label="${photo.index+1}. kép előrébb mozgatása"${busy||photo.index===0?' disabled':''}>←</button><button type="button" data-photo-move="1" data-photo-id="${esc(photo.id)}" aria-label="${photo.index+1}. kép hátrébb mozgatása"${busy||photo.index===photos.length-1?' disabled':''}>→</button><button type="button" data-photo-remove data-photo-id="${esc(photo.id)}" aria-label="${photo.index+1}. kép eltávolítása"${busy?' disabled':''}>Eltávolítás</button></div></li>`).join('')}</ol>${photos.length?'':'<p class="property-photo-empty">Fénykép nélkül is elmentheted a hirdetést.</p>'}<details class="property-photo-expansion"${plan.cost>0?' open':''}><summary>További fényképhelyek</summary><p>10 fénykép ingyenes. A 20 helyes keret 10 kredit, minden további hely 1 kredit. A megvett helyek ennél az ingatlannál megmaradnak.</p><label>Fényképhelyek száma<input data-photo-capacity type="number" min="${plan.currentCapacity===10?20:plan.currentCapacity}" max="200" step="1" value="${plan.photoCapacity===10?20:plan.photoCapacity}"${busy?' disabled':''}></label><button type="button" data-photo-expand${busy?' disabled':''}>Bővítés kiválasztása</button>${plan.cost>0?`<p class="property-photo-cost">${photos.length} képhez ${plan.photoCapacity} fényképhelyet választottál. Bővítés: <strong>${plan.cost} kredit</strong>.</p><label class="property-photo-consent"><input data-photo-consent type="checkbox"${plan.consented?' checked':''}${busy?' disabled':''}>Jóváhagyom a ${plan.cost} kredit felhasználását a ${plan.photoCapacity} fényképhelyre a hirdetés mentésekor.</label><button type="button" data-photo-cancel-expansion${busy?' disabled':''}>Bővítés visszavonása</button>`:''}</details><p class="property-photo-status${message?' is-error':''}" role="${message?'alert':'status'}">${esc(message|| (busy?'Fényképek feltöltése…':''))}</p>`;
  if(focusId){const button=container.querySelector(`button[data-photo-id="${focusId}"]${focusRemove?'[data-photo-remove]':focusMove?`[data-photo-move="${focusMove}"]`:''}:not(:disabled)`);(button||container.querySelector(`.property-photo-item[data-photo-id="${focusId}"] button:not(:disabled)`)||container.querySelector('[data-photo-files]'))?.focus({preventScroll:true});}else if(focusConsent)container.querySelector('[data-photo-consent]')?.focus({preventScroll:true});
 };
 session.onViewChange(render);
 const attempt=promise=>Promise.resolve(promise).catch(reason=>{if(alive){message=reason.message||'A fényképek módosítása nem sikerült.';render();}});
 const change=event=>{
  if(event.target.matches('[data-photo-files]')){message='';attempt(session.addFiles(event.target.files));}
  if(event.target.matches('[data-photo-consent]')){message='';attempt(session.confirmCapacity(event.target.checked));}
 };
 const click=event=>{
  const target=event.target.closest('button');if(!target||!container.contains(target))return;
  if(target.hasAttribute('data-photo-remove')){message='';attempt(session.remove(target.dataset.photoId));}
  if(target.hasAttribute('data-photo-move')){message='';attempt(session.move(target.dataset.photoId,Number(target.dataset.photoMove)));}
  if(target.hasAttribute('data-photo-expand')){message='';attempt(session.setPhotoCapacity(Number(container.querySelector('[data-photo-capacity]').value)));}
  if(target.hasAttribute('data-photo-cancel-expansion')){message='';attempt(session.setPhotoCapacity(session.getPlan().currentCapacity));}
 };
 container.addEventListener('change',change);container.addEventListener('click',click);
 const cleanup=session.cleanup;session.cleanup=session.dispose=()=>{alive=false;container.removeEventListener('change',change);container.removeEventListener('click',click);cleanup();};
 try{await session.ready;if(!alive)throw cancelled();render();return session;}catch(reason){message=reason.message;if(alive){container.classList.add('property-photo-editor');container.innerHTML=`<p class="property-photo-status is-error" role="alert">${esc(message)}</p>`;}session.cleanup();throw reason;}
}

/** Resume after authentication without mounting or changing the retired editor. */
export async function prepareStoredPropertyPhotos(scopeId,options={}){
 const fallback={images:[...(options.images||[])],photoCapacity:capacity(options.photoCapacity)};
 if(!options.store&&!globalThis.indexedDB?.open){if(propertyPhotoCapacityPlan(fallback.images.length,options.basePhotoCapacity??10,fallback.photoCapacity).cost>0)throw error('A fényképhelyek bővítéséhez hiányzik a jóváhagyás. Nyisd meg újra a fényképszerkesztőt.','PHOTO_CAPACITY_CONSENT_REQUIRED');return fallback;}
 const session=createPropertyPhotoSession({...options,scopeId,onChange:()=>{},onError:()=>{}});
 try{await session.ready;return await session.prepareForSave();}finally{session.cleanup();}
}
export async function commitStoredPropertyPhotos(scopeId,options={}){if(globalThis.indexedDB?.open)await clearPropertyPhotoDraft(scopeId,options);}
