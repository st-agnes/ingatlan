/** Neighborhood search and private address UI with real modules and a mocked geocoding API. */
import {mockMapTiles} from './map-browser-network.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fillRequiredSellerAttributes,setAttributeChoice,assertAddressPrivacyControls,editorField,editorSave,editorStep,removeSelectedLocation,choosePropertyType,fillRoomBound} from './editor-browser-helpers.mjs';
import {getLocation,searchLocations} from '../dist/locations.js';
import {propertyAddressResponse} from './postal-address-browser-fixtures.mjs';

const modulePath=process.env.PLAYWRIGHT_MODULE;
const playwrightUrl=modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href;
const {chromium}=await import(playwrightUrl);
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const screenshots=resolve('.local/browser-tests/screenshots');
const viewports=[{name:'desktop',width:1280,height:900,touch:false},{name:'tablet',width:800,height:1100,touch:true},{name:'mobile',width:390,height:844,touch:true}];
const demoState=page=>page.evaluate(async()=>(await import('/model.js')).model.getState());
const apiState=page=>page.evaluate(async()=>(await import('/api.js')).getModel().getState());
async function contextFor(browser,viewport){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});
 await mockMapTiles(context);
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());
 await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 return context;
}
async function query(page,value){await (await editorField(page,'#location-input')).fill(value);await page.locator('#location-options').waitFor({state:'visible'});await page.waitForFunction(()=>{const list=document.getElementById('location-options');return list&&!list.hidden&&list.getAttribute('aria-busy')!=='true';});}
async function choose(page,interact,id){await interact(page.locator(`#location-options [data-location-id="${id}"]`));assert.equal(await page.locator('#location-input').inputValue(),'');}
async function openNew(page,interact,kind){await page.goto(`${origin}/#${kind==='property'?'properties':'searches'}`,{waitUntil:'domcontentloaded'});await interact(page.locator(`.page-heading [data-action="new"][data-kind="${kind}"]`));await page.locator('#onboarding-page #entity-form').waitFor();await page.locator('#editor-step-0').waitFor({state:'visible'});assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'),'0');}
async function fits(page,selector='#onboarding-page'){const box=await page.locator(selector).evaluate(element=>({width:element.clientWidth,scrollWidth:element.scrollWidth}));assert.ok(box.scrollWidth<=box.width+1,'Names and address controls must fit their visible container');}
async function closeEditor(page,interact){await interact(page.locator('#onboarding-page [data-action="editor-cancel"]').first());await page.locator('#entity-form').waitFor({state:'detached'});}
async function closeModal(page,interact){await interact(page.locator('.modal-close'));await page.locator('.modal').waitFor({state:'detached'});}

async function searchFlow(browser,viewport){
 const context=await contextFor(browser,viewport),page=await context.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
 const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await openNew(page,interact,'search');
  assert.equal(await page.locator('.editor-progress li').count(),6);
  const quarters=await page.evaluate(async()=>{
   const {searchLocations}=await import('/locations.js');
   return ['Újlipótváros','Békásmegyer'].map(query=>searchLocations(query,50).find(location=>location.kind==='neighborhood'&&location.city==='Budapest'));
  });
  assert.ok(quarters.every(Boolean),'Both established Budapest quarters must be in the imported catalog');
  for(const quarter of quarters){
   await query(page,quarter.label);
   const option=page.locator(`[data-location-id="${quarter.id}"]`);
   assert.match(await option.innerText(),/Városrész/);
   assert.ok((await option.innerText()).includes(quarter.label));
   await choose(page,interact,quarter.id);
  }
  await query(page,'Solymár');await choose(page,interact,'city:Solymár');
  assert.equal(await page.locator('#location-chips .location-chip').count(),3);
  assert.equal(await page.locator('#location-chips .location-kind-badge').count(),2);
  await query(page,'Debrecen');
  const input=page.locator('#location-input'),list=page.locator('#location-options');
  const geometry=await page.evaluate(()=>({input:document.getElementById('location-input').getBoundingClientRect().toJSON(),list:document.getElementById('location-options').getBoundingClientRect().toJSON()}));
  assert.ok(geometry.list.top>=geometry.input.bottom,'Suggestions must open below the typed query');
  await interact(page.locator('#editor-heading-0'));assert.equal(await list.isHidden(),true);assert.equal(await input.inputValue(),'Debrecen');
  assert.equal(await page.locator('#location-chips .location-chip').count(),3,'Outside dismissal must not select');
  await input.focus();await list.waitFor({state:'visible'});await input.press('Escape');assert.equal(await list.isHidden(),true);
  await input.fill('');
  const title=`Városrészek és település – ${viewport.name}`;await choosePropertyType(page,'Lakás',interact);
  await (await editorField(page,'#f-maxPrice')).fill('130');await (await editorField(page,'#f-minArea')).fill('40');await fillRoomBound(page,'minRooms','1',interact);
  await (await editorField(page,'input[name="heatingTypes"][value="Hőszivattyú"]')).check();
  await fits(page);await (await editorField(page,'#f-title')).fill(title);await editorSave(page,interact);
  await page.getByRole('heading',{name:'Elkészült a keresésed.',exact:true}).waitFor();
  let saved=(await demoState(page)).searches.find(item=>item.title===title);assert.ok(saved);
  assert.deepEqual(saved.locationIds,[quarters[0].id,quarters[1].id,'city:Solymár']);
  const previousActive=(await demoState(page)).active;
  await interact(page.locator('.search-created-actions [data-action="close"]'));
  assert.deepEqual((await demoState(page)).active,previousActive);
  await page.reload({waitUntil:'domcontentloaded'});
  await interact(page.locator(`[data-action="edit"][data-kind="search"][data-id="${saved.id}"]`));
  assert.equal(await page.locator('#location-chips .location-kind-badge').count(),2);
  assert.equal(await (await editorField(page,'input[name="heatingTypes"][value="Hőszivattyú"]')).isChecked(),true);
  await editorStep(page,0,interact);await removeSelectedLocation(page,quarters[1].id,interact);
  await query(page,'Budapest 13');await choose(page,interact,'district:Budapest:13');
  await editorSave(page,interact);await page.locator('#entity-form').waitFor({state:'detached'});
  assert.equal(await page.locator('.search-created-actions').count(),0,'Editing must not reopen creation confirmation');
  saved=(await demoState(page)).searches.find(item=>item.id===saved.id);
  assert.deepEqual(saved.locationIds,[quarters[0].id,'city:Solymár','district:Budapest:13']);
  assert.deepEqual(saved.heatingTypes,['Hőszivattyú']);
  await interact(page.locator(`[data-action="activate-one"][data-kind="search"][data-id="${saved.id}"]`));
  await page.locator(`#workspace-active-profile[data-active-kind="search"][data-active-id="${saved.id}"]`).waitFor();await interact(page.locator('#workspace-profile-summary'));
  await page.locator(`.criteria-summary[data-kind="search"][data-id="${saved.id}"]`).waitFor();
  assert.equal(await page.locator('[data-summary-field="locationIds"] .location-kind-badge').count(),1);
  const locationSummary=await page.locator('[data-summary-field="locationIds"]').innerText();for(const id of saved.locationIds)assert.ok(locationSummary.includes(getLocation(id).label),`The active search overview retains the selected place ${id}`);
  await fits(page,'.criteria-summary');assert.deepEqual(errors,[]);
  console.log(`Neighborhood browser ${viewport.name}: multiple quarters + town, dismissal, persisted edit and summary passed.`);
 }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`neighborhood-search-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}
 finally{await context.close();}
}

async function addressFlow(browser,viewport){
 const context=await contextFor(browser,viewport);
 await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({status:200,contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
 await context.addInitScript(({origin})=>localStorage.setItem('otthonra.api',JSON.stringify({baseUrl:origin,token:'mock-private-address-session'})),{origin});
 let active={kind:'search',id:'mock-search'},attempts=0,releaseFailure;
 const failureGate=new Promise(resolve=>{releaseFailure=resolve;});
 const owner={id:'mock-owner',name:'Teszt Anna',email:'anna@example.test',accountType:'private'};
 const properties=[{id:'legacy-property',ownerId:owner.id,title:'Korábbi című ingatlan',locationId:'city:Debrecen',city:'Debrecen',type:'Lakás',price:65000000,area:60,wholeRooms:2,halfRooms:0,rooms:2,address:'Korábban megadott cím 3.'}];
 const search={id:'mock-search',ownerId:owner.id,title:'Teszt keresés',locationIds:['city:Debrecen'],type:'Lakás',maxPrice:130000000,minArea:40,minRooms:2};
 const writes=[];
 await context.route(`${origin}/api/**`,async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname;
  const reply=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  if(path==='/api/locations')return reply(searchLocations(url.searchParams.get('q'),Number(url.searchParams.get('limit'))||12,{kind:url.searchParams.get('kind')||'search'}));
  if(path==='/api/streets')return reply([]);
  if(path==='/api/property-address/validate'&&request.method()==='POST'){const result=propertyAddressResponse(request.postDataJSON());return reply(result.body,result.status);}
  if(path==='/api/me')return reply({...owner,credits:100});
  if(path==='/api/me/entities')return reply({active,properties,searches:[search],decisions:[]});
  if(path==='/api/credits/ledger'||path==='/api/matches')return reply([]);
  if(path==='/api/feedback/pending')return reply({feedbackPrompt:null});
  if(path==='/api/test/feedback-scenario')return reply({available:false});
  if(path==='/api/feed')return reply({active,items:[],stage:'empty'});
  if(path==='/api/me/active'){active=request.postDataJSON();return reply(active);}
  if(path==='/api/properties'&&request.method()==='POST'){
   const data=request.postDataJSON();writes.push(data);attempts++;
   if(attempts===1){await failureGate;return reply({message:'A címellenőrző szolgáltatás átmenetileg nem érhető el. Próbáld újra.'},502);}
   const saved={...data,id:'saved-private-property',ownerId:owner.id,neighborhood:'Újlipótváros',neighborhoodId:'mock-derived-quarter',addressDetails:{street:data.street,houseNumber:data.houseNumber,postalCode:'1137',latitude:47.519,longitude:19.052,geocodedAt:'2026-11-16T12:00:00Z',provider:'google'}};
   properties.push(saved);return reply(saved,201);
  }
  return reply({message:`Unexpected mock endpoint: ${path}`},404);
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
 const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await openNew(page,interact,'property');await choosePropertyType(page,'Lakás',interact);
  await query(page,'Újlipótváros');assert.equal(await page.locator('[data-location-id^="neighborhood:"]').count(),0,'A property never selects a quarter');
  await query(page,'Budapest 13');await choose(page,interact,'district:Budapest:13');
  assert.equal(await page.locator('input[name="neighborhood"],input[name="latitude"],input[name="longitude"]').count(),0);
  await interact(page.locator('#editor-next'));assert.equal(await page.locator('#editor-step-1').isVisible(),true);assert.equal(await page.locator('#f-street').evaluate(element=>element.validity.valid),false);
  await page.locator('#f-street').fill('Pozsonyi út');await interact(page.locator('#editor-next'));assert.equal(await page.locator('#editor-step-1').isVisible(),true);assert.equal(await page.locator('#f-houseNumber').evaluate(element=>element.validity.valid),false);
  await page.locator('#f-houseNumber').fill('12/A');assert.equal(await page.locator('#f-houseNumber').getAttribute('type'),'text');
  await assertAddressPrivacyControls(page,interact,{city:'Budapest 13',locationId:'district:Budapest:13'});
  await interact(page.locator('#editor-next'));await page.locator('#editor-step-2').waitFor({state:'visible'});assert.equal(await page.locator('#editor-step-2').isVisible(),true,'A complete address advances without asking for a postcode');
  await editorStep(page,1,interact);assert.equal(await page.locator('#property-street-edit').isVisible(),true,'A complete street returns as a compact editable selection');
  await editorField(page,'#f-street',interact);assert.equal(await page.locator('#f-street').isVisible(),true,'The edit control restores the street input for address changes');
  const geometry=await page.locator('#f-street,#f-houseNumber').evaluateAll(inputs=>inputs.map(input=>{const box=input.getBoundingClientRect();return{left:box.left,right:box.right,width:box.width};}));
  assert.equal(geometry.length,2,'The user enters street and house number, without an additional postcode field');
  assert.ok(geometry.every(box=>box.width>=100&&box.left>=0&&box.right<=viewport.width),'Both address fields remain readable inside the viewport');
  await editorStep(page,2,interact);await (await editorField(page,'#f-price')).fill('85');await (await editorField(page,'#f-area')).fill('65');await (await editorField(page,'#f-wholeRooms')).fill('2');await (await editorField(page,'#f-halfRooms')).fill('1');
  await fillRequiredSellerAttributes(page,interact);await setAttributeChoice(page,'insulated','false',interact);
  await fits(page);await (await editorField(page,'#f-title')).fill(`Pontos című otthon – ${viewport.name}`);await editorSave(page,interact);
  await page.locator('#onboarding-save-panel').waitFor();assert.match(await page.locator('#onboarding-save-panel [role="status"]').innerText(),/Mentés folyamatban/);assert.equal(await page.locator('[data-action="discover-property"]').count(),0,'The shared save page cannot offer discovery before acknowledgement');
  assert.equal(properties.length,1,'A pending provider response must not announce a saved profile');
  releaseFailure();await page.locator('#onboarding-save-error').waitFor();
  assert.match(await page.locator('#onboarding-save-error').innerText(),/címellenőrző/);assert.equal(await page.locator('[data-action="onboarding-save-retry"]').isEnabled(),true);
  const pendingDraft=await page.evaluate(async()=>(await import('/onboarding.js')).loadDraft());assert.equal(pendingDraft.phase,'saving');assert.equal(pendingDraft.completedData.street,'Pozsonyi út');assert.equal(pendingDraft.completedData.houseNumber,'12/A');assert.equal(properties.length,1);
  await interact(page.locator('[data-action="onboarding-save-retry"]'));await page.getByRole('heading',{name:'Elkészült az ingatlanhirdetésed.',exact:true}).waitFor();assert.equal(await page.locator('#entity-form').count(),0);
  assert.equal(writes.length,2);assert.equal(writes[1].street,'Pozsonyi út');assert.equal(writes[1].houseNumber,'12/A');assert.equal(writes[1].postalCode??'','');assert.equal(writes[1].hideStreet,true);assert.equal(writes[1].hideHouseNumber,true);
  assert.equal(writes[0].creationRequestId,pendingDraft.creationRequestId);assert.equal(writes[1].creationRequestId,pendingDraft.creationRequestId,'Provider retry retains the same creation receipt');assert.equal(await page.evaluate(()=>localStorage.getItem('otthonra.onboarding.v1')),null,'The acknowledged property creation clears its pending draft');
  for(const key of ['latitude','longitude','neighborhood','neighborhoodId'])assert.equal(Object.hasOwn(writes[1],key),false,`Client must not invent ${key}`);
  const saved=(await apiState(page)).properties.find(item=>item.id==='saved-private-property');assert.ok(saved);assert.equal(saved.insulated,false);
  await interact(page.locator('.search-created-actions [data-action="close"]'));
  await interact(page.locator('[data-action="edit"][data-id="saved-private-property"]'));await editorStep(page,1,interact);assert.equal(await page.locator('#f-street').inputValue(),'Pozsonyi út');assert.equal(await page.locator('#f-houseNumber').inputValue(),'12/A');assert.equal(await page.locator('#f-postalCode').getAttribute('type'),'hidden');assert.equal(saved.addressDetails.postalCode,'1137','The derived/legacy postcode remains in owner-only address metadata');assert.equal(await page.locator('#f-postalCode').inputValue(),'1137','The editor retains the derived code without exposing an extra form field');assert.match(await page.locator('.derived-neighborhood').innerText(),/Újlipótváros/);await closeEditor(page,interact);
  await interact(page.locator('[data-action="activate-one"][data-id="saved-private-property"]'));await page.locator('#workspace-active-profile[data-active-kind="property"][data-active-id="saved-private-property"]').waitFor();await interact(page.locator('#workspace-profile-summary'));await page.locator('.criteria-summary[data-kind="property"][data-id="saved-private-property"]').waitFor();
  assert.match(await page.locator('[data-summary-field="address"]').innerText(),/1137.*Pozsonyi út 12\/A/);assert.match(await page.locator('[data-summary-field="neighborhood"]').innerText(),/Újlipótváros/);assert.doesNotMatch(await page.locator('.criteria-summary').innerText(),/47\.519|19\.052/);await fits(page,'.criteria-summary');await closeModal(page,interact);
  await page.goto(`${origin}/#properties`,{waitUntil:'domcontentloaded'});await interact(page.locator('[data-action="edit"][data-id="legacy-property"]'));await editorStep(page,1,interact);
  assert.equal(await page.locator('#f-street').inputValue(),'');assert.equal(await page.locator('#f-houseNumber').inputValue(),'');assert.match(await page.locator('#address-update-note').innerText(),/egészítsd ki/);await interact(page.locator('#editor-next'));assert.equal(await page.locator('#editor-step-1').isVisible(),true);
  assert.deepEqual(errors,[]);
  console.log(`Address browser ${viewport.name}: required exact address, hidden postcode/privacy dependencies, provider wait/failure/retry, saved owner address and legacy update passed (mock API).`);
 }catch(error){releaseFailure();await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`neighborhood-address-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}
 finally{releaseFailure();await context.close();}
}

const browser=await chromium.launch({headless:true});
try{for(const viewport of viewports){await searchFlow(browser,viewport);await addressFlow(browser,viewport);}}finally{await browser.close();}
