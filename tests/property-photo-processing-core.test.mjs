import assert from 'node:assert/strict';
import test from 'node:test';
import {findContactAreas,createOcrGray,redactContactAreas,createPhotoFingerprint} from '../dist/property-photo-processing-core.js';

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
