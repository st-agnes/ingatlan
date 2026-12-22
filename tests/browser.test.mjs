/** Real-browser regressions for the location picker and the create-search flow.
 * Install Playwright into ignored .local/browser-tests; see the CI workflow.
 */
import {mockMapTiles} from './map-browser-network.mjs';
import assert from 'node:assert/strict';
import {editorField,editorSave,choosePropertyType,fillRoomBound} from './editor-browser-helpers.mjs';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.PLAYWRIGHT_MODULE;
const playwrightUrl = modulePath
  ? (modulePath.startsWith('file:') ? modulePath : pathToFileURL(resolve(modulePath)).href)
  : new URL('../.local/browser-tests/node_modules/playwright/index.mjs', import.meta.url).href;
const { chromium } = await import(playwrightUrl);
const origin = new URL(process.argv[2] || 'http://127.0.0.1:8080').origin;
const screenshots = resolve('.local/browser-tests/screenshots');
const viewports = [
  { name: 'desktop', width: 1280, height: 900, touch: false },
  { name: 'tablet', width: 800, height: 1100, touch: true },
  { name: 'mobile', width: 390, height: 844, touch: true }
];

async function installProfileSwitchClock(page){await page.clock.install({time:new Date()});}

async function demoState(page) {
  return page.evaluate(async () => (await import('/model.js')).model.getState());
}

async function openSearch(page, interact) {
  if(new URL(page.url()).hash!=='#searches'){if(await page.locator('.mobile-menu').isVisible())await interact(page.locator('.mobile-menu'));await interact(page.locator('.nav-button[data-page="searches"]'));await page.waitForFunction(()=>location.hash==='#searches');}
  await interact(page.locator('.page-heading [data-action="new"]'));
  if (!await page.locator('#entity-form').count()) {
    await interact(page.locator('.choose-type [data-action="new"][data-kind="search"]'));
  }
  await page.locator('#onboarding-page #entity-form').waitFor();
  assert.equal(await page.locator('.modal #entity-form').count(), 0, 'Workspace creation uses the standalone wizard');
  await page.locator('#editor-step-0').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'), '0');
}

async function choose(page, interact, id, query) {
  const input = page.locator('#location-input');
  await input.fill(query);
  await interact(page.locator(`#location-options [data-location-id="${id}"]`));
  assert.equal(await input.inputValue(), '');
  assert.equal(await page.locator('#location-options').isHidden(), true);
}

async function verifyViewport(browser, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    hasTouch: viewport.touch,
    reducedMotion: 'reduce'
  });
  await mockMapTiles(context);
  // Local UI behaviour must not depend on third-party font availability.
  await context.route('https://fonts.googleapis.com/**', route => route.abort());
  await context.route('https://fonts.gstatic.com/**', route => route.abort());
  const page = await context.newPage();
  await installProfileSwitchClock(page);
  page.setDefaultTimeout(6000);
  page.setDefaultNavigationTimeout(10000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  const interact = locator => viewport.touch ? locator.tap() : locator.click();
  try {
    await page.goto(origin + '/#searches', { waitUntil: 'domcontentloaded' });
    await page.locator('.page-heading [data-action="new"]').waitFor();
    const initialActive = (await demoState(page)).active;
    await openSearch(page, interact);
    const input = page.locator('#location-input');
    const list = page.locator('#location-options');
    assert.equal(await input.getAttribute('type'), 'search');
    assert.equal(await input.getAttribute('role'), 'combobox');
    assert.equal(await input.getAttribute('autocomplete'), 'off');

    await input.scrollIntoViewIfNeeded();
    await input.fill('Deb');
    await list.waitFor({ state: 'visible' });
    assert.equal(await input.inputValue(), 'Deb');
    const geometry = await input.evaluate(element => {
      const field = element.getBoundingClientRect();
      const popup = document.getElementById('location-options').getBoundingClientRect();
      return {
        inputBottom: field.bottom,
        listTop: popup.top,
        inputIsTopmost: document.elementFromPoint(field.left + field.width / 2, field.top + field.height / 2) === element
      };
    });
    assert.equal(geometry.inputIsTopmost, true, 'Suggestions must not cover the typed input');
    assert.ok(geometry.listTop >= geometry.inputBottom - 1, 'Suggestions must begin below the input');

    await interact(page.locator('#editor-heading-0'));
    assert.equal(await list.isHidden(), true, 'Clicking or tapping another field must close suggestions');
    assert.equal(await input.inputValue(), 'Deb', 'Dismissing must preserve the query');
    assert.equal(await page.locator('#location-chips .location-chip').count(), 0, 'Dismissing must not select a place');

    await interact(input);
    await list.waitFor({ state: 'visible' });
    await input.press('Escape');
    assert.equal(await list.isHidden(), true);
    assert.equal(await page.locator('#entity-form').isVisible(), true, 'Escape dismisses suggestions while preserving the wizard');
    await input.fill('Debr');
    await list.waitFor({ state: 'visible' });
    await input.press('Tab');
    assert.equal(await list.isHidden(), true, 'Tab must dismiss suggestions');
    assert.equal(await page.locator('#entity-form').isVisible(), true);
    await interact(input);
    await list.waitFor({ state: 'visible' });
    await interact(page.locator('#location-options [data-location-id="city:Debrecen"]'));
    assert.equal(await input.inputValue(), '');
    assert.equal(await page.locator('#location-chips .location-chip').count(), 1, 'An option click must still select its location');

    await input.fill('Budapest V. kerület');
    // The popup also opens while the async lookup is loading. Navigate only
    // after this query has produced the canonical district option.
    await page.locator('#location-options [data-location-id="district:Budapest:5"]').waitFor({ state: 'visible' });
    await input.press('ArrowDown');
    assert.ok(await input.getAttribute('aria-activedescendant'));
    await input.press('Enter');
    assert.equal(await list.isHidden(), true);
    assert.equal(await page.locator('#location-chips .location-chip').count(), 2);
    await choosePropertyType(page, 'Lakás', interact);
    const title = `Böngészős próba – ${viewport.name}`;
    await (await editorField(page, '#f-maxPrice')).fill('90');
    await (await editorField(page, '#f-minArea')).fill('40');
    await fillRoomBound(page,'minRooms','1',interact);
    await (await editorField(page, '#f-title')).fill(title);
    await editorSave(page, interact);
    await page.getByRole('heading', { name: 'Elkészült a keresésed.', exact: true }).waitFor();
    const savedState = await demoState(page);
    const saved = savedState.searches.find(item => item.title === title);
    assert.ok(saved, 'The search must be saved before the confirmation appears');
    assert.deepEqual(saved.locationIds, ['city:Debrecen', 'district:Budapest:5']);
    assert.deepEqual(savedState.active, initialActive, 'Saving alone must not change the active search');
    const discover = page.getByRole('button', { name: 'Ingatlanok felfedezése', exact: true });
    assert.equal(await discover.getAttribute('data-action'), 'discover-search');
    assert.equal(await discover.getAttribute('data-id'), saved.id);
    const savedDialog=await page.locator('#modal-root .modal').elementHandle(),discoverControl=await discover.elementHandle();
    await page.evaluate(async () => {
      const {model}=await import('/model.js'),activate=model.activate;
      const pending=new Promise(resolve=>{globalThis.finishProfileActivation=resolve;});
      model.activate=(...args)=>{const request=pending.then(()=>{model.activate=activate;return activate(...args);});globalThis.profileActivationRequest=request;return request;};
    });
    await interact(discover);
    const switching=page.locator('#active-profile-progress');await switching.waitFor({state:'visible'});
    assert.equal(await switching.getAttribute('role'),'dialog');assert.equal(await switching.getAttribute('aria-modal'),'true');assert.equal(await switching.getAttribute('aria-busy'),'true');
    assert.equal(await switching.locator('#active-profile-progress-status').getAttribute('aria-live'),'polite');assert.equal(await switching.getAttribute('aria-labelledby'),'active-profile-progress-title');
    assert.match(await switching.textContent(),/Most átváltjuk az aktív profilt/);assert.equal(await switching.locator('#active-profile-progress-title').innerText(),'Átváltjuk az aktív profilodat');const progressType=await switching.evaluate(root=>{const title=getComputedStyle(root.querySelector('h2')),status=getComputedStyle(root.querySelector('[role="status"]'));return {title:parseFloat(title.fontSize),titleWeight:Number(title.fontWeight),status:parseFloat(status.fontSize),statusWeight:Number(status.fontWeight)};});assert.ok(progressType.title>=(viewport.width<=720?23:28)&&progressType.titleWeight>=800,'The switching title is visibly large and bold');assert.ok(progressType.status>=(viewport.width<=720?17:19)&&progressType.statusWeight>=750,'The switching status stays readable at every viewport');
    assert.notEqual(await switching.evaluate(element=>getComputedStyle(element).pointerEvents),'none');assert.equal(await switching.locator('button,.modal-close,[data-action="close"]').count(),0,'The switching dialog has no close action');
    const oldCard=switching.locator('[data-profile-side="old"]'),newCard=switching.locator('[data-profile-side="new"]'),oldProfile=savedState.searches.find(profile=>profile.id===initialActive.id);
    assert.equal(await oldCard.getAttribute('data-profile-id'),initialActive.id);assert.equal(await oldCard.locator('.active-profile-switch-name').innerText(),oldProfile.title);assert.equal(await newCard.getAttribute('data-profile-id'),saved.id);assert.equal(await newCard.locator('.active-profile-switch-name').innerText(),title);assert.equal(await newCard.locator('.active-profile-switch-kind').innerText(),'Keresés');
    assert.match(await newCard.locator('.active-profile-switch-facts').innerText(),/90 M Ft/);assert.match(await newCard.locator('.active-profile-switch-facts').innerText(),/40 m²/);assert.equal(await newCard.locator('.active-profile-switch-photo').count(),0,'A search uses its kind icon without a property thumbnail');assert.equal(await newCard.evaluate(element=>getComputedStyle(element).filter),'grayscale(1)','An unacknowledged profile stays gray even with reduced motion');
    await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now())+1000));
    await page.keyboard.press('Escape');await page.keyboard.press('Tab');if(viewport.touch)await switching.tap({position:{x:2,y:2}});else await switching.click({position:{x:2,y:2}});
    assert.equal(await switching.isVisible(),true);assert.equal(await switching.evaluate(element=>document.activeElement===element),true,'The independent dialog retains keyboard focus');
    assert.equal(await page.getByRole('heading',{name:'Elkészült a keresésed.',exact:true}).isVisible(),true,'Pending progress preserves the saved-profile dialog');
    assert.equal(await savedDialog.evaluate(element=>element.isConnected),true);assert.equal(await discoverControl.evaluate(element=>element.isConnected),true,'Showing progress keeps the original confirmation control node');
    assert.deepEqual((await demoState(page)).active,initialActive,'The active profile changes only after acknowledgement');
    await page.clock.runFor(5000);assert.equal(await switching.isVisible(),true);assert.equal(await switching.getAttribute('aria-busy'),'true','A slow activation cannot start or expire the completion animation');
    await page.evaluate(async()=>{globalThis.finishProfileActivation();await globalThis.profileActivationRequest;delete globalThis.finishProfileActivation;delete globalThis.profileActivationRequest;});
    await page.locator('#active-profile-progress.is-complete').waitFor();await page.clock.runFor(0);
    await page.waitForFunction(expected => location.hash === '#discover' && document.querySelector('.strip-title')?.textContent.includes(expected), title);
    assert.equal(await switching.isVisible(),true,'The completed activation and route update do not wait for the animation');assert.equal(await switching.getAttribute('aria-busy'),'false');assert.equal(await switching.locator('#active-profile-progress-status strong').innerText(),'Ezt a profilt aktiváljuk.');assert.equal(await oldCard.evaluate(element=>getComputedStyle(element).filter),'grayscale(1)');assert.equal(await newCard.evaluate(element=>getComputedStyle(element).filter),'grayscale(0)');
    assert.deepEqual((await demoState(page)).active, { kind: 'search', id: saved.id });
    assert.equal(await page.locator('#modal-root .modal').count(), 0);
    await page.clock.runFor(2199);assert.equal(await switching.isVisible(),true,'The full 2.2-second display begins after acknowledgement');await page.clock.runFor(1);await switching.waitFor({state:'hidden'});await page.clock.resume();

    // Choosing "later" must retain the new search without replacing the active one.
    await openSearch(page, interact);
    await choose(page, interact, 'city:Debrecen', 'Debrecen');
    await choosePropertyType(page, 'Lakás', interact);
    const laterTitle = `Később folytatom – ${viewport.name}`;
    await (await editorField(page, '#f-maxPrice')).fill('90');
    await (await editorField(page, '#f-minArea')).fill('40');
    await fillRoomBound(page,'minRooms','1',interact);
    await (await editorField(page, '#f-title')).fill(laterTitle);
    await editorSave(page, interact);
    await page.getByRole('heading', { name: 'Elkészült a keresésed.', exact: true }).waitFor();
    await interact(page.locator('.modal-actions [data-action="close"]'));
    assert.equal(await page.locator('#modal-root .modal').count(), 0);
    assert.deepEqual((await demoState(page)).active, { kind: 'search', id: saved.id });
    assert.ok((await demoState(page)).searches.some(item => item.title === laterTitle));
    if (viewport.width <= 720) await interact(page.locator('.mobile-menu'));
    await interact(page.locator('.nav-button[data-page="searches"]'));
    await page.getByRole('heading', { name: laterTitle, exact: true }).waitFor();
    assert.deepEqual(pageErrors, [], 'The browser must not report unhandled frontend errors');
    console.log(`Browser ${viewport.name} ${viewport.width}x${viewport.height}: input visibility, outside dismissal, keyboard selection, search confirmation, activation and later dismissal passed.`);
  } catch (error) {
    await mkdir(screenshots, { recursive: true });
    await page.screenshot({ path: resolve(screenshots, `${viewport.name}-failure.png`), fullPage: true }).catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

async function verifyNativeBounds(browser,viewport){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});await mockMapTiles(context);await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 const page=await context.newPage();page.setDefaultTimeout(6000);const interact=locator=>viewport.touch?locator.tap():locator.click(),errors=[];page.on('pageerror',error=>errors.push(error.message));
 try{
  await page.goto(origin+'/#searches',{waitUntil:'domcontentloaded'});await page.locator('[data-action="edit"][data-kind="search"]').first().click();await page.locator('#entity-form').waitFor();await editorField(page,'#f-maxPrice',interact);
  await page.evaluate(()=>{globalThis.inlineInvalidEvents=[];document.addEventListener('invalid',event=>globalThis.inlineInvalidEvents.push({id:event.target.id,prevented:event.defaultPrevented}),true);});
  const pairGeometry=()=>page.evaluate(()=>{
   const rect=node=>{const box=node.getBoundingClientRect();return {left:box.left,right:box.right,top:box.top,bottom:box.bottom,width:box.width};},rows=[['f-minPrice','f-maxPrice'],['f-minArea','f-maxArea']].map(ids=>ids.map(id=>({id,input:rect(document.getElementById(id)),label:rect(document.querySelector('label[for="'+id+'"]'))})));
   return {rows,overflow:document.documentElement.scrollWidth>innerWidth+1,hide:rect(document.querySelector('.budget-hide-choice')),maximum:rect(document.getElementById('f-maxPrice')),required:!!document.querySelector('label[for="f-maxPrice"] .required-marker')};
  });
  const geometry=await pairGeometry();assert.equal(geometry.overflow,false);assert.equal(geometry.required,true,'The shortened maximum caption keeps its required marker');
  for(const [minimum,maximum]of geometry.rows){assert.ok(Math.abs(minimum.input.top-maximum.input.top)<=1,'Each minimum/maximum pair stays aligned in one row even on mobile');assert.ok(maximum.input.left>=minimum.input.right+4,'The paired fields do not overlap');assert.ok(minimum.input.width>=100&&maximum.input.width>=100,'Both bounds remain usable for typing');}
  for(const [id,label]of [['minPrice','Minimum (millió Ft)'],['maxPrice','Maximum (millió Ft)'],['minArea','Minimum (m²)'],['maxArea','Maximum (m²)']])assert.ok((await page.locator('label[for="f-'+id+'"]').innerText()).replace(/\s+/g,' ').includes(label),'Each short bound caption retains its unit');
  assert.ok(geometry.hide.left>=geometry.maximum.left&&geometry.hide.right<=geometry.maximum.right+1,'Hiding stays inside the maximum-price field column');
  const maximum=page.locator('#f-maxPrice');await maximum.fill('');await interact(page.locator('#editor-next'));assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'),'2');
  const assertNativeError=async(id,message)=>{
   const input=page.locator('#'+id);assert.match(await input.evaluate(input=>input.validationMessage),message);assert.equal(await page.locator('#'+id+'-validation-error').count(),0,'Native controls do not also create a duplicate inline error');assert.equal(await page.locator('#editor-step-2 .editor-field-error:visible').count(),0,'The native bubble is the only feedback for a normal input');
   await input.scrollIntoViewIfNeeded();assert.equal(await input.evaluate(input=>{const box=input.getBoundingClientRect();return document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)===input;}),true,'The invalid field stays directly clickable');
  };
  await assertNativeError('f-maxPrice',/maximum árat/);assert.ok(await page.evaluate(()=>inlineInvalidEvents.some(event=>event.id==='f-maxPrice')&&inlineInvalidEvents.every(event=>!event.prevented)),'Native validation remains enabled without a second inline message');
  await maximum.fill('90');assert.equal(await maximum.evaluate(input=>input.validationMessage),'','Correcting a required field releases its native validation error');assert.equal(await maximum.inputValue(),'90');
  await page.locator('#f-minPrice').fill('100');await interact(page.locator('#editor-next'));await assertNativeError('f-maxPrice',/nem lehet kisebb/);await maximum.fill('110');assert.equal(await maximum.evaluate(input=>input.validationMessage),'');
  await page.locator('#f-minPrice').fill('');await page.locator('#f-hideMaxPrice').check();const publicMaximum=page.locator('#f-publicMaxPrice');assert.equal(await publicMaximum.evaluate(input=>input.required),true);const privateBox=await maximum.boundingBox(),publicBox=await publicMaximum.boundingBox();assert.ok(publicBox.y>=privateBox.y+privateBox.height,'The optional displayed budget occupies its next row');assert.ok(Math.abs(publicBox.x-privateBox.x)<=1&&Math.abs(publicBox.width-privateBox.width)<=1,'The displayed budget remains in the maximum-price column on mobile as well as desktop');for(const id of ['f-maxPrice','f-publicMaxPrice']){const label=page.locator('label[for="'+id+'"]');if(id==='f-publicMaxPrice')assert.match(await label.innerText(),/Megjelenített maximum\s+\(millió Ft\)/);const proof=await label.locator('.budget-label-tail').evaluate(tail=>{const range=document.createRange();range.selectNodeContents(tail.firstChild);const unit=range.getBoundingClientRect(),star=tail.querySelector('.required-marker').getBoundingClientRect();return getComputedStyle(tail).whiteSpace==='nowrap'&&star.top<unit.bottom&&star.bottom>unit.top&&star.left>=unit.right-1;});assert.equal(proof,true,'The currency unit and required star stay on one line');if(id==='f-publicMaxPrice')assert.ok(await label.evaluate(label=>{const walker=document.createTreeWalker(label,NodeFilter.SHOW_TEXT),tops=[];let node;while(node=walker.nextNode()){if(!node.textContent.trim()||node.parentElement.closest('.required-marker,.sr-only'))continue;const range=document.createRange();range.selectNodeContents(node);for(const box of range.getClientRects())if(box.width>0)tops.push(Math.round(box.top));}return new Set(tops).size<=2;}),'The public maximum caption uses at most two lines');}await publicMaximum.fill('');await interact(page.locator('#editor-next'));await assertNativeError('f-publicMaxPrice',/megjelenített maximum/);await page.locator('#f-hideMaxPrice').uncheck();assert.equal(await page.locator('#public-max-price-field').isVisible(),false);assert.equal(await publicMaximum.isDisabled(),true);
  await page.locator('#f-minArea').fill('60');await page.locator('#f-maxArea').fill('50');await interact(page.locator('#editor-next'));await assertNativeError('f-maxArea',/nem lehet kisebb/);await page.locator('#f-maxArea').fill('70');assert.equal(await page.locator('#f-maxArea').evaluate(input=>input.validationMessage),'');assert.equal((await pairGeometry()).overflow,false);assert.deepEqual(errors,[]);
  console.log(`Native bounds ${viewport.name}: aligned price/area pairs, short labels and units, required markers, hidden public budget, one native error without an inline duplicate and editable corrections passed.`);
 }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`inline-bounds-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}finally{await context.close();}
}

const browser = await chromium.launch({ headless: true });
let failures = 0;
try {
  for (const viewport of viewports) {
    try {
      await verifyViewport(browser, viewport);
    } catch (error) {
      failures++;
      console.error(`Browser ${viewport.name} failed: ${error.stack || error}`);
    }
  }
  for(const viewport of [{name:'narrow',width:320,height:844,touch:true},...viewports])try{await verifyNativeBounds(browser,viewport);}catch(error){failures++;console.error(`Native bounds ${viewport.name}: ${error.stack||error}`);}
} finally {
  await browser.close();
}
if (failures) process.exitCode = 1;
