import {MAX_PHOTO_UPLOAD_BYTES} from './property-photo-policy.js';

export const MAX_PROPERTY_PHOTO_BYTES=MAX_PHOTO_UPLOAD_BYTES;
// Only the older Image fallback needs this decoding bound; originals are resized without a pixel limit.
export const MAX_PROPERTY_PHOTO_PIXELS=40_000_000;
export const MAX_PROPERTY_PHOTO_EDGE=1920;
// Even a modest-size PNG can otherwise take a minute to upload on mobile.
const propertyPhotoOriginalByteLimit=1024*1024;
const propertyPhotoQuality=.85;
const acceptedTypes=new Set(['image/jpeg','image/png','image/webp']);
const error=(message,code)=>Object.assign(new Error(message),{code});
const photoDecodeError=()=>error('A fájl nem olvasható fényképként. Válassz másik JPEG, PNG vagy WebP képet.','PHOTO_DECODE_FAILED');
const photoResizeError=()=>error('A böngésző nem tudta átméretezni ezt a fényképet. Próbáld újabb böngészővel vagy válassz másik képet.','PHOTO_RESIZE_UNAVAILABLE');
const photoDimensions=(width,height)=>Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0;
const photoView=bytes=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
const photoText=(bytes,offset,length)=>String.fromCharCode(...bytes.subarray(offset,offset+length));

export function validatePropertyPhotoFile(file){
 if(!file||!Number.isSafeInteger(file.size)||typeof file.arrayBuffer!=='function'||!acceptedTypes.has(file.type))throw error('JPEG, PNG vagy WebP fényképet válassz.','PHOTO_TYPE_INVALID');
 if(file.size<=0)throw error('Az üres fájl nem tölthető fel.','PHOTO_EMPTY');
 return true;
}

// The first TIFF directory carries orientation. Large metadata payloads are never read in full.
function photoExifOrientation(bytes){
 let start=photoText(bytes,0,6)==='Exif\0\0'?6:0;
 if(bytes.length<start+8)return null;
 const order=photoText(bytes,start,2);if(order!=='II'&&order!=='MM')return null;
 const little=order==='II',view=photoView(bytes);
 const u16=offset=>view.getUint16(offset,little),u32=offset=>view.getUint32(offset,little);
 if(u16(start+2)!==42)return null;
 const directory=start+u32(start+4);if(directory<start+8||directory+2>bytes.length)return null;
 const count=u16(directory);if(directory+2+count*12>bytes.length)return null;
 for(let index=0;index<count;index++){
  const offset=directory+2+index*12;if(u16(offset)!==0x112)continue;
  if(u16(offset+2)!==3||u32(offset+4)!==1)return null;
  const orientation=u16(offset+8);return orientation>=1&&orientation<=8?orientation:null;
 }
 return 1;
}

async function photoBytes(file,offset,length){
 const bytes=new Uint8Array(await file.slice(offset,offset+length).arrayBuffer());
 if(bytes.length!==length)throw photoDecodeError();
 return bytes;
}

// The worker already hashes the whole file. Serve sparse header fields from
// that scan instead of scheduling a separate Blob read for every PNG chunk.
async function hashedPhotoHeader(file,hash){
 const blockSize=1024*1024;
 let block,start=0,end=0;
 const advance=async()=>{
  start=end;
  block=await photoBytes(file,start,Math.min(blockSize,file.size-start));
  hash.update(block);
  end+=block.length;
 };
 const header=await propertyPhotoHeader(file,async(offset,length)=>{
  while(end<=offset&&end<file.size)await advance();
  if(offset>=start&&offset+length<=end)return block.subarray(offset-start,offset-start+length);
  // Read only the straddling field. Never feed overlapping bytes to the hash.
  return photoBytes(file,offset,length);
 });
 // JPEG parsing stops at the scan marker, well before the last byte.
 while(end<file.size)await advance();
 return header;
}

async function propertyPhotoHeader(file,readField=(offset,length)=>photoBytes(file,offset,length)){
 if(typeof file.slice!=='function')throw photoDecodeError();
 let readBytes=0,reads=0,orientation=1;
 const read=(offset,length)=>{
  if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<0||offset+length>file.size||length>65536||(readBytes+=length)>512*1024||++reads>16384)throw photoDecodeError();
  return readField(offset,length);
 };
 const exif=async(offset,length)=>{
  const value=photoExifOrientation(await read(offset,Math.min(length,65536)));
  // An incomplete EXIF directory cannot safely determine the scaled decoding axis.
  if(value===null)throw photoDecodeError();orientation=value;
 };
 const first=await read(0,Math.min(file.size,32));let width,height;
 if(first[0]===0xff&&first[1]===0xd8){
  let offset=2,complete=false;
  for(let index=0;index<256;index++){
   let marker=await read(offset,2);if(marker[0]!==0xff)throw photoDecodeError();offset++;
   while(marker[1]===0xff){marker=await read(offset++,2);}
   const type=marker[1];offset++;
   if(type===0xda||type===0xd9){complete=true;break;}
   if(type===0x01||type>=0xd0&&type<=0xd7)continue;
   if(type===0x00||type===0xd8)throw photoDecodeError();
   const lengthBytes=await read(offset,2),length=lengthBytes[0]*256+lengthBytes[1];if(length<2||offset+length>file.size)throw photoDecodeError();
   if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(type)){
    if(length<8)throw photoDecodeError();const frame=await read(offset+2,5);height=frame[1]*256+frame[2];width=frame[3]*256+frame[4];
   }else if(type===0xe1&&length>=8){const signature=await read(offset+2,6);if(photoText(signature,0,6)==='Exif\0\0')await exif(offset+2,length-2);}
   offset+=length;
  }
  if(!complete)throw photoDecodeError();
 }else if(first.length>=24&&photoText(first,0,8)==='\x89PNG\r\n\x1a\n'){
  if(photoText(first,12,4)!=='IHDR')throw photoDecodeError();
  const view=photoView(first);if(view.getUint32(8)!==13)throw photoDecodeError();width=view.getUint32(16);height=view.getUint32(20);
  let offset=8,complete=false;
  for(let index=0;index<8192;index++){
   const chunk=await read(offset,8),length=photoView(chunk).getUint32(0),type=photoText(chunk,4,4);if(offset+12+length>file.size)throw photoDecodeError();
   if(type==='acTL'){if(length!==8||photoView(await read(offset+8,8)).getUint32(0)>1)throw photoDecodeError();}
   if(type==='eXIf')await exif(offset+8,length);
   offset+=12+length;if(type==='IEND'){complete=true;break;}
  }
  if(!complete)throw photoDecodeError();
 }else if(first.length>=20&&photoText(first,0,4)==='RIFF'&&photoText(first,8,4)==='WEBP'){
  const end=photoView(first).getUint32(4,true)+8;if(end>file.size)throw photoDecodeError();
  let offset=12;
  for(let index=0;offset<end&&index<8192;index++){
   const chunk=await read(offset,8),length=photoView(chunk).getUint32(4,true),type=photoText(chunk,0,4);if(offset+8+length+(length%2)>end)throw photoDecodeError();
   if(type==='VP8X'){
    if(length<10)throw photoDecodeError();const frame=await read(offset+8,10);width=1+frame[4]+frame[5]*256+frame[6]*65536;height=1+frame[7]+frame[8]*256+frame[9]*65536;
    if(frame[0]&2)throw photoDecodeError();
   }else if(type==='VP8 '&&!width){
    if(length<10)throw photoDecodeError();const frame=await read(offset+8,10);if(frame[3]!==0x9d||frame[4]!==1||frame[5]!==0x2a)throw photoDecodeError();width=(frame[6]+frame[7]*256)&0x3fff;height=(frame[8]+frame[9]*256)&0x3fff;
   }else if(type==='VP8L'&&!width){
    if(length<5)throw photoDecodeError();const frame=await read(offset+8,5);if(frame[0]!==0x2f)throw photoDecodeError();width=1+frame[1]+((frame[2]&0x3f)<<8);height=1+(frame[2]>>6)+(frame[3]<<2)+((frame[4]&0x0f)<<10);
   }else if(type==='EXIF')await exif(offset+8,length);
   else if(type==='ANIM'||type==='ANMF')throw photoDecodeError();
   offset+=8+length+(length%2);
  }
  if(offset!==end)throw photoDecodeError();
 }else throw photoDecodeError();
 if(!photoDimensions(width,height))throw photoDecodeError();
 return orientation>=5&&orientation<=8?{width:height,height:width}:{width,height};
}

async function propertyPhotoImageFallback(file,header){
 if(header.width*header.height>MAX_PROPERTY_PHOTO_PIXELS||typeof globalThis.Image!=='function'||typeof globalThis.URL?.createObjectURL!=='function')throw photoResizeError();
 const image=new Image(),url=URL.createObjectURL(file);
 try{
  if(typeof image.decode==='function'){image.src=url;await image.decode();}else await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url;});
  return {image,width:image.naturalWidth,height:image.naturalHeight,release(){image.onload=null;image.onerror=null;image.src='';URL.revokeObjectURL(url);}};
 }catch(reason){image.onload=null;image.onerror=null;image.src='';URL.revokeObjectURL(url);throw reason;}
}

async function propertyPhotoDecode(file,header){
 if(typeof globalThis.createImageBitmap==='function'){
  const options={imageOrientation:'from-image'};
  if(Math.max(header.width,header.height)>MAX_PROPERTY_PHOTO_EDGE){options[header.width>=header.height?'resizeWidth':'resizeHeight']=MAX_PROPERTY_PHOTO_EDGE;options.resizeQuality='high';}
  try{
   const bitmap=await globalThis.createImageBitmap(file,options);
   if(bitmap.width*bitmap.height>MAX_PROPERTY_PHOTO_PIXELS){bitmap.close();throw photoResizeError();}
   return {image:bitmap,width:bitmap.width,height:bitmap.height,release(){bitmap.close();}};
  }catch(reason){if(reason?.code)throw reason;if(header.width*header.height>MAX_PROPERTY_PHOTO_PIXELS)throw photoResizeError();}
 }
 return propertyPhotoImageFallback(file,header);
}

async function propertyPhotoEncode(decoded){
 const scale=Math.min(1,MAX_PROPERTY_PHOTO_EDGE/Math.max(decoded.width,decoded.height)),width=Math.max(1,Math.round(decoded.width*scale)),height=Math.max(1,Math.round(decoded.height*scale));
 let canvas;
 try{
  if(typeof globalThis.document?.createElement==='function')canvas=document.createElement('canvas');else if(typeof globalThis.OffscreenCanvas==='function')canvas=new OffscreenCanvas(width,height);else throw photoResizeError();
  canvas.width=width;canvas.height=height;const context=canvas.getContext('2d');if(!context)throw photoResizeError();
  context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(decoded.image,0,0,width,height);
  const encode=type=>typeof canvas.convertToBlob==='function'?canvas.convertToBlob({type,quality:propertyPhotoQuality}):new Promise((resolve,reject)=>{if(typeof canvas.toBlob!=='function'){reject(photoResizeError());return;}canvas.toBlob(resolve,type,propertyPhotoQuality);});
  let file;try{file=await encode('image/webp');}catch{}
  if(!file||file.type!=='image/webp'){
   context.globalCompositeOperation='destination-over';context.fillStyle='#fff';context.fillRect(0,0,width,height);file=await encode('image/jpeg');
  }
  if(!file?.size||!['image/webp','image/jpeg'].includes(file.type)||file.size>MAX_PROPERTY_PHOTO_BYTES)throw photoResizeError();
  return {width,height,file};
 }finally{if(canvas){canvas.width=0;canvas.height=0;}}
}

/** Update the optional incremental source hash before decoding. Callers must release the image. */
export async function decodePropertyPhoto(file,hash){
 validatePropertyPhotoFile(file);
 const header=hash?await hashedPhotoHeader(file,hash):await propertyPhotoHeader(file);
 return propertyPhotoDecode(file,header);
}

export async function inspectPropertyPhoto(file){
 validatePropertyPhotoFile(file);let decoded;
 try{
  const header=await propertyPhotoHeader(file);decoded=await propertyPhotoDecode(file,header);
  if(!photoDimensions(decoded.width,decoded.height))throw photoDecodeError();
  if(Math.max(header.width,header.height,decoded.width,decoded.height)<=MAX_PROPERTY_PHOTO_EDGE&&file.size<=propertyPhotoOriginalByteLimit)return {width:decoded.width,height:decoded.height};
  return await propertyPhotoEncode(decoded);
 }catch(reason){if(reason?.code)throw reason;throw photoDecodeError();}
 finally{decoded?.release();}
}
