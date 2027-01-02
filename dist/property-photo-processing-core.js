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
 while(position<text.length&&(whitespace(text[position])||')].,;'.includes(text[position])))position++;
 const suffix=text.slice(position,position+16).toLowerCase();
 if('€$£%'.includes(suffix[0]||'\0'))return true;
 return nonContactUnits.some(unit=>suffix.startsWith(unit.toLowerCase())&&(suffix.length===unit.length||!letterOrNumber.test(suffix[unit.length])));
}
const phoneSeparator=character=>!!character&&' \t\u00a0()[]./-\u2010\u2011\u2012\u2013\u2014'.includes(character);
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

const OCR_SCAN_EDGE=960,OCR_COMPONENT_LIMIT=128,OCR_CONTEXT_LIMIT=256,OCR_SEED_LIMIT=4096,OCR_LINE_LIMIT=4,OCR_ANGLE_LIMIT=Math.PI*25/180;
const median=values=>{const sorted=values.slice().sort((a,b)=>a-b),middle=sorted.length>>1;return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;};

// Reuse one four-channel sample. Premultiplied interpolation ignores invisible
// colors in transparent inputs and never allocates a resized RGBA image.
function samplePixel(data,width,height,x,y,sample){
 const left=Math.floor(x),top=Math.floor(y),fx=x-left,fy=y-top;
 sample.fill(0);let alpha=0;
 for(let row=0;row<2;row++)for(let column=0;column<2;column++){
  const sx=Math.max(0,Math.min(width-1,left+column)),sy=Math.max(0,Math.min(height-1,top+row)),index=(sy*width+sx)*4,weight=(column?fx:1-fx)*(row?fy:1-fy),opacity=data[index+3]*weight;
  alpha+=opacity;for(let channel=0;channel<3;channel++)sample[channel]+=data[index+channel]*opacity;
 }
 if(alpha)for(let channel=0;channel<3;channel++)sample[channel]/=alpha;
 sample[3]=alpha;
}
function retainComponent(items,item,limit){
 if(items.length<limit){items.push(item);return;}
 let smallest=0;for(let index=1;index<items.length;index++)if(items[index].area<items[smallest].area)smallest=index;
 if(item.area>items[smallest].area)items[smallest]=item;
}
function maskComponents(mask,width,height,bit,queue){
 const items=[],context=[];let sequence=0;
 for(let start=0;start<mask.length;start++){
  if(!(mask[start]&bit))continue;
  let head=0,tail=1,left=width,top=height,right=0,bottom=0,sumX=0,sumY=0;queue[0]=start;mask[start]&=~bit;
  while(head<tail){
   const index=queue[head++],x=index%width,y=Math.floor(index/width);left=Math.min(left,x);right=Math.max(right,x+1);top=Math.min(top,y);bottom=Math.max(bottom,y+1);sumX+=x;sumY+=y;
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    const nx=x+dx,ny=y+dy;if(nx<0||nx>=width||ny<0||ny>=height)continue;
    const next=ny*width+nx;if(mask[next]&bit){mask[next]&=~bit;queue[tail++]=next;}
   }
  }
  const w=right-left,h=bottom-top,fill=tail/(w*h),aspect=w/h;
  if(h>height*.32||w>width*.30||tail<6||h<3||w<1||aspect<.04||aspect>3||fill<.055||fill>.90)continue;
  const item={id:++sequence,left,top,right,bottom,width:w,height:h,area:tail,x:sumX/tail,y:sumY/tail};
  retainComponent(context,item,OCR_CONTEXT_LIMIT);
  if(h>=6&&w>=2&&tail>=16&&aspect>=.075&&aspect<=2.4&&fill<=.70)retainComponent(items,item,OCR_COMPONENT_LIMIT);
 }
 items.sort((a,b)=>a.x-b.x||a.y-b.y);return {items,context};
}
function fitOcrLine(items){
 let x=0,y=0;for(const item of items){x+=item.x;y+=item.y;}x/=items.length;y/=items.length;
 let numerator=0,denominator=0;for(const item of items){const dx=item.x-x;numerator+=dx*(item.y-y);denominator+=dx*dx;}
 if(denominator<1)return null;const slope=numerator/denominator;return {slope,intercept:y-slope*x};
}
function refineOcrLine(input){
 if(input.length<5)return null;let items=input;
 for(let pass=0;pass<2;pass++){
  const fit=fitOcrLine(items);if(!fit)return null;
  const height=median(items.map(item=>item.height)),normal=Math.hypot(1,fit.slope);
  items=items.filter(item=>Math.abs(item.y-fit.slope*item.x-fit.intercept)/normal<=.35*height&&item.height>=.50*height&&item.height<=1.85*height);
  if(items.length<5)return null;
 }
 const fit=fitOcrLine(items),height=median(items.map(item=>item.height)),angle=Math.atan(fit.slope);if(Math.abs(angle)>OCR_ANGLE_LIMIT)return null;
 const left=Math.min(...items.map(item=>item.left)),right=Math.max(...items.map(item=>item.right));if(right-left<3*height)return null;
 const residuals=items.map(item=>Math.abs(item.y-fit.slope*item.x-fit.intercept)/Math.hypot(1,fit.slope));if(Math.max(...residuals)>.40*height)return null;
 const residual=median(residuals);return {items,angle,height,score:items.length*Math.sqrt(height)/(1+residual/height)};
}
function overlappingSupport(a,b){
 let shared=0;for(const first of a.items)for(const second of b.items)if(first.id===second.id){shared++;break;}
 return shared/Math.min(a.items.length,b.items.length)>=.65;
}
function findMaskLines(items){
 const best=[];let seeds=0;
 outer:for(let first=0;first<items.length;first++)for(let last=first+1;last<items.length;last++){
  const a=items[first],b=items[last],dx=b.x-a.x,height=(a.height+b.height)/2;
  if(dx<.35*height||dx>6*height||Math.max(a.height,b.height)>2*Math.min(a.height,b.height))continue;
  const slope=(b.y-a.y)/dx;if(Math.abs(Math.atan(slope))>OCR_ANGLE_LIMIT)continue;if(++seeds>OCR_SEED_LIMIT)break outer;
  const intercept=a.y-slope*a.x,normal=Math.hypot(1,slope);let run=[];
  function finish(){
   const candidate=refineOcrLine(run);run=[];if(!candidate)return;
   const duplicate=best.findIndex(previous=>overlappingSupport(candidate,previous));
   if(duplicate>=0){if(best[duplicate].score>=candidate.score)return;best.splice(duplicate,1);}
   best.push(candidate);best.sort((a,b)=>b.score-a.score);if(best.length>8)best.length=8;
  }
  for(const item of items){
   if(item.height<.45*height||item.height>2.1*height||Math.abs(item.y-slope*item.x-intercept)/normal>.45*height)continue;
   if(run.length&&item.left-run.at(-1).right>1.75*height)finish();run.push(item);
  }
  finish();
 }
 return best;
}
function orientedComponent(item,cos,sin,sx=1,sy=1){
 let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
 for(const x of [item.left*sx,item.right*sx])for(const y of [item.top*sy,item.bottom*sy]){
  const u=x*cos+y*sin,v=-x*sin+y*cos;left=Math.min(left,u);right=Math.max(right,u);top=Math.min(top,v);bottom=Math.max(bottom,v);
 }
 return {left,top,right,bottom};
}
function candidateFromLine(line,context,kind,sx,sy){
 const fittedAngle=Math.atan(Math.tan(line.angle)*sy/sx),angle=Math.abs(fittedAngle)<=Math.PI*5/180?0:fittedAngle,cos=Math.cos(angle),sin=Math.sin(angle),height=line.height*sy,items=line.items.slice();
 let bounds=items.map(item=>orientedComponent(item,cos,sin,sx,sy)).reduce(union);
 // Include nearby smaller same-color letters/units before cropping, even when
 // they could not seed the line. Geometry proposes OCR; it never proves contact.
 for(let pass=0;pass<2;pass++)for(const item of context){
  if(items.includes(item)||item.height*sy<.18*height||item.height*sy>1.85*height)continue;
  const box=orientedComponent(item,cos,sin,sx,sy),center=(box.top+box.bottom)/2;
  if(center<bounds.top-.2*height||center>bounds.bottom+.2*height||box.right<bounds.left-height||box.left>bounds.right+height)continue;
  bounds=union(bounds,box);items.push(item);
 }
 // Keep a bounded horizontal neighborhood for differently colored suffixes.
 // Both isolated and original-luma OCR use exactly this transform, allowing a
 // context pass to veto an explicit adjacent currency/measurement unit.
 const contextBounds={...bounds,left:bounds.left-2*height,right:bounds.right+4*height};
 return {kind,angle,bounds,contextBounds,medianHeight:height,componentCount:line.items.length,contextComponentCount:items.length-line.items.length,score:line.score};
}

/** Bounded color/geometry proposals, never a contact or redaction decision. */
export function findOcrLineCandidates(image){
 const {data,width,height}=imagePixels(image),ratio=Math.min(1,OCR_SCAN_EDGE/Math.max(width,height)),scanWidth=Math.max(1,Math.round(width*ratio)),scanHeight=Math.max(1,Math.round(height*ratio)),mask=new Uint8Array(scanWidth*scanHeight),queue=new Uint32Array(mask.length),sample=new Float64Array(4),sx=width/scanWidth,sy=height/scanHeight;
 try{
  for(let y=0;y<scanHeight;y++)for(let x=0;x<scanWidth;x++){
   samplePixel(data,width,height,(x+.5)*sx-.5,(y+.5)*sy-.5,sample);if(sample[3]<128)continue;
   const [r,g,b]=sample,index=y*scanWidth+x;if(r>150&&r-Math.max(g,b)>80)mask[index]|=1;if(Math.min(r,g,b)>220)mask[index]|=2;
  }
  const groups=[];
  for(const [kind,bit]of [['red',1],['white',2]]){
   const {items,context}=maskComponents(mask,scanWidth,scanHeight,bit,queue),lines=findMaskLines(items);
   groups.push(lines.map(line=>candidateFromLine(line,context,kind,sx,sy)));
  }
  const first=groups.flatMap(items=>items.slice(0,1)),rest=groups.flatMap(items=>items.slice(1)).sort((a,b)=>b.score-a.score);
  return first.concat(rest).slice(0,OCR_LINE_LIMIT).map(({score,...candidate})=>candidate);
 }finally{mask.fill(0);queue.fill(0);sample.fill(0);}
}
function validOcrCandidate(candidate){
 if(!candidate||!['red','white'].includes(candidate.kind)||!Number.isFinite(candidate.angle)||Math.abs(candidate.angle)>OCR_ANGLE_LIMIT||!Number.isFinite(candidate.medianHeight)||candidate.medianHeight<=0)throw invalid();
 const bounds=candidate.bounds;if(!bounds||!['left','top','right','bottom'].every(key=>Number.isFinite(bounds[key]))||bounds.right<=bounds.left||bounds.bottom<=bounds.top)throw invalid();return bounds;
}

/** Private oriented Gray8 view, max1536×96, with a white16-pixel border. */
export function createOcrLineView(image,candidate,{isolate=true}={}){
 const {data,width:sourceWidth,height:sourceHeight}=imagePixels(image);validOcrCandidate(candidate);
 if(isolate!==true&&isolate!==false&&isolate!=='context')throw invalid();
 const bounds=candidate.contextBounds||candidate.bounds,padding=16,spanWidth=bounds.right-bounds.left,spanHeight=bounds.bottom-bounds.top;
 if(!['left','top','right','bottom'].every(key=>Number.isFinite(bounds[key]))||spanWidth<=0||spanHeight<=0||spanWidth>4*(sourceWidth+sourceHeight)||spanHeight>sourceWidth+sourceHeight)throw invalid();
 const scale=Math.min(64/spanHeight,(1536-2*padding)/spanWidth),interiorWidth=Math.max(1,Math.min(1504,Math.ceil(spanWidth*scale))),interiorHeight=Math.max(1,Math.min(64,Math.ceil(spanHeight*scale))),width=interiorWidth+2*padding,height=interiorHeight+2*padding,output=new Uint8Array(width*height),sample=new Float64Array(4),cos=Math.cos(candidate.angle),sin=Math.sin(candidate.angle);
 output.fill(255);
 try{
  for(let y=0;y<interiorHeight;y++)for(let x=0;x<interiorWidth;x++){
   const u=bounds.left+(x+.5)/scale,v=bounds.top+(y+.5)/scale,sx=u*cos-v*sin,sy=u*sin+v*cos;if(sx<0||sx>=sourceWidth||sy<0||sy>=sourceHeight)continue;
   samplePixel(data,sourceWidth,sourceHeight,sx-.5,sy-.5,sample);const [r,g,b,alpha]=sample;
   if(isolate){
    const red=Math.max(0,Math.min(255,(r-Math.max(g,b)-40)*4))*Math.min(1,r/128),white=Math.max(r,g,b)-Math.min(r,g,b)>64?0:Math.max(0,Math.min(255,(Math.min(r,g,b)-180)*4)),strength=isolate==='context'?Math.max(red,white):candidate.kind==='red'?red:white;
    output[(y+padding)*width+x+padding]=255-Math.round(strength*alpha/255);
   }else{
    const luma=(77*r+150*g+29*b)/256;output[(y+padding)*width+x+padding]=Math.round((luma*alpha+255*(255-alpha))/255);
   }
  }
  return {data:output,width,height,transform:{sourceWidth,sourceHeight,angle:candidate.angle,cos,sin,u0:bounds.left,v0:bounds.top,scale,padding,interiorWidth,interiorHeight}};
 }finally{sample.fill(0);}
}

/** Merge only matched rectangles from independent passes, never their OCR words. */
export function mergeContactAreas(areas,width,height){
 dimensions(width,height);if(!Array.isArray(areas)||areas.length>MAX_WORDS)throw invalid();
 return mergeAreas(areas.map(area=>clip(area,width,height)).filter(area=>area.right>area.left&&area.bottom>area.top),budget());
}

/** An explicit nearby unit can veto a color-isolated number; missing OCR cannot. */
export function filterContactAreasWithContext(areas,contextWords,width,height){
 dimensions(width,height);if(!Array.isArray(areas)||areas.length>MAX_WORDS||!Array.isArray(contextWords)||contextWords.length>MAX_WORDS)throw invalid();
 const clipped=areas.map(area=>clip(area,width,height)).filter(area=>area.right>area.left&&area.bottom>area.top),units=[],tick=budget();
 for(const word of contextWords){
  tick();if(!word||typeof word.text!=='string'||word.text.length>MAX_WORD_CHARACTERS)throw invalid();
  const bounds=clip(word.bounds,width,height);if(bounds.right<=bounds.left||bounds.bottom<=bounds.top)continue;
  const text=word.text.trim();if(!text)continue;
  for(let position=0;position<text.length;position++){
   tick();if(position&&!/^[+\d\s.,()[\]\/\-]*$/u.test(text.slice(0,position)))break;
   if(!nonContactUnit(text,position))continue;
   // TSV may contain amount+unit in a single word. Its bounded proportional
   // suffix location is used only to establish adjacency, never to redact it.
   units.push({...bounds,left:bounds.left+(bounds.right-bounds.left)*position/text.length});break;
  }
 }
 return clipped.filter(area=>{
  const height=area.bottom-area.top;
  for(const unit of units){
   tick();const overlap=Math.min(area.bottom,unit.bottom)-Math.max(area.top,unit.top),unitHeight=unit.bottom-unit.top;
   if(overlap<.5*Math.min(height,unitHeight))continue;
   if(unit.left<area.right-.65*height||unit.right<=area.right-.35*height||unit.left>area.right+Math.max(24,1.5*height))continue;
   return false;
  }
  return true;
 });
}

/** Map all four deskewed corners back to the original, then clip and merge. */
export function mapOcrLineAreas(areas,view,sourceWidth,sourceHeight){
 dimensions(sourceWidth,sourceHeight);const t=view?.transform;
 if(!view||!Number.isInteger(view.width)||!Number.isInteger(view.height)||view.width<1||view.width>1536||view.height<1||view.height>112||!t||t.sourceWidth!==sourceWidth||t.sourceHeight!==sourceHeight||!['cos','sin','u0','v0','scale','padding'].every(key=>Number.isFinite(t[key]))||t.scale<=0||Math.abs(t.cos*t.cos+t.sin*t.sin-1)>1e-6||t.padding!==16||!Array.isArray(areas)||areas.length>MAX_WORDS)throw invalid();
 const mapped=[];
 for(const area of areas){
  const box=clip(area,view.width,view.height);if(box.right<=box.left||box.bottom<=box.top)continue;
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const x of [box.left,box.right])for(const y of [box.top,box.bottom]){
   const u=t.u0+(x-t.padding)/t.scale,v=t.v0+(y-t.padding)/t.scale,sx=u*t.cos-v*t.sin,sy=u*t.sin+v*t.cos;left=Math.min(left,sx);right=Math.max(right,sx);top=Math.min(top,sy);bottom=Math.max(bottom,sy);
  }
  mapped.push({left,top,right,bottom});
 }
 return mergeContactAreas(mapped,sourceWidth,sourceHeight);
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
