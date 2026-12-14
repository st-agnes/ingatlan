/** Shared photo presentation. Importing this module never touches the DOM. */
import {MAX_PROPERTY_PHOTOS} from './property-photo-policy.js';
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const managedPath=/\/property-photos\/[a-f0-9]{32}\/(?:gallery\.webp|thumb\.webp|preview\.jpg)$/i;
const localAsset=/^\/assets\/[a-z0-9._/-]+$/i;

function safePhotoUrl(value){
 if(typeof value!=='string'||value!==value.trim()||/[\\\u0000-\u0020\u007f]/.test(value))return '';
 if(localAsset.test(value)&&!value.split('/').includes('..'))return value;
 // Production images use the configured public HTTPS R2 origin. Recognizing
 // only the owned opaque path also keeps same-origin preview fixtures usable.
 if(value.startsWith('/property-photos/')&&managedPath.test(value))return value;
 try{const parsed=new URL(value);return parsed.protocol==='https:'&&parsed.hostname&&!parsed.username&&!parsed.password?value:'';}catch{return '';}
}

export function safePropertyPhotoUrls(images){
 return (Array.isArray(images)?images:[]).map(safePhotoUrl).filter(Boolean).slice(0,MAX_PROPERTY_PHOTOS);
}

/** Old external/demo URLs remain byte-for-byte unchanged. */
export function propertyPhotoVariants(value){
 const image=safePhotoUrl(value);
 if(!image)return {thumbnail:'',gallery:'',preview:''};
 const parsed=new URL(image,'https://property-photo.invalid');
 if(!managedPath.test(parsed.pathname))return {thumbnail:image,gallery:image,preview:image};
 const variant=name=>{
  if(image.startsWith('/'))return parsed.pathname.replace(/[^/]+$/,name)+parsed.search+parsed.hash;
  const url=new URL(image);url.pathname=url.pathname.replace(/[^/]+$/,name);return url.href;
 };
 return {thumbnail:variant('thumb.webp'),gallery:variant('gallery.webp'),preview:variant('preview.jpg')};
}

export function propertyPhotoThumbnail(value){return propertyPhotoVariants(value).thumbnail;}

/** Render at most five tiles; the full photo list stays with the caller. */
export function renderPropertyPhotoCollage(images,{title='Az ingatlan',context='property'}={}){
 const photos=safePropertyPhotoUrls(images);if(!photos.length)return '';
 const visible=photos.slice(0,5),hidden=photos.length-visible.length;
 return `<div class="property-photo-collage" data-photo-count="${visible.length}" data-photo-gallery-context="${esc(context)}" role="group" aria-label="Az ingatlan képei">${visible.map((image,index)=>{
  const variants=propertyPhotoVariants(image),extra=index===visible.length-1&&hidden>0;
  return `<button type="button" class="property-photo-tile${index===0?' is-primary':''}" data-action="photo-gallery-open" data-photo-index="${index}" data-photo-context="${esc(context)}" aria-haspopup="dialog" aria-label="${esc(title)} – ${index+1}/${photos.length}. kép megnyitása${extra?`, további ${hidden} kép`:''}"><img src="${esc(index===0?variants.gallery:variants.thumbnail)}" alt="${esc(title)} – ${index+1}. kép" ${index===0?'fetchpriority="high"':'loading="lazy"'} decoding="async">${extra?`<span class="property-photo-more" aria-hidden="true">+${hidden}</span>`:''}</button>`;
 }).join('')}</div>`;
}

const galleryIcon=direction=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${direction==='close'?'m6 6 12 12M6 18 18 6':direction==='previous'?'m15 5-7 7 7 7':'m9 5 7 7-7 7'}"/></svg>`;
let activeGalleryClose=null;

/** A separate top-layer dialog leaves any underlying app modal intact. */
export function openPropertyPhotoGallery({images,index=0,title='Az ingatlan képei',opener,onClose}={}){
 const photos=safePropertyPhotoUrls(images),document=globalThis.document;
 if(!photos.length||!document?.body)return ()=>{};
 activeGalleryClose?.();
 const returnFocus=opener||document.activeElement,dialog=document.createElement('dialog');
 dialog.className='property-photo-lightbox';dialog.setAttribute('aria-label',String(title));dialog.setAttribute('aria-modal','true');
 dialog.innerHTML=`<div class="property-photo-lightbox-panel"><header class="property-photo-lightbox-header"><h2>${esc(title)}</h2><p class="property-photo-lightbox-status" role="status" aria-live="polite" aria-atomic="true"></p><button type="button" class="property-photo-lightbox-close" aria-label="Képgaléria bezárása" autofocus>${galleryIcon('close')}</button></header><div class="property-photo-lightbox-stage${photos.length===1?' is-single':''}"><button type="button" class="property-photo-lightbox-previous" aria-label="Előző kép" ${photos.length===1?'hidden':''}>${galleryIcon('previous')}</button><div class="property-photo-lightbox-canvas"><p class="property-photo-lightbox-error" role="status" hidden>A kép most nem tölthető be.</p></div><button type="button" class="property-photo-lightbox-next" aria-label="Következő kép" ${photos.length===1?'hidden':''}>${galleryIcon('next')}</button></div><p class="property-photo-lightbox-hint">${photos.length>1?'A nyilakkal vagy lapozással válthatsz képet. · ':''}Bezárás: Esc</p></div>`;
 const canvas=dialog.querySelector('.property-photo-lightbox-canvas'),status=dialog.querySelector('.property-photo-lightbox-status'),error=dialog.querySelector('.property-photo-lightbox-error'),closeButton=dialog.querySelector('.property-photo-lightbox-close');
 let current=Math.max(0,Math.min(photos.length-1,Math.trunc(Number(index)||0))),currentImage=null,closed=false,pointer=null;
 const previousOverflow=document.documentElement.style.overflow;
 const close=()=>{
  if(closed)return;closed=true;pointer=null;
  if(activeGalleryClose===close)activeGalleryClose=null;
  if(dialog.open&&typeof dialog.close==='function')dialog.close();dialog.remove();
  if(document.documentElement.style.overflow==='hidden')document.documentElement.style.overflow=previousOverflow;
  if(returnFocus?.isConnected!==false)returnFocus?.focus?.({preventScroll:true});
  onClose?.();
 };
 const paint=()=>{
  currentImage?.remove();error.hidden=true;
  const image=document.createElement('img');currentImage=image;image.alt=`${title} – ${current+1}. kép`;image.decoding='async';image.draggable=false;
  image.addEventListener('error',()=>{if(currentImage!==image||closed)return;image.hidden=true;error.hidden=false;});
  image.src=propertyPhotoVariants(photos[current]).gallery;canvas.prepend(image);status.textContent=`${current+1} / ${photos.length}`;
 };
 const move=direction=>{if(closed||photos.length<2)return;current=(current+direction+photos.length)%photos.length;paint();};
 closeButton.addEventListener('click',close);
 dialog.querySelector('.property-photo-lightbox-previous').addEventListener('click',()=>move(-1));
 dialog.querySelector('.property-photo-lightbox-next').addEventListener('click',()=>move(1));
 dialog.addEventListener('cancel',event=>{event.preventDefault();event.stopPropagation();close();});
 dialog.addEventListener('close',close);
 dialog.addEventListener('click',event=>{if(event.target===dialog)close();});
 dialog.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return;}
  if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();event.stopPropagation();move(event.key==='ArrowLeft'?-1:1);return;}
  if(event.key==='Tab'){
   const controls=[...dialog.querySelectorAll('button')].filter(button=>!button.hidden&&!button.disabled),first=controls[0],last=controls.at(-1);
   if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
   else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
  }
 });
 canvas.addEventListener('pointerdown',event=>{if(event.pointerType==='touch'&&event.isPrimary!==false)pointer={id:event.pointerId,x:event.clientX,y:event.clientY};});
 canvas.addEventListener('pointerup',event=>{
  const start=pointer;pointer=null;if(!start||start.id!==event.pointerId)return;
  const dx=event.clientX-start.x,dy=event.clientY-start.y;
  if(Math.abs(dx)>=45&&Math.abs(dx)>Math.abs(dy)*1.25)move(dx<0?1:-1);
 });
 canvas.addEventListener('pointercancel',()=>{pointer=null;});
 document.body.append(dialog);activeGalleryClose=close;document.documentElement.style.overflow='hidden';paint();
 if(typeof dialog.showModal==='function')dialog.showModal();else{dialog.setAttribute('open','');dialog.setAttribute('role','dialog');dialog.classList.add('is-fallback');}
 closeButton.focus({preventScroll:true});return close;
}
