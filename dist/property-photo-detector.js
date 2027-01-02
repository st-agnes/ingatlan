// Interpreter for exactly the pinned, offline-compiled PP-OCRv5 detector.
// The graph digest is checked before any offsets can reach the WASM kernels.
// Tensors are NCHW float32, batch 1. Only a sole remaining use can alias.
export function detector(k,graph,weightBytes,write,h,w){
 const {wasm:ops,start}=k;
 const refs=new Map(),outputs=new Map();
 const end=start+weightBytes,used=[];
 function alloc(n){
  let p=end,i=0;
  while(i<used.length&&p+n>used[i].ptr){
   p=used[i].ptr+used[i].n;i++;
  }
  // Compact live blocks only when first-fit would exceed the working set.
  // Consumers retain the block object, never a pointer across allocations.
  if(p+n>end+28*1024*1024){
   p=end;
   for(const x of used){
    if(x.ptr!==p){
     new Uint8Array(ops.memory.buffer).copyWithin(p,x.ptr,x.ptr+x.n);
     x.ptr=p;
    }
    p+=x.n;
   }
   i=used.length;
  }
  const block={ptr:p,n};
  used.splice(i,0,block);
  const high=p+n;
  if(high>ops.memory.buffer.byteLength)ops.memory.grow(Math.ceil((high-ops.memory.buffer.byteLength)/65536));
  return block;
 }
 function free(ptr){
  const i=used.findIndex(a=>a.ptr===ptr);if(i<0)throw Error('double free');used.splice(i,1);
 }
 function data(x){return new Float32Array(ops.memory.buffer,x.ptr,x.size);}
 function empty(c,h,w,replace=[]){
  const size=c*h*w;
  const reusable=replace.find(t=>t.size===size&&refs.get(t.id)===1);
  return Object.assign(reusable||alloc(4*size),{c,h,w,size});
 }
 const image=empty(3,h,w);
 write(data(image));
 image.id=-1;outputs.set(-1,image);
 const steps=graph.map(([op,args,p],id)=>({op,args,p,id}));
 for(let i=0;i<steps.length;i++){
  const step=steps[i],next=steps[i+1];
  if(step.op==='HardSigmoid'&&next?.op==='Mul'&&next.args.includes(i)&&next.args.includes(step.args[0])){
   next.op='Swish';next.args=step.args;next.p=step.p;step.op='skip';
  }
  if(step.op==='Mul'&&step.args.length===2&&next?.op==='Add'&&next.args.includes(i)&&next.args.includes(step.args[0])){
   next.op='Gate';next.args=step.args;step.op='skip';
  }
 }
 // The first expansion is independent per channel until the stride-2
 // depthwise layer. Process four channels at a time instead of keeping
 // all 32 expanded maps. Defer the pyramid's resizes to their consumers.
 for(const id of [8,9,10,11,12,13,14,220,227,234,235])steps[id].op='skip';
 Object.assign(steps[15],{op:'Stem',args:[7]});
 Object.assign(steps[243],{op:'AddExpanded',args:[242,213]});
 Object.assign(steps[250],{op:'Concat',args:[233,226,219,249]});
 for(const step of steps)if(step.op!=='skip')for(const i of step.args)refs.set(i,(refs.get(i)||0)+1);
 let out;
 for(const {op,args,p,id} of steps){
  if(op==='skip')continue;
  const ins=args.map(i=>outputs.get(i));
  const [a,b]=ins;
  const {c,h,w,size}=a;
  switch(op){
  case 'Stem':{
   const block=4,first=steps[8].p;
   out=empty(32,h/2,w/2);
   const t=empty(block,h,w);
   for(let at=0;at<32;at+=block){
    ops.conv(a.ptr,start+first[0]+4*c*at,start+first[1]+4*at,t.ptr,c,h,w,block,1,1,1,1,0,0,1);
    for(const i of [9,10,12,13,14]){
     const [q,r]=steps[i].p;
     if(i===12)ops.activation(t.ptr,t.ptr,t.size,2,q,r);
     else ops.binary(t.ptr,start+q,t.ptr,t.size,t.size,i===10||i===14?1:0);
    }
    ops.conv(t.ptr,start+p[0]+36*at,start+p[1]+4*at,out.ptr+at*h*w,block,h,w,block,3,3,2,2,1,1,block);
   }
   free(t.ptr);break;
  }
  case 'AddExpanded':
   out=empty(c,h,w,[a]);
   if(out.ptr!==a.ptr)throw Error('expand');
   ops.addExpanded(out.ptr,b.ptr,c,h,w);break;
  case 'Conv':case 'FusedConv':{
   const [wt,bias,co,kh,kw,sh,sw,ph,pw,groups,act,alpha,beta]=p;
   out=empty(co,Math.floor((h+2*ph-kh)/sh)+1,Math.floor((w+2*pw-kw)/sw)+1);
   ops.conv(a.ptr,start+wt,bias<0?0:start+bias,out.ptr,c,h,w,co,kh,kw,sh,sw,ph,pw,groups);
   if(act)ops.activation(out.ptr,out.ptr,out.size,act==='Relu'?0:1,alpha,beta);
   break;
  }
  case 'ConvTranspose':
   out=empty(p[2],h*2,w*2);
   ops.upconv(a.ptr,start+p[0],out.ptr,c,h,w,p[2]);
   break;
  case 'Gate':
   out=empty(c,h,w,ins);
   ops.gate(a.ptr,b.ptr,out.ptr,c,h*w);break;
  case 'Add':case 'Mul':
   out=empty(c,h,w,ins);
   ops.binary(a.ptr,b?b.ptr:start+p[0],out.ptr,size,size/(b?b.size:p[1]),op==='Add'?1:0);break;
  case 'Swish':case 'HardSigmoid':case 'Relu':
   out=empty(c,h,w,ins);
   ops.activation(a.ptr,out.ptr,size,op==='Swish'?2:op==='Relu'?0:1,p[0],p[1]);break;
  case 'GlobalAveragePool':
   out=empty(c,1,1);
   ops.pool(a.ptr,out.ptr,c,h*w);break;
  case 'Resize':
   out=empty(c,h*p[0],w*p[0]);
   ops.expand(a.ptr,out.ptr,c,h,w,p[0]);break;
  case 'Concat':{
   const target=ins.at(-1);
   out=empty(ins.reduce((n,x)=>n+x.c,0),target.h,target.w);
   let pos=out.ptr;
   for(const x of ins){
    ops.expand(x.ptr,pos,x.c,x.h,x.w,target.h/x.h);
    pos+=x.c*target.h*target.w*4;
   }
   break;
  }
  case 'BatchNormalization':
   out=empty(c,h,w,ins);
   ops.batchnorm(a.ptr,start+p[0],start+p[1],start+p[2],start+p[3],out.ptr,c,h*w);break;
  case 'Sigmoid':
   out=empty(c,h,w,ins);
   ops.sigmoid(a.ptr,out.ptr,size);break;
  default:throw Error(op);
  }
  for(const x of ins){
   refs.set(x.id,refs.get(x.id)-1);
   if(!refs.get(x.id)&&x.ptr!==out.ptr)free(x.ptr);
  }
  out.id=id;outputs.set(id,out);
 }
 return data(out);
}
