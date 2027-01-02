/*
 * Single-threaded OCR binding for the pinned ONNX Runtime Web 1.23.2
 * Emscripten ABI (wasm32, CPU float32, one input and one output).
 * Keep all tensor views inside synchronous callbacks. Allocations and OrtRun
 * can grow WASM memory, invalidating previously acquired heap views.
 */
import createWasm from './vendor/photo-scene-ocr/ort-wasm-simd-threaded.mjs';

const FLOAT32=1,CPU=1,ALL_OPTIMIZATIONS=99,ERROR=3;
function check(ok){if(!ok)throw new Error('Photo inference failed');}
function pointer(value){check(Number.isInteger(value)&&value>0);return value;}
function status(result){check(result===0);}

// Stream directly into the final buffer. Never grow it to fit unexpected data.
async function loadBytes(url,destination){
 const response=await fetch(url);
 check(response.ok&&response.body);
 const reader=response.body.getReader();
 let offset=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   check(offset+value.length<=destination.byteLength);
   destination.set(value,offset);
   offset+=value.length;
  }
  check(offset===destination.byteLength);
 }finally{reader.releaseLock();}
}

async function loadGraph(wasm,url,length,weights){
 let model,options;
 try{
  // Sessions open serially, before inference. No competing WASM allocation
  // can invalidate the destination view during this download.
  model=pointer(wasm._malloc(length));
  await loadBytes(url,new Uint8Array(wasm.HEAPU8.buffer,model,length));
  if(weights){
   // The small graph references offsets in the original recognizer file.
   // ORT reads these only while constructing its session.
   const external=new Uint8Array(weights.bytes);
   await loadBytes(new URL(weights.file,url),external);
   wasm.mountExternalData(weights.file,external);
  }
  // Sequential execution, no CPU arena, no cached shape patterns or profiling.
  options=pointer(wasm._OrtCreateSessionOptions(ALL_OPTIMIZATIONS,0,0,0,0,0,0,ERROR,0,0));
  return pointer(wasm._OrtCreateSession(model,length,options));
 }finally{
  wasm.unmountExternalData();
  if(model)wasm._free(model);
  if(options)wasm._OrtReleaseSessionOptions(options);
 }
}

export async function createPhotoRuntime(){
 const wasm=await createWasm({numThreads:1,printErr:()=>{}});
 check(wasm.PTR_SIZE===4);
 status(wasm._OrtInit(1,ERROR));
 return async function open(url,bytes,weights){
  const session=await loadGraph(wasm,url,bytes,weights);
  let inputName,outputName,runOptions,closed=false;
  function release(){
   if(closed)return;
   closed=true;
   if(runOptions)wasm._OrtReleaseRunOptions(runOptions);
   if(inputName)wasm._OrtFree(inputName);
   if(outputName)wasm._OrtFree(outputName);
   wasm._OrtReleaseSession(session);
  }
  const saved=wasm.stackSave();
  try{
   const info=wasm.stackAlloc(8);
   status(wasm._OrtGetInputOutputCount(session,info,info+4));
   check(wasm.HEAPU32[info/4]===1&&wasm.HEAPU32[info/4+1]===1);
   function name(index){
    status(wasm._OrtGetInputOutputMetadata(session,index,info,info+4));
    const metadata=wasm.HEAPU32[info/4+1];
    if(metadata)wasm._OrtFree(metadata);
    return pointer(wasm.HEAPU32[info/4]);
   }
   inputName=name(0);
   outputName=name(1);
   runOptions=pointer(wasm._OrtCreateRunOptions(ERROR,0,0,0));
  }catch(error){release();throw error;}
  finally{wasm.stackRestore(saved);}

  function run(width,height,write,read){
   check(!closed&&Number.isInteger(width)&&width>0&&width<=1600&&Number.isInteger(height)&&height>0&&height<=960);
   const length=3*height*width,bytes=length*4,stack=wasm.stackSave();
   let data,input,output,shape,values;
   try{
    // Four wasm32 pointer slots for the single input/output names and values.
    const args=wasm.stackAlloc(16),info=wasm.stackAlloc(16);
    data=pointer(wasm._malloc(bytes));
    write(new Float32Array(wasm.HEAPU8.buffer,data,length));
    wasm.HEAPU32.set([1,3,height,width],info/4);
    input=pointer(wasm._OrtCreateTensor(FLOAT32,data,bytes,info,4,CPU));
    wasm.HEAPU32.set([inputName,input,outputName,0],args/4);
    status(wasm._OrtRun(session,args,args+4,1,args+8,1,args+12,runOptions));
    output=pointer(wasm.HEAPU32[args/4+3]);
    // info now receives the type, data address, shape address and rank.
    status(wasm._OrtGetTensorData(output,info,info+4,info+8,info+12));
    const at=info/4,heap=wasm.HEAPU32;
    shape=heap[at+2];
    const rank=heap[at+3];
    check(heap[at]===FLOAT32&&shape&&(rank===3||rank===4));
    const dims=Array.from(heap.subarray(shape/4,shape/4+rank));
    const count=dims.reduce((a,b)=>a*b,1);
    check(dims.length===rank&&count>0&&count<=1600*18710);
    values=new Float32Array(heap.buffer,pointer(heap[at+1]),count);
    // OrtRun has finished. The input buffer is available as private scratch.
    return read({dims,data:values},new Uint8Array(heap.buffer,data,bytes));
   }finally{
    values?.fill(0);
    if(shape)wasm._OrtFree(shape);
    if(output)wasm._OrtReleaseTensor(output);
    if(input)wasm._OrtReleaseTensor(input);
    if(data){wasm.HEAPU8.fill(0,data,data+bytes);wasm._free(data);}
    wasm.stackRestore(stack);
   }
  }
  return {run,release};
 };
}
