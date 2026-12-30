import {propertyAddressResponse} from './postal-address-browser-fixtures.mjs';
/** Responsive anonymous and authenticated wizard integration. Deterministic HTTP fixtures isolate the browser;
 * backend/onboarding-smoke.mjs proves creation semantics against actual MySQL. */
import {mockMapTiles} from './map-browser-network.mjs';
import {removeSelectedLocation,choosePropertyType,fillRequiredSellerAttributes,assertEditorNavigation,assertKeyboardNavigation,assertRoomSteppers,assertSearchBudgetFields,installEditorViewportMock,fillRoomBound,assertMoveInChoices,assertDescriptionPrivacy} from './editor-browser-helpers.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {getLocation} from '../dist/locations.js';
import {neighborhoods} from '../dist/neighborhoods-data.js';

const modulePath=process.env.PLAYWRIGHT_MODULE;
const playwrightUrl=modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href;
const {chromium}=await import(playwrightUrl);
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const viewports=[{name:'desktop',width:1280,height:900,touch:false},{name:'tablet',width:800,height:1100,touch:true},{name:'mobile',width:390,height:844,touch:true}];
const city=getLocation('city:Debrecen'),otherCity=getLocation('city:Szeged');
const quarter=getLocation(neighborhoods.find(item=>item.city==='Debrecen'&&item.name==='Vénkert').id);
const publicSourceKey=(kind,character)=>`${kind}-${character.repeat(64)}`;
const propertySource=publicSourceKey('property','a'),searchSource=publicSourceKey('search','b');
const draft=page=>page.evaluate(async()=>{const {loadDraft}=await import('/onboarding.js');return loadDraft();});
const rawDraft=page=>page.evaluate(()=>localStorage.getItem('otthonra.onboarding.v1'));
// Focusing a growing field can scroll the viewport; layout must stay stable in document and field coordinates.
async function landingGeometry(page){return await page.evaluate(()=>{const input=document.getElementById('landing-location-input'),field=input.closest('.multi-location-field'),box=field.getBoundingClientRect(),query=input.getBoundingClientRect(),button=document.querySelector('#landing-search-form button[type=submit]').getBoundingClientRect(),chips=[...field.querySelectorAll('.location-chip')].map(element=>{const rect=element.getBoundingClientRect();return {left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom};});return {width:box.width,height:box.height,left:box.left,right:box.right,top:box.top,bottom:box.bottom,inputBottom:query.bottom,inputRight:query.right,inputLeft:query.left,documentTop:box.top+scrollY,buttonDocumentTop:button.top+scrollY,buttonFieldOffset:button.top-box.top,chips};});}
async function assertLandingSuggestionsClear(page,state){
 const geometry=await page.locator('#landing-location-options').evaluate(list=>{
  const box=element=>{const r=element.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};},targets=[document.getElementById('landing-location-input'),document.querySelector('#landing-search-form button[type=submit]'),document.getElementById('landing-open-map')],error=document.getElementById('landing-location-error');
  if(error.textContent.trim()&&error.getBoundingClientRect().height)targets.push(error);
  return {list:box(list),visible:!list.hidden&&list.getBoundingClientRect().height>0,busy:list.getAttribute('aria-busy'),targets:targets.map(element=>({...box(element),name:element.id||element.textContent.trim()}))};
 });
 assert.ok(geometry.visible,'The '+state+' suggestions are visible');
 for(const target of geometry.targets)assert.ok(geometry.list.top>=target.bottom-1,'The '+state+' suggestions stay below the input, both actions and visible validation: '+JSON.stringify({geometry,target}));
}
async function assertFreshLanding(page){await page.locator('#landing-search-form').waitFor();assert.equal(await page.locator('#landing-location-input').inputValue(),'');assert.equal(await page.locator('#landing-location-chips .location-chip').count(),0);}
const interact=(viewport,locator)=>viewport.touch?locator.tap():locator.click();
const pause=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));
function landing(){
 const property={locations:[quarter],type:'Lakás',price:50000000,area:60,rooms:2.5,wholeRooms:2,halfRooms:1,lotArea:null,condition:'Jó',building:'Tégla',constructionAge:null,view:null,ceilingHeight:null,floor:2,heatingType:null,balcony:true,elevator:false,address:'PRIVATE SOURCE ADDRESS',ownerId:'PRIVATE SOURCE OWNER'};
 const search={locations:[city],type:'Lakás',minPrice:50000000,maxPrice:50000000,minArea:60,maxArea:60,minRooms:3,maxRooms:3,conditions:['Jó'],buildings:['Tégla'],constructionAges:[],views:[],ceilingHeight:null,floors:[2],heatingTypes:[],balcony:true,elevator:false,address:'PRIVATE SOURCE ADDRESS'};
 const ranged={...search,locations:[city,otherCity],minPrice:null,maxPrice:80000000,minArea:45,maxArea:80,minRooms:2,maxRooms:4};
 return {regions:[{id:'HU321',label:'Hajdú-Bihar'}],region:null,scope:'national',properties:Array.from({length:2},(_,index)=>({key:`property-${index+1}`,sourceKey:index?publicSourceKey('property','d'):propertySource,title:'A másik ember ingatlanhirdetése',type:'Lakás',location:'Debrecen',price:50000000,area:60,rooms:2.5,wholeRooms:2,halfRooms:1,ownerFirstName:'Anna',ownerAccountType:'private',prefill:property})),searches:[search,ranged].map((prefill,index)=>({key:`search-${index+1}`,sourceKey:publicSourceKey('search',index?'c':'b'),title:'A másik ember keresése',type:'Lakás',locations:prefill.locations.map(item=>item.label),minPrice:prefill.minPrice,maxPrice:prefill.maxPrice,minArea:prefill.minArea,maxArea:prefill.maxArea,minRooms:prefill.minRooms,maxRooms:prefill.maxRooms,ownerFirstName:'Péter',ownerAccountType:'private',prefill}))};
}
async function createFixture(browser,viewport){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});
 await mockMapTiles(context);
 if(viewport.name==='mobile')await installEditorViewportMock(context);
 const server={user:{id:'10000000-0000-4000-8000-000000000001',email:'onboarding-browser@example.test',firstName:'Fiók',lastName:'Saját',name:'Saját Fiók',accountType:'private',phone:''},authRequests:[],creates:[],lookupRequests:[],rows:new Map(),entries:new Map(),entryRequests:[],activations:[],failAuth:0,failSave:0,verificationRequired:false,privateReads:[],codeRequests:[],emailActions:[],active:null,unhandled:[],landing:landing()};
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 await context.route('https://get.geojs.io/**',route=>route.fulfill({status:200,contentType:'application/json',body:'{"country_code":"XX"}'}));
 await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({status:200,contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
 await context.route(`${origin}/api/**`,async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname.slice(4),method=request.method();
  const json=(data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  if(['/me','/me/entities','/credits/ledger','/matches','/feed','/email/settings'].includes(path)){server.privateReads.push(path);if(server.verificationRequired)return json({message:'Előbb erősítsd meg az email-címedet.',code:'email_verification_required'},403);}
  if(path==='/auth/verify-email'&&method==='POST'){const body=request.postDataJSON();server.codeRequests.push(body);if(body.code!=='123456')return json({message:'A kód hibás vagy lejárt.'},400);server.verificationRequired=false;server.authToken='verified-browser-session';server.user.emailVerified=true;return json({verified:true,verificationRequired:false,accessToken:'verified-browser-session',user:server.user});}
  if(path==='/auth/resend-verification'&&method==='POST')return json({deliveryAvailable:true});
  if(path==='/auth/verification-status')return json({email:server.user.email,emailVerified:!server.verificationRequired,verificationRequired:server.verificationRequired,deliveryAvailable:true});
  if(path==='/auth/forgot-password'&&method==='POST'){server.emailActions.push({path,body:request.postDataJSON(),authorization:request.headers().authorization});return json({deliveryAvailable:true});}
  if(path==='/auth/reset-password'&&method==='POST'){server.emailActions.push({path,body:request.postDataJSON(),authorization:request.headers().authorization});return server.failReset?json({message:'Ez a hivatkozás már nem érvényes.'},400):json({reset:true});}
  if(path==='/email/unsubscribe'&&method==='POST'){server.emailActions.push({path,body:request.postDataJSON(),authorization:request.headers().authorization});return json({unsubscribed:true});}
  if(path==='/email/settings'){const preferences=server.emailPreferences||{contactRequests:true,matches:true,messages:true,discovery:true,accountActivity:true};if(method==='PUT')server.emailPreferences=request.postDataJSON().preferences;return json({email:server.user.email,emailVerified:!server.verificationRequired,deliveryAvailable:true,preferences:server.emailPreferences||preferences});}
  if(path==='/public/landing')return json(server.landing);
  const publicListing=path.match(/^\/public\/listings\/(property|search)\/([^/]+)$/);
  if(publicListing){const [,kind,key]=publicListing,teaser=server.landing[kind==='property'?'properties':'searches'].find(item=>item.sourceKey===key);if(!teaser)return json({message:'Nem található.'},404);return json({kind,key,sourceKey:key,href:(kind==='property'?'/ingatlan/':'/kereses/')+key,title:teaser.title,ownerFirstName:teaser.ownerFirstName,ownerAccountType:teaser.ownerAccountType,listing:{...teaser.prefill,title:teaser.title,ownerFirstName:teaser.ownerFirstName,ownerAccountType:teaser.ownerAccountType},prefill:teaser.prefill});}
  const entry=path.match(/^\/listings\/(property|search)\/([^/]+)\/entry$/);
  if(entry){server.entryRequests.push({kind:entry[1],key:entry[2]});return json(server.entries.get(entry[1]+':'+entry[2])||{kind:entry[1]==='property'?'search':'property',active:null,alternatives:[],total:0,connection:null,unavailableReason:null});}
  const publicContext=path.match(/^\/listings\/(property|search)\/([^/]+)\/context$/);
  if(publicContext){const own=[...server.rows.values()].find(row=>row.id===server.active?.id);return json({available:false,active:own?{...own,kind:server.active.kind}:null,item:null,canDecide:false,myDecision:null,matchId:null,unavailableReason:own?'incompatible':'no_active_profile'});}
  if(/^\/listings\/(property|search)\/[^/]+\/connection$/.test(path))return json({connected:false});
  if(path==='/locations'){await server.lookupGate?.(url.searchParams.get('q')||'');server.lookupRequests.push({authorization:request.headers().authorization,query:url.searchParams.get('q')});const query=url.searchParams.get('q')||'';return json({items:/Szeged/i.test(query)?[otherCity]:/Vénkert/i.test(query)?[quarter]:/Debrecen/i.test(query)?[city,quarter]:[]});}
  if(path==='/property-address/validate'&&method==='POST'){const value=propertyAddressResponse(request.postDataJSON());return json(value.body,value.status);}
  if(path==='/streets')return json({items:[]});
  if(['/auth/register','/auth/login'].includes(path)){
   const body=request.postDataJSON();server.authRequests.push(body);
   if(path==='/auth/register'&&body.email==='existing-account@example.test')return json({message:'Ezzel az e-mail-címmel már létezik fiók.'},409);
   if(server.failAuth-->0)return json({message:'A regisztráció most nem érhető el. Próbáld újra.'},503);
   server.user.email=body.email;if(path==='/auth/register')Object.assign(server.user,{firstName:body.firstName,lastName:body.lastName,name:[body.lastName,body.firstName].filter(Boolean).join(' '),phone:body.phone});return json({accessToken:server.verificationRequired?'pending-browser-session':'browser-session',verificationRequired:server.verificationRequired,deliveryAvailable:true,user:{...server.user,emailVerified:!server.verificationRequired}});
  }
  if(path==='/me')return json({...server.user,credits:100,unreadNotificationCount:0});
  if(path==='/me/entities')return json({properties:[...server.rows.values()].filter(row=>row.kind==='property'),searchRequests:[...server.rows.values()].filter(row=>row.kind==='search'),active:server.active,decisions:[],reportedOwnerIds:[],reportedEntities:[]});
  if(path==='/credits/ledger'||path==='/matches')return json({items:[]});
  if(path==='/feedback/pending')return json({feedbackPrompt:null});
  if(path==='/test/feedback-scenario')return json({available:false});
  if(path==='/feed')return json({active:server.active,items:[],stage:'empty',hasApproximate:false});
  if(path==='/me/active'&&method==='PUT'){server.active=request.postDataJSON();server.activations.push(server.active);return json(server.active);}
  if(['/searches','/properties'].includes(path)&&method==='POST'){
   assert.equal(request.headers().authorization,'Bearer '+(server.authToken||'browser-session'),'Entity creation must wait for successful authentication');
   const body=request.postDataJSON(),kind=path==='/searches'?'search':'property';server.creates.push({kind,body});
   assert.match(body.creationRequestId,/^[a-f0-9-]{36}$/,'The completed draft must send its stable creation key');
   const key=kind+':'+body.creationRequestId;let row=server.rows.get(key);const created=!row;
   if(!row){row={...body,id:kind==='search'?'20000000-0000-4000-8000-000000000001':'30000000-0000-4000-8000-000000000001',ownerId:server.user.id,kind,archived:false,createdAt:new Date().toISOString()};delete row.creationRequestId;server.rows.set(key,row);}
   await pause(35);
   if(server.failSave-->0)return json({message:'A mentés válasza megszakadt. Próbáld újra.'},503);
   return json(row,created?201:200);
  }
  server.unhandled.push(method+' '+path);return json({message:'Unexpected browser fixture route'},404);
 });
 return {context,server};
}
async function progress(page,index){
 await page.waitForFunction(expected=>document.querySelector('#entity-form')?.getAttribute('data-editor-current-step')===String(expected),index);
 assert.equal(await page.locator('.editor-progress [data-action="editor-step"]').count(),6);assert.equal(await page.locator('.editor-step:visible').count(),1);
 assert.equal(await page.locator(`#editor-step-button-${index}`).getAttribute('aria-current'),'step');
 const fit=await page.locator('#entity-form').evaluate(element=>element.scrollWidth<=element.clientWidth+1);assert.ok(fit,'The normal six-step form must fit this viewport');await assertEditorNavigation(page);
}
async function next(page,viewport,index){await interact(viewport,page.locator(index%2?'#editor-next-top':'#editor-next'));await progress(page,index);}
async function gotoStep(page,viewport,index){await interact(viewport,page.locator(`#editor-step-button-${index}`));await progress(page,index);}
async function assertNoSourcePrivacy(page){const saved=JSON.stringify(await draft(page));assert.doesNotMatch(saved,/PRIVATE SOURCE|A másik ember|ownerId|ownerEmail|creationRequestHash/);}
async function activeSourceControl(page,viewport,control){
 const source=await control.evaluate(element=>{const card=element.closest('.landing-carousel-item');return card?{key:card.dataset.carouselKey,kind:card.closest('.landing-carousel').dataset.carouselKind,action:element.dataset.action,href:element.getAttribute('href')}:null;});
 if(!source)return control;
 const card=page.locator(`#landing-${source.kind}-cards .landing-carousel-item[data-carousel-key="${source.key}"]`);
 if(!await card.evaluate(element=>element.classList.contains('is-full'))){
  await page.locator(`#landing-${source.kind}-cards .landing-carousel-window`).scrollIntoViewIfNeeded();
  const point=await card.evaluate(element=>{
   const card=element.getBoundingClientRect(),carousel=element.closest('.landing-carousel'),window=carousel.querySelector('.landing-carousel-window').getBoundingClientRect(),full=[...carousel.querySelectorAll('.landing-carousel-item.is-full')].map(item=>item.getBoundingClientRect()),active={left:Math.min(...full.map(item=>item.left)),right:Math.max(...full.map(item=>item.right)),top:Math.min(...full.map(item=>item.top)),bottom:Math.max(...full.map(item=>item.bottom))},offset=Number(element.dataset.carouselOffset),vertical=carousel.dataset.carouselOrientation==='vertical';
   const left=Math.max(card.left,window.left,!vertical&&offset>0?active.right+1:-Infinity),right=Math.min(card.right,window.right,!vertical&&offset<0?active.left-1:Infinity),top=Math.max(card.top,window.top,vertical&&offset>0?active.bottom+1:-Infinity),bottom=Math.min(card.bottom,window.bottom,vertical&&offset<0?active.top-1:Infinity);
   return {x:(left+right)/2,y:(top+bottom)/2,width:right-left,height:bottom-top};
  });
  assert.ok(point.width>1&&point.height>1,'The neighboring source card has a visible, clickable preview');
  if(viewport.touch)await page.touchscreen.tap(point.x,point.y);else await page.mouse.click(point.x,point.y);
  await page.locator(`#landing-${source.kind}-cards .landing-carousel-item.is-full[data-carousel-key="${source.key}"]`).waitFor();
 }
 return card.locator(source.action?`[data-action="${source.action}"]`:`a.landing-title-link[href="${source.href}"]`);
}
async function startSourceDraft(page,viewport,control){
 await interact(viewport,await activeSourceControl(page,viewport,control));await page.locator('.listing-entry-dialog').waitFor();
 assert.equal(await page.locator('#entity-form,#hosted-auth-form').count(),0,'A source CTA first offers an existing or new profile without creating a draft');
 await interact(viewport,page.locator('[data-action="listing-entry-new"]'));
}
async function openPropertyDetail(page,viewport,sourceKey=propertySource){
 const title=page.locator(`.landing-property-card .landing-title-link[href="/ingatlan/${sourceKey}"]`).first();
 if(await title.count()){assert.equal(await page.locator('.landing-property-card [data-action="onboarding-start"]').count(),0,'Property previews use their detail link instead of another creation button');await interact(viewport,await activeSourceControl(page,viewport,title));}
 await page.locator('#public-listing').waitFor();
}
async function startPropertySourceDraft(page,viewport,sourceKey=propertySource){
 await openPropertyDetail(page,viewport,sourceKey);
 await startSourceDraft(page,viewport,page.locator('#public-listing .public-listing-actions [data-action="onboarding-start"]').first());
}
async function openSearchDetail(page,viewport,sourceKey=searchSource){
 const title=page.locator(`.landing-search-card .landing-title-link[href="/kereses/${sourceKey}"]`).first();
 if(await title.count()){assert.equal(await page.locator('.landing-search-card [data-action="onboarding-start"]').count(),0,'Search previews open their detail without a separate creation button');await interact(viewport,await activeSourceControl(page,viewport,title));}
 await page.locator('#public-listing').waitFor();assert.equal(new URL(page.url()).pathname,`/kereses/${sourceKey}`,'The source detail retains the exact search identity');
}
async function startSearchSourceDraft(page,viewport,sourceKey=searchSource){
 await openSearchDetail(page,viewport,sourceKey);
 await startSourceDraft(page,viewport,page.locator('#public-listing .public-listing-actions [data-action="onboarding-start"][data-kind="property"]').first());
}
async function screenshot(page,name){await mkdir(resolve('.local/browser-tests/screenshots'),{recursive:true});await page.screenshot({path:resolve('.local/browser-tests/screenshots',name),fullPage:true}).catch(()=>{});}

async function verifyWizardAuth(browser,viewport){
 const {context,server}=await createFixture(browser,viewport),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
 try{
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await page.locator('.landing-property-card').first().waitFor();
  await interact(viewport,page.locator('#landing-search-form button[type="submit"]'));
  assert.equal(await page.locator('#entity-form,#hosted-auth-form').count(),0,'An empty query cannot skip choosing a canonical location');assert.match(await page.locator('#landing-location-error').innerText(),/Válassz/);
  const initialGeometry=await landingGeometry(page);
  let releaseLookup;const pendingLookup=new Promise(resolve=>{releaseLookup=resolve;});if(viewport.width>=1024)server.lookupGate=query=>query==='Nem létező hely'?pendingLookup:undefined;
  await page.locator('#landing-location-input').fill('Nem létező hely');
  if(viewport.width>=1024){await page.locator('#landing-location-options[aria-busy=true]').waitFor();await assertLandingSuggestionsClear(page,'loading');releaseLookup();server.lookupGate=null;await page.locator('#landing-location-options .location-empty').filter({hasText:'Nincs ilyen találat'}).waitFor();await assertLandingSuggestionsClear(page,'empty');}
  await interact(viewport,page.locator('#landing-search-form button[type="submit"]'));
  if(viewport.width>=1024){await page.locator('#landing-location-options .location-empty').filter({hasText:'Nincs ilyen találat'}).waitFor();await assertLandingSuggestionsClear(page,'empty with validation');}
  assert.equal(await page.locator('#entity-form,#hosted-auth-form').count(),0);assert.match(await page.locator('#landing-location-error').innerText(),/Válassz/);
  await page.locator('#landing-location-input').fill('Debrecen');await page.locator('#landing-location-options [role="option"]').first().waitFor();
  if(viewport.width>=1024)await assertLandingSuggestionsClear(page,'available options');
  await page.locator('#landing-location-input').press('ArrowDown');await page.locator('#landing-location-input').press('Enter');
  await page.locator('#landing-location-chips .location-chip').waitFor({state:'attached'});
  assert.equal(await page.locator('#landing-location-chips [data-location-selection-toggle]').isVisible(),false,'Homepage choices are directly removable inside the shared field');
  const firstPlace=page.locator('#landing-location-chips [data-remove-location]').first(),firstPlaceId=await firstPlace.getAttribute('data-remove-location');
  assert.equal(await firstPlace.isVisible(),true);await interact(viewport,firstPlace);
  assert.equal(await page.locator('#landing-location-chips .location-chip').count(),0,'A fitting homepage place is removable in one action');
  await page.locator('#landing-location-input').fill('Debrecen');await interact(viewport,page.locator('#landing-location-options [data-location-id="'+firstPlaceId+'"]').first());
  for(let selected=1;selected<=2;selected++){const geometry=await landingGeometry(page);assert.ok(Math.abs(geometry.width-initialGeometry.width)<=1,'Adding places preserves the field width');assert.ok(geometry.height>=initialGeometry.height,'The field may grow downward to fit choices');assert.ok(Math.abs(geometry.documentTop-initialGeometry.documentTop)<=1,'Adding places grows the field downward without moving its document position: '+JSON.stringify({initialGeometry,geometry,selected}));if(viewport.width>=1024){assert.ok(Math.abs(geometry.buttonFieldOffset-geometry.height-(initialGeometry.buttonFieldOffset-initialGeometry.height))<=1,'The wide search actions stay beneath the growing field with a stable gap');}else{assert.ok(Math.abs(geometry.buttonDocumentTop-initialGeometry.buttonDocumentTop)<=1,'Growing the field does not move its adjacent search action in the document');assert.ok(Math.abs(geometry.buttonFieldOffset)<=1,'The search action stays aligned with the top of the growing field, independent of browser focus scrolling');}assert.ok(geometry.chips.every(chip=>chip.left>=geometry.left&&chip.right<=geometry.right+1&&chip.top>=geometry.top&&chip.bottom<=geometry.bottom+1),'Every chip remains inside the field border');assert.ok(geometry.inputLeft>=geometry.left&&geometry.inputRight<=geometry.right+1&&geometry.inputBottom<=geometry.bottom+1,'The editable query stays inside the field');if(selected===1){await page.locator('#landing-location-input').fill('Debrecen');await page.locator('#landing-location-options [role="option"]').first().waitFor();await page.locator('#landing-location-input').press('ArrowDown');await page.locator('#landing-location-input').press('Enter');await page.waitForFunction(()=>document.querySelectorAll('#landing-location-chips .location-chip').length===2);}}
  await interact(viewport,page.locator('#landing-search-form button[type="submit"]'));await progress(page,1);
  assert.equal((await draft(page)).data.locationIds.length,2,'Handoff copies every choice into the new draft');
  await interact(viewport,page.locator('[data-action="landing"]').first());await assertFreshLanding(page);
  await page.goto(origin+'/#onboarding');await progress(page,1);
  assert.equal(await page.locator('#hosted-auth-form').count(),0,'Location selection opens anonymous onboarding before registration');assert.match(await page.locator('#location-chips').innerText(),/Debrecen/);
  let title=`Saját keresésem ${viewport.name}`;assert.equal(await page.locator('#f-title').isVisible(),false,'Name is offered only at the final topic');assert.equal(await page.locator('#f-type').inputValue(),'');await interact(viewport,page.locator('#editor-next'));await progress(page,1);assert.ok((await page.locator('#property-type-error').innerText()).trim(),'Choosing a type must show a visible validation message');await choosePropertyType(page,'Lakás',locator=>interact(viewport,locator));await progress(page,2);
  for(const field of ['minPrice','maxPrice','publicMaxPrice','minArea','maxArea','minRooms','maxRooms'])assert.equal(await page.locator(`#f-${field}`).inputValue(),'','A new search must not invent numeric preferences');
  await assertSearchBudgetFields(page,locator=>interact(viewport,locator));await assertRoomSteppers(page,locator=>interact(viewport,locator));
  await page.locator('#f-maxPrice').fill('80');assert.equal(await page.locator('#f-publicMaxPrice').inputValue(),'','Entering the actual maximum does not invent a displayed maximum');await page.locator('#f-publicMaxPrice').fill('80');await page.locator('#f-maxPrice').fill('85');assert.equal(await page.locator('#f-publicMaxPrice').inputValue(),'80','A manually entered displayed maximum stays independent even when it matched the previous actual maximum');await page.locator('#f-publicMaxPrice').fill('70');await page.locator('#f-maxPrice').fill('80');assert.equal(await page.locator('#f-publicMaxPrice').inputValue(),'70','A deliberately lower public budget must survive later private-budget changes');await page.locator('#f-minArea').fill('50');await page.locator('#f-maxArea').fill('70');await fillRoomBound(page,'minRooms','1',locator=>interact(viewport,locator));await fillRoomBound(page,'maxRooms','3',locator=>interact(viewport,locator));
  await fillRoomBound(page,'minRooms','4',locator=>interact(viewport,locator));await interact(viewport,page.locator('#editor-next'));await progress(page,2);assert.equal(await page.locator('#room-bounds-error').isVisible(),true,'Hidden room payloads still have an explicit range guard');await fillRoomBound(page,'minRooms','1',locator=>interact(viewport,locator));assert.equal(await page.locator('#room-bounds-error').isVisible(),false);
  await page.locator('#f-minPrice').fill('90');await interact(viewport,page.locator('#editor-next'));await progress(page,2);assert.equal(await page.locator('#f-maxPrice').evaluate(element=>element.checkValidity()),false,'Invalid ranges must block the same wizard validation');
  await page.locator('#f-minPrice').fill('');
  const before=await draft(page),second=await context.newPage();await second.goto(origin+'/#onboarding',{waitUntil:'domcontentloaded'});await progress(second,2);
  assert.equal((await draft(second)).id,before.id);assert.equal(await second.locator('#f-maxPrice').inputValue(),'80');assert.equal(await second.locator('#f-publicMaxPrice').inputValue(),'70','A second tab resumes both budget values');await second.close();
  await page.reload({waitUntil:'domcontentloaded'});await progress(page,2);assert.equal(await page.locator('#f-maxPrice').inputValue(),'80');assert.equal(await page.locator('#f-publicMaxPrice').inputValue(),'70','Reload preserves the public bargaining limit');
  await gotoStep(page,viewport,0);assert.equal(await page.locator('#f-title').isVisible(),false);await gotoStep(page,viewport,2);
  if(viewport.name==='mobile')await assertKeyboardNavigation(page);
  await next(page,viewport,3);await assertEditorNavigation(page,{scroll:true,lastField:true});await next(page,viewport,4);await next(page,viewport,5);const generated=await page.locator('#f-title').inputValue();assert.match(generated,/Lakás/);assert.match(generated,/Debrecen/);assert.match(generated,/70/,'An automatically generated public title uses the public budget');assert.doesNotMatch(generated,/80/,'The generated title must not disclose the private maximum');assert.ok(generated.length<=70);await page.locator('#f-title').fill(title);await page.locator('#f-description').fill('A saját igényeim.');await assertMoveInChoices(page,locator=>interact(viewport,locator));await assertDescriptionPrivacy(page,locator=>interact(viewport,locator));assert.equal(server.creates.length,0,'Invalid public descriptions cannot create an entity or finalize the anonymous draft');await interact(viewport,page.locator('#editor-save-top'));
  await page.locator('#hosted-auth-form').waitFor();assert.equal(new URL(page.url()).hash,'#register');assert.equal((await draft(page)).phase,'awaiting-auth');assert.equal(server.creates.length,0);assert.match(await page.locator('#hosted-auth-form').innerText(),/A regisztráció vagy bejelentkezés után mutatjuk a keresésednek megfelelő ingatlanokat/);assert.equal(await page.locator('#f-phone').evaluate(element=>element.required),true);
  const initialCompleted=await draft(page);await showLanding(page);await page.locator('#landing-recent-search').waitFor();await interact(viewport,page.locator('#landing-recent-search-resume'));await page.locator('#hosted-auth-form').waitFor();assert.equal((await draft(page)).phase,'awaiting-auth','A recent finalized draft resumes registration without reopening its immutable data');assert.equal((await draft(page)).creationRequestId,initialCompleted.creationRequestId);
  await interact(viewport,page.locator('[data-action="onboarding-edit"]'));await progress(page,5);
  title+=' módosítva';await page.locator('#f-title').fill(title);await gotoStep(page,viewport,0);await gotoStep(page,viewport,5);assert.equal(await page.locator('#f-title').inputValue(),title);await interact(viewport,page.locator('#editor-save'));await page.locator('#hosted-auth-form').waitFor();
  const changedCompleted=await draft(page);assert.equal(changedCompleted.id,initialCompleted.id);assert.equal(changedCompleted.creationRequestId,initialCompleted.creationRequestId,'Editing the same draft must retain its lifetime creation receipt');assert.equal(changedCompleted.completedData.title,title);
  server.failAuth=1;await page.locator('#f-name').fill('Fiók');await page.locator('#f-lastName').fill('Saját');await page.locator('#f-phone').fill('+36 30 555 0148');await page.locator('#f-email').fill('existing-account@example.test');await page.locator('#f-password').fill('BrowserOnboarding2026!');await interact(viewport,page.locator('#hosted-auth-form button[type="submit"]'));
  await page.waitForFunction(()=>document.querySelector('#auth-error')?.textContent.includes('már létezik'));
  const rejected=await draft(page);assert.equal(rejected.expectedEmail,undefined);assert.equal(rejected.creationRequestId,changedCompleted.creationRequestId);assert.deepEqual(rejected.completedData,changedCompleted.completedData);assert.equal(server.creates.length,0);
  assert.ok(await page.locator('#auth-error').evaluate(element=>{const style=getComputedStyle(element);return parseFloat(style.fontSize)>=16&&parseFloat(style.paddingTop)>=10&&style.backgroundColor!=='rgba(0, 0, 0, 0)'&&element===document.activeElement;}),'Authentication errors are large, framed and focused rather than tiny helper text');
  await page.locator('#f-email').fill(server.user.email);await interact(viewport,page.locator('#hosted-auth-form button[type="submit"]'));
  await page.waitForFunction(()=>document.querySelector('#auth-error')?.textContent.includes('regisztráció most'));const pending=await draft(page);assert.equal(pending.expectedEmail,undefined);assert.ok(pending.creationRequestId);
  await page.evaluate(()=>{const key='otthonra.onboarding.v1',value=JSON.parse(localStorage.getItem(key));value.expectedEmail='abandoned-legacy-account@example.test';localStorage.setItem(key,JSON.stringify(value));});
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#hosted-auth-form').waitFor();assert.equal(await page.locator('#f-email').inputValue(),'','Returning to a draft cannot restore an abandoned account email');assert.equal((await draft(page)).expectedEmail,undefined);
  assert.equal(server.authRequests.length,2);assert.equal(server.authRequests[0].phone,'+36305550148','The required private phone must accompany registration in canonical form');assert.equal(server.authRequests[0].firstName,'Fiók');assert.equal(server.authRequests[0].lastName,'Saját');assert.equal(Object.hasOwn(server.authRequests[0],'name'),false,'Registration sends separate names without a legacy full-name input');assert.equal(server.creates.length,0);
  await page.locator('#f-name').fill('Fiók');await page.locator('#f-lastName').fill('Saját');await page.locator('#f-phone').fill('+36 30 555 0148');await page.locator('#f-password').fill('BrowserOnboarding2026!');await page.locator('#f-email').fill('different-account@example.test');server.failSave=1;await interact(viewport,page.locator('#hosted-auth-form button[type="submit"]'));
  await page.locator('#onboarding-save-error').waitFor();assert.equal((await draft(page)).phase,'saving');assert.equal(server.rows.size,1,'The accepted save with a lost response must remain retryable');
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('[data-action="discover-search"]').waitFor();assert.equal(new URL(page.url()).hash,'#searches');assert.equal(await draft(page),null);assert.equal(await rawDraft(page),null,'Successful creation removes the storage key, not just hides the draft');
  assert.equal(server.rows.size,1);assert.ok(server.creates.length>=2);assert.ok(server.creates.every(request=>request.body.creationRequestId===pending.creationRequestId));assert.equal([...server.rows.values()][0].title,title);assert.equal([...server.rows.values()][0].maxPrice,80000000);assert.equal([...server.rows.values()][0].publicMaxPrice,70000000,'Registration saves both budgets once, with HUF API units');assert.equal(server.active,null,'Creation waits for the ordinary discovery choice before activation');
  await page.evaluate(()=>{globalThis.firstActivationProgress=[];globalThis.firstActivationObserver=new MutationObserver(()=>{const progress=document.getElementById('active-profile-progress');if(progress&&!progress.hidden)globalThis.firstActivationProgress.push(progress.textContent);});globalThis.firstActivationObserver.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden']});});
  await interact(viewport,page.locator('[data-action="discover-search"]'));await page.waitForFunction(()=>location.hash==='#discover');assert.equal(server.active.kind,'search');assert.deepEqual(await page.evaluate(()=>{globalThis.firstActivationObserver.disconnect();return globalThis.firstActivationProgress;}),[],'The first active profile never flashes an old-to-new switch popup');
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();assert.equal(server.rows.size,1);assert.equal(server.creates.length,2);assert.equal(await rawDraft(page),null);
  await page.goto(origin+'/#landing');await assertFreshLanding(page);assert.equal(await rawDraft(page),null);assert.equal(await page.locator('#landing-recent-search').count(),0);
  await page.goto(origin+'/#settings');await page.locator('#profile-form').waitFor();
   const privacy=await page.locator('#profile-form').evaluate(form=>{
    const notice=form.querySelector('.registration-privacy-notice'),label=form.querySelector('label[for="f-phone"]');
    return{locks:['f-lastName','f-email','f-phone'].map(id=>{const input=form.querySelector('#'+id),hint=form.querySelector('#'+id+'-privacy');return{described:input.getAttribute('aria-describedby'),id,inline:hint.classList.contains('phone-privacy-inline'),color:getComputedStyle(hint).color,icon:!!hint.querySelector('svg')};}),notice:notice.innerText,color:getComputedStyle(notice).color,noticeSize:parseFloat(getComputedStyle(notice).fontSize),labelSize:parseFloat(getComputedStyle(label).fontSize),accountChoices:form.querySelectorAll('[name="accountType"]').length};
   });
   assert.equal(privacy.notice,'Elérhetőségeid rejtve maradnak. Te döntöd el, hogy kivel akarod felvenni a kapcsolatot. Adataidat sem ingatlanirodának, sem egyéb harmadik félnek nem adjuk ki.');assert.equal(privacy.accountChoices,0);assert.ok(privacy.noticeSize>=13&&privacy.noticeSize<privacy.labelSize);
   const red=privacy.color.match(/\d+/g).map(Number);assert.ok(red[0]>red[1]*2&&red[0]>red[2]*2);
   for(const lock of privacy.locks){assert.equal(lock.described,lock.id+'-privacy');assert.ok(lock.inline&&lock.icon);assert.equal(lock.color,privacy.color);}
   await interact(viewport,page.locator('[data-action="disconnect"]').first());await assertFreshLanding(page);
  await page.reload({waitUntil:'domcontentloaded'});await assertFreshLanding(page);assert.equal(await page.locator('#landing-recent-search').count(),0);assert.equal(await rawDraft(page),null,'Leaving the workspace and page lifecycle cannot resurrect a saved draft');
  assert.ok(server.lookupRequests.length>0&&server.lookupRequests.every(request=>!request.authorization),'Anonymous picker calls use the normal canonical API without a session');assert.deepEqual(server.unhandled,[]);assert.deepEqual(errors,[]);
  console.log(`Onboarding ${viewport.name}: canonical picker, six steps, range validation, editable title, cross-tab/reload persistence, account-neutral auth retries, lost-response resume and discovery passed.`);
 }catch(error){await screenshot(page,`onboarding-wizard-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}

async function verifyTeaserSeeds(browser,viewport){
 const {context,server}=await createFixture(browser,viewport),page=await context.newPage();page.setDefaultTimeout(10000);
 try{
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await page.locator('.landing-property-card').first().waitFor();
  await startPropertySourceDraft(page,viewport);await progress(page,0);assert.match(await page.locator('#location-chips').innerText(),/Vénkert/);assert.notEqual(await page.locator('#f-title').inputValue(),'A másik ember ingatlanhirdetése');
  assert.equal(server.landing.properties[0].prefill.wholeRooms,2);assert.equal(server.landing.properties[0].prefill.halfRooms,1,'Properties retain their half-room composition');
  await choosePropertyType(page,'Lakás',locator=>interact(viewport,locator));await progress(page,2);
  for(const [name,value] of Object.entries({minPrice:'',maxPrice:'55',publicMaxPrice:'',minArea:'50',maxArea:'',minRooms:'2',maxRooms:''}))assert.equal(await page.locator(`#f-${name}`).inputValue(),value,`Property teaser ${name}`);
  assert.equal(await page.locator('#f-hideMaxPrice').isChecked(),false,'A property-derived search starts with an openly displayed maximum');
  assert.equal(await page.locator('#f-publicMaxPrice').isDisabled(),true);assert.equal(await page.locator('#public-max-price-field').isVisible(),false);
  const searchDraft=await draft(page);assert.equal(searchDraft.data.publicMaxPrice,null);assert.equal(searchDraft.data.hideMaxPrice,false);assert.equal(Number(searchDraft.data.maxPrice),55);
  await assertNoSourcePrivacy(page);await interact(viewport,page.locator('[data-action="onboarding-abandon"]'));await page.locator('.landing-search-card').first().waitFor();
  await startSearchSourceDraft(page,viewport);await progress(page,0);await choosePropertyType(page,'Lakás',locator=>interact(viewport,locator));await progress(page,1);assert.match(await page.locator('#location-chips').innerText(),/Debrecen/);assert.equal(await page.locator('#f-street').inputValue(),'');assert.equal(await page.locator('#f-houseNumber').inputValue(),'');
  await interact(viewport,page.locator('#editor-next'));await progress(page,1);assert.equal(await page.locator('#f-street').evaluate(element=>element.checkValidity()),false,'A teaser never supplies another property address');
  await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('1');await next(page,viewport,2);
  for(const [name,value] of Object.entries({price:'50',area:'60',wholeRooms:'3',halfRooms:'0'}))assert.equal(await page.locator(`#f-${name}`).inputValue(),value,`Exact search teaser ${name}`);
  await assertNoSourcePrivacy(page);await interact(viewport,page.locator('[data-action="onboarding-abandon"]'));await page.locator('.landing-search-card').first().waitFor();
  await startSearchSourceDraft(page,viewport,publicSourceKey('search','c'));await progress(page,0);await choosePropertyType(page,'Lakás',locator=>interact(viewport,locator));await progress(page,1);assert.equal(await page.locator('#property-location-edit').count(),0,'Multiple source towns do not invent the seller location');
  const snapshot=await draft(page);for(const field of ['price','area','rooms','wholeRooms'])assert.ok(snapshot.data[field]==null||snapshot.data[field]==='','Ranges must not be guessed into an exact property');
  assert.equal(server.creates.length,0);assert.equal(server.authRequests.length,0);await assertNoSourcePrivacy(page);
  console.log(`Onboarding seeds ${viewport.name}: property tolerance bounds and finest public neighborhood, exact-only seller fields, ambiguous ranges/towns and private-address protection passed.`);
 }catch(error){await screenshot(page,`onboarding-seeds-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}

async function verifyCrossTabAuth(browser,viewport){
 const {context,server}=await createFixture(browser,viewport),first=await context.newPage();first.setDefaultTimeout(10000);let second;
 try{
  await first.goto(origin+'/',{waitUntil:'domcontentloaded'});await first.locator('.landing-property-card').first().waitFor();
  await first.evaluate(async city=>{const {createDraft,saveDraft,prepareDraftForAuth}=await import('/onboarding.js');saveDraft(prepareDraftForAuth(createDraft('search',{title:'Több lapon folytatott keresés',type:'Lakás',locationIds:[city.id],locations:[city],minPrice:null,maxPrice:80,minArea:50,maxArea:null,minRooms:null,maxRooms:null,balcony:false,elevator:false},{editor:{locations:[city]}})));},city);
  await first.goto(origin+'/#register');await first.locator('#hosted-auth-form').waitFor();second=await context.newPage();await second.goto(origin+'/#register');await second.locator('#hosted-auth-form').waitFor();
  const key=(await draft(first)).creationRequestId;
  await second.evaluate(async()=>{const {connectApi}=await import('/api.js');await connectApi(location.origin,'onboarding-browser@example.test','BrowserOnboarding2026!');});
  await first.waitForFunction(()=>!localStorage.getItem('otthonra.onboarding.v1'));
  await first.locator('.page-heading').waitFor();await second.goto(origin+'/#searches',{waitUntil:'domcontentloaded'});await second.locator('.page-heading').waitFor();
  assert.equal(server.rows.size,1);assert.ok(server.creates.length>=1);assert.ok(server.creates.every(request=>request.body.creationRequestId===key));assert.equal(server.authRequests.length,1,'A session established in another tab resumes the saved draft');
  assert.equal(await draft(second),null);assert.equal(await rawDraft(first),null);assert.equal(await rawDraft(second),null);await first.reload({waitUntil:'domcontentloaded'});await first.locator('.page-heading').waitFor();assert.equal(await rawDraft(first),null,'An older open tab cannot restore a consumed draft');assert.deepEqual(server.unhandled,[]);
  console.log(`Onboarding session ${viewport.name}: registration/login in another tab resumes one stable owned creation and clears the completed draft.`);
 }catch(error){console.error('Cross-tab recovery state:',JSON.stringify({route:new URL(first.url()).hash,body:(await first.locator('#app').innerText()).slice(0,800),creates:server.creates.length,unhandled:server.unhandled}));await screenshot(first,`onboarding-tabs-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}

async function verifySignedInCreation(browser,viewport){
 for(const entry of ['public','workspace'])for(const kind of ['search','property']){
  const {context,server}=await createFixture(browser,viewport),page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
  try{
   await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});await page.locator('.landing-property-card').first().waitFor();
   await page.evaluate(async()=>{const {connectApi}=await import('/api.js');await connectApi(location.origin,'onboarding-browser@example.test','BrowserOnboarding2026!');});
   await page.reload({waitUntil:'domcontentloaded'});await page.locator('.landing-property-card').first().waitFor();assert.equal(server.authRequests.length,1);
   if(entry==='public'){
    if(kind==='search'){await openPropertyDetail(page,viewport);await interact(viewport,page.locator('#public-listing [data-action="public-listing-new-profile"][data-kind="search"]').first());}
    else{
     await openSearchDetail(page,viewport);await interact(viewport,page.locator('#public-listing .public-listing-actions [data-action="onboarding-start"][data-kind="property"]').first());const chooser=page.locator('.listing-entry-dialog');await chooser.waitFor();assert.equal(await chooser.locator('#listing-entry-title').innerText(),'Melyik ingatlanod lehet megfelelő ehhez a kereséshez?');assert.equal(server.entryRequests.at(-1).kind,'search');assert.equal(server.entryRequests.at(-1).key,searchSource);assert.equal(await page.locator('#entity-form').count(),0);assert.equal(server.creates.length,0);assert.deepEqual(server.activations,[]);await interact(viewport,chooser.locator('[data-action="close"]').last());await chooser.waitFor({state:'detached'});
     await interact(viewport,page.locator('#public-listing [data-action="public-listing-new-profile"][data-kind="property"]').first());
    }
   }
   else{
    await page.goto(origin+'/#'+(kind==='search'?'searches':'properties'),{waitUntil:'domcontentloaded'});const create=page.locator(`.page-heading [data-action="new"][data-kind="${kind}"]`);await create.waitFor();await interact(viewport,create);
   }
   await progress(page,0);assert.equal(new URL(page.url()).hash,'#onboarding');assert.equal(await page.locator('#onboarding-page #entity-form').count(),1);assert.equal(await page.locator('.modal,#sidebar,#hosted-auth-form').count(),0,'Every signed-in creation entry uses the standalone wizard');
   if(kind==='property')await choosePropertyType(page,'Lakás',locator=>interact(viewport,locator));
   // The retained generic creation control opens a blank standalone wizard;
   // the independent source chooser above must not activate or save anything.
   await pickLocation(page,viewport,'location','Debrecen',city.id);
   if(kind==='property'){await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('12');}
   if(kind==='search')await choosePropertyType(page,'Lakás',locator=>interact(viewport,locator));else await next(page,viewport,2);await progress(page,2);
   if(kind==='search'){await page.locator('#f-maxPrice').fill('80');await page.locator('#f-minArea').fill('50');}
   else{await page.locator('#f-price').fill('50');await page.locator('#f-area').fill('60');await page.locator('#f-wholeRooms').fill('2');await page.locator('#f-halfRooms').fill('1');await fillRequiredSellerAttributes(page,locator=>interact(viewport,locator));}
   await gotoStep(page,viewport,5);const title=`Saját ${entry} ${kind} ${viewport.name}`;await page.locator('#f-title').fill(title);const prepared=await draft(page);assert.equal(prepared.phase,'editing');assert.equal(prepared.kind,kind);assert.equal(server.creates.length,0);
   assert.equal(await page.locator('#editor-save').innerText(),'Létrehozás');assert.equal(await page.locator('#editor-save-top').innerText(),'Létrehozás');
   const uncertain=entry==='public'&&kind==='search';if(uncertain)server.failSave=1;
   await interact(viewport,page.locator('#editor-save-top'));
   if(uncertain){
    await page.locator('#onboarding-save-error').waitFor();const pending=await draft(page);assert.equal(pending.phase,'saving');assert.equal(pending.ownerId,server.user.id);assert.equal(pending.expectedEmail,undefined);assert.equal(pending.creationRequestId,prepared.creationRequestId);assert.equal(server.rows.size,1);assert.equal(await page.locator('#hosted-auth-form').count(),0);
    // The browser's pageshow event resumes the same authenticated receipt.
    await page.reload({waitUntil:'domcontentloaded'});
   }
   const discover=page.locator(`[data-action="discover-${kind}"]`);await discover.waitFor();assert.equal(new URL(page.url()).hash,kind==='search'?'#searches':'#properties');assert.equal(await page.locator('#hosted-auth-form,#entity-form').count(),0);assert.equal(await rawDraft(page),null);assert.equal(server.authRequests.length,1,'Final creation must use the current authenticated session');assert.equal(server.rows.size,1);assert.equal(server.creates.length,uncertain?2:1);assert.ok(server.creates.every(request=>request.body.creationRequestId===prepared.creationRequestId),'Retries use the same lifetime creation receipt');assert.equal([...server.rows.values()][0].title,title);assert.equal(server.active,null);assert.deepEqual(server.activations,[],'The shared completion popup waits for the discovery choice');
   await interact(viewport,discover);await page.waitForFunction(()=>location.hash==='#discover');assert.equal(server.activations.length,1);assert.equal(server.active.kind,kind);await page.reload({waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();assert.equal(server.creates.length,uncertain?2:1);assert.equal(await rawDraft(page),null,'A later workspace load cannot resurrect the consumed creation');assert.deepEqual(server.unhandled,[]);assert.deepEqual(errors,[]);
  }catch(error){await screenshot(page,`onboarding-signed-in-${entry}-${kind}-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
 }
 console.log(`Signed-in creation ${viewport.name}: both public and workspace entrypoints share the standalone wizard, direct creation, stable retry receipt and explicit discovery confirmation.`);
}

async function verifyListingEntryAuth(browser,viewport){
 for(const sourceKind of ['property','search']){
  const {context,server}=await createFixture(browser,viewport),page=await context.newPage();page.setDefaultTimeout(10000);let sibling;
  const targetKind=sourceKind==='property'?'search':'property',key=sourceKind==='property'?propertySource:searchSource;
  const own={id:targetKind==='search'?'20000000-0000-4000-8000-000000000091':'30000000-0000-4000-8000-000000000091',kind:targetKind,ownerId:server.user.id,title:targetKind==='search'?'A már feladott keresésem':'A már feladott ingatlanom',type:'Lakás',city:city.city,locationId:city.id,locationIds:[city.id],locations:[city],maxPrice:80000000,price:50000000,area:60,rooms:2,archived:false};
  server.rows.set('existing:'+targetKind,own);
  const option={profile:own,score:87,isExact:false,compatible:true,isActive:false,alreadyConnected:false,matchDetails:[{key:'rooms',label:'Szobaszám',expected:'Legalább 3 szoba',actual:'2 szoba',matches:false},{key:'area',label:'Alapterület',expected:'Legalább 50 m²',actual:'60 m²',matches:true}]};
  server.entries.set(sourceKind+':'+key,{kind:targetKind,active:null,alternatives:[option],total:1,connection:null,unavailableReason:null});
  try{
   await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});await page.locator('.landing-property-card').first().waitFor();
   const savedDraft=await page.evaluate(async pending=>{const drafts=await import('/onboarding.js');let value=drafts.createDraft('search',{title:'Másik, változatlan piszkozat',type:'Lakás',locationIds:['city:Szeged'],maxPrice:90});if(pending)value=drafts.prepareDraftForAuth(value);drafts.saveDraft(value);return localStorage.getItem('otthonra.onboarding.v1');},sourceKind==='property');
   const open=async()=>{if(sourceKind==='property'){await openPropertyDetail(page,viewport,key);await interact(viewport,page.locator('#public-listing .public-listing-actions [data-action="onboarding-start"]').first());}else{await openSearchDetail(page,viewport,key);await interact(viewport,page.locator('#public-listing .public-listing-actions [data-action="onboarding-start"][data-kind="property"]').first());}await page.locator('.listing-entry-dialog').waitFor();};
   await open();const guest=page.locator('.listing-entry-dialog');
   assert.equal((await guest.locator('[data-action="listing-entry-login"]').innerText()).trim(),sourceKind==='search'?'Az ingatlanom már szerepel a lakáspiac.com-on.':'Már regisztráltam a keresésemet a lakáspiac.com-on');
   assert.equal((await guest.locator('[data-action="listing-entry-new"]').innerText()).trim(),sourceKind==='search'?'Regisztrálom az ingatlanomat':'Regisztrálom a keresésemet');
   assert.equal(await page.locator('#entity-form,#hosted-auth-form').count(),0);assert.equal(await rawDraft(page),savedDraft,'Opening the gate preserves an unrelated draft');
   const before=page.url();await page.keyboard.press('Escape');await guest.waitFor({state:'detached'});assert.equal(page.url(),before,'Dismissing a source gate leaves its originating page in place');await open();
   await interact(viewport,page.locator('[data-action="listing-entry-login"]'));await page.locator('#hosted-auth-form').waitFor();
   const intent=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('otthonra.listing-entry.v1')));
   assert.deepEqual(Object.keys(intent).sort(),['createdAt','id','key','mode','sourceKind','targetKind']);assert.equal(intent.key,key);assert.equal(intent.sourceKind,sourceKind);assert.equal(intent.targetKind,targetKind);assert.equal(intent.mode,'login');
   assert.doesNotMatch(JSON.stringify(intent),/PRIVATE|ownerId|password|token|address|80000000/,'Authentication return state contains only the public source identity');
   await page.reload({waitUntil:'domcontentloaded'});await page.locator('#hosted-auth-form').waitFor();
   const authPage=sourceKind==='search'?(sibling=await context.newPage()):page;
   if(sibling){await sibling.goto(origin+'/#login',{waitUntil:'domcontentloaded'});await sibling.locator('#hosted-auth-form').waitFor();}
   await authPage.locator('#f-email').fill(server.user.email);await authPage.locator('#f-password').fill('BrowserOnboarding2026!');await interact(viewport,authPage.locator('#hosted-auth-form button[type="submit"]'));
   if(sibling){await page.bringToFront();await page.evaluate(()=>window.dispatchEvent(new Event('focus')));}
   await page.locator('.listing-entry-dialog [data-action="listing-entry-select"]').waitFor();
   assert.equal(await rawDraft(page),savedDraft,'Login return cannot consume or rewrite an unrelated draft');assert.equal(server.creates.length,0);assert.equal(server.activations.length,0,'Authentication alone never picks a profile');
   assert.equal(await page.locator('[data-action="listing-entry-more"]').count(),0,'One existing relevant profile needs no all-profiles picker');
   await interact(viewport,page.locator(`[data-action="listing-entry-score"][data-id="${own.id}"]`));await page.locator('.listing-entry-dialog.is-comparison').waitFor();
   assert.match(await page.locator('.listing-entry-dialog').innerText(),sourceKind==='search'?/Legalább 3 szoba/:/2 szoba/);assert.equal(server.activations.length,0,'Inspecting criteria does not activate the profile');
   await interact(viewport,page.locator('[data-action="listing-entry-score-back"]'));
   await interact(viewport,page.locator(`[data-action="listing-entry-select"][data-id="${own.id}"]`));await page.locator('#public-listing').waitFor();await page.locator('.listing-entry-dialog').waitFor({state:'detached'});
   assert.deepEqual(server.active,{kind:targetKind,id:own.id});assert.deepEqual(server.activations,[server.active]);assert.equal(server.creates.length,0,'Choosing an existing profile must never create a new entity');assert.equal(await rawDraft(page),savedDraft);
   const parsed=new URL(page.url());assert.ok(parsed.pathname.includes(key)||parsed.hash.includes(key),'Explicit selection opens the exact source listing');assert.deepEqual(server.unhandled,[]);
  }catch(error){await screenshot(page,`onboarding-entry-${sourceKind}-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
 }
 console.log(`Listing entry authentication ${viewport.name}: both roles, exact guest choices, cancellation, reload, sibling-tab login, retained drafts, criteria-only inspection and explicit existing-profile activation passed.`);
}

async function pickLocation(page,viewport,prefix,query,id){
 await page.locator(`#${prefix}-input`).fill(query);
 const option=page.locator(`#${prefix}-options [role="option"][data-location-id="${id}"]`);
 await option.waitFor();await interact(viewport,option);
}
async function showLanding(page){await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});await assertFreshLanding(page);}
async function assertNoReplacementPrompt(page){assert.equal(await page.locator('[data-action="onboarding-replace"],[data-action="onboarding-resume"]').count(),0,'Starting a draft never asks whether to replace another one');}

async function verifyDraftOrigins(browser,viewport){
 const {context,server}=await createFixture(browser,viewport),page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
 try{
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await page.locator('.landing-property-card').first().waitFor();
  await startPropertySourceDraft(page,viewport);await progress(page,0);await choosePropertyType(page,'Lakás',locator=>interact(viewport,locator));await progress(page,2);
  await page.locator('#f-maxPrice').fill('97');await gotoStep(page,viewport,5);await page.locator('#f-title').fill('Saját megőrzött keresésem');await gotoStep(page,viewport,3);
  const original=await draft(page);assert.equal(original.origin.key,propertySource);
  await showLanding(page);await page.locator('#landing-recent-search').waitFor();assert.match(await page.locator('#landing-recent-search').innerText(),/Legutóbbi keresésed/);
  assert.match(await page.locator('#landing-recent-search').innerText(),/Saját megőrzött keresésem/);
  const recentGeometry=await page.evaluate(()=>{const form=document.getElementById('landing-search-form').getBoundingClientRect(),recent=document.getElementById('landing-recent-search').getBoundingClientRect();return {form:form.bottom,recent:recent.top,centerOffset:Math.abs(form.left+form.width/2-recent.left-recent.width/2)};});
  assert.ok(recentGeometry.recent>=recentGeometry.form-1,'The recent search is directly below the landing search');
  assert.ok(recentGeometry.centerOffset<=2,'The recent draft stays centered beneath the search at every viewport');
  await interact(viewport,page.locator('#landing-recent-search-resume'));await progress(page,3);assert.equal((await draft(page)).id,original.id);assert.equal(await page.locator('#f-maxPrice').inputValue(),'97');
  await showLanding(page);
  // A different entity occupies the old first slot; the original moves and changes price.
  const same=server.landing.properties[0],other={...structuredClone(same),sourceKey:publicSourceKey('property','d'),key:'property-1'};
  same.key='property-2';same.price=80000000;same.prefill.price=80000000;server.landing.properties=[other,same];
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('.landing-property-card').first().waitFor();
  await startPropertySourceDraft(page,viewport,propertySource);await progress(page,3);await assertNoReplacementPrompt(page);
  assert.equal((await draft(page)).id,original.id,'Stable entity identity, not card position or changed price, resumes the draft');assert.equal(await page.locator('#f-maxPrice').inputValue(),'97');assert.equal(await page.locator('#f-title').inputValue(),'Saját megőrzött keresésem');
  await showLanding(page);await startPropertySourceDraft(page,viewport,other.sourceKey);await progress(page,0);await assertNoReplacementPrompt(page);
  const replacement=await draft(page);assert.notEqual(replacement.id,original.id,'A different, otherwise identical listing starts a new draft');assert.equal(replacement.origin.key,other.sourceKey);assert.equal(await page.locator('#f-maxPrice').inputValue(),'55');
  await showLanding(page);await startSearchSourceDraft(page,viewport,searchSource);await progress(page,0);await assertNoReplacementPrompt(page);
  await choosePropertyType(page,'Lakás',locator=>interact(viewport,locator));await progress(page,1);
  const seller=await draft(page);assert.equal(seller.kind,'property');assert.notEqual(seller.id,replacement.id);assert.equal(seller.origin.key,searchSource);
  await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('1');await next(page,viewport,2);await page.locator('#f-price').fill('123');await next(page,viewport,3);
  await showLanding(page);assert.equal(await page.locator('#landing-recent-search').count(),0,'An unfinished seller property is not presented as a recent search');
  server.landing.searches.reverse();server.landing.searches.forEach((item,index)=>item.key=`search-${index+1}`);
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('.landing-search-card').first().waitFor();await startSearchSourceDraft(page,viewport,searchSource);await progress(page,3);
  assert.equal((await draft(page)).id,seller.id);assert.equal(await page.locator('#f-price').inputValue(),'123','A repeated search teaser preserves the owner-entered property fields');
  await showLanding(page);await pickLocation(page,viewport,'landing-location','Debrecen',city.id);await pickLocation(page,viewport,'landing-location','Szeged',otherCity.id);await interact(viewport,page.locator('#landing-search-form button[type="submit"]'));await progress(page,1);await assertNoReplacementPrompt(page);
  const locationsDraft=await draft(page);assert.notEqual(locationsDraft.id,seller.id);assert.equal(await page.locator('#f-type').inputValue(),'');
  await gotoStep(page,viewport,0);await pickLocation(page,viewport,'location','Vénkert',quarter.id);await removeSelectedLocation(page,otherCity.id,locator=>interact(viewport,locator));await choosePropertyType(page,'Lakás',locator=>interact(viewport,locator));await progress(page,2);await page.locator('#f-maxPrice').fill('111');await page.locator('#f-minArea').fill('50');await next(page,viewport,3);
  await showLanding(page);await pickLocation(page,viewport,'landing-location','Vénkert',quarter.id);await pickLocation(page,viewport,'landing-location','Debrecen',city.id);await interact(viewport,page.locator('#landing-search-form button[type="submit"]'));await progress(page,1);
  assert.equal((await draft(page)).id,locationsDraft.id,'Exact current locations resume even when reordered or edited since the original seed');assert.equal(await page.locator('#f-maxPrice').inputValue(),'111');
  await showLanding(page);await pickLocation(page,viewport,'landing-location','Debrecen',city.id);await interact(viewport,page.locator('#landing-search-form button[type="submit"]'));await progress(page,1);await assertNoReplacementPrompt(page);
  const changed=await draft(page);assert.notEqual(changed.id,locationsDraft.id);assert.deepEqual(changed.data.locationIds,[city.id]);assert.equal(await page.locator('#f-type').inputValue(),'');
  await showLanding(page);const second=await context.newPage();await second.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});await second.locator('#landing-recent-search').waitFor();
  await startSearchSourceDraft(page,viewport);await progress(page,0);await second.locator('#landing-recent-search').waitFor({state:'detached'});
  await showLanding(page);await page.goto(origin+'/otthonkeresoknek/',{waitUntil:'domcontentloaded'});await interact(viewport,page.locator('.campaign-hero-copy .campaign-primary'));await progress(page,0);assert.equal(await rawDraft(page),null,'An untouched blank search must not be persisted');assert.equal(await second.locator('#landing-recent-search').count(),0,'A second tab must not advertise an empty search');
  await pickLocation(page,viewport,'location','Debrecen',city.id);await second.locator('#landing-recent-search').waitFor();
  await interact(viewport,page.locator('[data-action="onboarding-abandon"]'));await assertFreshLanding(page);await second.locator('#landing-recent-search').waitFor({state:'detached'});
  await second.close();
  await page.evaluate(async()=>{const {createDraft,saveDraft}=await import('/onboarding.js');saveDraft(createDraft('search',{title:'Lejárt keresésem',type:'Lakás',locationIds:['city:Debrecen']},{now:Date.now()-8*86400000}));});
  await page.reload({waitUntil:'domcontentloaded'});await assertFreshLanding(page);assert.equal(await page.locator('#landing-recent-search').count(),0);assert.equal(await rawDraft(page),null,'An expired recent search is removed rather than offered');
  assert.equal(server.creates.length,0);assert.equal(server.authRequests.length,0);assert.deepEqual(server.unhandled,[]);assert.deepEqual(errors,[]);
  console.log(`Onboarding origins ${viewport.name}: stable entity/source identity, automatic same-source resume and replacement, current location-set matching, recent search layout/resume, cross-tab updates and expiry passed.`);
 }catch(error){await screenshot(page,`onboarding-origins-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
async function verifyEmailAccount(browser,viewport){
 const {context,server}=await createFixture(browser,viewport),page=await context.newPage();page.setDefaultTimeout(10000);const token='f'.repeat(64);server.verificationRequired=true;
 try{
  await page.goto(origin+'/#register',{waitUntil:'domcontentloaded'});await page.locator('#hosted-auth-form').waitFor();
  await page.evaluate(async city=>{const {createDraft,prepareDraftForAuth,saveDraft}=await import('/onboarding.js');saveDraft(prepareDraftForAuth(createDraft('search',{title:'Kóddal megerősített keresés',type:'Lakás',locationIds:[city.id],locations:[city],maxPrice:80,minArea:50,minRooms:2},{editor:{locations:[city]}})));},city);await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#f-name').fill('Kód');await page.locator('#f-phone').fill('+36 30 555 0148');await page.locator('#f-email').fill(server.user.email);await page.locator('#f-password').fill('BrowserOnboarding2026!');await interact(viewport,page.locator('#hosted-auth-form button[type="submit"]'));await page.locator('#email-verification-form').waitFor();assert.equal(server.privateReads.length,0);assert.equal(server.creates.length,0);const saved=await rawDraft(page);assert.equal((await draft(page)).expectedEmail,undefined);
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#email-verification-form').waitFor();assert.equal(server.privateReads.length,0,'Reloading a pending account does not read the private workspace');assert.equal(await rawDraft(page),saved);assert.equal(server.codeRequests.length,0,'Rendering never submits a code');assert.equal(await page.locator('#email-verification-form').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,'The code and paste controls fit this viewport');await screenshot(page,`email-code-view-${viewport.name}.png`);
  assert.equal(await page.locator('#email-code-page .modal-actions').count(),0,'The verification view has no alternative-account or home footer buttons');
  const pendingSession=await page.evaluate(()=>localStorage.getItem('otthonra.api')),pendingGuard=await page.evaluate(()=>sessionStorage.getItem('otthonra.email-code-draft.v1'));
  await interact(viewport,page.locator('#email-code-page .site-brand'));await page.locator('#landing-location-input').waitFor();assert.equal(new URL(page.url()).hash,'#landing');assert.equal(await page.locator('#landing-session-nav .landing-login').count(),1);assert.equal(await page.locator('#landing-session-nav .avatar').count(),0);
  await page.locator('#landing-location-input').fill('Debrecen');await page.locator('#landing-location-input').evaluate(input=>{input.dataset.lifecycleProbe='preserved';});await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('pageshow'));});assert.equal(await page.locator('#landing-location-input').inputValue(),'Debrecen');assert.equal(await page.locator('#landing-location-input').getAttribute('data-lifecycle-probe'),'preserved');assert.equal(new URL(page.url()).hash,'#landing');
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#landing-location-input').waitFor();assert.equal(new URL(page.url()).hash,'#landing');
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await page.locator('#landing-location-input').waitFor();assert.equal(new URL(page.url()).hash,'');assert.equal(server.privateReads.length,0);assert.equal(server.creates.length,0);assert.equal(server.codeRequests.length,0);assert.equal(await rawDraft(page),saved);assert.equal(await page.evaluate(()=>localStorage.getItem('otthonra.api')),pendingSession);assert.equal(await page.evaluate(()=>sessionStorage.getItem('otthonra.email-code-draft.v1')),pendingGuard);
  await interact(viewport,page.locator('#landing-session-nav .landing-login'));await page.locator('#hosted-auth-form').waitFor();assert.equal(new URL(page.url()).hash,'#login','Normal public sign-in remains accessible');await page.locator('#f-email').fill('another-account@example.test');await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('pageshow'));});assert.equal(await page.locator('#f-email').inputValue(),'another-account@example.test','Returning to the tab preserves typed login credentials');
  await page.goto(origin+'/#verify-email',{waitUntil:'domcontentloaded'});await page.locator('#email-verification-form').waitFor();assert.equal(server.privateReads.length,0);assert.equal(server.creates.length,0);
  const code=page.locator('#email-verification-code');assert.equal(await code.getAttribute('autocomplete'),'one-time-code');assert.equal(await code.getAttribute('inputmode'),'numeric');assert.equal(await page.locator('label[for="email-verification-code"] .required-marker').count(),1,'The code field has one required marker');await code.fill('654321');await interact(viewport,page.locator('#email-verification-form button[type="submit"]'));await page.getByText('A kód hibás vagy lejárt.',{exact:true}).waitFor();assert.equal(await code.inputValue(),'654321');assert.equal(server.creates.length,0);assert.equal(server.privateReads.length,0);
  await code.fill('123456');await interact(viewport,page.locator('#email-verification-form button[type="submit"]'));await page.locator('[data-action="discover-search"]').waitFor();assert.equal(server.rows.size,1);assert.equal(server.creates.length,1);assert.equal(await rawDraft(page),null);assert.ok(server.privateReads.length>0);await interact(viewport,page.locator('.modal [data-action="close"]').last());
  await page.goto(origin+'/#reset-password?token='+token,{waitUntil:'domcontentloaded'});await page.locator('#email-action-form').waitFor();const before=server.emailActions.length;assert.equal(before,0);await page.locator('#email-action-password').fill('abcdef');await page.locator('#email-action-repeat').fill('ghijkl');await interact(viewport,page.locator('#email-action-form button[type="submit"]'));assert.equal(server.emailActions.length,before);assert.equal(await page.locator('#email-action-repeat').evaluate(e=>e.validity.customError),true);
  server.failReset=true;await page.locator('#email-action-repeat').fill('abcdef');await interact(viewport,page.locator('#email-action-form button[type="submit"]'));await page.getByText('Ez a hivatkozás már nem érvényes.',{exact:true}).waitFor();assert.equal(await page.locator('#email-action-password').inputValue(),'abcdef');server.failReset=false;await interact(viewport,page.locator('#email-action-form button[type="submit"]'));await page.getByText('Elmentettük az új jelszavadat. Jelentkezz be vele.',{exact:true}).waitFor();assert.equal(new URL(page.url()).hash,'#reset-password');assert.ok(server.emailActions.every(request=>!request.authorization),'Public password actions do not reuse the signed-in account token');
  server.verificationRequired=true;await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.locator('#email-verification-form').waitFor();await page.getByText('Add meg a(z) '+server.user.email+' címre küldött hatjegyű kódot.',{exact:true}).waitFor();assert.equal(new URL(page.url()).hash,'#verify-email');const legacyReads=server.privateReads.length;await page.reload({waitUntil:'domcontentloaded'});await page.locator('#email-verification-form').waitFor();assert.equal(server.privateReads.length,legacyReads,'A restored legacy403 pending session stays on the code screen without further private reads');assert.deepEqual(server.unhandled,[]);
  console.log(`Email account ${viewport.name}: same-tab code, public home navigation and pending reload with zero private reads, invalid-code recovery, original draft completion and anonymous password reset passed.`);
 }catch(error){await screenshot(page,`email-account-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
// Clipboard permission is mocked so this browser case cannot create a permission prompt or read a real clipboard.
async function verifyEmailClipboardReturn(browser,viewport){
 const {context,server}=await createFixture(browser,viewport);server.verificationRequired=true;
 await context.addInitScript(({origin,user})=>{
  localStorage.setItem('otthonra.api',JSON.stringify({baseUrl:origin,token:'pending-browser-session',verificationRequired:true,pendingUser:{id:user.id,email:user.email},deliveryAvailable:true}));
  globalThis.__emailClipboard={permission:'granted',text:'123 456',queries:0,reads:0};
  const query=navigator.permissions.query.bind(navigator.permissions);Object.defineProperty(navigator.permissions,'query',{configurable:true,value:async descriptor=>{if(descriptor.name!=='clipboard-read')return query(descriptor);__emailClipboard.queries++;return{state:__emailClipboard.permission};}});
  Object.defineProperty(navigator.clipboard,'readText',{configurable:true,value:async()=>{__emailClipboard.reads++;return __emailClipboard.text;}});
 },{origin,user:server.user});
 const page=await context.newPage();page.setDefaultTimeout(10000);
 try{
  await page.goto(origin+'/#verify-email',{waitUntil:'domcontentloaded'});await page.locator('#email-verification-form').waitFor();await page.bringToFront();assert.deepEqual(await page.evaluate(()=>({reads:__emailClipboard.reads,queries:__emailClipboard.queries})),{reads:0,queries:0},'Rendering never reads the clipboard');
  // System headless Chromium keeps every page focused and emits no lifecycle
  // events on bringToFront (see the focused/visible browser probe). Simulate the
  // OS return event while retaining the browser's real focus/visibility guards.
  const returnToCode=()=>page.evaluate(()=>{if(document.visibilityState!=='visible'||!document.hasFocus())throw new Error('The verification page must be focused and visible');window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));});
  for(const [index,permission]of ['prompt','denied','granted'].entries()){
   await page.evaluate(permission=>{__emailClipboard.permission=permission;document.getElementById('email-verification-code').value='';},permission);await returnToCode();await page.waitForFunction(count=>__emailClipboard.queries>=count,index+1);
   if(permission==='granted')await page.waitForFunction(()=>document.getElementById('email-verification-code')?.value==='123456');else await pause(100);
   assert.equal(await page.locator('#email-verification-code').inputValue(),permission==='granted'?'123456':'');assert.equal(await page.evaluate(()=>__emailClipboard.reads),permission==='granted'?1:0,'Prompt/denied permission cannot start a clipboard read');assert.equal(server.codeRequests.length,0,'Automatic fill never submits verification');assert.notEqual(await page.evaluate(()=>document.activeElement?.id),'email-verification-code','Automatic fill does not focus the input or open a keyboard');
  }
  await page.locator('#email-verification-code').fill('654321');const counts=await page.evaluate(()=>({reads:__emailClipboard.reads,queries:__emailClipboard.queries}));await returnToCode();await pause(100);assert.equal(await page.locator('#email-verification-code').inputValue(),'654321');assert.deepEqual(await page.evaluate(()=>({reads:__emailClipboard.reads,queries:__emailClipboard.queries})),counts,'A typed value is not read over or replaced on return');assert.equal(server.creates.length,0);assert.equal(server.privateReads.length,0);assert.equal(server.codeRequests.length,0);assert.deepEqual(server.unhandled,[]);console.log(`Email clipboard return ${viewport.name}: granted-only explicit return events fill an empty visible focused field; prompt/denied/typed values never read or submit.`);
 }catch(error){console.error('Clipboard return state '+viewport.name+': '+JSON.stringify(await page.evaluate(()=>({visibility:document.visibilityState,focused:document.hasFocus(),reads:globalThis.__emailClipboard?.reads,queries:globalThis.__emailClipboard?.queries,permission:globalThis.__emailClipboard?.permission,fieldLength:document.getElementById('email-verification-code')?.value.length})).catch(()=>({unavailable:true}))));await screenshot(page,`email-clipboard-return-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}

function selectedScenarios(variable,values,key){
 const requested=process.env[variable];if(requested===undefined)return values;
 const names=new Set(requested.split(',').map(value=>value.trim()).filter(Boolean)),known=new Set(values.map(key));
 if(!names.size||[...names].some(name=>!known.has(name)))throw new Error(`${variable} must list known names: ${[...known].join(', ')}`);
 return values.filter(value=>names.has(key(value)));
}
const selectedViewports=selectedScenarios('ONBOARDING_VIEWPORTS',viewports,value=>value.name),selectedVerifications=selectedScenarios('ONBOARDING_CASES',[verifyWizardAuth,verifyTeaserSeeds,verifyCrossTabAuth,verifyDraftOrigins,verifyListingEntryAuth,verifySignedInCreation,verifyEmailAccount,verifyEmailClipboardReturn],value=>value.name);
const browser=await chromium.launch({headless:true});let failures=0;
try{for(const viewport of selectedViewports)for(const verify of selectedVerifications){try{await verify(browser,viewport);}catch(error){failures++;console.error(`${verify.name} ${viewport.name}: ${error.stack||error}`);}}}finally{await browser.close();}
if(failures)process.exitCode=1;
