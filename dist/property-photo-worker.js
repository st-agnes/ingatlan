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
 const worker=await initializing;
 let timer,stopped=false,wordCount=0,passes=0;
 const stop=()=>{if(stopped)return;stopped=true;recognizer=null;try{Promise.resolve(worker.terminate()).catch(()=>{});}catch{}};
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{stop();reject(safeError());},30000);});
 const execute=async()=>{
  const areas=[],emailAreas=[];let matchChecks=0;
  // Currency/measurement suffixes qualify numbers, never email addresses.
  const matches=(words,width,height)=>{
   const found=core.findContactAreas(words,width,height),at=words.filter(word=>word.text.includes('@')),emails=[],phones=[];
   for(const area of found){
    const email=at.some(word=>{if(++matchChecks>8_000_000)throw safeError();return word.bounds.left<area.right&&area.left<word.bounds.right&&word.bounds.top<area.bottom&&area.top<word.bounds.bottom;});
    (email?emails:phones).push(area);
   }
   return {emails,phones};
  };
  async function pass(view,mode){
   let gray=view.data,image;
   try{
    if(stopped||++passes>9)throw safeError();
    const header=new TextEncoder().encode(`P5\n${view.width} ${view.height}\n255\n`);
    image=new Uint8Array(header.length+gray.length);image.set(header);image.set(gray,header.length);gray.fill(0);gray=null;
    // Keep the full alphabet: a digits-only recognizer can erase price units.
    await worker.setParameters({tessedit_pageseg_mode:mode,tessedit_char_whitelist:''});
    if(stopped)throw safeError();report(id,'recognizing',30+Math.round(30*(passes-1)/9));
    const result=await worker.recognize(image,{rotateAuto:false},{text:false,tsv:true,blocks:false});
    if(stopped)throw safeError();
    const words=wordsFromTsv(result.data.tsv);wordCount+=words.length;if(wordCount>4096)throw safeError();
    await worker.removeFile('/input');return words;
   }finally{gray?.fill(0);image?.fill(0);}
  }
  // Every image explicitly restores the ordinary sparse-text mode first.
  const baseline=await pass({data:core.createOcrGray(imageData),width:imageData.width,height:imageData.height},'11');
  const initial=matches(baseline,imageData.width,imageData.height);areas.push(...initial.phones);emailAreas.push(...initial.emails);baseline.length=0;
  const candidates=core.findOcrLineCandidates(imageData);
  if(!Array.isArray(candidates)||candidates.length>4)throw safeError();
  for(const candidate of candidates){
   if(stopped)throw safeError();
   const view=core.createOcrLineView(imageData,candidate),words=await pass(view,'7');
   const found=matches(words,view.width,view.height),local=found.phones;emailAreas.push(...core.mapOcrLineAreas(found.emails,view,imageData.width,imageData.height));words.length=0;
   const mapped=core.mapOcrLineAreas(local,view,imageData.width,imageData.height);
   const region=core.mapOcrLineAreas([{left:0,top:0,right:view.width,bottom:view.height}],view,imageData.width,imageData.height)[0];
   const overlaps=region&&areas.some(area=>area.left<region.right&&region.left<area.right&&area.top<region.bottom&&region.top<area.bottom);
   if(local.length||overlaps){
    // An isolated ink color can hide a differently colored Ft/m² suffix.
    const context=core.createOcrLineView(imageData,candidate,{isolate:'context'}),contextWords=await pass(context,'7');
    const sourceWords=contextWords.map(word=>({...word,bounds:core.mapOcrLineAreas([word.bounds],context,imageData.width,imageData.height)[0]})).filter(word=>word.bounds);
    areas.push(...mapped);
    const kept=core.filterContactAreasWithContext(areas,sourceWords,imageData.width,imageData.height);areas.length=0;areas.push(...kept);contextWords.length=sourceWords.length=0;
   }
   if(areas.length+emailAreas.length>4096)throw safeError();
  }
  return core.mergeContactAreas(areas.concat(emailAreas),imageData.width,imageData.height);
 };
 try{return await Promise.race([execute(),deadline]);}
 catch(error){stop();throw error;}
 finally{clearTimeout(timer);}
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
  const areas=await recognize(pixels,core,id,initializing);core.redactContactAreas(pixels,areas);context.putImageData(pixels,0,0);pixels.data.fill(0);pixels=null;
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
