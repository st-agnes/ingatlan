import test from 'node:test';
import assert from 'node:assert/strict';
import {LandingCarouselBuffer,createLandingCarouselPlayback,createLandingCarouselLoader,landingCarouselMarkup,LANDING_CAROUSEL_BUFFER_LIMIT,LANDING_CAROUSEL_WINDOW_LIMIT,calculateLandingCarouselLayout,landingCarouselSlot} from '../dist/landing-carousel.js';

const item=index=>({sourceKey:`property-${String(index).padStart(64,'0')}`,title:`Hirdetés ${index}`});
const items=(start,count)=>Array.from({length:count},(_,index)=>item(start+index));
function clock(){
 let now=0,id=0;const tasks=new Map();
 return {now:()=>now,set(callback,delay){const key=++id;tasks.set(key,{at:now+delay,callback});return key;},clear(key){tasks.delete(key);},get pending(){return tasks.size;},tick(duration){const end=now+duration;for(;;){const next=[...tasks].filter(([,task])=>task.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;tasks.delete(next[0]);next[1].callback();}now=end;}};
}
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};

test('a long catalogue remains visitable with bounded retained rows and unique DOM windows',()=>{
 const buffer=new LandingCarouselBuffer(items(0,24)),seen=new Set();let cursor=24;
 for(let moves=0;moves<1000;moves++){
  seen.add(buffer.current.sourceKey);
  if(buffer.items.length-buffer.index<=8&&cursor<1000){const count=Math.min(24,1000-cursor);buffer.append(items(cursor,count));cursor+=count;}
  assert.ok(buffer.items.length<=LANDING_CAROUSEL_BUFFER_LIMIT);
  const window=buffer.window();assert.ok(window.length<=LANDING_CAROUSEL_WINDOW_LIMIT);assert.equal(window[0].offset,0);assert.equal(window[0].item,buffer.current);assert.equal(new Set(window.map(({item})=>item.sourceKey)).size,window.length);
  buffer.move(1);
 }
 assert.equal(seen.size,1000,'Bounded retention must not impose a total catalogue cap');
});

test('new batches preserve the current neighbours and are not lost on a fresh catalogue cycle',()=>{
 const buffer=new LandingCarouselBuffer(items(0,60));buffer.append(items(40,44));
 assert.equal(buffer.current.sourceKey,item(0).sourceKey);assert.equal(buffer.items.length,60);
 for(let index=60;index<84;index++)assert.ok(buffer.find(item(index).sourceKey),'All newly fetched rows survive, even when the current card is at the start');
 assert.ok(buffer.find(item(1).sourceKey));assert.ok(buffer.find(item(2).sourceKey));
 buffer.move(40);const current=buffer.current;buffer.append(items(84,24));assert.equal(buffer.current,current);assert.equal(buffer.items.length,60);
 assert.equal(new Set(buffer.items.map(value=>value.sourceKey)).size,60,'Overlap between batches never creates duplicate source cards');
});

test('small catalogues use each source once and larger windows show both neighbours',()=>{
 for(let count=0;count<=7;count++){
  const buffer=new LandingCarouselBuffer(items(0,count));
  assert.equal(buffer.window().length,Math.min(count,5));
  assert.equal(new Set(buffer.window().map(({item})=>item.sourceKey)).size,buffer.window().length);
  if(count>=3)assert.deepEqual(buffer.window().slice(0,3).map(value=>value.offset),[0,1,-1]);
  if(count<2)assert.equal(buffer.move(1),false);
 }
});

test('initial markup keeps the active source first and keyboard/gesture navigation without visible controls',()=>{
 const html=landingCarouselMarkup('property',items(0,20),value=>`<article>${value.title}</article>`);
 assert.equal((html.match(/class="landing-carousel-item/g)||[]).length,5);
 assert.match(html,new RegExp(`class="landing-carousel-item is-current is-full" data-carousel-key="${item(0).sourceKey}" data-carousel-offset="0"`));
 assert.match(html,/aria-roledescription="körhinta"/);assert.equal((html.match(/data-carousel-drag-band/g)||[]).length,1);assert.match(html,/<button type="button" class="landing-carousel-drag-band" data-carousel-drag-band aria-label="Következő hirdetés, húzással is lapozhatsz"><\/button>/);assert.match(html,/lapozás húzással vagy a billentyűzet nyilaival/);assert.doesNotMatch(html,/data-carousel-step|data-carousel-pause|landing-carousel-control/);
 assert.match(landingCarouselMarkup('search',[{sourceKey:'" onclick="bad',title:'<unsafe>'}],()=>'<article>safe</article>'),/data-carousel-key="&quot; onclick=&quot;bad"/);
 assert.doesNotMatch(html,/data-action="onboarding-start"/,'Only supplied card renderers create domain actions');
});

test('automatic playback pauses for held gestures, resumes ten seconds after manual use, and never catches up a hidden tab',()=>{
 const timer=clock();let advances=0,visible=true,focused=false;
 const playback=createLandingCarouselPlayback({clock:timer,advance:()=>advances++,isActive:()=>visible,canRun:()=>!focused});
 playback.schedule();playback.schedule();assert.equal(timer.pending,1);
 timer.tick(4999);assert.equal(advances,0);timer.tick(1);assert.equal(advances,1);
 playback.interact(true);timer.tick(20000);assert.equal(advances,1);playback.release();timer.tick(9999);assert.equal(advances,1);timer.tick(1);assert.equal(advances,2);
 visible=false;playback.schedule();assert.equal(timer.pending,0);timer.tick(60000);assert.equal(advances,2);
 visible=true;playback.schedule();timer.tick(4999);assert.equal(advances,2);timer.tick(1);assert.equal(advances,3);
 focused=true;playback.schedule();timer.tick(10000);assert.equal(advances,3);focused=false;playback.schedule();timer.tick(5000);assert.equal(advances,4);
 assert.equal(playback.toggle(),true);timer.tick(60000);assert.equal(advances,4);assert.equal(playback.toggle(),false);timer.tick(5000);assert.equal(advances,5);
 playback.destroy();assert.equal(timer.pending,0);playback.schedule();assert.equal(timer.pending,0);
});

test('batch loading coalesces concurrent readers and ignores cancelled late replies',async()=>{
 const buffer=new LandingCarouselBuffer(items(0,16)),wait=deferred();let calls=0,updates=0,active=true,signal;
 const loader=createLandingCarouselLoader({buffer,onUpdate:()=>updates++,isActive:()=>active,loadNextBatch:received=>{calls++;signal=received;return wait.promise;}});
 const first=loader.load(),second=loader.load();assert.equal(first,second);await Promise.resolve();assert.equal(calls,1);assert.equal(loader.loading,true);
 active=false;loader.abort();assert.equal(signal.aborted,true);wait.resolve({items:items(16,24),hasMore:true});assert.equal(await first,false);assert.equal(buffer.items.length,16);assert.equal(updates,0);assert.equal(loader.loading,false);
 loader.destroy();active=true;assert.equal(await loader.load(),false);assert.equal(calls,1);
});

test('sparse pages have a two-page budget and a ten-second cooldown without inventing exhaustion',async()=>{
 const timer=clock(),buffer=new LandingCarouselBuffer(items(0,16));let calls=0;
 const loader=createLandingCarouselLoader({buffer,clock:timer,loadNextBatch:async()=>++calls<3?{items:[],hasMore:true}:{items:items(16,24),hasMore:false}});
 assert.equal(await loader.load(),false);assert.equal(calls,2);assert.equal(loader.hasMore,true);assert.equal(loader.needsContinuation,true);
 await loader.load();assert.equal(calls,2);timer.tick(9999);await loader.load();assert.equal(calls,2);timer.tick(1);assert.equal(await loader.load(),true);assert.equal(calls,3);assert.equal(buffer.items.length,40);assert.equal(loader.hasMore,false);assert.equal(loader.needsContinuation,false);
 await loader.load();assert.equal(calls,3);loader.destroy();
});

test('synchronous failures release the single flight and retry only after the backoff',async()=>{
 const timer=clock(),buffer=new LandingCarouselBuffer(items(0,3));let calls=0,errors=0;
 const loader=createLandingCarouselLoader({buffer,clock:timer,onError:()=>errors++,loadNextBatch:()=>{calls++;if(calls===1)throw new Error('Temporary failure');return Promise.resolve({items:items(3,24),hasMore:false});}});
 assert.equal(await loader.load(),false);assert.equal(loader.loading,false);assert.equal(errors,1);assert.equal(calls,1);
 timer.tick(14999);await loader.load();assert.equal(calls,1);timer.tick(1);assert.equal(await loader.load(),true);assert.equal(calls,2);assert.equal(buffer.items.length,27);loader.destroy();
});

test('finite catalogues can refresh after a minute without polling on every local cycle',async()=>{
 const timer=clock(),buffer=new LandingCarouselBuffer(items(0,3)),options=[];
 const loader=createLandingCarouselLoader({buffer,clock:timer,loadNextBatch:async(signal,option)=>{options.push(option);return {items:option.restart?items(3,24):[],hasMore:false};}});
 await loader.load();assert.equal(options.length,1);assert.equal(loader.hasMore,false);
 for(let index=0;index<10;index++){buffer.move(1);await loader.load({restart:true});}assert.equal(options.length,1);
 timer.tick(59999);assert.equal(loader.canRestart,false);timer.tick(1);assert.equal(loader.canRestart,true);assert.equal(await loader.load({restart:true}),true);assert.deepEqual(options,[{restart:false},{restart:true}]);assert.equal(buffer.items.length,27);assert.equal(loader.canRestart,false);loader.destroy();
});


test('responsive rows fit full cards and leave at least half of both previews unobscured',()=>{
 for(const width of [240,280,300,320,360,390,540,660,720,800,1024,1280,1600,1920,2560]){
  const layout=calculateLandingCarouselLayout(width,60),left=landingCarouselSlot(layout,layout.first-1),right=landingCarouselSlot(layout,layout.last+1),half=layout.cardWidth*layout.previewScale/2;
  if(width<660)assert.equal(layout.fullCount,1);
  else assert.ok(layout.fullCount>=2,`Wide ${width}px windows use multiple full cards`);
  assert.ok(layout.fullCount<=7);assert.ok(layout.groupWidth+half*2<=width+1e-8);
  assert.ok(left.x-half>=-width/2-1e-8);assert.ok(right.x+half<=width/2+1e-8);
  assert.ok((-layout.groupWidth/2)-(left.x-half)>=half-1e-8,'The left preview exposes at least half of its width');
  assert.ok((right.x+half)-layout.groupWidth/2>=half-1e-8,'The right preview exposes at least half of its width');
  for(let offset=layout.first;offset<=layout.last;offset++){const slot=landingCarouselSlot(layout,offset);assert.equal(slot.scale,1);assert.equal(slot.opacity,1);assert.ok(slot.x-layout.cardWidth/2>=-width/2);assert.ok(slot.x+layout.cardWidth/2<=width/2);}
  const buffer=new LandingCarouselBuffer(items(0,60));const mounted=buffer.window(layout.fullCount);assert.equal(mounted.length,layout.fullCount+4);assert.ok(mounted.length<=LANDING_CAROUSEL_WINDOW_LIMIT);assert.equal(mounted[0].offset,0);
  assert.deepEqual(mounted.map(value=>value.offset).sort((a,b)=>a-b),Array.from({length:layout.fullCount+4},(_,index)=>layout.first-2+index));
 }
});

test('preview promotion changes size and position continuously through the drag',()=>{
 for(const width of [300,660,1000,1920]){
  const layout=calculateLandingCarouselLayout(width,60),offset=layout.last+1,start=landingCarouselSlot(layout,offset),middle=landingCarouselSlot(layout,offset-.5),end=landingCarouselSlot(layout,offset-1);
  assert.equal(start.scale,.82);assert.equal(end.scale,1);assert.ok(middle.scale>start.scale&&middle.scale<end.scale);assert.ok(middle.x<start.x&&middle.x>end.x);assert.ok(middle.opacity>start.opacity&&middle.opacity<end.opacity);
  for(let fraction=0;fraction<=1;fraction+=.1){const actual=landingCarouselSlot(layout,offset-fraction);assert.ok(Math.abs(actual.scale-(.82+.18*fraction))<1e-10);}
 }
});

test('small catalogues never fabricate duplicate cards and larger rows keep every visible neighbor on append',()=>{
 for(let count=0;count<15;count++)for(const width of [320,660,1280,2560]){
  const layout=calculateLandingCarouselLayout(width,count),buffer=new LandingCarouselBuffer(items(0,count));
  const window=buffer.window(layout.fullCount);assert.equal(new Set(window.map(({item})=>item.sourceKey)).size,window.length);assert.ok(window.length<=LANDING_CAROUSEL_WINDOW_LIMIT);
 }
 const buffer=new LandingCarouselBuffer(items(0,60));buffer.move(40);const visible=new Set(buffer.window(7).map(({item})=>item.sourceKey));buffer.append(items(60,24));assert.deepEqual(new Set(buffer.window(7).map(({item})=>item.sourceKey)),visible,'A batch never retires a foreground or adjacent preview card');
});


test('vertical rails fit complete cards with half-visible top and bottom previews',()=>{
 assert.equal(calculateLandingCarouselLayout(280,60,{orientation:'vertical',height:650}).cardHeight,224,'Pointer desktops retain the default card height when no responsive override is supplied');
 for(const cardHeight of [224,180])for(const width of [210,240,280,320,400])for(const height of [412,430,480,523,524,600,648,650]){
  const layout=calculateLandingCarouselLayout(width,60,{orientation:'vertical',height,cardHeight}),top=landingCarouselSlot(layout,layout.first-1),bottom=landingCarouselSlot(layout,layout.last+1),half=layout.cardHeight*layout.previewScale/2;
  assert.equal(layout.orientation,'vertical');assert.equal(layout.axisSize,height);assert.equal(layout.cardHeight,cardHeight);assert.ok(layout.cardWidth<=width);
  assert.equal(layout.fullCount,height>=(cardHeight===180?524:648)?2:1,'Both responsive card heights fill the rail while preserving half-visible previews');assert.ok(layout.groupExtent+2*half<=height);
  assert.equal(top.x,0);assert.equal(bottom.x,0);assert.ok(top.y-half>=-height/2);assert.ok(bottom.y+half<=height/2);
  assert.ok(-layout.groupExtent/2-(top.y-half)>=half-1e-8);assert.ok(bottom.y+half-layout.groupExtent/2>=half-1e-8);
  for(let offset=layout.first;offset<=layout.last;offset++){const slot=landingCarouselSlot(layout,offset);assert.equal(slot.scale,1);assert.equal(slot.opacity,1);assert.equal(slot.x,0);assert.ok(slot.y-layout.cardHeight/2>=-height/2);assert.ok(slot.y+layout.cardHeight/2<=height/2);}
  const buffer=new LandingCarouselBuffer(items(0,60));assert.equal(buffer.window(layout.fullCount).length,layout.fullCount+4);
 }
});

test('vertical preview promotion follows the vertical axis continuously without lateral movement',()=>{
 const layout=calculateLandingCarouselLayout(280,60,{orientation:'vertical',height:650}),offset=layout.last+1,start=landingCarouselSlot(layout,offset),middle=landingCarouselSlot(layout,offset-.5),end=landingCarouselSlot(layout,offset-1);
 assert.equal(start.x,0);assert.equal(middle.x,0);assert.equal(end.x,0);assert.ok(start.y>middle.y&&middle.y>end.y);assert.equal(start.scale,.82);assert.ok(Math.abs(middle.scale-.91)<1e-10);assert.equal(end.scale,1);
 for(let count=0;count<=12;count++){const buffer=new LandingCarouselBuffer(items(0,count)),fit=calculateLandingCarouselLayout(240,count,{orientation:'vertical',height:650});assert.equal(new Set(buffer.window(fit.fullCount).map(({item})=>item.sourceKey)).size,buffer.window(fit.fullCount).length);}
});
