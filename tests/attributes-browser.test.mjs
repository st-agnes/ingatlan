/** Real-browser optional attributes: multi-choice persistence and seller tri-state values. */
import {mockMapTiles} from './map-browser-network.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fillRequiredSellerAttributes,editorField,editorSave,editorStep,choosePropertyType,setAttributeChoice,fillRoomBound,setSellerFloor,setBuildingFloors,setEnergyRating,setConstructionAge,assertConstructionYearSlider,assertAddressPrivacyControls,assertNullableAmenities,assertBuildingSelectors,setAtticPreference,setSearchFloor,setSearchAmenity,assertRequiredFeedback,assertLocationRequired} from './editor-browser-helpers.mjs';

const modulePath=process.env.PLAYWRIGHT_MODULE;
const playwrightUrl=modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href;
const {chromium}=await import(playwrightUrl);
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const screenshots=resolve('.local/browser-tests/screenshots');
const viewports=[{name:'desktop',width:1280,height:900,touch:false},{name:'tablet',width:800,height:1100,touch:true},{name:'mobile',width:390,height:844,touch:true}];
let visit=0;
const state=page=>page.evaluate(async()=> (await import('/model.js')).model.getState());
async function location(page,interact){await (await editorField(page,'#location-input')).fill('Debrecen');await interact(page.locator('[data-location-id="city:Debrecen"]'));}
async function assertEditorPage(page,kind){await page.locator('#onboarding-page #entity-form').waitFor();assert.equal(await page.locator('.modal #entity-form').count(),0,'Owned profile forms use the standalone wizard');await page.locator('#editor-step-0').waitFor({state:'visible'});assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'),'0');await assertFreeFormLabel(page,kind);}
async function openNew(page,interact,kind){await page.goto(`${origin}/?attributes-visit=${++visit}#${kind==='search'?'searches':'properties'}`,{waitUntil:'domcontentloaded'});await interact(page.locator(`.page-heading [data-action="new"][data-kind="${kind}"]`));await assertEditorPage(page,kind);}
async function edit(page,interact,kind,id){await page.goto(`${origin}/?attributes-visit=${++visit}#${kind==='search'?'searches':'properties'}`,{waitUntil:'domcontentloaded'});await interact(page.locator(`[data-action="edit"][data-id="${id}"]`));await assertEditorPage(page,kind);}
async function save(page,interact,createdSearch=false){await editorSave(page,interact);if(createdSearch){await page.getByRole('heading',{name:'Elkészült a keresésed.',exact:true}).waitFor();await interact(page.locator('.search-created-actions [data-action="close"]'));}await page.locator('#entity-form').waitFor({state:'detached'});}
async function assertFreeFormLabel(page,kind){
 const label=page.locator('.onboarding-free-label');if(await page.locator('#entity-form').getAttribute('data-editing')==='true'){assert.equal(await label.count(),0,'Editing an existing property or search has no free-listing banner');return;}assert.equal(await label.count(),1);
 assert.equal((await label.innerText()).trim(),kind==='property'?'Ingyenes hirdetés':'Ingyenes keresői hirdetés');
 const proof=await label.evaluate(element=>{const panel=document.querySelector('.onboarding-editor'),shell=document.querySelector('.onboarding-form-shell'),rect=element.getBoundingClientRect(),box=panel.getBoundingClientRect();return {outside:!panel.contains(element),shared:!!shell?.contains(element)&&shell.contains(panel),label:{top:rect.top,bottom:rect.bottom,left:rect.left,right:rect.right},panel:{top:box.top,left:box.left,right:box.right},background:getComputedStyle(element).backgroundColor};});
 assert.ok(proof.outside&&proof.shared,'The free-listing label belongs above the white editor, in its shared shell');
 assert.ok(proof.label.top<proof.panel.top&&proof.label.bottom>=proof.panel.top-2,'The label emerges from behind the top edge of the editor');
 assert.ok(proof.label.left>=proof.panel.left-1&&proof.label.right<=proof.panel.right+1,'The label fits within the form width');
 const [red,green,blue]=proof.background.match(/[\d.]+/g).map(Number);assert.ok(red>green&&green>blue,'The free-listing label has an orange background');
}
async function landUtilityValues(page,name){
 return page.locator(`input[name="${name}"]`).evaluateAll(inputs=>inputs.filter(input=>!input.disabled&&(input.type!=='checkbox'||input.checked)).map(input=>input.value).filter(Boolean));
}
async function setLandUtility(page,name,value,interact){
 await editorStep(page,4,interact);const button=page.locator(`[data-land-utility-cycle="${name}"]`),expected=value?[value]:[];
 assert.equal(await button.count(),1,'One card cycles through the states of one utility');
 for(let attempt=0;attempt<5;attempt++){if(JSON.stringify(await landUtilityValues(page,name))===JSON.stringify(expected))break;await interact(button);}
 assert.deepEqual(await landUtilityValues(page,name),expected,'The utility card updates canonical form values');
 const label=value==='plot'?'Telken belül':value==='street'?'Utcában':value==='none'?'Nincs':name.endsWith('Options')?'Mindegy':'Nincs megadva';
 assert.equal((await page.locator(`#${name}-state`).innerText()).trim(),label);
 return button;
}
async function assertLandUtilities(page,search,interact){
 await editorStep(page,4,interact);const section=page.locator('.land-utilities-section');
 assert.equal(await section.count(),1);assert.equal((await section.locator('h3').innerText()).trim(),'Közművek');
 assert.equal(await section.locator('[data-land-utility-cycle]').count(),4,'The four utilities share one section with one card each');
 const names=['landElectricity','landWater','landGas','landSewer'].map(name=>name+(search?'Options':''));
 for(const name of names){assert.deepEqual(await landUtilityValues(page,name),[]);assert.equal((await page.locator(`#${name}-state`).innerText()).trim(),search?'Mindegy':'Nincs megadva');}
 const name=names[0],button=section.locator(`[data-land-utility-cycle="${name}"]`),art=[];
 for(const value of ['plot','street','none','']){await interact(button);assert.deepEqual(await landUtilityValues(page,name),value?[value]:[],'Each click advances exactly one of the four utility states');assert.equal(await button.getAttribute('data-state'),value||'unknown');art.push(await page.locator(`#${name}-illustration`).innerHTML());}
 assert.equal(new Set(art).size,4,'The artwork visibly distinguishes every utility state');
 const geometry=await page.locator('#onboarding-page').evaluate(element=>({width:element.clientWidth,scroll:element.scrollWidth}));assert.ok(geometry.scroll<=geometry.width+1,'The utility cards fit the viewport without horizontal scrolling');
}
async function assertLandAttributePresentation(page,percentName,search,interact){
 await editorStep(page,3,interact);
 const typeLegend=page.locator(`#${search?'landTypes':'landType'}-group>legend`);
 const headingSizes=await typeLegend.evaluate(element=>({subtype:getComputedStyle(element).fontSize,section:getComputedStyle(document.getElementById('editor-price-heading')).fontSize}));assert.equal(headingSizes.subtype,headingSizes.section,'Land subtype headings match the established section-heading size');
 const code=page.locator('#'+(search?'landZones':'landZone')+'-group .attribute-card-code').filter({hasText:/^Lke$/});assert.equal(await code.count(),1);
 const badge=await code.evaluate(element=>{const card=element.closest('.attribute-image-card'),rect=element.getBoundingClientRect(),box=card.getBoundingClientRect();return {code:element.textContent.trim(),caption:card.querySelector('.attribute-card-caption').textContent.trim(),top:rect.top-box.top,right:box.right-rect.right};});
 assert.equal(badge.code,'Lke');assert.doesNotMatch(badge.caption,/\(Lke\)/);assert.ok(badge.top>=0&&badge.top<=16&&badge.right>=0&&badge.right<=16,'Zoning codes occupy the top-right badge position');
 const geometry=await page.locator(`#f-${percentName}-slider`).evaluate(slider=>{const scale=slider.closest('.land-buildability-control').querySelector('.land-buildability-scale'),r=slider.getBoundingClientRect(),b=scale.getBoundingClientRect(),box=element=>{const tick=element.getBoundingClientRect(),rect=(element.querySelector('small')||element).getBoundingClientRect(),marker=getComputedStyle(element,'::before');return {index:Number(element.dataset.index),text:element.textContent.trim(),left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,anchor:tick.left+parseFloat(marker.left),marker:marker.content,height:parseFloat(marker.height),width:parseFloat(marker.width)};};return {slider:{left:r.left,right:r.right,top:r.top,bottom:r.bottom},scale:{left:b.left,right:b.right,width:b.width},ticks:[...scale.querySelectorAll('.land-buildability-tick')].map(box)};});
 assert.equal(geometry.ticks[0].text,search?'Mindegy':'Nincs megadva');assert.equal(geometry.ticks[0].index,-1);
 assert.ok(geometry.scale.left>geometry.slider.left&&geometry.scale.right<geometry.slider.right,'Tick positions leave room for the native thumb at both endpoints');
 for(const tick of geometry.ticks){assert.notEqual(tick.marker,'none');assert.ok(tick.height>=10&&tick.width>0,'Every caption has a visible vertical tick');assert.ok(Math.abs(tick.anchor-geometry.scale.left-geometry.scale.width*(tick.index+1)/101)<1,'Caption ticks point at the actual native slider value');assert.ok(tick.left>=geometry.slider.left-1&&tick.right<=geometry.slider.right+1,'Tick captions fit the slider width');}
 const unknown=geometry.ticks.find(tick=>tick.index===-1),zero=geometry.ticks.find(tick=>tick.index===0);assert.ok(unknown.bottom<geometry.slider.top,'Unspecified is labelled above the slider');assert.ok(zero.top>geometry.slider.bottom,'Zero remains separately labelled below the slider');
 assert.ok(Math.min(unknown.right,zero.right)-Math.max(unknown.left,zero.left)<=1||Math.min(unknown.bottom,zero.bottom)-Math.max(unknown.top,zero.top)<=1,'Unknown and zero captions do not overlap');
 const slider=page.locator(`#f-${percentName}-slider`),backing=page.locator(`#f-${percentName}`),before=await backing.inputValue();
 await slider.scrollIntoViewIfNeeded();
 for(const value of [-1,0,50,100]){
  // Start far from the target so a tap on a tick exercises native positioning,
  // rather than merely pressing the thumb already at that position.
  await slider.press(value===100?'Home':'End');
  const point=await slider.evaluate((element,value)=>{const tick=element.closest('.land-buildability-control').querySelector(`.land-buildability-tick[data-index="${value}"]`),rect=tick.getBoundingClientRect(),track=element.getBoundingClientRect(),marker=getComputedStyle(tick,'::before');return {x:rect.left+parseFloat(marker.left),y:track.top+track.height/2};},value);
  if(await page.evaluate(()=>navigator.maxTouchPoints>0))await page.touchscreen.tap(point.x,point.y);else await page.mouse.click(point.x,point.y);
  assert.equal(await backing.inputValue(),value<0?'':String(value),'A pointer action at the labelled tick selects that exact native slider value');
 }
 await slider.press('Home');for(let index=0;index<=(before===''?-1:Number(before));index++)await slider.press('ArrowRight');assert.equal(await backing.inputValue(),before);
}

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

/** A seller can locate unaddressed land without inventing a street or a public exact point. */
async function unaddressedLand(page,interact,viewport){
 await openNew(page,interact,'property');
 assert.deepEqual(await page.locator('.editor-progress [data-action="editor-step"]').evaluateAll(buttons=>buttons.slice(0,2).map(button=>button.getAttribute('aria-label'))),['Ingatlan típusa','Helyszín']);
 await choosePropertyType(page,'Telek',interact);await interact(page.locator('#editor-next-top'));await assertLocationRequired(page,{seller:true});
 assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'),'1','Land still requires a canonical town before its marker');
 await location(page,interact);await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('12/A');
 await page.locator('#f-hideHouseNumber').check();
 await (await editorField(page,'#f-price',interact)).fill('32');await page.locator('#f-area').fill('1000');await editorStep(page,5,interact);
 const retainedPhoto={name:'telek-helyszin.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQr7f/DwADewHd7G6LTwAAAABJRU5ErkJggg==','base64')};
 await page.locator('[data-photo-files]').setInputFiles(retainedPhoto);await page.locator('.property-photo-item').waitFor();await page.locator('[data-photo-upload-progress]').waitFor({state:'detached'});await editorStep(page,1,interact);
 const originState={...(await page.evaluate(()=>history.state)||{}),pointPageReturnCheck:'preserve-source-navigation'};
 await page.evaluate(state=>{history.replaceState(state,'');window.__pointOriginForm=document.getElementById('entity-form');window.__pointOriginPhoto=document.querySelector('.property-photo-item');},originState);
 await interact(page.locator('#property-no-address'));await page.locator('#property-point-page').waitFor();
 assert.equal(new URL(page.url()).hash,'#property-location-map');assert.equal(await page.locator('.modal').count(),0,'The point picker opens a normal page rather than a modal');assert.equal(await page.locator('#app').isVisible(),false,'The retained editor is not visible behind the map page');
 assert.equal(await page.locator('#property-point-picker input').count(),0,'The private pin map never adds a second location search');assert.equal(await page.locator('#property-point-confirm').isDisabled(),true,'An untouched map is not an implicit property coordinate');
 const center=page.locator('#property-point-picker .property-point-center');await page.waitForFunction(()=>!!document.querySelector('.property-point-center')&&!document.querySelector('.property-point-center').disabled);await interact(center);
 await page.waitForFunction(()=>!document.getElementById('property-point-confirm')?.disabled);assert.equal(await page.locator('#f-mapLatitude').inputValue(),'','A preview marker does not change the retained form');assert.equal(await page.locator('#f-noPostalAddress').inputValue(),'false');
 await page.goBack();await page.locator('#app').waitFor({state:'visible'});assert.equal(new URL(page.url()).hash,'#onboarding');assert.deepEqual(await page.evaluate(()=>history.state),originState);assert.equal(await page.locator('#f-mapLatitude').inputValue(),'');assert.equal(await page.evaluate(()=>window.__pointOriginForm===document.getElementById('entity-form')&&window.__pointOriginPhoto===document.querySelector('.property-photo-item')),true,'Browser Back retains the exact form and local photo nodes');
 await page.goForward();await page.locator('#property-point-page').waitFor();await page.locator('.property-point-marker').waitFor();assert.equal(await page.locator('#property-point-confirm').isEnabled(),true,'Forward restores the uncommitted preview without changing the form');
 await interact(page.locator('#property-point-cancel'));await page.locator('#app').waitFor({state:'visible'});assert.equal(await page.locator('#f-noPostalAddress').inputValue(),'false');assert.equal(await page.locator('#f-street').inputValue(),'Böszörményi út');assert.equal(await page.locator('#f-houseNumber').inputValue(),'12/A');assert.equal(await page.locator('#f-hideHouseNumber').isChecked(),true);
 await interact(page.locator('#property-no-address'));await page.locator('#property-point-page').waitFor();await page.waitForFunction(()=>!!document.querySelector('.property-point-center')&&!document.querySelector('.property-point-center').disabled);assert.equal(await page.locator('#property-point-confirm').isDisabled(),true,'A fresh map visit starts from confirmed data, not a cancelled preview');
 const canvas=page.locator('#property-point-picker .maplibregl-canvas');await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();if(viewport.touch)await page.touchscreen.tap(box.x+box.width*.51,box.y+box.height*.49);else await page.mouse.click(box.x+box.width*.51,box.y+box.height*.49);
 await page.waitForFunction(()=>!document.getElementById('property-point-confirm')?.disabled);assert.equal(await page.locator('#property-point-picker .property-point-marker').count(),1);
 assert.notEqual((await page.evaluate(async()=>(await import('/onboarding.js')).loadDraft())).data.noPostalAddress,true,'A selected point is not persisted before explicit confirmation');
 if(viewport.name==='mobile'){await mkdir(screenshots,{recursive:true});await page.locator('#property-point-page').screenshot({path:resolve(screenshots,'land-point-page-mobile.png')});}
 await interact(page.locator('#property-point-confirm'));await page.locator('#property-point-page').waitFor({state:'detached'});await page.locator('#app').waitFor({state:'visible'});assert.deepEqual(await page.evaluate(()=>history.state),originState);assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'),'1');assert.equal(await page.evaluate(()=>window.__pointOriginForm===document.getElementById('entity-form')&&window.__pointOriginPhoto===document.querySelector('.property-photo-item')),true,'Confirm also preserves the editor and its photo session');
 await editorStep(page,5,interact);await interact(page.locator('[data-photo-remove]'));await page.locator('.property-photo-item').waitFor({state:'detached'});await editorStep(page,1,interact);
 const point={latitude:Number(await page.locator('#f-mapLatitude').inputValue()),longitude:Number(await page.locator('#f-mapLongitude').inputValue())};
 assert.ok(point.latitude>47.4&&point.latitude<47.7&&point.longitude>21.4&&point.longitude<21.8);
 assert.equal(await page.locator('#f-noPostalAddress').inputValue(),'true');assert.equal(await page.locator('#f-street').isEnabled(),false);assert.equal(await page.locator('#f-houseNumber').isEnabled(),false);
 await interact(page.locator('#editor-next'));await page.locator('#editor-step-2').waitFor({state:'visible'});
 const title=`Cím nélküli telek – ${viewport.name}`;await page.locator('#f-price').fill('32');await page.locator('#f-area').fill('1000');if(viewport.name==='mobile'){await editorStep(page,4,interact);await page.locator('.land-utilities-section').screenshot({path:resolve(screenshots,'land-utilities-mobile.png')});}await (await editorField(page,'#f-title',interact)).fill(title);await save(page,interact);
 let saved=(await state(page)).properties.find(property=>property.title===title);assert.ok(saved);assert.equal(saved.type,'Telek');assert.equal(saved.addressDetails.streetId,null);assert.equal(saved.address,'');assert.equal(saved.hideStreet,true);assert.equal(saved.hideHouseNumber,true);
 assert.equal(saved.addressDetails.noPostalAddress,true);assert.equal(saved.addressDetails.latitude,point.latitude);assert.equal(saved.addressDetails.longitude,point.longitude);assert.equal(saved.addressDetails.street,'');assert.equal(saved.addressDetails.houseNumber,'');
 for(const field of ['mapLatitude','mapLongitude','latitude','longitude'])assert.equal(Object.hasOwn(saved,field),false,'The precise owner coordinate stays only in private addressDetails');
 await page.reload({waitUntil:'domcontentloaded'});await edit(page,interact,'property',saved.id);await editorStep(page,1,interact);
 assert.equal(await page.locator('#f-noPostalAddress').inputValue(),'true');assert.equal(Number(await page.locator('#f-mapLatitude').inputValue()),point.latitude);assert.equal(Number(await page.locator('#f-mapLongitude').inputValue()),point.longitude);
 await interact(page.locator('#property-map-point-open'));await page.waitForFunction(()=>!!document.querySelector('#property-point-picker .property-point-marker'));assert.equal(await page.locator('#property-point-confirm').isEnabled(),true,'Reopening restores the saved pin');await interact(page.locator('#property-point-cancel'));await page.locator('#property-point-page').waitFor({state:'detached'});
 await interact(page.locator('#property-use-postal-address'));assert.equal(await page.locator('#f-noPostalAddress').inputValue(),'false');assert.equal(await page.locator('#f-mapLatitude').inputValue(),'');assert.equal(await page.locator('#f-mapLongitude').inputValue(),'');assert.equal(await page.locator('#f-street').isEnabled(),true);
 await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('12/A');await page.locator('#f-hideStreet').uncheck();await page.locator('#f-hideHouseNumber').check();await save(page,interact);
 saved=(await state(page)).properties.find(property=>property.id===saved.id);assert.ok(saved.addressDetails.streetId);assert.equal(saved.hideStreet,false);assert.equal(saved.hideHouseNumber,true);assert.notEqual(saved.addressDetails.noPostalAddress,true,'Returning to a postal address removes map mode, rather than storing two addresses');assert.equal(saved.addressDetails.houseNumber,'12/A');
 await edit(page,interact,'property',saved.id);await editorStep(page,1,interact);await interact(page.locator('#property-no-address'));await page.waitForFunction(()=>!document.querySelector('#property-point-picker .property-point-center')?.disabled);await interact(page.locator('#property-point-picker .property-point-center'));await interact(page.locator('#property-point-confirm'));await page.locator('#property-point-page').waitFor({state:'detached'});
 assert.notEqual(await page.locator('#f-mapLatitude').inputValue(),'');await (await editorField(page,'#location-input',interact)).fill('Szeged');await interact(page.locator('[data-location-id="city:Szeged"]'));assert.equal(await page.locator('#f-mapLatitude').inputValue(),'','Changing the canonical municipality clears the old marker');assert.equal(await page.locator('#f-mapLongitude').inputValue(),'');await choosePropertyType(page,'Lakás',interact);assert.equal(await page.locator('#f-noPostalAddress').inputValue(),'false');assert.equal(await page.locator('#f-mapLatitude').inputValue(),'');assert.equal(await page.locator('#f-mapLongitude').inputValue(),'');assert.equal(await page.locator('#property-map-address-mode').isVisible(),false,'A residential type cannot retain an unaddressed-land escape hatch');
 await choosePropertyType(page,'Telek',interact);assert.equal(await page.locator('#f-noPostalAddress').inputValue(),'false');assert.equal(await page.locator('#f-mapLatitude').inputValue(),'','Switching back to land cannot resurrect a cleared exact coordinate');
 console.log(`Unaddressed land ${viewport.name}: required town, native feedback, real pin map, save/reload owner coordinates, postal privacy and type/mode clearing passed.`);
}


async function commercialFlow(page,interact,viewport){
 await openNew(page,interact,'property');
 assert.equal(await page.locator('#commercialType-group').isVisible(),false);
 await choosePropertyType(page,'Üzlethelyiség',interact);await editorStep(page,0,interact);
 const single=page.locator('#commercialType-group');assert.equal(await single.isVisible(),true);
 assert.equal(await single.locator('button[data-attribute-name="commercialType"]').count(),4);
 const illustrations=await single.locator('.attribute-card-illustration').evaluateAll(nodes=>nodes.map(node=>node.innerHTML));assert.equal(new Set(illustrations).size,4,'Commercial entrances have four distinct illustrations');
 assert.equal(await single.locator('legend').evaluate(element=>getComputedStyle(element).fontSize),await page.locator('#editor-price-heading').evaluate(element=>getComputedStyle(element).fontSize));
 await setAttributeChoice(page,'commercialType','Utcai bejáratos',interact);
 await interact(single.locator('[aria-pressed="true"]'));assert.equal(await page.locator('#f-commercialType').inputValue(),'','Repeating an optional subtype clears it');
 await setAttributeChoice(page,'commercialType','Udvarban található',interact);
 await location(page,interact);await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('12/A');
 await editorStep(page,2,interact);
 for(const name of ['wholeRooms','halfRooms']){assert.equal(await page.locator('#f-'+name).isVisible(),false);assert.equal(await page.locator('#f-'+name).isEnabled(),false);}
 await page.locator('#f-price').fill('45');await page.locator('#f-area').fill('75');
 await editorStep(page,3,interact);await setAttributeChoice(page,'condition','Jó',interact);
 for(const name of ['floor','buildingFloors']){assert.equal(await page.locator('#'+name+'-group').isVisible(),true);assert.equal(await page.locator('#'+name+'-group').getAttribute('aria-required'),'false');assert.equal(await page.locator('#required-f-'+name).isVisible(),false);assert.equal(await page.locator('#f-'+name).inputValue(),'');}
 await editorStep(page,4,interact);assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'),'4','An office/shop may continue without floor metadata');
 const title=`Udvari üzlethelyiség – ${viewport.name}`;await (await editorField(page,'#f-title',interact)).fill(title);await save(page,interact);
 let property=(await state(page)).properties.find(item=>item.title===title);assert.ok(property);assert.equal(property.commercialType,'Udvarban található');assert.equal(property.rooms,0);assert.equal(property.wholeRooms,null);assert.equal(property.halfRooms,null);assert.equal(property.floor,null);assert.equal(property.buildingFloors,null);
 await edit(page,interact,'property',property.id);assert.equal(await page.locator('.onboarding-free-label').count(),0);assert.equal(await page.locator('#f-commercialType').inputValue(),'Udvarban található');
 await setSellerFloor(page,'2',interact);await setBuildingFloors(page,'3',interact);await save(page,interact);property=(await state(page)).properties.find(item=>item.id===property.id);assert.equal(property.floor,2);assert.equal(property.buildingFloors,3);
 await openNew(page,interact,'search');await location(page,interact);await choosePropertyType(page,'Üzlethelyiség',interact);await editorStep(page,1,interact);
 const wanted=page.locator('#commercialTypes-group');assert.equal(await wanted.isVisible(),true);
 const inputs=wanted.locator('input[type="checkbox"]');await interact(inputs.nth(0).locator('..'));await interact(inputs.nth(1).locator('..'));
 await editorStep(page,2,interact);for(const name of ['minRooms','maxRooms'])assert.equal(await page.locator('#f-'+name).isEnabled(),false);
 await page.locator('#f-maxPrice').fill('60');await page.locator('#f-minArea').fill('50');await setSearchFloor(page,'2',true,interact);
 const searchTitle=`Üzlethelyiséget keresek – ${viewport.name}`;await (await editorField(page,'#f-title',interact)).fill(searchTitle);await save(page,interact,true);
 const search=(await state(page)).searches.find(item=>item.title===searchTitle);assert.ok(search);assert.deepEqual(search.commercialTypes,['Utcai bejáratos','Üzletházon belüli']);assert.equal(search.minRooms,null);assert.equal(search.maxRooms,null);assert.deepEqual(search.floors,[2]);
 await edit(page,interact,'search',search.id);assert.equal(await page.locator('.onboarding-free-label').count(),0);await choosePropertyType(page,'Lakás',interact);assert.equal(await wanted.isVisible(),false);await editorStep(page,2,interact);assert.equal(await page.locator('#f-minRooms').isEnabled(),true);
 console.log(`Commercial forms ${viewport.name}: illustrated subtypes, OR choices, omitted rooms, optional floors, edit banners and save/reload passed.`);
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
  await openNew(page,interact,'property');await choosePropertyType(page,'Lakás',interact);await location(page,interact);await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('12/A');await assertAddressPrivacyControls(page,interact);
  const propertyTitle=`Opcionális ingatlanadatok – ${viewport.name}`;await editorStep(page,2,interact);assert.equal(await page.locator('#f-sharedGarden').count(),0,'Shared garden is no longer an available form criterion');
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
  await openNew(page,interact,'property');await choosePropertyType(page,'Telek',interact);await location(page,interact);await page.locator('#f-street').fill('Böszörményi út');await page.locator('#f-houseNumber').fill('12/A');await editorStep(page,2,interact);await assertLandFields();
  const landTitle=`Építési telek – ${viewport.name}`;await (await editorField(page,'#f-price',interact)).fill('35');await (await editorField(page,'#f-area',interact)).fill('860');
  assert.equal(await page.locator('#f-wholeRooms').isVisible(),false);assert.equal(await page.locator('#f-halfRooms').isEnabled(),false);assert.equal(await page.locator('#f-lotArea').isEnabled(),false);
  for(const [name,value] of [['landType','Lakóövezeti telek'],['landPosition','Belterület'],['landZone','Lke']])await setAttributeChoice(page,name,value,interact);
  await setLandPercent('maxBuildability',0);await (await editorField(page,'#f-maxBuildingHeight',interact)).fill('7.5');
  await assertLandAttributePresentation(page,'maxBuildability',false,interact);await assertLandUtilities(page,false,interact);
  for(const [name,value] of [['landElectricity','plot'],['landWater','street'],['landGas','none']])await setLandUtility(page,name,value,interact);
  await (await editorField(page,'#f-title',interact)).fill(landTitle);await save(page,interact);
  let land=(await state(page)).properties.find(value=>value.title===landTitle);assert.ok(land);assert.deepEqual([land.rooms,land.wholeRooms,land.halfRooms,land.condition,land.floor,land.buildingFloors,land.lotArea],[0,null,null,'',null,null,null]);assert.deepEqual([land.maxBuildability,land.maxBuildingHeight,land.landElectricity,land.landWater,land.landGas,land.landSewer],[0,7.5,'plot','street','none','']);
  await page.reload({waitUntil:'domcontentloaded'});await edit(page,interact,'property',land.id);await assertLandFields();assert.equal(await page.locator('#f-landType').inputValue(),'Lakóövezeti telek');assert.equal(await page.locator('#f-maxBuildability').inputValue(),'0');assert.equal(await page.locator('#f-maxBuildingHeight').inputValue(),'7.5');
  for(const name of ['landType','landPosition','landZone'])await setAttributeChoice(page,name,'',interact);
  for(const name of ['landElectricity','landWater','landGas'])await setLandUtility(page,name,'',interact);
  await setLandPercent('maxBuildability',-1);await (await editorField(page,'#f-maxBuildingHeight',interact)).fill('');await save(page,interact);
  land=(await state(page)).properties.find(value=>value.id===land.id);assert.deepEqual([land.landType,land.landPosition,land.landZone,land.maxBuildability,land.maxBuildingHeight,land.landElectricity,land.landWater,land.landGas],['','','',null,null,'','',''],'Optional land facts clear without inventing zero or a utility status');
  await edit(page,interact,'property',land.id);await choosePropertyType(page,'Lakás',interact);await (await editorField(page,'#f-wholeRooms',interact)).fill('2');assert.equal(await page.locator('#f-wholeRooms').isEnabled(),true);await (await editorField(page,'#f-halfRooms',interact)).fill('0');
  await editorStep(page,3,interact);await interact(page.locator('#editor-next'));await assertRequiredFeedback(page,'condition-validation-error',{group:'condition-group'});await fillRequiredSellerAttributes(page,interact);await save(page,interact);land=(await state(page)).properties.find(value=>value.id===land.id);assert.equal(land.type,'Lakás');assert.equal(land.rooms,2);assert.equal(land.landType,'');assert.equal(land.maxBuildability,null);
  await openNew(page,interact,'search');await location(page,interact);await choosePropertyType(page,'Telek',interact);await assertLandFields();
  const landSearchTitle=`Telket keresek – ${viewport.name}`;await (await editorField(page,'#f-maxPrice',interact)).fill('55');await (await editorField(page,'#f-minArea',interact)).fill('600');
  for(const [name,values] of Object.entries({landTypes:['Lakóövezeti telek','Egyéb telek'],landPositions:['Belterület','Zártkert'],landZones:['Lke','Lf']}))for(const value of values)await (await editorField(page,`input[name="${name}"][value="${value}"]`,interact)).check();
  await assertLandAttributePresentation(page,'minBuildability',true,interact);await assertLandUtilities(page,true,interact);
  for(const [name,value] of [['landElectricityOptions','plot'],['landWaterOptions','plot'],['landGasOptions','none']])await setLandUtility(page,name,value,interact);
  await setLandPercent('minBuildability',0);await (await editorField(page,'#f-minBuildingHeight',interact)).fill('6');await (await editorField(page,'#f-title',interact)).fill(landSearchTitle);await save(page,interact,true);
  let landSearch=(await state(page)).searches.find(value=>value.title===landSearchTitle);assert.ok(landSearch);assert.deepEqual(landSearch.landTypes,['Lakóövezeti telek','Egyéb telek']);assert.deepEqual(landSearch.landZones,['Lke','Lf']);assert.deepEqual(landSearch.landElectricityOptions,['plot']);assert.deepEqual([landSearch.minBuildability,landSearch.minBuildingHeight,landSearch.minRooms,landSearch.maxRooms,landSearch.conditions,landSearch.floors,landSearch.heatingTypes],[0,6,null,null,[],[],[]]);
  // Existing searches may retain multiple accepted utility states. Opening and
  // saving the new single-card editor must preserve that selection until changed.
  await page.evaluate(async id=>{const {STORAGE_KEY}=await import('/model.js'),raw=JSON.parse(localStorage.getItem(STORAGE_KEY));raw.searches.find(item=>item.id===id).landElectricityOptions=['plot','street'];localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));},landSearch.id);
  await page.reload({waitUntil:'domcontentloaded'});await edit(page,interact,'search',landSearch.id);await assertLandFields();assert.equal(await page.locator('input[name="landTypes"][value="Egyéb telek"]').isChecked(),true);assert.deepEqual(await landUtilityValues(page,'landElectricityOptions'),['plot','street']);assert.equal(await page.locator('#f-minBuildability').inputValue(),'0');assert.equal(await page.locator('#f-minBuildingHeight').inputValue(),'6');
  await save(page,interact);landSearch=(await state(page)).searches.find(value=>value.id===landSearch.id);assert.deepEqual(landSearch.landElectricityOptions,['plot','street'],'An unrelated save preserves all previously accepted utility states');
  await edit(page,interact,'search',landSearch.id);await editorStep(page,4,interact);await interact(page.locator('[data-land-utility-cycle="landElectricityOptions"]'));assert.deepEqual(await landUtilityValues(page,'landElectricityOptions'),[],'Changing a legacy multi-state utility starts at the unrestricted Mindegy state');assert.equal(await page.locator('#landElectricityOptions-state').innerText(),'Mindegy');
  for(const name of ['landTypes','landPositions','landZones']){const selectedIds=await page.locator(`input[name="${name}"]:checked`).evaluateAll(inputs=>inputs.map(input=>input.id));for(const id of selectedIds)await (await editorField(page,`#${id}`,interact)).uncheck();}
  for(const name of ['landElectricityOptions','landWaterOptions','landGasOptions'])await setLandUtility(page,name,'',interact);
  await setLandPercent('minBuildability',-1);await (await editorField(page,'#f-minBuildingHeight',interact)).fill('');await save(page,interact);landSearch=(await state(page)).searches.find(value=>value.id===landSearch.id);assert.deepEqual([landSearch.landTypes,landSearch.landPositions,landSearch.landZones,landSearch.landElectricityOptions,landSearch.landWaterOptions,landSearch.landGasOptions,landSearch.minBuildability,landSearch.minBuildingHeight],[[],[],[],[],[],[],null,null]);
  await unaddressedLand(page,interact,viewport);
  await commercialFlow(page,interact,viewport);
  assert.deepEqual(errors,[],'Optional attribute forms must not emit frontend errors');
  console.log(`Attributes browser ${viewport.name}: optional defaults, multiple selections, reload/edit persistence, clearing, basement, true/false/unknown amenities and land sale/search/type-switch persistence passed.`);
 }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`attributes-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}
 finally{await context.close();}
}
const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']});
try{for(const viewport of viewports)await verify(browser,viewport);}finally{await browser.close();}
