import {originFromListing} from './onboarding.js';
import {matchComparisonMarkup,matchScoreTitle,matchScoreClass} from './matching-presentation.js';

export const LISTING_ENTRY_STORAGE_KEY='otthonra.listing-entry.v1';
export const LISTING_ENTRY_DRAFT_PAUSE_KEY='otthonra.listing-entry.pause-draft.v1';
const lifetime=24*60*60*1000;
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const num=value=>new Intl.NumberFormat('hu-HU',{maximumFractionDigits:1}).format(Number(value)||0);
const present=value=>value!==null&&value!==undefined&&value!=='';
const symbol=kind=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${kind==='property'?'m3 10 9-7 9 7v11h-6v-7H9v7H3Z':'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z'}"/></svg>`;
const opposite=kind=>kind==='property'?'search':kind==='search'?'property':null;

/** Authentication return state contains only public source identity, never an entity payload or private IDs. */
export function listingEntryIntent(value,now=Date.now()){
 if(!value||typeof value!=='object'||Array.isArray(value)||!originFromListing(value.sourceKind,value.key)||value.targetKind!==opposite(value.sourceKind)||value.mode!=='login'||typeof value.id!=='string'||!/^[a-z0-9-]{1,100}$/i.test(value.id)||!Number.isFinite(value.createdAt)||value.createdAt>now+60000||now-value.createdAt>lifetime)return null;
 return {id:value.id,sourceKind:value.sourceKind,key:value.key,targetKind:value.targetKind,mode:'login',createdAt:value.createdAt};
}
export function createListingEntryIntent(sourceKind,key,targetKind,now=Date.now()){
 const id=globalThis.crypto?.randomUUID?.()||'entry-'+now.toString(36)+'-'+Math.random().toString(36).slice(2);
 return listingEntryIntent({id,sourceKind,key,targetKind,mode:'login',createdAt:now},now);
}
export function loadListingEntryIntent(storage=globalThis.sessionStorage,now=Date.now()){
 try{const raw=storage?.getItem(LISTING_ENTRY_STORAGE_KEY);return typeof raw==='string'&&raw.length<=1000?listingEntryIntent(JSON.parse(raw),now):null;}catch{return null;}
}
export function saveListingEntryIntent(value,storage=globalThis.sessionStorage){
 const intent=listingEntryIntent(value);if(!intent)throw new Error('A hirdetés nem nyitható meg.');
 if(!storage?.setItem)throw new Error('A folytatáshoz engedélyezd a böngésző helyi tárolását.');
 storage.setItem(LISTING_ENTRY_STORAGE_KEY,JSON.stringify(intent));return intent;
}
export function clearListingEntryIntent(id,storage=globalThis.sessionStorage){
 const current=loadListingEntryIntent(storage);if(id&&current?.id!==id)return false;
 try{storage?.removeItem(LISTING_ENTRY_STORAGE_KEY);return true;}catch{return false;}
}
export function pauseEntryDraftAuth(paused,storage=globalThis.sessionStorage,now=Date.now()){
 try{if(!storage?.setItem||!storage?.removeItem)return false;if(paused)storage.setItem(LISTING_ENTRY_DRAFT_PAUSE_KEY,String(now));else storage.removeItem(LISTING_ENTRY_DRAFT_PAUSE_KEY);return true;}catch{return false;}
}
export function entryDraftAuthPaused(storage=globalThis.sessionStorage,now=Date.now()){
 try{const raw=storage?.getItem(LISTING_ENTRY_DRAFT_PAUSE_KEY),at=raw===null?NaN:Number(raw);return Number.isFinite(at)&&at<=now+60000&&now-at<=lifetime;}catch{return false;}
}
export function listingEntryQuestion(kind){return kind==='property'?'Melyik keresésedhez felelhet meg ez az ingatlan?':'Melyik ingatlanod lehet megfelelő ehhez a kereséshez?';}
function safeImage(value){return typeof value==='string'&&(/^https:\/\//i.test(value)||/^\/assets\/[a-z0-9._/-]+$/i.test(value)&&!value.split('/').includes('..'))?value:null;}
function profileFacts(profile){
 const range=(min,max,unit)=>present(min)&&present(max)?`${num(min)}–${num(max)} ${unit}`:present(min)?`${num(min)} ${unit}-től`:present(max)?`${num(max)} ${unit}-ig`:'';
 return [profile.type,profile.kind==='property'&&present(profile.price)?`${num(profile.price)} M Ft`:range(profile.minPrice,profile.maxPrice,'M Ft'),profile.kind==='property'&&present(profile.area)?`${num(profile.area)} m²`:range(profile.minArea,profile.maxArea,'m²'),profile.kind==='property'&&present(profile.rooms)?`${num(profile.rooms)} szoba`:range(profile.minRooms,profile.maxRooms,'szoba')].filter(Boolean).join(' · ');
}
export function listingEntryCardMarkup(row,{busy=false}={}){
 const profile=row?.profile;if(!profile?.id||!['property','search'].includes(profile.kind))return '';
 const score=Math.max(0,Math.min(100,Math.round(Number(row.score)||0))),image=profile.kind==='property'?safeImage(profile.image):null;
 const places=(Array.isArray(profile.locations)?profile.locations:[]).map(value=>typeof value==='string'?value:value?.label).filter(Boolean).join(', ');
 return `<article class="listing-entry-card${row.isActive?' is-active':''}" data-entry-profile="${esc(profile.id)}"><button type="button" class="listing-entry-card-select" data-action="listing-entry-select" data-kind="${profile.kind}" data-id="${esc(profile.id)}"${busy?' disabled':''}>${image?`<img class="listing-entry-card-image" src="${esc(image)}" alt="">`:`<span class="listing-entry-card-icon">${symbol(profile.kind)}</span>`}<span class="listing-entry-active-label">${row.isActive?'Aktív profil':''}</span><strong>${esc(profile.title||'Saját profil')}</strong>${places?`<small class="listing-entry-card-location" title="${esc(places)}">${esc(places)}</small>`:''}<small>${esc(profileFacts(profile))}</small></button><button type="button" class="listing-entry-score ${matchScoreClass(score)}" data-action="listing-entry-score" data-kind="${profile.kind}" data-id="${esc(profile.id)}" aria-label="${score}% egyezés – feltételek megtekintése"${busy?' disabled':''}>${score}% <span aria-hidden="true">ⓘ</span></button></article>`;
}
export function listingEntryMarkup({sourceKind,signedIn=false,summary=null,all=false,items=[],query='',loading=false,error='',busy=false}={}){
 const targetKind=opposite(sourceKind),newText=targetKind==='property'?'+ Új eladó ingatlan':'+ Új keresés';
 if(!signedIn)return `<h2 id="listing-entry-title">${listingEntryQuestion(sourceKind)}</h2><div class="listing-entry-guest-options"><button type="button" class="btn btn-dark listing-entry-guest-choice" data-action="listing-entry-login">${sourceKind==='search'?'Az ingatlanom már szerepel a lakáspiac.com-on.':'Már regisztráltam a keresésemet a lakáspiac.com-on'}</button><button type="button" class="btn btn-orange listing-entry-guest-choice" data-action="listing-entry-new">${sourceKind==='search'?'Regisztrálom az ingatlanomat':'Regisztrálom a keresésemet'}</button></div>`;
 if(summary?.connection?.connected)return '<h2 id="listing-entry-title">Már felvettétek a kapcsolatot</h2><div class="modal-actions"><button type="button" class="btn btn-orange" data-action="listing-entry-view">Megtekintés</button></div>';
 const unavailable=summary?.unavailableReason==='own_listing'?'Ez a saját hirdetésed.':summary?.unavailableReason==='agent_pair_forbidden'?'Ingatlanközvetítők között nem kezdeményezhető érdeklődés.':null;
 const rows=all?items:[summary?.active,...(summary?.alternatives||[])].filter(Boolean),showSearch=all&&Number(summary?.total)>10;
 const visibleProfiles=new Set(rows.filter(row=>row?.profile?.id).map(row=>`${row.profile.kind}:${row.profile.id}`)).size,hasHiddenProfiles=!all&&(summary?.hasMore===true||Number(summary?.total)>visibleProfiles);
 return `<h2 id="listing-entry-title">${listingEntryQuestion(sourceKind)}</h2>${unavailable?`<p>${esc(unavailable)}</p>`:`${showSearch?`<div class="owned-profile-filter is-sticky"><label for="listing-entry-query">Keresés cím szerint</label><input id="listing-entry-query" type="search" value="${esc(query)}" placeholder="Profil címe…" maxlength="120" autocomplete="off"${busy?' disabled':''}></div>`:''}<div class="listing-entry-cards">${rows.map(row=>listingEntryCardMarkup(row,{busy})).join('')}${hasHiddenProfiles?`<button type="button" class="message-profile-more listing-entry-more-card" data-action="listing-entry-more"${busy||loading?' disabled':''}>Továbbiak<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>`:''}</div>${!rows.length&&!loading&&!error?`<p>Még nincs ${targetKind==='property'?'eladó ingatlanod':'keresésed'}.</p>`:''}${loading?'<p role="status">Profilok és egyezések betöltése…</p>':''}${error?`<p class="error-box" role="alert">${esc(error)}</p><button class="btn btn-outline" type="button" data-action="listing-entry-retry">Újrapróbálom</button>`:''}<div class="listing-entry-actions"><button type="button" class="btn btn-orange" data-action="listing-entry-new"${busy?' disabled':''}>${newText}</button>${all&&summary?.hasMore?`<button type="button" class="btn btn-outline" data-action="listing-entry-more"${loading||busy?' disabled':''}>További profilok</button>`:''}</div>`}`;
}
export function listingEntryComparisonMarkup(row,sourceKind){
 return `<h2 id="listing-entry-comparison-title" class="${matchScoreClass(row?.score)}">${esc(matchScoreTitle(row?.score,opposite(sourceKind)))}</h2>${matchComparisonMarkup(row,{otherIsSearch:sourceKind==='search'})}<div class="modal-actions"><button type="button" class="btn btn-outline" data-action="listing-entry-score-back">Vissza</button></div>`;
}
