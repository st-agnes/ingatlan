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
  return {bytes:blob.size,width:canvas.width,height:canvas.height};
 },{edge,alpha});
}

async function run(page){
 return page.evaluate(async()=>{
  const {processPropertyPhoto}=await import('/property-photo-processing.js');
  const phases=[],start=performance.now();let ticks=0;const timer=setInterval(()=>ticks++,10);
  try{
   const result=await processPropertyPhoto(window.__photoSource,{onProgress:p=>phases.push(p.phase)});
   const expectedHash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await window.__photoSource.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
   const regions=[{name:'phone',x:100,y:100,w:570,h:90},{name:'email',x:100,y:335,w:650,h:80},{name:'normal',x:100,y:750,w:600,h:65}];
   function energy(image,region){
    const scale=image.width/1600,x=Math.round(region.x*scale),y=Math.round(region.y*scale),w=Math.round(region.w*scale),h=Math.round(region.h*scale),d=image.data;let count=0,total=0;
    for(let yy=y;yy<Math.min(image.height,y+h);yy++)for(let xx=x+1;xx<Math.min(image.width,x+w);xx++){
     let previous=0,next=0;for(let k=0;k<3;k++){previous+=d[(yy*image.width+xx-1)*4+k];next+=d[(yy*image.width+xx)*4+k];}total+=Math.abs(previous-next)/3;count++;
    }
    return count?total/count:0;
   }
   const variants=[];
   for(const variant of result.variants){
    const bitmap=await createImageBitmap(variant.file),canvas=new OffscreenCanvas(bitmap.width,bitmap.height),c=canvas.getContext('2d');c.drawImage(bitmap,0,0);bitmap.close();const pixels=c.getImageData(0,0,canvas.width,canvas.height);
    const actualHash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await variant.file.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
    variants.push({name:variant.name,type:variant.file.type,bytes:variant.file.size,declaredBytes:variant.bytes,hashMatches:actualHash===variant.sha256,width:canvas.width,height:canvas.height,energy:Object.fromEntries(regions.map(r=>[r.name,energy(pixels,r)]))});canvas.width=canvas.height=0;
   }
   return {ms:Math.round(performance.now()-start),ticks,phases,sourceHashMatches:result.sourceSha256===expectedHash,width:result.width,height:result.height,variants};
  }finally{clearInterval(timer);}
 });
}

async function setup({fallback=false}={}){
 const context=await browser.newContext(),requests=[],errors=[];
 await context.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();await route.continue();});
 if(fallback){const source=await readFile(new URL('../dist/property-photo-worker.js',import.meta.url),'utf8');await context.route('**/property-photo-worker.js',route=>route.fulfill({contentType:'text/javascript',body:`const nativeEncode=OffscreenCanvas.prototype.convertToBlob;OffscreenCanvas.prototype.convertToBlob=function(options){return nativeEncode.call(this,options?.type==='image/webp'?{...options,type:'image/png'}:options);};\n${source}`}));}
 context.on('request',request=>requests.push({url:request.url(),method:request.method()}));
 await context.addInitScript(()=>{const Native=window.Worker;window.__processingWorkers=0;window.Worker=class extends Native{constructor(url,options){super(url,options);if(String(url).includes('/property-photo-worker.js'))window.__processingWorkers++;}};});
 const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);
 return {context,page,requests,errors};
}

try{
 const main=await setup();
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
