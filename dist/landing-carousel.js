/** A bounded, keyboard/touch accessible window onto a paged public listing feed. */
export const LANDING_CAROUSEL_BUFFER_LIMIT=60;
export const LANDING_CAROUSEL_WINDOW_LIMIT=11;
export const LANDING_CAROUSEL_AUTO_DELAY=5000;
export const LANDING_CAROUSEL_RESUME_DELAY=10000;

const keyOf=item=>String(item?.sourceKey||item?.key||'');
const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const defaultClock={now:()=>Date.now(),set:(callback,delay)=>setTimeout(callback,delay),clear:timer=>clearTimeout(timer)};

export class LandingCarouselBuffer{
 constructor(items=[],limit=LANDING_CAROUSEL_BUFFER_LIMIT){this.limit=Math.max(LANDING_CAROUSEL_WINDOW_LIMIT,Math.min(LANDING_CAROUSEL_BUFFER_LIMIT,Math.trunc(Number(limit))||LANDING_CAROUSEL_BUFFER_LIMIT));this.items=[];this.index=0;this.append(items);}
 get current(){return this.items[this.index]||null;}
 find(key){return this.items.find(item=>keyOf(item)===key)||null;}
 append(values=[]){
  const known=new Set(this.items.map(keyOf)),incoming=[];
  for(const item of Array.isArray(values)?values.slice(0,this.limit):[]){const key=keyOf(item);if(!key||known.has(key))continue;known.add(key);incoming.push(item);}
  // Keep the current card and its neighbours. Prefer retiring visited history;
  // after a fresh catalogue cycle, retire the farthest queued rows instead.
  let excess=Math.max(0,this.items.length+incoming.length-this.limit);const before=Math.min(excess,Math.max(0,this.index-5));
  if(before){this.items.splice(0,before);this.index-=before;}
  excess-=before;const tail=Math.min(excess,Math.max(0,this.items.length-this.index-6));if(tail)this.items.splice(this.items.length-tail);
  this.items.push(...incoming);
  if(this.items.length>this.limit)this.items.splice(this.limit);
  return incoming.length;
 }
 move(direction=1){if(this.items.length<2)return false;const delta=Math.trunc(Number(direction)||0);if(!delta)return false;this.index=(this.index+delta%this.items.length+this.items.length)%this.items.length;return true;}
 window(fullCount=1){
  if(!this.items.length)return [];
  const count=Math.max(1,Math.min(7,Math.trunc(fullCount)||1)),first=-Math.floor((count-1)/2)-2,last=Math.ceil((count-1)/2)+2;
  const result=[{item:this.current,offset:0}],used=new Set([keyOf(this.current)]);
  for(let distance=1;result.length<Math.min(this.items.length,count+4)&&distance<LANDING_CAROUSEL_WINDOW_LIMIT;distance++)for(const offset of [distance,-distance]){
   if(offset<first||offset>last)continue;
   const item=this.items[(this.index+offset+this.items.length)%this.items.length],key=keyOf(item);if(used.has(key))continue;used.add(key);result.push({item,offset});if(result.length===Math.min(this.items.length,count+4))break;
  }
  return result;
 }
}

/** One timer, suspended rather than caught up after a tab or focus change. */
export function createLandingCarouselPlayback({advance,canRun=()=>true,isActive=()=>true,clock=defaultClock,autoDelay=LANDING_CAROUSEL_AUTO_DELAY,resumeDelay=LANDING_CAROUSEL_RESUME_DELAY}={}){
 let timer=null,manualUntil=0,held=false,paused=false,disposed=false;
 const cancel=()=>{if(timer!==null)clock.clear(timer);timer=null;};
 const schedule=()=>{cancel();if(disposed||held||paused||!isActive())return;timer=clock.set(()=>{timer=null;if(!disposed&&!held&&!paused&&isActive()&&canRun())advance();schedule();},Math.max(autoDelay,manualUntil-clock.now()));};
 return {schedule,cancel,interact(hold=false){manualUntil=clock.now()+resumeDelay;held=hold;schedule();},release(){held=false;manualUntil=clock.now()+resumeDelay;schedule();},toggle(){paused=!paused;schedule();return paused;},get paused(){return paused;},get scheduled(){return timer!==null;},destroy(){disposed=true;cancel();}};
}

/** A single in-flight batch; sparse pages and errors have bounded retry rates. */
export function createLandingCarouselLoader({buffer,loadNextBatch,onUpdate=()=>{},onError=()=>{},isActive=()=>true,clock=defaultClock,hasMore=true}={}){
 let pending=null,controller=null,disposed=false,more=hasMore&&typeof loadNextBatch==='function',retryAt=0,continuation=false,restartPending=false,lastCycleAt=clock.now();
 const load=({restart=false}={})=>{
  if(disposed||typeof loadNextBatch!=='function'||!isActive()||clock.now()<retryAt)return Promise.resolve(false);
  if(pending)return pending;
  if(restart){if(clock.now()-lastCycleAt<60000)return Promise.resolve(false);restartPending=true;lastCycleAt=clock.now();}
  if(!more&&!restartPending)return Promise.resolve(false);
  controller=new AbortController();const own=controller;
  pending=Promise.resolve().then(async()=>{
   let changed=false;
   try{
    for(let page=0;page<2;page++){
     if(disposed||own.signal.aborted||!isActive())return false;
     const batch=await loadNextBatch(own.signal,{restart:restartPending});
     if(disposed||own.signal.aborted||!isActive())return false;
     if(!batch||!Array.isArray(batch.items))throw new Error('Invalid public listing batch');
     restartPending=false;more=batch.hasMore!==false;const added=buffer.append(batch.items);changed=changed||added>0;continuation=!added&&more;onUpdate();
     if(added||!more){retryAt=0;return changed;}
    }
    retryAt=clock.now()+10000;return changed;
   }catch(error){if(!disposed&&!own.signal.aborted){retryAt=clock.now()+15000;onError();}return false;}
   finally{if(controller===own){controller=null;pending=null;}}
  });return pending;
 };
 return {load,get hasMore(){return more;},get loading(){return pending!==null;},get retryAt(){return retryAt;},get needsContinuation(){return continuation;},get canRestart(){return typeof loadNextBatch==='function'&&!more&&clock.now()-lastCycleAt>=60000;},abort(){controller?.abort();},destroy(){disposed=true;controller?.abort();},get disposed(){return disposed;}};
}

/** Fit an entire foreground row and at least half of each flanking preview. */
export function calculateLandingCarouselLayout(width,count=LANDING_CAROUSEL_BUFFER_LIMIT,{orientation='horizontal',height=430,cardHeight=224}={}){
 const available=Math.max(1,Number(width)||320),total=Math.max(0,Math.trunc(Number(count))||0),previewScale=.82,gap=12,inset=2,vertical=orientation==='vertical';
 cardHeight=Math.max(1,Number(cardHeight)||224);
 const axisSize=vertical?Math.max(1,Number(height)||430):available;
 const capacity=vertical?Math.max(1,Math.min(7,Math.floor((axisSize-previewScale*cardHeight+gap-inset*2)/(cardHeight+gap)))):available<660?1:Math.max(1,Math.min(7,Math.floor((available-previewScale*220+gap-inset*2)/(220+gap))));
 const fullCount=Math.min(capacity,Math.max(1,total-2)),cardWidth=vertical?Math.min(260,Math.max(1,available-12)):Math.min(260,Math.max(1,(available-inset*2-(fullCount-1)*gap)/(fullCount+previewScale))),cardExtent=vertical?cardHeight:cardWidth,step=cardExtent+gap;
 const first=-Math.floor((fullCount-1)/2),last=Math.ceil((fullCount-1)/2),center=(first+last)/2,groupExtent=fullCount*cardExtent+(fullCount-1)*gap;
 return {orientation:vertical?'vertical':'horizontal',width:available,axisSize,cardWidth,cardHeight,cardExtent,step,gap,previewScale,fullCount:total?fullCount:0,first,last,center,groupWidth:vertical?cardWidth:groupExtent,groupExtent};
}

/** Continuous geometry makes a preview grow as it is pulled into the row. */
export function landingCarouselSlot(layout,offset){
 const {first,last,center,step,cardExtent,groupExtent,previewScale}=layout;
 const at=slot=>{
  if(slot>=first&&slot<=last)return {position:(slot-center)*step,scale:1,opacity:1,depth:2};
  const after=slot>last,distance=after?slot-last:first-slot;
  return {position:(after?1:-1)*(groupExtent/2+(distance-1)*cardExtent*previewScale),scale:distance===1?previewScale:.68,opacity:distance===1?.7:0,depth:distance===1?1:0};
 };
 const lower=Math.floor(offset),fraction=offset-lower,a=at(lower),b=at(lower+1),mix=field=>a[field]+(b[field]-a[field])*fraction,position=mix('position');
 return {x:layout.orientation==='vertical'?0:position,y:layout.orientation==='vertical'?position:0,position,scale:mix('scale'),opacity:mix('opacity'),depth:mix('depth')};
}
function itemMarkup({item,offset},renderItem){const current=offset===0;return `<div class="landing-carousel-item${current?' is-current is-full':''}" data-carousel-key="${escape(keyOf(item))}" data-carousel-offset="${offset}" role="group" aria-roledescription="dia" aria-label="${escape(item.title||'Hirdetés')}"${current?' aria-current="true"':' aria-hidden="true"'}>${renderItem(item)}</div>`;}
export function landingCarouselMarkup(kind,items=[],renderItem=item=>escape(item?.title||'')){
 const buffer=new LandingCarouselBuffer(items),label=kind==='property'?'Eladó ingatlanok':'Ingatlant keresnek';
 return `<section class="landing-carousel${buffer.items.length<2?' is-single':''}" data-carousel-kind="${escape(kind)}" role="region" aria-roledescription="körhinta" aria-label="${label}"><button type="button" class="landing-carousel-drag-band" data-carousel-drag-band aria-label="Következő hirdetés, húzással is lapozhatsz"></button><div class="landing-carousel-window" tabindex="0" aria-label="${label} – lapozás húzással vagy a billentyűzet nyilaival"><div class="landing-carousel-track">${buffer.window().map(item=>itemMarkup(item,renderItem)).join('')}</div></div><span class="landing-carousel-status" role="status" aria-live="polite"></span></section>`;
}

export function mountLandingCarousel(host,{kind='property',items=[],renderItem,loadNextBatch,onBufferChange=()=>{},isCurrent=()=>true,canAutoAdvance=()=>true,hasMore=true,autoDelay=LANDING_CAROUSEL_AUTO_DELAY,resumeDelay=LANDING_CAROUSEL_RESUME_DELAY,clock=defaultClock}={}){
 if(!host||typeof renderItem!=='function')return {destroy(){},findItem(){return null;},advance(){return false;},getState(){return {items:[],current:null,index:0,loading:false,hasMore:false};}};
 let root=host.matches?.('.landing-carousel')?host:host.querySelector?.('.landing-carousel');
 if(!root){host.innerHTML=landingCarouselMarkup(kind,items,renderItem);root=host.querySelector('.landing-carousel');}
 const viewport=root.querySelector('.landing-carousel-window'),track=root.querySelector('.landing-carousel-track'),status=root.querySelector('.landing-carousel-status'),buffer=new LandingCarouselBuffer(items);
 const document=root.ownerDocument,window=document.defaultView,media=window.matchMedia?.('(prefers-reduced-motion: reduce)'),wide=window.matchMedia?.('(min-width: 1024px)');
 const readLayout=()=>calculateLandingCarouselLayout(viewport.clientWidth||root.clientWidth||320,buffer.items.length,{orientation:wide?.matches&&root.closest('.landing-home')?'vertical':'horizontal',height:viewport.clientHeight||430,cardHeight:parseFloat(window.getComputedStyle(root).getPropertyValue('--landing-card-height'))||224});
 let disposed=false,pageActive=true,pointer=null,dragging=false,suppressClickUntil=0,dragProgress=0,layout=readLayout();
 const removers=[];
 const listen=(target,type,handler,options)=>{target?.addEventListener?.(type,handler,options);removers.push(()=>target?.removeEventListener?.(type,handler,options));};
 const active=()=>!disposed&&isCurrent()&&pageActive&&root.isConnected&&document.visibilityState!=='hidden';
 const announce=(text,error=false)=>{if(status){status.textContent=text;status.classList.toggle('is-error',error);}};
 const updateBuffer=()=>onBufferChange(buffer.items.slice());
 const position=(element,offset)=>{const slot=landingCarouselSlot(layout,offset);element.style.setProperty('--carousel-x',`${slot.x}px`);element.style.setProperty('--carousel-y',`${slot.y}px`);element.style.setProperty('--carousel-scale',String(slot.scale));element.style.setProperty('--carousel-opacity',String(slot.opacity));element.style.zIndex=String(Math.round(slot.depth*10));};
 const paint=(shift=0)=>{
  if(disposed)return;
  const nextLayout=readLayout();
  if(pointer&&nextLayout.orientation!==layout.orientation)resetPointer();
  layout=nextLayout;
  root.style.setProperty('--landing-carousel-card-width',`${layout.cardWidth}px`);root.dataset.carouselOrientation=layout.orientation;root.dataset.carouselFullCount=String(layout.fullCount);root.dataset.carouselMotion=media?.matches?'reduced':'normal';
  const old=new Map([...track.children].map(element=>[element.dataset.carouselKey,element])),windowItems=buffer.window(layout.fullCount),wanted=new Set(windowItems.map(({item})=>keyOf(item))),prepared=[];
  for(const [key,element]of old)if(!wanted.has(key))element.remove();
  for(const value of windowItems){
   const key=keyOf(value.item),offset=value.offset,current=offset===0,full=offset>=layout.first&&offset<=layout.last;let element=old.get(key);
   if(!element){const template=document.createElement('template');template.innerHTML=itemMarkup(value,renderItem);element=template.content.firstElementChild;element.classList.add('is-positioning');position(element,offset+shift-dragProgress);track.append(element);prepared.push(element);}
   else if(shift&&Math.abs(Number(element.dataset.carouselOffset)-offset)>1){element.classList.add('is-positioning');position(element,offset+shift-dragProgress);element.style.setProperty('--carousel-opacity','0');prepared.push(element);}
   element.dataset.carouselOffset=String(offset);element.classList.toggle('is-current',current);element.classList.toggle('is-full',full);
   if(offset===layout.first-1)element.dataset.carouselPreview=layout.orientation==='vertical'?'top':'left';else if(offset===layout.last+1)element.dataset.carouselPreview=layout.orientation==='vertical'?'bottom':'right';else delete element.dataset.carouselPreview;
   if(current)element.setAttribute('aria-current','true');else element.removeAttribute('aria-current');
   if(full)element.removeAttribute('aria-hidden');else element.setAttribute('aria-hidden','true');
   for(const control of element.querySelectorAll('a,button,input,[tabindex]')){if(!full){if(!control.hasAttribute('data-carousel-tabindex'))control.dataset.carouselTabindex=control.getAttribute('tabindex')??'';control.setAttribute('tabindex','-1');}else if(control.hasAttribute('data-carousel-tabindex')){const original=control.dataset.carouselTabindex;if(original==='')control.removeAttribute('tabindex');else control.setAttribute('tabindex',original);delete control.dataset.carouselTabindex;}}
   for(const image of element.querySelectorAll('img'))image.draggable=false;
  }
  // Existing nodes never move within the DOM: moving the promoted card to the
  // first child would cancel its native transform transition in Chromium.
  if(prepared.length)void track.offsetWidth;
  for(const element of prepared)element.classList.remove('is-positioning');
  for(const element of track.children)position(element,Number(element.dataset.carouselOffset)-dragProgress);
  root.classList.toggle('is-single',buffer.items.length<2);updateBuffer();
 };
 const loader=createLandingCarouselLoader({buffer,loadNextBatch,hasMore,clock,isActive:active,onUpdate(){paint();announce('');},onError(){announce('A következő hirdetések betöltése most nem sikerült. Hamarosan újrapróbáljuk.',true);}});
 const maybeLoad=()=>{if(buffer.items.length-buffer.index<=Math.max(8,layout.last+3)||buffer.items.length<3||loader.needsContinuation)void loader.load();};
 const advance=(direction=1,{manual=true}={})=>{
  if(!active())return false;if(manual)playback.interact();
  if(Number(direction)>0&&buffer.index===buffer.items.length-1&&loader.hasMore){maybeLoad();return false;}
  if(Number(direction)>0&&buffer.index===buffer.items.length-1&&loader.canRestart)void loader.load({restart:true});
  const moved=buffer.move(direction);if(moved){paint(Math.trunc(Number(direction)||0));if(manual)announce(buffer.current?.title||'Következő hirdetés');}
  maybeLoad();return moved;
 };
 const playback=createLandingCarouselPlayback({advance:()=>advance(1,{manual:false}),clock,autoDelay,resumeDelay,isActive:()=>active()&&!media?.matches,canRun:()=>canAutoAdvance()&&!dragging&&!track.contains(document.activeElement)&&buffer.items.length>1});
 const measure=()=>{if(!disposed)paint();};
 const observer=typeof window.ResizeObserver==='function'?new window.ResizeObserver(measure):null;observer?.observe(viewport);listen(window,'resize',measure);
 const resetPointer=()=>{const old=pointer;pointer=null;dragging=false;dragProgress=0;root.classList.remove('is-dragging');if(old&&viewport.hasPointerCapture?.(old.id))viewport.releasePointerCapture(old.id);playback.release();};
 listen(root,'pointerdown',event=>{if(event.button!==0||pointer)return;const surface=event.target.closest?.('.landing-carousel-item,[data-carousel-drag-band]'),desktopSurface=surface&&root.contains(surface)&&surface.matches('.is-full,[data-carousel-preview],[data-carousel-drag-band]');if(layout.orientation==='vertical'?!desktopSurface:!viewport.contains(event.target))return;pointer={id:event.pointerId,x:event.clientX,y:event.clientY,orientation:layout.orientation,started:clock.now()};playback.interact(true);});
 const movePointer=event=>{
  if(!pointer||event.pointerId!==pointer.id)return;
  if(pointer.orientation!==layout.orientation){resetPointer();paint();return;}
  const dx=event.clientX-pointer.x,dy=event.clientY-pointer.y,along=layout.orientation==='vertical'?dy:dx,across=layout.orientation==='vertical'?dx:dy;
  if(!dragging&&Math.abs(across)>12&&Math.abs(across)>Math.abs(along)){resetPointer();paint();return;}
  if(!dragging&&Math.abs(along)>7&&Math.abs(along)>Math.abs(across)*1.1){dragging=true;root.classList.add('is-dragging');viewport.setPointerCapture?.(event.pointerId);}
  if(dragging){event.preventDefault();dragProgress=Math.max(-1,Math.min(1,-along/layout.step));for(const element of track.children)position(element,Number(element.dataset.carouselOffset)-dragProgress);}
 };
 // A short top drag surface may leave the rail before pointer capture begins.
 // Desktop gestures therefore follow their pointer outside the original target.
 listen(root,'pointermove',event=>{if(pointer?.orientation==='horizontal')movePointer(event);},{passive:false});
 listen(window,'pointermove',event=>{if(pointer?.orientation==='vertical')movePointer(event);},{passive:false});
 const finishPointer=event=>{if(!pointer||event.pointerId!==pointer.id)return;if(pointer.orientation!==readLayout().orientation){resetPointer();paint();return;}const delta=pointer.orientation==='vertical'?event.clientY-pointer.y:event.clientX-pointer.x,elapsed=Math.max(1,clock.now()-pointer.started),shouldMove=dragging&&(Math.abs(delta)>Math.max(28,Math.min(65,layout.axisSize*.18))||Math.abs(delta)/elapsed>.45);if(dragging)suppressClickUntil=clock.now()+400;resetPointer();if(!shouldMove||!advance(delta<0?1:-1))paint();};
 // A touch first captures on the inner link; its bubbling loss during transfer
 // to the viewport does not cancel the user's ongoing swipe.
 listen(root,'pointerup',event=>{if(pointer?.orientation==='horizontal')finishPointer(event);});listen(window,'pointerup',event=>{if(pointer?.orientation==='vertical')finishPointer(event);});const cancelPointer=()=>{resetPointer();paint();};listen(root,'pointercancel',event=>{if(pointer?.orientation==='horizontal'&&event.pointerId===pointer.id)cancelPointer();});listen(window,'pointercancel',event=>{if(pointer?.orientation==='vertical'&&event.pointerId===pointer.id)cancelPointer();});listen(root,'lostpointercapture',event=>{if(pointer&&event.target===viewport&&event.pointerId===pointer.id){resetPointer();paint();}});listen(root,'dragstart',event=>event.preventDefault());
 listen(root,'click',event=>{
  if(clock.now()<suppressClickUntil){event.preventDefault();event.stopPropagation();return;}
  if(layout.orientation==='vertical'&&event.target.closest?.('[data-carousel-drag-band]')){event.preventDefault();event.stopPropagation();advance(1);return;}
  const card=event.target.closest?.('.landing-carousel-item');if(card&&!card.classList.contains('is-full')){event.preventDefault();event.stopPropagation();const offset=Number(card.dataset.carouselOffset);advance(offset<layout.first?-1:1);}
 },true);
 listen(root,'keydown',event=>{const keys=layout.orientation==='vertical'?['ArrowUp','ArrowDown']:['ArrowLeft','ArrowRight'];if(event.altKey||event.metaKey||event.ctrlKey||!keys.includes(event.key))return;event.preventDefault();advance(event.key===keys[1]?1:-1);});
 listen(root,'wheel',()=>playback.interact(),{passive:true});listen(root,'focusin',()=>playback.interact(layout.orientation==='vertical'&&!!pointer));listen(root,'focusout',()=>playback.release());
 const visibility=()=>{playback.cancel();if(!active()){if(pointer){resetPointer();paint();}loader.abort();}else{measure();maybeLoad();playback.schedule();}};
 listen(document,'visibilitychange',visibility);listen(window,'pagehide',()=>{pageActive=false;visibility();});listen(window,'pageshow',()=>{pageActive=true;visibility();});listen(media,'change',()=>{paint();playback.schedule();});listen(wide,'change',measure);
 paint();maybeLoad();playback.schedule();
 return {findItem:key=>buffer.find(key),advance,getState:()=>({items:buffer.items.slice(),current:buffer.current,index:buffer.index,loading:loader.loading,hasMore:loader.hasMore,paused:playback.paused,visible:active(),fullCount:layout.fullCount,orientation:layout.orientation}),destroy(){if(disposed)return;disposed=true;playback.destroy();loader.destroy();observer?.disconnect();for(const remove of removers)remove();pointer=null;root.classList.remove('is-dragging');}};
}
