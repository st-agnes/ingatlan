import {loadPropertyPhotoDraft,savePropertyPhotoDraft,clearPropertyPhotoDraft} from './property-photo-drafts.js';
import {DEFAULT_PHOTO_CAPACITY,MAX_PAID_PROPERTY_PHOTOS,MAX_PROPERTY_PHOTOS as PHOTO_LIMIT,MAX_PHOTO_UPLOAD_BYTES,normalizePhotoCapacity,photoCapacityCost} from './property-photo-policy.js';
import {formatCreditPrice} from './credit-pricing.js';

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

export const MAX_PROPERTY_PHOTO_BYTES=MAX_PHOTO_UPLOAD_BYTES;
// Only the older Image fallback needs this decoding bound; originals are resized without a pixel limit.
export const MAX_PROPERTY_PHOTO_PIXELS=40_000_000;
export const MAX_PROPERTY_PHOTO_EDGE=1920;
// Even a modest-size PNG can otherwise take a minute to upload on mobile.
const propertyPhotoOriginalByteLimit=1024*1024;
const propertyPhotoQuality=.85;
const propertyPhotoUploadConcurrency=2;
const acceptedTypes=new Set(['image/jpeg','image/png','image/webp']);
const error=(message,code)=>Object.assign(new Error(message),{code});
const photoDecodeError=()=>error('A fájl nem olvasható fényképként. Válassz másik JPEG, PNG vagy WebP képet.','PHOTO_DECODE_FAILED');
const photoResizeError=()=>error('A böngésző nem tudta átméretezni ezt a fényképet. Próbáld újabb böngészővel vagy válassz másik képet.','PHOTO_RESIZE_UNAVAILABLE');
const photoDimensions=(width,height)=>Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0;
const photoText=(bytes,offset,length)=>String.fromCharCode(...bytes.subarray(offset,offset+length));

export function validatePropertyPhotoFile(file){
 if(!file||!Number.isSafeInteger(file.size)||typeof file.arrayBuffer!=='function'||!acceptedTypes.has(file.type))throw error('JPEG, PNG vagy WebP fényképet válassz.','PHOTO_TYPE_INVALID');
 if(file.size<=0)throw error('Az üres fájl nem tölthető fel.','PHOTO_EMPTY');
 return true;
}

// The first TIFF directory carries orientation. Large metadata payloads are never read in full.
function photoExifOrientation(bytes){
 let start=photoText(bytes,0,6)==='Exif\0\0'?6:0;
 if(bytes.length<start+8)return null;
 const order=photoText(bytes,start,2);if(order!=='II'&&order!=='MM')return null;
 const little=order==='II',view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const u16=offset=>view.getUint16(offset,little),u32=offset=>view.getUint32(offset,little);
 if(u16(start+2)!==42)return null;
 const directory=start+u32(start+4);if(directory<start+8||directory+2>bytes.length)return null;
 const count=u16(directory);if(directory+2+count*12>bytes.length)return null;
 for(let index=0;index<count;index++){
  const offset=directory+2+index*12;if(u16(offset)!==0x112)continue;
  if(u16(offset+2)!==3||u32(offset+4)!==1)return null;
  const orientation=u16(offset+8);return orientation>=1&&orientation<=8?orientation:null;
 }
 return 1;
}

async function propertyPhotoHeader(file){
 if(typeof file.slice!=='function')throw photoDecodeError();
 let readBytes=0,reads=0,orientation=1;
 const read=async(offset,length)=>{
  if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<0||offset+length>file.size||length>65536||(readBytes+=length)>512*1024||++reads>16384)throw photoDecodeError();
  const bytes=new Uint8Array(await file.slice(offset,offset+length).arrayBuffer());if(bytes.length!==length)throw photoDecodeError();return bytes;
 };
 const exif=async(offset,length)=>{
  const value=photoExifOrientation(await read(offset,Math.min(length,65536)));
  // An incomplete EXIF directory cannot safely determine the scaled decoding axis.
  if(value===null)throw photoDecodeError();orientation=value;
 };
 const first=await read(0,Math.min(file.size,32));let width,height;
 if(first[0]===0xff&&first[1]===0xd8){
  let offset=2,complete=false;
  for(let index=0;index<256;index++){
   let marker=await read(offset,2);if(marker[0]!==0xff)throw photoDecodeError();offset++;
   while(marker[1]===0xff){marker=await read(offset++,2);}
   const type=marker[1];offset++;
   if(type===0xda||type===0xd9){complete=true;break;}
   if(type===0x01||type>=0xd0&&type<=0xd7)continue;
   if(type===0x00||type===0xd8)throw photoDecodeError();
   const lengthBytes=await read(offset,2),length=lengthBytes[0]*256+lengthBytes[1];if(length<2||offset+length>file.size)throw photoDecodeError();
   if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(type)){
    if(length<8)throw photoDecodeError();const frame=await read(offset+2,5);height=frame[1]*256+frame[2];width=frame[3]*256+frame[4];
   }else if(type===0xe1&&length>=8){const signature=await read(offset+2,6);if(photoText(signature,0,6)==='Exif\0\0')await exif(offset+2,length-2);}
   offset+=length;
  }
  if(!complete)throw photoDecodeError();
 }else if(first.length>=24&&photoText(first,0,8)==='\x89PNG\r\n\x1a\n'){
  if(photoText(first,12,4)!=='IHDR')throw photoDecodeError();
  const view=new DataView(first.buffer,first.byteOffset,first.byteLength);if(view.getUint32(8)!==13)throw photoDecodeError();width=view.getUint32(16);height=view.getUint32(20);
  let offset=8,complete=false;
  for(let index=0;index<8192;index++){
   const chunk=await read(offset,8),length=new DataView(chunk.buffer).getUint32(0),type=photoText(chunk,4,4);if(offset+12+length>file.size)throw photoDecodeError();
   if(type==='eXIf')await exif(offset+8,length);
   offset+=12+length;if(type==='IEND'){complete=true;break;}
  }
  if(!complete)throw photoDecodeError();
 }else if(first.length>=20&&photoText(first,0,4)==='RIFF'&&photoText(first,8,4)==='WEBP'){
  const end=new DataView(first.buffer,first.byteOffset,first.byteLength).getUint32(4,true)+8;if(end>file.size)throw photoDecodeError();
  let offset=12;
  for(let index=0;offset<end&&index<8192;index++){
   const chunk=await read(offset,8),length=new DataView(chunk.buffer).getUint32(4,true),type=photoText(chunk,0,4);if(offset+8+length+(length%2)>end)throw photoDecodeError();
   if(type==='VP8X'){
    if(length<10)throw photoDecodeError();const frame=await read(offset+8,10);width=1+frame[4]+frame[5]*256+frame[6]*65536;height=1+frame[7]+frame[8]*256+frame[9]*65536;
   }else if(type==='VP8 '&&!width){
    if(length<10)throw photoDecodeError();const frame=await read(offset+8,10);if(frame[3]!==0x9d||frame[4]!==1||frame[5]!==0x2a)throw photoDecodeError();width=(frame[6]+frame[7]*256)&0x3fff;height=(frame[8]+frame[9]*256)&0x3fff;
   }else if(type==='VP8L'&&!width){
    if(length<5)throw photoDecodeError();const frame=await read(offset+8,5);if(frame[0]!==0x2f)throw photoDecodeError();width=1+frame[1]+((frame[2]&0x3f)<<8);height=1+(frame[2]>>6)+(frame[3]<<2)+((frame[4]&0x0f)<<10);
   }else if(type==='EXIF')await exif(offset+8,length);
   offset+=8+length+(length%2);
  }
  if(offset!==end)throw photoDecodeError();
 }else throw photoDecodeError();
 if(!photoDimensions(width,height))throw photoDecodeError();
 return orientation>=5&&orientation<=8?{width:height,height:width}:{width,height};
}

async function propertyPhotoImageFallback(file,header){
 if(header.width*header.height>MAX_PROPERTY_PHOTO_PIXELS||typeof globalThis.Image!=='function'||typeof globalThis.URL?.createObjectURL!=='function')throw photoResizeError();
 const image=new Image(),url=URL.createObjectURL(file);
 try{
  if(typeof image.decode==='function'){image.src=url;await image.decode();}else await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url;});
  return {image,width:image.naturalWidth,height:image.naturalHeight,release(){image.onload=null;image.onerror=null;image.src='';URL.revokeObjectURL(url);}};
 }catch(reason){image.onload=null;image.onerror=null;image.src='';URL.revokeObjectURL(url);throw reason;}
}

async function propertyPhotoDecode(file,header){
 if(typeof globalThis.createImageBitmap==='function'){
  const options={imageOrientation:'from-image'};
  if(Math.max(header.width,header.height)>MAX_PROPERTY_PHOTO_EDGE){options[header.width>=header.height?'resizeWidth':'resizeHeight']=MAX_PROPERTY_PHOTO_EDGE;options.resizeQuality='high';}
  try{
   const bitmap=await globalThis.createImageBitmap(file,options);
   if(bitmap.width*bitmap.height>MAX_PROPERTY_PHOTO_PIXELS){bitmap.close();throw photoResizeError();}
   return {image:bitmap,width:bitmap.width,height:bitmap.height,release(){bitmap.close();}};
  }catch(reason){if(reason?.code)throw reason;if(header.width*header.height>MAX_PROPERTY_PHOTO_PIXELS)throw photoResizeError();}
 }
 return propertyPhotoImageFallback(file,header);
}

async function propertyPhotoEncode(decoded){
 const scale=Math.min(1,MAX_PROPERTY_PHOTO_EDGE/Math.max(decoded.width,decoded.height)),width=Math.max(1,Math.round(decoded.width*scale)),height=Math.max(1,Math.round(decoded.height*scale));
 let canvas;
 try{
  if(typeof globalThis.document?.createElement==='function')canvas=document.createElement('canvas');else if(typeof globalThis.OffscreenCanvas==='function')canvas=new OffscreenCanvas(width,height);else throw photoResizeError();
  canvas.width=width;canvas.height=height;const context=canvas.getContext('2d');if(!context)throw photoResizeError();
  context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(decoded.image,0,0,width,height);
  const encode=type=>typeof canvas.convertToBlob==='function'?canvas.convertToBlob({type,quality:propertyPhotoQuality}):new Promise((resolve,reject)=>{if(typeof canvas.toBlob!=='function'){reject(photoResizeError());return;}canvas.toBlob(resolve,type,propertyPhotoQuality);});
  let file;try{file=await encode('image/webp');}catch{}
  if(!file||file.type!=='image/webp'){
   context.globalCompositeOperation='destination-over';context.fillStyle='#fff';context.fillRect(0,0,width,height);file=await encode('image/jpeg');
  }
  if(!file?.size||!['image/webp','image/jpeg'].includes(file.type)||file.size>MAX_PROPERTY_PHOTO_BYTES)throw photoResizeError();
  return {width,height,file};
 }finally{if(canvas){canvas.width=0;canvas.height=0;}}
}

export async function inspectPropertyPhoto(file){
 validatePropertyPhotoFile(file);let decoded;
 try{
  const header=await propertyPhotoHeader(file);decoded=await propertyPhotoDecode(file,header);
  if(!photoDimensions(decoded.width,decoded.height))throw photoDecodeError();
  if(Math.max(header.width,header.height,decoded.width,decoded.height)<=MAX_PROPERTY_PHOTO_EDGE&&file.size<=propertyPhotoOriginalByteLimit)return {width:decoded.width,height:decoded.height};
  return await propertyPhotoEncode(decoded);
 }catch(reason){if(reason?.code)throw reason;throw photoDecodeError();}
 finally{decoded?.release();}
}

function confirmedActivePhotoRights(value,at=Date.now()){
 if(!value||!Number.isInteger(value.photoCapacity)||value.photoCapacity<10||value.photoCapacity>MAX_PROPERTY_PHOTOS||!Array.isArray(value.photoSlots))throw error('A fényképhelyeket még nem aktiváltuk. Fejezd be a fizetést, majd próbáld újra.','PHOTO_PAYMENT_REQUIRED');
 const slots=normalizeSlots(value.photoSlots),ids=new Set();
 if(slots.length!==value.photoSlots.length||slots.some(slot=>{if(ids.has(slot.id))return true;ids.add(slot.id);return false;})||10+slots.filter(slot=>!expired(slot,at)).length!==value.photoCapacity)throw error('A fényképhelyek szerveroldali visszaigazolása érvénytelen. Próbáld újra.','PHOTO_PAYMENT_REQUIRED');
 return{photoCapacity:value.photoCapacity,photoSlots:slots};
}
/** Originals and their immutable upload receipts stay local until the property acknowledges its save. */
export function createPropertyPhotoSession({scopeId,images=[],photoCapacity=10,basePhotoCapacity=10,photoSlots:initialSlots=null,ownerKey=null,allowOwnerChange=false,upload,onRenew,onProgress=()=>{},onChange=()=>{},onError=()=>{},isCurrent=()=>true,signal,now=Date.now,store={load:loadPropertyPhotoDraft,save:savePropertyPhotoDraft,clear:clearPropertyPhotoDraft},inspect=inspectPropertyPhoto,objectUrls=globalThis.URL}={}){
 if(typeof scopeId!=='string'||!scopeId.trim())throw error('A fényképekhez hiányzik a piszkozat azonosítója.','PHOTO_SCOPE_REQUIRED');
 let currentOwner=owner(ownerKey),disposed=false,invalidated=false,preparing=false,renewing=false,selectionCount=0,selectionProgress=null,selectionNotice=null,revision=0,preparedRevision=null,photos=[],consented=null,consentedCredits=null,chain=Promise.resolve(),pendingController=null,lastMutationError=null,paidCapacity=capacity(basePhotoCapacity),slots=normalizeSlots(initialSlots),progress=null;
 let authoritativeSlots=Array.isArray(initialSlots);const viewUrls=new Map();let viewChanged=()=>{};
 if(authoritativeSlots){const verified=confirmedActivePhotoRights({photoCapacity:10+normalizeSlots(initialSlots).filter(slot=>!expired(slot,now())).length,photoSlots:initialSlots},now());paidCapacity=verified.photoCapacity;slots=verified.photoSlots;}else{paidCapacity=10;slots=null;}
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
 const selectionTo=value=>{selectionProgress=value;if(current()){onProgress({...value,phase:value.phase==='queued'?'preparing':value.phase==='saving'?'selection-saving':value.phase==='error'?'selection-error':value.phase});viewChanged();}};
 const ready=(async()=>{
  const saved=await store.load(scopeId,{ownerKey:currentOwner,allowOwnerChange});assertCurrent();
  if(saved){revision=saved.revision;photos=saved.photos;consented=saved.consentedCapacity??null;consentedCredits=saved.consentedCredits??null;}
  else photos=images.map(value=>{const item=typeof value==='string'?{url:value}:value,url=safeUrl(item?.url);if(!url)throw error('Egy korábbi fénykép címe nem használható.','PHOTO_URL_INVALID');return {id:uuid(),file:null,name:'Fénykép',url,thumbnailUrl:safeUrl(item.thumbnailUrl)||url,previewUrl:safeUrl(item.previewUrl)||url};});
  if(authoritativeSlots){const authoritativeUrls=new Set(images.map(item=>typeof item==='string'?item:item?.url));photos=photos.filter(photo=>!photo.slotId||slots.some(slot=>slot.id===photo.slotId)||authoritativeUrls.has(photo.url));}
  if(!authoritativeSlots)photos=photos.map(photo=>{const{slotId,expiresAt,expired:wasExpired,renewalRequestId,...local}=photo;return local;});
  photos=photos.map(attachSlot);plan();viewChanged();return snapshot();
 })();
 ready.catch(report);
 const persist=async(next,approval=consented,approvedCredits=consentedCredits)=>{
  assertCurrent();const nextPlan=plan(next),authorized=Number.isInteger(approval)&&approval>=10&&Number.isSafeInteger(approvedCredits)&&approvedCredits>=nextPlan.cost,consentedCapacity=authorized?nextPlan.photoCapacity:null,creditApproval=authorized?nextPlan.cost:null;
  const saved=await store.save(scopeId,{ownerKey:currentOwner,photos:next,photoSlots:slots,photoCapacity:nextPlan.photoCapacity,basePhotoCapacity:nextPlan.currentCapacity,consentedCapacity,consentedCredits:creditApproval,revision});assertCurrent();
  revision=saved.revision;photos=saved.photos;consented=consentedCapacity;consentedCredits=creditApproval;publish();
 };
 const change=(fn,{barrier=true,photoSelection=false}={})=>{const action=chain.then(async()=>{await ready;assertCurrent();if(preparing||renewing)throw error('Várd meg a fényképek módosítását.','PHOTO_UPLOAD_BUSY');const result=await fn();if(barrier)lastMutationError=null;return result;});chain=action.catch(()=>{});return action.catch(reason=>{if(photoSelection)reason.photoSelection=true;if(barrier)lastMutationError=reason;throw report(reason);});};
 const add=(files,{paid=false}={})=>{
  // FileList is live: snapshot it before a progress render replaces the picker.
  const selected=[...files];if(!selected.length)return Promise.resolve();
  selectionCount++;if(selectionCount===1){selectionNotice=null;selectionTo({phase:'queued',completed:0,total:selected.length,current:0,name:'',percent:0});}
  const operation=change(async()=>{
   const before=plan(),accepted=paid?selected:selected.slice(0,before.availableSlots),total=accepted.length,approvedBudget=before.cost+(paid?total:0);
   if(total<selected.length){selectionNotice={message:total?`A kiválasztott ${selected.length} képből az első ${total} képet adjuk hozzá. A további ${selected.length-total} kép kimaradt.`:'Már nincs szabad képhely. További képet a fizetett feltöltéssel adhatsz hozzá.',accepted:total,skipped:selected.length-total};if(current())viewChanged();}
   if(!total)return;
   if(photos.length+total>MAX_PROPERTY_PHOTOS)throw error(`Legfeljebb ${MAX_PROPERTY_PHOTOS} fényképet választhatsz.`,'PHOTO_LIMIT');
   const additions=[];
   for(const [index,file] of accepted.entries()){
    selectionTo({phase:'processing',completed:index,total,current:index+1,name:file.name||'Fénykép',percent:Math.round(index/total*100)});
    validatePropertyPhotoFile(file);const {file:optimizedFile,...dimensions}=await inspect(file);assertCurrent();const storedFile=optimizedFile||file;if(storedFile.size>MAX_PROPERTY_PHOTO_BYTES)throw error('A böngésző nem tudta megfelelő méretűre alakítani a fényképet. Válassz másik képet.','PHOTO_RESIZE_UNAVAILABLE');additions.push({id:uuid(),file:storedFile,name:file.name||'Fénykép',type:storedFile.type,size:storedFile.size,...dimensions});
    selectionTo({phase:'processing',completed:index+1,total,current:index+1,name:file.name||'Fénykép',percent:Math.round((index+1)/total*100)});
   }
   selectionTo({phase:'saving',completed:total,total,current:total,name:'',percent:100});
   const next=[...photos,...additions],nextPlan=plan(next);
   if(nextPlan.cost>approvedBudget)throw error('A képhelyek díja időközben megváltozott. Válaszd ki újra a fizetett képeket.','PHOTO_CAPACITY_CONSENT_REQUIRED');
   if(paid)await persist(next,nextPlan.photoCapacity,nextPlan.cost);else await persist(next);
  },{photoSelection:true}).catch(reason=>{selectionTo({...selectionProgress,phase:'error'});throw reason;}).finally(()=>{
   selectionCount--;if(!selectionCount){const failed=selectionProgress?.phase==='error';if(!failed)selectionProgress=null;if(current())onProgress({phase:failed?'selection-error':'selection-done',completed:0,total:0});}if(current())viewChanged();
  });
  chain=operation.catch(()=>{});return operation;
 };
 const moveTo=(id,index)=>change(async()=>{const from=photos.findIndex(photo=>photo.id===id);if(!Number.isInteger(index)||from<0||index<0||index>=photos.length||from===index)return;const next=[...photos],[photo]=next.splice(from,1);next.splice(index,0,photo);await persist(next);});
 const api={
  ready,getImages:()=>snapshot().images,getStoredImages:()=>photos.map(photo=>photo.url).filter(Boolean),serialize:()=>({images:photos.map(photo=>photo.url).filter(Boolean),photoCapacity:plan().photoCapacity,photoPurchaseCredits:plan().cost}),getPhotoCapacity:()=>plan().photoCapacity,getRevision:()=>revision,
  getPlan:()=>({...plan(),consented:plan().cost===0||consented===plan().photoCapacity&&consentedCredits===plan().cost,confirmed:plan().cost===0||consented===plan().photoCapacity&&consentedCredits===plan().cost}),
  getPhotos:()=>{let free=0;return photos.map((photo,index)=>{const isPaid=!!photo.slotId||free++>=10;return {id:photo.id,name:photo.name||'Fénykép',src:urlFor(photo),index,local:!!photo.file,uploaded:!!photo.file&&!!photo.url&&photo.uploadedOwnerKey===currentOwner,slotId:photo.slotId??null,expiresAt:photo.expiresAt??null,expired:!!photo.slotId&&expired(photo,now()),isPaid};});},
  getProgress:()=>progress,getSelectionProgress:()=>selectionProgress?{...selectionProgress}:null,getSelectionNotice:()=>selectionNotice?{...selectionNotice}:null,isSelecting:()=>selectionCount>0,isPreparing:()=>preparing||renewing||selectionCount>0,addFiles:files=>add(files),addPaidFiles:files=>add(files,{paid:true}),moveTo,
  remove:id=>change(async()=>{if(photos.some(photo=>photo.id===id))await persist(photos.filter(photo=>photo.id!==id));}),
  move:(id,direction)=>{const from=photos.findIndex(photo=>photo.id===id);return [-1,1].includes(direction)?moveTo(id,from+direction):Promise.resolve();},
  // Retained for old saved drafts; there is no separate place-purchase control.
  setPhotoCapacity:()=>change(()=>persist(photos)),
  confirmCapacity:value=>change(()=>persist(photos,value===true?plan().photoCapacity:null,value===true?plan().cost:null)),
  async flush(){await chain;await ready;assertCurrent();if(lastMutationError)throw lastMutationError;},
  async validateForSave(){await api.flush();const desired=plan();if(desired.cost>0&&(consented!==desired.photoCapacity||consentedCredits!==desired.cost))throw report(error(`A fizetett képekhez ${desired.cost} kredit (${formatCreditPrice(desired.cost)}) szükséges. Válaszd ki újra a fizetett képeket.`,'PHOTO_CAPACITY_CONSENT_REQUIRED'));return api.getPlan();},
  setActivePhotoRights:property=>change(async()=>{
   if(!currentOwner||property?.ownerId!==currentOwner||typeof property.id!=='string'||!property.id)throw error('A fényképhelyek másik fiókhoz tartoznak.','PHOTO_PAYMENT_REQUIRED');
   const verified=confirmedActivePhotoRights(property,now());slots=verified.photoSlots;paidCapacity=verified.photoCapacity;authoritativeSlots=true;await persist(photos.map(attachSlot));return api.getPlan();
  }),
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
   await ready;assertCurrent();if(lastMutationError)throw lastMutationError;const desired=plan();if(desired.cost>0&&(consented!==desired.photoCapacity||consentedCredits!==desired.cost))throw report(error(`A fizetett képekhez ${desired.cost} kredit (${formatCreditPrice(desired.cost)}) szükséges. Válaszd ki újra a fizetett képeket.`,'PHOTO_CAPACITY_CONSENT_REQUIRED'));
   if(photos.some(photo=>photo.file)&&(!currentOwner||typeof upload!=='function'))throw report(error('A fényképek feltöltéséhez jelentkezz be. A kiválasztott képeket megőriztük.','PHOTO_AUTH_REQUIRED'));
   if(!authoritativeSlots||desired.cost>0)throw report(error('A fényképhelyeket még nem aktiváltuk. Fejezd be a fizetést, majd próbáld újra.','PHOTO_PAYMENT_REQUIRED'));
   preparing=true;pendingController=new AbortController();const abort=()=>pendingController?.abort();signal?.addEventListener('abort',abort,{once:true});
   const capturedOwner=currentOwner,selected=photos.filter(photo=>photo.file).map((photo,index)=>({photo,current:index+1})),total=selected.length;
   const uploadedForOwner=photo=>!!photo.file&&!!photo.url&&photo.uploadedOwnerKey===capturedOwner;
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
      const photo=entry.photo,uploadFile=typeof globalThis.File==='function'&&photo.file.name!==photo.name?new File([photo.file],photo.name,{type:photo.type||photo.file.type}):photo.file;
      const onRetry=({attempt,maxAttempts}={})=>{
       if(activeUploads.get(photo.id)!==detail||!detail.networkPending||!current()||currentOwner!==capturedOwner||pendingController?.signal.aborted||!Number.isSafeInteger(attempt)||!Number.isSafeInteger(maxAttempts)||attempt<2||maxAttempts<attempt)return;
       detail.retryAttempt=attempt;detail.retryLimit=maxAttempts;uploadProgress(detail);
      };
      const uploaded=await upload(uploadFile,{requestId:photo.id,signal:pendingController.signal,onRetry});detail.networkPending=false;delete detail.retryAttempt;delete detail.retryLimit;assertUploadCurrent();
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
   }finally{signal?.removeEventListener('abort',abort);preparing=false;pendingController=null;if(current())viewChanged();}
   });chain=operation.catch(()=>{});return operation;},
  async commit(){await chain;await ready;assertCurrent();await store.clear(scopeId,{ownerKey:currentOwner,revision:preparedRevision??revision});revision=0;preparedRevision=null;},
  onViewChange(callback){viewChanged=callback;},cleanup(){if(current()&&selectionCount>0)onProgress({phase:'selection-done',completed:0,total:0});disposed=true;pendingController?.abort();for(const url of viewUrls.values())objectUrls.revokeObjectURL(url);viewUrls.clear();viewChanged=()=>{};},dispose(){api.cleanup();}
 };
 return api;
}

const trash='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 10v7m4-7v7"/></svg>';
const grip='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01" stroke-linecap="round"/></svg>';

/** One shared picker is used during creation and later editing. */
export async function attachPropertyPhotoEditor(container,options={}){
 if(!container?.ownerDocument)throw error('A fényképszerkesztő helye nem található.','PHOTO_CONTAINER_REQUIRED');
 const session=createPropertyPhotoSession({...options,onError:(text,reason)=>{if(!reason?.photoSelection)options.onError?.(text,reason);}}),document=container.ownerDocument,view=document.defaultView||globalThis;let alive=true,message='',messageIsSelection=false,drag=null,renderedSignature='',selectionPicker='free';
 const render=reason=>{
  if(!alive||options.signal?.aborted||options.isCurrent&&options.isCurrent()===false){clearDrag({focus:false});return;}if(reason){message=reason.message||String(reason);messageIsSelection=reason.photoSelection===true;}
  const focused=document.activeElement,focusId=container.contains(focused)?focused?.dataset?.photoId:null,focusRemove=focused?.hasAttribute?.('data-photo-remove');
  const photos=session.getPhotos(),plan=session.getPlan(),busy=session.isPreparing(),selection=session.getSelectionProgress(),notice=session.getSelectionNotice(),free=plan.availableSlots,canPaid=plan.remainingPaid>0&&photos.length<MAX_PROPERTY_PHOTOS;
  const selectionTitle=selection?(selection.phase==='error'?message||'A képek előkészítése nem sikerült.':selection.phase==='saving'?'Mentjük a képeket a böngészőben…':selection.phase==='processing'?`${selection.current} / ${selection.total} kép előkészítése…`:'Fényképek előkészítése…'):'';
  const selectionText=selection?`${selection.completed} / ${selection.total} kép előkészítve · ${selection.percent}%`:'';
  const selectionContent=selection?`<strong>${esc(selectionTitle)}</strong><span>${esc(selectionText)}</span>${selection.name?`<small>${esc(selection.name)}</small>`:''}<progress max="100" value="${selection.percent}"></progress>`:'';
  const selectionMarkup=selection&&(!options.onProgress||selection.phase==='error')?`<div class="property-photo-selection-progress${selection.phase==='error'?' is-error':''}" data-photo-selection-progress role="progressbar" aria-label="Fényképek előkészítése" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${selection.percent}" aria-valuetext="${esc(selectionTitle+' '+selectionText)}">${selectionContent}</div>`:'';
  const signature=JSON.stringify({selectionError:selection?.phase==='error',photos:photos.map(photo=>[photo.id,photo.src,photo.uploaded,photo.expired,photo.expiresAt]),plan,busy,message,messageIsSelection,notice,selection:!!selection,selectionPicker});
  const existingSelection=container.querySelector('[data-photo-selection-progress]');
  // Network progress is rendered by the floating save panel; keep the editor DOM stable.
  if(signature===renderedSignature){
   if(selection&&existingSelection){existingSelection.innerHTML=selectionContent;existingSelection.classList.toggle('is-error',selection.phase==='error');existingSelection.setAttribute('aria-valuenow',String(selection.percent));existingSelection.setAttribute('aria-valuetext',selectionTitle+' '+selectionText);}
   container.setAttribute('aria-busy',String(busy));return;
  }
  // An asynchronous draft write or upload must retire the preview before replacing its DOM.
  clearDrag({focus:false});
  renderedSignature=signature;container.classList.add('property-photo-editor');container.setAttribute('aria-busy',String(busy));
  const photoMarkup=photo=>`<li class="property-photo-item${photo.expired?' is-expired':''}" data-photo-id="${esc(photo.id)}" data-photo-index="${photo.index}"><img src="${esc(photo.src)}" alt="${photo.index===0?'Fő kép':`${photo.index+1}. fénykép`}" loading="lazy" draggable="false">${photo.expired?`<button type="button" class="property-photo-renew" data-photo-renew data-photo-id="${esc(photo.id)}"${busy?' disabled':''}>Újravásárlás</button>`:''}<div class="property-photo-caption"><div class="property-photo-number"><strong>${photo.index===0?'Fő kép':`${photo.index+1}. kép`}</strong>${photo.isPaid?`<span class="property-photo-unit-price">1 kredit (${esc(formatCreditPrice(1))})</span>`:''}</div><span>${esc(photo.name)}</span>${photo.expired?'<small class="property-photo-expired-label">Lejárt kép</small>':photo.expiresAt?`<small>Érvényes: ${esc(new Date(photo.expiresAt).toLocaleDateString('hu-HU'))}</small>`:photo.local?`<small>${photo.uploaded?'Feltöltve, mentésre vár':'Mentéskor töltjük fel'}</small>`:''}</div><div class="property-photo-actions"><button type="button" data-photo-drag data-photo-id="${esc(photo.id)}" aria-pressed="false" aria-label="${photo.index+1}. kép áthelyezése húzással; Alt és nyílbillentyűkkel is mozgatható"${busy?' disabled':''}>${grip}<span>Átrendezés</span></button><button type="button" data-photo-remove data-photo-id="${esc(photo.id)}" aria-label="${photo.index+1}. kép törlése" title="Kép törlése"${busy?' disabled':''}>${trash}</button></div></li>`;
  const pickerLabel=free?`${free} db ingyenes kép feltöltése`:'Fizetett képek feltöltése';
  const noticeMarkup=notice&&selection?.phase!=='error'?`<p class="property-photo-selection-warning" data-photo-selection-warning role="alert">${esc(notice.message)}</p>`:'';
  const bottomMessage=messageIsSelection||selection?.phase==='error'?'':message;
  container.innerHTML=`<div class="property-photo-heading"><strong>Az ingatlan fényképei</strong><span>${photos.length} kép</span></div><p class="property-photo-help">Az első kép lesz a fő kép. Húzd a képeket a kívánt helyre; telefonon az Átrendezés gombot fogd meg. Billentyűzettel az Alt és a nyilak rendeznek, húzás közben az Escape megszakít. JPEG, PNG vagy WebP képet válassz; a nagy képeket automatikusan webes méretre alakítjuk.</p><h3 class="property-photo-section-title">Fényképek hozzáadása</h3>${noticeMarkup}${selectionMarkup}<input data-photo-files class="property-photo-file-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Fényképek kiválasztása a szabad képhelyekre"${busy||!free?' disabled':''}><input data-photo-paid-files class="property-photo-file-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Fizetett képek kiválasztása"${busy||free>0||!canPaid?' disabled':''}>${plan.cost>0?`<p class="property-photo-cost"><strong>${plan.cost} fizetett kép: ${plan.cost} kredit (${esc(formatCreditPrice(plan.cost))}) fél évre.</strong></p>`:''}<ol class="property-photo-list"><li class="property-photo-upload-slot${free?'':' is-paid'}"><button type="button" ${free?'data-photo-select':'data-photo-paid-select'}${busy||!free&&!canPaid?' disabled':''}><span aria-hidden="true">＋</span><strong>${esc(pickerLabel)}</strong>${free?'':`<small class="property-photo-picker-price">1 kredit (${esc(formatCreditPrice(1))}) / kép fél évre</small>`}</button></li>${photos.map(photoMarkup).join('')}</ol><p class="property-photo-sort-status" data-photo-sort-status role="status" aria-live="polite" aria-atomic="true"></p><p class="property-photo-status${bottomMessage?' is-error':''}" role="${bottomMessage?'alert':'status'}">${esc(bottomMessage)}</p>`;
  if(focusId){const button=container.querySelector(`button[data-photo-id="${focusId}"]${focusRemove?'[data-photo-remove]':'[data-photo-drag]'}:not(:disabled)`);button?.focus({preventScroll:true});}
 };
 session.onViewChange(render);
 const attempt=promise=>Promise.resolve(promise).catch(reason=>{if(alive)render(reason);});
 const change=event=>{
  const input=event.target;
  if(input.matches('[data-photo-files],[data-photo-paid-files]')){const files=[...input.files];input.value='';if(!files.length)return;message='';selectionPicker=input.matches('[data-photo-paid-files]')?'paid':'free';attempt(selectionPicker==='paid'?session.addPaidFiles(files):session.addFiles(files));}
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
 const session=createPropertyPhotoSession({...options,scopeId,onChange:()=>{},onError:()=>{}});try{await session.ready;return await session.prepareForSave();}finally{session.cleanup();}
}
export async function commitStoredPropertyPhotos(scopeId,options={}){if(globalThis.indexedDB?.open)await clearPropertyPhotoDraft(scopeId,options);}
