export const PROPERTY_PHOTO_PROCESSING_VERSION=1;
export const PROPERTY_PHOTO_WORKER_FILE_BUDGET=8;
export const PROPERTY_PHOTO_WORKER_PIXEL_BUDGET=2_000_000;

const failure=(message='A fénykép helyi feldolgozása nem sikerült. Próbáld újra.',code='PHOTO_PROCESSING_FAILED')=>Object.assign(new Error(message),{code});
const cancelled=()=>Object.assign(failure('A fényképfeldolgozás megszakadt.','PHOTO_PROCESS_CANCELLED'),{name:'AbortError'});
// Share only immutable public weights between worker generations.
// Structured cloning a Blob doesn't decode any model on the page.
let models;
let processor=null,chain=Promise.resolve(),pending=0,sequence=0,releaseWhenIdle=false,idleTimer=null,processedFiles=0,processedPixels=0;

function stop(expected=processor,recycling=false){
 if(!recycling)models=undefined;
 if(expected&&processor===expected){processor=null;processedFiles=0;processedPixels=0;expected.terminate();}
 clearTimeout(idleTimer);idleTimer=null;
}

function run(file,{signal,onProgress}={}){
 if(signal?.aborted)return Promise.reject(cancelled());
 if(typeof Blob==='undefined'||!(file instanceof Blob)||!file.size||file.size>256*1024*1024)return Promise.reject(failure('Válassz legfeljebb 256 MiB méretű JPEG, PNG vagy WebP fényképet.','PHOTO_PROCESSING_INVALID'));
 if(typeof Worker!=='function')return Promise.reject(failure('A böngésződ nem támogatja a helyi képfeldolgozást. Frissítsd a böngészőt, majd próbáld újra.','PHOTO_PROCESSING_UNSUPPORTED'));
 clearTimeout(idleTimer);idleTimer=null;
 let worker;
 try{worker=processor??=new Worker(new URL('./property-photo-worker.js',import.meta.url),{name:'property-photo-processing'});}catch{return Promise.reject(failure());}
 const id=`photo-${++sequence}`;
 return new Promise((resolve,reject)=>{
  let done=false;
  const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);worker.removeEventListener('message',message);worker.removeEventListener('error',crash);worker.removeEventListener('messageerror',crash);};
  const finish=(reason,value)=>{if(done)return;done=true;cleanup();if(reason){stop(worker);reject(reason);}else resolve(value);};
  const abort=()=>finish(cancelled());
  const crash=()=>finish(failure());
  const message=event=>{
   const data=event.data;if(done||data?.id!==id)return;
   if(data.type==='progress'){
    const progress=data.progress;
    if(progress&&typeof progress.phase==='string'&&Number.isFinite(progress.percent))try{onProgress?.({phase:progress.phase,percent:Math.max(0,Math.min(100,progress.percent))});}catch{}
   }else if(data.type==='result'){
    const result=data.result;
    if(result?.version!==PROPERTY_PHOTO_PROCESSING_VERSION||!Array.isArray(result.variants)||result.variants.length!==3)return finish(failure());
    if(data.models?.detector instanceof Blob&&data.models?.recognizer instanceof Blob){
     models={detector:data.models.detector,recognizer:data.models.recognizer};
    }
    processedFiles++;
    if(Number.isInteger(result.width)&&Number.isInteger(result.height)&&result.width>0&&result.height>0&&Math.max(result.width,result.height)<=1920)processedPixels+=result.width*result.height;
    const recycle=processedFiles>=PROPERTY_PHOTO_WORKER_FILE_BUDGET||processedPixels>=PROPERTY_PHOTO_WORKER_PIXEL_BUDGET;
    finish(null,result);
    // Terminate only after delivering the completed immutable result. Recycling
    // releases WASM high-water heaps and native handles without losing the batch.
    if(recycle)stop(worker,true);
   }else if(data.type==='error')finish(failure(typeof data.message==='string'?data.message:undefined,typeof data.code==='string'?data.code:undefined));
  };
  const timer=setTimeout(()=>finish(failure('A fénykép feldolgozása túl sokáig tartott. Próbáld újra.','PHOTO_PROCESSING_TIMEOUT')),120000);
  worker.addEventListener('message',message);worker.addEventListener('error',crash);worker.addEventListener('messageerror',crash);signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted)return abort();
  try{worker.postMessage({type:'process',id,file,models});}catch{crash();}
 });
}

/** One heavy worker at a time, with bounded reuse; network uploads may overlap it. */
export function processPropertyPhoto(file,options={}){
 pending++;
 const operation=chain.then(()=>run(file,options)).finally(()=>{
  pending--;
  if(!pending){
   clearTimeout(idleTimer);idleTimer=null;
   if(releaseWhenIdle){releaseWhenIdle=false;stop();}
   else if(processor||models){
    const idleWorker=processor,idleModels=models;
    idleTimer=setTimeout(()=>{if(!pending&&processor===idleWorker&&models===idleModels)stop(idleWorker);},30000);
   }
  }
 });
 // The sequencing tail must not retain the last completed image bundle after
 // its editor releases it. Only the caller's operation carries that result.
 chain=operation.then(()=>{},()=>{});return operation;
}

/** Batch owners release the WASM heap after their last image, never during another job. */
export function releasePropertyPhotoProcessor(){
 if(pending)releaseWhenIdle=true;else stop();
}
