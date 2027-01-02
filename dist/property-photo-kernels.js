// The last projection has 18,710 outputs; even a single copy would cost up
// to 14.3 MiB. Keep scores and softmax in place in the front of the arena.
export const workspaceBytes=15*1024*1024;
export async function createKernels(){
 const url=new URL('./vendor/photo-scene-ocr/kernels.wasm',import.meta.url);
 const response=await fetch(url);
 if(!response.ok)throw Error('Missing kernels');
 const {instance:{exports:k}}=await WebAssembly.instantiate(await response.arrayBuffer());
 const start=k.__heap_base.value;
 // Three consecutive spatial convolutions cover both the main path and
 // the longest live skip in the pinned backbone. Tiny channel gates and
 // the attention projections have different lifetimes; keep them separate.
 const pool=[null,null,null];
 let current=0;
 function exec(fn,inputs,size,args){
  const final=fn===k.matmul&&args[1]===18710;
  const mem=new Uint8Array(k.memory.buffer);
  let p=start;
  const ptr=inputs.map((x,index)=>{
   if(!x)return 0;
   if(final&&index===1){
    if(x.buffer!==mem.buffer||x.byteOffset%4||x.byteOffset<start+workspaceBytes)throw Error('Invalid projection');
    return x.byteOffset;
   }
   const dest=p;
   p+=x.byteLength;
   if(p>start+workspaceBytes)throw Error('Oversized layer');
   mem.set(new Uint8Array(x.buffer,x.byteOffset,x.byteLength),dest);
   return dest;
  });
  if(p+4*size>start+workspaceBytes)throw Error('Oversized result');
  fn(...ptr,p,...args);
  const result=new Float32Array(mem.buffer,p,size);
  if(final)return result;
  if(fn===k.matmul||size<=384)return result.slice();
  current=(current+1)%3;
  if(!(pool[current]?.length>=size))pool[current]=new Float32Array(size);
  const target=pool[current].subarray(0,size);
  target.set(result);return target;
 }
 function apply(fn,a,cols){
  const local=a.buffer===k.memory.buffer;
  const p=local?a.byteOffset:start;
  if(p+a.byteLength>start+workspaceBytes)throw Error('Oversized activation');
  const view=new Float32Array(k.memory.buffer,p,a.length);
  if(!local)view.set(a);
  fn(p,p,a.length,cols);
  if(!local)a.set(view);
  return a;
 }
 return {
  wasm:k,start,
  gelu(a){return apply(k.gelu,a);},
  sigmoid(a){return apply(k.sigmoid,a.slice());},
  softmax(a,cols){return apply(k.softmax,a,cols);},
  residual(x,w,b,skip,ci,co,n){return exec(k.residual,[x,w,b,skip],n*co,[ci,co,n]);},
  conv(x,w,b,ci,h,width,co,kh,kw,sh,sw,ph,pw,groups=1){
   const n=co*(1+Math.floor((h+2*ph-kh)/sh))*(1+Math.floor((width+2*pw-kw)/sw));
   return exec(k.conv,[x,w,b],n,[ci,h,width,co,kh,kw,sh,sw,ph,pw,groups]);
  },
  matmul(a,b,m,n,inner){
   return exec(k.matmul,[a,b],m*n,[m,n,inner]);
  },
  clear(){k.clearPatch();for(const buffer of pool)buffer?.fill(0);}
 };
}
