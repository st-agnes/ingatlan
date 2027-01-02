/* Private, same-origin scene text recognition. Never post recognized text to the page. */
const MAX_EDGE=1920,DETECTION_EDGE=960,MAX_LINES=128,MAX_LINE_CHARACTERS=256,MAX_CHARACTERS=4096,MAX_CROP_WIDTH=1600,RECOGNITION_HEIGHT=48;
const vendor=new URL('vendor/photo-scene-ocr/',import.meta.url);
const failed=()=>Object.assign(new Error('A fénykép helyi feldolgozása nem sikerült. Próbáld újra.'),{code:'PHOTO_PROCESSING_FAILED'});
function surface(width,height){const canvas=new OffscreenCanvas(width,height);if(!canvas.getContext('2d'))throw failed();return canvas;}
function releaseSurface(canvas){if(canvas){canvas.width=0;canvas.height=0;}}
function validate(image){
 const {width,height,data}=image||{};
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>MAX_EDGE||height>MAX_EDGE||!(data instanceof Uint8ClampedArray||data instanceof Uint8Array)||data.length!==width*height*4)throw failed();
}
function matte(image){
 const {width,height,data}=image,columns=Math.min(32,width),rows=Math.min(32,height);let transparent=0,alphaSum=0,luma=0;
 for(let y=0;y<rows;y++)for(let x=0;x<columns;x++){
  const at=(Math.floor((2*y+1)*height/(2*rows))*width+Math.floor((2*x+1)*width/(2*columns)))*4,alpha=data[at+3];
  if(alpha<224)transparent++;alphaSum+=alpha;luma+=Math.floor((77*data[at]+150*data[at+1]+29*data[at+2])/256)*alpha;
 }
 if(transparent*2>=columns*rows&&alphaSum===0){
  // Sparse visible ink can lie entirely between the bounded sample points.
  // Invisible RGB never contributes; no additional pixel surface is needed.
  for(let at=0;at<data.length;at+=4){const alpha=data[at+3];if(!alpha)continue;alphaSum+=alpha;luma+=Math.floor((77*data[at]+150*data[at+1]+29*data[at+2])/256)*alpha;}
 }
 return transparent*2>=columns*rows&&alphaSum>0&&luma>=192*alphaSum?'#000':'#fff';
}
function prepareSource(image,sourceCanvas){
 let borrowed=typeof OffscreenCanvas==='function'&&sourceCanvas instanceof OffscreenCanvas&&sourceCanvas.width===image.width&&sourceCanvas.height===image.height;
 // Moving the alpha matte after resampling can change rounding. Borrow only
 // fully opaque pixels; every nonopaque input keeps the original private matte.
 if(borrowed)for(let at=3;at<image.data.length;at+=4)if(image.data[at]!==255){borrowed=false;break;}
 const color=matte(image);
 if(borrowed)return {canvas:sourceCanvas,owned:false,color};
 const canvas=surface(image.width,image.height),context=canvas.getContext('2d');
 try{
  context.putImageData(image,0,0);context.globalCompositeOperation='destination-over';context.fillStyle=color;context.fillRect(0,0,image.width,image.height);context.globalCompositeOperation='source-over';
  return {canvas,owned:true,color};
 }catch(error){releaseSurface(canvas);throw error;}
}
function normalizedTensor(ort,canvas,detector){
 const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw failed();
 const pixels=context.getImageData(0,0,canvas.width,canvas.height),size=canvas.width*canvas.height,values=new Float32Array(3*size),mean=[.485,.456,.406],std=[.229,.224,.225];
 try{
  // Paddle's pinned inference.yml specifies BGR, channel-first float32.
  for(let channel=0;channel<3;channel++)for(let at=0;at<size;at++){
   const value=pixels.data[4*at+2-channel]/255;
   values[channel*size+at]=detector?(value-mean[channel])/std[channel]:(value-.5)/.5;
  }
  return new ort.Tensor('float32',values,[1,3,canvas.height,canvas.width]);
 }catch(error){values.fill(0);throw error;}
 finally{pixels.data.fill(0);}
}
function disposeTensor(tensor){if(tensor){try{if(ArrayBuffer.isView(tensor.data))tensor.data.fill(0);}finally{tensor.dispose();}}}
function disposeOutputs(outputs){if(outputs)for(const tensor of Object.values(outputs))disposeTensor(tensor);}

/* DB probability-map components define line proposals independently of ink color.
 * Their principal axis deskews arbitrary line angles; each proposal is expanded
 * by the DB area/perimeter distance before sampling the original RGB image. */
function detectedLines(output){
 if(!output||!(output.data instanceof Float32Array)||output.dims.length!==4||output.dims[0]!==1||output.dims[1]!==1)throw failed();
 const [, ,height,width]=output.dims;
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>DETECTION_EDGE||height>DETECTION_EDGE||output.data.length!==width*height)throw failed();
 const values=output.data,visited=new Uint8Array(values.length),queue=new Int32Array(values.length),lines=[];
 try{
  for(let start=0;start<values.length;start++){
   if(!Number.isFinite(values[start]))throw failed();
   if(values[start]<.3||visited[start])continue;
   let read=0,end=1,count=0,score=0,sx=0,sy=0,sxx=0,syy=0,sxy=0;queue[0]=start;visited[start]=1;
   while(read<end){
    const at=queue[read++],x=at%width,y=Math.floor(at/width);count++;score+=values[at];sx+=x;sy+=y;sxx+=x*x;syy+=y*y;sxy+=x*y;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
     if(!dx&&!dy)continue;
     const xx=x+dx,yy=y+dy,next=yy*width+xx;
     if(xx>=0&&xx<width&&yy>=0&&yy<height&&!visited[next]&&values[next]>=.3){visited[next]=1;queue[end++]=next;}
    }
   }
   if(count<12||score/count<.5)continue;
   const cx=sx/count,cy=sy/count,angle=.5*Math.atan2(2*(sxy/count-cx*cy),(sxx/count-cx*cx)-(syy/count-cy*cy)),cos=Math.cos(angle),sin=Math.sin(angle);
   let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
   for(let index=0;index<end;index++){
    const at=queue[index],x=at%width-cx,y=Math.floor(at/width)-cy,u=x*cos+y*sin,v=-x*sin+y*cos;
    left=Math.min(left,u);right=Math.max(right,u);top=Math.min(top,v);bottom=Math.max(bottom,v);
   }
   const lineWidth=right-left,lineHeight=bottom-top;
   if(lineWidth<3||lineHeight<3)continue;
   if(lines.length>=MAX_LINES)throw failed(); // Never silently omit excess text.
   const pad=lineWidth*lineHeight*1.5/(2*(lineWidth+lineHeight)),u=(left+right)/2,v=(top+bottom)/2;
   lines.push({cx:cx+u*cos-v*sin,cy:cy+u*sin+v*cos,width:lineWidth+2*pad,height:lineHeight+2*pad,angle});
  }
  // Recognition must see the pixels of a complete line once. Joining OCR
  // strings from overlapping detector fragments would duplicate digits.
  const merged=mergeLineProposals(lines);
  for(const line of merged){line.baseWidth=line.width;line.width+=2*line.height;}
  return {width,height,lines:merged.sort((a,b)=>a.cy-b.cy||a.cx-b.cx)};
 }finally{visited.fill(0);queue.fill(0);}
}
function parallelDifference(a,b){let difference=a-b;while(difference>Math.PI/2)difference-=Math.PI;while(difference<-Math.PI/2)difference+=Math.PI;return difference;}
function mergeLineProposals(lines){
 let checks=0;
 function joined(a,b){
  if(++checks>2_000_000)throw failed();
  const height=Math.max(a.height,b.height);
  if(height>1.8*Math.min(a.height,b.height)||Math.abs(parallelDifference(a.angle,b.angle))>Math.PI/12)return null;
  const cos=Math.cos(a.angle),sin=Math.sin(a.angle),dx=b.cx-a.cx,dy=b.cy-a.cy,along=dx*cos+dy*sin,across=-dx*sin+dy*cos;
  if(Math.abs(across)>.45*height||Math.max(0,Math.abs(along)-(a.width+b.width)/2)>1.5*height)return null;
  let angle=a.angle;
  if(Math.hypot(dx,dy)>1.5*height){
   const candidate=a.angle+parallelDifference(Math.atan2(dy,dx),a.angle);
   if(Math.abs(parallelDifference(candidate,a.angle))<=Math.PI/12&&Math.abs(parallelDifference(candidate,b.angle))<=Math.PI/12)angle=candidate;
  }
  const co=Math.cos(angle),si=Math.sin(angle);let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const line of [a,b]){
   const c=Math.cos(line.angle),s=Math.sin(line.angle);
   for(const [u,v] of [[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]]){
    const x=line.cx+u*line.width*c-v*line.height*s,y=line.cy+u*line.width*s+v*line.height*c,along=x*co+y*si,across=-x*si+y*co;
    left=Math.min(left,along);right=Math.max(right,along);top=Math.min(top,across);bottom=Math.max(bottom,across);
   }
  }
  const u=(left+right)/2,v=(top+bottom)/2;
  return {cx:u*co-v*si,cy:u*si+v*co,width:right-left,height:bottom-top,angle};
 }
 for(let index=0;index<lines.length;index++){
  for(let next=index+1;next<lines.length;){
   const line=joined(lines[index],lines[next]);
   if(line){lines[index]=line;lines.splice(next,1);index=-1;break;}
   next++;
  }
 }
 return lines;
}
function inverse(matrix){
 const {a,b,c,d,e,f}=matrix,determinant=a*d-b*c;
 if(!Number.isFinite(determinant)||Math.abs(determinant)<1e-12)throw failed();
 return {a:d/determinant,b:-b/determinant,c:-c/determinant,d:a/determinant,e:(c*f-d*e)/determinant,f:(b*e-a*f)/determinant};
}
function detectorSurface(source,color,rotation){
 const angle=rotation*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle),rotatedWidth=Math.abs(source.width*cos)+Math.abs(source.height*sin),rotatedHeight=Math.abs(source.width*sin)+Math.abs(source.height*cos),ratio=Math.min(1,DETECTION_EDGE/Math.max(rotatedWidth,rotatedHeight));
 const width=Math.max(32,Math.round(rotatedWidth*ratio/32)*32),height=Math.max(32,Math.round(rotatedHeight*ratio/32)*32),canvas=surface(width,height),context=canvas.getContext('2d');
 const a=cos*width/rotatedWidth,b=sin*height/rotatedHeight,c=-sin*width/rotatedWidth,d=cos*height/rotatedHeight,matrix={a,b,c,d,e:width/2-(a*source.width+c*source.height)/2,f:height/2-(b*source.width+d*source.height)/2};
 context.fillStyle=color;context.fillRect(0,0,width,height);context.setTransform(a,b,c,d,matrix.e,matrix.f);context.drawImage(source,0,0);context.resetTransform();
 return {canvas,toSource:inverse(matrix)};
}
function sourceGeometry(line,matrix,width,height){
 const cos=Math.cos(line.angle),sin=Math.sin(line.angle),quad=[];
 for(const [u,v] of [[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]]){
  const x=line.cx+u*line.width*cos-v*line.height*sin,y=line.cy+u*line.width*sin+v*line.height*cos;
  quad.push({x:matrix.a*x+matrix.c*y+matrix.e,y:matrix.b*x+matrix.d*y+matrix.f});
 }
 return {quad,angle:Math.atan2(matrix.b*cos+matrix.d*sin,matrix.a*cos+matrix.c*sin),bounds:{left:Math.max(0,Math.floor(Math.min(...quad.map(p=>p.x)))),top:Math.max(0,Math.floor(Math.min(...quad.map(p=>p.y)))),right:Math.min(width,Math.ceil(Math.max(...quad.map(p=>p.x)))),bottom:Math.min(height,Math.ceil(Math.max(...quad.map(p=>p.y))))}};
}
function lineSurface(source,line,matrix){
 const cos=Math.cos(line.angle),sin=Math.sin(line.angle),sourceWidth=line.width*Math.hypot(matrix.a*cos+matrix.c*sin,matrix.b*cos+matrix.d*sin),sourceHeight=line.height*Math.hypot(-matrix.a*sin+matrix.c*cos,-matrix.b*sin+matrix.d*cos);
 const contentWidth=Math.max(1,Math.min(MAX_CROP_WIDTH,Math.ceil(sourceWidth/sourceHeight*RECOGNITION_HEIGHT))),canvas=surface(Math.max(320,contentWidth),RECOGNITION_HEIGHT),context=canvas.getContext('2d'),back=inverse(matrix);
 context.fillStyle='rgb(127,127,127)';context.fillRect(0,0,canvas.width,canvas.height);
 const u=contentWidth/line.width,v=RECOGNITION_HEIGHT/line.height;
 context.save();context.beginPath();context.rect(0,0,contentWidth,RECOGNITION_HEIGHT);context.clip();
 // The complete inverse handles both rounded detector dimensions and optional
 // detector-only rotations, without another full-resolution image copy.
 context.setTransform((back.a*cos+back.b*sin)*u,(-back.a*sin+back.b*cos)*v,(back.c*cos+back.d*sin)*u,(-back.c*sin+back.d*cos)*v,(line.width/2+(back.e-line.cx)*cos+(back.f-line.cy)*sin)*u,(line.height/2-(back.e-line.cx)*sin+(back.f-line.cy)*cos)*v);
 context.drawImage(source,0,0);context.restore();return {canvas,contentWidth};
}
function decodeLine(output,dictionary){
 if(!output||!(output.data instanceof Float32Array)||output.dims.length!==3||output.dims[0]!==1||output.dims[2]!==dictionary.length)throw failed();
 const [,steps,classes]=output.dims;
 if(!Number.isInteger(steps)||steps<1||steps>MAX_CROP_WIDTH||output.data.length!==steps*classes)throw failed();
 let previous=-1,text='',confidence=0,count=0,first=steps,last=0;
 for(let at=0;at<steps;at++){
  let chosen=0,maximum=-Infinity;
  for(let value=0;value<classes;value++){
   const score=output.data[at*classes+value];if(!Number.isFinite(score))throw failed();if(score>maximum){maximum=score;chosen=value;}
  }
  if(chosen&&dictionary[chosen].trim()){first=Math.min(first,at);last=at+1;}
  if(chosen&&chosen!==previous){text+=dictionary[chosen];confidence+=maximum;count++;if(text.length>MAX_LINE_CHARACTERS)throw failed();}
  previous=chosen;
 }
 return {text:text.trim(),confidence:count?confidence/count:0,span:{first,last,steps}};
}

/* Keep recognition context out of the public mask unless CTC actually finds
 * text beyond the original DB proposal. Always retain the entire DB geometry;
 * model timestep positions alone are not accurate character bounding boxes. */
function recognizedGeometry(line,result,view,matrix,width,height){
 const baseWidth=line.baseWidth??line.width,baseLeft=-baseWidth/2,baseRight=baseWidth/2,{first,last,steps}=result.span;
 let left=baseLeft,right=baseRight;
 if(first<last){
  const step=view.canvas.width/steps/view.contentWidth*line.width,rawLeft=first*step-line.width/2,rawRight=last*step-line.width/2,padding=2*step+.5*line.height;
  if(rawLeft<baseLeft)left=Math.max(-line.width/2,rawLeft-padding);
  if(rawRight>baseRight)right=Math.min(line.width/2,rawRight+padding);
 }
 const shift=(left+right)/2,tight={...line,cx:line.cx+shift*Math.cos(line.angle),cy:line.cy+shift*Math.sin(line.angle),width:right-left};
 const geometry=sourceGeometry(tight,matrix,width,height),layout=sourceGeometry({...line,width:baseWidth},matrix,width,height);
 return {...geometry,layoutQuad:layout.quad};
}

export async function createSceneOcr(){
 const ort=await import(new URL('ort.wasm.min.mjs',vendor).href);
 ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;ort.env.wasm.wasmPaths=vendor.href;ort.env.logLevel='error';
 let detector,recognizer,dictionary,closed=false,busy=false;
 try{
  detector=await ort.InferenceSession.create(new URL('ppocrv5-mobile-det.onnx',vendor).href,{executionProviders:['wasm'],graphOptimizationLevel:'all'});
  recognizer=await ort.InferenceSession.create(new URL('ppocrv6-small-rec.onnx',vendor).href,{executionProviders:['wasm'],graphOptimizationLevel:'all'});
  const response=await fetch(new URL('ppocrv6-small-rec-dict.json',vendor));if(!response.ok)throw failed();dictionary=await response.json();
  if(!Array.isArray(dictionary)||dictionary.length!==18710||dictionary.some(character=>typeof character!=='string'||character.length>16))throw failed();
 }catch(error){await Promise.allSettled([detector?.release(),recognizer?.release()]);throw failed();}
 async function inferLine(canvas,ensureActive){
  let input,outputs;
  try{ensureActive();input=normalizedTensor(ort,canvas,false);outputs=await recognizer.run({[recognizer.inputNames[0]]:input});ensureActive();return decodeLine(outputs[recognizer.outputNames[0]],dictionary);}
  finally{disposeOutputs(outputs);disposeTensor(input);}
 }
 return {
  async recognize(image,{onProgress=()=>{},rotation=0,deadline=performance.now()+30_000,sourceCanvas}={}){
   if(closed||busy||!Number.isFinite(deadline)||![0,45,-45,90].includes(rotation))throw failed();validate(image);deadline=Math.min(deadline,performance.now()+30_000);
   const ensureActive=()=>{if(closed||performance.now()>=deadline)throw failed();};ensureActive();busy=true;
   let source,work,input,outputs,sourceOwned=true;const words=[];
   try{
    const prepared=prepareSource(image,sourceCanvas),color=prepared.color;source=prepared.canvas;sourceOwned=prepared.owned;
    const detection=detectorSurface(source,color,rotation);work=detection.canvas;input=normalizedTensor(ort,work,true);ensureActive();outputs=await detector.run({[detector.inputNames[0]]:input});ensureActive();
    const proposals=detectedLines(outputs[detector.outputNames[0]]),scaleX=work.width/proposals.width,scaleY=work.height/proposals.height,toSource=detection.toSource,matrix={a:toSource.a*scaleX,b:toSource.b*scaleX,c:toSource.c*scaleY,d:toSource.d*scaleY,e:toSource.e,f:toSource.f};
    disposeOutputs(outputs);outputs=null;disposeTensor(input);input=null;releaseSurface(work);work=null;onProgress(20);let characters=0;
    for(let at=0;at<proposals.lines.length;at++){
     ensureActive();let line=proposals.lines[at],crop;
     try{
      let view=lineSurface(source,line,matrix);crop=view.canvas;let result=await inferLine(crop,ensureActive);
      // A principal axis has no reading direction. Near-vertical lines are
      // especially ambiguous; choose one complete, full-alphabet reading,
      // never concatenate the two orientation hypotheses.
      if(Math.abs(Math.cos(line.angle))<.5||result.confidence<.9){
       const reverse={...line,angle:line.angle+Math.PI},other=lineSurface(source,reverse,matrix);
       try{const alternative=await inferLine(other.canvas,ensureActive);if(alternative.confidence>result.confidence){releaseSurface(crop);crop=other.canvas;view=other;line=reverse;result=alternative;}else releaseSurface(other.canvas);}
       catch(error){releaseSurface(other.canvas);throw error;}
      }
      characters+=result.text.length;if(characters>MAX_CHARACTERS)throw failed();
      if(result.text){const geometry=recognizedGeometry(line,result,view,matrix,image.width,image.height);if(geometry.bounds.right>geometry.bounds.left&&geometry.bounds.bottom>geometry.bounds.top)words.push({text:result.text,confidence:result.confidence,...geometry,lineId:'scene-'+at});}
     }finally{releaseSurface(crop);}
     onProgress(20+Math.round(80*(at+1)/Math.max(1,proposals.lines.length)));
    }
    ensureActive();return words;
   }catch(error){words.length=0;throw failed();}
   finally{disposeOutputs(outputs);disposeTensor(input);releaseSurface(work);if(sourceOwned)releaseSurface(source);busy=false;}
  },
  async recoverPhoneTails(image,words,{onProgress=()=>{},deadline=performance.now()+30_000,acceptHead=()=>true,acceptCandidate,sourceCanvas}={}){
   if(closed||busy||!Number.isFinite(deadline)||typeof acceptHead!=='function'||typeof acceptCandidate!=='function'||!Array.isArray(words)||words.length>MAX_LINES)throw failed();validate(image);deadline=Math.min(deadline,performance.now()+30_000);
   const ensureActive=()=>{if(closed||performance.now()>=deadline)throw failed();};ensureActive();
   const heads=[];let characters=0;
   for(const word of words){
    if(!word||typeof word.text!=='string'||word.text.length>MAX_LINE_CHARACTERS)throw failed();characters+=word.text.length;if(characters>MAX_CHARACTERS)throw failed();
    const compact=word.text.replace(/[\s()[\]./\-\u2010\u2011\u2012\u2013\u2014]/gu,'');
    if(/^(?:06(?:[1-9]\d?)?|(?:\+36|0036)(?:[1-9]\d?)?)$/u.test(compact)&&acceptHead(word)===true){if(heads.length>=4)throw failed();heads.push(word);}ensureActive();
   }
   if(!heads.length)return [];
   busy=true;let source,sourceOwned=true;const tails=[];
   try{
    const prepared=prepareSource(image,sourceCanvas);source=prepared.canvas;sourceOwned=prepared.owned;
    for(let index=0;index<heads.length;index++){
     ensureActive();const head=heads[index],quad=head.layoutQuad??head.quad;
     if(!Array.isArray(quad)||quad.length!==4||quad.some(point=>!point||!Number.isFinite(point.x)||!Number.isFinite(point.y)||Math.abs(point.x)>8*MAX_EDGE||Math.abs(point.y)>8*MAX_EDGE)||typeof head.lineId!=='string'||head.lineId.length>96)throw failed();
     const ux=quad[1].x-quad[0].x,uy=quad[1].y-quad[0].y,vx=quad[3].x-quad[0].x,vy=quad[3].y-quad[0].y,width=Math.hypot(ux,uy),height=Math.hypot(vx,vy);
     if(width<1||height<1)throw failed();
     const matrix={a:ux,b:uy,c:vx,d:vy,e:(quad[0].x+quad[2].x)/2,f:(quad[0].y+quad[2].y)/2},span=7*height/width,offset=-.5+span/2-.25*height/width;let best=null;
     for(const step of [1,1.5,2]){
      ensureActive();const line={cx:offset,cy:step,width:span,baseWidth:0,height:1.2,angle:0},visible=sourceGeometry(line,matrix,image.width,image.height);let crop;
      if(visible.bounds.right<=visible.bounds.left||visible.bounds.bottom<=visible.bounds.top)continue;
      try{
       const view=lineSurface(source,line,matrix);crop=view.canvas;const result=await inferLine(crop,ensureActive);if(!result.text)continue;
       // Undetected pixels use conservative CTC span padding. The caller must
       // confirm a complete phone and retain every current-pass unit context.
       const geometry=recognizedGeometry(line,result,view,matrix,image.width,image.height),tail={text:result.text,confidence:result.confidence,...geometry,lineId:head.lineId+'-tail'};tail.layoutQuad=tail.quad;
       if(acceptCandidate({head,tail,words})===true&&(!best||tail.confidence>best.confidence))best=tail;ensureActive();
      }finally{releaseSurface(crop);}
     }
     if(best){characters+=best.text.length;if(characters>MAX_CHARACTERS)throw failed();tails.push(best);}onProgress(Math.round(100*(index+1)/heads.length));
    }
    ensureActive();return tails;
   }catch(error){tails.length=0;throw failed();}
   finally{if(sourceOwned)releaseSurface(source);busy=false;}
  },
  async release(){if(closed)return;closed=true;dictionary=null;await Promise.allSettled([detector?.release(),recognizer?.release()]);detector=recognizer=null;}
 };
}
