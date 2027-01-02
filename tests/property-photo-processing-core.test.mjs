import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {findContactAreas,findMultilineContactAreas,redactContactAreas,createPhotoFingerprint,mergeContactAreas,filterContactAreasWithContext} from '../dist/property-photo-processing-core.js';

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

function multilineWords(fragments,{align='left',gap=18,height=30}={}){
 return fragments.map((text,index)=>{const width=Math.max(12,text.length*12),left=align==='center'?300-width/2:align==='right'?500-width:40,top=30+index*(height+gap);return {text,bounds:rectangle(left,top,left+width,top+height),lineId:index+1,confidence:100};});
}
function orientedMultilineWords(fragments,degrees,options={}){
 const angle=degrees*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
 return multilineWords(fragments,options).map(word=>{
  const b=word.bounds,quad=[[b.left,b.top],[b.right,b.top],[b.right,b.bottom],[b.left,b.bottom]].map(([x,y])=>({x:900+(x-300)*cos-(y-150)*sin,y:700+(x-300)*sin+(y-150)*cos}));
  return {...word,quad,angle,bounds:rectangle(Math.floor(Math.min(...quad.map(point=>point.x))),Math.floor(Math.min(...quad.map(point=>point.y))),Math.ceil(Math.max(...quad.map(point=>point.x))),Math.ceil(Math.max(...quad.map(point=>point.y))))};
 });
}
for(const [fragments,align]of [
 [['06 70','123 4567'],'left'],[['+36','30','1234567'],'center'],[['0036','30','123','4567'],'right'],[['+44 20','7946 0958'],'left'],
 [['seller','@example.hu'],'left'],[['seller@','example','.hu'],'center'],[['seller','@','example','.hu'],'right'],[['seller@example.','hu'],'left']
])test(`same-pass aligned multiline contact is covered row by row: ${fragments.join(' / ')}`,()=>{
 const input=multilineWords(fragments,{align}),before=JSON.stringify(input),areas=findMultilineContactAreas(input.slice().reverse(),1000,400);
 assert.equal(areas.length,input.length,'Separate text rows keep separate redaction crops');
 for(const row of input)assert.ok(areas.some(area=>covers(area,row.bounds)));
 for(const area of areas)assert.equal(input.filter(row=>covers(area,row.bounds)).length,1,'Padding never creates a giant inter-row rectangle');
 assert.equal(JSON.stringify(input),before);assert.deepEqual(findContactAreas(input,1000,400),[],'Single-line parsing remains independent');
});

test('multiline numeric rows may retain ordinary per-line word fragmentation',()=>{
 const input=multilineWords(['06 70','123 4567']),head=input[0];input.splice(0,1,{...head,text:'06',bounds:rectangle(40,30,64,60)},{...head,text:'70',bounds:rectangle(70,30,94,60)});
 const areas=findMultilineContactAreas(input,1000,400);assert.equal(areas.length,2);assert.ok(areas.some(area=>covers(area,input[0].bounds)&&covers(area,input[1].bounds)));assert.ok(areas.some(area=>covers(area,input[2].bounds)));
});

test('expanded scene detector boxes may modestly overlap while their baselines remain distinct',()=>{
 for(const [texts,bounds]of [
  [['0670','1234567'],[rectangle(280,301,677,463),rectangle(283,432,907,600)]],
  [['+36','70123','4567'],[rectangle(357,241,641,398),rectangle(364,367,822,530),rectangle(364,501,723,664)]]
 ]){
  const input=texts.map((text,index)=>({text,bounds:bounds[index],lineId:index+1})),areas=findMultilineContactAreas(input,1000,800);
  for(const row of input)assert.ok(areas.some(area=>covers(area,row.bounds)));
 }
});

test('slightly different handwritten baselines use glyph thickness rather than the long projected envelope',()=>{
 const headAngle=.337,continuationAngle=.461,center={x:900,y:600};
 const make=(text,x,y,width,height,angle,start=-width/2,end=width/2)=>{
  const cos=Math.cos(angle),sin=Math.sin(angle),quad=[[start,-height/2],[end,-height/2],[end,height/2],[start,height/2]].map(([u,v])=>({x:x+u*cos-v*sin,y:y+u*sin+v*cos}));
  return {text,angle,quad,bounds:rectangle(Math.floor(Math.min(...quad.map(point=>point.x))),Math.floor(Math.min(...quad.map(point=>point.y))),Math.ceil(Math.max(...quad.map(point=>point.x))),Math.ceil(Math.max(...quad.map(point=>point.y))))};
 };
 const first={...make('0670',center.x,center.y,445,140,headAngle),lineId:1},secondCenter={x:center.x-128*Math.sin(headAngle),y:center.y+128*Math.cos(headAngle)},second={...make('1234567',secondCenter.x,secondCenter.y,750,180,continuationAngle),lineId:2};
 for(const layout of [false,true]){
  const input=[{...first},{...second}];if(layout){input[0].layoutQuad=make(first.text,center.x,center.y,445,140,headAngle,-445/2,-445/2+313).quad;input[1].layoutQuad=make(second.text,secondCenter.x,secondCenter.y,750,180,continuationAngle,750/2-596,750/2).quad;}
  const areas=findMultilineContactAreas(input,1600,1400);for(const row of input)assert.ok(areas.some(area=>covers(area,row.bounds)),'Expanded recognition bounds still receive complete redaction');
 }
 const sameBaseline={...make(second.text,center.x,center.y,750,180,continuationAngle),lineId:2};assert.deepEqual(findMultilineContactAreas([first,sameBaseline],1600,1400),[],'Varying angles never turn one physical baseline into two rows');
});

for(const angle of [-90,-45,-25,25,45,90])test(`multiline quad projection recovers aligned phones and emails at ${angle} degrees`,()=>{
 for(const [text,align]of [
  [['06/70','123/4567'],'left'],[['+36.30','123.4567'],'center'],[['0036','30','123','4567'],'right'],
  [['seller','@example.hu'],'left'],[['seller@','example','.hu'],'center'],[['seller','@','example','.hu'],'right']
 ]){
  const input=orientedMultilineWords(text,angle,{align}),before=JSON.stringify(input),areas=findMultilineContactAreas(input.slice().reverse(),1600,1400);
  for(const row of input)assert.ok(areas.some(area=>covers(area,row.bounds)),text.join(' / '));assert.equal(JSON.stringify(input),before);
 }
});

test('rotated multiline chains reject opposite orientation, misalignment, missing quads, dates and property context',()=>{
 for(const angle of [-90,-45,-25,25,45,90]){
  const opposite=orientedMultilineWords(['06 70','1234567'],angle);opposite[1].angle=Math.atan2(Math.sin(opposite[1].angle+Math.PI),Math.cos(opposite[1].angle+Math.PI));opposite[1].quad=opposite[1].quad.slice(2).concat(opposite[1].quad.slice(0,2));assert.deepEqual(findMultilineContactAreas(opposite,1600,1400),[]);
  const shifted=orientedMultilineWords(['06 70','1234567'],angle);for(const point of shifted[1].quad){point.x+=300*Math.cos(shifted[1].angle);point.y+=300*Math.sin(shifted[1].angle);}shifted[1].bounds=rectangle(Math.floor(Math.min(...shifted[1].quad.map(point=>point.x))),Math.floor(Math.min(...shifted[1].quad.map(point=>point.y))),Math.ceil(Math.max(...shifted[1].quad.map(point=>point.x))),Math.ceil(Math.max(...shifted[1].quad.map(point=>point.y))));assert.deepEqual(findMultilineContactAreas(shifted,1600,1400),[]);
  const missing=orientedMultilineWords(['06 70','1234567'],angle);for(const row of missing)delete row.quad;assert.deepEqual(findMultilineContactAreas(missing,1600,1400),[],'Rotated AABBs never stand in for oriented glyph geometry');
  for(const text of [['+44','2026/12'],['06.01.','2026'],['06 70','m²','1234567'],['06 70','HRSZ:','1234567']])assert.deepEqual(findMultilineContactAreas(orientedMultilineWords(text,angle),1600,1400),[]);
 }
});

test('multiline grammar preserves dates, measurements, ordinary labels and malformed email fragments',()=>{
 for(const fragments of [
  ['70','1234567'],['O6 70','1234567'],['06 70','12345b7'],['06.01.','2026'],['+44','2026/12'],['2026','12','24'],['06 70','m²','1234567'],['06 70','Ár','1234567'],
  ['+36','30','12','34','567'],['seller@exa','mple.hu'],['seller name','@example.hu'],['seller','example.hu'],['seller','@@example.hu'],['seller.','@example.hu']
 ])assert.deepEqual(findMultilineContactAreas(multilineWords(fragments),1000,400),[],fragments.join(' / '));
 for(const text of ['+36 30 1234567','seller@example.hu'])assert.deepEqual(findMultilineContactAreas(multilineWords([text]),1000,400),[],'The helper only supplies genuinely multiline matches');
});

test('a nearby explicit property unit or label vetoes the entire multiline phone, not only its suffix row',()=>{
 for(const label of ['Ft','HUF','EUR','USD','GBP','m²','m2','nm','millió','€','$','%','Ár:','Alapterület:','HRSZ:']){
  const input=multilineWords(['06 70','1234567']),last=input.at(-1),bounds=label.endsWith(':')?rectangle(1,30,34,60):rectangle(last.bounds.right+6,last.bounds.top,last.bounds.right+100,last.bounds.bottom);
  input.push({text:label,bounds,lineId:99,confidence:100});assert.deepEqual(findMultilineContactAreas(input,1000,400),[],label);
 }
 const email=multilineWords(['seller','@example.hu']);email.push({text:'Ft',bounds:rectangle(email[0].bounds.right+5,30,email[0].bounds.right+25,60),lineId:99});assert.equal(findMultilineContactAreas(email,1000,400).length,2,'Currency context never converts an email fragment into a numeric price');
});

test('multiline rows require nearby, aligned and compatible-height geometry',()=>{
 for(const change of [
  input=>input[1].bounds=rectangle(500,78,584,108),
  input=>input[1].bounds=rectangle(40,300,124,330),
  input=>input[1].bounds=rectangle(40,78,124,86),
  input=>input[1].bounds=rectangle(40,30,124,60)
 ]){
  const input=multilineWords(['06 70','1234567']);change(input);assert.deepEqual(findMultilineContactAreas(input,1000,400),[]);
 }
 const separate=[multilineWords(['06 70']),multilineWords(['1234567']),multilineWords(['seller']),multilineWords(['@example.hu'])];
 assert.deepEqual(mergeContactAreas(separate.flatMap(pass=>findMultilineContactAreas(pass,1000,400)),1000,400),[],'Calling the parser independently cannot manufacture a contact from different passes');
});

test('multiline input, candidate count and ambiguous geometry fail safely within explicit bounds',()=>{
 const ordinary=multilineWords(['seller'])[0],canary='private-canary@'+'a'.repeat(250)+'.hu';
 const crowded=[multilineWords(['+36'])[0],...Array.from({length:9},(_,index)=>({...multilineWords(['30'])[0],bounds:rectangle(40,78,64,108),lineId:index+2}))];
 for(const input of [null,[null],[{...ordinary,text:canary}],[{...ordinary,lineId:null}],[{...ordinary,bounds:{...ordinary.bounds,bottom:NaN}}],Array.from({length:4097},()=>ordinary),Array.from({length:513},(_,lineId)=>({...ordinary,lineId})),Array.from({length:130},()=>({...ordinary,text:'a'.repeat(64)})),crowded]){
  assert.throws(()=>findMultilineContactAreas(input,1000,400),error=>error.code==='PHOTO_PROCESSING_INVALID'&&!error.message.includes('private-canary')&&!error.cause);
 }
 for(const geometry of [{quad:null},{quad:[]},{quad:[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:NaN,y:1}]},{layoutQuad:null},{layoutQuad:[]},{layoutQuad:[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:NaN,y:1}]},{quad:Array.from({length:4},()=>({x:1,y:1}))},{angle:Infinity},{angle:2*Math.PI},{angle:'0'}])assert.throws(()=>findMultilineContactAreas([{...ordinary,...geometry}],1000,400),error=>error.code==='PHOTO_PROCESSING_INVALID');
 assert.throws(()=>findMultilineContactAreas([],1921,400),error=>error.code==='PHOTO_PROCESSING_INVALID');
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

test('context filtering and area merging reject malformed or excessive inputs with safe bounded errors',()=>{
 const area=rectangle(10,10,80,40);
 assert.throws(()=>filterContactAreasWithContext([area],Array.from({length:4097},()=>contextWord('Ft',area)),200,100),error=>error.code==='PHOTO_PROCESSING_INVALID');
 assert.throws(()=>filterContactAreasWithContext([area],[contextWord('x'.repeat(257),area)],200,100),error=>error.code==='PHOTO_PROCESSING_INVALID');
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

test('line blur preserves all bytes for clipped, overlapping and disjoint translucent crops',()=>{
 const width=193,height=107,bytes=new Uint8Array(width*height*4+8).fill(0xa5);
 const data=new Uint8ClampedArray(bytes.buffer,3,width*height*4);
 for(let i=0;i<data.length;i++)data[i]=(i*37+(i>>>5))&255;
 redactContactAreas({width,height,data},[rectangle(-7,9,47,44),rectangle(37,13,91,58),rectangle(133,36,202,110)]);
 // The full-crop implementation in 5aa59940 produced this digest, including both guards.
 assert.equal(createHash('sha256').update(bytes).digest('hex'),'4b313f6198a36d2b801053e96815b9c751892f5f56ebed329244eabec2838a80');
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
 for(const input of [{width:1921,height:1,data:new Uint8ClampedArray(1921*4)},{width:1,height:1921,data:new Uint8ClampedArray(1921*4)},{width:1,height:1,data:new Uint8ClampedArray(3)},{width:1,height:1,data:new Float32Array(4)},{width:0,height:1,data:new Uint8ClampedArray()}])for(const operation of [createPhotoFingerprint,image=>redactContactAreas(image,[])])assert.throws(()=>operation(input),error=>error.code==='PHOTO_PROCESSING_INVALID');
 const input=image(20,20),original=input.data.slice();assert.throws(()=>redactContactAreas(input,[rectangle(0,0,10,10),{left:NaN,top:0,right:10,bottom:10}]),error=>error.code==='PHOTO_PROCESSING_INVALID');assert.deepEqual(input.data,original);
});

// Exercise the real private scene-worker orchestration with a deterministic
// clock. Substitute its module import in this test copy, without production hooks.
const {readFile:readPhotoWorkerSource}=await import('node:fs/promises');
const {runInNewContext:runPhotoWorkerSource}=await import('node:vm');
const photoWorkerSource=await readPhotoWorkerSource(new URL('../dist/property-photo-worker.js',import.meta.url),'utf8');
const photoWorkerRecognitionBoundary=photoWorkerSource.indexOf('\nasync function encodedVariant(');
assert.ok(photoWorkerRecognitionBoundary>0,'The private OCR excerpt must end before public variant encoding');
const sceneImport="import(new URL('property-photo-scene-ocr.js',base).href)";
assert.equal(photoWorkerSource.split(sceneImport).length,2,'Only the exact private factory import is substituted');
const settlePhotoWorker=async()=>{for(let turn=0;turn<40;turn++)await Promise.resolve();};
function privatePhotoWorkerHarness({positive=true,realCore=false,onRecognize,onRecover,onCreate,onRelease}={}){
 const clock={now:0,sequence:0,timers:new Map(),scheduled:[],cleared:[]};
 clock.advance=milliseconds=>{clock.now+=milliseconds;for(const [id,timer]of [...clock.timers])if(timer.at<=clock.now){clock.timers.delete(id);timer.callback();}};
 const state={engines:0,images:[],options:[],outputs:[],recoveries:[],parsed:[],multiline:[],contexts:[],merges:[],released:0,messages:[]};
 const core={
  findContactAreas(words,width,height){state.parsed.push({words,texts:Array.from(words,word=>word.text),lineIds:Array.from(words,word=>word.lineId),width,height});return realCore?findContactAreas(words,width,height):positive?[rectangle(10,20,80,40)]:[];},
  findMultilineContactAreas(words,width,height){state.multiline.push({words,texts:Array.from(words,word=>word.text),width,height});return realCore?findMultilineContactAreas(words,width,height):positive?[rectangle(10,70,80,90)]:[];},
  filterContactAreasWithContext(areas,words,...metadata){state.contexts.push({areas:areas.map(area=>({...area})),texts:Array.from(words,word=>word.text),metadata});return realCore?filterContactAreasWithContext(areas,words,...metadata):areas.map(area=>({...area}));},
  mergeContactAreas(areas,...metadata){state.merges.push(areas.map(area=>({...area})));return realCore?mergeContactAreas(areas,...metadata):areas;}
 };
 const fakeCreateSceneOcr=async()=>{
  const engine=++state.engines;if(onCreate)await onCreate({engine,state,clock});
  return {
   async recognize(image,options){
    const index=state.images.length;state.images.push(image);state.options.push(options);assert.equal(typeof options.onProgress,'function');options.onProgress(25);
    const output=onRecognize?await onRecognize({index,engine,image,options,state,clock}):[{text:'synthetic',bounds:rectangle(10,20,80,40),lineId:1}];state.outputs.push(output);return output;
   },
   async recoverPhoneTails(image,words,options){state.recoveries.push({image,words,options});return onRecover?await onRecover({image,words,options,state,clock}):[];},
   release(){state.released++;return onRelease?.({engine,state,clock});}
  };
 };
 const self={location:{href:'https://synthetic.invalid/property-photo-worker.js'},postMessage:message=>state.messages.push(message)};
 const context={self,URL,Promise,Uint8Array,fakeCreateSceneOcr,performance:{now:()=>clock.now},setTimeout:(callback,delay)=>{const id=++clock.sequence;clock.scheduled.push({id,delay,at:clock.now});clock.timers.set(id,{callback,at:clock.now+delay});return id;},clearTimeout:id=>{clock.cleared.push(id);clock.timers.delete(id);}};
 const excerpt=photoWorkerSource.slice(0,photoWorkerRecognitionBoundary).replace(sceneImport,'Promise.resolve({createSceneOcr:fakeCreateSceneOcr})');
 runPhotoWorkerSource(excerpt+'\nglobalThis.privateOcr={ocr,recognize,hasRecognizer:()=>recognizer!==null};',context,{timeout:1000});
 const process=()=>context.privateOcr.recognize({width:1000,height:400},core,'synthetic-job',context.privateOcr.ocr('synthetic-job'));
 const assertWiped=()=>{for(const output of state.outputs)if(Array.isArray(output))assert.equal(output.length,0,'Completed or rejected recognition words cannot survive in the coordinator');};
 return {state,clock,core,process,assertWiped,hasRecognizer:context.privateOcr.hasRecognizer};
}

test('private scene orchestration reuses one engine, parses one shared pass and clears recognized words per image',async()=>{
 const harness=privatePhotoWorkerHarness(),{state,clock}=harness;
 assert.equal((await harness.process()).length,2);assert.equal(state.engines,1);assert.equal(state.images.length,1);assert.equal(state.parsed.length,1);assert.equal(state.multiline.length,1);assert.equal(state.parsed[0].words,state.multiline[0].words,'Both matchers consume the same scene pass');assert.deepEqual(state.parsed[0].texts,['synthetic']);assert.ok(state.merges.length>=1);harness.assertWiped();
 assert.equal(clock.timers.size,0);assert.equal(clock.scheduled.length,1);assert.equal(clock.scheduled[0].delay,30000);
 await harness.process();assert.equal(state.engines,1);assert.equal(state.images.length,2);assert.notEqual(state.parsed[0].words,state.parsed[1].words,'Reused engines cannot retain or join the previous image text');assert.equal(state.released,0);assert.equal(clock.timers.size,0);harness.assertWiped();
 assert.ok(state.messages.every(message=>message.type==='progress'&&!Object.hasOwn(message,'text')),'No OCR text or pixels cross the worker boundary');
});

test('private scene orchestration keeps an image with no contact unchanged without fallback recognition',async()=>{
 const harness=privatePhotoWorkerHarness({positive:false});assert.equal((await harness.process()).length,0);assert.equal(harness.state.images.length,1);assert.equal(harness.state.contexts.length,1);assert.equal(harness.state.contexts[0].areas.length,0);assert.ok(harness.state.merges.length>=1);harness.assertWiped();
});

test('private scene orchestration enforces its single 30-second deadline without waiting for release',async context=>{
 for(const release of ['resolved','throwing','stuck'])await context.test(release,async()=>{
  const never=new Promise(()=>{}),harness=privatePhotoWorkerHarness({onRecognize:()=>never,onRelease:()=>{if(release==='throwing')throw new Error('Synthetic release failure');if(release==='stuck')return never;}});
  const processing=harness.process(),rejected=assert.rejects(processing,error=>error.code==='PHOTO_PROCESSING_FAILED');await settlePhotoWorker();assert.equal(harness.state.images.length,1);assert.equal(harness.clock.scheduled.length,1);harness.clock.advance(29999);await settlePhotoWorker();assert.equal(harness.state.released,0);harness.clock.advance(1);await rejected;await settlePhotoWorker();
  assert.equal(harness.state.released,1);assert.equal(harness.hasRecognizer(),false);assert.equal(harness.state.merges.length,0);assert.equal(harness.clock.timers.size,0);const progress=harness.state.messages.length;harness.state.options[0].onProgress(99);assert.equal(harness.state.messages.length,progress,'A timed-out engine cannot publish late progress');
 });
});

test('private scene failures retire the engine and a retry creates a fresh one',async context=>{
 for(const stage of ['recognize','single-line matcher','multiline matcher','context','merge'])await context.test(stage,async()=>{
  const harness=privatePhotoWorkerHarness({onRecognize:({index})=>{if(stage==='recognize'&&index===0)throw new Error('Synthetic recognition failure');return [{text:'synthetic',bounds:rectangle(10,20,80,40),lineId:1}];}});
  const method={'single-line matcher':'findContactAreas','multiline matcher':'findMultilineContactAreas',context:'filterContactAreasWithContext',merge:'mergeContactAreas'}[stage],original=method&&harness.core[method];if(method)harness.core[method]=()=>{throw new Error('Synthetic matching failure');};
  await assert.rejects(harness.process());assert.equal(harness.state.released,1);assert.equal(harness.hasRecognizer(),false);assert.equal(harness.clock.timers.size,0);harness.assertWiped();if(method)harness.core[method]=original;
  assert.equal((await harness.process()).length,2);assert.equal(harness.state.engines,2);assert.equal(harness.state.released,1);harness.assertWiped();
 });
});

test('private scene orchestration rejects over-budget or nonarray results before parsing',async()=>{
 for(const output of [null,{},Array.from({length:4097},()=>({text:'synthetic',bounds:rectangle(1,1,2,2),lineId:1}))]){
  const harness=privatePhotoWorkerHarness({onRecognize:()=>output});await assert.rejects(harness.process(),error=>error.code==='PHOTO_PROCESSING_FAILED');assert.equal(harness.state.parsed.length,0);assert.equal(harness.state.multiline.length,0);assert.equal(harness.state.merges.length,0);assert.equal(harness.state.released,1);assert.equal(harness.hasRecognizer(),false);assert.equal(harness.clock.timers.size,0);harness.assertWiped();
 }
});

test('recycled line IDs from separate scene calls cannot manufacture a contact',async()=>{
 const passes=[['seller'],['@example.hu'],['+36 (30)'],['1234567']];
 let image=-1;const harness=privatePhotoWorkerHarness({realCore:true,onRecognize:({options})=>{if(options.rotation===0)image++;return words(passes[image]);}});
 for(const pass of passes){assert.equal((await harness.process()).length,0,pass.join(' '));harness.assertWiped();}
 assert.equal(harness.state.engines,1);assert.equal(image,3);assert.ok(harness.state.images.length<=16);assert.ok(harness.state.parsed.every(pass=>pass.lineIds.every(id=>id===1)));assert.equal(harness.state.released,0);
});

test('scene unit context vetoes numeric detections but preserves single and multiline email regions',async context=>{
 for(const kind of ['phone','email','multiline-email','multiline-phone-unit'])await context.test(kind,async()=>{
  const baseline=kind==='phone'?'70[1234567]':'seller@example.hu';
  let input=kind.startsWith('multiline')?multilineWords(kind==='multiline-email'?['seller','@example.hu']:['06 70','1234567']):[{text:baseline,bounds:rectangle(20,30,280,60),lineId:1}];
  const row=kind==='multiline-phone-unit'?input.at(-1):input[0];input.push({text:'Ft',bounds:rectangle(row.bounds.right+6,row.bounds.top,row.bounds.right+40,row.bounds.bottom),lineId:99});
  const harness=privatePhotoWorkerHarness({realCore:true,onRecognize:()=>input.map(word=>({...word,bounds:{...word.bounds}}))}),result=await harness.process();
  if(kind==='phone'||kind==='multiline-phone-unit')assert.equal(result.length,0);else for(const row of input.slice(0,-1))assert.ok(result.some(area=>covers(area,row.bounds)));
  assert.ok(harness.state.images.length>=1&&harness.state.images.length<=4,'Every bounded orientation retains the same explicit unit veto');assert.equal(harness.state.released,0);harness.assertWiped();
 });
});

// A sparse transparent overlay can sit entirely between the 32×32 sample
// centers. Its visible ink must still choose the correct private OCR matte.
test('scene OCR matte sees sparse visible ink and ignores hidden transparent RGB',async()=>{
 const source=await readPhotoWorkerSource(new URL('../dist/property-photo-scene-ocr.js',import.meta.url),'utf8'),boundary=source.indexOf('\nexport async function createSceneOcr(');
 assert.ok(boundary>0);
 const context={URL,Uint8ClampedArray,Uint8Array};
 runPhotoWorkerSource(source.slice(0,boundary).replace('import.meta.url',JSON.stringify('https://synthetic.invalid/property-photo-scene-ocr.js'))+'\nglobalThis.chooseMatte=matte;',context,{timeout:1000});
 const sparse=image(960,640,()=>[255,255,255,0]);
 for(const [color,expected]of [[[255,255,255,255],'#000'],[[0,0,0,255],'#fff'],[[255,255,255,96],'#000'],[[255,255,255,0],'#fff']]){
  sparse.data.set(color,0);const original=sparse.data.slice();
  assert.equal(context.chooseMatte(sparse),expected,'A visible corner pixel outside the sample grid determines polarity; alpha-zero color never does');
  assert.deepEqual(sparse.data,original,'Matte selection never changes public/source pixels');
 }
 const empty=image(1920,1920,()=>[255,255,255,0]);assert.equal(context.chooseMatte(empty),'#fff','Maximum-size invisible white is not ink');
 assert.equal(context.chooseMatte(image(40,40,()=>[255,255,255,255])),'#fff','Ordinary opaque white backgrounds retain their polarity');
});

// Native WASM can occupy the private thread while its timer is already due.
// A completed but late inference must never win Promise.race and publish.
test('private scene orchestration rejects elapsed CPU work even when its timer cannot run',async()=>{
 const harness=privatePhotoWorkerHarness({onRecognize:({clock})=>{clock.now=30001;return [{text:'synthetic',bounds:rectangle(1,1,20,20),lineId:1}];}});
 await assert.rejects(harness.process(),error=>error.code==='PHOTO_PROCESSING_FAILED');
 assert.equal(harness.state.released,1);assert.equal(harness.hasRecognizer(),false);
 assert.equal(harness.state.parsed.length,0,'A late model result is rejected before contact parsing');
 assert.equal(harness.clock.timers.size,0);harness.assertWiped();
});


test('oriented retry parses every view independently and stops once uncertain text is covered',async()=>{
 for(const email of [false,true]){
  const harness=privatePhotoWorkerHarness({realCore:true,onRecognize:({options})=>{
   options.onProgress(100);
   return [{text:options.rotation===0?email?'an':'0L90':email?'seller@example.hu':'+36 30 1234567',bounds:rectangle(10,20,220,50),lineId:1,angle:options.rotation===0?Math.PI/2:0,confidence:options.rotation===0?.8:.99}];
  }});
  assert.equal((await harness.process()).length,1);assert.deepEqual(harness.state.options.map(option=>option.rotation),[0,90]);
  assert.equal(harness.state.engines,1);assert.equal(harness.clock.scheduled.length,1);harness.assertWiped();
  const progress=harness.state.messages.filter(message=>message.progress?.phase==='recognizing').map(message=>message.progress.percent);
  assert.ok(progress.every((value,index)=>index===0||value>=progress[index-1]),'Extra orientations never move the visible progress backward');
 }
});

test('partial strings from alternate detector views never manufacture a phone number',async()=>{
 const harness=privatePhotoWorkerHarness({realCore:true,onRecognize:({index})=>words([index%2?'1234567':'+36 (30)'])});
 assert.deepEqual(Array.from(await harness.process()),[]);assert.equal(harness.state.options.length,4,'The ordinary view has at most three bounded alternatives');
 assert.deepEqual(harness.state.parsed.map(pass=>pass.texts),[['+36 (30)'],['1234567'],['+36 (30)'],['1234567']]);
 assert.equal(harness.state.engines,1);harness.assertWiped();
});

test('ordinary values and empty or nonnumeric text do not pay for rotated OCR retries',async()=>{
 for(const text of ['', 'HOME SWEET HOME','52 000 000 Ft','2026.12.24.','70 123 4567 m2']){
  const harness=privatePhotoWorkerHarness({realCore:true,onRecognize:()=>words(text?[text]:[])});
  assert.deepEqual(Array.from(await harness.process()),[]);assert.equal(harness.state.options.length,1,text);harness.assertWiped();
 }
});

test('rotated retries share the word budget and absolute deadline with the first view',async()=>{
 const overBudget=privatePhotoWorkerHarness({onRecognize:({index})=>index?Array.from({length:4096},()=>({text:'synthetic',bounds:rectangle(1,1,2,2),lineId:1})):words(['06 70'])});
 overBudget.core.findContactAreas=()=>[];overBudget.core.findMultilineContactAreas=()=>[];
 await assert.rejects(overBudget.process(),error=>error.code==='PHOTO_PROCESSING_FAILED');assert.equal(overBudget.state.images.length,2);assert.equal(overBudget.state.released,1);overBudget.assertWiped();
 const elapsed=privatePhotoWorkerHarness({realCore:true,onRecognize:({index,clock})=>{clock.now=index?30001:29000;return words(['06 70']);}});
 await assert.rejects(elapsed.process(),error=>error.code==='PHOTO_PROCESSING_FAILED');assert.equal(elapsed.state.images.length,2);assert.equal(elapsed.clock.scheduled.length,1);assert.equal(elapsed.state.released,1);elapsed.assertWiped();
});

test('a missed continuation can complete only the current pass through strict spatial matching',async()=>{
 const head={text:'06 70',bounds:rectangle(50,30,160,60),lineId:1},tail={text:'1234567',bounds:rectangle(50,80,200,110),lineId:'continuation-1'};
 const harness=privatePhotoWorkerHarness({realCore:true,onRecognize:()=>[{...head}],onRecover:({words,options})=>{
  assert.equal(options.acceptHead(words[0]),true);assert.equal(options.acceptCandidate({head:words[0],tail}),true);return [{...tail}];
 }});
 const result=await harness.process();for(const row of [head,tail])assert.ok(result.some(area=>covers(area,row.bounds)));
 assert.equal(harness.state.recoveries.length,1);assert.equal(harness.state.options.length,1,'A validated same-view continuation needs no rotated detector view');harness.assertWiped();
});

test('continuation proposals preserve current-pass unit context and never join alternative bands',async()=>{
 for(const unit of [false,true]){
  const head={text:'06 70',bounds:rectangle(50,30,160,60),lineId:1},tail={text:'1234567',bounds:rectangle(50,80,200,110),lineId:'continuation-1'};
  const harness=privatePhotoWorkerHarness({realCore:true,onRecognize:()=>[{...head},...(unit?[{text:'Ft',bounds:rectangle(210,80,240,110),lineId:99}]:[])],onRecover:({words,options})=>{
   if(unit)assert.equal(options.acceptCandidate({head:words[0],tail}),false,'A nearby unit vetoes the proposed phone');
   else for(const text of ['123','4567'])assert.equal(options.acceptCandidate({head:words[0],tail:{...tail,text}}),false,'Alternative partial bands cannot be joined into a phone');
   return [];
  }});
  assert.deepEqual(Array.from(await harness.process()),[]);assert.ok(harness.state.recoveries.length>=1&&harness.state.recoveries.length<=4);harness.assertWiped();
 }
});

test('continuation errors, excess candidates and elapsed CPU work fail closed',async()=>{
 for(const stage of ['error','budget','deadline']){
  const harness=privatePhotoWorkerHarness({realCore:true,onRecognize:()=>[{text:'06 70',bounds:rectangle(50,30,160,60),lineId:1}],onRecover:({clock})=>{
   if(stage==='error')throw new Error('Synthetic private recovery failure');
   if(stage==='deadline'){clock.now=30001;return [];}
   return Array.from({length:5},(_,index)=>({text:'1234567',bounds:rectangle(50,80,200,110),lineId:'continuation-'+index}));
  }});
  await assert.rejects(harness.process());assert.equal(harness.state.released,1);assert.equal(harness.hasRecognizer(),false);assert.equal(harness.state.images.length,1);harness.assertWiped();
 }
});

async function sourceOwnershipHarness({sourceKind='opaque',failInference=false,failPreparation=false}={}){
 const source=await readPhotoWorkerSource(new URL('../dist/property-photo-scene-ocr.js',import.meta.url),'utf8'),canvases=[],state={parent:null,released:0};
 class Canvas{
  constructor(width,height){this.width=width;this.height=height;this.puts=0;this.fills=0;canvases.push(this);const canvas=this;this.context={
   putImageData(){canvas.puts++;if(failPreparation&&canvas!==state.parent)throw new Error('Synthetic private source-copy failure');},
   fillRect(){canvas.fills++;},drawImage(){},setTransform(){},resetTransform(){},save(){},restore(){},beginPath(){},rect(){},clip(){},
   getImageData(_x,_y,width,height){return {data:new Uint8ClampedArray(width*height*4).fill(255)};}
  };}
  getContext(){return this.context;}
 }
 const fakeOrt={async createPhotoRuntime(){
  return async url=>{
   const detector=url==='detector';
   return {async prepare(){},run(width,height,write,read){
    const input=new Float32Array(3*width*height);
    write(input);
    if(failInference)throw new Error('Synthetic private inference failure');
    return read({data:new Float32Array(detector?height*width:18710),dims:detector?[1,1,height,width]:[1,1,18710]},new Uint8Array(input.buffer));
   },release(){state.released++;}};
  };
 }};
 const context={URL,Uint8ClampedArray,Uint8Array,Float32Array,Int32Array,OffscreenCanvas:Canvas,performance:{now:()=>0},fakeOrt,fetch:async()=>({ok:true,json:async()=>Array(18710).fill('a')})};
 const executable=source.replace('import.meta.url',JSON.stringify('https://synthetic.invalid/property-photo-scene-ocr.js')).replace("import('./property-photo-runtime.js')",'Promise.resolve(fakeOrt)').replace('export async function createSceneOcr(','async function createSceneOcr(');
 runPhotoWorkerSource(executable+'\nglobalThis.makeEngine=createSceneOcr;',context,{timeout:1000});
 const engine=await context.makeEngine(),input=image(160,120,()=>[30,60,90,255]);if(sourceKind==='alpha')input.data[3]=254;
 const parent=new Canvas(input.width,input.height);state.parent=parent;
 const options=sourceKind==='standalone'?{}:sourceKind==='wrong-type'?{sourceCanvas:{width:input.width,height:input.height}}:{sourceCanvas:parent};
 const invoke=method=>method==='recognize'?engine.recognize(input,options):engine.recoverPhoneTails(input,[{text:'06 70',lineId:'head',bounds:rectangle(20,20,80,40),quad:[{x:20,y:20},{x:80,y:20},{x:80,y:40},{x:20,y:40}]}],{...options,acceptCandidate:()=>false});
 return {engine,input,parent,state,canvases,invoke};
}

test('scene sources borrow only fully opaque matching canvases and preserve standalone owned cleanup',async context=>{
 for(const method of ['recognize','recover'])for(const sourceKind of ['opaque','alpha','standalone','wrong-type'])await context.test(method+' '+sourceKind,async()=>{
  const harness=await sourceOwnershipHarness({sourceKind}),before=harness.input.data.slice();
  assert.deepEqual(Array.from(await harness.invoke(method)),[]);assert.deepEqual(harness.input.data,before);
  assert.equal(harness.parent.width,160);assert.equal(harness.parent.height,120);assert.equal(harness.parent.puts,0);assert.equal(harness.parent.fills,0,'The parent canvas is never matted or rewritten by recognition');
  const owned=harness.canvases.filter(canvas=>canvas!==harness.parent);assert.ok(owned.every(canvas=>canvas.width===0&&canvas.height===0),'All private work/crop/alpha sources are released');
  assert.equal(owned.some(canvas=>canvas.puts>0),sourceKind!=='opaque','Any nonopaque pixel, absent canvas or incorrect type retains the original owned source preparation');
  await harness.engine.release();assert.equal(harness.state.released,2);
 });
});

test('scene errors release only owned sources, including failures before preparation returns',async context=>{
 for(const method of ['recognize','recover'])for(const sourceKind of ['opaque','alpha','standalone'])for(const failure of ['inference',...(sourceKind==='opaque'?[]:['preparation'])])await context.test(method+' '+sourceKind+' '+failure,async()=>{
  const harness=await sourceOwnershipHarness({sourceKind,failInference:failure==='inference',failPreparation:failure==='preparation'}),before=harness.input.data.slice();
  await assert.rejects(harness.invoke(method),error=>error.code==='PHOTO_PROCESSING_FAILED');assert.deepEqual(harness.input.data,before);
  assert.equal(harness.parent.width,160);assert.equal(harness.parent.height,120);assert.equal(harness.parent.puts,0);assert.equal(harness.parent.fills,0);
  assert.ok(harness.canvases.filter(canvas=>canvas!==harness.parent).every(canvas=>canvas.width===0&&canvas.height===0),'Even an owned canvas whose preparation throws before return is released');await harness.engine.release();
 });
});

test('fixed FP32 runtime reproduces ONNX Runtime Web tensors, clears buffers and bounds the shared arena',async t=>{
 // Full-output SHA-256 from the 1.23.2 WASM reference on deterministic
 // binary fractions. This checks every probability, including non-winners.
 const {createPhotoRuntime}=await import('../dist/property-photo-runtime.js');
 const files=new Map();
 t.mock.method(globalThis,'fetch',async url=>{
  const name=url.pathname.split('/').at(-1);
  files.set(name,(files.get(name)||0)+1);
  return new Response(await readPhotoWorkerSource(url));
 });
 const models={},open=await createPhotoRuntime(models);
 const detector=await open('detector'),recognizer=await open('recognizer');
 for(const [w,h,expected] of [
  [96,160,'8f994c798618c3f8acd402d359d73e9d6dd1c53ad9db5aaf9c80378be0d1ad69'],
  [323,48,'a0537712e7e62ff41dc35830df5fc35c87fac6ab9948181c39303eb5bfb58ae6'],
  [128,128,'055e51e2065f3fa8d02371985fd9ce50ad5a40967b72dda8d82538f4d82cfd8e'],
  [320,48,'d8774fe517eae9643c0cf7a46f61526c3fac8ac6ce2e1507791a7f8c7ceec84c']
 ]){
  const session=h===48?recognizer:detector;
  await session.prepare();
  let view;
  const digest=session.run(w,h,input=>{
   for(let i=0;i<input.length;i++)input[i]=((i*73+Math.floor(i/29))%257-128)/128;
  },({data},scratch)=>{
   view=data;
   assert.ok(data.buffer.byteLength<=40*1024*1024);
   if(h!==48){
    assert.equal(scratch.buffer,data.buffer);
    assert.ok(scratch.byteOffset+scratch.byteLength<=data.byteOffset);
   }
   return createHash('sha256').update(data).digest('hex');
  });
  assert.equal(digest,expected);
  assert.ok(view.every(x=>x===0));
 }
 assert.throws(()=>recognizer.run(1601,48),/dimensions/);
 assert.throws(()=>detector.run(128,128),/state/);
 await detector.prepare();
 assert.throws(()=>detector.run(961,960),/dimensions/);
 let rejected;
 assert.throws(()=>detector.run(32,32,x=>x.fill(1),out=>{rejected=out.data;throw Error('Rejected output');}),/Rejected output/);
 assert.ok(rejected.every(x=>x===0));
 detector.release();recognizer.release();
 const second=await createPhotoRuntime(models);
 for(const name of ['detector','recognizer'])(await second(name)).release();
 for(const file of ['ppocrv6-small-rec.onnx','detector-weights.bin'])assert.equal(files.get(file),1);
 for(const kind of ['detector','recognizer']){
  for(const blob of [models[kind].slice(1),new Blob([models[kind],'x'])]){
   const wrong=await createPhotoRuntime({[kind]:blob});
   await assert.rejects(wrong(kind),/Invalid model/);
  }
 }
});

test('rejects a mismatched detector plan before passing its offsets to WASM',async t=>{
 const {createPhotoRuntime}=await import('../dist/property-photo-runtime.js');
 t.mock.method(globalThis,'fetch',async url=>new Response(url.pathname.endsWith('.json')?'[]':await readPhotoWorkerSource(url)));
 const open=await createPhotoRuntime();
 await assert.rejects(open('detector'),/Unexpected detector graph/);
});

test('recycling only passes the public model blobs to the next worker until release',async t=>{
 const models={detector:new Blob(['model1']),recognizer:new Blob(['model2'])},inputs=[];
 const previous=globalThis.Worker;
 t.after(()=>{if(previous===undefined)delete globalThis.Worker;else globalThis.Worker=previous;});
 globalThis.Worker=class extends EventTarget{
  postMessage({id,models:cache}){
   inputs.push(cache);
   queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{id,type:'result',models:{...models,extra:'discard'},result:{version:1,width:1920,height:1920,variants:[{},{},{}]}}})));
  }
  terminate(){}
 };
 const api=await import('../dist/property-photo-processing.js?weights');
 try{
  const process=()=>api.processPropertyPhoto(new Blob(['synthetic']));
  await process();await process();api.releasePropertyPhotoProcessor();await process();
  assert.deepEqual(inputs,[undefined,models,undefined]);
 }finally{api.releasePropertyPhotoProcessor();}
});

test('all 900 supported detector layouts fit the fixed heap and leave room for the line queue',async()=>{
 const {detector}=await import('../dist/property-photo-detector.js');
 const asset=file=>readPhotoWorkerSource(new URL('../dist/vendor/photo-scene-ocr/'+file,import.meta.url));
 const graph=JSON.parse(await asset('detector-graph.json'));
 const {instance:{exports:k}}=await WebAssembly.instantiate(await asset('kernels.wasm'));
 // Exercise the real allocation plan, including compaction and memory.grow.
 // Skip only the arithmetic, which is independently checked against full tensors.
 const wasm=Object.fromEntries(Object.entries(k).map(([name,value])=>[name,typeof value==='function'?()=>{}:value]));
 const start=k.__heap_base.value;
 for(let h=32;h<=960;h+=32)for(let w=32;w<=960;w+=32){
  const map=detector({wasm,start},graph,4686404,()=>{},h,w);
  assert.equal(map.length,w*h);
  assert.ok(map.byteOffset>=start+5*w*h);
 }
 assert.ok(k.memory.buffer.byteLength<=40*1024*1024);
 assert.throws(()=>k.memory.grow(641-k.memory.buffer.byteLength/65536),RangeError);
});
