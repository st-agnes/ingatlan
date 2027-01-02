/* One private processing worker. No original pixels or OCR text cross back to the page. */
'use strict';
const base=new URL('./',self.location.href),vendor=new URL('vendor/photo-ocr/',base);
let modules,recognizer,busy=false;
const safeError=()=>Object.assign(new Error('A fénykép helyi feldolgozása nem sikerült. Próbáld újra.'),{code:'PHOTO_PROCESSING_FAILED'});
const report=(id,phase,percent)=>self.postMessage({type:'progress',id,progress:{phase,percent}});
const hashBytes=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),value=>value.toString(16).padStart(2,'0')).join('');

async function load(id){
 modules??=Promise.all([import(new URL('property-photo-input.js',base).href),import(new URL('property-photo-processing-core.js',base).href)]);
 if(!self.sha256)importScripts(new URL('sha256.min.js',vendor).href);
 return modules;
}

async function sourceHash(file){
 const hash=self.sha256.create();
 for(let offset=0;offset<file.size;offset+=1024*1024)hash.update(new Uint8Array(await file.slice(offset,offset+1024*1024).arrayBuffer()));
 return hash.hex();
}

async function ocr(id){
 if(!recognizer){
  report(id,'loading',0);
  if(!self.Tesseract)importScripts(new URL('tesseract.min.js',vendor).href);
  const simd=WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]));
  recognizer=self.Tesseract.createWorker('eng',1,{
   workerPath:new URL('worker.min.js',vendor).href,
   corePath:new URL(simd?'tesseract-core-simd-lstm.js':'tesseract-core-lstm.js',vendor).href,
   langPath:vendor.href,workerBlobURL:false,cachePath:'lakaspiac-photo-eng-fast-4.1-v1',gzip:true,
   logger:()=>{},errorHandler:()=>{}
  },{load_system_dawg:'0',load_freq_dawg:'0',load_unambig_dawg:'0',load_punc_dawg:'0',load_number_dawg:'0',load_bigram_dawg:'0'}).then(async worker=>{
   await worker.setParameters({tessedit_pageseg_mode:'11',user_defined_dpi:'150',classify_enable_learning:'0',debug_file:'/dev/null'});
   return worker;
  }).catch(reason=>{recognizer=null;throw reason;});
 }
 return recognizer;
}

function wordsFromTsv(tsv){
 if(typeof tsv!=='string'||tsv.length>2*1024*1024)throw safeError();
 const words=[],lines=new Map();
 for(const line of tsv.split('\n').slice(1)){
  const fields=line.replace(/\r$/,'').split('\t');if(fields[0]!=='5')continue;
  const text=fields.slice(11).join('\t').trim();if(!text)continue;
  if(text.length>256||words.length>=4096)throw safeError();
  const key=fields.slice(1,5).join(':');if(!lines.has(key))lines.set(key,lines.size+1);
  const [left,top,width,height]=fields.slice(6,10).map(Number);
  if(![left,top,width,height].every(Number.isFinite)||width<=0||height<=0)throw safeError();
  words.push({text,bounds:{left,top,right:left+width,bottom:top+height},lineId:lines.get(key),confidence:Number(fields[10])});
 }
 return words;
}

async function recognize(imageData,core,id,initializing){
 let gray=core.createOcrGray(imageData),image;
 try{
  // Leptonica reads binary PGM directly: preserve every Gray8 pixel without
  // RGBA expansion, another canvas, PNG compression or another lossy encoding.
  const header=new TextEncoder().encode(`P5\n${imageData.width} ${imageData.height}\n255\n`);
  image=new Uint8Array(header.length+gray.length);image.set(header);image.set(gray,header.length);
  gray.fill(0);gray=null;
  const worker=await initializing;report(id,'recognizing',30);
  let timer;
  try{
   const result=await Promise.race([worker.recognize(image,{rotateAuto:false},{text:false,tsv:true,blocks:false}),new Promise((_,reject)=>{timer=setTimeout(()=>{recognizer=null;worker.terminate();reject(safeError());},30000);})]);
   return wordsFromTsv(result.data.tsv);
  }finally{clearTimeout(timer);image.fill(0);try{await worker.removeFile('/input');}catch{recognizer=null;await worker.terminate();}}
 }finally{gray?.fill(0);image?.fill(0);}
}

async function encodedVariant(source,name,maxEdge,type,quality,white=false){
 const ratio=Math.min(1,maxEdge/Math.max(source.width,source.height)),width=Math.max(1,Math.round(source.width*ratio)),height=Math.max(1,Math.round(source.height*ratio));
 // The sanitized gallery is already bounded. Encode it directly instead of
 // allocating another full-size surface; smaller/matted derivatives own theirs.
 const owned=white||width!==source.width||height!==source.height,canvas=owned?new OffscreenCanvas(width,height):source;
 try{
  const context=canvas.getContext('2d');if(!context)throw safeError();
  if(owned){if(white){context.fillStyle='#fff';context.fillRect(0,0,width,height);}context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(source,0,0,width,height);}
  let file=await canvas.convertToBlob({type,quality});
  if(type==='image/webp'&&file.type!=='image/webp'){
   const encode=(await import(new URL('vendor/photo-webp/encode.js',base).href)).default;
   file=new Blob([await encode(context.getImageData(0,0,width,height),{quality:Math.round(quality*100),method:4,thread_level:0})],{type});
  }
  if(file.type!==type||!file.size||file.size>15*1024*1024)throw safeError();
  return{name,contentType:type,bytes:file.size,sha256:await hashBytes(await file.arrayBuffer()),file};
 }finally{if(owned){canvas.width=0;canvas.height=0;}}
}

self.addEventListener('message',async event=>{
 const {type,id,file}=event.data??{};if(type!=='process'||typeof id!=='string')return;
 if(busy){self.postMessage({type:'error',id,code:'PHOTO_PROCESSING_BUSY',message:'Várd meg a másik fénykép feldolgozását.'});return;}
 busy=true;let decoded,canvas,pixels;
 try{
  if(typeof OffscreenCanvas!=='function'||typeof createImageBitmap!=='function'||typeof WebAssembly!=='object')throw safeError();
  const [input,core]=await load(id);input.validatePropertyPhotoFile(file);report(id,'preparing',5);
  // Download/initialize the one OCR engine while the source is hashed/decoded.
  const initializing=ocr(id);initializing.catch(()=>{});
  const sourceSha256=await sourceHash(file);decoded=await input.decodePropertyPhoto(file);
  const ratio=Math.min(1,1920/Math.max(decoded.width,decoded.height)),width=Math.max(1,Math.round(decoded.width*ratio)),height=Math.max(1,Math.round(decoded.height*ratio));
  canvas=new OffscreenCanvas(width,height);const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw safeError();
  context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(decoded.image,0,0,width,height);decoded.release();decoded=null;
  pixels=context.getImageData(0,0,width,height);const fingerprint=core.createPhotoFingerprint(pixels);
  const words=await recognize(pixels,core,id,initializing),areas=core.findContactAreas(words,width,height);core.redactContactAreas(pixels,areas);words.length=0;context.putImageData(pixels,0,0);pixels.data.fill(0);pixels=null;
  report(id,'encoding',65);
  const variants=[];
  variants.push(await encodedVariant(canvas,'gallery.webp',1920,'image/webp',.82));
  variants.push(await encodedVariant(canvas,'thumb.webp',480,'image/webp',.76));
  variants.push(await encodedVariant(canvas,'preview.jpg',1200,'image/jpeg',.82,true));
  if(variants.reduce((total,item)=>total+item.bytes,0)>20*1024*1024)throw safeError();
  self.postMessage({type:'result',id,result:{version:1,sourceSha256,width,height,fingerprint,variants}});
 }catch{
  // Never wait for a cold model download to report a bad source file. The
  // coordinator immediately terminates this worker and its child on error.
  if(recognizer){recognizer.then(worker=>worker.terminate()).catch(()=>{});recognizer=null;}
  self.postMessage({type:'error',id,code:'PHOTO_PROCESSING_FAILED',message:'A fénykép helyi feldolgozása nem sikerült. Próbáld újra.'});
 }finally{pixels?.data.fill(0);decoded?.release();if(canvas){canvas.width=0;canvas.height=0;}busy=false;}
});
