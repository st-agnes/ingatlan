/** Seller packages/statistics and the buyer's single-click feedback gate, in real Chromium. */
import {mockMapTiles} from './map-browser-network.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const modulePath=process.env.PLAYWRIGHT_MODULE;
const playwrightUrl=modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href;
const {chromium}=await import(playwrightUrl);
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const screenshots=resolve('.local/browser-tests/screenshots');
const viewports=[{name:'desktop',width:1280,height:900,touch:false},{name:'tablet',width:800,height:1100,touch:true},{name:'mobile',width:390,height:844,touch:true}];
const readState=page=>page.evaluate(async()=> (await import('/model.js')).model.getState());
async function finishProfileSwitch(page){
 const progress=page.locator('#active-profile-progress');if(!await progress.isVisible())return;
 await page.waitForFunction(()=>document.getElementById('active-profile-progress')?.classList.contains('is-complete'));
 await page.clock.runFor(2200);await progress.waitFor({state:'hidden'});await page.clock.resume();
}
async function freshDemo(page){
 // Retire the old app before seeding so its queued impression writes cannot overwrite this fixture.
 const fixtureUrl=origin+'/__feedback-fixture.html';await page.route(fixtureUrl,route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><title>Feedback fixture</title>'}),{times:1});await page.goto(fixtureUrl,{waitUntil:'domcontentloaded'});
 await page.evaluate(async()=>{const {createModel,STORAGE_KEY}=await import('/model.js');let raw;const demo=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}});demo.activate('search','own-s1');localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));});
 await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.locator('#candidate').waitFor();assert.deepEqual((await readState(page)).active,{kind:'search',id:'own-s1'},'The fresh buyer fixture starts on its prepared search');
 await page.locator('#candidate .property-image').scrollIntoViewIfNeeded();
 await page.waitForFunction(async()=>{const {STORAGE_KEY}=await import('/model.js');const raw=JSON.parse(localStorage.getItem(STORAGE_KEY));return raw.propertyImpressions?.some(item=>item.propertyId==='p1'&&item.viewerUserId==='me');});
}
async function buyerFixture(page){
 await freshDemo(page);
 await page.evaluate(async()=>{
  const {createModel,STORAGE_KEY}=await import('/model.js');let raw=JSON.parse(localStorage.getItem(STORAGE_KEY));
  raw.userId='u1';raw.credits=100;raw.active={kind:'property',id:'p1'};localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
  createModel(localStorage).buyFeedbackPackage('p1',10,'11111111-1111-4111-8111-111111111111');
  raw=JSON.parse(localStorage.getItem(STORAGE_KEY));raw.userId='me';raw.credits=24;raw.active={kind:'search',id:'own-s1'};raw.users.find(user=>user.id==='me').feedbackPassCounter=19;
  localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
 });
 await page.reload({waitUntil:'domcontentloaded'});await page.locator('#candidate').waitFor();
}
async function verifySearchStatistics(page,interact){
 await freshDemo(page);
 await page.evaluate(async()=>{
  const {STORAGE_KEY}=await import('/model.js'),raw=JSON.parse(localStorage.getItem(STORAGE_KEY));
  raw.searches=raw.searches.filter(item=>item.ownerId==='u1'||item.id==='own-s1');
  // This seller must still be able to view the search; the ordinary seed has
  // already sent an interest for this pair, which correctly removes its card.
  raw.decisions=raw.decisions.filter(item=>item.propertyId!=='p1'||item.searchId!=='own-s1');raw.userId='u1';raw.active={kind:'property',id:'p1'};localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
 });
 await page.reload({waitUntil:'domcontentloaded'});await page.locator('#candidate').waitFor();assert.equal(await page.evaluate(async()=>(await import('/model.js')).model.feed()[0]?.id),'own-s1');await page.locator('#candidate .discovery-search-cover').scrollIntoViewIfNeeded();
 await page.waitForFunction(async()=>{const {STORAGE_KEY}=await import('/model.js');return JSON.parse(localStorage.getItem(STORAGE_KEY)).searchImpressions?.some(item=>item.searchRequestId==='own-s1'&&item.viewerUserId==='u1');});
 await page.reload({waitUntil:'domcontentloaded'});await page.locator('#candidate').waitFor();
 await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js'),raw=JSON.parse(localStorage.getItem(STORAGE_KEY));raw.userId='me';raw.active={kind:'search',id:'own-s1'};localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));});
 await page.goto(origin+'/#insights',{waitUntil:'domcontentloaded'});await page.reload({waitUntil:'domcontentloaded'});await page.locator('.search-insights[data-search-id="own-s1"]').waitFor();
 assert.equal(await page.locator('.insight-stat').count(),4);assert.equal(await page.locator('.insight-stat').first().locator('strong').innerText(),'1 ember','Search viewers are actual distinct seller impressions, independent of interest');assert.match(await page.locator('.search-insights').innerText(),/Kedvelt ingatlanok/);
 assert.equal(await page.locator('#insights-property,#insights-profile-filter,.feedback-package-panel,.feedback-results,.feedback-package-history,[data-action="feedback-packages"]').count(),0,'An active search has four statistics and no property picker or feedback purchase');
 assert.equal((await readState(page)).active.id,'own-s1');
 await page.evaluate(async()=>{(await import('/model.js')).model.activate('property','own-p1');});await page.goto(origin+'/#searches',{waitUntil:'domcontentloaded'});await page.reload({waitUntil:'domcontentloaded'});await page.locator('.entity-grid').waitFor();
 await interact(page.locator('.property-insights-button[data-kind="search"][data-id="own-s1"]'));await page.locator('.search-insights[data-search-id="own-s1"]').waitFor();await finishProfileSwitch(page);assert.deepEqual((await readState(page)).active,{kind:'search',id:'own-s1'},'The owned search stats shortcut activates its exact profile first');
 const rows=await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js');return JSON.parse(localStorage.getItem(STORAGE_KEY)).searchImpressions.filter(item=>item.searchRequestId==='own-s1');});assert.equal(rows.length,1,'Viewing the same search after a reload still counts one seller');
}
async function verify(browser,viewport){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});
 await mockMapTiles(context);
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 const page=await context.newPage();await page.clock.install({time:new Date()});page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
 // Locator actions scroll and retry against the current DOM during route renders.
 const interact=locator=>viewport.touch?locator.tap():locator.click();
 const navigate=async name=>{if(await page.locator('.mobile-menu').isVisible())await interact(page.locator('.mobile-menu'));await interact(page.locator(`.nav-button[data-page="${name}"]`));await page.waitForFunction(expected=>location.hash===`#${expected}`,name);};
 try{
  await freshDemo(page);
  await navigate('properties');
  await interact(page.locator('.property-insights-button').first());await page.locator('.property-insights').waitFor();await finishProfileSwitch(page);assert.equal((await readState(page)).active.kind,'property');assert.equal(await page.locator('#insights-property,#insights-profile-filter').count(),0,'Statistics always belong to the shared active profile');
  assert.equal(await page.locator('.insight-stat').count(),4);assert.match(await page.locator('.property-insights').innerText(),/Látták|Kedvelték|Kedvelt keresések|Párosítási arány/);
  assert.equal(await page.locator('.feedback-total').innerText(),'0 db');
  await interact(page.locator('[data-action="feedback-packages"]'));assert.equal(await page.locator('.feedback-plan').count(),3);
  await interact(page.locator('[data-action="feedback-plan"][data-size="50"]'));assert.equal(await page.locator('[data-action="feedback-buy"]').count(),0);assert.match(await page.locator('.modal').innerText(),/kreditre van szükséged/);
  await interact(page.locator('.modal [data-action="close"]').last());
  await interact(page.locator('[data-action="feedback-packages"]'));await interact(page.locator('[data-action="feedback-plan"][data-size="10"]'));
  const before=(await readState(page)).credits;await interact(page.locator('[data-action="feedback-buy"]'));await page.waitForFunction(()=>document.querySelector('.feedback-package-counts')?.textContent.includes('0 / 10'));
  assert.equal((await readState(page)).credits,before-10);assert.equal(await page.locator('[data-action="feedback-packages"]').count(),0);assert.match(await page.locator('.feedback-package-counts').innerText(),/0 \/ 10/);
  assert.equal(await page.locator('[data-action="feedback-toggle"]').count(),0,'An active prepaid feedback campaign cannot be paused');
  assert.doesNotMatch(await page.locator('.feedback-package-panel').innerText(),/szüneteltet|folytathatod/i);
  const layout=await page.locator('.property-insights').evaluate(element=>{const panel=element.querySelector('.feedback-package-panel').getBoundingClientRect(),stats=element.querySelector('.insight-stats').getBoundingClientRect(),results=element.querySelector('.feedback-results').getBoundingClientRect();return{width:element.clientWidth,scrollWidth:element.scrollWidth,before:panel.top-stats.bottom,after:results.top-panel.bottom};});assert.ok(layout.scrollWidth<=layout.width+1,'Insights fit the viewport');assert.ok(layout.before>=16&&Math.abs(layout.before-layout.after)<2,'Feedback packages have balanced spacing above and below');
  await buyerFixture(page);
  const buyerCredits=(await readState(page)).credits;await interact(page.locator('.card-actions [data-action="pass"]'));await page.locator('.feedback-survey').waitFor();
  assert.match(await page.locator('#feedback-prompt-title').innerText(),/Segíts Péternek egy visszajelzéssel/);assert.equal(await page.locator('.feedback-answer').count(),8);assert.equal(await page.locator('#candidate').count(),0);assert.equal(await page.locator('.feedback-survey .modal-close').count(),0);
  assert.match(await page.locator('#feedback-prompt-question').innerText(),/Miért nem tetszett az ingatlan/);
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('.feedback-survey').waitFor();assert.equal(await page.locator('#candidate').count(),0,'Reload cannot skip the pending question');
  await interact(page.locator('[data-action="feedback-answer"][data-reason="layout"]'));await page.locator('#candidate').waitFor();assert.equal(await page.locator('.feedback-survey').count(),0);assert.equal((await readState(page)).credits,buyerCredits);
  let saved=await page.evaluate(async()=>JSON.parse(localStorage.getItem((await import('/model.js')).STORAGE_KEY)));assert.equal(saved.feedbackPackages[0].receivedCount,1);assert.equal(saved.feedbackInvitations[0].reason,'layout');
  await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js');const raw=JSON.parse(localStorage.getItem(STORAGE_KEY));raw.userId='u1';raw.credits=90;raw.active={kind:'property',id:'p1'};localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));});
  await page.goto(origin+'/#insights',{waitUntil:'domcontentloaded'});await page.reload({waitUntil:'domcontentloaded'});await page.locator('.property-insights').waitFor();
  assert.equal(await page.locator('.feedback-total').innerText(),'1 db');assert.match(await page.locator('.feedback-history').innerText(),/Nem tetszik az ingatlan elrendezése/);assert.equal(await page.locator('.insight-stat').first().locator('strong').innerText(),'1 ember');
  await buyerFixture(page);await interact(page.locator('.card-actions [data-action="pass"]'));await page.locator('.feedback-survey').waitFor();
  await interact(page.locator('[data-action="feedback-answer"][data-reason="decline"]'));await page.locator('#candidate').waitFor();
  saved=await page.evaluate(async()=>JSON.parse(localStorage.getItem((await import('/model.js')).STORAGE_KEY)));assert.equal(saved.feedbackPackages[0].receivedCount,0,'Opt-out does not consume one of the seller feedback items');assert.equal(saved.feedbackInvitations[0].reason,'decline');
  await verifySearchStatistics(page,interact);
  assert.deepEqual(errors,[]);console.log(`Seller feedback ${viewport.name}: active property/search statistics, real distinct impressions in both directions, balanced prepaid packages, blocking persisted one-click answers, anonymous results and non-counting opt-out passed.`);
 }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`seller-feedback-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}
 finally{await context.close();}
}
const browser=await chromium.launch({headless:true});
try{for(const viewport of viewports)await verify(browser,viewport);}finally{await browser.close();}
