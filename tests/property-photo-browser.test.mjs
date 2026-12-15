/** Real File/IndexedDB/photo UI integration; HTTP fixtures leave R2 processing to backend tests. */
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mockMapTiles} from './map-browser-network.mjs';

const modulePath=process.env.PLAYWRIGHT_MODULE;
const playwrightUrl=modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href;
const {chromium}=await import(playwrightUrl);
const publicShell=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const viewports=[{name:'desktop',width:1280,height:900,touch:false},{name:'tablet',width:800,height:1100,touch:true},{name:'mobile',width:390,height:844,touch:true}];
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQr7f/DwADewHd7G6LTwAAAABJRU5ErkJggg==','base64');
const file=name=>({name,mimeType:'image/png',buffer:pixel});
const photoOrigin='https://photos.example.test';
const photoUrl=(id,variant='gallery.webp')=>`${photoOrigin}/property-photos/${id.replaceAll('-','')}/${variant}`;
const ownKey='property-'+'1'.repeat(64),publicKey='property-'+'a'.repeat(64);
const propertyId='30000000-0000-4000-8000-000000000001';
const city={id:'city:Debrecen',kind:'city',city:'Debrecen',label:'Debrecen'};
// Keep the raw drag session attached for the page lifetime; ordinary controls
// retain Playwright's standard tap/click actionability and native event delivery.
const touchSessions=new WeakMap();
async function touchSession(page){let session=touchSessions.get(page);if(!session){session=await page.context().newCDPSession(page);touchSessions.set(page,session);}return session;}
const point=(x,y)=>({x,y,id:1,radiusX:1,radiusY:1,force:1});
const interact=(viewport,locator)=>viewport.touch?locator.tap():locator.click();
const clone=value=>JSON.parse(JSON.stringify(value));
const propertyData=()=>({title:'Fényképes családi ház',type:'Ház',locationId:city.id,locationIds:[city.id],locations:[city],city:city.city,street:'OTTHONRA TEST',houseNumber:'12',price:50000000,area:90,lotArea:450,rooms:3,wholeRooms:3,halfRooms:0,condition:'Jó',images:[],photoCapacity:10,photoSlots:[],expiredPhotoCount:0,availablePhotoSlots:10,description:'Saját fényképekkel feltöltött ingatlan.'});
const draft=page=>page.evaluate(async()=> (await import('/onboarding.js')).loadDraft());
const photoNames=page=>page.locator('.property-photo-item .property-photo-caption>span').allTextContents();
async function photoCount(page,count){await page.waitForFunction(count=>document.querySelectorAll('.property-photo-item').length===count,count);}

function gate(){let release;const promise=new Promise(resolve=>{release=resolve;});return {promise,release,started:false};}
async function eventually(check,message,timeout=5000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await new Promise(resolve=>setTimeout(resolve,10));}assert.ok(await check(),message);}
const paidId=index=>`80000000-0000-4000-8000-${String(index).padStart(12,'0')}`;
function derivePhotoState(row){
 const slots=row.photoSlots||[],now=Date.now();for(const slot of slots)slot.expired=Date.parse(slot.expiresAt)<=now;
 const active=slots.filter(slot=>!slot.expired),paidUrls=new Set(slots.map(slot=>slot.url).filter(Boolean));
 row.photoCapacity=10+active.length;row.expiredPhotoCount=slots.filter(slot=>slot.expired&&slot.url&&row.images.includes(slot.url)).length;
 row.availablePhotoSlots=Math.max(0,10-row.images.filter(url=>!paidUrls.has(url)).length)+active.filter(slot=>!slot.url).length;return row;
}
function sixMonthsFromNow(){const date=new Date();date.setUTCMonth(date.getUTCMonth()+6);return date.toISOString();}
const storedOwnedPhotos=(page,ownerKey)=>page.evaluate(async({ownerKey,propertyId})=>{const value=await(await import('/property-photo-drafts.js')).loadPropertyPhotoDraft(`property:${ownerKey}:${propertyId}`,{ownerKey});return {revision:value.revision,photos:value.photos.map(({id,name})=>({id,name}))};},{ownerKey,propertyId});
async function dragFrame(page){return page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>{
 const box=element=>{if(!element)return null;const r=element.getBoundingClientRect(),s=getComputedStyle(element);return {x:r.x,y:r.y,width:r.width,height:r.height,opacity:s.opacity,shadow:s.boxShadow,position:s.position,pointerEvents:s.pointerEvents};},list=document.querySelector('.property-photo-list'),overlay=document.querySelector('.property-photo-drag-overlay'),placeholder=list.querySelector('.property-photo-placeholder'),r=list.getBoundingClientRect();
 resolve({overlay:box(overlay),liftedId:overlay?.querySelector('.property-photo-item')?.dataset.photoId,placeholder:box(placeholder),label:placeholder?.innerText,preview:[...list.children].filter(element=>element.matches('.property-photo-item,.property-photo-placeholder')).map(element=>element.dataset.photoId||'placeholder'),items:[...list.querySelectorAll('.property-photo-item')].map(element=>{const rect=element.getBoundingClientRect(),animation=element.getAnimations().find(animation=>animation.effect?.getKeyframes().some(frame=>frame.transform));return {id:element.dataset.photoId,x:rect.x,y:rect.y,layoutX:r.x+element.offsetLeft,layoutY:r.y+element.offsetTop,visible:rect.bottom>0&&rect.top<innerHeight&&rect.right>0&&rect.left<innerWidth,animating:animation?.playState==='running',transform:getComputedStyle(element).transform};})});
 })));}
async function dragPhoto(page,viewport,fromIndex,toIndex,{ownerKey,finish='drop',pickup='handle'}={}){
 await page.emulateMedia({reducedMotion:'no-preference'});
 const items=page.locator('.property-photo-list>.property-photo-item'),item=items.nth(fromIndex),handle=item.locator('[data-photo-drag]');await handle.evaluate(element=>element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}));await handle.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
 const source=await item.boundingBox(),from=await (pickup==='image'?item.locator('img'):handle).boundingBox(),to=await items.nth(toIndex).boundingBox();assert.ok(source&&from&&to,'Both drag endpoints are visible');
 const start={x:from.x+from.width/2,y:from.y+from.height/2},end={x:to.x+to.width/2,y:to.y+Math.min(to.height/2,30)},lift={x:start.x+8,y:start.y};
 const hits=await page.evaluate(({start,end,pickup})=>({source:!!document.elementFromPoint(start.x,start.y)?.closest(pickup==='image'?'.property-photo-item':'[data-photo-drag]'),target:Number(document.elementFromPoint(end.x,end.y)?.closest('.property-photo-item')?.dataset.photoIndex)}),{start,end,pickup});assert.ok(hits.source,'The drag starts on the actual photo or handle above fixed navigation');assert.equal(hits.target,toIndex,'The drag ends on the intended visible photo');
 const before=await storedOwnedPhotos(page,ownerKey),ids=before.photos.map(photo=>photo.id),expected=[...ids];expected.splice(toIndex,0,...expected.splice(fromIndex,1));const baseline=await dragFrame(page),samples=[];
 const cdp=viewport.touch?await touchSession(page):null,move=async position=>{if(cdp)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point(position.x,position.y)]});else await page.mouse.move(position.x,position.y);const frame=await dragFrame(page);samples.push(frame);return frame;};
 const follows=(frame,position)=>{assert.ok(frame.overlay,'The grabbed card visibly lifts into an overlay before release');assert.equal(frame.liftedId,ids[fromIndex],'The actual grabbed photo follows the pointer');assert.ok(Math.abs(frame.overlay.x-(source.x+position.x-start.x))<2&&Math.abs(frame.overlay.y-(source.y+position.y-start.y))<2,'The lifted photo retains its grip offset at each pointer position');assert.ok(Math.abs(frame.overlay.width-source.width)<2&&Math.abs(frame.overlay.height-source.height)<2,'Lifting preserves the photo dimensions');assert.equal(frame.overlay.position,'fixed');assert.equal(frame.overlay.pointerEvents,'none');};
 try{
  if(cdp)await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point(start.x,start.y)]});else{await page.mouse.move(start.x,start.y);await page.mouse.down();}
  const lifted=await move(lift);follows(lifted,lift);assert.ok(lifted.placeholder,'The source leaves a reserved grid hole');assert.ok(Math.abs(lifted.placeholder.x-source.x)<2&&Math.abs(lifted.placeholder.y-source.y)<2&&Math.abs(lifted.placeholder.height-source.height)<2,'The initial hole occupies the original source slot without collapsing the grid');assert.equal(lifted.preview[fromIndex],'placeholder');
  // Frame-paced touch input models a real drag. An unpaced sub-frame swipe can
  // leave Chromium's gesture recognizer suppressing the next native tap.
  for(let step=1;step<=12;step++){const position={x:lift.x+(end.x-lift.x)*step/12,y:lift.y+(end.y-lift.y)*step/12},frame=await move(position);if(step===6||step===12)follows(frame,position);}
  const preview=samples.at(-1),previewOrder=[...expected];previewOrder[toIndex]='placeholder';assert.deepEqual(preview.preview,previewOrder,'The reserved hole previews the exact insertion order before drop');assert.match(preview.label,new RegExp(`^${toIndex+1}\\. helyre kerül$`));assert.ok(Math.hypot(preview.placeholder.x-lifted.placeholder.x,preview.placeholder.y-lifted.placeholder.y)>10,'The insertion hole visibly moves to the destination');
  assert.ok(samples.some(frame=>frame.items.some(item=>{const original=baseline.items.find(before=>before.id===item.id);return item.visible&&item.animating&&item.transform!=='none'&&Math.hypot(item.x-item.layoutX,item.y-item.layoutY)>1&&Math.hypot(item.x-original.x,item.y-original.y)>1;})),'A visible sibling is rendered partway through its slide while the photo is held');assert.deepEqual(await storedOwnedPhotos(page,ownerKey),before,'Previewing never writes the new order to IndexedDB');
  if(finish==='drop'){await mkdir(resolve('.local/browser-tests/screenshots'),{recursive:true});await page.screenshot({path:resolve('.local/browser-tests/screenshots',`property-photos-drag-preview-${viewport.name}.png`)});}
  if(finish==='escape')await page.keyboard.press('Escape');
  // Retain a final stationary animation frame before ending native touch input.
  await page.evaluate(()=>new Promise(requestAnimationFrame));
  if(cdp)await cdp.send('Input.dispatchTouchEvent',{type:finish==='cancel'?'touchCancel':'touchEnd',touchPoints:[]});else await page.mouse.up();
  await page.waitForFunction(()=>!document.querySelector('.property-photo-drag-overlay,.property-photo-placeholder,.is-photo-sorting,.property-photo-item.is-dragging')&&[...document.querySelectorAll('.property-photo-list>.property-photo-item')].every(element=>!element.getAnimations().length&&getComputedStyle(element).transform==='none'));
  if(finish==='drop'){await page.waitForFunction(ids=>[...document.querySelectorAll('.property-photo-list>.property-photo-item')].map(element=>element.dataset.photoId).join()===ids.join(),expected);const saved=await storedOwnedPhotos(page,ownerKey);assert.deepEqual(saved.photos.map(photo=>photo.id),expected,'Dropping durably saves the previewed photo order');assert.equal(saved.revision,before.revision+1,'One drop performs one durable order mutation');}
  else{assert.deepEqual(await storedOwnedPhotos(page,ownerKey),before,'Cancelling preserves the saved order and revision');assert.deepEqual(await items.evaluateAll(elements=>elements.map(element=>element.dataset.photoId)),ids,'Cancelling restores every original grid position');}
 }finally{await page.emulateMedia({reducedMotion:'reduce'});}
}
async function fixture(browser,viewport,{authenticated=false,owned=false,expired=false,discoveryRole=null}={}){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});await mockMapTiles(context);
 const server={user:{id:'10000000-0000-4000-8000-000000000001',email:'property-photos@example.test',firstName:'Anna',lastName:'Teszt',name:'Teszt Anna',accountType:'private',phone:'+36305550148'},credits:50,rows:new Map(),assets:new Map(),uploadRequests:[],creates:[],updates:[],charges:[],auth:[],active:null,failUpload:0,failProperty:0,uploadGate:null,renewals:[],renewalReceipts:new Map(),slotSequence:0,searches:[],feedItems:[],notifications:[],notificationVisited:false,notificationOpens:0,activations:[],unhandled:[],errors:[]};
 if(owned){server.rows.set(propertyId,{...propertyData(),id:propertyId,ownerId:server.user.id,publicListingKey:ownKey,archived:false,addressDetails:{street:'OTTHONRA TEST',houseNumber:'12',postalCode:'4024'}});server.active={kind:'property',id:propertyId};}
 if(expired){const row=server.rows.get(propertyId);assert.ok(row);row.images=Array.from({length:11},(_,i)=>photoUrl(String(i+101).padStart(32,'0')));row.photoSlots=[{id:paidId(++server.slotSequence),url:row.images[10],expiresAt:new Date(Date.now()-86400000).toISOString(),expired:true,isFree:false}];derivePhotoState(row);server.notifications=[{id:'70000000-0000-4000-8000-000000000001',kind:'photo_expired',text:'Lejártak az ingatlanod fizetett képei.',target:{page:'photos',entityKind:'property',entityId:propertyId,propertyId,searchRequestId:null,matchId:null},createdAt:new Date().toISOString(),readAt:null,amount:0}];}
 if(discoveryRole){
  const search={id:'20000000-0000-4000-8000-000000000001',publicListingKey:'search-'+'b'.repeat(64),ownerId:discoveryRole==='search'?server.user.id:'10000000-0000-4000-8000-000000000002',title:'Kényelmes otthont keresek Debrecenben',type:'Ház',locationIds:[city.id],locations:[city],city:city.city,maxPrice:90000000,minArea:40,minRooms:1,description:'Világos, kényelmes otthont keresek.',ownerFirstName:'Péter',ownerAccountType:'private',searchSpecificity:65,archived:false};
  const property=discoveryRole==='property'?server.rows.get(propertyId):{...propertyData(),id:propertyId,publicListingKey:publicKey,ownerId:'10000000-0000-4000-8000-000000000003',ownerFirstName:'Péter',ownerAccountType:'private',images:[photoUrl('9'.repeat(32))]};
  if(discoveryRole==='search'){server.searches=[search];server.active={kind:'search',id:search.id};}
  server.feedItems=[{property,searchRequest:search,propertyId:property.id,searchRequestId:search.id,compatibilityScore:100,isExact:true,compatible:true,likedYou:true,searchSpecificity:65,matchDetails:[],reasons:[]}];
 }
 if(authenticated)await context.addInitScript(origin=>localStorage.setItem('otthonra.api',JSON.stringify({baseUrl:origin,token:'photo-browser-session'})),origin);
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 await context.route('https://get.geojs.io/**',route=>route.fulfill({status:200,contentType:'application/json',body:'{"country_code":"XX"}'}));
 await context.route(`${photoOrigin}/**`,route=>route.fulfill({status:200,contentType:'image/png',body:pixel}));
 await context.route(`${origin}/ingatlan/**`,route=>route.fulfill({contentType:'text/html; charset=utf-8',body:publicShell}));
 await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({status:200,contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
 const creations=new Map();
 await context.route(`${origin}/api/**`,async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname.slice(4),method=request.method(),json=(data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  if(path==='/public/landing')return json({properties:[],searches:[],regions:[],region:null,scope:'national'});
  if(path==='/auth/register'||path==='/auth/login'){const body=request.postDataJSON();server.auth.push({path,body});assert.equal(body.email,server.user.email);return json({accessToken:'photo-browser-session',user:server.user});}
  if(path==='/me')return json({...server.user,credits:server.credits,unreadNotificationCount:server.notifications.filter(value=>!value.readAt).length,newNotificationCount:server.notificationVisited?0:server.notifications.length,profileActivity:[]});
  if(path==='/me/entities')return json({properties:[...server.rows.values()].map(derivePhotoState),searchRequests:server.searches,active:server.active,decisions:[],reportedOwnerIds:[],reportedEntities:[]});
  if(path==='/matches'||path==='/credits/ledger')return json({items:[]});
  if(path==='/feedback/pending')return json({feedbackPrompt:null});
  if(path==='/test/feedback-scenario')return json({available:false});
  if(path==='/feed')return json({active:server.active,items:server.feedItems,stage:server.feedItems.length?'exact':'empty',hasApproximate:false});
  if(path==='/impressions'&&method==='POST')return json({recorded:true});
  if(path==='/locations')return json({items:[city]});if(path==='/streets')return json({items:[]});
  if(path==='/me/active'&&method==='PUT'){server.active=request.postDataJSON();server.activations.push(clone(server.active));return json(server.active);}
  if(path==='/notifications')return json({items:clone(server.notifications),total:server.notifications.length,unreadCount:server.notifications.filter(value=>!value.readAt).length,newCount:server.notificationVisited?0:server.notifications.length,visitThrough:new Date().toISOString(),visitedAt:server.notificationVisited?new Date().toISOString():null,offset:0,limit:50,hasMore:false});
  if(path==='/notifications/visit'&&method==='POST'){server.notificationVisited=true;return json({newCount:0,visitedAt:request.postDataJSON().through});}
  if(/^\/notifications\/[^/]+\/context$/.test(path)){const item=server.notifications[0];server.notificationOpens++;return json({notification:clone(item),available:true,target:clone(item.target),canActivate:false,item:null});}
  if(/^\/notifications\/[^/]+\/read$/.test(path)&&method==='PUT'){const item=server.notifications[0];item.readAt??=new Date().toISOString();return json({...clone(item),unreadCount:0,newCount:0});}
  if(path==='/property-photos'&&method==='POST'){
   assert.match(request.headers().authorization||'',/^Bearer /,'Files upload only after authentication');
   const multipart=request.postDataBuffer().toString('latin1'),id=multipart.match(/name="requestId"\r\n\r\n([a-f0-9-]{36})/i)?.[1],name=multipart.match(/name="file"; filename="([^"]+)"/)?.[1];assert.ok(id&&name,'The file and stable UUID use multipart form data');
   server.uploadRequests.push({id,name});if(server.uploadGate){const pending=server.uploadGate;pending.started=true;await pending.promise;}let asset=server.assets.get(id);if(asset)assert.equal(asset.name,name,'A retried file keeps its original upload identity');
   else{asset={id,name,url:photoUrl(id),thumbnailUrl:photoUrl(id,'thumb.webp'),previewUrl:photoUrl(id,'preview.jpg'),width:1,height:1};server.assets.set(id,asset);}
   if(server.failUpload-->0)return json({message:'A képfeltöltés válasza megszakadt.'},503);return json(asset);
  }
  const renewal=path.match(/^\/properties\/([^/]+)\/photo-slots\/([^/]+)\/renew$/);
  if(renewal&&method==='POST'){
   const body=request.postDataJSON();assert.match(body.requestId,/^[a-f0-9-]{36}$/);server.renewals.push({propertyId:renewal[1],slotId:renewal[2],body});
   const previous=server.renewalReceipts.get(body.requestId);if(previous)return json(previous);
   const row=server.rows.get(renewal[1]),slot=row?.photoSlots?.find(value=>value.id===renewal[2]);assert.ok(slot&&slot.expired&&slot.url);
   if(server.credits<1)return json({message:'Nincs elegendő kredited a fénykép újravásárlásához.'},402);
   server.credits--;server.charges.push(1);slot.expiresAt=sixMonthsFromNow();slot.expired=false;derivePhotoState(row);const receipt={property:clone(row),credits:server.credits,charged:1,slot:clone(slot)};server.renewalReceipts.set(body.requestId,receipt);return json(receipt);
  }
  const update=path.match(/^\/properties\/([^/]+)$/);
  if(path==='/properties'&&method==='POST'||update&&method==='PUT'){
   const body=request.postDataJSON(),previous=update?server.rows.get(update[1]):null;assert.ok(!update||previous);assert.ok(body.images.every(image=>previous?.images.includes(image)||[...server.assets.values()].some(asset=>asset.url===image)),'Saving attaches only uploaded owned assets or existing owned images');
   const desired=body.photoCapacity??previous?.photoCapacity??Math.max(10,body.images.length);assert.ok(desired>=10&&desired<=110&&body.images.length<=110);
   const applyPhotos=(entity,old)=>{
    const slots=clone(old?.photoSlots||[]),active=slots.filter(slot=>!slot.expired),cost=Math.max(0,desired-(10+active.length));assert.equal(body.photoPurchaseCredits,cost,'The save carries only the exact explicitly approved photo charge');assert.ok(server.credits>=cost);server.credits-=cost;if(cost)server.charges.push(cost);
    for(const slot of slots)if(slot.url&&!body.images.includes(slot.url))slot.url=null;
    for(let i=0;i<cost;i++)slots.push({id:paidId(++server.slotSequence),url:null,expiresAt:sixMonthsFromNow(),expired:false,isFree:false});
    const bound=new Set(slots.map(slot=>slot.url).filter(Boolean)),unbound=body.images.filter(image=>!bound.has(image));
    for(const url of unbound.slice(10)){const slot=slots.find(value=>!value.expired&&!value.url);assert.ok(slot,'Every extra image uses a purchased live slot');slot.url=url;}
    entity.photoSlots=slots.filter(slot=>!slot.expired||slot.url);return derivePhotoState(entity);
   };
   if(update){server.updates.push(clone(body));const row=applyPhotos({...previous,...body,addressDetails:{street:body.street,houseNumber:body.houseNumber,postalCode:body.postalCode||''}},previous);server.rows.set(row.id,row);return json(row);}
   assert.match(body.creationRequestId,/^[a-f0-9-]{36}$/);server.creates.push(clone(body));let row=creations.get(body.creationRequestId);if(row)assert.deepEqual(body,row.request,'An uncertain property response must replay its exact frozen payload');
   else{row={request:clone(body),entity:applyPhotos({...body,id:propertyId,ownerId:server.user.id,publicListingKey:ownKey,archived:false,addressDetails:{street:body.street,houseNumber:body.houseNumber,postalCode:body.postalCode||''}},null)};delete row.entity.creationRequestId;creations.set(body.creationRequestId,row);server.rows.set(propertyId,row.entity);}
   if(server.failProperty-->0)return json({message:'Az ingatlan mentésének válasza megszakadt.'},503);return json(row.entity,201);
  }
  const listing=path.match(/^\/public\/listings\/property\/([^/]+)$/);
  if(listing){const own=listing[1]===ownKey,row=server.rows.get(propertyId),expiredUrls=new Set((row?.photoSlots||[]).filter(slot=>slot.expired).map(slot=>slot.url)),images=own?row?.images.filter(image=>!expiredUrls.has(image)):Array.from({length:7},(_,i)=>photoUrl(String(i+1).padStart(32,'0'))),details={...propertyData(),images,ownerFirstName:own?'Anna':'Péter',ownerAccountType:'private'};delete details.photoCapacity;delete details.photoSlots;delete details.expiredPhotoCount;delete details.availablePhotoSlots;return json({kind:'property',key:listing[1],sourceKey:listing[1],title:details.title,listing:details,prefill:{type:'Ház',locationIds:[city.id],locations:[city],price:50000000,area:90,rooms:3}});}
  if(/^\/listings\/property\/[^/]+\/connection$/.test(path))return json({connected:false});
  if(/^\/listings\/property\/[^/]+\/context$/.test(path))return json({available:false,active:null,canDecide:false,unavailableReason:'own_listing'});
  server.unhandled.push(method+' '+path);return json({message:'Unexpected property-photo browser fixture route'},404);
 });
 const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',error=>server.errors.push(error.message));return{context,page,server};
}
async function inspect(t,viewport,name,run){try{await run();assert.deepEqual(t.server.unhandled,[]);assert.deepEqual(t.server.errors,[]);}catch(error){await mkdir(resolve('.local/browser-tests/screenshots'),{recursive:true});await t.page.screenshot({path:resolve('.local/browser-tests/screenshots',`property-photos-${name}-${viewport.name}.png`),fullPage:true}).catch(()=>{});throw error;}finally{t.server.uploadGate?.release();t.server.uploadGate=null;const touch=touchSessions.get(t.page);if(touch){touchSessions.delete(t.page);await touch.detach().catch(()=>{});}await t.context.close();}}
async function openOwnedEditor(page,viewport){await page.goto(origin+'/#properties',{waitUntil:'domcontentloaded'});await interact(viewport,page.locator(`[data-action="edit"][data-id="${propertyId}"]`));await page.locator('#onboarding-page #entity-form[data-editing="true"]').waitFor();await interact(viewport,page.locator('#editor-step-button-5'));await page.locator('[data-photo-files]').waitFor();}
async function save(page,viewport){await interact(viewport,page.locator('#editor-save-top'));}
async function consentRequired(page){await page.waitForFunction(()=>[document.getElementById('editor-save-status'),document.querySelector('.property-photo-status')].some(element=>/jóvá/i.test(element?.textContent||'')));}

async function verifyGallery(browser,viewport){
 const t=await fixture(browser,viewport),{page,server}=t;
 await inspect(t,viewport,'gallery',async()=>{
  await page.goto(origin+'/ingatlan/'+publicKey,{waitUntil:'domcontentloaded'});const collage=page.locator('#public-listing .property-photo-collage');await collage.waitFor();assert.equal(await collage.locator('.property-photo-tile').count(),5);assert.equal(await collage.locator('.property-photo-more').innerText(),'+2');assert.equal(await page.locator('[data-action="photo"],[data-action="photo-index"]').count(),0,'Inline arrows and dots are replaced by the collage');
  const clicked=collage.locator('[data-photo-index="2"]');await interact(viewport,clicked);const gallery=page.locator('dialog.property-photo-lightbox');await gallery.waitFor();assert.equal(await gallery.locator('.property-photo-lightbox-status').innerText(),'3 / 7');assert.ok((await gallery.locator('.property-photo-lightbox-canvas img').getAttribute('src')).endsWith('/00000000000000000000000000000003/gallery.webp'));await page.keyboard.press('ArrowRight');assert.equal(await gallery.locator('.property-photo-lightbox-status').innerText(),'4 / 7');await page.keyboard.press('Escape');await gallery.waitFor({state:'detached'});assert.equal(await clicked.evaluate(element=>element===document.activeElement),true);
  await interact(viewport,collage.locator('[data-photo-index="4"]'));await gallery.waitFor();assert.equal(await gallery.locator('.property-photo-lightbox-status').innerText(),'5 / 7','The +N tile opens the image actually clicked');await interact(viewport,gallery.locator('.property-photo-lightbox-next'));assert.equal(await gallery.locator('.property-photo-lightbox-status').innerText(),'6 / 7');await interact(viewport,gallery.locator('.property-photo-lightbox-close'));await gallery.waitFor({state:'detached'});assert.equal(server.uploadRequests.length+server.creates.length+server.updates.length,0);
 });console.log(`Property photo gallery ${viewport.name}: bounded collage, +N, clicked index, keyboard/button navigation and focus return passed.`);
}

async function verifyOwnedCapacity(browser,viewport){
 const t=await fixture(browser,viewport,{authenticated:true,owned:true}),{page,server}=t;
 await inspect(t,viewport,'capacity',async()=>{
  await openOwnedEditor(page,viewport);assert.equal(await page.locator('#property-images').isVisible(),false,'URL entry is not exposed as the photo UI');
  const freeNames=Array.from({length:10},(_,i)=>`kep-${String(i+1).padStart(2,'0')}.png`);
  assert.match(await page.locator('[data-photo-select]').innerText(),/10\s*db kép feltöltése/);assert.match(await page.locator('.property-photo-editor').innerText(),/Ingyenes fényképek hozzáadása/);
  await page.locator('[data-photo-files]').setInputFiles([...freeNames,'tul-sok-ingyenes.png'].map(file));await page.locator('.property-photo-status[role="alert"]').waitFor();await photoCount(page,0);assert.equal(server.uploadRequests.length,0,'The free picker never silently turns an oversized selection into a paid purchase');
  await page.locator('[data-photo-files]').setInputFiles(freeNames.map(file));await photoCount(page,10);assert.deepEqual(await photoNames(page),freeNames);assert.equal(await page.locator('[data-photo-remove]').first().evaluate(element=>getComputedStyle(element).touchAction),'manipulation','Photo action buttons disable browser double-tap gesture interception');assert.equal(await page.locator('[data-photo-drag]').first().evaluate(element=>getComputedStyle(element).touchAction),'none','The reorder handle retains direct pointer/touch dragging');
  await dragPhoto(page,viewport,2,1,{ownerKey:server.user.id,finish:'escape',pickup:viewport.touch?'handle':'image'});if(viewport.touch)await dragPhoto(page,viewport,2,1,{ownerKey:server.user.id,finish:'cancel'});
  await dragPhoto(page,viewport,2,1,{ownerKey:server.user.id});await page.waitForFunction(()=>document.querySelectorAll('.property-photo-caption>span')[1]?.textContent==='kep-03.png');
  const freeOrder=['kep-01.png','kep-03.png','kep-02.png',...freeNames.slice(3)];assert.deepEqual(await photoNames(page),freeOrder);
  await page.locator('[data-photo-paid-files]').setInputFiles([file('fizetett-11.png'),file('fizetett-12.png')]);await photoCount(page,12);
  assert.match(await page.locator('.property-photo-cost').innerText(),/2 kredit/);assert.match(await page.locator('.property-photo-cost').innerText(),/500\s*Ft/);
  for(const name of ['fizetett-11.png','fizetett-12.png']){const item=page.locator('.property-photo-item').filter({hasText:name});assert.match(await item.innerText(),/1 kredit/);assert.match(await item.innerText(),/250\s*Ft/);assert.equal(await item.locator('[data-photo-remove]').innerText(),'','Removal is a trash icon, not a wide text button');}
  await page.locator('[data-photo-paid-files]').setInputFiles(Array.from({length:101},(_,i)=>file(`limit-${i}.png`)));await page.locator('.property-photo-status[role="alert"]').waitFor();await photoCount(page,12);assert.equal(server.uploadRequests.length,0,'The paid picker enforces the hundred-paid-photo cap before uploads');
  await page.evaluate(()=>{
   window.__photoGestureTrace=[];
   for(const type of ['pointerdown','pointerup','touchstart','touchend','mousedown','mouseup','click'])document.addEventListener(type,event=>{
    const touch=event.changedTouches?.[0],x=event.clientX??touch?.clientX,y=event.clientY??touch?.clientY,button=event.target.closest?.('button'),hit=Number.isFinite(x)&&Number.isFinite(y)?document.elementFromPoint(x,y):null;
    window.__photoGestureTrace.push({type,trusted:event.isTrusted,target:event.target.localName,button:button?.dataset.photoId,connected:!!button?.isConnected,hitSameButton:!!button&&hit?.closest?.('button')===button,x,y,scrollY,defaultPrevented:event.defaultPrevented});if(window.__photoGestureTrace.length>16)window.__photoGestureTrace.shift();
   },{capture:true});
  });
  await interact(viewport,page.locator('.property-photo-item').filter({hasText:'fizetett-12.png'}).locator('[data-photo-remove]'));try{await photoCount(page,11);}catch(error){console.error('Photo removal event trace '+viewport.name+': '+JSON.stringify(await page.evaluate(()=>({events:window.__photoGestureTrace,status:document.querySelector('.property-photo-status')?.textContent,names:[...document.querySelectorAll('.property-photo-caption>span')].map(element=>element.textContent),focus:document.activeElement?.tagName}))));throw error;}assert.match(await page.locator('.property-photo-cost').innerText(),/1 kredit/);assert.match(await page.locator('.property-photo-cost').innerText(),/250\s*Ft/);
  await page.locator('[data-photo-paid-files]').setInputFiles(file('csere-12.png'));await photoCount(page,12);const ordered=[...freeOrder,'fizetett-11.png','csere-12.png'];assert.deepEqual(await photoNames(page),ordered);
  assert.equal(await page.locator('[data-photo-consent]').isChecked(),false);await save(page,viewport);await consentRequired(page);assert.equal(server.uploadRequests.length,0);assert.equal(server.updates.length,0);assert.equal(server.credits,50);
  await page.locator('[data-photo-consent]').check();const held=gate();server.uploadGate=held;await save(page,viewport);await eventually(()=>held.started,'The first real upload reaches the fixture');const progress=page.locator('[data-photo-progress]').first();await progress.waitFor({state:'visible'});assert.equal(await progress.getAttribute('role'),'progressbar');assert.match(await page.locator('.property-photo-editor').innerText(),/12/);assert.equal(server.updates.length,0,'A pending upload keeps the save progress visible and does not complete the property prematurely');server.uploadGate=null;held.release();
  await page.locator('#entity-form').waitFor({state:'detached'});assert.equal(server.updates.length,1);assert.equal(server.rows.get(propertyId).photoCapacity,12);assert.equal(server.rows.get(propertyId).photoSlots.length,2);assert.equal(server.credits,48);await page.waitForFunction(()=>document.getElementById('workspace-credit-amount')?.textContent==='48');assert.deepEqual(server.charges,[2]);assert.deepEqual(server.uploadRequests.map(item=>item.name),ordered);assert.equal(server.assets.size,12);const firstImages=ordered.map(name=>[...server.assets.values()].find(asset=>asset.name===name).url);assert.deepEqual(server.rows.get(propertyId).images,firstImages,'Main photo and remaining image order persist exactly');
  await openOwnedEditor(page,viewport);await photoCount(page,12);await interact(viewport,page.locator('.property-photo-item').last().locator('[data-photo-remove]'));await photoCount(page,11);assert.match(await page.locator('[data-photo-select]').innerText(),/1\s*db kép feltöltése/);await page.locator('[data-photo-files]').setInputFiles(file('uj-csere.png'));await photoCount(page,12);assert.equal(await page.locator('[data-photo-consent]').count(),0,'An existing active paid slot can be reused without paying for a second six-month period');
  await save(page,viewport);await page.locator('#entity-form').waitFor({state:'detached'});assert.equal(server.rows.get(propertyId).photoCapacity,12);assert.equal(server.rows.get(propertyId).photoSlots.length,2);assert.deepEqual(server.rows.get(propertyId).images,[...firstImages.slice(0,-1),[...server.assets.values()].find(asset=>asset.name==='uj-csere.png').url]);assert.equal(server.uploadRequests.length,13);assert.equal(server.credits,48);assert.deepEqual(server.charges,[2]);assert.equal(server.creates.length,0);
 });console.log(`Property photo capacity ${viewport.name}: separate free/paid limits, touch/pointer drag, exact per-image fees, unpaid removal, visible upload progress and active-slot reuse passed.`);
}

async function verifyExpiredRenewal(browser,viewport){
 const t=await fixture(browser,viewport,{authenticated:true,owned:true,expired:true}),{page,server}=t;
 await inspect(t,viewport,'expired-renewal',async()=>{
  server.credits=0;await page.goto(origin+'/#properties',{waitUntil:'domcontentloaded'});await interact(viewport,page.getByRole('button',{name:'Lejárt képek',exact:true}));await page.locator('#onboarding-page #entity-form[data-editing="true"]').waitFor();const expired=page.locator('.property-photo-item.is-expired');await expired.waitFor();assert.equal(await expired.count(),1);assert.match(await expired.locator('img').evaluate(element=>getComputedStyle(element).filter),/grayscale\(1\)/);await photoCount(page,11);await page.goto(origin+'/#properties',{waitUntil:'domcontentloaded'});await interact(viewport,page.locator('#notifications-top-button'));await page.locator('#notification-popup-list [data-action="notification-open"]').waitFor();await interact(viewport,page.locator('#notification-popup-list [data-action="notification-open"]').first());await page.locator('#onboarding-page #entity-form[data-editing="true"]').waitFor();await expired.waitFor();assert.equal(server.notificationOpens,1);assert.deepEqual(server.activations,[],'A photo-expiry notification opens its editor without changing the active profile');assert.equal(await page.locator('#notification-popup-list').count(),0,'The notification popup releases the editor when navigating to expired photos');const renew=expired.locator('[data-photo-renew]');assert.equal(await renew.count(),1);
  await interact(viewport,renew);const popup=page.locator('.modal');await popup.waitFor();assert.match(await popup.innerText(),/Kreditekre van szükséged/);assert.match(await popup.innerText(),/1 kredit szükséges/);assert.equal(await popup.locator('.packages .package').count(),3,'Expired photo renewal reuses the ordinary three-choice credit top-up popup');assert.equal(server.rows.get(propertyId).expiredPhotoCount,1);assert.equal(server.credits,0);assert.deepEqual(server.charges,[]);await interact(viewport,popup.locator('[data-action="close"]').last());await popup.waitFor({state:'detached'});
  server.credits=2;await interact(viewport,page.locator('.property-photo-item.is-expired [data-photo-renew]'));await page.locator('.property-photo-item.is-expired').waitFor({state:'detached'});assert.equal(server.renewals.length,2);assert.equal(server.rows.get(propertyId).expiredPhotoCount,0);assert.equal(server.rows.get(propertyId).photoCapacity,11);assert.equal(server.credits,1);assert.deepEqual(server.charges,[1]);assert.ok(Date.parse(server.rows.get(propertyId).photoSlots[0].expiresAt)>Date.now()+175*86400000);await photoCount(page,11);
 });console.log(`Expired photos ${viewport.name}: owner warning opens the image step, expired images stay visible to their owner, insufficient-credit choices and one-credit six-month renewal passed.`);
}

async function verifyDiscoveryHeader(browser,viewport){
 for(const role of ['property','search']){
  const t=await fixture(browser,viewport,{authenticated:true,owned:role==='property',discoveryRole:role}),{page}=t;
  await inspect(t,viewport,`discovery-header-${role}`,async()=>{
   await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});const hero=page.locator('#candidate .discovery-hero-top');await hero.waitFor();await hero.locator('.discovery-incoming-interest').filter({hasText:'Fel szeretné venni veled a kapcsolatot'}).waitFor();
   const layout=await hero.evaluate(element=>{const box=selector=>{const item=element.querySelector(selector),r=item.getBoundingClientRect(),s=getComputedStyle(item);return {top:r.top,left:r.left,right:r.right,size:s.fontSize,family:s.fontFamily,weight:s.fontWeight,background:s.backgroundColor};};return {metrics:box('.discovery-metrics'),banner:box('.discovery-incoming-interest'),owner:box('.discovery-owner'),score:box('.discovery-match-score>span'),focus:element.querySelector('.focus-info')?box('.focus-info>span'):null,width:innerWidth,scrollWidth:document.documentElement.scrollWidth};});
   assert.ok(Math.max(layout.metrics.top,layout.banner.top,layout.owner.top)-Math.min(layout.metrics.top,layout.banner.top,layout.owner.top)<=1,'Score, request banner and owner remain in the same first grid row');assert.ok(layout.metrics.right<=layout.banner.left+1&&layout.banner.right<=layout.owner.left+1,'The three first-row areas have reserved space and do not overlap');assert.ok(layout.scrollWidth<=layout.width+1,'The first-row labels never create horizontal viewport overflow');assert.deepEqual([layout.score.size,layout.score.family,layout.score.weight],[layout.banner.size,layout.banner.family,layout.banner.weight]);if(layout.focus)assert.deepEqual([layout.focus.size,layout.focus.family,layout.focus.weight],[layout.banner.size,layout.banner.family,layout.banner.weight]);const rgb=layout.banner.background.match(/\d+/g).map(Number);assert.ok(rgb[0]>rgb[1]+35&&rgb[0]>rgb[2]+35,'Incoming interest is highlighted with a red background');
  });
 }
 console.log(`Discovery headers ${viewport.name}: both roles keep score, red incoming-interest banner and owner in the first row with matching label typography.`);
}

async function verifyAnonymousRecovery(browser,viewport){
 const t=await fixture(browser,viewport),{page,server}=t;
 await inspect(t,viewport,'anonymous-recovery',async()=>{
  await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});await page.locator('#landing-search-form').waitFor();const scope=await page.evaluate(async data=>{const drafts=await import('/onboarding.js'),places=await import('/locations.js');const value=drafts.updateDraft(drafts.createDraft('property',{...data,price:50},{editor:{locations:[places.getLocation('city:Debrecen')],titleGenerated:false,completedSteps:[0,1,2,3,4]}}),{step:5});drafts.saveDraft(value);return value.id;},propertyData());await page.goto(origin+'/#onboarding',{waitUntil:'domcontentloaded'});await page.locator('[data-photo-files]').waitFor();const names=Array.from({length:10},(_,i)=>`ingyenes-${i+1}.png`);await page.locator('[data-photo-files]').setInputFiles(names.map(file));await photoCount(page,10);await page.locator('[data-photo-paid-files]').setInputFiles([file('fizetett-11.png'),file('fizetett-12.png')]);await photoCount(page,12);await page.locator('[data-photo-consent]').check();const receipt=(await draft(page)).creationRequestId;
  assert.equal(server.uploadRequests.length,0);assert.equal((await draft(page)).data.images.length,0);assert.doesNotMatch(await page.evaluate(()=>localStorage.getItem('otthonra.onboarding.v1')),/blob:|data:image|base64/);const local=await page.evaluate(async scope=>{const saved=await(await import('/property-photo-drafts.js')).loadPropertyPhotoDraft(scope);return saved.photos.map(photo=>({id:photo.id,name:photo.name,isBlob:photo.file instanceof Blob}));},scope);assert.ok(local.every(photo=>photo.isBlob));
  await page.reload({waitUntil:'domcontentloaded'});await photoCount(page,12);assert.deepEqual(await photoNames(page),[...names,'fizetett-11.png','fizetett-12.png']);assert.equal(await page.locator('[data-photo-consent]').isChecked(),true);await save(page,viewport);await page.locator('#hosted-auth-form').waitFor();assert.equal(server.uploadRequests.length,0,'Anonymous files remain local until authentication');await page.reload({waitUntil:'domcontentloaded'});await page.locator('#hosted-auth-form').waitFor();
  server.failUpload=1;server.failProperty=1;const held=gate();server.uploadGate=held;await page.locator('#f-name').fill('Anna');await page.locator('#f-lastName').fill('Teszt');await page.locator('#f-phone').fill('+36 30 555 0148');await page.locator('#f-email').fill(server.user.email);await page.locator('#f-password').fill('PropertyPhotos2026!');await interact(viewport,page.locator('#hosted-auth-form button[type="submit"]'));await eventually(()=>held.started,'Post-registration upload reaches the backend before property creation');const progress=page.locator('[data-photo-upload-progress]');await progress.waitFor({state:'visible'});assert.match(await progress.innerText(),/12/);assert.equal(server.creates.length,0);server.uploadGate=null;held.release();await page.locator('#onboarding-save-error').filter({hasText:'képfeltöltés'}).waitFor();assert.equal(server.assets.size,1);assert.equal(server.creates.length,0);await interact(viewport,page.locator('[data-action="onboarding-save-retry"]'));await page.locator('#onboarding-save-error').filter({hasText:'ingatlan mentésének'}).waitFor();const frozen=await draft(page);assert.equal(frozen.phase,'saving');assert.equal(frozen.creationRequestId,receipt);assert.equal(frozen.completedData.images.length,12);assert.equal(server.rows.size,1);assert.equal(server.assets.size,12);assert.equal(server.uploadRequests.length,13);assert.equal(server.uploadRequests[0].id,server.uploadRequests[1].id);assert.deepEqual([...new Set(server.uploadRequests.map(item=>item.id))],local.map(photo=>photo.id));
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('[data-action="discover-property"]').waitFor();assert.equal(server.creates.length,2);assert.deepEqual(server.creates[0],server.creates[1]);assert.equal(server.creates[0].creationRequestId,receipt);assert.equal(server.uploadRequests.length,13,'Property replay never reuploads acknowledged photo assets');assert.equal(server.rows.size,1);assert.equal(server.auth.length,1);assert.equal(await draft(page),null);assert.equal(await page.evaluate(async({scope,ownerKey})=> (await(await import('/property-photo-drafts.js')).loadPropertyPhotoDraft(scope,{ownerKey}))===null,{scope,ownerKey:server.user.id}),true,'Only confirmed property completion clears its IndexedDB files');assert.equal(server.active,null);assert.equal(server.credits,48);assert.deepEqual(server.charges,[2]);
 });console.log(`Anonymous property photos ${viewport.name}: real IndexedDB files survive wizard/auth reloads, stable upload/property receipts reconcile lost responses and clear only after acknowledgement.`);
}

const browser=await chromium.launch({headless:true});let failures=0;
try{for(const viewport of viewports)for(const verify of [verifyGallery,verifyOwnedCapacity,verifyExpiredRenewal,verifyAnonymousRecovery,verifyDiscoveryHeader])try{await verify(browser,viewport);}catch(error){failures++;console.error(`${verify.name} ${viewport.name}: ${error.stack||error}`);}}finally{await browser.close();}
if(failures)process.exitCode=1;
