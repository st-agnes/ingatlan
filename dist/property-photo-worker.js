/* One private processing worker. No original pixels or OCR text cross back to the page. */
'use strict';
const base=new URL('./',self.location.href),vendor=new URL('vendor/photo-scene-ocr/',base);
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

async function ocr(id,models){
 if(!recognizer){
  report(id,'loading',0);
  recognizer=import(new URL('property-photo-scene-ocr.js',base).href).then(module=>module.createSceneOcr(models)).catch(reason=>{recognizer=null;throw reason;});
 }
 return recognizer;
}

const coveredBy=(bounds,areas)=>areas.some(area=>area.left<=bounds.left+1&&area.top<=bounds.top+1&&area.right>=bounds.right-1&&area.bottom>=bounds.bottom-1);
function retryRegions(words,areas){
 const regions=[];
 for(const word of words){
  if(coveredBy(word.bounds,areas))continue;
  const text=word.text.trim(),compact=text.replace(/\s/gu,''),digits=compact.replace(/\D/gu,''),email=text.includes('@');
  if(!email&&(/(?:^|[^\p{L}])(?:Ft|HUF|EUR|USD|GBP|m2|m²|nm|millió|million)(?:$|[^\p{L}\p{N}])|[%€$£]/iu.test(text)||/^(?:\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})\.?$/u.test(compact)))continue;
  const angle=Number.isFinite(word.angle)?word.angle:0,uncertain=Number.isFinite(word.confidence)&&word.confidence<.9;
  const vertical=Math.abs(Math.cos(angle))<.5&&compact.length>=2;
  if(email||vertical||digits.length>=5||digits.length>=2&&(/^(?:\+|00|06)/u.test(compact)||uncertain)||uncertain&&compact.length>=2&&Math.abs(angle)>Math.PI/18)regions.push({...word.bounds,angle});
 }
 return regions;
}

async function recognize(imageData,core,id,initializing,sourceCanvas){
 const engine=await initializing,expires=performance.now()+30000;
 let timer,stopped=false,words,wordCount=0,matchChecks=0,progress=30;
 const stop=()=>{if(stopped)return;stopped=true;recognizer=null;try{Promise.resolve(engine.release()).catch(()=>{});}catch{}};
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{stop();reject(safeError());},30000);});
 const check=()=>{if(stopped||performance.now()>=expires)throw safeError();};
 const execute=async()=>{
  let result=[],pending=[],rotations=[0];
  for(let pass=0;pass<rotations.length;pass++){
   check();
   words=await engine.recognize(imageData,{rotation:rotations[pass],deadline:expires,sourceCanvas,onProgress:percent=>{
    if(stopped||!Number.isFinite(percent))return;
    const value=(pass===0?30:45+(pass-1)*5)+Math.round((pass===0?15:5)*Math.max(0,Math.min(100,percent))/100);
    progress=Math.max(progress,value);report(id,'recognizing',progress);
   }});
   check();if(!Array.isArray(words)||(wordCount+=words.length)>4096)throw safeError();
   // Each orientation is one independent pass; never join alternative reads.
   const parse=()=>{
    const areas=core.findContactAreas(words,imageData.width,imageData.height),multiline=core.findMultilineContactAreas(words,imageData.width,imageData.height);
    const at=words.filter(word=>word.text.includes('@')),emails=[],phones=[];
    for(const area of areas){
     const email=at.some(word=>{if(++matchChecks>8_000_000)throw safeError();return word.bounds.left<area.right&&area.left<word.bounds.right&&word.bounds.top<area.bottom&&area.top<word.bounds.bottom;});
     (email?emails:phones).push(area);
    }
    const retained=core.filterContactAreasWithContext(phones,words,imageData.width,imageData.height);
    return core.mergeContactAreas(retained.concat(emails,multiline),imageData.width,imageData.height);
   };
   let found=parse();
   const partialHead=word=>{
    const compact=word.text.replace(/\s/gu,''),digits=compact.replace(/\D/gu,'');
    return !coveredBy(word.bounds,result.concat(found))&&digits.length>=2&&digits.length<=7&&/^(?:\+|00|06)[\d()[\]./\-]*$/u.test(compact);
   };
   if(words.some(partialHead)){
    check();if(typeof engine.recoverPhoneTails!=='function')throw safeError();
    const tails=await engine.recoverPhoneTails(imageData,words,{deadline:expires,sourceCanvas,acceptHead:partialHead,acceptCandidate:({head,tail})=>{
     check();const areas=core.findMultilineContactAreas(words.concat(tail),imageData.width,imageData.height);
     return coveredBy(head.bounds,areas)&&coveredBy(tail.bounds,areas);
    }});
    check();if(!Array.isArray(tails)||tails.length>4||(wordCount+=tails.length)>4096)throw safeError();
    if(tails.length){words.push(...tails);found=parse();}tails.length=0;
   }
   result=core.mergeContactAreas(result.concat(found),imageData.width,imageData.height);
   if(pass===0){
    pending=retryRegions(words,result);
    if(pending.length){
     const angle=pending.reduce((chosen,region)=>Math.abs(region.angle)>Math.abs(chosen)?region.angle:chosen,0);
     rotations.push(...(Math.abs(Math.cos(angle))<.5?[90,45,-45]:angle<0?[45,-45,90]:[-45,45,90]));
    }
   }
   words.length=0;words=null;check();
   if(!pending.length||pending.every(region=>coveredBy(region,result)))break;
  }
  return result;
 };
 try{return await Promise.race([execute(),deadline]);}
 catch(error){stop();throw error;}
 finally{clearTimeout(timer);if(Array.isArray(words))words.length=0;}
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
  // Download/initialize the one OCR runtime while the source is hashed/decoded.
  const models=event.data.models??{};
  const initializing=ocr(id,models);initializing.catch(()=>{});
  const sourceSha256=await sourceHash(file);decoded=await input.decodePropertyPhoto(file);
  const ratio=Math.min(1,1920/Math.max(decoded.width,decoded.height)),width=Math.max(1,Math.round(decoded.width*ratio)),height=Math.max(1,Math.round(decoded.height*ratio));
  canvas=new OffscreenCanvas(width,height);const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw safeError();
  context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(decoded.image,0,0,width,height);decoded.release();decoded=null;
  pixels=context.getImageData(0,0,width,height);const fingerprint=core.createPhotoFingerprint(pixels);
  const areas=await recognize(pixels,core,id,initializing,canvas);core.redactContactAreas(pixels,areas);context.putImageData(pixels,0,0);pixels.data.fill(0);pixels=null;
  report(id,'encoding',65);
  const variants=[];
  variants.push(await encodedVariant(canvas,'gallery.webp',1920,'image/webp',.82));
  variants.push(await encodedVariant(canvas,'thumb.webp',480,'image/webp',.76));
  variants.push(await encodedVariant(canvas,'preview.jpg',1200,'image/jpeg',.82,true));
  if(variants.reduce((total,item)=>total+item.bytes,0)>20*1024*1024)throw safeError();
  self.postMessage({type:'result',id,models,result:{version:1,sourceSha256,width,height,fingerprint,variants}});
 }catch{
  // Never wait for a cold model download to report a bad source file. The
  // coordinator immediately terminates this worker and its WASM heap on error.
  if(recognizer){recognizer.then(engine=>engine.release()).catch(()=>{});recognizer=null;}
  self.postMessage({type:'error',id,code:'PHOTO_PROCESSING_FAILED',message:'A fénykép helyi feldolgozása nem sikerült. Próbáld újra.'});
 }finally{pixels?.data.fill(0);decoded?.release();if(canvas){canvas.width=0;canvas.height=0;}busy=false;}
});
