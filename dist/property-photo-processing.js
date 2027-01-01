export const PROPERTY_PHOTO_PROCESSING_VERSION=1;

const failure=(message='A fénykép helyi feldolgozása nem sikerült. Próbáld újra.',code='PHOTO_PROCESSING_FAILED')=>Object.assign(new Error(message),{code});
const cancelled=()=>Object.assign(failure('A fényképfeldolgozás megszakadt.','PHOTO_PROCESS_CANCELLED'),{name:'AbortError'});
let processor=null,chain=Promise.resolve(),pending=0,sequence=0,releaseWhenIdle=false,idleTimer=null;

function stop(expected=processor){
 if(expected&&processor===expected){processor=null;expected.terminate();}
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
   const data=event.data;if(data?.id!==id)return;
   if(data.type==='progress'){
    const progress=data.progress;
    if(progress&&typeof progress.phase==='string'&&Number.isFinite(progress.percent))try{onProgress?.({phase:progress.phase,percent:Math.max(0,Math.min(100,progress.percent))});}catch{}
   }else if(data.type==='result'){
    const result=data.result;
    if(result?.version!==PROPERTY_PHOTO_PROCESSING_VERSION||!Array.isArray(result.variants)||result.variants.length!==3)return finish(failure());
    finish(null,result);
   }else if(data.type==='error')finish(failure(typeof data.message==='string'?data.message:undefined,typeof data.code==='string'?data.code:undefined));
  };
  const timer=setTimeout(()=>finish(failure('A fénykép feldolgozása túl sokáig tartott. Próbáld újra.','PHOTO_PROCESSING_TIMEOUT')),120000);
  worker.addEventListener('message',message);worker.addEventListener('error',crash);worker.addEventListener('messageerror',crash);signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted)return abort();
  try{worker.postMessage({type:'process',id,file});}catch{crash();}
 });
}

/** One heavy worker is reused across a batch; finished network uploads may overlap it. */
export function processPropertyPhoto(file,options={}){
 pending++;
 const operation=chain.then(()=>run(file,options)).finally(()=>{
  pending--;
  if(!pending){
   clearTimeout(idleTimer);idleTimer=null;
   if(releaseWhenIdle){releaseWhenIdle=false;stop();}
   else{const idleWorker=processor;idleTimer=setTimeout(()=>{if(!pending&&processor===idleWorker)stop(idleWorker);},30000);}
  }
 });
 chain=operation.catch(()=>{});return operation;
}

/** Batch owners release the WASM heap after their last image, never during another job. */
export function releasePropertyPhotoProcessor(){
 if(pending)releaseWhenIdle=true;else stop();
}
