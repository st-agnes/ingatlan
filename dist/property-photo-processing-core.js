// Pure worker/Node image operations. OCR text and pixel buffers stay with the caller.
const MAX_EDGE=1920,MAX_WORDS=4096,MAX_WORD_CHARACTERS=256,MAX_RUN_CHARACTERS=8192,MAX_MATCH_STEPS=8_000_000;
const mobilePrefixes=new Set(['20','21','30','31','50','70']);
const areaPrefixes=new Set(['22','23','24','25','26','27','28','29','32','33','34','35','36','37','42','44','45','46','47','48','49','52','53','54','56','57','59','62','63','66','68','69','72','73','74','75','76','77','78','79','80','82','83','84','85','87','88','89','90','92','93','94','95','96','99']);
const nonContactUnits=['Ft','HUF','EUR','USD','GBP','m2','m²','nm','millió','million'];
const letterOrNumber=/[\p{L}\p{N}]/u,space=/\s/u,phoneLabel=/(?:tel(?:efon)?|mobil|h[ií]v(?:jon|hat[oó])?|phone|call)[\s:._-]*$/iu;
const localPunctuation="!#$%&'*/=?^`{|}~+_-",emailBoundaryPunctuation=localPunctuation+'.';
function invalid(){const error=new Error('A képfeldolgozás átmenetileg nem érhető el. Próbáld újra később.');error.code='PHOTO_PROCESSING_INVALID';return error;}
function dimensions(width,height){if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>MAX_EDGE||height>MAX_EDGE)throw invalid();}
function imagePixels(image){const {data,width,height}=image||{};dimensions(width,height);if(!(data instanceof Uint8ClampedArray||data instanceof Uint8Array)||data.length!==width*height*4)throw invalid();return {data,width,height};}
const digit=character=>character>='0'&&character<='9';
const alpha=character=>character>='a'&&character<='z'||character>='A'&&character<='Z';
const alphanumeric=character=>digit(character)||alpha(character);
const localAtom=character=>alphanumeric(character)||!!character&&localPunctuation.includes(character);
const emailSeparator=character=>!!character&&'.+_-'.includes(character);
const whitespace=character=>!!character&&space.test(character);
function clip(area,width,height){
 if(!area||!['left','top','right','bottom'].every(key=>Number.isFinite(area[key])))throw invalid();
 return {left:Math.max(0,Math.min(width,Math.floor(area.left))),top:Math.max(0,Math.min(height,Math.floor(area.top))),right:Math.max(0,Math.min(width,Math.ceil(area.right))),bottom:Math.max(0,Math.min(height,Math.ceil(area.bottom)))};
}
const union=(a,b)=>({left:Math.min(a.left,b.left),top:Math.min(a.top,b.top),right:Math.max(a.right,b.right),bottom:Math.max(a.bottom,b.bottom)});
const intersects=(a,b)=>a.left<=b.right&&b.left<=a.right&&a.top<=b.bottom&&b.top<=a.bottom;
function budget(){let remaining=MAX_MATCH_STEPS;return (steps=1)=>{remaining-=steps;if(remaining<0)throw invalid();};}
function mergeAreas(areas,tick){
 const merged=[];
 for(const area of areas){
  let current=area;
  for(let index=0;index<merged.length;){tick();if(!intersects(current,merged[index])){index++;continue;}current=union(current,merged[index]);merged.splice(index,1);index=0;}
  merged.push(current);
 }
 return merged.sort((a,b)=>a.top-b.top||a.left-b.left);
}

function emailStart(text,at,tick){
 let end=at-1;while(end>=0&&whitespace(text[end])){tick();end--;}
 if(!localAtom(text[end]))return -1;
 let start=end;
 while(start>=0){
  tick();const character=text[start];
  if(localAtom(character)||character==='.'){start--;continue;}
  if(!whitespace(character))break;
  let before=start;while(before>=0&&whitespace(text[before])){tick();before--;}
  if(!emailSeparator(text[before])&&!emailSeparator(text[start+1]))break;
  start=before;
 }
 start++;
 if(!localAtom(text[start]))return -1;
 let previous='';
 for(let index=start;index<=end;index++){
  tick();const character=text[index];if(whitespace(character))continue;
  if(character==='.'&&previous==='.')return -1;
  previous=character;
 }
 if(start>0&&(letterOrNumber.test(text[start-1])||emailBoundaryPunctuation.includes(text[start-1])))return -1;
 return start;
}
function emailEnd(text,at,tick){
 let cursor=at+1;while(whitespace(text[cursor])){tick();cursor++;}
 let labels=0,lastValid=-1;
 while(cursor<text.length){
  tick();const start=cursor;
  if(!alphanumeric(text[cursor]))break;
  while(alphanumeric(text[cursor])){tick();cursor++;}
  let hyphenated=false;
  while(true){
   let next=cursor;while(whitespace(text[next])){tick();next++;}
   if(text[next]!=='-')break;
   while(text[next]==='-'){tick();next++;}
   while(whitespace(text[next])){tick();next++;}
   if(!alphanumeric(text[next]))break;
   hyphenated=true;cursor=next;
   while(alphanumeric(text[cursor])){tick();cursor++;}
  }
  labels++;
  if(labels>=2&&!hyphenated&&cursor-start>=2&&cursor-start<=63){
   let letters=true;for(let index=start;index<cursor;index++)if(!alpha(text[index])){letters=false;break;}
   const next=text[cursor];
   if(letters&&(!next||!letterOrNumber.test(next)&&next!=='_'&&next!=='-'))lastValid=cursor;
  }
  let dot=cursor;while(whitespace(text[dot])){tick();dot++;}
  if(text[dot]!=='.')break;
  cursor=dot+1;while(whitespace(text[cursor])){tick();cursor++;}
 }
 return lastValid;
}
function validHungarian(national){return national.length===8&&(national[0]==='1'||areaPrefixes.has(national.slice(0,2)))||national.length===9&&mobilePrefixes.has(national.slice(0,2));}
function validPhone(digits,plus,grouped,labeled){
 if(plus){if(digits.startsWith('36'))return validHungarian(digits.slice(2));return digits.length>=8&&digits.length<=15&&digits[0]!=='0';}
 if(digits.startsWith('00')){const international=digits.slice(2);if(international.startsWith('36'))return validHungarian(international.slice(2));return international.length>=8&&international.length<=15&&international[0]!=='0';}
 if(digits.startsWith('06'))return validHungarian(digits.slice(2));
 return validHungarian(digits)&&(labeled||grouped&&digits.length===9&&mobilePrefixes.has(digits.slice(0,2)));
}
function nonContactUnit(text,position){
 while(position<text.length&&(whitespace(text[position])||').,;'.includes(text[position])))position++;
 const suffix=text.slice(position,position+16).toLowerCase();
 if('€$£%'.includes(suffix[0]||'\0'))return true;
 return nonContactUnits.some(unit=>suffix.startsWith(unit.toLowerCase())&&(suffix.length===unit.length||!letterOrNumber.test(suffix[unit.length])));
}
const phoneSeparator=character=>!!character&&' \t\u00a0()./-\u2010\u2011\u2012\u2013\u2014'.includes(character);
function matchRun(words,areas,tick){
 if(!words.length)return;
 const pieces=[],owners=[];let length=0;
 for(let index=0;index<words.length;index++){
  if(index){pieces.push(' ');owners.push(-1);length++;}
  const text=words[index].text;length+=text.length;if(length>MAX_RUN_CHARACTERS)throw invalid();pieces.push(text);
  for(let character=0;character<text.length;character++)owners.push(index);
 }
 const text=pieces.join(''),seen=new Set();
 function add(start,end){
  let area=null,first=-1,last=-1;
  for(let index=start;index<end;index++){tick();const owner=owners[index];if(owner<0||owner===last)continue;if(first<0)first=owner;last=owner;area=area?union(area,words[owner].bounds):words[owner].bounds;}
  const key=first+':'+last;if(!area||seen.has(key))return;seen.add(key);if(areas.length>=MAX_WORDS)throw invalid();areas.push(area);
 }
 for(let at=0;at<text.length;at++)if(text[at]==='@'){tick();const start=emailStart(text,at,tick);if(start<0)continue;const end=emailEnd(text,at,tick);if(end>=0)add(start,end);}
 for(let start=0;start<text.length;start++){
  tick();if(text[start]!=='+'&&!digit(text[start]))continue;
  if(start>0&&(letterOrNumber.test(text[start-1])||text[start-1]==='+'))continue;
  let digits='',lastValid=-1,grouped=false;
  const explicitPrefix=text[start]==='+',hasLabel=phoneLabel.test(text.slice(Math.max(0,start-48),start));
  let firstGroupLength=0;while(digit(text[start+firstGroupLength]))firstGroupLength++;
  for(let end=start;end<text.length&&end-start<96;end++){
   tick();const character=text[end];
   if(digit(character)){
    digits+=character;if(digits.length>17)break;
    if((end+1===text.length||!digit(text[end+1]))&&validPhone(digits,explicitPrefix,grouped&&firstGroupLength===2,hasLabel))lastValid=end+1;
   }else if(character==='+'&&end===start){}
   else if(phoneSeparator(character))grouped=true;
   else break;
  }
  if(lastValid<0)continue;
  const international=explicitPrefix||digits.startsWith('00'),hungarian=digits.startsWith(explicitPrefix?'36':'0036');
  if(international&&!hungarian&&digits.length-(explicitPrefix?0:2)>15||nonContactUnit(text,lastValid))continue;
  add(start,lastValid);start=lastValid-1;
 }
}

/** Includes whole matching words, glyph padding and merged overlap; confidence never suppresses a contact. */
export function findContactAreas(words,width,height){
 dimensions(width,height);if(!Array.isArray(words)||words.length>MAX_WORDS)throw invalid();
 const lines=new Map(),areas=[],tick=budget();
 for(const word of words){
  tick();if(!word||typeof word.text!=='string'||word.text.length>MAX_WORD_CHARACTERS)throw invalid();
  if(!word.text.trim())continue;
  if(!(Number.isSafeInteger(word.lineId)||typeof word.lineId==='string'&&word.lineId.length>0&&word.lineId.length<=128))throw invalid();
  const bounds=clip(word.bounds,width,height);if(bounds.right<=bounds.left||bounds.bottom<=bounds.top)continue;
  const line=lines.get(word.lineId)||[];line.push({text:word.text,bounds});lines.set(word.lineId,line);
 }
 for(const line of lines.values()){
  line.sort((a,b)=>a.bounds.left-b.bounds.left);
  let run=[];
  for(const word of line){
   if(run.length){const previous=run[run.length-1].bounds,gap=word.bounds.left-previous.right;if(gap>Math.max(24,2*Math.max(previous.bottom-previous.top,word.bounds.bottom-word.bounds.top))){matchRun(run,areas,tick);run=[];}}
   run.push(word);
  }
  matchRun(run,areas,tick);
 }
 const padded=areas.map(area=>{const padding=Math.max(3,Math.min(64,Math.ceil((area.bottom-area.top)*.35)));return {left:Math.max(0,area.left-padding),top:Math.max(0,area.top-padding),right:Math.min(width,area.right+padding),bottom:Math.min(height,area.bottom+padding)};});
 return mergeAreas(padded,tick);
}

function invertTransparentForeground(data,width,height){
 const columns=Math.min(32,width),rows=Math.min(32,height);let transparent=0,alphaSum=0,visibleLuma=0;
 for(let y=0;y<rows;y++)for(let x=0;x<columns;x++){
  const index=(Math.floor((2*y+1)*height/(2*rows))*width+Math.floor((2*x+1)*width/(2*columns)))*4,alpha=data[index+3];
  if(alpha<224)transparent++;alphaSum+=alpha;visibleLuma+=Math.floor((77*data[index]+150*data[index+1]+29*data[index+2])/256)*alpha;
 }
 return transparent*2>=columns*rows&&alphaSum>0&&visibleLuma>=192*alphaSum;
}
function medianBackground(source,destination,width,height,vertical){
 const radius=20,lines=vertical?width:height,length=vertical?height:width,step=vertical?width:1,lineStep=vertical?1:width;
 const histogram=new Int32Array(256),groups=new Int32Array(16);
 for(let line=0;line<lines;line++){
  histogram.fill(0);groups.fill(0);const start=line*lineStep;
  for(let offset=-radius;offset<=radius;offset++){const value=source[start+Math.max(0,Math.min(length-1,offset))*step];histogram[value]++;groups[value>>4]++;}
  let median=0,below=0;while(below+histogram[median]<=radius)below+=histogram[median++];
  for(let position=0;position<length;position++){
   destination[start+position*step]=median;
   const removed=source[start+Math.max(position-radius,0)*step],added=source[start+Math.min(position+radius+1,length-1)*step];
   histogram[removed]--;groups[removed>>4]--;if(removed<median)below--;
   histogram[added]++;groups[added>>4]++;if(added<median)below++;
   while(below>radius){if((median&15)===0){median-=16;below-=groups[median>>4];}else below-=histogram[--median];}
   while(below+histogram[median]<=radius){if((median&15)===0&&below+groups[median>>4]<=radius){below+=groups[median>>4];median+=16;}else below+=histogram[median++];}
  }
 }
}

/** Private Gray8 OCR view: alpha matte/polarity, then the frozen separable 41-pixel median contrast pass. */
export function createOcrGray(image){
 const {data,width,height}=imagePixels(image),pixels=new Uint8Array(width*height),invert=invertTransparentForeground(data,width,height);
 for(let index=0,pixel=0;index<data.length;index+=4,pixel++){
  const alpha=data[index+3],matte=invert?0:255;
  let red=Math.round((data[index]*alpha+matte*(255-alpha))/255),green=Math.round((data[index+1]*alpha+matte*(255-alpha))/255),blue=Math.round((data[index+2]*alpha+matte*(255-alpha))/255);
  if(invert){red=255-red;green=255-green;blue=255-blue;}
  pixels[pixel]=(77*red+150*green+29*blue+128)>>8;
 }
 const horizontal=new Uint8Array(pixels.length),background=new Uint8Array(pixels.length);
 try{
  medianBackground(pixels,horizontal,width,height,false);medianBackground(horizontal,background,width,height,true);
  for(let index=0;index<pixels.length;index++)if(background[index]>=160){const brightStroke=Math.max(0,pixels[index]-background[index]);pixels[index]=Math.min(pixels[index],Math.max(0,255-12*brightStroke));}
  return pixels;
 }finally{horizontal.fill(0);background.fill(0);}
}

function boxBlur(source,destination,width,height,radius,vertical){
 const lines=vertical?width:height,length=vertical?height:width,step=vertical?width*4:4,lineStep=vertical?4:width*4,window=radius*2+1;
 for(let line=0;line<lines;line++){
  const start=line*lineStep;let red=0,green=0,blue=0,alpha=0;
  for(let offset=-radius;offset<=radius;offset++){const index=start+Math.max(0,Math.min(length-1,offset))*step;red+=source[index];green+=source[index+1];blue+=source[index+2];alpha+=source[index+3];}
  for(let position=0;position<length;position++){
   const index=start+position*step;destination[index]=Math.round(red/window);destination[index+1]=Math.round(green/window);destination[index+2]=Math.round(blue/window);destination[index+3]=Math.round(alpha/window);
   const removed=start+Math.max(0,position-radius)*step,added=start+Math.min(length-1,position+radius+1)*step;
   red+=source[added]-source[removed];green+=source[added+1]-source[removed+1];blue+=source[added+2]-source[removed+2];alpha+=source[added+3]-source[removed+3];
  }
 }
}
function blurArea(data,imageWidth,area){
 const width=area.right-area.left,height=area.bottom-area.top,pixels=new Uint8ClampedArray(width*height*4),scratch=new Uint8ClampedArray(pixels.length);
 let red=0,green=0,blue=0,count=0;const stepX=Math.max(1,Math.floor(width/24)),stepY=Math.max(1,Math.floor(height/24));
 try{
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const source=((area.top+y)*imageWidth+area.left+x)*4,target=(y*width+x)*4,alpha=data[source+3];
   pixels[target]=Math.round(data[source]*alpha/255);pixels[target+1]=Math.round(data[source+1]*alpha/255);pixels[target+2]=Math.round(data[source+2]*alpha/255);pixels[target+3]=alpha;
   if(y%stepY===0&&x%stepX===0){if(alpha){red+=data[source];green+=data[source+1];blue+=data[source+2];}count++;}
  }
  red=Math.floor(red/count);green=Math.floor(green/count);blue=Math.floor(blue/count);
  const sigma=Math.max(12,Math.min(128,height*.9));
  let lower=Math.floor(Math.sqrt(4*sigma*sigma+1));if(lower%2===0)lower--;
  const lowerPasses=Math.round((12*sigma*sigma-3*lower*lower-12*lower-9)/(-4*lower-4));
  for(let pass=0;pass<3;pass++){const radius=((pass<lowerPasses?lower:lower+2)-1)/2;boxBlur(pixels,scratch,width,height,radius,false);boxBlur(scratch,pixels,width,height,radius,true);}
  const wash=192/255,keep=1-wash;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const source=(y*width+x)*4,target=((area.top+y)*imageWidth+area.left+x)*4,alpha=wash+pixels[source+3]/255*keep;
   data[target]=Math.round((red*wash+pixels[source]*keep)/alpha);data[target+1]=Math.round((green*wash+pixels[source+1]*keep)/alpha);data[target+2]=Math.round((blue*wash+pixels[source+2]*keep)/alpha);data[target+3]=Math.round(alpha*255);
  }
 }finally{pixels.fill(0);scratch.fill(0);}
}

/** Areas from findContactAreas already include padding. Merge first; sample only each disjoint crop. */
export function redactContactAreas(image,areas){
 const {data,width,height}=imagePixels(image);if(!Array.isArray(areas)||areas.length>MAX_WORDS)throw invalid();
 const clipped=areas.map(area=>clip(area,width,height)).filter(area=>area.right>area.left&&area.bottom>area.top),merged=mergeAreas(clipped,budget());
 for(const area of merged)blurArea(data,width,area);
}

function resizeOpaque(source,width,height,targetWidth,targetHeight,rgba){
 const target=new Uint8Array(targetWidth*targetHeight*3),channels=rgba?4:3;
 for(let y=0;y<targetHeight;y++){
  const sy=(y+.5)*height/targetHeight-.5,top=Math.floor(sy),fy=sy-top,y0=Math.max(0,Math.min(height-1,top)),y1=Math.max(0,Math.min(height-1,top+1));
  for(let x=0;x<targetWidth;x++){
   const sx=(x+.5)*width/targetWidth-.5,left=Math.floor(sx),fx=sx-left,x0=Math.max(0,Math.min(width-1,left)),x1=Math.max(0,Math.min(width-1,left+1));
   const indices=[(y0*width+x0)*channels,(y0*width+x1)*channels,(y1*width+x0)*channels,(y1*width+x1)*channels],weights=[(1-fx)*(1-fy),fx*(1-fy),(1-fx)*fy,fx*fy];
   for(let channel=0;channel<3;channel++){
    let value=0;for(let corner=0;corner<4;corner++){const index=indices[corner],alpha=rgba?source[index+3]:255;value+=(source[index+channel]*alpha/255+255-alpha)*weights[corner];}
    target[(y*targetWidth+x)*3+channel]=Math.round(value);
   }
  }
 }
 return target;
}
function fingerprintSamples(reduced,width){
 const sample=resizeOpaque(reduced,72,64,width,8,false),luma=new Uint8Array(width*8);
 for(let index=0;index<luma.length;index++)luma[index]=Math.floor((299*sample[index*3]+587*sample[index*3+1]+114*sample[index*3+2]+500)/1000);
 return luma;
}
function popcount(value){let count=0;while(value){value&=value-1n;count++;}return count;}

/** Frozen v1 two-stage linear sampling, integer luma and conservative evidence gates. */
export function createPhotoFingerprint(image){
 const {data,width,height}=imagePixels(image);if(width<16||height<16)return null;
 const reduced=resizeOpaque(data,width,height,72,64,true),differences=fingerprintSamples(reduced,9),averages=fingerprintSamples(reduced,8);
 let sum=0,minimum=255,maximum=0;for(const value of averages){sum+=value;minimum=Math.min(minimum,value);maximum=Math.max(maximum,value);}
 const mean=sum/64;let variance=0;for(const value of averages)variance+=(value-mean)**2;
 if(variance/64<144||maximum-minimum<40)return null;
 let differenceHash=0n,averageHash=0n;
 for(let y=0;y<8;y++)for(let x=0;x<8;x++){const bit=BigInt(y*8+x);if(differences[y*9+x]-differences[y*9+x+1]>=4)differenceHash|=1n<<bit;if(averages[y*8+x]>mean)averageHash|=1n<<bit;}
 const differenceBits=popcount(differenceHash),averageBits=popcount(averageHash);
 if(differenceBits<4||differenceBits>60||averageBits<6||averageBits>58)return null;
 return {version:1,differenceHash:differenceHash.toString(16).padStart(16,'0'),averageHash:averageHash.toString(16).padStart(16,'0')};
}
