import {convLayers,batchLayers,denseLayers,normLayers} from './property-photo-rec-layers.js';

const f=Math.fround;
function relu(a){for(let i=0;i<a.length;i++)a[i]=Math.max(0,a[i]);return a;}
function swish(k,a){const s=k.sigmoid(a);for(let i=0;i<a.length;i++)a[i]*=s[i];return a;}
function add(a,b){if(a.length!==b.length)throw Error('Residual');for(let i=0;i<a.length;i++)a[i]+=b[i];return a;}
// Shape-preserving asymmetric SAME_UPPER for 2x2 kernels.
function pad2x2(a,c,h,w){
 const data=new Float32Array(c*(h+1)*(w+1));
 for(let d=0;d<c;d++)for(let y=0;y<h;y++){
  const start=(d*h+y)*w;
  data.set(a.subarray(start,start+w),(d*(h+1)+y)*(w+1));
 }
 return data;
}
// MaxPool2x2 SAME_UPPER followed by concatenation.
function stemConcat(a,b,h,w){
 const joined=new Float32Array(2*a.length);
 for(let i=0;i<a.length;i++){
  const right=+(i%w!==w-1),below=i%(h*w)<(h-1)*w?w:0;
  joined[i]=Math.max(a[i],a[i+right],a[i+below],a[i+below+right]);
 }
 joined.set(b,a.length);
 return joined;
}
function pool(a,width){
 const steps=width>>1,out=new Float32Array(384*steps);
 for(let c=0;c<384;c++)for(let t=0;t<steps;t++){
  const j=(c*3)*width+2*t;
  const left=f(f(a[j]+a[j+width])+a[j+2*width]);
  const right=f(f(a[j+1]+a[j+width+1])+a[j+2*width+1]);
  out[c*steps+t]=f(left+right)/6;
 }
 return out;
}
function transpose120(a,steps){
 const out=new Float32Array(a.length);
 for(let t=0;t<steps;t++)for(let d=0;d<120;d++)out[t*120+d]=a[d*steps+t];
 return out;
}
function attention(k,qkv,steps){
 const out=new Float32Array(120*steps);
 const q=new Float32Array(steps*15),kt=new Float32Array(steps*15),v=new Float32Array(steps*15);
 for(let head=0;head<8;head++){
  for(let t=0;t<steps;t++)for(let j=0;j<15;j++){
   const start=t*360+head*15+j;
   q[t*15+j]=qkv[start]*f(1/Math.sqrt(15));
   kt[j*steps+t]=qkv[start+120];
   v[t*15+j]=qkv[start+240];
  }
  const scores=k.softmax(k.matmul(q,kt,steps,steps,15),steps);
  const a=k.matmul(scores,v,steps,15,steps);
  for(let t=0;t<steps;t++)for(let j=0;j<15;j++)out[t*120+15*head+j]=a[t*15+j];
 }
 return out;
}

// Only the audited PP-OCRv6 small recognition graph, batch 1, NCHW 3x48xwidth.
// DataViews point into ONNX raw_data, which need not be float-aligned.
export function recognize(k,weights,input,width){
 if(!Number.isInteger(width)||width<8||width>1600||input.length!==3*48*width||weights.byteLength!==21159378)throw Error('Recognizer input');
 const slice=(p,n)=>new DataView(weights.buffer,weights.byteOffset+p,4*n);
 function conv(i,a,h,w,skip){
  const [offset,bias,ci,co,kh,kw,sh,sw,groups]=convLayers[i];
  if(a.length!==ci*h*w)throw Error('Conv '+i);
  if(kh===2){a=pad2x2(a,ci,h,w);h++;w++;}
  if(skip)return k.residual(a,slice(offset,co*ci),slice(bias,co),skip,ci,co,h*w);
  return k.conv(a,slice(offset,co*ci*kh*kw/groups),bias?slice(bias,co):null,ci,h,w,co,kh,kw,sh,sw,(kh-1)>>1,(kw-1)>>1,groups);
 }
 function stem(){
  const h=24,w=Math.ceil(width/2);
  const x=relu(conv(0,input,48,width));
  const y=relu(conv(2,relu(conv(1,x,h,w)),h,w));
  return relu(conv(4,relu(conv(3,stemConcat(x,y,h,w),h,w)),12,Math.ceil(width/4)));
 }
 function excite(i,x,n){
  const channels=x.length/n,mean=new Float32Array(channels);
  for(let d=0;d<channels;d++){
   let sum=0;
   for(let j=d*n;j<d*n+n;j++)sum=f(sum+x[j]);
   mean[d]=sum/n;
  }
  const gates=conv(i+1,relu(conv(i,mean,1,1)),1,1);
  for(let d=0;d<channels;d++){
   const gate=Math.max(0,Math.min(1,f(f(gates[d]*0.16666670143604279)+0.5)));
   for(let j=d*n;j<d*n+n;j++)x[j]*=gate;
  }
 }
 function backbone(){
  let x=stem(),h=12;
  const w=Math.ceil(width/4);
  for(let i=5;i<54;){
   const stride=convLayers[i][6];
   x=conv(i++,x,h,w);
   h/=stride;
   if(convLayers[i][3]<convLayers[i][2]){excite(i,x,h*w);i+=2;}
   const y=k.gelu(conv(i++,x,h,w));
   x=conv(i++,y,h,w,stride===1?x:null);
  }
  return pool(x,w);
 }
 const steps=Math.floor(Math.ceil(width/4)/2);
 function batch(i,x){
  const [offset,,ci,co,kh,kw,,,groups]=convLayers[54+i],inner=ci*kh*kw/groups;
  const [s,b,m,v]=batchLayers[i].map(offset=>slice(offset,120));
  // Fold BatchNormalization into its convolution, preserving FP32 rounding.
  const values=slice(offset,co*inner),W=new Float32Array(co*inner),B=new Float32Array(co);
  for(let d=0;d<120;d++){
   const scale=f(s.getFloat32(4*d,true)/f(Math.sqrt(f(v.getFloat32(4*d,true)+f(1e-5)))));
   B[d]=b.getFloat32(4*d,true)-f(m.getFloat32(4*d,true)*scale);
   for(let j=d*inner;j<d*inner+inner;j++)W[j]=values.getFloat32(j*4,true)*scale;
  }
  const a=k.conv(x,W,B,ci,1,steps,co,1,kw,1,1,0,kw>>1,groups);
  return swish(k,a);
 }
 function norm(i,x){
  const [scale,bias,eps]=normLayers[i],s=slice(scale,120),b=slice(bias,120);
  const result=new Float32Array(x.length);
  for(let t=0;t<x.length;t+=120){
   let sum=0,square=0;
   for(let d=0;d<120;d++){const v=x[t+d];sum=f(sum+v);square=f(square+f(v*v));}
   const mean=f(sum/120);let variance=f(f(square/120)-f(mean*mean));
   // The first norm is unfused; later norms subtract the squared mean.
   if(i===0){
    square=0;
    for(let d=0;d<120;d++){const v=f(x[t+d]-mean);square=f(square+f(v*v));}
    variance=f(square/120);
   }
   const std=f(Math.sqrt(f(variance+eps)));
   for(let d=0;d<120;d++)result[t+d]=f(f(f(x[t+d]-mean)/std)*s.getFloat32(4*d,true))+b.getFloat32(4*d,true);
  }
  return result;
 }
 function dense(i,x,skip){
  const [offset,bias,inner,n]=denseLayers[i],b=slice(bias,n);
  const out=k.matmul(x,slice(offset,inner*n),steps,n,inner);
  if(skip)add(out,skip);
  for(let j=0;j<out.length;j+=n)for(let d=0;d<n;d++)out[j+d]+=b.getFloat32(4*d,true);
  return out;
 }
 const pooled=backbone(),residual=transpose120(batch(0,pooled),steps);
 const mapped=batch(1,pooled);
 let x=transpose120(add(mapped,batch(2,mapped)),steps);
 for(let i=0;i<2;i++){
  const qkv=dense(i*4,norm(i*2,x));
  add(x,dense(i*4+1,attention(k,qkv,steps)));
  const hidden=swish(k,dense(i*4+2,norm(i*2+1,x)));
  // The final skip normalization adds the residual before bias.
  x=i===0?add(x,dense(3,hidden)):dense(7,hidden,x);
 }
 return k.softmax(dense(8,add(norm(4,x),residual)),18710);
}
