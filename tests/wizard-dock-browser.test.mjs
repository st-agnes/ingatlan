/** Real desktop/tablet/mobile wizard navigation and fixed discovery decisions. */
import {mockMapTiles} from './map-browser-network.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {editorField,editorStep,editorSave,choosePropertyType,setAttributeChoice,assertEditorNavigation,assertKeyboardNavigation,assertRoomSteppers,setSearchFloor,installEditorViewportMock,settleEditorLayout,fillRoomBound,assertMoveInChoices,assertDescriptionPrivacy,setHeatingRequirement,assertRequiredFeedback,assertLocationRequired} from './editor-browser-helpers.mjs';

const modulePath=process.env.PLAYWRIGHT_MODULE;
const playwrightUrl=modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href;
const {chromium}=await import(playwrightUrl);
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const screenshots=resolve('.local/browser-tests/screenshots');
const viewports=[{name:'desktop',width:1280,height:900,touch:false},{name:'tablet',width:800,height:1100,touch:true},{name:'mobile',width:390,height:844,touch:true}];
const state=page=>page.evaluate(async()=>(await import('/model.js')).model.getState());
const wizardPhoto={name:'wizard-backtracking.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQr7f/DwADewHd7G6LTwAAAABJRU5ErkJggg==','base64')};
const labels={property:['Ingatlan típusa','Helyszín','Ár és méret','Ingatlanjellemzők','Felszereltség','Képek és leírás'],search:['Helyszín','Ingatlan típusa','Ár és méret','Ingatlanjellemzők','Kényelem és felszereltség','További elképzelések']};
let visit=0;

async function assertNativeRequired(page,id){
 await page.waitForFunction(id=>{const input=document.getElementById(id);return input===document.activeElement&&!input.validity.valid&&input.validationMessage.trim().length>5;},id);const input=page.locator('#'+id);assert.equal(await page.locator('#'+id+'-validation-error').count(),0,'A normal input uses its original native feedback without an inline copy');assert.equal(await input.getAttribute('aria-invalid'),'true');await input.scrollIntoViewIfNeeded();assert.equal(await input.evaluate(input=>{const box=input.getBoundingClientRect();return document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)===input;}),true,'The invalid native input remains directly editable');
}
async function fresh(page,kind='search',long=false){
 await page.goto(`${origin}/?wizard-dock=${++visit}#discover`,{waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();
 await page.evaluate(async({kind,long})=>{
  const {createModel,STORAGE_KEY}=await import('/model.js');let raw;
  const model=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}});model.activate(kind,kind==='property'?'own-p1':'own-s1');
  raw.active={kind,id:kind==='property'?'own-p1':'own-s1'};raw.decisions=[];raw.matches=[];raw.credits=100;
  if(long){for(const item of [...raw.properties,...raw.searches])item.description=Array(25).fill('Fontos számomra a világos, nyugodt otthon és a jól használható terek.').join(' ');}
  localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
 },{kind,long});
 await page.reload({waitUntil:'domcontentloaded'});await page.locator('#candidate').waitFor();
}

async function verifyProgress(page,kind,index){
 // Address validation may still be pending after the pointer action returns.
 // Observe the completed topic transition rather than assuming it is synchronous.
 await page.locator(`#editor-step-${index}`).waitFor({state:'visible'});
 const buttons=page.locator('.editor-progress [data-action="editor-step"]');assert.equal(await buttons.count(),6);
 const topicLabels=[...labels[kind]];
 if(await page.locator('#f-type').inputValue()==='Telek')topicLabels[4]='Közművek';
 for(let step=0;step<6;step++)assert.equal(await buttons.nth(step).getAttribute('aria-label'),topicLabels[step],`Step ${step+1} must retain its complete accessible topic name`);
 assert.equal(await page.locator(`#editor-step-button-${index}`).getAttribute('aria-current'),'step');
 assert.equal(await page.locator('.editor-step:visible').count(),1,'Only one topic is displayed at a time');
 assert.equal(await page.locator(`#editor-step-${index}`).isVisible(),true);await assertEditorNavigation(page);
 assert.equal(await page.locator('.editor-progress small,[id^="editor-state-"]').count(),0,'Topic names must not have redundant current/completed/upcoming captions');
 assert.doesNotMatch(await page.locator('.editor-progress').innerText(),/Kitöltve|Aktuális|Hátravan/);
 const geometry=await page.locator('.entity-wizard').evaluate(element=>({width:element.clientWidth,scroll:element.scrollWidth}));
 assert.ok(geometry.scroll<=geometry.width+1,'Named progress and fields must fit without horizontal scrolling');
 const tabs=await page.locator('.editor-progress').evaluate(element=>({width:element.clientWidth,scroll:element.scrollWidth,rows:[...new Set([...element.querySelectorAll('button')].map(button=>Math.round(button.getBoundingClientRect().top)))]}));assert.ok(tabs.scroll<=tabs.width+1,'Topic names must fit their responsive menu');assert.equal(tabs.rows.length,await page.evaluate(()=>innerWidth<=720)?1:6,'Mobile topics share a compact bottom row; desktop topics occupy six vertical rows');
}

async function verifyTypeSelection(page,interact,kind,viewport){
 const typeIndex=kind==='property'?0:1,nextIndex=typeIndex+1;
 const types=['Lakás','Ház','Telek','Üzlethelyiség'],cards=page.locator('#property-type-options [data-property-type]');
 assert.equal(await cards.count(),4);assert.equal(await page.locator('#property-type-options select').count(),0);
 assert.equal(await cards.locator('.property-type-illustration svg').count(),4,'Each property type has an actual illustration');
 assert.deepEqual(await cards.evaluateAll(elements=>elements.map(element=>element.dataset.propertyType)),types);
 assert.equal(await page.locator('#property-type-options [aria-pressed="true"]').count(),0,'A new form must wait for an explicit type choice');
 await interact(page.locator('#editor-next-top'));await verifyProgress(page,kind,typeIndex);await assertRequiredFeedback(page,'property-type-error',{group:'property-type-options'});
 const geometry=await page.locator('#property-type-options').evaluate(element=>({width:element.clientWidth,scroll:element.scrollWidth}));assert.ok(geometry.scroll<=geometry.width+1,'The illustrated choices must fit the viewport');
 if(kind==='property'){await mkdir(screenshots,{recursive:true});await page.locator('#onboarding-page').evaluate(()=>document.scrollingElement.scrollTo({top:0,behavior:'instant'}));await page.screenshot({path:resolve(screenshots,`form-refinements-${viewport.name}.png`)});}
 for(const type of types){
  const card=page.locator(`[data-property-type="${type}"]`);assert.ok((await card.innerText()).includes(type));await interact(card);
  await verifyProgress(page,kind,typeIndex);assert.equal(await page.locator('#f-type').inputValue(),type);assert.equal(await card.getAttribute('aria-pressed'),'true');assert.equal(await page.locator('#property-type-options [aria-pressed="true"]').count(),1);
 }
 const desired=kind==='property'?'Ház':'Lakás';await choosePropertyType(page,desired,interact);
 // Pointer and native keys choose a value; only Next may leave the topic.
 for(const key of ['Enter','Space']){
  await editorStep(page,typeIndex,interact);const card=page.locator(`[data-property-type="${desired}"]`);assert.equal(await card.getAttribute('aria-pressed'),'true');await card.focus();await card.press(key);
  await verifyProgress(page,kind,typeIndex);assert.equal(await page.locator('#f-type').inputValue(),desired);await interact(page.locator(key==='Enter'?'#editor-next-top':'#editor-next'));await verifyProgress(page,kind,nextIndex);
 }
 await choosePropertyType(page,desired,interact);
 console.log(`Visual type ${kind} ${viewport.name}: four illustrated choices, direct pointer/keyboard selection, unique pressed state and explicit Next without automatic navigation passed.`);
}

async function optionalChoices(page,interact,kind){
 if(kind==='property'){
  for(const [name,value]of Object.entries({condition:'Jó',view:'Kertre néző',building:'Tégla',ceilingHeight:'3 m alatti'})){
   await setAttributeChoice(page,name,value,interact);const card=page.locator(`[data-attribute-name="${name}"][data-attribute-value="${value}"]`);assert.ok(await card.locator('svg').count());
   await interact(card);assert.equal(await page.locator(`#f-${name}`).inputValue(),'','Clicking a selected illustrated card clears its value until it is chosen again');assert.equal(await card.getAttribute('aria-pressed'),'false');await verifyProgress(page,kind,3);await setAttributeChoice(page,name,value,interact);
  }
 }
 const valueBefore=kind==='property'?await page.locator('#f-building').inputValue():await page.locator('input[name="buildings"][value="Panel"]').isChecked();
 const info=page.locator(`#building-help-${kind==='property'?'property':'search'}-1`);
 await interact(info);await page.locator('#building-help-panel').waitFor();assert.equal(await page.locator('#building-help-panel').getAttribute('role'),'dialog');assert.ok((await page.locator('#building-help-content').innerText()).length>15);
 assert.equal(kind==='property'?await page.locator('#f-building').inputValue():await page.locator('input[name="buildings"][value="Panel"]').isChecked(),valueBefore,'Opening wall information must not select or clear a material');
 await interact(page.locator('#building-help-close'));await page.locator('#building-help-panel').waitFor({state:'hidden'});
 await interact(info);await page.locator('#building-help-panel').waitFor();await page.locator('#building-help-close').press('Escape');await page.locator('#building-help-panel').waitFor({state:'hidden'});assert.equal(await page.locator('#entity-form').count(),1,'Escape closes the explanation rather than the editor');
}

async function createWizard(page,interact,kind,viewport){
 await page.goto(`${origin}/?wizard-dock=${++visit}#${kind==='property'?'properties':'searches'}`,{waitUntil:'domcontentloaded'});
 const before=await state(page),title=`Lépésenként ${kind} ${viewport.name}`;
 await interact(page.locator(`.page-heading [data-action="new"][data-kind="${kind}"]`));
 await page.locator('#onboarding-page #entity-form').waitFor();assert.equal(new URL(page.url()).hash,'#onboarding');assert.equal(await page.locator('.modal,#sidebar').count(),0);await verifyProgress(page,kind,0);
 assert.equal(await page.locator('#onboarding-page').getByRole('link',{name:'Források',exact:true}).count(),0,'Every topic shares a form without the redundant sources footer');assert.doesNotMatch(await page.locator('#onboarding-page').innerText(),/A piszkozatodat automatikusan mentjük/);
 const backPlacement=await page.locator('.onboarding-topline').evaluate(element=>{const box=element.getBoundingClientRect(),back=element.querySelector('[data-action="editor-cancel"]')?.getBoundingClientRect();return {left:box.left,backLeft:back?.left};});assert.ok(Math.abs(backPlacement.backLeft-backPlacement.left)<=1,'The form Back action starts at the left edge');
 await mkdir(screenshots,{recursive:true});await page.locator('#editor-header').screenshot({path:resolve(screenshots,`form-header-${kind}-${viewport.name}.png`)});
 if(kind==='search'){
  assert.equal(await page.locator('.editor-match-note').innerText(),'Nyugodtan add meg, hogy pontosan mit keresel. Nem zárunk ki találatokat csak azért, mert nem egyeznek pontosan az elképzeléseiddel.');
  const layout=await page.locator('#editor-header').evaluate(header=>{const box=header.getBoundingClientRect(),note=header.querySelector('.editor-match-note').getBoundingClientRect(),actions=header.querySelector('.editor-header-actions').getBoundingClientRect();return {width:box.width,noteWidth:note.width,noteTop:note.top,actionsBottom:actions.bottom};});assert.ok(Math.abs(layout.width-layout.noteWidth)<2,'The search introduction spans the full form width below the forward action');assert.ok(layout.noteTop>=layout.actionsBottom,'The forward action never narrows the red introduction');
 }
 assert.equal(await page.locator('#location-input').getAttribute('type'),'search');assert.equal(await page.locator('#location-input').getAttribute('role'),'combobox');assert.equal(await page.locator('#location-input').getAttribute('autocomplete'),'off');assert.deepEqual(await page.locator('.entity-wizard input[type="search"]').evaluateAll(inputs=>inputs.map(input=>input.id)),kind==='property'?['location-input','f-street']:['location-input'],'Only location and seller street queries use search semantics');
 assert.equal(await page.locator('#editor-save').isVisible(),false,'Saving is offered only after all topic screens');
 if(kind==='property')await verifyTypeSelection(page,interact,kind,viewport);
 const locationIndex=kind==='property'?1:0;
 await interact(page.locator('#editor-next-top'));await verifyProgress(page,kind,locationIndex);
 await assertLocationRequired(page,{seller:kind==='property'});
 assert.equal((await state(page))[kind==='property'?'properties':'searches'].length,before[kind==='property'?'properties':'searches'].length,'An invalid next action must not create an entity');
 assert.equal(await page.locator('#f-title').isVisible(),false);if(kind==='search')assert.equal(await page.locator('#f-type').inputValue(),'');assert.equal(await page.locator('#f-type').getAttribute('type'),'hidden');assert.equal(await page.locator('select#f-type').count(),0);
 await page.locator('#location-input').fill('Debrecen');await interact(page.locator('[data-location-id="city:Debrecen"]'));
 if(kind==='search'){await page.locator('#location-input').fill('Hajdúszoboszló');await interact(page.locator('[data-location-id="city:Hajdúszoboszló"]'));}
 if(kind==='property'){await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('12/A');}
 await page.evaluate(()=>{globalThis.wizardOriginalTitle=document.getElementById('f-title');});
 await interact(page.locator('#editor-next'));await verifyProgress(page,kind,locationIndex+1);
 if(kind==='search')await verifyTypeSelection(page,interact,kind,viewport);await verifyProgress(page,kind,2);
 await alignedBounds(page,kind,viewport);
 if(kind==='property'){await page.locator('#onboarding-page').evaluate(()=>document.scrollingElement.scrollTo({top:0,behavior:'instant'}));await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`form-refinements-pricing-${viewport.name}.png`)});}
 for(const field of kind==='property'?['price','area','wholeRooms','halfRooms']:['minPrice','maxPrice','minArea','maxArea','minRooms','maxRooms'])assert.equal(await page.locator(`#f-${field}`).inputValue(),'','Blank forms must wait for the user values');
 assert.equal(await page.locator('#editor-step-button-0').getAttribute('data-state'),'completed');
 if(kind==='property'){
  await page.locator('#f-price').fill('95.5');await page.locator('#f-area').fill('86.5');await page.locator('#f-wholeRooms').fill('3');await page.locator('#f-halfRooms').fill('1');
  await interact(page.locator('#editor-next'));await verifyProgress(page,kind,2);
  assert.equal(await page.locator('#f-lotArea').evaluate(element=>element.validity.valueMissing),true,'House plot is required on the size screen');
  await assertNativeRequired(page,'f-lotArea');
  await page.locator('#f-lotArea').fill('520.5');
 }else{
  const actual=page.locator('#f-maxPrice'),publicLimit=page.locator('#f-publicMaxPrice'),hide=page.locator('#f-hideMaxPrice');
  await actual.fill('100');const hidingInfo=page.locator('#max-price-hide-info');await interact(hidingInfo);await page.locator('#hidden-budget-help').waitFor({state:'visible'});assert.equal(await page.locator('#hidden-budget-help-copy').innerText(),'Az elrejtést bepipálva mások nem láthatják a maximum áradat, csak te.');assert.equal(await hide.isChecked(),false,'Opening help cannot enable maximum-price hiding');assert.equal(await actual.inputValue(),'100');await page.keyboard.press('Escape');await page.locator('#hidden-budget-help').waitFor({state:'hidden'});assert.equal(await hidingInfo.evaluate(button=>button===document.activeElement),true);await hide.check();assert.equal(await publicLimit.inputValue(),'','Displayed maximum needs an explicit value after enabling hiding');
  await publicLimit.fill('100');await actual.fill('105');assert.equal(await publicLimit.inputValue(),'100','Changing the real maximum never copies it into an equal displayed maximum');
  const formIdentity=await page.locator('#entity-form').evaluate(form=>{globalThis.budgetHelpForm=form;return true;});assert.ok(formIdentity);
  await interact(page.locator('#public-max-price-info'));await page.locator('#public-budget-help').waitFor({state:'visible'});assert.match(await page.locator('#public-budget-help').innerText(),/Mire jó a megjelenített maximum ár\?/);assert.match(await page.locator('#public-budget-help').innerText(),/Így meg tudod őrizni az alkupozíciódat/);
  await page.keyboard.press('Escape');await page.locator('#public-budget-help').waitFor({state:'hidden'});assert.equal(await page.locator('#public-max-price-info').evaluate(button=>button===document.activeElement),true);assert.equal(await page.evaluate(()=>globalThis.budgetHelpForm===document.getElementById('entity-form')),true);assert.equal(await publicLimit.inputValue(),'100');await hide.uncheck();
  await page.locator('#f-minPrice').fill('');await page.locator('#f-maxPrice').fill('105.5');await page.locator('#f-minArea').fill('65');await page.locator('#f-maxArea').fill('');await fillRoomBound(page,'minRooms','3',interact);await fillRoomBound(page,'maxRooms','',interact);
 }
 if(kind==='search'){await assertRoomSteppers(page,interact);await fillRoomBound(page,'maxRooms','2',interact);await interact(page.locator('#editor-next'));await assertRequiredFeedback(page,'room-bounds-error');assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'),'2','Inverted hidden room bounds block the same navigation as native invalid fields');await fillRoomBound(page,'maxRooms','',interact);assert.equal(await page.locator('#room-bounds-error').isVisible(),false);}
 if(viewport.name==='mobile'&&kind==='property')await assertKeyboardNavigation(page);
 await interact(page.locator('#editor-next'));await verifyProgress(page,kind,3);
 if(kind==='property'){
  await setAttributeChoice(page,'condition','Jó',interact);await setAttributeChoice(page,'building','Tégla',interact);await setAttributeChoice(page,'view','Kertre néző',interact);
  assert.equal(await page.locator('#property-floor-field').isVisible(),false);
 }else{
  await page.locator('input[name="conditions"][value="Jó"]').check();await page.locator('input[name="conditions"][value="Új/felújított"]').check();await page.locator('input[name="buildings"][value="Tégla"]').check();
 }
 await optionalChoices(page,interact,kind);await assertEditorNavigation(page,{scroll:true,lastField:true});
 if(kind==='property'){await page.locator('#onboarding-page').evaluate(()=>document.scrollingElement.scrollTo({top:0,behavior:'instant'}));await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`form-refinements-attributes-${viewport.name}.png`)});}
 await interact(page.locator('#editor-next'));await verifyProgress(page,kind,4);
 if(kind==='property'){
  await setAttributeChoice(page,'heatingType','Hőszivattyú',interact);await setAttributeChoice(page,'insulated','false',interact);await setAttributeChoice(page,'airConditioning','true',interact);
  await page.locator('input[name="parkingTypes"][value="Garázs"]').check();await page.locator('input[name="parkingTypes"][value="Udvari beálló"]').check();
  assert.equal(await page.locator('#entity-amenities').isVisible(),false);
 }else{
  await setHeatingRequirement(page,'Hőszivattyú',true,interact);await setAttributeChoice(page,'ceilingHeight','3 m feletti',interact);await setSearchFloor(page,'0',true,interact);await page.locator('#f-elevator').check();await editorStep(page,4,interact);
 }
 await page.locator('#onboarding-page').evaluate(()=>document.scrollingElement.scrollTo({top:0,behavior:'instant'}));await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`form-refinements-comfort-${kind}-${viewport.name}.png`)});
 await interact(page.locator('#editor-next'));await verifyProgress(page,kind,5);
 const generatedTitle=await page.locator('#f-title').inputValue();assert.match(generatedTitle,/Debrecen/);assert.match(generatedTitle,kind==='property'?/^Eladó ház/:/Lakás/);assert.ok(generatedTitle.length<=70);assert.equal(await page.locator('#f-title').evaluate(element=>element.required),false);await page.locator('#f-title').fill(title);
 const description=`Megőrzött leírás – ${viewport.name} – ${kind}`;
 await page.locator('#f-description').fill(description);
 if(kind==='property'){assert.equal(await page.locator('#property-images').isVisible(),false);await page.locator('[data-photo-files]').setInputFiles(wizardPhoto);await page.locator('.property-photo-item').waitFor();}
 else{assert.equal(await page.locator('#f-moveIn').inputValue(),'','A new optional moving preference starts unspecified');await assertMoveInChoices(page,interact);await setAttributeChoice(page,'moveIn','3 hónapon belül',interact);}
 await interact(page.locator('#editor-back-top'));await verifyProgress(page,kind,4);
 await editorStep(page,0,interact);await verifyProgress(page,kind,0);
 assert.equal(await page.evaluate(()=>globalThis.wizardOriginalTitle===document.getElementById('f-title')),true,'Back navigation must retain the same input nodes and their draft values');
 assert.equal(await page.locator('#f-title').inputValue(),title);assert.equal(await page.locator(kind==='property'?'#property-location-edit':'#location-chips .location-chip').count(),kind==='property'?1:2);
 assert.equal(await page.locator('#f-title').isVisible(),false);
 await editorStep(page,2,interact);await verifyProgress(page,kind,2);
 assert.equal(await page.locator(kind==='property'?'#f-price':'#f-maxPrice').inputValue(),kind==='property'?'95.5':'105.5');
 await page.locator(kind==='property'?'#f-area':'#f-minArea').fill('87.5');
 await editorStep(page,5,interact);await verifyProgress(page,kind,5);
 assert.equal(await page.locator('#f-description').inputValue(),description);assert.equal(await page.locator('#f-title').inputValue(),title,'Later parameter changes must retain a customized title');await page.locator('#f-title').fill(title+' módosítva');
 if(kind==='property'){
  assert.equal(await page.locator('.property-photo-item .property-photo-caption>span').innerText(),'wizard-backtracking.png','The selected local file survives topic backtracking');assert.equal(await page.locator('#f-insulated').inputValue(),'false');assert.equal(await page.locator('#f-airConditioning').inputValue(),'true');assert.equal(await page.locator('input[name="parkingTypes"][value="Garázs"]').isChecked(),true);
 }else{
  for(const field of ['minPrice','maxArea','maxRooms'])assert.equal(await page.locator(`#f-${field}`).inputValue(),'');assert.equal(await page.locator('input[name="conditions"][value="Új/felújított"]').isChecked(),true);assert.equal(await page.locator('#f-moveIn').inputValue(),'3 hónapon belül');
 }
 await assertDescriptionPrivacy(page,interact);
 if(kind==='property'){await interact(page.locator('.property-photo-item [data-photo-remove]'));await page.locator('.property-photo-item').waitFor({state:'detached'});}
 const draft=await state(page);assert.equal(draft[kind==='property'?'properties':'searches'].length,before[kind==='property'?'properties':'searches'].length,'No topic change or backward edit may save the draft early');
 await editorSave(page,interact,{top:kind==='property'});
 await page.locator(`[data-action="discover-${kind}"]`).waitFor();await interact(page.locator('.modal [data-action="close"]').last());
 await page.locator('#entity-form').waitFor({state:'detached'});
 const after=await state(page),saved=after[kind==='property'?'properties':'searches'].find(item=>item.title===title+' módosítva');assert.ok(saved);assert.equal(after[kind==='property'?'properties':'searches'].length,before[kind==='property'?'properties':'searches'].length+1,'Only the final save creates one entity');assert.deepEqual(after.active,before.active);
 assert.equal(saved.description,description);
 if(kind==='property'){assert.equal(saved.area,87.5);assert.equal(saved.lotArea,520.5);assert.equal(saved.rooms,3.5);assert.equal(saved.insulated,false);assert.equal(saved.airConditioning,true);assert.equal(saved.heatingType,'Hőszivattyú');assert.deepEqual(saved.parkingTypes,['Udvari beálló','Garázs']);}
 else{assert.equal(saved.minArea,87.5);assert.equal(saved.maxPrice,105.5);assert.equal(saved.minRooms,3);for(const field of ['minPrice','maxArea','maxRooms'])assert.equal(saved[field],null);assert.deepEqual(saved.locationIds,['city:Debrecen','city:Hajdúszoboszló']);assert.equal(saved.moveIn,'3 hónapon belül');}
 await interact(page.locator(`[data-action="edit"][data-kind="${kind}"][data-id="${saved.id}"]`));await page.locator('#entity-form').waitFor();await verifyProgress(page,kind,0);
 assert.equal(new URL(page.url()).hash,`#editor/${kind}/${saved.id}`);assert.equal(await page.locator('.modal,#sidebar').count(),0);assert.equal(await page.locator('#entity-form').getAttribute('data-editing'),'true');assert.equal(await page.locator('#f-title').inputValue(),saved.title);
 for(let step=0;step<6;step++){
  await editorStep(page,step,interact);await verifyProgress(page,kind,step);
  assert.equal(await page.locator('#editor-save-top').isVisible(),true);assert.equal(await page.locator('#editor-next-top').isVisible(),false);
  assert.equal(await page.locator('#editor-next').isVisible(),step<5,'Existing profiles keep ordinary lower Next navigation');
 }
 assert.equal(await page.locator('#property-type-options [aria-pressed="true"]').count(),1);assert.equal(await page.locator('#f-description').inputValue(),description);
 // A user may clear a required numeric field, navigate backwards, then Save.
 // Saving from another topic must validate that hidden field without writing.
 const priceField=kind==='property'?'#f-price':'#f-maxPrice';await editorStep(page,2,interact);const originalPrice=await page.locator(priceField).inputValue();await page.locator(priceField).fill('');
 await editorStep(page,0,interact);await interact(page.locator('#editor-save-top'));await verifyProgress(page,kind,2);
 assert.equal(await page.locator(priceField).evaluate(element=>element.validity.valueMissing),true);assert.deepEqual(coreState(await state(page)),coreState(after),'Top Save must not write while a required field in another topic is invalid');
 await assertNativeRequired(page,priceField.slice(1));
 await page.locator(priceField).fill(originalPrice);await editorStep(page,5,interact);await page.locator('#f-description').fill(description+' szerkesztve');
 await editorStep(page,2,interact);await page.locator(kind==='property'?'#f-area':'#f-minArea').fill('88.5');await editorStep(page,3,interact);await interact(page.locator('#editor-save-top'));await page.locator('#entity-form').waitFor({state:'detached'});
 const edited=await state(page),editedItem=edited[kind==='property'?'properties':'searches'].find(item=>item.id===saved.id);assert.equal(edited[kind==='property'?'properties':'searches'].length,after[kind==='property'?'properties':'searches'].length);assert.equal(editedItem.description,description+' szerkesztve');assert.equal(editedItem[kind==='property'?'area':'minArea'],88.5);
 for(const field of kind==='property'?['title','price','lotArea','rooms','wholeRooms','halfRooms','condition','building','heatingType','insulated','airConditioning','images','parkingTypes']:['title','maxPrice','publicMaxPrice','maxArea','minRooms','maxRooms','conditions','buildings','floors','elevator','moveIn','locationIds'])assert.deepEqual(editedItem[field],saved[field],`Saving ${kind} from a middle topic retains ${field}`);
 assert.equal(await page.locator('.search-created-actions').count(),0,'Editing must not reopen the new-search activation prompt');
}


async function boundGeometry(page){
 return page.locator('#editor-step-2 .form-row').evaluateAll(rows=>rows.map(row=>[...row.querySelectorAll('.field')].map(field=>{
  const input=field.querySelector('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]),output,select,textarea'),label=field.querySelector('label');
  if(!input||!label||input.id==='f-publicMaxPrice')return null;const box=input.getBoundingClientRect(),caption=label.getBoundingClientRect();
  return{id:input.id,left:box.left,right:box.right,top:box.top,bottom:box.bottom,labelHeight:caption.height};
 }).filter(Boolean)));
}
async function alignedBounds(page,kind,viewport){
 const prove=rows=>{let checked=0;for(const row of rows){if(row.length!==2)continue;checked++;
  if(row[0].right<=row[1].left+1){assert.ok(Math.abs(row[0].top-row[1].top)<=1,`${kind}: paired ${row[0].id}/${row[1].id} input tops must align when labels wrap`);assert.ok(Math.abs(row[0].bottom-row[1].bottom)<=1,'Paired input bottoms must stay aligned');}
  else{assert.ok(row[1].top>=row[0].bottom,`${kind}: narrow form rows must stack with usable spacing`);assert.ok(Math.abs(row[0].left-row[1].left)<=1&&Math.abs(row[0].right-row[1].right)<=1,'Stacked inputs must share the same full column width');}
 }assert.ok(checked>0,'The price/size topic must contain actual paired or stacked field rows');};
 prove(await boundGeometry(page));
 if(kind==='search'&&viewport.name==='mobile'){await page.setViewportSize({width:320,height:viewport.height});await settleEditorLayout(page);prove(await boundGeometry(page));await assertEditorNavigation(page);await page.setViewportSize({width:viewport.width,height:viewport.height});await settleEditorLayout(page);prove(await boundGeometry(page));}
}

const coreState=value=>({active:value.active,credits:value.credits,properties:value.properties,searches:value.searches,decisions:value.decisions});
async function summaryValue(page,key){const row=page.locator(`.criteria-summary-row[data-summary-field="${key}"]`);assert.equal(await row.count(),1,`Configured ${key} must appear once in the summary`);return row.locator('dd').innerText();}
async function summaryIncludes(page,key,...values){const text=await summaryValue(page,key);for(const value of values){if(value instanceof RegExp)assert.match(text,value,`${key}: ${text}`);else assert.ok(text.includes(value),`${key} must contain ${value}; received ${text}`);}}
async function openSummary(page,interact,kind,id){
 const trigger=page.locator('#workspace-profile-summary');assert.equal(await trigger.getAttribute('data-action'),'active-criteria-summary');
 await interact(trigger);const summary=page.locator('.criteria-summary');await summary.waitFor();
 assert.equal(await summary.getAttribute('data-kind'),kind);assert.equal(await summary.getAttribute('data-id'),id);
 const detailLink=summary.locator('.criteria-summary-title a.own-profile-link');assert.match(await detailLink.getAttribute('href'),kind==='property'?/^\/ingatlan\/property-/:/^\/kereses\/search-/);assert.match(await detailLink.evaluate(element=>getComputedStyle(element).textDecorationLine),/underline/);
 assert.equal(await page.locator('#entity-form').count(),0,'The filter button must show a read-only overview before editing');
 assert.equal(await summary.locator('input,select,textarea').count(),0,'Summary values must be read-only');
 await page.waitForFunction(()=>document.activeElement?.id==='criteria-summary-heading');
 const geometry=await summary.evaluate(element=>({width:element.clientWidth,scroll:element.scrollWidth}));assert.ok(geometry.scroll<=geometry.width+1,'The complete summary must fit the viewport horizontally');
 const edit=page.locator('.criteria-summary-actions [data-action="edit-criteria"]');assert.equal(await edit.innerText(),'Szerkesztés');
 for(const fraction of [0,.5,1]){
  await page.locator('.modal').evaluate(async(element,fraction)=>{element.scrollTo({top:(element.scrollHeight-element.clientHeight)*fraction,behavior:'instant'});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));},fraction);
  const proof=await edit.evaluate(element=>{const box=element.getBoundingClientRect(),top=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);return{top:box.top,bottom:box.bottom,viewport:innerHeight,hit:element===top||element.contains(top)};});
  assert.ok(proof.top>=0&&proof.bottom<=proof.viewport+1,'Explicit editing must be reachable at every summary scroll position');assert.equal(proof.hit,true,'Summary editing must be unobstructed');
 }
 return edit;
}
async function verifyCriteriaSummary(page,interact,kind,viewport){
 await fresh(page,kind);
 await page.evaluate(async kind=>{
  const {STORAGE_KEY}=await import('/model.js'),raw=JSON.parse(localStorage.getItem(STORAGE_KEY));
  if(kind==='property')Object.assign(raw.properties.find(item=>item.id==='own-p1'),{
   type:'Lakás',title:'Összesített tesztotthon',locationId:'district:Budapest:5',city:'Budapest',district:'V.',neighborhood:'Belváros',address:'Nádor utca 12',addressDetails:{street:'Nádor utca',streetId:'street:355740bed13e780fde94a78c',houseNumber:'12',postalCode:'1051'},hideStreet:true,hideHouseNumber:true,
   price:95.5,area:72.5,lotArea:null,rooms:3.5,wholeRooms:3,halfRooms:1,floor:0,condition:'Jó',building:'Tégla',constructionYear:new Date().getUTCFullYear()-20,constructionYearExact:false,view:'Panorámás',ceilingHeight:'3 m feletti',
   heatingType:'Hőszivattyú',secondaryHeatingType:'Klíma',insulated:false,energyRating:'BB',airConditioning:true,solarPanels:false,parkingTypes:['Udvari beálló','Garázs'],parkingType:'Udvari beálló, Garázs',balcony:false,elevator:true,
   description:'Eladói összesítő <b>szöveg</b>',images:['https://images.unsplash.com/photo-1600585154340-be6161a56a0c','https://images.unsplash.com/photo-1600585154340-be6161a56a0c?view=2']
  });
  else Object.assign(raw.searches.find(item=>item.id==='own-s1'),{
   type:'Lakás',title:'Összesített tesztkeresés',locationIds:['city:Debrecen','city:Hajdúszoboszló','district:Budapest:5'],city:'Debrecen',districts:['V.'],
   minPrice:0,maxPrice:120.5,minArea:0,maxArea:95.5,minRooms:1,maxRooms:5,conditions:['Átlagos','Jó','Új/felújított'],buildings:['Tégla','Panel'],constructionAges:['10 évnél fiatalabb','10–30 év közötti'],views:['Kertre néző','Panorámás'],heatingTypes:['Nincs fűtés','Hőszivattyú'],ceilingHeight:'3 m alatti',floors:[-1,0,11],balcony:true,elevator:false,moveIn:'3 hónapon belül',financing:'Teszt saját forrás és hitel',description:'Keresői összesítő <b>szöveg</b>'
  });
  localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
 },kind);
 await page.reload({waitUntil:'domcontentloaded'});await page.locator('#workspace-profile-summary').waitFor();
 const before=await state(page),id=kind==='property'?'own-p1':'own-s1',edit=await openSummary(page,interact,kind,id);
 await summaryIncludes(page,'type','Lakás');
 if(kind==='property'){
  await summaryIncludes(page,'locationId','Budapest','V.');await summaryIncludes(page,'neighborhood','Belváros');await summaryIncludes(page,'address','Nádor utca 12','(elrejtve)');assert.equal(await page.locator('[data-summary-field=addressVisibility]').count(),0,'Visibility is annotated inline with the exact address');
  await summaryIncludes(page,'price',/95[,.]5/,'M Ft');await summaryIncludes(page,'area',/72[,.]5/,'m²');await summaryIncludes(page,'rooms','3','1','fél');await summaryIncludes(page,'floor','Földszint');
  for(const [key,value]of Object.entries({condition:'Jó',building:'Tégla',constructionYear:`${new Date().getUTCFullYear()-20} körüli`,view:'Panorámás',ceilingHeight:'3 m feletti',heatingType:'Hőszivattyú',insulated:'Nincs',energyRating:'BB',airConditioning:'Van',solarPanels:'Nincs',balcony:'Nincs',elevator:'Van'}))await summaryIncludes(page,key,value);
  assert.equal(await page.locator('[data-summary-field=secondaryHeatingType]').count(),0,'Retired supplementary heating is not displayed as an active criterion');await summaryIncludes(page,'parkingTypes','Udvari beálló','Garázs');assert.equal(await page.locator('.criteria-summary-row[data-summary-field="images"] a').count(),2);
 }else{
  await summaryIncludes(page,'locationIds','Debrecen','Hajdúszoboszló','Budapest','V.');
  for(const [key,value,unit]of [['minPrice',/^0\s*M Ft$/,'M Ft'],['maxPrice',/120[,.]5/,'M Ft'],['minArea',/^0\s*m²$/,'m²'],['maxArea',/95[,.]5/,'m²'],['minRooms',/^1\s*szoba$/,'szoba'],['maxRooms',/^5\s*szoba$/,'szoba']])await summaryIncludes(page,key,value,unit);
  await summaryIncludes(page,'conditions','Átlagos','Jó','Új/felújított');await summaryIncludes(page,'buildings','Tégla','Panel');await summaryIncludes(page,'constructionAges','10 évnél fiatalabb','10–30 év közötti');await summaryIncludes(page,'views','Kertre néző','Panorámás');await summaryIncludes(page,'heatingTypes','Nincs fűtés','Hőszivattyú');await summaryIncludes(page,'ceilingHeight','3 m alatti');await summaryIncludes(page,'floors','Szuterén','Földszint','8 vagy afölötti');await summaryIncludes(page,'balcony','Szükséges');await summaryIncludes(page,'elevator','Nem feltétel');await summaryIncludes(page,'moveIn','3 hónapon belül');await summaryIncludes(page,'financing','Teszt saját forrás és hitel');
 }
 await summaryIncludes(page,'description',`${kind==='property'?'Eladói':'Keresői'} összesítő <b>szöveg</b>`);assert.equal(await page.locator('.criteria-summary b,.criteria-summary script').count(),0,'Summary values must be escaped as text');
 assert.deepEqual(coreState(await state(page)),coreState(before),'Opening and scrolling an overview cannot save or bill anything');
 await interact(edit);await page.locator('#entity-form').waitFor();await verifyProgress(page,kind,0);
 assert.equal(await page.locator('#f-title').inputValue(),before[kind==='property'?'properties':'searches'].find(item=>item.id===id).title);
 assert.equal(await page.locator('#location-input').getAttribute('type'),'search');assert.deepEqual(await page.locator('.entity-wizard input[type="search"]').evaluateAll(inputs=>inputs.map(input=>input.id)),kind==='property'?['location-input','f-street']:['location-input']);
 await editorStep(page,2,interact);await alignedBounds(page,kind,viewport);
 if(kind==='property'){await page.locator('#onboarding-page').evaluate(()=>document.scrollingElement.scrollTo({top:0,behavior:'instant'}));await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`form-refinements-pricing-${viewport.name}.png`)});}
 await editorStep(page,5,interact);await page.locator('#f-description').fill(`Összesítőből szerkesztve ${kind} ${viewport.name}`);await editorSave(page,interact);await page.locator('#entity-form').waitFor({state:'detached'});
 const after=await state(page),saved=after[kind==='property'?'properties':'searches'].find(item=>item.id===id);assert.equal(saved.description,`Összesítőből szerkesztve ${kind} ${viewport.name}`);assert.deepEqual(after.active,before.active);assert.equal(after.credits,before.credits);
 if(kind==='property')assert.equal(Object.hasOwn(saved,'secondaryHeatingType'),false,'Retired supplementary heating is absent from saved profiles');
 assert.equal(kind==='property'?saved.address:saved.financing,kind==='property'?'Nádor utca 12':'Teszt saját forrás és hitel','Uneditable legacy values shown in the overview must survive unrelated edits');
 if(kind==='search'){
  const staleEdit=await openSummary(page,interact,kind,id);
  await page.evaluate(async()=>{(await import('/model.js')).model.activate('search','own-s2');});
  const switched=await state(page);await interact(staleEdit);await page.locator('.criteria-summary').waitFor({state:'detached'});
  assert.equal(await page.locator('#entity-form').count(),0,'A stale overview cannot open an editor for a different active entity');
  assert.deepEqual(coreState(await state(page)),coreState(switched),'Rejecting stale editing cannot save or bill anything');
  await openSummary(page,interact,'search','own-s2');await interact(page.locator('.criteria-summary-actions [data-action="close"]'));
 }
 if(kind==='property'){
  await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js'),raw=JSON.parse(localStorage.getItem(STORAGE_KEY));Object.assign(raw.properties.find(item=>item.id==='own-p1'),{type:'Ház',lotArea:640.5,floor:null,balcony:false,elevator:false});localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));});
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#workspace-profile-summary').waitFor();await openSummary(page,interact,kind,id);await summaryIncludes(page,'lotArea',/640[,.]5/,'m²');await interact(page.locator('.criteria-summary-actions [data-action="close"]'));
 }
 console.log(`Criteria overview ${kind} ${viewport.name}: all configured values, zero/false distinctions, read-only state, explicit editing, preserved legacy values and aligned bounds passed.`);
}

async function assertReachable(page){
 const dock=page.locator('.discovery-decision-dock');assert.equal(await dock.isVisible(),true);assert.equal(await dock.locator('.card-actions>button').count(),2);assert.equal(await dock.locator('[data-action="details"]').count(),0);
 const details=await dock.evaluate(element=>({position:getComputedStyle(element).position,width:element.clientWidth,scroll:element.scrollWidth}));assert.equal(details.position,'fixed');assert.ok(details.scroll<=details.width+1);
 for(const action of ['pass','like']){
  const proof=await dock.locator(`[data-action="${action}"]`).evaluate(element=>{const b=element.getBoundingClientRect();const top=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return{left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:innerWidth,height:innerHeight,hit:element===top||element.contains(top)};});
  assert.ok(proof.left>=0&&proof.right<=proof.width+1&&proof.top>=0&&proof.bottom<=proof.height+1,`${action} must stay in the viewport without scrolling`);assert.equal(proof.hit,true,`${action} must be directly clickable above the content`);
 }
}

async function verifyDock(page,interact,kind,viewport){
 await fresh(page,kind,true);await assertReachable(page);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight>innerHeight),'The fixture must contain genuinely scrollable discovery content');
 for(const fraction of [0,.5,1]){
  await page.evaluate(async fraction=>{window.scrollTo({top:(document.documentElement.scrollHeight-innerHeight)*fraction,behavior:'instant'});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));},fraction);
  await assertReachable(page);
 }
 const beforeDetails=await state(page),candidateTitle=await page.locator('#candidate h2').innerText();
 await interact(page.locator('#candidate .listing-title-link'));await page.locator('#public-listing').waitFor();
 assert.match(new URL(page.url()).pathname,new RegExp(`^/${kind==='search'?'ingatlan/property':'kereses/search'}-[a-f0-9]{64}$`));assert.equal(new URL(page.url()).hash,'','Public listing navigation uses a clean URL without a fragment');assert.equal(await page.locator('.modal').count(),0,'Details opens a separate public page');
 const publicDock=page.locator('.public-listing-decision-dock'),detailActions=publicDock.locator('[data-action="public-listing-decision"]');
 assert.equal(await detailActions.count(),2,'The public page retains the same two decision actions as discovery');
 assert.equal(await publicDock.evaluate(element=>getComputedStyle(element).position),'fixed');assert.equal(await page.locator('.public-listing-context [data-action="public-listing-decision"]').count(),0,'The fixed actions belong to the viewed listing, outside the active-profile block');
 for(const fraction of [0,.5,1]){
  await page.evaluate(async fraction=>{window.scrollTo({top:(document.documentElement.scrollHeight-innerHeight)*fraction,behavior:'instant'});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));},fraction);
  assert.equal(await page.locator('.discovery-decision-dock').count(),0,'Discovery decisions must not overlay the public detail page at any scroll position');
  for(const button of await detailActions.all()){
   const proof=await button.evaluate(element=>{const b=element.getBoundingClientRect(),top=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return{left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:innerWidth,height:innerHeight,hit:element===top||element.contains(top)};});
   assert.ok(proof.left>=0&&proof.right<=proof.width+1&&proof.top>=0&&proof.bottom<=proof.height+1,'Public decisions stay visible without scrolling to them');assert.equal(proof.hit,true,'Public decisions remain directly tappable at the top, middle and bottom');
  }
 }
 await interact(page.locator('[data-action="public-listing-back"]').first());await page.locator('#candidate').waitFor();await assertReachable(page);
 assert.equal(new URL(page.url()).hash,'#discover');assert.equal(await page.locator('#candidate h2').innerText(),candidateTitle,'Returning from details restores the same candidate');
 const afterDetails=await state(page);assert.deepEqual(afterDetails.active,beforeDetails.active);assert.deepEqual(afterDetails.decisions,beforeDetails.decisions);assert.equal(afterDetails.credits,beforeDetails.credits,'Viewing and returning from details cannot bill or decide');
 if(viewport.width<=720){
  await interact(page.locator('.mobile-menu'));assert.equal(await page.locator('.discovery-decision-dock').isVisible(),false,'The mobile navigation must own its click targets');
  await page.setViewportSize({width:800,height:1100});await assertReachable(page);
  await page.setViewportSize({width:viewport.width,height:viewport.height});assert.equal(await page.locator('.discovery-decision-dock').isVisible(),false);
  await interact(page.locator('.sidebar .nav-button[data-page="discover"]'));await assertReachable(page);
 }
 const before=await state(page);await interact(page.locator('.card-actions [data-action="pass"]'));await page.waitForFunction(async count=>(await import('/model.js')).model.getState().decisions.length===count+1,before.decisions.length);await page.locator('#candidate').waitFor();await assertReachable(page);
 const next=await state(page);await interact(page.locator('.card-actions [data-action="like"]'));await page.waitForFunction(async count=>(await import('/model.js')).model.getState().decisions.length===count+1,next.decisions.length);
 const after=await state(page);assert.equal(after.credits,next.credits-(kind==='property'?2:0),'Fixed decisions must retain the ordinary billing rules');
 if(await page.locator('.modal').count())await interact(page.locator('.modal [data-action="close"]').last());
 console.log(`Decision dock ${kind} ${viewport.name}: top/middle/bottom viewport reachability, public-detail navigation and return, unobstructed page/menu controls and normal pass/like billing passed.`);
}

async function verify(browser,viewport){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});
 await mockMapTiles(context);
 if(viewport.name==='mobile')await installEditorViewportMock(context);
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());await context.route('https://images.unsplash.com/**',route=>route.abort());
 const page=await context.newPage();page.setDefaultTimeout(10000);page.setDefaultNavigationTimeout(20000);const errors=[];page.on('pageerror',error=>errors.push(error.message));const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await fresh(page);
  for(const kind of ['property','search'])await verifyCriteriaSummary(page,interact,kind,viewport);
  for(const kind of ['property','search'])await createWizard(page,interact,kind,viewport);
  for(const kind of ['search','property'])await verifyDock(page,interact,kind,viewport);
  assert.deepEqual(errors,[]);console.log(`Wizard ${viewport.name}: all six named topics with visual type cards, validation, backward edits without draft loss, nullable bounds, optional choices, one final save and edits passed.`);
 }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`wizard-dock-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}
 finally{await context.close();}
}
const browser=await chromium.launch({headless:true});
try{for(const viewport of viewports)await verify(browser,viewport);}finally{await browser.close();}
