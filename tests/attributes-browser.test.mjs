/** Real-browser optional attributes: multi-choice persistence and seller tri-state values. */
import {mockMapTiles} from './map-browser-network.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fillRequiredSellerAttributes,editorField,editorSave,editorStep,choosePropertyType,setAttributeChoice,fillRoomBound,setSellerFloor,setBuildingFloors,setEnergyRating,setConstructionAge,assertConstructionYearSlider,assertAddressPrivacyControls,assertNullableAmenities,assertBuildingSelectors,setAtticPreference,setSearchFloor,setSearchAmenity,assertRequiredFeedback} from './editor-browser-helpers.mjs';

const modulePath=process.env.PLAYWRIGHT_MODULE;
const playwrightUrl=modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href;
const {chromium}=await import(playwrightUrl);
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const screenshots=resolve('.local/browser-tests/screenshots');
const viewports=[{name:'desktop',width:1280,height:900,touch:false},{name:'tablet',width:800,height:1100,touch:true},{name:'mobile',width:390,height:844,touch:true}];
let visit=0;
const state=page=>page.evaluate(async()=> (await import('/model.js')).model.getState());
async function location(page,interact){await (await editorField(page,'#location-input')).fill('Debrecen');await interact(page.locator('[data-location-id="city:Debrecen"]'));}
async function assertEditorPage(page){await page.locator('#onboarding-page #entity-form').waitFor();assert.equal(await page.locator('.modal #entity-form').count(),0,'Owned profile forms use the standalone wizard');await page.locator('#editor-step-0').waitFor({state:'visible'});assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'),'0');}
async function openNew(page,interact,kind){await page.goto(`${origin}/?attributes-visit=${++visit}#${kind==='search'?'searches':'properties'}`,{waitUntil:'domcontentloaded'});await interact(page.locator(`.page-heading [data-action="new"][data-kind="${kind}"]`));await assertEditorPage(page);}
async function edit(page,interact,kind,id){await page.goto(`${origin}/?attributes-visit=${++visit}#${kind==='search'?'searches':'properties'}`,{waitUntil:'domcontentloaded'});await interact(page.locator(`[data-action="edit"][data-id="${id}"]`));await assertEditorPage(page);}
async function save(page,interact,createdSearch=false){await editorSave(page,interact);if(createdSearch){await page.getByRole('heading',{name:'Elkészült a keresésed.',exact:true}).waitFor();await interact(page.locator('.search-created-actions [data-action="close"]'));}await page.locator('#entity-form').waitFor({state:'detached'});}
async function assertConstructionYearScaleAnchors(page){
 const geometry=await page.locator('.construction-year-scale').evaluate(scale=>{
  const box=element=>{const rect=element.getBoundingClientRect();return {left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,center:rect.left+rect.width/2,width:rect.width};};
  const label=element=>{const rect=box(element),marker=getComputedStyle(element,'::before');return {...rect,marker:{content:marker.content,anchor:rect.left+parseFloat(marker.left),top:rect.top+parseFloat(marker.top),height:parseFloat(marker.height),width:parseFloat(marker.width)}};};
  return {scale:box(scale),slider:box(document.querySelector('#f-constructionYear-slider')),output:box(document.querySelector('#constructionYear-value')),unknown:label(scale.querySelector('.construction-year-unknown')),unknownText:scale.querySelector('.construction-year-unknown').textContent,ticks:[...scale.querySelectorAll('span')].map(element=>({...label(element),year:Number(element.dataset.year)})),maximum:Number(document.querySelector('#f-constructionYear-slider').max)};
 });
 assert.equal(geometry.unknownText,'Nincs megadva');assert.ok(Math.abs(geometry.unknown.left-geometry.scale.left)<1,'Unknown year is labelled at the first slider point');
 const [first,second,third]=geometry.ticks;
 assert.equal(first.year,1950);assert.ok(Math.abs(first.center-geometry.scale.left-geometry.scale.width*10/geometry.maximum)<1,'The 1950-or-earlier label aligns with the last point of that range');
 assert.ok(Math.abs((second.center-first.center)-(third.center-second.center))<1,'The first year label keeps the same decade spacing as later labels');
 for(const tick of geometry.ticks)assert.ok(Math.min(geometry.unknown.right,tick.right)-Math.max(geometry.unknown.left,tick.left)<=1||Math.min(geometry.unknown.bottom,tick.bottom)-Math.max(geometry.unknown.top,tick.top)<=1,'The unknown label does not overlap a year label');
 assert.ok(geometry.unknown.right<=geometry.scale.right+1,'The first-point caption fits the slider at every viewport');
 const current=geometry.ticks.at(-1),labels=[{...geometry.unknown,index:0},...geometry.ticks.map(tick=>({...tick,index:tick.year-1940}))];
 for(const label of labels){assert.notEqual(label.marker.content,'none','Every caption has a visible tick marker');assert.ok(label.marker.height>=10&&label.marker.width>0,'Every tick is a visible vertical line');assert.ok(Math.abs(label.marker.anchor-geometry.scale.left-geometry.scale.width*label.index/geometry.maximum)<1,'Each marker points to the exact native slider position');}
 for(const label of [geometry.unknown,current]){assert.ok(label.bottom<geometry.slider.top,'Both endpoint captions sit above the slider');assert.ok(label.top>geometry.output.bottom,'Endpoint captions leave the selected-value output unobstructed');assert.ok(label.marker.top+label.marker.height>geometry.slider.top,'Upper-caption markers reach down towards the track');}
 for(const tick of geometry.ticks.slice(0,-1)){assert.ok(tick.top>geometry.slider.bottom,'Decade captions stay below the slider');assert.ok(tick.marker.top<geometry.slider.bottom,'Lower-caption markers reach up towards the track');}
}

async function verify(browser,viewport){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});
 await mockMapTiles(context);
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 const page=await context.newPage();page.setDefaultTimeout(8000);page.setDefaultNavigationTimeout(15000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await openNew(page,interact,'search');await location(page,interact);
  const searchTitle=`Opcionális keresési szempontok – ${viewport.name}`;await choosePropertyType(page,'Lakás',interact);assert.equal(await page.locator('#f-sharedGarden').count(),0,'Shared garden is no longer an available form criterion');
  await (await editorField(page,'#f-maxPrice')).fill('100');await (await editorField(page,'#f-minArea')).fill('40');await fillRoomBound(page,'minRooms','1',interact);
  for(const [name,values] of Object.entries({conditions:['Jó','Új/felújított'],buildings:['Tégla','Panel'],constructionAges:['10 évnél fiatalabb','10–30 év közötti'],views:['Kertre néző','Panorámás'],floors:['-1','0','0.5','8']})){
   for(const value of values)if(name==='floors')await setSearchFloor(page,value,true,interact);else await (await editorField(page,`input[name="${name}"][value="${value}"]`)).check();
  }
  await setAttributeChoice(page,'ceilingHeight','3 m feletti',interact);await setAtticPreference(page,'exclude',interact);await setAtticPreference(page,'only',interact);await setEnergyRating(page,'B',interact,{search:true});
  await editorStep(page,4,interact);for(const name of ['balcony','airConditioning','privateGarden'])assert.equal(await page.locator(`label.amenity-toggle-card[for="f-${name}"]`).isVisible(),true,'Every flat-search comfort option must be visible together');
  for(const name of ['balcony','excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'])if(['balcony','airConditioning','privateGarden'].includes(name))await setSearchAmenity(page,name,true,interact);else await (await editorField(page,`#f-${name}`)).check();
  const geometry=await page.locator('#onboarding-page').evaluate(element=>({width:element.clientWidth,scrollWidth:element.scrollWidth}));
  assert.ok(geometry.scrollWidth<=geometry.width+1,'Attribute choices must fit the standalone form without horizontal scrolling');
  await (await editorField(page,'#f-title')).fill(searchTitle);await save(page,interact,true);
  let saved=(await state(page)).searches.find(value=>value.title===searchTitle);assert.ok(saved);
  assert.equal(saved.atticPreference,'only');assert.equal(saved.minEnergyRating,'B');assert.deepEqual(saved.conditions,['Jó','Új/felújított']);assert.deepEqual(saved.buildings,['Tégla','Panel']);assert.deepEqual(saved.views,['Kertre néző','Panorámás']);assert.deepEqual(saved.floors,[-1,0,0.5,8]);assert.equal(saved.ceilingHeight,'3 m feletti');assert.equal(Object.hasOwn(saved,'sharedGarden'),false,'A retired criterion must not be persisted on the saved search');for(const name of ['balcony','excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'])assert.equal(saved[name],true);
  await edit(page,interact,'search',saved.id);
  assert.equal(await page.locator('input[name="conditions"][value="Jó"]').isChecked(),true);
  assert.equal(await page.locator('input[name="floors"][value="-1"]').isChecked(),true);
  assert.equal(await page.locator('#f-ceilingHeight').inputValue(),'3 m feletti');
  for(const input of await page.locator('.attribute-group input[type="checkbox"]').all()){if(!await input.isEnabled())continue;const name=await input.getAttribute('name');if(name==='floors')await setSearchFloor(page,await input.inputValue(),false,interact);else if(['balcony','airConditioning','privateGarden'].includes(name))await setSearchAmenity(page,name,false,interact);else await (await editorField(page,`#${await input.getAttribute('id')}`)).uncheck();}
  await setAtticPreference(page,'',interact);await setEnergyRating(page,'',interact,{search:true});await setAttributeChoice(page,'ceilingHeight','',interact);for(const name of ['balcony','excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'])if(['balcony','airConditioning','privateGarden'].includes(name))await setSearchAmenity(page,name,false,interact);else await (await editorField(page,`#f-${name}`)).uncheck();await save(page,interact);
  saved=(await state(page)).searches.find(value=>value.id===saved.id);
  for(const name of ['conditions','buildings','constructionAges','views','floors'])assert.deepEqual(saved[name],[]);
  assert.equal(saved.atticPreference,'');assert.equal(saved.minEnergyRating,'');assert.equal(saved.ceilingHeight,'');for(const name of ['balcony','excludeTopFloor','excludeGroundFloorAndBelow','airConditioning','privateGarden'])assert.equal(saved[name],false);
  await openNew(page,interact,'property');await location(page,interact);await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('12/A');await assertAddressPrivacyControls(page,interact);
  const propertyTitle=`Opcionális ingatlanadatok – ${viewport.name}`;await choosePropertyType(page,'Lakás',interact);assert.equal(await page.locator('#f-sharedGarden').count(),0,'Shared garden is no longer an available form criterion');
  await (await editorField(page,'#f-price')).fill('85');await (await editorField(page,'#f-area')).fill('65');await (await editorField(page,'#f-wholeRooms')).fill('3');await (await editorField(page,'#f-halfRooms')).fill('0');
  for(const name of ['condition','building','constructionYear','view','ceilingHeight','floor','buildingFloors','insulated','airConditioning','solarPanels','privateGarden'])assert.equal(await page.locator(`#f-${name}`).inputValue(),'');
  await assertBuildingSelectors(page,interact);assert.equal(await page.locator('.building-selector-caption').count(),0,'The building legends replace duplicate lower choice instructions');
  await interact(page.locator('#editor-next'));await assertRequiredFeedback(page,'condition-validation-error',{group:'condition-group'});assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'),'3');
  await setAttributeChoice(page,'condition','Jó',interact);await interact(page.locator('#editor-step-button-4'));await assertRequiredFeedback(page,'floor-validation-error',{group:'floor-group'});assert.equal(await page.locator('#condition-validation-error').isVisible(),false,'Choosing a required picture clears its prior error');
  await setSellerFloor(page,'1',interact);await interact(page.locator('#editor-next-top'));await assertRequiredFeedback(page,'buildingFloors-validation-error',{group:'buildingFloors-group'});assert.equal(await page.locator('#floor-validation-error').isVisible(),false,'Selecting a floor clears its prior error');
  await fillRequiredSellerAttributes(page,interact);await mkdir(screenshots,{recursive:true});await page.locator('#property-floor-field').screenshot({path:resolve(screenshots,`building-selector-${viewport.name}.png`)});await (await editorField(page,'#f-title')).fill(propertyTitle);await save(page,interact);
  let property=(await state(page)).properties.find(value=>value.title===propertyTitle);assert.ok(property);
  assert.equal(property.condition,'Jó');assert.equal(property.floor,1);assert.equal(property.buildingFloors,4);for(const name of ['insulated','airConditioning','solarPanels','privateGarden','balcony'])assert.equal(property[name],null);
  await page.evaluate(async id=>{const {STORAGE_KEY}=await import('/model.js'),raw=JSON.parse(localStorage.getItem(STORAGE_KEY));Object.assign(raw.properties.find(item=>item.id===id),{secondaryHeatingType:'Klíma',isAttic:null,energyRating:'AA',energyRatingScheme:''});localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));},property.id);
  await edit(page,interact,'property',property.id);assert.equal(await page.locator('#f-energyRating-slider').inputValue(),'0');assert.match(await page.locator('#energyRating-legacy').innerText(),/AA/);await setAttributeChoice(page,'condition','Jó',interact);await save(page,interact);property=(await state(page)).properties.find(value=>value.id===property.id);assert.equal(property.isAttic,null,'An unrelated edit must not turn an unverified old attic value into No');assert.equal(property.energyRating,'AA');assert.equal(property.energyRatingScheme,'','An old certificate cannot be silently reclassified under the current scheme');
  await edit(page,interact,'property',property.id);
  await assertNullableAmenities(page,interact);await (await editorField(page,'#f-isAttic',interact)).check();
  for(const [name,value] of Object.entries({condition:'Új/felújított',building:'Csúsztatott zsalu',view:'Kertre néző',ceilingHeight:'3 m alatti'}))await setAttributeChoice(page,name,value,interact);
  await assertConstructionYearSlider(page,interact);await assertConstructionYearScaleAnchors(page);await setConstructionAge(page,'10–30 év közötti',interact);await setSellerFloor(page,'-1',interact);
  for(const [name,value] of Object.entries({insulated:'false',airConditioning:'true',solarPanels:'',privateGarden:'true'}))await setAttributeChoice(page,name,value,interact);
  await setBuildingFloors(page,'4',interact);
  await setAttributeChoice(page,'heatingType','Hőszivattyú',interact);assert.equal(await page.locator('#f-secondaryHeatingType').count(),0,'Retired secondary heating has no editor control');await setEnergyRating(page,'A+',interact);await (await editorField(page,'input[name="parkingTypes"][value="Udvari beálló"]')).check();await (await editorField(page,'input[name="parkingTypes"][value="Garázs"]')).check();
  await save(page,interact);
  property=(await state(page)).properties.find(value=>value.id===property.id);
  assert.equal(property.isAttic,true);assert.equal(property.constructionYear,new Date().getUTCFullYear()-20);assert.equal(property.constructionYearExact,false);assert.equal(property.floor,-1);assert.equal(property.insulated,false);assert.equal(property.airConditioning,true);assert.equal(property.solarPanels,null);assert.equal(property.heatingType,'Hőszivattyú');assert.equal(Object.hasOwn(property,'secondaryHeatingType'),false);assert.equal(property.energyRating,'A+');assert.equal(property.energyRatingScheme,'2023');assert.deepEqual(property.parkingTypes,['Udvari beálló','Garázs']);assert.equal(property.wholeRooms,3);assert.equal(property.halfRooms,0);assert.equal(property.rooms,3);assert.equal(property.buildingFloors,4);assert.equal(property.privateGarden,true);assert.equal(Object.hasOwn(property,'sharedGarden'),false);
  await edit(page,interact,'property',property.id);
  assert.equal(await page.locator('#f-floor').inputValue(),'-1');assert.equal(await page.locator('#f-insulated').inputValue(),'false');assert.equal(await page.locator('#f-airConditioning').inputValue(),'true');assert.equal(await page.locator('#f-solarPanels').inputValue(),'');
  assert.equal(await page.locator('#f-building').inputValue(),'Csúsztatott zsalu');assert.equal(await page.locator('#f-heatingType').inputValue(),'Hőszivattyú');assert.equal(await page.locator('#f-secondaryHeatingType').count(),0);assert.equal(await page.locator('input[name="parkingTypes"][value="Udvari beálló"]').isChecked(),true);assert.equal(await page.locator('input[name="parkingTypes"][value="Garázs"]').isChecked(),true);assert.equal(await page.locator('#f-wholeRooms').inputValue(),'3');assert.equal(await page.locator('#f-halfRooms').inputValue(),'0');
  assert.equal(await page.locator('#f-buildingFloors').inputValue(),'4');assert.equal(await page.locator('#f-privateGarden').inputValue(),'true');assert.equal(await page.locator('#f-sharedGarden').count(),0);
  const floor=await editorField(page,'#f-floor',interact);
  assert.equal(await floor.getAttribute('type'),'hidden');
  assert.deepEqual((await page.locator('.building-floor-row[data-building-number="floor"]').evaluateAll(buttons=>buttons.map(button=>button.dataset.buildingNumberValue))).sort(),['-1','0','0.5','1','2','3','4','5','6','7','8','other'].sort());
  assert.match(await page.locator('.building-floor-row[data-building-number="floor"][data-building-number-value="0.5"]').innerText(),/Magasföldszint/);assert.match(await page.locator('.building-floor-row[data-building-number="floor"][data-building-number-value="8"]').innerText(),/8/);
  await setSellerFloor(page,'0.5',interact);await setBuildingFloors(page,'0',interact);await save(page,interact);property=(await state(page)).properties.find(value=>value.id===property.id);assert.equal(property.floor,0.5);assert.equal(property.floorIsUpperRange,false);assert.equal(property.buildingFloors,0,'A raised ground-only building remains valid');
  await edit(page,interact,'property',property.id);assert.equal(await page.locator('#f-floor').inputValue(),'0.5');await setSellerFloor(page,'9',interact);await setBuildingFloors(page,'12',interact);await save(page,interact);property=(await state(page)).properties.find(value=>value.id===property.id);assert.equal(property.floor,9);assert.equal(property.floorIsUpperRange,false,'The Other control preserves an exact ninth floor');
  // An older unknown upper-floor record remains uncertain until the seller explicitly replaces it.
  await page.evaluate(async id=>{const {STORAGE_KEY}=await import('/model.js'),raw=JSON.parse(localStorage.getItem(STORAGE_KEY)),legacy=raw.properties.find(item=>item.id===id);Object.assign(legacy,{floor:9,buildingFloors:12,floorIsUpperRange:true});localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));},property.id);
  await edit(page,interact,'property',property.id);await setEnergyRating(page,'A++',interact);await save(page,interact);property=(await state(page)).properties.find(value=>value.id===property.id);assert.equal(property.floor,9);assert.equal(property.floorIsUpperRange,true,'Changing an unrelated field must preserve an old unknown 9+ floor');
  await edit(page,interact,'property',property.id);await setSellerFloor(page,'12',interact);assert.equal(await page.locator('#f-floorOther').inputValue(),'12');assert.equal(await page.locator('#f-floorIsUpperRange').inputValue(),'false');await save(page,interact);property=(await state(page)).properties.find(value=>value.id===property.id);assert.equal(property.floor,12,'The Other control saves the actual exact higher floor');assert.equal(property.floorIsUpperRange,false);
  await edit(page,interact,'property',property.id);assert.equal(await page.locator('#f-floor').inputValue(),'12');assert.equal(await page.locator('#f-buildingFloors').inputValue(),'12');assert.equal(await page.locator('#f-privateGarden').inputValue(),'true');assert.equal(await page.locator('#f-sharedGarden').count(),0);
  await editorStep(page,3,interact);const wallBefore=await page.locator('#f-building').inputValue();await interact(page.locator('#building-help-property-2'));await page.locator('#building-help-panel').waitFor();assert.match(await page.locator('#building-help-title').innerText(),/Csúsztatott zsalu/);assert.ok((await page.locator('#building-help-content').innerText()).trim().length>20);assert.equal(await page.locator('#f-building').inputValue(),wallBefore,'Reading masonry information must not choose or clear an option');await interact(page.locator('#building-help-close'));await page.locator('#building-help-panel').waitFor({state:'hidden'});
  await setAttributeChoice(page,'privateGarden','',interact);
  for(const name of ['condition','building','view','ceilingHeight']){const value=await page.locator(`#f-${name}`).inputValue();const card=await editorField(page,`[data-attribute-name="${name}"][data-attribute-value="${value}"]`,interact);assert.equal(await card.getAttribute('aria-pressed'),'true');await interact(card);assert.equal(await page.locator(`#f-${name}`).inputValue(),'','Clicking the selected optional card must clear its value');assert.equal(await card.getAttribute('aria-pressed'),'false');}
  await setBuildingFloors(page,'',interact);await interact(page.locator('#editor-save-top'));assert.equal(await page.locator('#editor-step-3').isVisible(),true,'Cleared required seller attributes must block saving');await assertRequiredFeedback(page,'condition-validation-error',{group:'condition-group'});assert.equal((await state(page)).properties.find(value=>value.id===property.id).condition,'Új/felújított','Invalid edits must preserve the saved property');await setAttributeChoice(page,'condition','Jó',interact);await interact(page.locator('#editor-save-top'));await assertRequiredFeedback(page,'buildingFloors-validation-error',{group:'buildingFloors-group'});await fillRequiredSellerAttributes(page,interact,{condition:'Jó',buildingFloors:'12'});await save(page,interact);property=(await state(page)).properties.find(value=>value.id===property.id);assert.equal(property.condition,'Jó');for(const name of ['building','view','ceilingHeight'])assert.equal(property[name],'');assert.equal(property.buildingFloors,12);assert.equal(property.privateGarden,null);
  // Exercise land in this same account and viewport, including the native
  // unknown/zero slider positions and a return to residential requirements.
  const assertLandFields=async()=>{
   assert.ok(await page.locator('[data-residential-fields]').count()>0);
   for(const block of await page.locator('[data-residential-fields]').all()){
    assert.equal(await block.isVisible(),false,'Land editors hide every residential topic');
    assert.equal(await block.locator('input,select,textarea,button').evaluateAll(controls=>controls.every(control=>control.disabled)),true,'Hidden residential controls cannot participate in validation or form submission');
   }
   assert.match(await page.locator('#editor-step-button-4').innerText(),/Közművek/);
   assert.equal(await page.locator('[data-attribute-value="available"],input[value="available"]').count(),0,'The unqualified Van utility status is not offered');
  };
  const setLandPercent=async(name,value)=>{
   const slider=await editorField(page,`#f-${name}-slider`,interact);await slider.focus();await slider.press('Home');
   for(let index=0;index<=value;index++)await slider.press('ArrowRight');
   assert.equal(await page.locator(`#f-${name}`).inputValue(),value<0?'':String(value));
  };
  await openNew(page,interact,'property');await location(page,interact);await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('12/A');await choosePropertyType(page,'Telek',interact);await assertLandFields();
  const landTitle=`Építési telek – ${viewport.name}`;await (await editorField(page,'#f-price',interact)).fill('35');await (await editorField(page,'#f-area',interact)).fill('860');
  assert.equal(await page.locator('#f-wholeRooms').isVisible(),false);assert.equal(await page.locator('#f-halfRooms').isEnabled(),false);assert.equal(await page.locator('#f-lotArea').isEnabled(),false);
  for(const [name,value] of [['landType','Lakóövezeti telek'],['landPosition','Belterület'],['landZone','Lke']])await setAttributeChoice(page,name,value,interact);
  await setLandPercent('maxBuildability',0);await (await editorField(page,'#f-maxBuildingHeight',interact)).fill('7.5');
  for(const [name,value] of [['landElectricity','plot'],['landWater','street'],['landGas','none']])await setAttributeChoice(page,name,value,interact);
  await (await editorField(page,'#f-title',interact)).fill(landTitle);await save(page,interact);
  let land=(await state(page)).properties.find(value=>value.title===landTitle);assert.ok(land);assert.deepEqual([land.rooms,land.wholeRooms,land.halfRooms,land.condition,land.floor,land.buildingFloors,land.lotArea],[0,null,null,'',null,null,null]);assert.deepEqual([land.maxBuildability,land.maxBuildingHeight,land.landElectricity,land.landWater,land.landGas,land.landSewer],[0,7.5,'plot','street','none','']);
  await page.reload({waitUntil:'domcontentloaded'});await edit(page,interact,'property',land.id);await assertLandFields();assert.equal(await page.locator('#f-landType').inputValue(),'Lakóövezeti telek');assert.equal(await page.locator('#f-maxBuildability').inputValue(),'0');assert.equal(await page.locator('#f-maxBuildingHeight').inputValue(),'7.5');
  for(const name of ['landType','landPosition','landZone','landElectricity','landWater','landGas'])await setAttributeChoice(page,name,'',interact);
  await setLandPercent('maxBuildability',-1);await (await editorField(page,'#f-maxBuildingHeight',interact)).fill('');await save(page,interact);
  land=(await state(page)).properties.find(value=>value.id===land.id);assert.deepEqual([land.landType,land.landPosition,land.landZone,land.maxBuildability,land.maxBuildingHeight,land.landElectricity,land.landWater,land.landGas],['','','',null,null,'','',''],'Optional land facts clear without inventing zero or a utility status');
  await edit(page,interact,'property',land.id);await choosePropertyType(page,'Lakás',interact);await (await editorField(page,'#f-wholeRooms',interact)).fill('2');assert.equal(await page.locator('#f-wholeRooms').isEnabled(),true);await (await editorField(page,'#f-halfRooms',interact)).fill('0');
  await editorStep(page,3,interact);await interact(page.locator('#editor-next'));await assertRequiredFeedback(page,'condition-validation-error',{group:'condition-group'});await fillRequiredSellerAttributes(page,interact);await save(page,interact);land=(await state(page)).properties.find(value=>value.id===land.id);assert.equal(land.type,'Lakás');assert.equal(land.rooms,2);assert.equal(land.landType,'');assert.equal(land.maxBuildability,null);
  await openNew(page,interact,'search');await location(page,interact);await choosePropertyType(page,'Telek',interact);await assertLandFields();
  const landSearchTitle=`Telket keresek – ${viewport.name}`;await (await editorField(page,'#f-maxPrice',interact)).fill('55');await (await editorField(page,'#f-minArea',interact)).fill('600');
  for(const [name,values] of Object.entries({landTypes:['Lakóövezeti telek','Egyéb telek'],landPositions:['Belterület','Zártkert'],landZones:['Lke','Lf'],landElectricityOptions:['plot','street'],landWaterOptions:['plot'],landGasOptions:['none']}))for(const value of values)await (await editorField(page,`input[name="${name}"][value="${value}"]`,interact)).check();
  await setLandPercent('minBuildability',0);await (await editorField(page,'#f-minBuildingHeight',interact)).fill('6');await (await editorField(page,'#f-title',interact)).fill(landSearchTitle);await save(page,interact,true);
  let landSearch=(await state(page)).searches.find(value=>value.title===landSearchTitle);assert.ok(landSearch);assert.deepEqual(landSearch.landTypes,['Lakóövezeti telek','Egyéb telek']);assert.deepEqual(landSearch.landZones,['Lke','Lf']);assert.deepEqual(landSearch.landElectricityOptions,['plot','street']);assert.deepEqual([landSearch.minBuildability,landSearch.minBuildingHeight,landSearch.minRooms,landSearch.maxRooms,landSearch.conditions,landSearch.floors,landSearch.heatingTypes],[0,6,null,null,[],[],[]]);
  await page.reload({waitUntil:'domcontentloaded'});await edit(page,interact,'search',landSearch.id);await assertLandFields();assert.equal(await page.locator('input[name="landTypes"][value="Egyéb telek"]').isChecked(),true);assert.equal(await page.locator('input[name="landElectricityOptions"][value="street"]').isChecked(),true);assert.equal(await page.locator('#f-minBuildability').inputValue(),'0');assert.equal(await page.locator('#f-minBuildingHeight').inputValue(),'6');
  for(const name of ['landTypes','landPositions','landZones','landElectricityOptions','landWaterOptions','landGasOptions']){const selectedIds=await page.locator(`input[name="${name}"]:checked`).evaluateAll(inputs=>inputs.map(input=>input.id));for(const id of selectedIds)await (await editorField(page,`#${id}`,interact)).uncheck();}
  await setLandPercent('minBuildability',-1);await (await editorField(page,'#f-minBuildingHeight',interact)).fill('');await save(page,interact);landSearch=(await state(page)).searches.find(value=>value.id===landSearch.id);assert.deepEqual([landSearch.landTypes,landSearch.landPositions,landSearch.landZones,landSearch.landElectricityOptions,landSearch.landWaterOptions,landSearch.landGasOptions,landSearch.minBuildability,landSearch.minBuildingHeight],[[],[],[],[],[],[],null,null]);
  assert.deepEqual(errors,[],'Optional attribute forms must not emit frontend errors');
  console.log(`Attributes browser ${viewport.name}: optional defaults, multiple selections, reload/edit persistence, clearing, basement, true/false/unknown amenities and land sale/search/type-switch persistence passed.`);
 }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`attributes-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}
 finally{await context.close();}
}
const browser=await chromium.launch({headless:true});
try{for(const viewport of viewports)await verify(browser,viewport);}finally{await browser.close();}
