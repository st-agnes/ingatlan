/** Real same-origin scene models/WASM and codecs: synthetic contacts, never user photos. */
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const modulePath=process.env.PLAYWRIGHT_MODULE;
const playwrightUrl=modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href;
const {chromium}=await import(playwrightUrl);
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});

async function fixture(page,{edge=1600,alpha=false}={}){
 return page.evaluate(async({edge,alpha})=>{
  const canvas=document.createElement('canvas');canvas.width=edge;canvas.height=Math.round(edge*5/8);
  const c=canvas.getContext('2d'),scale=edge/1600;c.scale(scale,scale);
  if(!alpha){const gradient=c.createLinearGradient(0,0,0,1000);gradient.addColorStop(0,'#c6cfd2');gradient.addColorStop(.52,'#d4d7d2');gradient.addColorStop(.53,'#69816a');gradient.addColorStop(1,'#344738');c.fillStyle=gradient;c.fillRect(0,0,1600,1000);}
  c.fillStyle='white';c.font='bold 78px Arial';c.fillText('06 70 123 4567',100,175);
  c.fillStyle=alpha?'white':'black';c.font='64px Arial';c.fillText('agent@example.test',100,400);
  if(!alpha){c.fillStyle='white';c.font='50px Arial';c.fillText('HOME SWEET HOME',100,800);}
  const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
  window.__photoSource=new File([blob],'synthetic-contact.png',{type:'image/png'});
  window.__photoOriginal=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
  window.__photoCoordinateWidth=1600;window.__photoRegions=null;
  return {bytes:blob.size,width:canvas.width,height:canvas.height};
 },{edge,alpha});
}

async function overlayFixture(page,{controls}={}){
 return page.evaluate(async({controls})=>{
  const width=controls?1600:1920,height=controls?1200:1440,canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const c=canvas.getContext('2d'),gradient=c.createLinearGradient(0,0,width,height);gradient.addColorStop(0,'#8e8175');gradient.addColorStop(.48,'#635e59');gradient.addColorStop(1,'#243642');c.fillStyle=gradient;c.fillRect(0,0,width,height);
  // A bounded busy scene: window frames, wall panels and subtle surface texture.
  for(let i=0;i<28;i++){c.fillStyle=i%2?'rgba(210,205,190,.12)':'rgba(20,35,40,.12)';c.fillRect((i*173)%width,(i*113)%height,100+i%7*15,50+i%5*20);}
  c.strokeStyle='rgba(220,215,200,.22)';c.lineWidth=7;for(let i=0;i<5;i++)c.strokeRect(70+i*350,420,250,310);
  const regions=[];
  if(controls){
   const color=controls==='red'?'#f51636':'#fff',rows=[['price','70 123 4567',' Ft'],['date','2025. 06. 28.',''],['area','70 123 4567',' m2'],['normal','HOME SWEET HOME','']];
   c.font='82px Arial';
   rows.forEach(([name,text,suffix],index)=>{const y=180+index*270;c.fillStyle=color;c.fillText(text,100,y);const mixed=controls==='red'&&name==='price'||controls==='white'&&name==='area';c.fillStyle=mixed?(controls==='red'?'#fff':'#f51636'):color;c.fillText(suffix,100+c.measureText(text).width,y);regions.push({name,x:90,y:y-92,w:1050,h:110});});
  }else{
   // Original vector strokes, with varied baselines and lean, exercise handwriting
   // independently of the private reported image or an installed handwriting font.
   const paths={
    '0':'M48 8 C-8 8 -8 151 48 151 C106 151 106 8 48 8 Z',
    '1':'M20 35 L52 9 L52 151',
    '2':'M8 28 C28 -10 103 2 91 45 C87 66 44 101 9 149 L97 149',
    '3':'M8 15 C83 -8 111 42 54 72 C119 75 110 159 8 148',
    '4':'M78 8 L9 96 L99 96 M78 8 L78 153',
    '5':'M95 10 L15 10 L12 72 C100 35 121 152 12 151',
    '6':'M89 12 C24 -1 -11 146 48 151 C111 156 112 72 56 70 C29 69 14 92 14 111',
    '7':'M6 12 L99 12 L32 153',
    '8':'M49 78 C-7 65 0 7 49 8 C100 8 106 66 49 78 C-14 90 -7 153 49 153 C108 153 112 92 49 78',
    '/':'M66 3 L8 159'
   };
   c.strokeStyle='#f51636';c.lineWidth=12;c.lineCap='round';c.lineJoin='round';let x=65;
   [...'20/8641357'].forEach((character,index)=>{c.save();c.translate(x,75+[0,8,-4,5,-3,7,-2,3,0,-5][index]);c.rotate((index%3-1)*.025);c.scale(1.45,1.65);c.stroke(new Path2D(paths[character]));c.restore();x+=character==='/'?125:180;});
   c.save();c.translate(350,890);c.rotate(11*Math.PI/180);c.font='bold 150px Arial';c.fillStyle='#fff';c.fillText('06 50 286 4317',0,0);c.restore();
   c.fillStyle='#fff';c.font='54px Arial';c.fillText('ROOM WITH A VIEW',100,1320);
   regions.push({name:'handwritten',x:45,y:55,w:1770,h:315},{name:'rotated',x:325,y:730,w:1250,h:435},{name:'normal',x:95,y:1255,w:750,h:80});
  }
  const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));window.__photoSource=new File([blob],controls?`synthetic-${controls}-number-labels.png`:'synthetic-drawn-overlays.png',{type:'image/png'});
  window.__photoOriginal=c.getImageData(0,0,width,height);window.__photoCoordinateWidth=width;window.__photoRegions=regions;
  return {width,height,regions:regions.map(r=>r.name)};
 },{controls});
}

function broadOcrCases(){
 const cases=[];
const add=(id,dimension,options={})=>cases.push({id,dimension,text:['06 70 123 4567'],color:'#153bff',angle:0,style:'print',background:'scene',positive:true,...options});
const colors={blue:'#153bff',cyan:'#00cbe8',green:'#26c44c',red:'#f31838',magenta:'#de22bd',orange:'#f18b13',yellow:'#ffe800',white:'#ffffff',black:'#121212',gray:'#858585',purple:'#6f2bc2',brown:'#754326'};
for(const [name,color] of Object.entries(colors))for(const style of ['print','drawn'])add(`hue-${name}-${style}`,'hue',{color,style});
for(const angle of [-90,-45,-25,-10,0,10,25,45,90])for(const style of ['print','drawn'])add(`slope-${angle}-${style}`,'slope',{angle,style,color:'#e52d3a'});
for(const style of ['print','drawn'])for(const [name,text] of [['two-phone',['06 70','123 4567']],['three-phone',['+36','70 123','4567']]])add(`layout-${name}-${style}`,'multiline',{style,text,color:'#213de5'});
for(const angle of [0,25,-25,90])add(`email-${angle}`,'email',{text:['agent@example.test'],angle,color:'#2537ca'});
for(const text of [['agent@','example.test'],['agent','@example.test']])add(`email-multi-${cases.length}`,'multiline-email',{text,color:'#131313'});
for(const [name,color,background] of [['dark-light','#151515','light'],['light-dark','#efefef','dark'],['pale-white','#ffffff','light'],['gray-light','#858585','light'],['gray-dark','#858585','dark'],['blue-light','#253be5','light']])for(const style of ['print','drawn'])add(`contrast-${name}-${style}`,'contrast',{color,background,style});
for(const angle of [-90,-45,-25,25,45,90])for(const [layout,text,style] of [['two-phone',['06 70','123 4567'],'print'],['three-phone',['+36','70 123','4567'],'print'],['two-drawn',['06 70','123 4567'],'drawn'],['email',['agent@','example.test'],'print']])add(`rotated-multiline-${layout}-${angle}`,'rotated-multiline',{angle,text,style,color:'#233be5'});
for(const [name,text] of [['phone-unit',['06 70 m2','123 4567 Ft']],['date-price',['2026. 01. 03.','70 123 4567 Ft']],['international-area',['+36','70 123','4567 m2']],['counts',['35 m2','25 m2','06 db','70 cm']]])add(`negative-multiline-${name}`,'negative-multiline',{text,color:'#233be5',positive:false});
for(const angle of [-90,-45,-25,25,45,90])add(`negative-rotated-multiline-unit-${angle}`,'negative-rotated-multiline',{angle,text:['+36','70 123','4567 m2'],color:'#233be5',positive:false});
for(const [name,text] of [['price',['70 123 4567 Ft']],['area',['70 123 4567 m2']],['date',['2026. 01. 03.']],['label',['HOME SWEET HOME']],['dimensions',['35 m2 + 25 m2']],['year',['2025 / 1986 / 2000']]])for(const color of ['#173bff','#f31838','#ffffff'])add(`negative-${name}-${color.slice(1)}`,'negative',{text,color,positive:false});

 return cases;
}

async function broadFixture(page,spec){
 return page.evaluate(async spec=>{
  const width=1200,height=900,canvas=document.createElement('canvas'),mask=document.createElement('canvas');canvas.width=mask.width=width;canvas.height=mask.height=height;
  const c=canvas.getContext('2d'),m=mask.getContext('2d');
  if(spec.background==='light'||spec.background==='dark'){c.fillStyle=spec.background==='light'?'#d7d9de':'#252a31';c.fillRect(0,0,width,height);}
  else{const gradient=c.createLinearGradient(0,0,width,height);gradient.addColorStop(0,'#a6aeb2');gradient.addColorStop(.4,'#748288');gradient.addColorStop(1,'#3e5b54');c.fillStyle=gradient;c.fillRect(0,0,width,height);for(let i=0;i<35;i++){c.fillStyle=i%2?'rgba(230,225,210,.08)':'rgba(20,40,40,.08)';c.fillRect((i*179)%width,(i*97)%height,80+i%7*17,40+i%5*21);}c.strokeStyle='rgba(200,190,170,.15)';c.lineWidth=4;for(let i=0;i<4;i++)c.strokeRect(70+i*280,120,190,600);}
  // Independent hand-drawn paths: wavy lean, varied baseline, no OCR font.
  const paths={
   '0':'M42 5 C5 0 -7 33 1 77 C6 109 47 113 64 79 C83 43 78 1 42 5 Z',
   '1':'M5 25 L29 6 L28 105 M9 105 L51 105',
   '2':'M2 25 C7 -6 65 -4 68 25 C73 52 15 76 1 103 L72 103',
   '3':'M3 8 C49 -6 79 25 37 47 C84 49 79 103 12 105',
   '4':'M52 5 L2 68 L72 68 M53 5 L52 107',
   '5':'M66 6 L9 6 L5 49 C75 30 88 106 9 104',
   '6':'M64 8 C23 -9 -12 95 26 106 C66 122 90 65 54 51 C29 39 5 66 8 81',
   '7':'M-1 7 L71 7 L20 107',
   '8':'M37 50 C-10 37 -6 4 38 3 C78 2 81 39 37 50 C-12 59 -6 108 35 108 C79 109 87 69 37 50',
   '9':'M59 34 C60 3 19 -8 3 25 C-14 66 51 77 63 36 C62 67 43 104 8 109',
   '+':'M3 51 L65 51 M34 17 L34 84'
  };
  const lineHeight=spec.style==='drawn'?130:105,nominalWidth=spec.style==='drawn'?Math.max(...spec.text.map(t=>[...t].reduce((n,ch)=>n+(ch===' '?35:80),0))):Math.max(...spec.text.map(t=>{m.font='bold 80px Arial';return m.measureText(t).width;}));
  const maxWidth=spec.angle%180===0?1020:spec.angle%90===0?740:850,scale=Math.min(1,maxWidth/nominalWidth);
  function draw(ctx,color){ctx.save();ctx.translate(width/2,height/2);ctx.rotate(spec.angle*Math.PI/180);ctx.scale(scale,scale);ctx.fillStyle=color;ctx.strokeStyle=color;ctx.lineWidth=7;ctx.lineCap='round';ctx.lineJoin='round';
   for(let line=0;line<spec.text.length;line++){const text=spec.text[line],y=(line-(spec.text.length-1)/2)*lineHeight;
    if(spec.style==='drawn'){let x=-nominalWidth/2;for(let i=0;i<text.length;i++){const ch=text[i];if(paths[ch]){ctx.save();ctx.translate(x,y-55+[0,3,-2,4,-3,1][i%6]);ctx.rotate((i%3-1)*.025);ctx.transform(1,0,.03*(i%2),1,0,0);ctx.stroke(new Path2D(paths[ch]));ctx.restore();}x+=ch===' '?35:80;}}
    else{ctx.font='bold 80px Arial';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,0,y);}
   }ctx.restore();
  }
  draw(c,spec.color);draw(m,'#ffffff');const d=m.getImageData(0,0,width,height).data,points=[];let minX=width,minY=height,maxX=0,maxY=0;
  // Sample solid ink at 3px spacing: coverage reflects complete text, not just 1 hit.
  for(let y=0;y<height;y+=3)for(let x=0;x<width;x+=3)if(d[(y*width+x)*4+3]>160){points.push([x,y]);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
  const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
  window.__photoSource=new File([blob],`synthetic-${spec.id}.png`,{type:'image/png'});
  window.__photoOriginal=c.getImageData(0,0,width,height);window.__photoCoordinateWidth=width;
  window.__photoRegions=[{name:'contact',x:minX,y:minY,w:maxX-minX+1,h:maxY-minY+1}];
  window.__photoInkPoints=points;
  return {width,height};
 },spec);
}

async function run(page){
 return page.evaluate(async()=>{
  const {processPropertyPhoto}=await import('/property-photo-processing.js');
  const phases=[],start=performance.now();let ticks=0;const timer=setInterval(()=>ticks++,10);
  try{
   window.__photoContactAreas=null;
   const result=await processPropertyPhoto(window.__photoSource,{onProgress:p=>phases.push(p.phase)});
   const expectedHash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await window.__photoSource.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
   const regions=window.__photoRegions||[{name:'phone',x:100,y:100,w:570,h:90},{name:'email',x:100,y:335,w:650,h:80},{name:'normal',x:100,y:750,w:600,h:65}],coordinateWidth=window.__photoCoordinateWidth||1600;
   const core=await import('/property-photo-processing-core.js'),expectedFingerprint=core.createPhotoFingerprint(window.__photoOriginal),original=new OffscreenCanvas(window.__photoOriginal.width,window.__photoOriginal.height);original.getContext('2d').putImageData(window.__photoOriginal,0,0);
   function energy(image,region){
    const scale=image.width/coordinateWidth,x=Math.round(region.x*scale),y=Math.round(region.y*scale),w=Math.round(region.w*scale),h=Math.round(region.h*scale),d=image.data;let count=0,total=0;
    for(let yy=y;yy<Math.min(image.height,y+h);yy++)for(let xx=x+1;xx<Math.min(image.width,x+w);xx++){
     for(let k=0;k<3;k++)total+=Math.abs(d[(yy*image.width+xx-1)*4+k]-d[(yy*image.width+xx)*4+k])/3;count++;
    }
    return count?total/count:0;
   }
   const variants=[];
   for(const variant of result.variants){
    const bitmap=await createImageBitmap(variant.file),canvas=new OffscreenCanvas(bitmap.width,bitmap.height),c=canvas.getContext('2d');c.drawImage(bitmap,0,0);bitmap.close();const pixels=c.getImageData(0,0,canvas.width,canvas.height);
    const actualHash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await variant.file.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
    c.clearRect(0,0,canvas.width,canvas.height);c.drawImage(original,0,0,canvas.width,canvas.height);const reference=c.getImageData(0,0,canvas.width,canvas.height);
    variants.push({name:variant.name,type:variant.file.type,bytes:variant.file.size,declaredBytes:variant.bytes,hashMatches:actualHash===variant.sha256,width:canvas.width,height:canvas.height,energy:Object.fromEntries(regions.map(r=>[r.name,energy(pixels,r)])),originalEnergy:Object.fromEntries(regions.map(r=>[r.name,energy(reference,r)]))});canvas.width=canvas.height=0;
   }
   original.width=original.height=0;
   const points=window.__photoInkPoints,areas=window.__photoContactAreas||[],inkCoverage=Array.isArray(points)?points.filter(([x,y])=>areas.some(a=>x>=a.left&&x<a.right&&y>=a.top&&y<a.bottom)).length/points.length:null;
   return {ms:Math.round(performance.now()-start),ticks,phases,contactAreas:window.__photoContactAreas,inkCoverage,sourceHashMatches:result.sourceSha256===expectedHash,fingerprintMatches:JSON.stringify(result.fingerprint)===JSON.stringify(expectedFingerprint),width:result.width,height:result.height,variants};
  }finally{clearInterval(timer);}
 });
}

async function setup({fallback=false,recordAreas=false}={}){
 const context=await browser.newContext(),requests=[],errors=[];
 await context.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();await route.continue();});
 if(fallback||recordAreas){
  let source=await readFile(new URL('../dist/property-photo-worker.js',import.meta.url),'utf8');
  if(recordAreas){
   assert.ok(source.includes('core.redactContactAreas(pixels,areas);'));assert.ok(source.includes('width,height,fingerprint,variants}});'));
   source=source.replace('core.redactContactAreas(pixels,areas);','self.__testContactAreas=areas;core.redactContactAreas(pixels,areas);').replace('width,height,fingerprint,variants}});','width,height,fingerprint,variants,__testContactAreas:self.__testContactAreas}});');
  }
  const prefix=fallback?`const nativeEncode=OffscreenCanvas.prototype.convertToBlob;OffscreenCanvas.prototype.convertToBlob=function(options){return nativeEncode.call(this,options?.type==='image/webp'?{...options,type:'image/png'}:options);};\n`:'';
  await context.route('**/property-photo-worker.js',route=>route.fulfill({contentType:'text/javascript',body:prefix+source}));
 }
 context.on('request',request=>requests.push({url:request.url(),method:request.method()}));
 await context.addInitScript(()=>{const Native=window.Worker;window.__processingWorkers=0;window.Worker=class extends Native{constructor(url,options){super(url,options);if(String(url).includes('/property-photo-worker.js')){window.__processingWorkers++;this.addEventListener('message',event=>{if(event.data?.type==='result'&&Array.isArray(event.data.result?.__testContactAreas))window.__photoContactAreas=event.data.result.__testContactAreas;});}}};});
 const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);
 return {context,page,requests,errors};
}

try{
 const main=await setup({recordAreas:true});
 try{
  await fixture(main.page);const result=await run(main.page);
  assert.equal(result.sourceHashMatches,true);assert.equal(result.width,1600);assert.equal(result.height,1000);assert.ok(result.ticks>5,'Heavy work leaves the page event loop responsive');
  assert.ok(result.phases.includes('recognizing'));assert.ok(result.phases.includes('encoding'));
  assert.deepEqual(result.variants.map(x=>x.name),['gallery.webp','thumb.webp','preview.jpg']);
  for(const variant of result.variants){
   assert.equal(variant.hashMatches,true);assert.equal(variant.bytes,variant.declaredBytes);assert.ok(variant.bytes>0);
   assert.ok(variant.energy.phone<1.6,`${variant.name} phone edges are strongly blurred: ${variant.energy.phone}`);
   assert.ok(variant.energy.email<1.6,`${variant.name} email edges are strongly blurred: ${variant.energy.email}`);
   assert.ok(variant.energy.normal>2,`${variant.name} ordinary lettering remains legible: ${variant.energy.normal}`);
  }
  assert.deepEqual(result.variants.map(x=>x.width),[1600,480,1200]);
  assert.ok(main.requests.some(x=>x.url.endsWith('ppocrv5-mobile-det.onnx')),'Real scene detector is fetched from the app');
  assert.ok(main.requests.some(x=>x.url.endsWith('ppocrv6-small-rec.onnx')),'Real handwriting recognizer is fetched from the app');
  assert.ok(main.requests.some(x=>x.url.endsWith('.wasm')),'Real OCR WASM executes');
  assert.ok(main.requests.every(x=>x.method==='GET'),'No original pixels are submitted to a server');
  assert.deepEqual(main.errors,[]);
  console.log(`Real client OCR: contacts blurred in all3 derivatives, ordinary text preserved, hashes verified, responsive page (${result.ms}ms).`);

  const assetCount=main.requests.filter(x=>x.url.includes('/vendor/photo-')).length,warm=await run(main.page);
  assert.equal(warm.phases.includes('loading'),false,'The next file reuses the already initialized engine');
  assert.equal(main.requests.filter(x=>x.url.includes('/vendor/photo-')).length,assetCount,'A warm file downloads no model/core assets');
  assert.equal(await main.page.evaluate(()=>window.__processingWorkers),1);
  assert.deepEqual(warm.variants.map(x=>x.bytes),result.variants.map(x=>x.bytes),'Lossless Gray8 staging remains deterministic across files');
  console.log(`Warm client OCR reuses one engine without asset downloads (${warm.ms}ms).`);

  // An aborted job must release the processing queue and its WASM worker.
  const recovery=await main.page.evaluate(async()=>{
   const api=await import('/property-photo-processing.js'),abort=new AbortController();let code;
   try{await api.processPropertyPhoto(window.__photoSource,{signal:abort.signal,onProgress:()=>abort.abort()});}catch(error){code=error.code;}
   const result=await api.processPropertyPhoto(window.__photoSource,{onProgress:()=>{throw new Error('caller callback');}});api.releasePropertyPhotoProcessor();return {code,variants:result.variants.length,workers:window.__processingWorkers};
  });
  assert.equal(recovery.code,'PHOTO_PROCESS_CANCELLED');assert.equal(recovery.variants,3);assert.equal(recovery.workers,2);
  console.log('Client processing abort, queued retry and throwing progress callback recovery passed.');
  const corrupt=await main.page.evaluate(async()=>{
   const api=await import('/property-photo-processing.js');let code;
   try{await api.processPropertyPhoto(new File(['broken'],'broken.png',{type:'image/png'}));}catch(error){code=error.code;}
   const next=await api.processPropertyPhoto(window.__photoSource);api.releasePropertyPhotoProcessor();return {code,variants:next.variants.length};
  });
  assert.equal(corrupt.code,'PHOTO_PROCESSING_FAILED');assert.equal(corrupt.variants,3);assert.deepEqual(main.errors,[]);
  console.log('Bad source during parallel cold initialization fails safely and the next image still completes.');

  await overlayFixture(main.page);const overlays=await run(main.page);
  assert.equal(overlays.sourceHashMatches,true);assert.equal(overlays.fingerprintMatches,true,'OCR preprocessing leaves the original fingerprint unchanged');
  assert.equal(overlays.variants.length,3);
  for(const variant of overlays.variants){
   assert.equal(variant.hashMatches,true);assert.equal(variant.bytes,variant.declaredBytes);
   for(const name of ['handwritten','rotated'])assert.ok(variant.energy[name]<variant.originalEnergy[name]*.45,`${variant.name} ${name} contact edges are strongly blurred: ${variant.energy[name]} / ${variant.originalEnergy[name]}`);
   assert.ok(variant.energy.normal>variant.originalEnergy.normal*.7,`${variant.name} ordinary lettering remains unchanged`);
  }
  console.log(`Original hand-drawn red and rotated white contacts blurred in all3 derivatives; ordinary lettering and original identity preserved (${overlays.ms}ms).`);

  for(const color of ['red','white']){
   await overlayFixture(main.page,{controls:color});const controls=await run(main.page);
   assert.equal(controls.sourceHashMatches,true);assert.equal(controls.fingerprintMatches,true);
   assert.deepEqual(controls.contactAreas,[],`${color} numeric/ordinary-label controls produce zero redaction regions`);
   for(const variant of controls.variants){
    assert.equal(variant.hashMatches,true);
    // Chroma subsampling softens red thumbnail edges more than white lettering;
    // strong redaction retains far less than this codec allowance.
    for(const name of ['price','date','area','normal'])assert.ok(variant.energy[name]>variant.originalEnergy[name]*(variant.name==='thumb.webp'?.6:.7),`${variant.name} ${color} ${name} remains legible, including differently colored unit context: ${variant.energy[name]} / ${variant.originalEnergy[name]}`);
   }
   console.log(`Real OCR preserves ${color} price/date/measurement/ordinary-label controls, including mixed-color units (${controls.ms}ms).`);
  }
  const broadCases=broadOcrCases(),broadRecords=[],broadFailures=[];let positive=0,negative=0,broadMs=0;
  for(const spec of broadCases){
   let broad;try{
   await broadFixture(main.page,spec);broad=await run(main.page);broadMs+=broad.ms;
   assert.equal(broad.sourceHashMatches,true,`${spec.id}: source identity unchanged`);
   assert.equal(broad.fingerprintMatches,true,`${spec.id}: original-scene fingerprint unchanged`);
   assert.equal(broad.variants.length,3,`${spec.id}: all derivatives completed`);
   if(spec.positive){
    positive++;
    assert.ok(broad.inkCoverage>=.98,`${spec.id}: the complete synthetic contact is inside redaction regions (${broad.inkCoverage})`);
   }else{
    negative++;
    assert.deepEqual(broad.contactAreas,[],`${spec.id}: ordinary property text has no redaction regions`);
   }
   for(const variant of broad.variants){
    assert.equal(variant.hashMatches,true,`${spec.id}: ${variant.name} hash`);
    assert.equal(variant.bytes,variant.declaredBytes,`${spec.id}: ${variant.name} length`);
    if(spec.positive)assert.ok(variant.energy.contact<variant.originalEnergy.contact*.5,`${spec.id}: ${variant.name} contact strokes removed (${variant.energy.contact} / ${variant.originalEnergy.contact})`);
    else assert.ok(variant.energy.contact>variant.originalEnergy.contact*(variant.name==='thumb.webp'?.6:.7),`${spec.id}: ${variant.name} ordinary text preserved`);
   }
   }catch(error){broadFailures.push({id:spec.id,message:error.message});}
   finally{broadRecords.push({id:spec.id,dimension:spec.dimension,positive:spec.positive,...(broad||{})});}
  }
  // Optional local/CI diagnostic artifact contains only generated synthetic cases.
  if(process.env.PHOTO_OCR_REPORT)await writeFile(process.env.PHOTO_OCR_REPORT,JSON.stringify({cases:broadRecords,failures:broadFailures},null,2));
  assert.deepEqual(broadFailures,[],`Broad scene OCR regressions: ${broadFailures.map(f=>`${f.id}: ${f.message}`).join('\n')}`);
  console.log(`Broad real-model scene OCR: ${positive} printed/drawn/color/contrast/angle/multiline contacts masked in all3derivatives; ${negative} price/date/area/label controls preserved (${Math.round(broadMs/1000)}s).`);
  assert.ok(main.requests.every(x=>x.method==='GET'),'Every OCR pass keeps the original pixels on this device');
  assert.deepEqual(main.errors,[]);
 }finally{await main.context.close();}

 const fallback=await setup({fallback:true});
 try{
  await fixture(fallback.page,{edge:1000,alpha:true});const result=await run(fallback.page);
  assert.deepEqual(result.variants.map(x=>x.type),['image/webp','image/webp','image/jpeg']);
  assert.ok(result.variants.every(x=>x.hashMatches));
  assert.ok(fallback.requests.some(x=>x.url.includes('/photo-webp/')&&x.url.endsWith('.wasm')),'Real WASM encoder supports browsers without native WebP encoding');
  assert.deepEqual(fallback.errors,[]);
  console.log('Transparent input and real WebP WASM encoder fallback passed.');
 }finally{await fallback.context.close();}
}finally{await browser.close();}
