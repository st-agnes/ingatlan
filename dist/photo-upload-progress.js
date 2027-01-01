// A separate dialog keeps photo work independent of ordinary application modals.
let activeProgress = null;
const processing = new Set(['queued','preparing','processing','selection-saving']);
const terminal = new Set(['selection-done','selection-error','error','done']);
const count = value => Math.max(0, Math.trunc(Number(value) || 0));
export function createPhotoUploadProgress(isCurrent = () => true) {
 let overlay=null,previousFocus=null,observer=null,watching=false,unload=false,currentPhase='',lastTotal=0,scrollStyles=null;
 const backgrounds=new Map();
 const current=()=>{try{return isCurrent()!==false;}catch{return false;}};
 const guardUnload=event=>{event.preventDefault();event.returnValue='';};
 const protectUnload=value=>{if(value===unload)return;unload=value;window[value?'addEventListener':'removeEventListener']('beforeunload',guardUnload);};
 const focus=()=>{if(overlay?.isConnected&&document.activeElement!==overlay)overlay.focus({preventScroll:true});};
 const keyboard=event=>{if(!overlay)return;if(event.key==='Escape'||event.key==='Tab'){event.preventDefault();event.stopImmediatePropagation();focus();}};
 const focusin=event=>{if(overlay&&!overlay.contains(event.target)){event.stopImmediatePropagation();focus();}};
 const pointer=event=>{if(overlay&&!overlay.contains(event.target)){event.preventDefault();event.stopImmediatePropagation();}};
 const lockBackground=()=>{if(!overlay)return;for(const element of document.body.children){if(element===overlay||['SCRIPT','STYLE','LINK'].includes(element.tagName))continue;if(!backgrounds.has(element))backgrounds.set(element,{inert:element.inert===true,inertAttribute:element.hasAttribute('inert'),hidden:element.getAttribute('aria-hidden')});element.inert=true;element.setAttribute('inert','');element.setAttribute('aria-hidden','true');}};
 const inspect=()=>{if(!current())clear();else lockBackground();};
 function clear(){
  if(activeProgress===api)activeProgress=null;
  observer?.disconnect();observer=null;protectUnload(false);
  if(watching){for(const name of ['hashchange','popstate','storage'])window.removeEventListener(name,inspect);window.removeEventListener('pagehide',clear);document.removeEventListener('keydown',keyboard,true);document.removeEventListener('focusin',focusin,true);document.removeEventListener('pointerdown',pointer,true);document.removeEventListener('click',pointer,true);watching=false;}
  const hadOverlay=!!overlay;overlay?.remove();overlay=null;currentPhase='';lastTotal=0;
  for(const [element,state] of backgrounds){element.inert=state.inert;if(state.inertAttribute)element.setAttribute('inert','');else element.removeAttribute('inert');if(state.hidden===null)element.removeAttribute('aria-hidden');else element.setAttribute('aria-hidden',state.hidden);}backgrounds.clear();
  if(scrollStyles){document.documentElement.style.overflow=scrollStyles.html;document.body.style.overflow=scrollStyles.body;scrollStyles=null;}
  if(hadOverlay&&previousFocus?.isConnected&&!previousFocus.closest?.('[inert]'))previousFocus.focus?.({preventScroll:true});previousFocus=null;
 }
 function mount(){
  if(overlay)return;
  if(activeProgress&&activeProgress!==api)activeProgress.clear();activeProgress=api;previousFocus=document.activeElement;scrollStyles={html:document.documentElement.style.overflow,body:document.body.style.overflow};document.documentElement.style.overflow='hidden';document.body.style.overflow='hidden';
  overlay=document.createElement('div');overlay.className='photo-upload-progress-overlay';overlay.setAttribute('data-photo-upload-progress','');overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-labelledby','photo-upload-progress-title');overlay.setAttribute('aria-describedby','photo-upload-progress-warning');overlay.setAttribute('tabindex','-1');
  overlay.innerHTML='<section class="photo-upload-progress-panel"><strong id="photo-upload-progress-title"></strong><p class="photo-upload-progress-status" role="status" aria-live="polite" aria-atomic="true"></p><small class="photo-upload-progress-file" hidden></small><progress max="1" value="0" aria-label="Fényképek feltöltése"></progress><p id="photo-upload-progress-warning">Ne navigálj el az oldalról, amíg a képek töltődnek.</p></section>';
  document.body.appendChild(overlay);lockBackground();watching=true;
  for(const name of ['hashchange','popstate','storage'])window.addEventListener(name,inspect);window.addEventListener('pagehide',clear);
  document.addEventListener('keydown',keyboard,true);document.addEventListener('focusin',focusin,true);document.addEventListener('pointerdown',pointer,true);document.addEventListener('click',pointer,true);
  if(typeof MutationObserver==='function'){observer=new MutationObserver(inspect);observer.observe(document.body,{childList:true});}
  focus();
 }
 function update(value={}){
  if(!current()){clear();return;}
  const phase=value.phase||'uploading';
  if(terminal.has(phase)){if(!phase.startsWith('selection-')||processing.has(currentPhase))clear();return;}
  const total=count(value.total);if(!total){clear();return;}
  const completed=Math.min(total,count(value.completed)),percent=Math.round(completed/total*100),local=processing.has(phase);
  mount();currentPhase=phase;lastTotal=total;
  overlay.querySelector('#photo-upload-progress-title').textContent=phase==='saving'?'Mentjük a hirdetésedet…':local?'Fényképek előkészítése':'Fényképek feltöltése';
  // Parallel uploads can finish out of order. An explicit ordinal belongs to
  // the named source photo, even when more later photos are already durable.
  const currentPhoto=Math.min(total,count(value.current)||completed+1);
  const retry=Number.isSafeInteger(value.retryAttempt)&&Number.isSafeInteger(value.retryLimit)&&value.retryAttempt>=2&&value.retryLimit>=value.retryAttempt?`Újrapróbáljuk a feltöltést (${value.retryAttempt}/${value.retryLimit}). `:'';
  overlay.querySelector('.photo-upload-progress-status').textContent=phase==='saving'?'A képek feltöltődtek, az ingatlan adatait mentjük.':phase==='selection-saving'?'Mentjük az előkészített képeket a böngészőben…':local?`${Math.min(total,count(value.current)).toLocaleString('hu-HU')} / ${total.toLocaleString('hu-HU')} kép előkészítése · ${completed.toLocaleString('hu-HU')} elkészült · ${percent}%`:`${retry}${completed<total?`${currentPhoto.toLocaleString('hu-HU')}. kép feltöltése · `:''}${completed.toLocaleString('hu-HU')} / ${total.toLocaleString('hu-HU')} kép feltöltve · ${percent}%`;
  const filename=overlay.querySelector('.photo-upload-progress-file');filename.textContent=value.name||'';filename.hidden=!value.name;
  const progress=overlay.querySelector('progress');progress.max=total;progress.value=completed;progress.setAttribute('aria-label',local?'Fényképek előkészítése':'Fényképek feltöltése');
  overlay.setAttribute('data-photo-progress-phase',phase);protectUnload(local||phase==='uploading');
 }
 const api={clear,update,saving(){if(overlay)update({completed:lastTotal,total:lastTotal,phase:'saving'});}};return api;
}
