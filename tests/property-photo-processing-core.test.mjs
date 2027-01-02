import assert from 'node:assert/strict';
import test from 'node:test';
import {findContactAreas,createOcrGray,redactContactAreas,createPhotoFingerprint,findOcrLineCandidates,createOcrLineView,mapOcrLineAreas,mergeContactAreas,filterContactAreasWithContext} from '../dist/property-photo-processing-core.js';

test('a queued canceled photo cannot leave a stale idle timer that terminates the next active worker',async()=>{
 const original={Worker:globalThis.Worker,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout};
 const timers=new Map();let sequence=0,worker;
 class FakeWorker extends EventTarget{
  constructor(){super();worker=this;this.terminated=false;this.hold=false;}
  postMessage(message){this.message=message;if(!this.hold)queueMicrotask(()=>this.complete());}
  complete(){this.dispatchEvent(new MessageEvent('message',{data:{id:this.message.id,type:'result',result:{version:1,variants:[{},{},{}]}}}));}
  terminate(){this.terminated=true;}
 }
 globalThis.Worker=FakeWorker;globalThis.setTimeout=(callback,delay)=>{const id=++sequence;timers.set(id,{callback,delay});return id;};globalThis.clearTimeout=id=>timers.delete(id);
 let api;
 try{
  api=await import(`../dist/property-photo-processing.js?lifecycle=${Date.now()}`);
  const file=new Blob(['synthetic']);await api.processPropertyPhoto(file);
  const oldIdle=[...timers.values()].find(timer=>timer.delay===30000).callback;
  const abort=new AbortController();abort.abort();await assert.rejects(api.processPropertyPhoto(file,{signal:abort.signal}),error=>error.code==='PHOTO_PROCESS_CANCELLED');
  assert.equal([...timers.values()].filter(timer=>timer.delay===30000).length,1,'An early-aborted job replaces rather than leaks the old idle deadline');
  worker.hold=true;const next=api.processPropertyPhoto(file);for(let n=0;n<3;n++)await Promise.resolve();
  oldIdle();assert.equal(worker.terminated,false,'A timer already queued before cancellation cannot kill active OCR');
  worker.complete();await next;const idle=[...timers.values()].find(timer=>timer.delay===30000);assert.ok(idle);idle.callback();assert.equal(worker.terminated,true);assert.equal(timers.size,0);
 }finally{api?.releasePropertyPhotoProcessor();for(const [key,value]of Object.entries(original))if(value===undefined)delete globalThis[key];else globalThis[key]=value;}
});

const rectangle=(left,top,right,bottom)=>({left,top,right,bottom});

for(const square of [false,true])test(`110 queued ${square?'full-size':'small'} photos recycle bounded worker lifetimes without overlapping engines`,async()=>{
 const original=globalThis.Worker,workers=[];let active=0,peak=0;
 class FakeWorker extends EventTarget{
  constructor(){super();workers.push(this);active++;peak=Math.max(peak,active);}
  postMessage(message){queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{id:message.id,type:'result',result:{version:1,width:square?1920:1,height:square?1920:1,variants:[{},{},{}],token:message.id}}})));}
  terminate(){assert.equal(this.stopped,undefined);this.stopped=true;active--;}
 }
 globalThis.Worker=FakeWorker;let api;
 try{
  api=await import(`../dist/property-photo-processing.js?bounded=${square}-${Date.now()}`);
  const file=new Blob(['synthetic']),results=await Promise.all(Array.from({length:110},()=>api.processPropertyPhoto(file)));
  assert.deepEqual(results.map(item=>item.token),Array.from({length:110},(_,index)=>`photo-${index+1}`));
  const perWorker=Math.min(api.PROPERTY_PHOTO_WORKER_FILE_BUDGET,Math.ceil(api.PROPERTY_PHOTO_WORKER_PIXEL_BUDGET/(square?1920*1920:1)));
  assert.equal(workers.length,Math.ceil(110/perWorker));assert.equal(peak,1);
  api.releasePropertyPhotoProcessor();assert.equal(active,0);assert.ok(workers.every(item=>item.stopped));
 }finally{api?.releasePropertyPhotoProcessor();if(original===undefined)delete globalThis.Worker;else globalThis.Worker=original;}
});

function words(fragments){let left=20;return fragments.map(text=>{const width=Math.max(10,text.length*10),word={text,bounds:rectangle(left,30,left+width,60),lineId:1,confidence:100};left+=width+4;return word;});}
const covers=(outer,inner)=>outer.left<=inner.left&&outer.top<=inner.top&&outer.right>=inner.right&&outer.bottom>=inner.bottom;
const inside=(area,x,y)=>x>=area.left&&x<area.right&&y>=area.top&&y<area.bottom;
function image(width,height,color=(x,y)=>[x%256,y%256,(x+y)%256,255]){const data=new Uint8ClampedArray(width*height*4);for(let y=0;y<height;y++)for(let x=0;x<width;x++)data.set(color(x,y),(y*width+x)*4);return {data,width,height};}
const pixel=(image,x,y)=>[...image.data.subarray((y*image.width+x)*4,(y*image.width+x)*4+4)];

for(const fragments of [
 ['+36','(30)','123-4567'],['06','1','234','5678'],['+36-70-123-4567'],['+44','20','7946','0958'],
 ['0036','52','123456'],['30','123','4567'],['Telefon:','12345678'],['seller@example.hu'],['_seller@example.hu'],
 ['seller_@example.hu'],['seller++flat@example.hu'],['seller@xn--example.hu'],['info','@','lakas','.','hu'],
 ['seller.name','+','flat','@','example','.','com']
])test(`contact fragments are covered: ${fragments.join(' ')}`,()=>{
 const input=words(fragments),areas=findContactAreas(input,1920,100),first=fragments[0]==='Telefon:'?input[1]:input[0];
 assert.ok(areas.some(area=>covers(area,first.bounds)&&covers(area,input.at(-1).bounds)));
 for(const area of areas){assert.ok(area.left>=0&&area.top>=0&&area.right<=1920&&area.bottom<=100);assert.ok(area.right>area.left&&area.bottom>area.top);}
});

for(const text of ['52.900.000 Ft','36 000 000 Ft','200 000 000 Ft','+44 20 7946 0958 EUR','2026-12-24','06.01.2026','2026. 12. 24.','30 m2','1000 m²','2,5 szoba','HRSZ: 12345/67','Világos nappali és tágas erkély','seller@@example.hu','seller@example','seller..name@example.hu','seller@example_hu','éseller@example.hu','seller@example.hü','+36 (() --','+1 1234 5678 9012 3456'])test(`ordinary or malformed property text is not a contact: ${text}`,()=>{
 assert.deepEqual(findContactAreas(words(text.split(' ')),1920,100),[]);
});

for(const text of ['+36[30]1234567','70[1234567]'])test(`square brackets are phone grouping punctuation: ${text}`,()=>{
 assert.equal(findContactAreas(words([text]),1920,100).length,1);
});
for(const text of ['70[1234567] Ft','+36[30]1234567 HUF','70[1234567] m²','2026[12]24','30[1000] m2'])test(`bracketed property values retain unit and date guards: ${text}`,()=>{
 assert.deepEqual(findContactAreas(words(text.split(' ')),1920,100),[]);
});

test('lines and physical gaps cannot join unrelated OCR fragments',()=>{
 const row=(text,bounds,lineId)=>({text,bounds,lineId,confidence:100});
 for(const input of [
  [row('seller',rectangle(10,10,80,35),1),row('@',rectangle(84,40,100,65),2),row('example.hu',rectangle(104,40,230,65),2)],
  [row('+36',rectangle(10,10,50,35),1),row('(30)',rectangle(10,40,60,65),2),row('123-4567',rectangle(10,70,110,95),3)],
  [row('seller',rectangle(10,10,80,35),1),row('@example.hu',rectangle(700,10,850,35),1)]
 ])assert.deepEqual(findContactAreas(input,1000,100),[]);
});

test('matching ignores confidence, pads glyphs, clips edges and keeps unrelated words outside',()=>{
 const input=[{text:'Eladó',bounds:rectangle(10,30,70,60),lineId:1,confidence:100},{text:'seller@example.hu',bounds:rectangle(85,30,300,60),lineId:1,confidence:0},{text:'lakás',bounds:rectangle(315,30,380,60),lineId:1,confidence:100}];
 assert.deepEqual(findContactAreas(input,400,100),[rectangle(74,19,311,71)]);
 assert.deepEqual(findContactAreas([{...input[1],bounds:rectangle(-10,-8,120,40)}],100,30),[rectangle(0,0,100,30)]);
 assert.deepEqual(findContactAreas([{...input[1],bounds:rectangle(150,5,200,25)},{...input[1],bounds:rectangle(5,5,5,25)}],100,30),[]);
});

test('padded neighboring detections merge before redaction and retain stable ordering',()=>{
 const input=[{text:'b@example.hu',bounds:rectangle(110,40,220,60),lineId:2,confidence:100},{text:'a@example.hu',bounds:rectangle(10,40,105,60),lineId:1,confidence:100},{text:'+36 30 123 4567',bounds:rectangle(10,100,220,120),lineId:3,confidence:100}];
 assert.deepEqual(findContactAreas(input,300,160),[rectangle(3,33,227,67),rectangle(3,93,227,127)]);
});

test('malformed and excessive OCR input fails with a bounded safe error',()=>{
 const ordinary=words(['word'])[0],canary='private-canary@'+'a'.repeat(250)+'.hu';
 for(const input of [null,[null],[{...ordinary,text:canary}],Array.from({length:4097},()=>ordinary),Array.from({length:130},()=>({...ordinary,text:'a'.repeat(64)})),[{...ordinary,bounds:{...ordinary.bounds,left:NaN}}],[{...ordinary,lineId:null}]]){
  assert.throws(()=>findContactAreas(input,100,100),error=>error.code==='PHOTO_PROCESSING_INVALID'&&!error.message.includes('private-canary')&&!error.cause);
 }
});

test('maximum word-count input and long punctuation runs stay bounded without inventing contacts',()=>{
 const input=Array.from({length:4096},(_,lineId)=>({text:'a'.repeat(255)+'@',bounds:rectangle(1,1,30,20),lineId,confidence:100}));
 assert.deepEqual(findContactAreas(input,100,100),[]);
 const punctuation=words(['a'+'.'.repeat(253)+'@','example.hu']);assert.deepEqual(findContactAreas(punctuation,1920,100),[]);
});

// Deliberately slow independent window/sort reference. Small images exercise
// clamped borders and histogram-group jumps without mirroring the sliding code.
function naiveBackground(source,width,height,vertical){
 const output=new Uint8Array(source.length);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const window=[];for(let offset=-20;offset<=20;offset++)window.push(source[(vertical?Math.max(0,Math.min(height-1,y+offset)):y)*width+(vertical?x:Math.max(0,Math.min(width-1,x+offset)))]);
  window.sort((a,b)=>a-b);output[y*width+x]=window[20];
 }
 return output;
}
function naiveContrast(source,width,height){const background=naiveBackground(naiveBackground(source,width,height,false),width,height,true);return source.map((value,index)=>background[index]<160?value:Math.min(value,Math.max(0,255-12*Math.max(0,value-background[index]))));}
test('41-pixel separable median contrast matches an independent naive oracle at clamped edges',()=>{
 let seed=1729;
 for(const [width,height]of [[1,1],[1,43],[45,1],[7,5],[42,47],[65,43]])for(const pattern of ['noise','checker','bright']){
  const source=new Uint8Array(width*height);
  for(let index=0;index<source.length;index++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;source[index]=pattern==='noise'?seed>>>24:pattern==='checker'?index%2*255:index%7===0?255:190;}
  const rgba=image(width,height,(x,y)=>{const gray=source[y*width+x];return [gray,gray,gray,255];}),original=rgba.data.slice();
  assert.deepEqual(createOcrGray(rgba),naiveContrast(source,width,height),`${width}×${height} ${pattern}`);
  assert.deepEqual(rgba.data,original,'OCR preprocessing never changes public RGBA pixels');
 }
});

test('white and dark transparent lettering both become dark ink on a light OCR matte',()=>{
 for(const white of [false,true]){
  const rgba=image(96,64,(x,y)=>x>=35&&x<39&&y>=10&&y<54?[white?255:0,white?255:0,white?255:0,255]:[120,80,40,0]),original=rgba.data.slice(),gray=createOcrGray(rgba);
  assert.equal(gray[30*96+36],0);assert.equal(gray[30*96+20],255);assert.deepEqual(rgba.data,original);
 }
 const opaque=image(96,64,(x,y)=>x>=35&&x<39&&y>=10&&y<54?[255,255,255,255]:[0,0,0,255]);
 const gray=createOcrGray(opaque);assert.equal(gray[30*96+36],255);assert.equal(gray[30*96+20],0,'Opaque white-on-dark polarity stays intact');
});

test('thin bright strokes over a pale photographic region gain contrast without joining dark ink',()=>{
 const rgba=image(121,85,(x,y)=>{let value=y>65?55:205;if(y>22&&y<60&&(x===35||x===36))value=255;if(y>22&&y<60&&(x===75||x===76))value=0;return [value,value,value,255];}),gray=createOcrGray(rgba);
 assert.equal(gray[40*121+35],0);assert.equal(gray[40*121+75],0);assert.equal(gray[40*121+60],205);
});

function outline(rgba,left,top,width,height,color,thickness=5){
 for(let y=top;y<top+height;y++)for(let x=left;x<left+width;x++)if(x-left<thickness||left+width-x<=thickness||y-top<thickness||top+height-y<=thickness)rgba.data.set(color,(y*rgba.width+x)*4);
}
function strokeLine({kind='white',slope=.2,smallSuffix=false,mixedSuffix=false}={}){
 const rgba=image(960,720,()=>[35,40,45,255]),color=kind==='red'?[255,10,10,255]:[255,255,255,255];
 for(let index=0;index<10;index++)outline(rgba,80+index*65,220+Math.round(index*65*slope),30,60,color);
 if(smallSuffix)for(let index=0;index<2;index++)outline(rgba,735+index*22,250+Math.round(650*slope),16,26,color,3);
 if(mixedSuffix)outline(rgba,745,220+Math.round(650*slope),24,50,kind==='white'?[255,0,0,255]:[255,255,255,255]);
 return rgba;
}

test('automatic color geometry recovers a diagonal line without reading text or changing source pixels',()=>{
 const rgba=strokeLine(),original=rgba.data.slice(),candidates=findOcrLineCandidates(rgba);
 assert.equal(candidates.length,1);const candidate=candidates[0];assert.equal(candidate.kind,'white');assert.equal(candidate.componentCount,10);
 assert.ok(Math.abs(candidate.angle-Math.atan(.2))<.01);assert.ok(candidate.bounds.bottom-candidate.bounds.top<80,'Oriented extents avoid the large diagonal union-box padding');
 assert.ok(candidate.contextBounds.left<candidate.bounds.left&&candidate.contextBounds.right>candidate.bounds.right);
 const view=createOcrLineView(rgba,candidate);assert.ok(view.width<=1536);assert.equal(view.height,96);assert.ok(view.data.some(value=>value<64));
 assert.ok(view.data.subarray(0,view.width*16).every(value=>value===255));assert.deepEqual(rgba.data,original);
});

test('small baseline variations snap to zero and keep nearby smaller unit-shaped components',()=>{
 const rgba=strokeLine({kind:'red',slope:.04,smallSuffix:true}),candidates=findOcrLineCandidates(rgba);
 assert.equal(candidates.length,1);assert.equal(candidates[0].angle,0);assert.ok(candidates[0].contextComponentCount>=2);
 assert.ok(candidates[0].bounds.right>=773,'Smaller suffix components stay inside the tight bounds');
});

test('geometry rejects filled walls and objects, ignores invisible colors, and caps line proposals',()=>{
 for(const rgba of [image(320,240,()=>[255,255,255,255]),image(320,240,()=>[255,0,0,255]),image(320,240,()=>[255,255,255,0])])assert.deepEqual(findOcrLineCandidates(rgba),[]);
 const clutter=image(320,240,(x,y)=>x%4===0&&y%4===0?[255,0,0,255]:[30,30,30,255]);assert.deepEqual(findOcrLineCandidates(clutter),[]);
 const lines=image(960,960,()=>[30,30,30,255]);
 for(let row=0;row<8;row++)for(let column=0;column<8;column++)outline(lines,60+column*70,30+row*110,28,40,row%2?[255,255,255,255]:[255,0,0,255],4);
 const candidates=findOcrLineCandidates(lines);assert.equal(candidates.length,4);assert.ok(candidates.some(c=>c.kind==='red'));assert.ok(candidates.some(c=>c.kind==='white'));
 assert.ok(candidates.every(c=>c.componentCount>=5&&Math.abs(c.angle)<=Math.PI*25/180));
});

test('line rendering keeps mixed-color suffix context and shares the isolated transform',()=>{
 const rgba=strokeLine({kind:'white',slope:0,mixedSuffix:true}),candidate=findOcrLineCandidates(rgba)[0],isolated=createOcrLineView(rgba,candidate),context=createOcrLineView(rgba,candidate,{isolate:false}),joint=createOcrLineView(rgba,candidate,{isolate:'context'});
 assert.deepEqual(context.transform,isolated.transform);assert.deepEqual(joint.transform,isolated.transform);assert.equal(context.width,isolated.width);assert.equal(context.height,isolated.height);
 const t=context.transform,x=Math.round((757-t.u0)*t.scale+t.padding),y=Math.round((224-t.v0)*t.scale+t.padding);
 assert.equal(isolated.data[y*isolated.width+x],255,'The other color is omitted from the isolated view');
 assert.ok(context.data[y*context.width+x]<200,'Original luma preserves the differently colored unit region');
 assert.ok(joint.data[y*joint.width+x]<64,'Joint ink presents the other-colored suffix as black foreground');
});

test('right-hand context keeps a complete multi-glyph unit beyond the former crop edge',()=>{
 const rgba=strokeLine({kind:'white',slope:0});for(let index=0;index<3;index++)outline(rgba,735+index*35,235,25,45,[255,0,0,255],4);
 const candidate=findOcrLineCandidates(rgba).find(candidate=>candidate.kind==='white');assert.ok(candidate);assert.equal(candidate.contextBounds.right,candidate.bounds.right+4*candidate.medianHeight);
 assert.ok(candidate.contextBounds.right>=830,'The whole suffix stays inside the context, including its final glyph');
 const joint=createOcrLineView(rgba,candidate,{isolate:'context'}),t=joint.transform,x=Math.floor((828-t.u0)*t.scale+t.padding),y=Math.floor((250-t.v0)*t.scale+t.padding);
 assert.ok(x<joint.width-t.padding-1,'The suffix is separated from the right interior crop edge');assert.ok(joint.data[y*joint.width+x]<64,'The last differently colored glyph survives rendering');assert.ok(joint.width<=1536);assert.ok(joint.height<=96);
});

test('line view width is capped with uniform scale and supports smaller original images',()=>{
 const rgba=image(1920,200,()=>[255,0,0,255]),candidate={kind:'red',angle:0,medianHeight:10,bounds:rectangle(0,50,1920,60)},view=createOcrLineView(rgba,candidate);
 assert.equal(view.width,1536);assert.ok(view.height<=96);assert.ok(view.transform.scale<1);assert.equal(view.transform.interiorWidth,1504);
 const tiny=createOcrLineView(image(30,20,()=>[255,255,255,255]),{kind:'white',angle:0,medianHeight:5,bounds:rectangle(2,2,20,10)});assert.equal(tiny.height,96);
});

test('deskewed contact rectangles map through all four corners and clip to their source',()=>{
 const rgba=image(400,300),candidate={kind:'red',angle:0,medianHeight:60,bounds:rectangle(100,40,300,100)},view=createOcrLineView(rgba,candidate);
 assert.deepEqual(mapOcrLineAreas([rectangle(16,16,80,80)],view,400,300),[rectangle(100,40,160,100)]);
 const angle=Math.PI/9,rotated=createOcrLineView(rgba,{...candidate,angle}),box=rectangle(20,25,100,75),t=rotated.transform,points=[];
 for(const x of [box.left,box.right])for(const y of [box.top,box.bottom]){const u=t.u0+(x-16)/t.scale,v=t.v0+(y-16)/t.scale;points.push([u*Math.cos(angle)-v*Math.sin(angle),u*Math.sin(angle)+v*Math.cos(angle)]);}
 const expected=rectangle(Math.floor(Math.min(...points.map(p=>p[0]))),Math.floor(Math.min(...points.map(p=>p[1]))),Math.ceil(Math.max(...points.map(p=>p[0]))),Math.ceil(Math.max(...points.map(p=>p[1]))));
 assert.deepEqual(mapOcrLineAreas([box],rotated,400,300),[expected]);
 const edge=createOcrLineView(rgba,{...candidate,bounds:rectangle(0,0,200,60)});assert.deepEqual(mapOcrLineAreas([rectangle(0,0,32,32)],edge,400,300),[rectangle(0,0,15,15)]);
 assert.throws(()=>mapOcrLineAreas([box],view,399,300),error=>error.code==='PHOTO_PROCESSING_INVALID');
});

test('separate OCR passes cannot manufacture contacts by joining repeated line IDs',()=>{
 for(const passes of [[['seller'],['@example.hu']],[['+36 (30)'],['1234567']]]){
  assert.deepEqual(mergeContactAreas(passes.flatMap(pass=>findContactAreas(words(pass),1920,100)),1920,100),[]);
 }
 const areas=[rectangle(-10,10,70,50),rectangle(50,5,120,60),rectangle(180,10,230,50)];
 assert.deepEqual(mergeContactAreas(areas,200,100),[rectangle(0,5,120,60),rectangle(180,10,200,50)]);
 assert.deepEqual(mergeContactAreas(areas.slice().reverse(),200,100),mergeContactAreas(areas,200,100));
});

const contextWord=(text,bounds)=>({text,bounds,lineId:1,confidence:100});
for(const text of ['Ft','HUF','EUR','USD','GBP','m²','m2','nm','millió','million','€','$','%'])test(`an explicit adjacent context unit vetoes an isolated number: ${text}`,()=>{
 const area=rectangle(20,20,280,80),unit=contextWord(text,rectangle(290,35,330,70));assert.deepEqual(filterContactAreasWithContext([area],[unit],600,180),[]);
});

test('context veto accepts amount-plus-unit words and ignores absent, distant, left and different-row units',()=>{
 const area=rectangle(20,20,280,80),before=JSON.stringify(area);
 assert.deepEqual(filterContactAreasWithContext([area],[contextWord('701234567 Ft',rectangle(30,30,330,70))],600,180),[]);
 for(const context of [[],[contextWord('comfort',rectangle(290,35,350,70))],[contextWord('HUFo',rectangle(290,35,350,70))],[contextWord('Ft',rectangle(10,30,30,70))],[contextWord('Ft',rectangle(500,30,540,70))],[contextWord('Ft',rectangle(290,110,330,150))]])assert.deepEqual(filterContactAreasWithContext([area],context,600,180),[area]);
 const second=rectangle(20,110,280,165);assert.deepEqual(filterContactAreasWithContext([area,second],[contextWord('Ft',rectangle(290,35,330,70))],600,180),[second]);assert.equal(JSON.stringify(area),before);
});

test('unrecognized unit-like OCR words keep a contact without lexical or digit guessing',()=>{
 const area=rectangle(20,20,280,100),suffix=rectangle(290,65,330,95);
 for(const text of ['mz','mZ','MZ','amz','mza','mz.','701234567 mz'])assert.deepEqual(filterContactAreasWithContext([area],[contextWord(text,suffix)],600,180),[area]);
 for(const bounds of [rectangle(290,30,330,95),rectangle(290,25,330,50),rectangle(10,65,40,95),rectangle(500,65,530,95),rectangle(290,110,330,140),rectangle(290,90,330,120)])assert.deepEqual(filterContactAreasWithContext([area],[contextWord('mz',bounds)],600,180),[area]);
 assert.deepEqual(filterContactAreasWithContext([area],[contextWord('m2',suffix)],600,180),[]);
 const normalFontArea=rectangle(20,0,280,96);assert.deepEqual(filterContactAreasWithContext([normalFontArea],[contextWord('mz',rectangle(290,33,350,96))],600,180),[normalFontArea]);
 assert.deepEqual(filterContactAreasWithContext([normalFontArea],[contextWord('mz',rectangle(290,10,350,96))],600,180),[normalFontArea]);
 assert.equal(findContactAreas(words(['70[1234567] mz']),1920,100).length,1,'An unrecognized suffix never changes global phone/unit grammar');
});

test('literal units veto both source-coordinate detections despite different padding and rounded centers',()=>{
 const baseline=rectangle(83,642,573,742),fallback=rectangle(83,649,573,735),unit=rectangle(584,663,666,720),context=[contextWord('m2',unit)];
 assert.ok((unit.top+unit.bottom)/2<(baseline.top+baseline.bottom)/2,'Rounding can place a same-baseline unit half a pixel above the padded center');
 assert.deepEqual(filterContactAreasWithContext([baseline,fallback],context,1600,1200),[]);
 assert.deepEqual(filterContactAreasWithContext([baseline,fallback],[contextWord('mz',unit)],1600,1200),[baseline,fallback],'An unrecognized suffix remains insufficient evidence');
});

test('new OCR helpers reject malformed or excessive inputs with safe bounded errors',()=>{
 const rgba=image(200,100),candidate={kind:'red',angle:0,medianHeight:20,bounds:rectangle(10,10,150,40)},view=createOcrLineView(rgba,candidate),area=rectangle(10,10,80,40);
 for(const value of [null,{...candidate,angle:Math.PI/2},{...candidate,kind:'unknown'},{...candidate,bounds:rectangle(10,10,10,20)},{...candidate,contextBounds:rectangle(0,0,Infinity,20)}])assert.throws(()=>createOcrLineView(rgba,value),error=>error.code==='PHOTO_PROCESSING_INVALID');
 assert.throws(()=>createOcrLineView(rgba,candidate,{isolate:'digits'}),error=>error.code==='PHOTO_PROCESSING_INVALID');
 assert.throws(()=>filterContactAreasWithContext([area],Array.from({length:4097},()=>contextWord('Ft',area)),200,100),error=>error.code==='PHOTO_PROCESSING_INVALID');
 assert.throws(()=>filterContactAreasWithContext([area],[contextWord('x'.repeat(257),area)],200,100),error=>error.code==='PHOTO_PROCESSING_INVALID');
 assert.throws(()=>mapOcrLineAreas([area],{...view,transform:{...view.transform,scale:0}},200,100),error=>error.code==='PHOTO_PROCESSING_INVALID');
 assert.throws(()=>mergeContactAreas(Array.from({length:4097},()=>area),200,100),error=>error.code==='PHOTO_PROCESSING_INVALID');
});

test('redaction changes only padded merged contact crops and strongly removes glyph contrast',()=>{
 const rgba=image(400,160,(x,y)=>x>=100&&x<300&&y>=40&&y<90?[(x+y)%2*255,(x+y)%2*255,(x+y)%2*255,255]:[25,60,110,x===350&&y===130?0:255]),original=rgba.data.slice();
 const areas=findContactAreas([{text:'seller@example.hu',bounds:rectangle(100,40,300,90),lineId:1,confidence:0}],400,160);redactContactAreas(rgba,areas);
 let changed=0,minimum=255,maximum=0;
 for(let y=0;y<160;y++)for(let x=0;x<400;x++){
  const index=(y*400+x)*4;
  if(!areas.some(area=>inside(area,x,y)))assert.deepEqual(rgba.data.subarray(index,index+4),original.subarray(index,index+4));
  if(x>=100&&x<300&&y>=40&&y<90){if(rgba.data[index]!==original[index])changed++;minimum=Math.min(minimum,rgba.data[index]);maximum=Math.max(maximum,rgba.data[index]);assert.equal(rgba.data[index+3],255);}
 }
 assert.ok(changed>9000);assert.ok(maximum-minimum<65,`Remaining stroke contrast is ${maximum-minimum}`);assert.deepEqual(pixel(rgba,350,130),[25,60,110,0]);
});

test('blur clamping covers image edges and alpha while overlapping input areas are sampled once',()=>{
 const source=image(64,40,(x,y)=>[(x+y)%2*255,0,255,x<20?0:180]),first={...source,data:source.data.slice()},second={...source,data:source.data.slice()};
 const areas=[rectangle(-20,-10,35,30),rectangle(25,0,100,45)];redactContactAreas(first,areas);redactContactAreas(second,[rectangle(0,0,64,40)]);
 assert.deepEqual(first.data,second.data,'Merging must precede sampling to avoid reusing partially redacted neighbors');
 assert.ok(first.data[3]>=192);assert.ok(first.data.at(-1)>=192);assert.notDeepEqual(first.data,source.data);
 const uniform=image(25,20,()=>[32,64,128,255]),unchanged=uniform.data.slice();redactContactAreas(uniform,[rectangle(0,0,25,20)]);assert.deepEqual(uniform.data,unchanged,'Clamped edges do not invent black halos');
});

function scene(width,height,inverted=false){return image(width,height,(x,y)=>{const tileX=Math.floor(x*8/width),tileY=Math.floor(y*8/height),light=((tileX*3+tileY*5+tileX*tileY)%7<3)!==inverted;return light?[216,225,203,255]:[39,49,61,255];});}
const distance=(a,b)=>{let value=BigInt('0x'+a)^BigInt('0x'+b),count=0;while(value){value&=value-1n;count++;}return count;};
test('a discrete grid independently fixes v1 bit order and both sample-grid positions',()=>{
 // 72×64 is the first-stage size. Each 8×8 tile is constant, so the 9-column
 // grid reads columns 0..8 and the 8-column grid reads 0,1,2,3,5,6,7,8.
 // The literal hashes come from those discrete tile comparisons, independent
 // of the production interpolation and luminance implementations.
 const input=image(72,64,(x,y)=>{const column=Math.floor(x/8),row=Math.floor(y/8),value=(column*3+row*5+column*row)%7<3?235:20;return [value,value,value,255];});
 assert.deepEqual(createPhotoFingerprint(input),{version:1,differenceHash:'a9892000022252a9',averageHash:'59691800e392a259'});
});
for(const transparent of [false,true])test(`v1 fingerprint matches the native historical sampler on137x93 ${transparent?'alpha':'opaque'} pixels`,()=>{
 const input=image(137,93,(x,y)=>{
  const light=(Math.floor(x/17)*3+Math.floor(y/12)*5+Math.floor(x/17)*Math.floor(y/12))%7<3;
  return [...(light?[216,225,203]:[39,49,61]),transparent?80+(x*3+y*5)%176:255];
 });
 assert.deepEqual(createPhotoFingerprint(input),{version:1,differenceHash:transparent?'59bb6addbb66a65b':'591940000242a259',averageHash:transparent?'adc93824cb3276e9':'a9c93800c33252a9'});
});

test('frozen v1 fingerprints use fixed-width BigInt hashes and preserve synthetic resizes',()=>{
 const first=createPhotoFingerprint(scene(576,512));assert.ok(first);assert.equal(first.version,1);assert.match(first.differenceHash,/^[a-f0-9]{16}$/);assert.match(first.averageHash,/^[a-f0-9]{16}$/);
 for(const [width,height]of [[288,256],[864,768],[1152,1024],[1920,1706]]){const next=createPhotoFingerprint(scene(width,height));assert.ok(next);assert.ok(distance(first.differenceHash,next.differenceHash)<=3);assert.ok(distance(first.averageHash,next.averageHash)<=6);}
 const other=createPhotoFingerprint(scene(576,512,true));assert.ok(other);assert.ok(distance(first.averageHash,other.averageHash)>6);
});

test('uniform, transparent, simple-gradient and tiny images provide no perceptual evidence',()=>{
 for(const input of [image(128,128,()=>[245,240,220,255]),image(128,128,(x,y)=>[x,y,255,0]),image(128,128,(x)=>[x*2,x*2,x*2,255]),scene(8,8)])assert.equal(createPhotoFingerprint(input),null);
});

test('fingerprints composite alpha onto white without changing the source or retaining hidden transparent colors',()=>{
 const source=scene(137,93);for(let index=0;index<source.data.length;index+=4)source.data[index+3]=(index/4)%3===0?0:128;
 const matte=image(source.width,source.height,(x,y)=>{const index=(y*source.width+x)*4,alpha=source.data[index+3];return [0,1,2].map(channel=>Math.round((source.data[index+channel]*alpha+255*(255-alpha))/255)).concat(255);}),original=source.data.slice();
 const first=createPhotoFingerprint(source),second=createPhotoFingerprint(matte);assert.ok(first);assert.ok(second);assert.ok(distance(first.differenceHash,second.differenceHash)<=1);assert.ok(distance(first.averageHash,second.averageHash)<=1);assert.deepEqual(source.data,original);
 const hidden={...source,data:source.data.slice()};for(let index=0;index<hidden.data.length;index+=4)if(!hidden.data[index+3]){hidden.data[index]=255;hidden.data[index+1]=0;hidden.data[index+2]=0;}assert.deepEqual(createPhotoFingerprint(hidden),first);
});

test('all pixel operations reject unbounded or malformed input before mutation',()=>{
 for(const input of [{width:1921,height:1,data:new Uint8ClampedArray(1921*4)},{width:1,height:1921,data:new Uint8ClampedArray(1921*4)},{width:1,height:1,data:new Uint8ClampedArray(3)},{width:1,height:1,data:new Float32Array(4)},{width:0,height:1,data:new Uint8ClampedArray()}])for(const operation of [createOcrGray,createPhotoFingerprint,image=>redactContactAreas(image,[])])assert.throws(()=>operation(input),error=>error.code==='PHOTO_PROCESSING_INVALID');
 const input=image(20,20),original=input.data.slice();assert.throws(()=>redactContactAreas(input,[rectangle(0,0,10,10),{left:NaN,top:0,right:10,bottom:10}]),error=>error.code==='PHOTO_PROCESSING_INVALID');assert.deepEqual(input.data,original);
});

// Exercise the real private worker orchestration with a deterministic clock and
// synthetic TSV. The engine and core spies retain buffers only to verify wiping.
const {readFile:readPhotoWorkerSource}=await import('node:fs/promises');
const {runInNewContext:runPhotoWorkerSource}=await import('node:vm');
const photoWorkerSource=await readPhotoWorkerSource(new URL('../dist/property-photo-worker.js',import.meta.url),'utf8');
const photoWorkerRecognitionBoundary=photoWorkerSource.indexOf('\nasync function encodedVariant(');
assert.ok(photoWorkerRecognitionBoundary>0,'The private OCR excerpt must end before public variant encoding');
const syntheticOcrTsv=(texts=['synthetic'])=>['level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',...texts.map((text,index)=>`5\t1\t1\t1\t1\t${index+1}\t${index%20}\t1\t2\t3\t0\t${text}`)].join('\n');
const settlePhotoWorker=async()=>{for(let turn=0;turn<40;turn++)await Promise.resolve();};
function privatePhotoWorkerHarness({candidateCount=4,positive=true,onRecognize,onRemoveFile,terminateThrows=false}={}){
 const clock={now:0,sequence:0,timers:new Map(),scheduled:[],cleared:[]};
 clock.advance=milliseconds=>{clock.now+=milliseconds;for(const [id,timer]of [...clock.timers])if(timer.at<=clock.now){clock.timers.delete(id);timer.callback();}};
 const state={engines:0,parameters:[],images:[],gray:[],recognized:[],parsed:[],contexts:[],mapped:[],merges:[],removed:0,terminated:0,messages:[],candidates:Array.from({length:candidateCount},(_,index)=>({index}))};
 const worker={
  async setParameters(value){state.parameters.push({...value});},
  async recognize(bytes,options,output){const index=state.images.length;state.images.push(bytes);assert.ok(state.gray.every(gray=>gray.every(value=>value===0)),'Gray8 staging is wiped before the engine receives its PGM');assert.equal(options.rotateAuto,false);assert.equal(output.tsv,true);assert.equal(output.text,false);state.recognized.push({index,at:clock.now});return onRecognize?await onRecognize({index,bytes,state,clock}):{data:{tsv:syntheticOcrTsv([index===0?'baseline':index%2?'mask':'context'])}};},
  async removeFile(path){assert.equal(path,'/input');const index=state.removed++;return onRemoveFile?await onRemoveFile({index,state,clock}):undefined;},
  terminate(){state.terminated++;if(terminateThrows)throw new Error('Synthetic termination failure');}
 };
 const gray=(width,height)=>{const pixels=new Uint8Array(width*height).fill(173);state.gray.push(pixels);return pixels;};
 const core={
  createOcrGray:image=>gray(image.width,image.height),
  findOcrLineCandidates:()=>state.candidates,
  createOcrLineView:(_image,candidate,options={})=>({width:8,height:4,data:gray(8,4),transform:{candidate:candidate.index,isolated:options.isolate!==false&&options.isolate!=='context'}}),
  findContactAreas(words,width,height){state.parsed.push({texts:Array.from(words,word=>word.text),lineIds:Array.from(words,word=>word.lineId),width,height});return positive&&words[0]?.text==='mask'?[{left:1,top:1,right:5,bottom:3}]:[];},
  filterContactAreasWithContext(areas,words,...metadata){state.contexts.push({areas:areas.map(area=>({...area})),texts:Array.from(words,word=>word.text),lineIds:Array.from(words,word=>word.lineId),metadata});return areas.map(area=>({...area}));},
  mapOcrLineAreas(areas,view){state.mapped.push({...view.transform,areas:areas.map(area=>({...area}))});return areas.map(area=>({...area}));},
  mergeContactAreas(areas){state.merges.push(areas.map(area=>({...area})));return areas;}
 };
 const self={location:{href:'https://synthetic.invalid/property-photo-worker.js'},postMessage:message=>state.messages.push(message),Tesseract:{createWorker:async()=>{state.engines++;return worker;}}};
 const context={self,URL,TextEncoder,Uint8Array,WebAssembly:{validate:()=>true},setTimeout:(callback,delay)=>{const id=++clock.sequence;clock.scheduled.push({id,delay,at:clock.now});clock.timers.set(id,{callback,at:clock.now+delay});return id;},clearTimeout:id=>{clock.cleared.push(id);clock.timers.delete(id);}};
 runPhotoWorkerSource(photoWorkerSource.slice(0,photoWorkerRecognitionBoundary)+'\nglobalThis.privateOcr={ocr,recognize,wordsFromTsv,hasRecognizer:()=>recognizer!==null};',context,{timeout:1000});
 const process=()=>context.privateOcr.recognize({width:16,height:12},core,'synthetic-job',context.privateOcr.ocr('synthetic-job'));
 const assertWiped=()=>{for(const buffer of [...state.gray,...state.images])assert.ok(buffer.every(value=>value===0),'Every completed or rejected pass wipes private Gray8 and PGM buffers');};
 return {state,clock,core,process,assertWiped,hasRecognizer:context.privateOcr.hasRecognizer};
}

test('private OCR orchestration reuses one engine, separates each pass and restores sparse mode for the next image',async()=>{
 const harness=privatePhotoWorkerHarness(),{state,clock}=harness;
 const first=await harness.process();assert.equal(state.engines,1);assert.equal(state.images.length,1+2*4,'One baseline, at most four isolated lines and their positive context confirmations');assert.equal(first.length,4);assert.equal(state.merges.length,1);
 assert.deepEqual(state.parameters.filter(value=>Object.hasOwn(value,'tessedit_char_whitelist')).map(value=>value.tessedit_pageseg_mode),['11',...Array(8).fill('7')]);
 assert.ok(state.parameters.every(value=>!Object.hasOwn(value,'tessedit_char_whitelist')||value.tessedit_char_whitelist===''),'Every pass retains letters and property units');
 assert.deepEqual(state.parsed.map(pass=>pass.texts),[['baseline'],...Array.from({length:4},()=>['mask'])]);assert.ok(state.parsed.every(pass=>pass.lineIds.length===1&&pass.lineIds[0]===1),'Fresh per-pass line IDs are parsed separately');
 assert.ok(state.contexts.every(pass=>pass.texts.length===1&&pass.texts[0]==='context'&&pass.lineIds[0]===1));assert.deepEqual(state.mapped.filter(call=>call.areas.some(area=>area.left===1&&area.top===1&&area.right===5&&area.bottom===3)).map(({areas,...transform})=>transform),Array.from({length:4},(_,candidate)=>({candidate,isolated:true})),'Mapped contact boxes retain their isolated view transform');
 harness.assertWiped();assert.equal(clock.timers.size,0);assert.equal(clock.scheduled.length,1);assert.equal(clock.scheduled[0].delay,30000);
 state.candidates=[];await harness.process();assert.equal(state.engines,1);assert.equal(state.images.length,10);assert.equal(state.parameters.at(-1).tessedit_pageseg_mode,'11','An earlier line-mode image cannot poison the next baseline');harness.assertWiped();assert.equal(state.terminated,0);assert.equal(clock.timers.size,0);
});

test('private OCR skips context passes when isolated lines contain no contact',async()=>{
 const harness=privatePhotoWorkerHarness({positive:false});assert.equal((await harness.process()).length,0);assert.equal(harness.state.images.length,5);assert.equal(harness.state.contexts.length,0);assert.ok(harness.state.mapped.every(call=>call.areas.every(area=>area.left===0&&area.top===0&&area.right===8&&area.bottom===4)),'Only full-view source regions may be mapped when no contact exists');assert.equal(harness.state.merges.length,1);harness.assertWiped();
});

test('private OCR shares one 30-second deadline across passes and terminates a stuck engine once without waiting for cleanup',async context=>{
 for(const stage of ['recognize','cleanup'])for(const terminateThrows of [false,true])await context.test(`${stage}, throwing terminate=${terminateThrows}`,async()=>{
  const never=new Promise(()=>{}),harness=privatePhotoWorkerHarness({candidateCount:1,terminateThrows,onRecognize:({index,clock})=>{if(index===0){clock.advance(29000);return {data:{tsv:syntheticOcrTsv(['baseline'])}};}return stage==='recognize'?never:{data:{tsv:syntheticOcrTsv(['mask'])}};},onRemoveFile:({index})=>stage==='cleanup'&&index===1?never:undefined});
  const processing=harness.process(),rejected=assert.rejects(processing,error=>error.code==='PHOTO_PROCESSING_FAILED');await settlePhotoWorker();assert.equal(harness.state.images.length,2);assert.equal(harness.clock.now,29000);assert.equal(harness.clock.scheduled.length,1,'Line passes cannot reset the original deadline');harness.clock.advance(999);await settlePhotoWorker();assert.equal(harness.state.terminated,0);harness.clock.advance(1);await rejected;await settlePhotoWorker();assert.equal(harness.state.terminated,1);assert.equal(harness.hasRecognizer(),false);assert.equal(harness.state.merges.length,0);assert.equal(harness.state.removed,stage==='recognize'?1:2,'Timeout neither starts nor awaits another dead-engine filesystem cleanup');assert.ok(harness.state.messages.every(message=>message.type==='progress'));assert.equal(harness.clock.timers.size,0);
 });
});

test('private OCR rejects the entire image after context recognition or input cleanup fails',async context=>{
 for(const stage of ['context recognition','context cleanup'])await context.test(stage,async()=>{
  const harness=privatePhotoWorkerHarness({candidateCount:1,onRecognize:({index})=>{if(stage==='context recognition'&&index===2)throw new Error('Synthetic context failure');return {data:{tsv:syntheticOcrTsv([index===0?'baseline':index===1?'mask':'context'])}};},onRemoveFile:({index})=>{if(stage==='context cleanup'&&index===2)throw new Error('Synthetic cleanup failure');}});
  await assert.rejects(harness.process());assert.equal(harness.state.images.length,3);assert.equal(harness.state.terminated,1);assert.equal(harness.hasRecognizer(),false);assert.equal(harness.state.merges.length,0,'A failed confirmation cannot publish even a successful baseline');assert.ok(harness.state.messages.every(message=>message.type==='progress'));assert.equal(harness.clock.timers.size,0);harness.assertWiped();
 });
});

test('private OCR enforces a 4096-word aggregate cap across individually valid passes and closes the engine',async()=>{
 const harness=privatePhotoWorkerHarness({candidateCount:1,onRecognize:()=>({data:{tsv:syntheticOcrTsv(Array(3000).fill('synthetic'))}})});
 await assert.rejects(harness.process(),error=>error.code==='PHOTO_PROCESSING_FAILED');assert.equal(harness.state.images.length,2);assert.equal(harness.state.parsed.length,1,'The over-budget second pass is never parsed or merged');assert.equal(harness.state.merges.length,0);assert.equal(harness.state.terminated,1);assert.equal(harness.hasRecognizer(),false);assert.equal(harness.state.removed,1);assert.equal(harness.clock.timers.size,0);harness.assertWiped();
});

test('private OCR confirms an overlapping baseline contact even when the isolated line finds no contact',async context=>{
 for(const {unitRecognized,email}of [{unitRecognized:true,email:false},{unitRecognized:false,email:false},{unitRecognized:true,email:true}])await context.test(email?'nearby unit cannot veto a baseline email':unitRecognized?'recognized unit vetoes baseline':'missing unit preserves baseline',async()=>{
  const baselineArea=rectangle(1,1,5,3),baselineToken=email?'synthetic@invalid.test':'baseline',baselineTsv=email?[syntheticOcrTsv([]),'5\t1\t1\t1\t1\t1\t1\t1\t4\t2\t0\t'+baselineToken,'5\t1\t1\t1\t1\t2\t6\t1\t1\t2\t0\tsynthetic-amount'].join('\n'):syntheticOcrTsv([baselineToken]),unitTsv=[syntheticOcrTsv([]),'5\t1\t1\t1\t1\t1\t7\t1\t1\t2\t0\tFt'].join('\n');
  const harness=privatePhotoWorkerHarness({candidateCount:1,positive:false,onRecognize:({index})=>({data:{tsv:index===2?unitRecognized?unitTsv:syntheticOcrTsv([]):index===0?baselineTsv:syntheticOcrTsv(['mask'])}})}),parse=harness.core.findContactAreas,contextFilter=harness.core.filterContactAreasWithContext;
  harness.state.candidates[0]={index:0,kind:'red',angle:0,medianHeight:2,bounds:rectangle(1,1,5,3),contextBounds:rectangle(0,0,8,4)};
  harness.core.findContactAreas=(words,width,height)=>{parse(words,width,height);return words[0]?.text===baselineToken?[{...baselineArea},...(email?[rectangle(6,1,7,3)]:[])]:[];};
  harness.core.filterContactAreasWithContext=(areas,words,width,height)=>{contextFilter(areas,words,width,height);return filterContactAreasWithContext(areas,words,width,height);};
  const result=await harness.process();assert.equal(harness.state.images.length,3,'A baseline overlap requires its own context confirmation even after an empty isolated pass');assert.equal(harness.state.contexts.length,1);assert.deepEqual(Array.from(result,area=>({...area})),unitRecognized&&!email?[]:[baselineArea]);assert.equal(harness.state.merges.length,1);assert.equal(harness.state.terminated,0);harness.assertWiped();
 });
});
