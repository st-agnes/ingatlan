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

const MAX_MULTILINE_ROWS=512,MAX_MULTILINE_PATHS=4096;
const median=values=>{const sorted=values.slice().sort((a,b)=>a-b),middle=sorted.length>>1;return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;};
const multilinePhonePart=/^[+\d\s()[\].\/\-\u2010\u2011\u2012\u2013\u2014]+$/u;
const multilineEmailPart=/^[a-zA-Z0-9.!#$%&'*/=?^`{|}~+_@-]+$/u;
const propertyNumericLabel=/^(?:[aá]r|m[eé]ret|alapter[uü]let|telekter[uü]let|szoba(?:sz[aá]m)?|emelet|[eé]p[ií]t[eé]s|[eé]p[uü]lt|[eé]v(?:sz[aá]m)?|d[aá]tum|helyrajzi(?:\s+sz[aá]m)?|hrsz)$/iu;
const multilineAngleDelta=(first,second)=>Math.abs(Math.atan2(Math.sin(first-second),Math.cos(first-second)));
function multilineNumericContext(text,tick){
 const value=text.trim().replace(/[:;=]+$/u,'').trim();if(propertyNumericLabel.test(value))return true;
 let position=0;while(position<value.length&&/[+\d\s.,()[\]\/\-]/u.test(value[position])){tick();position++;}
 return nonContactUnit(value,position);
}
function multilineCalendarPart(text){
 const match=text.trim().match(/^(\d{1,4})\s*([./-])\s*(\d{1,2})(?:\s*[./-]\s*(\d{1,4}))?\.?$/u);if(!match)return false;
 const first=Number(match[1]),middle=Number(match[3]),last=Number(match[4]);
 if(match[4])return match[1].length===4&&first>=1800&&first<=2200&&middle>=1&&middle<=12&&last>=1&&last<=31||match[4].length===4&&last>=1800&&last<=2200&&first>=1&&first<=31&&middle>=1&&middle<=12;
 return match[1].length===4&&first>=1800&&first<=2200&&middle>=1&&middle<=12;
}
function multilineWordGeometry(word,bounds,width,height,tick){
 const quad=word.layoutQuad??word.quad;
 if(word.angle!==undefined&&(!Number.isFinite(word.angle)||Math.abs(word.angle)>Math.PI))throw invalid();
 for(const value of [word.quad,word.layoutQuad])if(value!==undefined&&(!Array.isArray(value)||value.length!==4||!value.every(point=>point&&Number.isFinite(point.x)&&Number.isFinite(point.y))))throw invalid();
 const points=quad?quad.map(point=>{tick();return {x:Math.max(0,Math.min(width,point.x)),y:Math.max(0,Math.min(height,point.y))};}):[{x:bounds.left,y:bounds.top},{x:bounds.right,y:bounds.top},{x:bounds.right,y:bounds.bottom},{x:bounds.left,y:bounds.bottom}];
 const angle=word.angle??(quad?Math.atan2(points[1].y-points[0].y,points[1].x-points[0].x):0),cos=Math.cos(angle),sin=Math.sin(angle),vertical=points.map(point=>-point.x*sin+point.y*cos),horizontal=points.map(point=>point.x*cos+point.y*sin),glyphHeight=Math.max(...vertical)-Math.min(...vertical);
 if(quad&&(glyphHeight<1e-6||Math.max(...horizontal)-Math.min(...horizontal)<1e-6))throw invalid();
 // A rotated AABB alone cannot recover glyph height. Keep legacy horizontal
 // callers, but require detector quadrilaterals for oriented multiline joins.
 return {points,angle,glyphHeight,oriented:!!quad||Math.abs(angle)<1e-8};
}
function multilineAligned(a,b){
 const tolerance=Math.max(8,.8*Math.min(a.height,b.height));
 return Math.min(Math.abs(a.bounds.left-b.bounds.left),Math.abs(a.bounds.right-b.bounds.right),Math.abs((a.bounds.left+a.bounds.right-b.bounds.left-b.bounds.right)/2))<=tolerance;
}

/** Same-pass rows only. Optional source quad[4{x,y}]+angle permit oriented joins;
 * layoutQuad may narrow an expanded crop for layout, never for redaction.
 * never concatenate words from independent recognition passes or retries. */
export function findMultilineContactAreas(words,width,height){
 dimensions(width,height);if(!Array.isArray(words)||words.length>MAX_WORDS)throw invalid();
 const tick=budget(),lines=new Map(),rows=[];
 for(const word of words){
  tick();if(!word||typeof word.text!=='string'||word.text.length>MAX_WORD_CHARACTERS)throw invalid();
  if(!word.text.trim())continue;
  if(!(Number.isSafeInteger(word.lineId)||typeof word.lineId==='string'&&word.lineId.length>0&&word.lineId.length<=128))throw invalid();
  const bounds=clip(word.bounds,width,height);if(bounds.right<=bounds.left||bounds.bottom<=bounds.top)continue;
  const line=lines.get(word.lineId)||[];line.push({text:word.text,bounds,...multilineWordGeometry(word,bounds,width,height,tick)});lines.set(word.lineId,line);
 }
 function rowFrom(run){
  if(!run.length)return;
  const text=run.map(word=>word.text).join(' ').trim();if(text.length>MAX_RUN_CHARACTERS)throw invalid();tick(text.length);
  const bounds=run.reduce((area,word)=>area?union(area,word.bounds):word.bounds,null),angle=run[0].angle,height=median(run.map(word=>word.glyphHeight)),points=run.flatMap(word=>word.points),oriented=height>0&&run.every(word=>word.oriented&&multilineAngleDelta(word.angle,angle)<=Math.PI/18),digits=text.replace(/\D/gu,''),compact=text.replace(/\s/gu,'');
  const phone=multilinePhonePart.test(text)&&digits.length>0&&digits.length<=17&&!text.slice(1).includes('+')&&!multilineCalendarPart(text);
  const email=compact.length<=254&&multilineEmailPart.test(compact)&&!/[a-zA-Z0-9]\s+[a-zA-Z0-9]/u.test(text);
  rows.push({text,bounds,height,angle,points,oriented,digits,phone,email:email?compact:null,context:multilineNumericContext(text,tick)});
 }
 for(const line of lines.values()){
  line.sort((a,b)=>a.bounds.left-b.bounds.left);let run=[];
  for(const word of line){
   tick();if(run.length){const previous=run.at(-1).bounds;if(word.bounds.left-previous.right>Math.max(24,2*Math.max(previous.bottom-previous.top,word.bounds.bottom-word.bounds.top))){rowFrom(run);run=[];}}
   run.push(word);
  }
  rowFrom(run);
 }
 rows.sort((a,b)=>a.bounds.top-b.bounds.top||a.bounds.left-b.bounds.left);rows.forEach((row,index)=>row.index=index);
 if(rows.filter(row=>row.phone||row.email).length>MAX_MULTILINE_ROWS)throw invalid();
 const selected=new Map();let paths=0;
 function frameFor(head){
  const cos=Math.cos(head.angle),sin=Math.sin(head.angle),projected=[];
  for(const row of rows){
   tick();if(!row.oriented||multilineAngleDelta(row.angle,head.angle)>Math.PI/18)continue;
   let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
   for(const point of row.points){tick();const u=point.x*cos+point.y*sin,v=-point.x*sin+point.y*cos;left=Math.min(left,u);right=Math.max(right,u);top=Math.min(top,v);bottom=Math.max(bottom,v);}
   // A long handwritten row can have a slightly different baseline angle.
   // Its full projected envelope includes length*sin(angle difference), which
   // is not glyph thickness or a real inter-row overlap. Compare its native
   // glyph band about the projected centerline instead; retain source bounds.
   const center=(top+bottom)/2;top=center-row.height/2;bottom=center+row.height/2;
   projected.push({...row,source:row,bounds:{left,top,right,bottom}});
  }
  projected.sort((a,b)=>a.bounds.top-b.bounds.top||a.bounds.left-b.bounds.left);projected.forEach((row,index)=>row.index=index);
  return {cos,sin,rows:projected,contexts:projected.filter(row=>row.context),head:projected.find(row=>row.source===head)};
 }
 function nextRows(previous,head,frame){
  const choices=[];let nearest=Infinity;
  for(let index=previous.index+1;index<frame.rows.length;index++){
   tick();const row=frame.rows[index],minimum=Math.min(previous.height,row.height,head.height),maximum=Math.max(previous.height,row.height,head.height);
   if(row.bounds.top>previous.bounds.bottom+2.7*head.height)break;
   const centerStep=(row.bounds.top+row.bounds.bottom-previous.bounds.top-previous.bounds.bottom)/2;
   if(centerStep<.6*minimum||row.bounds.top<previous.bounds.bottom-.35*minimum||maximum>1.8*minimum||row.bounds.top-previous.bounds.bottom>1.5*maximum||!multilineAligned(head,row)||!multilineAligned(previous,row))continue;
   if(row.bounds.top>nearest+.4*minimum)continue;
   nearest=Math.min(nearest,row.bounds.top);choices.push(row);if(choices.length>8)throw invalid();
  }
  return choices;
 }
 function hasNumericContext(path,frame){
  const first=path[0],last=path.at(-1);
  for(const row of path)for(const context of frame.contexts){
   tick();if(path.includes(context))continue;
   const a=row.bounds,b=context.bounds,overlap=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top),near=Math.max(24,1.5*row.height);
   if(overlap>=.5*Math.min(row.height,context.height)&&(b.left>=a.right-.5*row.height&&b.left<=a.right+near||b.right<=a.left+.5*row.height&&b.right>=a.left-near))return true;
   const between=b.top>=first.bounds.bottom&&b.bottom<=last.bounds.top;
   const suffix=b.top>=last.bounds.bottom&&b.top-last.bounds.bottom<=.7*last.height;
   if((between||suffix)&&multilineAligned(row,context))return true;
  }
  return false;
 }
 function retain(path,frame){
  for(let index=0;index<path.length;index++){
   const row=path[index],padding=Math.max(3,Math.min(64,Math.ceil(row.height*.35))),previous=path[index-1],next=path[index+1];
   const topPadding=previous?Math.min(padding,Math.max(0,Math.floor((row.bounds.top-previous.bounds.bottom)/2)-1)):padding,bottomPadding=next?Math.min(padding,Math.max(0,Math.floor((next.bounds.top-row.bounds.bottom)/2)-1)):padding;
   let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
   for(const u of [row.bounds.left-padding,row.bounds.right+padding])for(const v of [row.bounds.top-topPadding,row.bounds.bottom+bottomPadding]){const x=u*frame.cos-v*frame.sin,y=u*frame.sin+v*frame.cos;left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
   const area=union({left,top,right,bottom},row.source.bounds),existing=selected.get(row.source.index);
   if(existing)selected.set(row.source.index,{left:Math.max(existing.left,area.left),top:Math.max(existing.top,area.top),right:Math.min(existing.right,area.right),bottom:Math.min(existing.bottom,area.bottom)});else{if(selected.size>=MAX_WORDS)throw invalid();selected.set(row.source.index,area);}
  }
 }
 function visit(path,kind,joined,frame){
  tick();if(++paths>MAX_MULTILINE_PATHS)throw invalid();
  if(kind==='phone'){
   const first=path[0],digits=joined.replace(/\D/gu,'');if(digits.length>17)return;
   if(path.length>1&&validPhone(digits,first.text.startsWith('+'),true,false)&&!hasNumericContext(path,frame))retain(path,frame);
  }else{
   if(joined.length>254||joined.indexOf('@')!==joined.lastIndexOf('@'))return;
   const at=joined.indexOf('@');if(path.length>1&&at>0&&emailStart(joined,at,tick)===0&&emailEnd(joined,at,tick)===joined.length)retain(path,frame);
  }
  if(path.length===4)return;
  for(const next of nextRows(path.at(-1),path[0],frame)){
   if(kind==='phone'){if(next.phone&&!next.text.includes('+'))visit(path.concat(next),kind,joined+' '+next.text,frame);}
   else if(next.email&&(/[@.]$/u.test(path.at(-1).email)||/^[@.]/u.test(next.email)))visit(path.concat(next),kind,joined+next.email,frame);
  }
 }
 for(const row of rows){
  if(!row.oriented)continue;
  const phoneHead=row.phone&&/^(?:\+|00|06)/u.test(row.text)&&!validPhone(row.digits,row.text.startsWith('+'),true,false),at=row.email?.indexOf('@'),emailHead=row.email&&!row.context&&(at<0||emailStart(row.email,at,tick)!==0||emailEnd(row.email,at,tick)!==row.email.length);
  if(!phoneHead&&!emailHead)continue;
  const frame=frameFor(row);if(phoneHead)visit([frame.head],'phone',row.text,frame);if(emailHead)visit([frame.head],'email',row.email,frame);
 }
 const padded=[...selected.values()].map(area=>clip(area,width,height));
 return mergeAreas(padded,tick);
}

/** Merge only matched rectangles from independent passes, never their OCR words. */
export function mergeContactAreas(areas,width,height){
 dimensions(width,height);if(!Array.isArray(areas)||areas.length>MAX_WORDS)throw invalid();
 return mergeAreas(areas.map(area=>clip(area,width,height)).filter(area=>area.right>area.left&&area.bottom>area.top),budget());
}

/** An explicit nearby unit can veto a numeric detection; missing OCR cannot. */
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
   // A scene row may contain amount+unit in a single word. Its bounded proportional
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

// Each horizontal or vertical pass reads only its own line. Snapshot that
// line before writing over it, keeping the image stride for partial rectangles.
function boxBlur(data,linePixels,first,rowStride,width,height,radius,vertical){
 const lines=vertical?width:height,length=vertical?height:width,step=vertical?rowStride:4,lineStep=vertical?4:rowStride,window=radius*2+1;
 for(let line=0;line<lines;line++){
  const start=first+line*lineStep;let red=0,green=0,blue=0,alpha=0;
  for(let position=0;position<length;position++){
   const index=start+position*step,target=position*4;
   linePixels[target]=data[index];linePixels[target+1]=data[index+1];linePixels[target+2]=data[index+2];linePixels[target+3]=data[index+3];
  }
  for(let offset=-radius;offset<=radius;offset++){const index=Math.max(0,Math.min(length-1,offset))*4;red+=linePixels[index];green+=linePixels[index+1];blue+=linePixels[index+2];alpha+=linePixels[index+3];}
  for(let position=0;position<length;position++){
   const index=start+position*step;data[index]=Math.round(red/window);data[index+1]=Math.round(green/window);data[index+2]=Math.round(blue/window);data[index+3]=Math.round(alpha/window);
   const removed=Math.max(0,position-radius)*4,added=Math.min(length-1,position+radius+1)*4;
   red+=linePixels[added]-linePixels[removed];green+=linePixels[added+1]-linePixels[removed+1];blue+=linePixels[added+2]-linePixels[removed+2];alpha+=linePixels[added+3]-linePixels[removed+3];
  }
 }
}
function blurArea(data,imageWidth,area,linePixels){
 const width=area.right-area.left,height=area.bottom-area.top,first=(area.top*imageWidth+area.left)*4,rowStride=imageWidth*4;
 let red=0,green=0,blue=0,count=0;const stepX=Math.max(1,Math.floor(width/24)),stepY=Math.max(1,Math.floor(height/24));
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const at=first+y*rowStride+x*4,alpha=data[at+3];
  // Sample the original color before premultiplying its channels in place.
  if(y%stepY===0&&x%stepX===0){if(alpha){red+=data[at];green+=data[at+1];blue+=data[at+2];}count++;}
  data[at]=Math.round(data[at]*alpha/255);data[at+1]=Math.round(data[at+1]*alpha/255);data[at+2]=Math.round(data[at+2]*alpha/255);
 }
 red=Math.floor(red/count);green=Math.floor(green/count);blue=Math.floor(blue/count);
 const sigma=Math.max(12,Math.min(128,height*.9));
 let lower=Math.floor(Math.sqrt(4*sigma*sigma+1));if(lower%2===0)lower--;
 const lowerPasses=Math.round((12*sigma*sigma-3*lower*lower-12*lower-9)/(-4*lower-4));
 for(let pass=0;pass<3;pass++){
  const radius=((pass<lowerPasses?lower:lower+2)-1)/2;
  boxBlur(data,linePixels,first,rowStride,width,height,radius,false);
  boxBlur(data,linePixels,first,rowStride,width,height,radius,true);
 }
 const wash=192/255,keep=1-wash;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const at=first+y*rowStride+x*4,alpha=wash+data[at+3]/255*keep;
  data[at]=Math.round((red*wash+data[at]*keep)/alpha);data[at+1]=Math.round((green*wash+data[at+1]*keep)/alpha);data[at+2]=Math.round((blue*wash+data[at+2]*keep)/alpha);data[at+3]=Math.round(alpha*255);
 }
}

/** Areas from findContactAreas already include padding. Merge first; sample only each disjoint crop. */
export function redactContactAreas(image,areas){
 const {data,width,height}=imagePixels(image);if(!Array.isArray(areas)||areas.length>MAX_WORDS)throw invalid();
 const clipped=areas.map(area=>clip(area,width,height)).filter(area=>area.right>area.left&&area.bottom>area.top),merged=mergeAreas(clipped,budget());
 if(!merged.length)return;
 const linePixels=new Uint8ClampedArray(Math.max(width,height)*4);
 try{for(const area of merged)blurArea(data,width,area,linePixels);}
 finally{linePixels.fill(0);}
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
