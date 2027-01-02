/* One private FP32 arena shared by the two fixed PaddleOCR networks.
 * Immutable model Blobs can survive worker recycling. Pixel buffers and
 * the arena are never posted to the coordinator. */
import {createKernels,workspaceBytes} from './property-photo-kernels.js';
import {detector} from './property-photo-detector.js';
import {recognize} from './property-photo-recognizer.js';

const vendor=new URL('vendor/photo-scene-ocr/',import.meta.url);
const graphHash='a36dfb6a623eaf1da29651a567e58e4582ee6552eedcc45f78813af21adf3591';
async function asset(name){
 const response=await fetch(new URL(name,vendor));
 if(!response.ok)throw Error('Missing model');
 return response;
}
async function loadGraph(){
 const bytes=await (await asset('detector-graph.json')).arrayBuffer();
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 if(Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('')!==graphHash)throw Error('Unexpected detector graph');
 return JSON.parse(new TextDecoder().decode(bytes));
}

// Reuse a single stream buffer. Copying an entire model through an extra
// ArrayBuffer on each rotation can leave tens of MiB waiting for collection.
async function stage(blob,target){
 const stream=blob.stream();
 let reader,chunk,offset=0;
 try{reader=stream.getReader({mode:'byob'});chunk=new Uint8Array(256*1024);}
 catch{reader=stream.getReader();}
 try{
  while(offset<target.length){
   const {value,done}=await reader.read(chunk);
   if(done||!value.byteLength)throw Error('Incomplete model');
   target.set(value,offset);offset+=value.byteLength;
   if(chunk)chunk=new Uint8Array(value.buffer);
  }
 }finally{reader.releaseLock();}
}

export async function createPhotoRuntime(models={}){
 const k=await createKernels();
 const memory=k.wasm.memory;
 let active=null;
 return async function open(kind){
  const detect=kind==='detector';
  const file=detect?'detector-weights.bin':'ppocrv6-small-rec.onnx';
  const expected=detect?4686404:21159378;
  const model=models[kind]??await (await asset(file)).blob();
  if(!(model instanceof Blob)||model.size!==expected)throw Error('Invalid model');
  models[kind]=model;
  const graph=detect?await loadGraph():null;
  // Offset 12,060,709 in the original ONNX contains the final 120 x 18,710
  // projection. Align that matrix so the kernel reads it directly.
  const pos=detect?k.start:k.start+workspaceBytes+3;
  async function prepare(){
   if(active===kind)return;
   active=null;
   const extra=pos+expected-memory.buffer.byteLength;
   if(extra>0)memory.grow(Math.ceil(extra/65536));
   await stage(model,new Uint8Array(memory.buffer,pos,expected));
   active=kind;
  }
  function run(w,h,write,read){
   if(active!==kind||!Number.isInteger(w)||!Number.isInteger(h))throw Error('Invalid OCR state');
   if(detect?(w<32||h<32||w>960||h>960||w%32||h%32):(h!==48||w<320||w>1600))throw Error('Invalid OCR dimensions');
   if(detect){
    // Reuse the now-dead detector weights for the component queue and
    // visited map (5 * 960² bytes). The output lives after the weights.
    active=null;
    try{
     const data=detector(k,graph,expected,write,h,w);
     return read({data,dims:[1,1,h,w]},new Uint8Array(memory.buffer,k.start,5*w*h));
    }finally{k.clear();new Uint8Array(memory.buffer,k.start).fill(0);}
   }
   const input=new Float32Array(w*h*3);
   try{
    write(input);
    const bytes=new Uint8Array(memory.buffer,pos,expected);
    const data=recognize(k,bytes,input,w);
    return read({data,dims:[1,data.length/18710,18710]});
   }finally{
    input.fill(0);k.clear();
    new Uint8Array(memory.buffer,k.start,workspaceBytes).fill(0);
   }
  }
  function release(){active=null;k.clear();new Uint8Array(memory.buffer,k.start).fill(0);}
  return {prepare,run,release};
 };
}
