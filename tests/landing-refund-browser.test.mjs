/** Responsive public landing, report and refund UI regressions.
 * Landing HTTP/GeoJS responses are deterministic UI fixtures; API/MySQL refund
 * correctness is separately verified by backend/landing-refund-smoke.mjs.
 */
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
const regionOptions=[{id:'HU110',label:'Budapest'},{id:'HU321',label:'Hajdú-Bihar'},{id:'HU232',label:'Somogy'}];
const canonicalSourceKey=(kind,index)=>kind+'-'+(index+1).toString(16).padStart(64,'0');
function landingFixture(regionId,generation=0){
 const region=regionOptions.find(item=>item.id===regionId)||null,empty=regionId==='HU232';
 return {regions:regionOptions,region,scope:region?'region':'national',searches:empty?[]:Array.from({length:16},(_,index)=>({key:`search-${index}`,sourceKey:canonicalSourceKey('search',index),title:index===0?`Fényes & csendes lakást keresünk · válogatás ${generation}`:'Otthont keresnek',type:'Lakás',ownerFirstName:'Anna',locations:[regionId==='HU321'?'Debrecen':'Budapest XIII. kerület'],minPrice:null,maxPrice:90000000+index*1000000,minArea:50,maxArea:null,minRooms:2,maxRooms:null,ownerAccountType:index%2?'agent':'private',description:'hidden@example.hu',ownerName:'Titkos Név',ownerId:'secret-owner'})),properties:empty?[]:Array.from({length:8},(_,index)=>({key:`property-${index}`,sourceKey:canonicalSourceKey('property',index),title:index%2?'Világos kertes otthon tágas terekkel és több generáció számára is kényelmes elrendezéssel':'Világos kertes otthon',ownerFirstName:'Péter',type:index%2?'Ház':'Lakás',location:regionId==='HU321'?'Debrecen':'Budapest',price:82000000+(index+generation)*1000000,area:60,wholeRooms:2,halfRooms:1,rooms:2.5,lotArea:index%2?620:null,ownerAccountType:index%2?'private':'agent',address:'Titkos utca 42.',images:['https://tracker.invalid/image.jpg'],ownerEmail:'hidden@example.hu'}))};
}
async function createContext(browser,viewport){const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});await mockMapTiles(context);await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());return context;}
async function screenshot(page,name){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,name),fullPage:true}).catch(()=>{});}
async function fit(locator){const sizes=await locator.evaluate(element=>({width:element.clientWidth,scrollWidth:element.scrollWidth}));assert.ok(sizes.scrollWidth<=sizes.width+1,`Content must fit (${sizes.scrollWidth}/${sizes.width})`);}
async function readyRegion(page,id){await page.waitForFunction(expected=>document.querySelector('#landing-region')?.value===expected&&document.querySelector('#landing-results')?.getAttribute('aria-busy')==='false',id);}
async function verifyLanding(browser,viewport){
 const context=await createContext(browser,viewport),page=await context.newPage(),errors=[],apiRequests=[],mapRequests=[];context.on('request',request=>{if(/tiles\.openfreemap\.org|\/data\/map\//.test(request.url()))mapRequests.push(request.url());});let geoRequests=0,landingGeneration=0,releaseGeo;
 const geoWait=new Promise(resolve=>{releaseGeo=resolve});
 page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));const interact=locator=>viewport.touch?locator.tap():locator.click();
 await context.addInitScript(()=>{globalThis.locationPermissionCalls=0;Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition(){globalThis.locationPermissionCalls++;throw new Error('Precise location is forbidden');},watchPosition(){globalThis.locationPermissionCalls++;throw new Error('Precise location is forbidden');}}});});
 await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({status:200,contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
 await context.route(`${origin}/api/public/landing*`,route=>{const request=route.request(),url=new URL(request.url());apiRequests.push({region:url.searchParams.get('region'),authorization:request.headers().authorization});return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(landingFixture(url.searchParams.get('region'),++landingGeneration))});});
 await context.route('https://get.geojs.io/v1/ip/geo.json',async route=>{geoRequests++;await geoWait;await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({country_code:'HU',region:'Budapest',ip:'203.0.113.77',latitude:47.5,longitude:19,city:'Budapest'})}).catch(()=>{});});
 try{
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await page.locator('.landing-search-card').first().waitFor();
  assert.equal(await page.locator('.landing-search-card').count(),16);assert.equal(await page.locator('.landing-property-card').count(),8);assert.equal(await page.locator('.sidebar,#hosted-auth-form').count(),0);
  const visible=await page.locator('#app').innerText();assert.match(visible,/Jelenleg ingatlant keresnek/);assert.match(await page.locator('.landing-seller-intro').innerText(),/Unod a passzív várakozást és a kéretlen telefonokat\?\s*Érd el a vevőidet egy kattintással!/);assert.doesNotMatch(visible,/Tedd közzé a keresésed és maradj inkognitóban!|Elérhetőségek csak kölcsönös érdeklődéskor/);assert.match(visible,/Fényes & csendes lakást keresünk/);assert.match(visible,/Illusztráció/);assert.match(visible,/Világos kertes otthon/);assert.equal(await page.locator('.landing-search-card .owner-first-name').first().innerText(),'Anna');assert.equal(await page.locator('.landing-property-card .owner-first-name').first().innerText(),'Péter');assert.equal(await page.locator('.landing-property-card .landing-type').count(),8);assert.equal(await page.locator('.landing-search-card .owner-first-name').count(),16,'Each search has a discreet named advertiser');assert.match(await page.locator('.landing-search-card h3').first().innerText(),/^Fényes & csendes lakást keresünk · válogatás [0-9]+$/,'The real ad title is the main heading');assert.equal(await page.locator('.landing-search-card .landing-ad-title>a.landing-title-link').first().count(),1,'The real ad title is an explicit listing link');assert.equal(await page.locator('.landing-search-card .landing-ad-title').first().evaluate(element=>element.querySelectorAll('img,b,script,iframe').length),0,'User title content remains escaped inside its link');assert.doesNotMatch(visible,/hidden@example|Titkos Név|Titkos utca|secret-owner/);assert.equal(await page.locator('img[src^="https://tracker"]').count(),0);assert.equal(await page.locator('.landing a[href="https://www.geojs.io/privacy/"]').count(),1);
  assert.ok(await page.locator('#landing-demands-title').evaluate(element=>element.compareDocumentPosition(document.querySelector('#landing-properties-title'))&Node.DOCUMENT_POSITION_FOLLOWING),'Demand section must precede property teasers');
  assert.equal(await page.evaluate(()=>scrollY),0,'The public page must open at the top without an automatic scroll');
  assert.equal(await page.locator('#landing-location-map,.maplibregl-map').count(),0,'The ordinary landing must not mount the interactive map');
  assert.deepEqual(mapRequests,[],'The ordinary landing does not contact map providers or load map geometry');
  const mapButton=page.locator('#landing-open-map');assert.equal(await mapButton.isVisible(),true);assert.match(await mapButton.innerText(),/Térkép/);assert.ok(await mapButton.locator('svg').count(),'Map search has a recognizable icon');
  for(const [label,selector] of [['search','.landing-search-card'],['property','.landing-property-card']]){
   const first=page.locator(selector).first();
   await first.evaluate(element=>new Promise(resolve=>{element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});requestAnimationFrame(()=>requestAnimationFrame(resolve));}));
   const box=await first.boundingBox();assert.ok(box,`The first ${label} card must be visible`);
   assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=viewport.width+1&&box.y+box.height<=viewport.height+1,`The complete first ${label} card must fit when scrolled into view in ${viewport.name}: ${JSON.stringify(box)}`);
  }
  const cardSizes=await page.locator('.landing-search-card,.landing-property-card').evaluateAll(items=>items.map(item=>{const r=item.getBoundingClientRect();return {width:r.width,height:r.height};}));
  assert.equal(cardSizes.length,24);assert.ok(cardSizes.every(box=>Math.abs(box.width-cardSizes[0].width)<=1.5&&Math.abs(box.height-cardSizes[0].height)<=1.5),'Search and property cards have the same width and height across both sections and every row');
  assert.ok(cardSizes.every(box=>box.height<=(viewport.name==='mobile'?320:336)),'Uniform card sizes preserve the compact landing density');
  const cardOverflow=await page.locator('.landing-search-card,.landing-property-card').evaluateAll(items=>items.map(item=>{
   const card=item.getBoundingClientRect(),button=item.querySelector('.landing-card-cta').getBoundingClientRect(),specs=item.querySelector('.landing-search-specs,.landing-property-specs').getBoundingClientRect(),title=item.querySelector('.landing-ad-title').getBoundingClientRect(),place=item.querySelector('.landing-card-location').getBoundingClientRect();
   const priceElement=item.querySelector('.landing-property-price,.landing-budget strong'),price=priceElement.getBoundingClientRect(),priceStyle=getComputedStyle(priceElement),text=document.createRange();text.selectNodeContents(priceElement);const glyph=text.getBoundingClientRect();
   return {inside:button.bottom<=card.bottom+1&&title.top>=card.top-1,clear:title.bottom<=place.top+1&&place.bottom<=price.top+1&&price.bottom<=specs.top+1&&specs.bottom<=button.top+1,priceLine:price.height>=parseFloat(priceStyle.lineHeight)-1,priceGlyph:glyph.height>=parseFloat(priceStyle.fontSize)*.75&&glyph.top>=price.top-2&&glyph.bottom<=price.bottom+2,titleVisible:title.height>0&&title.width>0,buttonHeight:button.height};
  }));
  assert.ok(cardOverflow.every(item=>item.inside&&item.clear&&item.titleVisible),'The compact footprint keeps titles, prices, specifications and CTAs visible in order without overlap');
  assert.ok(cardOverflow.every(item=>item.priceLine&&item.priceGlyph),'Every asking price or budget retains a full readable text line instead of shrinking inside its fixed-height card');
  assert.ok(cardOverflow.every(item=>item.buttonHeight>=(viewport.name==='mobile'?44:40)-1),'Creation actions retain their intended usable target height');
  for(const [selector,href] of [['.landing-search-card','/kereses/'+canonicalSourceKey('search',0)],['.landing-property-card','/ingatlan/'+canonicalSourceKey('property',0)]]){
   const title=page.locator(selector+' .landing-title-link').first();assert.equal(await title.getAttribute('href'),href);assert.match(await title.evaluate(element=>getComputedStyle(element).textDecorationLine),/underline/,'Listing titles look clickable without hovering');
  }
  const searchCtaColor=await page.locator('.landing-search-card .landing-card-cta').first().evaluate(element=>getComputedStyle(element).backgroundColor);
  const propertyCtaColor=await page.locator('.landing-property-card .landing-card-cta').first().evaluate(element=>getComputedStyle(element).backgroundColor),propertyBorder=await page.locator('.landing-property-card').first().evaluate(element=>getComputedStyle(element).borderTopColor);
  assert.equal(propertyCtaColor,propertyBorder,'Property CTAs inherit the visible property-card border color');assert.notEqual(propertyCtaColor,searchCtaColor,'Property and search cards use visibly distinct CTA colors');
  for(const selector of ['.landing-search-card','.landing-property-card']){
   const cards=await page.locator(selector).evaluateAll(items=>items.map(item=>{const box=item.getBoundingClientRect(),button=item.querySelector('.landing-card-cta').getBoundingClientRect();return{top:box.top,buttonTop:button.top,buttonBottom:button.bottom,bottomGap:box.bottom-button.bottom};}));
   assert.ok(cards.every(item=>Math.abs(item.bottomGap-cards[0].bottomGap)<=1.5),'Every CTA keeps the same gap from its own card bottom despite different title and metadata lengths');
   for(let index=0;index<cards.length;index++)for(const peer of cards.slice(index+1))if(Math.abs(cards[index].top-peer.top)<=1.5){assert.ok(Math.abs(cards[index].buttonTop-peer.buttonTop)<=1.5&&Math.abs(cards[index].buttonBottom-peer.buttonBottom)<=1.5,'CTAs in the same visual card row share one exact baseline');}
  }
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));await screenshot(page,`landing-card-actions-${viewport.name}.png`);
  assert.equal(await page.locator('#landing-region-note,.landing-region-status').count(),0,'The county picker must not have explanatory text below it');
  assert.equal(await page.locator('#landing-region').getAttribute('aria-describedby'),null,'Removing helper text must not leave a dangling accessibility reference');
  assert.equal(await page.locator('.landing-footer a[href="https://www.geojs.io/privacy/"]').count(),1,'Provider privacy information belongs in the footer');
  const login=page.locator('.landing-header [data-mode="login"]'),registration=page.locator('.landing-header [data-mode="register"]');
  const loginStyle=await login.evaluate(element=>({background:getComputedStyle(element).backgroundColor,height:element.getBoundingClientRect().height})),registerBackground=await registration.evaluate(element=>getComputedStyle(element).backgroundColor);
  assert.notEqual(loginStyle.background,registerBackground,'Login must have a distinct filled treatment');assert.ok(loginStyle.height>=40,'Login must remain a prominent, usable target');assert.doesNotMatch(loginStyle.background,/transparent|rgba\([^)]*,\s*0\)$/,'Login must not be a transparent text link');
  const sellerCta=page.locator('.landing-hero-actions [data-intent="sell"]');
  assert.match(await sellerCta.innerText(),/Megtalálom a vevőmet/);
  assert.equal(await page.locator('.landing-hero-actions [data-intent="search"]').count(),0);
  assert.equal(await page.locator('.landing-location-source,.location-source,.street-source').count(),0);
  assert.equal(await page.locator('.landing-footer a[href="/THIRD-PARTY-NOTICES.txt"]').count(),1);


  await fit(page.locator('body'));await fit(page.locator('.landing-header'));await fit(page.locator('.landing-search-grid'));await fit(page.locator('.landing-property-grid'));await fit(page.locator('.landing-region'));
  const boxes=await page.locator('.landing-search-card').evaluateAll(items=>items.map(item=>({left:item.getBoundingClientRect().left,right:item.getBoundingClientRect().right,width:item.getBoundingClientRect().width})));assert.ok(boxes.every(box=>box.width>120&&box.left>=0&&box.right<=viewport.width+1),'Demand cards must remain readable inside the viewport');
  await page.locator('#landing-region').selectOption('HU321');await readyRegion(page,'HU321');assert.match(await page.locator('.landing-search-card').first().innerText(),/Debrecen/);
  releaseGeo();await page.waitForTimeout(100);assert.equal(await page.locator('#landing-region').inputValue(),'HU321','A delayed IP estimate must not replace the manual choice');
  let storage=await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage)));assert.equal(storage['otthonra.landing.region'],'HU321');assert.equal(JSON.stringify(storage).includes('203.0.113.77'),false);assert.equal(JSON.stringify(storage).includes('latitude'),false);
  const lookups=geoRequests,beforeRefresh=await page.locator('.landing-search-card').first().innerText(),beforePropertyRefresh=await page.locator('.landing-property-card').first().innerText();await page.reload({waitUntil:'domcontentloaded'});await readyRegion(page,'HU321');assert.equal(geoRequests,lookups,'A saved manual region must bypass coarse location detection');assert.notEqual(await page.locator('.landing-search-card').first().innerText(),beforeRefresh,'Refreshing must display the newly requested selection, not stale frontend results');assert.notEqual(await page.locator('.landing-property-card').first().innerText(),beforePropertyRefresh,'Refreshed property samples must also reach the page');
  await page.locator('#landing-region').selectOption('HU232');await readyRegion(page,'HU232');assert.equal(await page.locator('.landing-search-card,.landing-property-card').count(),0);assert.match(await page.locator('#landing-results').innerText(),/Ebben a régióban még nincs keresés/);
  await interact(page.locator('.landing-demands [data-action="landing-national"]'));await readyRegion(page,'');assert.equal(await page.locator('.landing-search-card').count(),16);assert.equal(await page.evaluate(()=>localStorage.getItem('otthonra.landing.region')),null);
  await interact(page.locator('.landing-header [data-mode="login"]'));await page.locator('#hosted-auth-form').waitFor();assert.equal(new URL(page.url()).hash,'#login');assert.equal(await page.locator('#f-name').count(),0);await fit(page.locator('.auth-main'));
  await interact(page.locator('[data-action="auth-mode"][data-mode="register"]'));await page.locator('#f-name').waitFor();assert.equal(new URL(page.url()).hash,'#register');assert.equal(await page.locator('#f-accountType').count(),1);
  await interact(page.locator('.auth-back'));await page.locator('.landing-search-card').first().waitFor();
  for(const intent of ['sell','search']){await interact(page.locator(intent==='sell'?'.landing-hero-actions [data-intent="sell"]':'.landing-property-card [data-action="onboarding-start"]').first());if(intent==='search'){await page.locator('.listing-entry-dialog').waitFor();assert.equal(await page.locator('#entity-form').count(),0,'A listing-seeded search offers existing or new profile selection first');await interact(page.locator('[data-action="listing-entry-new"]'));}await page.locator('#entity-form').waitFor();assert.equal(new URL(page.url()).hash,'#onboarding');assert.equal(await page.locator('.editor-progress [data-action="editor-step"]').count(),6,'Both audiences start the regular six-step anonymous editor');assert.equal(await page.locator('#hosted-auth-form').count(),0);await interact(page.locator('[data-action="onboarding-abandon"]'));await page.locator('.landing-search-card').first().waitFor();}
  assert.equal(await page.evaluate(()=>globalThis.locationPermissionCalls),0);assert.ok(apiRequests.every(request=>!request.authorization),'Landing requests must be anonymous');assert.ok(apiRequests.every(request=>!request.region||/^HU\d{3}$/.test(request.region)),'Only canonical region IDs may be sent to the app API');assert.deepEqual(errors,[]);
  console.log(`Landing ${viewport.name}: both compact card types, seller and listing-seeded buyer entry, prominent login, clean county picker, real titles and first names, discreet types, fresh selections, coarse-region race and public privacy passed.`);
 }catch(error){await screenshot(page,`landing-${viewport.name}-failure.png`);throw error;}finally{releaseGeo();await context.close();}
}
async function verifySignedInLanding(browser,viewport){
 const context=await createContext(browser,viewport),page=await context.newPage(),errors=[];
 page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
 await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({status:200,contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"demo",environment:"local"});'}));
 await context.route(`${origin}/api/public/landing*`,route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(landingFixture())}));
 await context.route('https://get.geojs.io/v1/ip/geo.json',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({country_code:'HU',region:'Budapest'})}));
 try{
  await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});
  for(const kind of ['search','property']){
   const title=await page.evaluate(async kind=>{const {model}=await import('/model.js'),state=model.getState(),entity=(kind==='property'?state.properties:state.searches)[0];model.activate(kind,entity.id);return entity.title;},kind);
   await page.reload({waitUntil:'domcontentloaded'});
   const card=page.locator('.landing-header #landing-active-profile .landing-active-profile'),discovery=card.locator('#landing-discover');
   await discovery.waitFor();assert.match(await card.innerText(),new RegExp(kind==='property'?'Aktív ingatlanod':'Aktív keresésed'));assert.equal(await card.locator('strong').innerText(),title);
   assert.equal(await card.evaluate(element=>element.tagName),'DIV','Only the embedded discovery action is linked');
   assert.equal(await page.locator('.landing-main #landing-active-profile').count(),0,'The profile no longer consumes a full main-content row');
   assert.equal(await page.locator('.landing-header #landing-discover').count(),1);assert.equal(await discovery.getAttribute('href'),'#discover');
   assert.equal(await page.locator('.landing-header [data-action="auth-mode"]').count(),0);
   await fit(card);await fit(page.locator('.landing-header'));await fit(page.locator('body'));
   const box=await card.boundingBox(),header=await page.locator('.landing-header').boundingBox(),brand=await page.locator('.landing-header .brand').boundingBox(),button=await discovery.boundingBox();
   assert.ok(box.x>=brand.x+brand.width&&box.y>=header.y&&box.y+box.height<=header.y+header.height+1,'The active profile fits beside the brand in the header');
   assert.ok(button.x>=box.x&&button.y>=box.y&&button.x+button.width<=box.x+box.width+1&&button.y+button.height<=box.y+box.height+1,'Discovery is inside the compact profile box');
   assert.ok(button.y+button.height<=viewport.height,'Discovery stays immediately visible');
   const mounted=await discovery.elementHandle();await discovery.focus();await page.evaluate(()=>dispatchEvent(new Event('focus')));assert.ok(await mounted.evaluate(element=>element===document.getElementById('landing-discover')),'An unchanged resume keeps the focused discovery link mounted');
  }
  const input=page.locator('#landing-location-input');await input.fill('Megmaradó helyszín');await page.evaluate(()=>dispatchEvent(new Event('focus')));assert.equal(await input.inputValue(),'Megmaradó helyszín');
  const discovery=page.locator('#landing-discover');await (viewport.touch?discovery.tap():discovery.click());await page.locator('#workspace-active-profile').waitFor();assert.equal(new URL(page.url()).hash,'#discover');
  assert.deepEqual(errors,[]);console.log(`Signed-in landing ${viewport.name}: compact header search/property summary, embedded discovery, unchanged focus and usable location input passed.`);
 }catch(error){await screenshot(page,`signed-in-landing-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
const demoState=page=>page.evaluate(async()=>(await import('/model.js')).model.getState());
const rawDemo=page=>page.evaluate(async()=>JSON.parse(localStorage.getItem((await import('/model.js')).STORAGE_KEY)));
async function navigate(page,interact,name){if(await page.locator('.mobile-menu').isVisible())await interact(page.locator('.mobile-menu'));await interact(page.locator(`.nav-button[data-page="${name}"]`));await page.waitForFunction(expected=>location.hash===`#${expected}`,name);}
async function verifyRefundAndReport(browser,viewport){
 const context=await createContext(browser,viewport),page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();
  const paid=await page.evaluate(async()=>{const {createModel,STORAGE_KEY}=await import('/model.js');let serialized;const model=createModel({getItem:()=>null,setItem:(_key,value)=>{serialized=value;}});model.activate('property','own-p1');const candidate=model.feed().find(item=>!item.likedYou);if(!candidate)throw new Error('Expected an unanswered seller candidate');const balance=model.getState().credits,result=model.decide(candidate,true);if(result.charged!==2||result.match)throw new Error('Expected an unmatched paid seller like');const fixture=JSON.parse(serialized),decision=fixture.decisions.find(item=>item.actorKind==='property'&&item.propertyId===candidate.pair.propertyId&&item.searchId===candidate.pair.searchId);decision.createdAt=new Date(Date.now()-15*24*60*60*1000).toISOString();fixture.notifications=[];localStorage.setItem(STORAGE_KEY,JSON.stringify(fixture));return {balance,decisionId:decision.id};});
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();
  const state=await demoState(page),stored=await rawDemo(page),ownNotifications=stored.notifications.filter(item=>item.userId===state.user.id),refunds=ownNotifications.filter(item=>item.kind==='like_refund'&&item.decisionId===paid.decisionId);
  assert.equal(state.credits,paid.balance);assert.equal(state.ledger.filter(item=>item.type==='like_refund').length,1);assert.ok(state.decisions.find(item=>item.id===paid.decisionId)?.refundedAt);assert.equal(refunds.length,1,'The paid decision creates exactly one refund event');
  const refund=refunds[0],genericNotifications=ownNotifications.filter(item=>item.id!==refund.id),genericUnread=genericNotifications.filter(item=>!item.readAt).length,notificationIds=stored.notifications.map(item=>item.id).sort();
  assert.ok(genericNotifications.length>0,'Existing account activity is backfilled alongside the refund');assert.equal(refund.amount,2);assert.equal(refund.readAt,null);assert.equal(state.unreadNotificationCount,genericUnread+1);
  const badges=async count=>{
   const unread=(await demoState(page)).unreadNotificationCount,navCount=count||unread;
   await page.waitForFunction(({fresh,total})=>{
    const nav=document.getElementById('notifications-nav-count'),bell=document.getElementById('notifications-top-count'),text=fresh?`${fresh} új`:String(total);
    return nav&&bell&&bell.hidden===(fresh===0)&&(!fresh||bell.textContent===`${fresh} új`)&&nav.hidden===(total===0)&&(!total||nav.textContent===text)&&nav.classList.contains('is-notification')&&nav.classList.contains('is-new')===(fresh>0)&&nav.classList.contains('is-total')===(fresh===0);
   },{fresh:count,total:navCount});
   if(navCount)assert.equal(await page.locator('#notifications-nav-count').evaluate(element=>getComputedStyle(element).backgroundColor),count?'rgb(128, 80, 160)':'rgb(232, 223, 241)','New events are vivid purple; unread totals remain muted after a menu visit');
  };
  const bell=page.locator('#notifications-top-button[data-action="notifications-popup"]');assert.equal(await bell.isVisible(),true,'Notifications must remain visible on mobile');assert.ok((await bell.getAttribute('aria-label')).includes(`${state.newNotificationCount} új`));assert.equal(state.newNotificationCount,ownNotifications.length,'Read status does not replace the menu-visit count');await badges(state.newNotificationCount);
  const workspaceHeader=await page.locator('.topbar').elementHandle();await page.evaluate(()=>{globalThis.__refundCandidate=document.getElementById('candidate');});
  const openNotifications=async()=>{const before=new URL(page.url()).hash;await interact(bell);await page.locator('#notification-popup-list').waitFor();await badges(0);assert.equal(new URL(page.url()).hash,before,'Opening the header popup keeps the current workspace route');};
  await openNotifications();assert.ok(await workspaceHeader.evaluate(element=>element===document.querySelector('.topbar')),'The notification popup keeps the underlying workspace mounted');assert.equal(await page.evaluate(()=>document.getElementById('candidate')===globalThis.__refundCandidate),true,'The current recommendation is not remounted by opening notifications');const refundCard=page.locator(`#notification-popup-list [data-notification-id="${refund.id}"]`);await refundCard.waitFor();assert.equal((await demoState(page)).unreadNotificationCount,state.unreadNotificationCount,'Opening notifications acknowledges new events without reading their rows');assert.equal(await page.locator('.notification-card.is-unread').count(),state.unreadNotificationCount);assert.match(await refundCard.innerText(),/\+2 kredit/);assert.match(await refundCard.innerText(),/14 napon belül/);await fit(refundCard);await fit(page.locator('body'));
  await interact(refundCard.locator('[data-action="notification-read"]'));await page.waitForFunction(id=>!document.querySelector(`[data-notification-id="${id}"]`)?.classList.contains('is-unread'),refund.id);await badges(0);assert.equal((await demoState(page)).unreadNotificationCount,genericUnread);assert.match(await refundCard.innerText(),/Elolvasva/);
  const afterRead=await rawDemo(page),firstReadAt=afterRead.notifications.find(item=>item.id===refund.id).readAt;assert.ok(Number.isFinite(Date.parse(firstReadAt)));
  for(const item of genericNotifications)assert.equal(afterRead.notifications.find(value=>value.id===item.id).readAt,item.readAt,'Reading the refund must not mark unrelated activity as read');
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();assert.equal(new URL(page.url()).hash,'#discover');assert.equal(await page.locator('#notification-popup-panel').count(),0,'The transient popup does not reopen on reload');await openNotifications();await refundCard.waitFor();assert.equal(await page.locator('.notification-card.is-unread').count(),genericUnread);assert.equal((await demoState(page)).credits,paid.balance);
  const reloaded=await rawDemo(page);assert.deepEqual(reloaded.notifications.map(item=>item.id).sort(),notificationIds,'Reload must not duplicate the refund or backfilled activity');assert.equal(reloaded.notifications.find(item=>item.id===refund.id).readAt,firstReadAt);
  // Explicitly acknowledge the remaining events to check zero-count badges without
  // assuming the refund is the account's only notification.
  for(const item of genericNotifications.filter(item=>!item.readAt)){const otherCard=page.locator(`[data-notification-id="${item.id}"]`);await interact(otherCard.locator('[data-action="notification-read"]'));await page.waitForFunction(id=>!document.querySelector(`[data-notification-id="${id}"]`)?.classList.contains('is-unread'),item.id);}
  await badges(0);assert.equal((await demoState(page)).unreadNotificationCount,0);assert.equal(await page.locator('#notifications-nav-count,#notifications-top-count').count(),2,'Empty new-event badges remain mounted and hidden');
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();assert.equal(new URL(page.url()).hash,'#discover');assert.equal(await page.locator('#notification-popup-panel').count(),0,'The transient popup does not reopen on reload');await openNotifications();await refundCard.waitFor();assert.equal((await demoState(page)).credits,paid.balance);assert.equal((await rawDemo(page)).notifications.find(item=>item.id===refund.id).readAt,firstReadAt,'Reload preserves the refund notification’s first read timestamp');
  await interact(page.locator('#notification-popup-close'));await page.locator('#notification-popup-panel').waitFor({state:'detached'});assert.equal(new URL(page.url()).hash,'#discover');
  await navigate(page,interact,'credits');await page.locator('.ledger').waitFor();assert.match(await page.locator('.ledger').innerText(),/14 nap után visszatérítve/);assert.match(await page.locator('.ledger').innerText(),/\+2 kredit/);await fit(page.locator('.ledger'));
  await navigate(page,interact,'discover');await interact(page.locator('[data-action="tab"][data-tab="liked"]'));await page.locator('.liked-grid').waitFor();assert.match(await page.locator('.liked-grid').innerText(),/Kredit visszatérítve/);assert.match(await page.locator('.liked-grid').innerText(),/\+2 kredit visszatérítve/);
  await interact(page.locator('[data-action="tab"][data-tab="recommended"]'));const reportButton=page.locator('.report-tools [data-action="report-account"]').first();await reportButton.waitFor();assert.equal(await reportButton.innerText(),'Hirdetés jelentése');const entityId=await reportButton.getAttribute('data-id');await interact(reportButton);await page.getByRole('heading',{name:'Milyen szabálytalanságot tapasztaltál?',exact:true}).waitFor();await interact(page.getByRole('radio',{name:'A hirdetés már nem aktuális',exact:true}));await fit(page.locator('.modal'));await interact(page.locator('[data-action="confirm-report"]'));await page.locator('.modal').waitFor({state:'detached'});const reports=(await rawDemo(page)).reports;assert.ok(reports.some(item=>item.entityId===entityId&&item.reason==='no_longer_current'&&Number.isFinite(Date.parse(item.createdAt))));
  assert.deepEqual(errors,[]);console.log(`Refund/report ${viewport.name}: paid refund, unread/read persistence, mobile bell, credit history, saved-like status and new report reason passed.`);
 }catch(error){await screenshot(page,`refund-report-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
const browser=await chromium.launch({headless:true});
let failures=0;
try{for(const viewport of viewports){for(const verify of [verifyLanding,verifySignedInLanding,verifyRefundAndReport]){try{await verify(browser,viewport);}catch(error){failures++;console.error(`${verify.name} ${viewport.name}: ${error.stack||error}`);}}}}finally{await browser.close();}
if(failures)process.exitCode=1;
