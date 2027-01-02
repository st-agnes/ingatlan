/** Real same-origin Tesseract/WASM and codecs: synthetic contacts, never user photos. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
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
   return {ms:Math.round(performance.now()-start),ticks,phases,contactAreas:window.__photoContactAreas,sourceHashMatches:result.sourceSha256===expectedHash,fingerprintMatches:JSON.stringify(result.fingerprint)===JSON.stringify(expectedFingerprint),width:result.width,height:result.height,variants};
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
  assert.ok(main.requests.some(x=>x.url.endsWith('eng.traineddata.gz')),'Real model is fetched from the app');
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
