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
const interact=(viewport,locator)=>viewport.touch?locator.tap():locator.click();
const clone=value=>JSON.parse(JSON.stringify(value));
const propertyData=()=>({title:'Fényképes családi ház',type:'Ház',locationId:city.id,locationIds:[city.id],locations:[city],city:city.city,street:'OTTHONRA TEST',houseNumber:'12',price:50000000,area:90,lotArea:450,rooms:3,wholeRooms:3,halfRooms:0,condition:'Jó',images:[],photoCapacity:10,description:'Saját fényképekkel feltöltött ingatlan.'});
const draft=page=>page.evaluate(async()=> (await import('/onboarding.js')).loadDraft());
const photoNames=page=>page.locator('.property-photo-item .property-photo-caption>span').allTextContents();
async function photoCount(page,count){await page.waitForFunction(count=>document.querySelectorAll('.property-photo-item').length===count,count);}

async function fixture(browser,viewport,{authenticated=false,owned=false}={}){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});await mockMapTiles(context);
 const server={user:{id:'10000000-0000-4000-8000-000000000001',email:'property-photos@example.test',firstName:'Anna',lastName:'Teszt',name:'Teszt Anna',accountType:'private',phone:'+36305550148'},credits:50,rows:new Map(),assets:new Map(),uploadRequests:[],creates:[],updates:[],charges:[],auth:[],active:null,failUpload:0,failProperty:0,unhandled:[],errors:[]};
 if(owned){server.rows.set(propertyId,{...propertyData(),id:propertyId,ownerId:server.user.id,publicListingKey:ownKey,archived:false,addressDetails:{street:'OTTHONRA TEST',houseNumber:'12',postalCode:'4024'}});server.active={kind:'property',id:propertyId};}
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
  if(path==='/me')return json({...server.user,credits:server.credits,unreadNotificationCount:0,newNotificationCount:0,profileActivity:[]});
  if(path==='/me/entities')return json({properties:[...server.rows.values()],searchRequests:[],active:server.active,decisions:[],reportedOwnerIds:[],reportedEntities:[]});
  if(path==='/matches'||path==='/credits/ledger')return json({items:[]});
  if(path==='/feedback/pending')return json({feedbackPrompt:null});
  if(path==='/test/feedback-scenario')return json({available:false});
  if(path==='/feed')return json({active:server.active,items:[],stage:'empty',hasApproximate:false});
  if(path==='/locations')return json({items:[city]});if(path==='/streets')return json({items:[]});
  if(path==='/me/active'&&method==='PUT'){server.active=request.postDataJSON();return json(server.active);}
  if(path==='/property-photos'&&method==='POST'){
   assert.match(request.headers().authorization||'',/^Bearer /,'Files upload only after authentication');
   const multipart=request.postDataBuffer().toString('latin1'),id=multipart.match(/name="requestId"\r\n\r\n([a-f0-9-]{36})/i)?.[1],name=multipart.match(/name="file"; filename="([^"]+)"/)?.[1];assert.ok(id&&name,'The file and stable UUID use multipart form data');
   server.uploadRequests.push({id,name});let asset=server.assets.get(id);if(asset)assert.equal(asset.name,name,'A retried file keeps its original upload identity');
   else{asset={id,name,url:photoUrl(id),thumbnailUrl:photoUrl(id,'thumb.webp'),previewUrl:photoUrl(id,'preview.jpg'),width:1,height:1};server.assets.set(id,asset);}
   if(server.failUpload-->0)return json({message:'A képfeltöltés válasza megszakadt.'},503);return json(asset);
  }
  const update=path.match(/^\/properties\/([^/]+)$/);
  if(path==='/properties'&&method==='POST'||update&&method==='PUT'){
   const body=request.postDataJSON(),previous=update?server.rows.get(update[1]):null;assert.ok(!update||previous);assert.ok(body.images.every(image=>[...server.assets.values()].some(asset=>asset.url===image)),'Saving attaches only the uploaded owned assets');
   const desired=body.photoCapacity??previous?.photoCapacity??10;assert.ok(desired>=10&&desired<=200&&body.images.length<=desired);
   if(update){server.updates.push(clone(body));const old=previous.photoCapacity,cost=desired>old?(old<20?10+Math.max(0,desired-20):desired-old):0;assert.ok(server.credits>=cost);server.credits-=cost;if(cost)server.charges.push(cost);const row={...previous,...body,photoCapacity:Math.max(old,desired),addressDetails:{street:body.street,houseNumber:body.houseNumber,postalCode:body.postalCode||''}};server.rows.set(row.id,row);return json(row);}
   assert.match(body.creationRequestId,/^[a-f0-9-]{36}$/);server.creates.push(clone(body));let row=creations.get(body.creationRequestId);if(row)assert.deepEqual(body,row.request,'An uncertain property response must replay its exact frozen payload');
   else{row={request:clone(body),entity:{...body,id:propertyId,ownerId:server.user.id,publicListingKey:ownKey,archived:false,photoCapacity:desired,addressDetails:{street:body.street,houseNumber:body.houseNumber,postalCode:body.postalCode||''}}};delete row.entity.creationRequestId;creations.set(body.creationRequestId,row);server.rows.set(propertyId,row.entity);}
   if(server.failProperty-->0)return json({message:'Az ingatlan mentésének válasza megszakadt.'},503);return json(row.entity,201);
  }
  const listing=path.match(/^\/public\/listings\/property\/([^/]+)$/);
  if(listing){const own=listing[1]===ownKey,images=own?server.rows.get(propertyId)?.images:Array.from({length:7},(_,i)=>photoUrl(String(i+1).padStart(32,'0'))),details={...propertyData(),images,ownerFirstName:own?'Anna':'Péter',ownerAccountType:'private'};delete details.photoCapacity;return json({kind:'property',key:listing[1],sourceKey:listing[1],title:details.title,listing:details,prefill:{type:'Ház',locationIds:[city.id],locations:[city],price:50000000,area:90,rooms:3}});}
  if(/^\/listings\/property\/[^/]+\/connection$/.test(path))return json({connected:false});
  if(/^\/listings\/property\/[^/]+\/context$/.test(path))return json({available:false,active:null,canDecide:false,unavailableReason:'own_listing'});
  server.unhandled.push(method+' '+path);return json({message:'Unexpected property-photo browser fixture route'},404);
 });
 const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',error=>server.errors.push(error.message));return{context,page,server};
}
async function inspect(t,viewport,name,run){try{await run();assert.deepEqual(t.server.unhandled,[]);assert.deepEqual(t.server.errors,[]);}catch(error){await mkdir(resolve('.local/browser-tests/screenshots'),{recursive:true});await t.page.screenshot({path:resolve('.local/browser-tests/screenshots',`property-photos-${name}-${viewport.name}.png`),fullPage:true}).catch(()=>{});throw error;}finally{await t.context.close();}}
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
  await openOwnedEditor(page,viewport);assert.equal(await page.locator('#property-images').isVisible(),false,'URL entry is not exposed as the photo UI');const names=Array.from({length:11},(_,i)=>`kep-${String(i+1).padStart(2,'0')}.png`);await page.locator('[data-photo-files]').setInputFiles(names.map(file));await photoCount(page,11);assert.deepEqual(await photoNames(page),names);assert.equal(server.uploadRequests.length,0);
  await interact(viewport,page.locator('.property-photo-item').filter({hasText:'kep-03.png'}).locator('[data-photo-move="-1"]'));await page.waitForFunction(()=>document.querySelectorAll('.property-photo-caption>span')[1]?.textContent==='kep-03.png');await interact(viewport,page.locator('.property-photo-item').filter({hasText:'kep-02.png'}).locator('[data-photo-remove]'));await photoCount(page,10);await page.locator('[data-photo-files]').setInputFiles(file('csere-12.png'));await photoCount(page,11);const ordered=await photoNames(page);assert.deepEqual(ordered,['kep-01.png','kep-03.png',...names.slice(3),'csere-12.png']);
  assert.match(await page.locator('.property-photo-cost').innerText(),/20.*10 kredit/);assert.equal(await page.locator('[data-photo-consent]').isChecked(),false);await save(page,viewport);await consentRequired(page);assert.equal(server.uploadRequests.length,0);assert.equal(server.updates.length,0);assert.equal(server.credits,50);
  await page.locator('[data-photo-consent]').check();await save(page,viewport);await page.locator('#entity-form').waitFor({state:'detached'});assert.equal(server.updates.length,1);assert.equal(server.rows.get(propertyId).photoCapacity,20);assert.equal(server.credits,40);await page.waitForFunction(()=>document.getElementById('workspace-credit-amount')?.textContent==='40');assert.deepEqual(server.charges,[10]);assert.deepEqual(server.uploadRequests.map(item=>item.name),ordered);assert.equal(server.assets.size,11);const firstImages=ordered.map(name=>[...server.assets.values()].find(asset=>asset.name===name).url);assert.deepEqual(server.rows.get(propertyId).images,firstImages,'The persisted main photo and remaining image order match the editor');
  await openOwnedEditor(page,viewport);await photoCount(page,11);assert.match(await page.locator('.property-photo-heading').innerText(),/11\s*\/\s*20/);await interact(viewport,page.locator('.property-photo-item').first().locator('[data-photo-remove]'));await photoCount(page,10);await page.locator('[data-photo-files]').setInputFiles(file('uj-csere.png'));await photoCount(page,11);assert.equal(await page.locator('[data-photo-consent]').count(),0,'Deletion/replacement reuses the already paid capacity');
  const expansion=page.locator('.property-photo-expansion');await expansion.locator('summary').click();await page.locator('[data-photo-capacity]').fill('21');await interact(viewport,page.locator('[data-photo-expand]'));await page.locator('[data-photo-consent]').waitFor();assert.match(await page.locator('.property-photo-cost').innerText(),/21.*1 kredit/);assert.equal(await page.locator('[data-photo-consent]').isChecked(),false);await save(page,viewport);await consentRequired(page);assert.equal(server.updates.length,1);assert.equal(server.uploadRequests.length,11);await page.locator('[data-photo-consent]').check();await save(page,viewport);await page.locator('#entity-form').waitFor({state:'detached'});assert.equal(server.rows.get(propertyId).photoCapacity,21);assert.deepEqual(server.rows.get(propertyId).images,[...firstImages.slice(1),[...server.assets.values()].find(asset=>asset.name==='uj-csere.png').url]);assert.equal(server.uploadRequests.length,12);assert.equal(server.credits,39);await page.waitForFunction(()=>document.getElementById('workspace-credit-amount')?.textContent==='39');assert.deepEqual(server.charges,[10,1]);assert.equal(server.creates.length,0);
 });console.log(`Property photo capacity ${viewport.name}: real files, reorder/remove, explicit 10-credit first expansion, permanent slots and 1-credit later expansion passed.`);
}

async function verifyAnonymousRecovery(browser,viewport){
 const t=await fixture(browser,viewport),{page,server}=t;
 await inspect(t,viewport,'anonymous-recovery',async()=>{
  await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});await page.locator('#landing-search-form').waitFor();const scope=await page.evaluate(async data=>{const drafts=await import('/onboarding.js'),places=await import('/locations.js');const value=drafts.updateDraft(drafts.createDraft('property',{...data,price:50},{editor:{locations:[places.getLocation('city:Debrecen')],titleGenerated:false,completedSteps:[0,1,2,3,4]}}),{step:5});drafts.saveDraft(value);return value.id;},propertyData());await page.goto(origin+'/#onboarding',{waitUntil:'domcontentloaded'});await page.locator('[data-photo-files]').waitFor();await page.locator('[data-photo-files]').setInputFiles([file('elso.png'),file('masodik.png')]);await photoCount(page,2);const receipt=(await draft(page)).creationRequestId;
  assert.equal(server.uploadRequests.length,0);assert.equal((await draft(page)).data.images.length,0);assert.doesNotMatch(await page.evaluate(()=>localStorage.getItem('otthonra.onboarding.v1')),/blob:|data:image|base64/);const local=await page.evaluate(async scope=>{const saved=await(await import('/property-photo-drafts.js')).loadPropertyPhotoDraft(scope);return saved.photos.map(photo=>({id:photo.id,name:photo.name,isBlob:photo.file instanceof Blob}));},scope);assert.ok(local.every(photo=>photo.isBlob));
  await page.reload({waitUntil:'domcontentloaded'});await photoCount(page,2);assert.deepEqual(await photoNames(page),['elso.png','masodik.png']);await save(page,viewport);await page.locator('#hosted-auth-form').waitFor();assert.equal(server.uploadRequests.length,0,'Anonymous files remain local until authentication');await page.reload({waitUntil:'domcontentloaded'});await page.locator('#hosted-auth-form').waitFor();
  server.failUpload=1;server.failProperty=1;await page.locator('#f-name').fill('Anna');await page.locator('#f-lastName').fill('Teszt');await page.locator('#f-phone').fill('+36 30 555 0148');await page.locator('#f-email').fill(server.user.email);await page.locator('#f-password').fill('PropertyPhotos2026!');await interact(viewport,page.locator('#hosted-auth-form button[type="submit"]'));await page.locator('#onboarding-save-error').filter({hasText:'képfeltöltés'}).waitFor();assert.equal(server.assets.size,1);assert.equal(server.creates.length,0);await interact(viewport,page.locator('[data-action="onboarding-save-retry"]'));await page.locator('#onboarding-save-error').filter({hasText:'ingatlan mentésének'}).waitFor();const frozen=await draft(page);assert.equal(frozen.phase,'saving');assert.equal(frozen.creationRequestId,receipt);assert.equal(frozen.completedData.images.length,2);assert.equal(server.rows.size,1);assert.equal(server.assets.size,2);assert.equal(server.uploadRequests.length,3);assert.equal(server.uploadRequests[0].id,server.uploadRequests[1].id);assert.deepEqual([...new Set(server.uploadRequests.map(item=>item.id))],local.map(photo=>photo.id));
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('[data-action="discover-property"]').waitFor();assert.equal(server.creates.length,2);assert.deepEqual(server.creates[0],server.creates[1]);assert.equal(server.creates[0].creationRequestId,receipt);assert.equal(server.uploadRequests.length,3,'Property replay never reuploads acknowledged photo assets');assert.equal(server.rows.size,1);assert.equal(server.auth.length,1);assert.equal(await draft(page),null);assert.equal(await page.evaluate(async({scope,ownerKey})=> (await(await import('/property-photo-drafts.js')).loadPropertyPhotoDraft(scope,{ownerKey}))===null,{scope,ownerKey:server.user.id}),true,'Only confirmed property completion clears its IndexedDB files');assert.equal(server.active,null);assert.equal(server.credits,50);
 });console.log(`Anonymous property photos ${viewport.name}: real IndexedDB files survive wizard/auth reloads, stable upload/property receipts reconcile lost responses and clear only after acknowledgement.`);
}

const browser=await chromium.launch({headless:true});let failures=0;
try{for(const viewport of viewports)for(const verify of [verifyGallery,verifyOwnedCapacity,verifyAnonymousRecovery])try{await verify(browser,viewport);}catch(error){failures++;console.error(`${verify.name} ${viewport.name}: ${error.stack||error}`);}}finally{await browser.close();}
if(failures)process.exitCode=1;
