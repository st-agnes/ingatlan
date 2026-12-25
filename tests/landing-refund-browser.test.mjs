/** Responsive public landing, report and refund UI regressions.
 * Landing HTTP/GeoJS responses are deterministic UI fixtures; API/MySQL refund
 * correctness is separately verified by backend/landing-refund-smoke.mjs.
 */
import {mockMapTiles} from './map-browser-network.mjs';
import assert from 'node:assert/strict';
import {LANDING_CAROUSEL_WINDOW_LIMIT} from '../dist/landing-carousel.js';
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
 return {regions:regionOptions,region,scope:region?'region':'national',searches:empty?[]:Array.from({length:16},(_,index)=>({key:`search-${index}`,sourceKey:canonicalSourceKey('search',index),title:index===0?`Fényes & csendes lakást keresünk · válogatás ${generation}`:'Otthont keresnek',type:'Lakás',ownerFirstName:'Anna',locations:[regionId==='HU321'?'Debrecen':'Budapest XIII. kerület'],minPrice:null,maxPrice:90000000+index*1000000,minArea:50,maxArea:null,minRooms:2,maxRooms:null,ownerAccountType:index%2?'agent':'private',description:'hidden@example.hu',ownerName:'Titkos Név',ownerId:'secret-owner'})),properties:empty?[]:Array.from({length:16},(_,index)=>({key:`property-${index}`,sourceKey:canonicalSourceKey('property',index),title:index%2?'Világos kertes otthon tágas terekkel és több generáció számára is kényelmes elrendezéssel':'Világos kertes otthon',ownerFirstName:'Péter',type:index%2?'Ház':'Lakás',location:regionId==='HU321'?'Debrecen':'Budapest',price:82000000+(index+generation)*1000000,area:60,wholeRooms:2,halfRooms:1,rooms:2.5,lotArea:index%2?620:null,ownerAccountType:index%2?'private':'agent',address:'Titkos utca 42.',images:['https://tracker.invalid/image.jpg'],ownerEmail:'hidden@example.hu'}))};
}
async function createContext(browser,viewport){const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});await mockMapTiles(context);await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());return context;}
async function screenshot(page,name,{fullPage=true}={}){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,name),fullPage}).catch(()=>{});}
async function fit(locator){const sizes=await locator.evaluate(element=>({width:element.clientWidth,scrollWidth:element.scrollWidth}));assert.ok(sizes.scrollWidth<=sizes.width+1,`Content must fit (${sizes.scrollWidth}/${sizes.width})`);}
const currentCard=(page,kind)=>page.locator(`#landing-${kind}-cards .landing-carousel-item.is-current .landing-${kind}-card`);
async function assertLandingCarousel(page,kind){
 const geometry=await page.locator(`#landing-${kind}-cards .landing-carousel`).evaluate(async carousel=>{
  // The fake page clock drives playback timers, not the native compositor.
  // A response may replace a transition while we wait, so inspect it again.
  const animations=()=>[...carousel.querySelectorAll('.landing-carousel-item')].flatMap(item=>item.getAnimations()).filter(animation=>animation.playState!=='finished'&&animation.playState!=='idle');
  let animationPasses=0;
  for(;animationPasses<6;animationPasses++){
   const active=animations();if(!active.length)break;
   if(active.some(animation=>animation.playState==='paused'||!Number.isFinite(animation.effect?.getComputedTiming().endTime)))break;
   await Promise.allSettled(active.map(animation=>animation.finished));
  }
  const box=element=>{const rect=element.getBoundingClientRect();return {left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:rect.width,height:rect.height,center:rect.left+rect.width/2,centerY:rect.top+rect.height/2};};
  return {animationPasses,pendingAnimations:animations().map(animation=>({playState:animation.playState,pending:animation.pending,currentTime:animation.currentTime,endTime:animation.effect?.getComputedTiming().endTime})),window:box(carousel.querySelector('.landing-carousel-window')),orientation:carousel.dataset.carouselOrientation||'horizontal',fullCount:Number(carousel.dataset.carouselFullCount),controls:carousel.querySelectorAll('[data-carousel-step],[data-carousel-pause]').length,items:[...carousel.querySelectorAll('.landing-carousel-item')].map(item=>({...box(item),offset:Number(item.dataset.carouselOffset),key:item.dataset.carouselKey,current:item.classList.contains('is-current'),full:item.classList.contains('is-full'),preview:item.dataset.carouselPreview,z:Number(getComputedStyle(item).zIndex),hidden:item.getAttribute('aria-hidden')==='true',tabStops:[...item.querySelectorAll('a,button')].map(control=>control.getAttribute('tabindex'))}))};
 });
 const details=`${kind} carousel: ${JSON.stringify(geometry)}`;
 assert.equal(geometry.pendingAnimations.length,0,`Carousel geometry is measured after native transitions settle; ${details}`);
 assert.ok(geometry.items.length>=3&&geometry.items.length<=LANDING_CAROUSEL_WINDOW_LIMIT,`A long feed mounts only a bounded set of neighboring cards; ${details}`);assert.equal(new Set(geometry.items.map(item=>item.key)).size,geometry.items.length,`Mounted neighbors never duplicate a source listing; ${details}`);
 assert.equal(geometry.controls,0,'The carousel has no visible previous/next or pause controls');
 const vertical=geometry.orientation==='vertical',start=vertical?'top':'left',end=vertical?'bottom':'right',size=vertical?'height':'width',center=vertical?'centerY':'center';
 const active=geometry.items.find(item=>item.current),full=geometry.items.filter(item=>item.full).sort((a,b)=>a[start]-b[start]),previous=geometry.items.find(item=>item.preview===(vertical?'top':'left')),next=geometry.items.find(item=>item.preview===(vertical?'bottom':'right'));
 assert.equal(geometry.items.filter(item=>item.current).length,1,`Each carousel retains one source anchor; ${details}`);assert.equal(active.offset,0);assert.ok(active.full,`The source anchor is a full card; ${details}`);
 assert.equal(full.length,geometry.fullCount,`Every full card is explicitly identified; ${details}`);
 assert.ok(full.length>=1&&full.every(item=>item.left>=geometry.window.left-1&&item.right<=geometry.window.right+1&&item.top>=geometry.window.top-1&&item.bottom<=geometry.window.bottom+1),`Every full card stays completely inside the viewport; ${details}`);
 assert.ok(full.every(item=>Math.abs(item.width-active.width)<=1&&Math.abs(item.height-active.height)<=1&&!item.hidden&&item.tabStops.some(value=>value!=='-1')),`All full cards share their size and remain directly interactive; ${details}`);
 assert.ok(Math.abs((full[0][start]+full.at(-1)[end])/2-geometry.window[center])<=2,`The full-card group stays centered on the carousel axis; ${details}`);
 if(!vertical&&geometry.window.width<660)assert.equal(full.length,1,`Mobile keeps one full centered card; ${details}`);
 if(!vertical&&geometry.window.width>=740||vertical&&geometry.window.height>=648)assert.ok(full.length>1,`A larger viewport uses its room for multiple full cards; ${details}`);
 assert.ok(previous&&next,`Both neighboring listings remain available; ${details}`);
 for(const preview of [previous,next]){
  assert.ok(preview[size]<active[size]-1,`Background neighbors remain smaller than full cards; ${details}`);
  let exposed=[[Math.max(preview[start],geometry.window[start]),Math.min(preview[end],geometry.window[end])]];
  for(const other of geometry.items.filter(item=>item!==preview&&item.z>preview.z))exposed=exposed.flatMap(([low,high])=>other[end]<=low||other[start]>=high?[[low,high]]:[[low,Math.min(high,other[start])],[Math.max(low,other[end]),high]].filter(([a,b])=>b>a));
  const visible=exposed.reduce((total,[low,high])=>total+Math.max(0,high-low),0);
  assert.ok(visible>=preview[size]*.5-1,`At least half of each preview remains visible after clipping and card overlap (${visible}/${preview[size]}); ${details}`);
 }
 assert.ok(previous[center]<full[0][center]&&next[center]>full.at(-1)[center],`Background previews flank the full-card group; ${details}`);
 return geometry;
}
async function assertDesktopSellerEntry(page,interact){
 await interact(page.locator('.landing-demand-footer .landing-text-link[data-kind="property"]'));await page.locator('#entity-form').waitFor();assert.equal(await page.locator('.editor-heading-copy h2').innerText(),'Milyen ingatlanod van?');assert.equal(await page.locator('.listing-entry-dialog,#hosted-auth-form').count(),0,'The new footer action opens the seller form directly, including signed-in visitors');await interact(page.locator('[data-action="onboarding-abandon"]'));await currentCard(page,'search').waitFor();
}
async function landingLayout(page){return await page.evaluate(()=>{
 const rect=selector=>{const box=document.querySelector(selector).getBoundingClientRect();return{left:box.left,right:box.right,top:box.top,bottom:box.bottom,width:box.width,height:box.height};};
 const focus=document.querySelector('.landing-search-focus'),style=getComputedStyle(focus);
 return{scrollY,header:rect('.landing-header'),properties:rect('.landing-properties'),search:rect('.landing-search-focus'),form:rect('#landing-search-form'),demands:rect('.landing-demands'),seller:rect('.landing-seller-intro'),backgrounds:['.landing-properties','.landing-demands'].map(selector=>getComputedStyle(document.querySelector(selector)).backgroundColor),highlight:{background:style.backgroundColor,border:parseFloat(style.borderTopWidth),shadow:style.boxShadow},controls:['#landing-location-input','#landing-search-form button[type=submit]','#landing-open-map'].map(rect)};
});}
async function assertLandingRows(page,viewport){
 const layout=await landingLayout(page),heading=page.locator('#landing-search-carousel-heading'),seller=page.locator('.landing-demand-footer .landing-text-link[data-kind="property"]'),buyer=page.locator('.landing-demand-footer .landing-text-link[data-kind="search"]');
 const compact=viewport.width<=720,withEntryLinks=compact||viewport.width>=1024;
 assert.equal(await heading.isVisible(),true,'The demand heading appears at every viewport');assert.equal(await seller.isVisible(),withEntryLinks,'The seller entry appears on mobile and desktop while tablet retains its footer');assert.equal(await buyer.isVisible(),true);
 if(withEntryLinks){
  assert.equal(await heading.innerText(),(compact?'Ingatlant keresnek':'Jelenleg ingatlant keresnek').toUpperCase());const links=await page.locator('.landing-demand-footer .landing-text-link').evaluateAll(elements=>elements.map(element=>{const box=element.getBoundingClientRect(),style=getComputedStyle(element);return{left:box.left,right:box.right,top:box.top,centerY:(box.top+box.bottom)/2,font:parseFloat(style.fontSize),decoration:style.textDecorationLine};}));assert.equal(links.length,2);assert.ok(links[0].right<=links[1].left&&Math.abs((compact?links[0].centerY:links[0].top)-(compact?links[1].centerY:links[1].top))<=1,'The seller action stays left of the buyer action, vertically centered in the compact footer');assert.ok(links.every(link=>link.font>=13&&link.decoration.includes('underline')),'Both footer actions are matching underlined links');
 }
 if(viewport.width>=1024){
  assert.ok(layout.demands.right<=layout.search.left+1&&layout.search.right<=layout.properties.left+1,'Wide screens place search advertisements left, the location search in the middle and property advertisements right: '+JSON.stringify(layout));
  assert.ok(Math.abs(layout.properties.top-layout.demands.top)<=2&&layout.properties.top>=layout.header.bottom-1,'Both vertical carousels begin on the same row below the header');
  assert.ok(Math.abs(layout.properties.width-layout.demands.width)<=2,'The two colored carousel columns have equal widths');
  assert.ok(Math.max(layout.properties.width,layout.demands.width)<=281,'Wide colored carousel panels stay within the narrower 280px rail cap');
  assert.ok(layout.search.width>=Math.max(layout.properties.width,layout.demands.width)*1.2-1,'The reclaimed horizontal space gives the middle search more room than either listing rail');
  assert.ok(layout.search.width<viewport.width*.5,'The middle location search stays narrower than half of the screen');
 }else{
  if(compact)assert.ok(layout.demands.top>=layout.header.bottom-1&&layout.search.top>=layout.demands.bottom-1&&layout.properties.top>=layout.search.bottom-1&&layout.seller.top>=layout.properties.bottom-1,'Mobile shows the demand carousel, highlighted search, property carousel, then seller invitation');
  else assert.ok(layout.properties.top>=layout.header.bottom-1&&layout.search.top>=layout.properties.bottom-1&&layout.demands.top>=layout.search.bottom-1&&layout.seller.top>=layout.demands.bottom-1,'Tablet retains the property row, highlighted search, demand row, then seller invitation');
  assert.ok(Math.abs(layout.properties.left-layout.demands.left)<=1&&Math.abs(layout.properties.width-layout.demands.width)<=1,'Each horizontal audience container spans the same full row');
 }
 assert.notEqual(layout.backgrounds[0],layout.backgrounds[1],'The two ad rows retain their distinct colored containers');
 for(const kind of ['property','search']){const geometry=await assertLandingCarousel(page,kind);assert.equal(geometry.orientation,viewport.width>=1024?'vertical':'horizontal','Carousel orientation follows the responsive layout');assert.equal(await page.locator(`#landing-${kind}-cards [data-carousel-drag-band]`).isVisible(),viewport.width>=1024,'The added drag band stays hidden on mobile and tablet');if(viewport.width>=1024){const card=geometry.items.find(item=>item.current);assert.ok(geometry.window.height<=591&&geometry.window.height>=card.height*1.82-1,'The shorter vertical window stays within 590px while fitting a full card and two half-visible neighbors: '+JSON.stringify({window:geometry.window.height,card:card.height}));}}
 assert.ok(layout.highlight.border>=1&&layout.highlight.shadow!=='none','The centered search has a visible border and its own emphasis');
 assert.notEqual(layout.highlight.background,layout.backgrounds[0]);assert.notEqual(layout.highlight.background,layout.backgrounds[1]);
 return layout;
}
async function assertCompactLandingCards(page,viewport){
 const cards=await page.locator('.landing-carousel-item.is-current .compact-listing-card').evaluateAll(elements=>elements.map(card=>{
  const box=element=>{const r=element.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,centerY:(r.top+r.bottom)/2};};
  const location=card.querySelector('.landing-card-location'),pin=location.querySelector('svg'),style=getComputedStyle(location),iconStyle=getComputedStyle(pin);
  const rows=['.landing-ad-title','.landing-card-location','.landing-budget,.landing-property-price','.landing-search-specs,.landing-property-specs'].map(selector=>box(card.querySelector(selector)));
  return {kind:card.classList.contains('landing-search-card')?'search':'property',height:box(card).height,font:parseFloat(style.fontSize),location:box(location),pin:box(pin),pinMargin:parseFloat(iconStyle.marginTop),gaps:rows.slice(1).map((row,index)=>row.top-rows[index].bottom)};
 }));
 assert.equal(cards.length,2);
 for(const card of cards){
  assert.ok(Math.abs(card.height-180)<=1,'Compact card geometry follows its mobile/tablet size, including wide touch screens: '+JSON.stringify(card));
  assert.ok(card.font>=11&&card.pin.width>=12,'Mobile and tablet locations use a larger readable label and icon: '+JSON.stringify(card));
  assert.ok(Math.abs(card.location.centerY-card.pin.centerY)<=1&&card.pinMargin===0,'The place icon is vertically centered beside its text without a legacy top offset: '+JSON.stringify(card));
  assert.ok(Math.min(...card.gaps)>=-1&&Math.max(...card.gaps)-Math.min(...card.gaps)<=2,'Text rows use evenly distributed gaps without overlapping: '+JSON.stringify(card));
 }
 const arrows=await page.locator(viewport.width<=720?'.landing-demand-footer>.landing-text-link>svg,.landing-property-footer>.landing-text-link>svg,.landing-search-card .landing-card-cta>svg':'.landing-search-card .landing-card-cta>svg').evaluateAll(elements=>elements.every(element=>getComputedStyle(element).display==='none'));
 assert.ok(arrows,'The compact footer links and centered search-card action omit their arrows');
}
async function assertLandingFirstFold(page,viewport){
 const layout=await assertLandingRows(page,viewport);
 assert.equal(layout.scrollY,0,'The homepage starts at the top without automatic scrolling');
 for(const control of layout.controls)assert.ok(control.left>=0&&control.right<=viewport.width+1&&control.top>=0&&control.bottom<=viewport.height-1,'The input and both search/map buttons are visible immediately: '+JSON.stringify({viewport,control}));
 assert.ok(Math.abs(layout.search.left+layout.search.width/2-viewport.width/2)<=2,'The search panel is horizontally centered');
 if(viewport.width===390&&viewport.height===844||viewport.width===375&&viewport.height===812){assert.ok(layout.properties.bottom<=viewport.height+1,'Both complete carousel frames fit in the approved mobile viewport');assert.ok(Math.abs(layout.demands.height-layout.properties.height)<=1.5,'Both audience frames have equal heights');assert.ok(Math.abs(layout.search.top-layout.demands.bottom-(layout.properties.top-layout.search.bottom))<=1.5,'The remaining mobile height is shared equally above and below the highlighted search');}
 const middle=(layout.form.top+layout.form.bottom)/2;
 assert.ok(middle>=viewport.height*.25&&middle<=viewport.height*.68,'The prominent search sits in the middle part of the initial screen: '+JSON.stringify({viewport,middle}));
}
async function verifyLandingFirstViewport(browser){
 const viewport={name:'compact-mobile',width:320,height:568,touch:true},context=await createContext(browser,viewport),page=await context.newPage();
 await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
 await context.route(`${origin}/api/public/landing*`,route=>route.fulfill({contentType:'application/json',body:JSON.stringify(landingFixture())}));
 await context.route('https://get.geojs.io/v1/ip/geo.json',route=>route.fulfill({contentType:'application/json',body:'{}'}));
 try{
  await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});await page.locator('#landing-property-cards .landing-property-card').first().waitFor();
  for(const size of [{width:320,height:568},{width:360,height:640},{width:375,height:812},{width:390,height:700}]){
   await page.setViewportSize(size);await page.locator('#landing-property-cards .landing-carousel-item.is-current').waitFor();await page.locator('#landing-search-cards .landing-carousel-item.is-current').waitFor();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   await assertLandingFirstFold(page,{...viewport,...size});await fit(page.locator('body'));await fit(page.locator('#landing-showcase'));
   if(size.width===320)assert.ok(await page.locator('.landing-carousel-item.is-current .compact-listing-card').evaluateAll(cards=>cards.every(card=>Math.abs(card.getBoundingClientRect().height-178)<=1)),'The short handset keeps its existing 178px cards');
   // Full-page capture can reset Chromium touch emulation while resizing.
   await screenshot(page,`landing-first-viewport-${size.width}x${size.height}.png`,{fullPage:false});
  }
  for(const size of [{width:660,height:900},{width:720,height:900},{width:721,height:900},{width:1024,height:768},{width:1280,height:900},{width:1920,height:1080},{width:1024,height:600},{width:1280,height:480},{width:1024,height:1100}]){
   await page.setViewportSize(size);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   await assertLandingFirstFold(page,{...viewport,...size});await fit(page.locator('body'));
   if(size.width===1024||size.width===1280)await assertCompactLandingCards(page,{...viewport,...size});
  }
  console.log('Responsive homepage: one mobile full card, wider full-card groups, half-visible side previews and first-screen search at 320x568, 360x640, 375x812 and 390x700 passed.');
 }catch(error){await screenshot(page,'landing-first-viewport-failure.png');throw error;}finally{await context.close();}
}
async function readyRegion(page,id){await page.waitForFunction(expected=>document.querySelector('#landing-showcase')?.dataset.region===expected&&document.querySelector('#landing-results')?.getAttribute('aria-busy')==='false',id);}
async function verifyLanding(browser,viewport){
 const context=await createContext(browser,viewport),page=await context.newPage(),errors=[],apiRequests=[],mapRequests=[];context.on('request',request=>{if(/tiles\.openfreemap\.org|\/data\/map\//.test(request.url()))mapRequests.push(request.url());});let geoRequests=0,landingGeneration=0,releaseGeo;
 const geoWait=new Promise(resolve=>{releaseGeo=resolve});
 page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));const interact=locator=>viewport.touch?locator.tap():locator.click();
 await context.addInitScript(()=>{globalThis.locationPermissionCalls=0;Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition(){globalThis.locationPermissionCalls++;throw new Error('Precise location is forbidden');},watchPosition(){globalThis.locationPermissionCalls++;throw new Error('Precise location is forbidden');}}});});
 await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({status:200,contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
 await context.route(`${origin}/api/public/landing*`,route=>{const request=route.request(),url=new URL(request.url());apiRequests.push({region:url.searchParams.get('region'),authorization:request.headers().authorization});return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(landingFixture(url.searchParams.get('region'),++landingGeneration))});});
 await context.route('https://get.geojs.io/v1/ip/geo.json',async route=>{geoRequests++;await geoWait;await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({country_code:'HU',region:'Budapest',ip:'203.0.113.77',latitude:47.5,longitude:19,city:'Budapest'})}).catch(()=>{});});
 await context.route(`${origin}/api/public/listings/property/*`,route=>{const sourceKey=new URL(route.request().url()).pathname.split('/').at(-1),item=landingFixture().properties.find(item=>item.sourceKey===sourceKey);return route.fulfill({status:item?200:404,contentType:'application/json',body:JSON.stringify(item?{kind:'property',key:sourceKey,sourceKey,title:item.title,ownerFirstName:item.ownerFirstName,ownerAccountType:item.ownerAccountType,listing:item,prefill:item}:{})});});
 try{
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await page.locator('.landing-search-card').first().waitFor();
  const visibleCount=await page.locator('#landing-search-cards .landing-carousel-item').count();assert.ok(visibleCount>=3&&visibleCount<=LANDING_CAROUSEL_WINDOW_LIMIT);assert.equal(await page.locator('.landing-search-card').count(),visibleCount);assert.equal(await page.locator('.landing-property-card').count(),visibleCount);assert.equal(await currentCard(page,'search').count(),1);assert.equal(await currentCard(page,'property').count(),1);assert.equal(await page.locator('.sidebar,#hosted-auth-form').count(),0);assert.match(await page.locator('#app').innerText(),/Ahol a jó üzlet rád talál\./);
  const visible=await page.locator('#app').innerText();assert.equal(await page.locator('#landing-demands-title,#landing-properties-title,#landing-region').count(),0,'The main showcase has no headings or visible county picker');assert.match(await page.locator('.landing-seller-intro').innerText(),/Unod a passzív várakozást és a kéretlen telefonokat\?\s*Érd el a vevőidet egy kattintással!/);assert.doesNotMatch(visible,/Tedd közzé a keresésed és maradj inkognitóban!|Elérhetőségek csak kölcsönös érdeklődéskor/);assert.match(visible,/Fényes & csendes lakást keresünk/);assert.match(visible,/Illusztráció/);assert.match(visible,/Világos kertes otthon/);assert.equal(await currentCard(page,'search').locator('.owner-first-name').innerText(),'Anna');assert.equal(await currentCard(page,'property').locator('.owner-first-name').innerText(),'Péter');assert.equal(await page.locator('.landing-property-card .landing-type').count(),visibleCount);assert.equal(await page.locator('.landing-search-card .owner-first-name').count(),visibleCount,'Each search has a discreet named advertiser');assert.match(await currentCard(page,'search').locator('h3').innerText(),/^Fényes & csendes lakást keresünk · válogatás [0-9]+$/,'The real ad title is the main heading');assert.equal(await currentCard(page,'search').locator('.landing-ad-title>a.landing-title-link').count(),1,'The real ad title is an explicit listing link');assert.equal(await currentCard(page,'search').locator('.landing-ad-title').evaluate(element=>element.querySelectorAll('img,b,script,iframe').length),0,'User title content remains escaped inside its link');assert.doesNotMatch(visible,/hidden@example|Titkos Név|Titkos utca|secret-owner/);assert.equal(await page.locator('img[src^="https://tracker"]').count(),0);assert.equal(await page.locator('.landing a[href="https://www.geojs.io/privacy/"]').count(),1);
  assert.ok(await page.locator('.landing-properties').evaluate(element=>element.compareDocumentPosition(document.querySelector('.landing-demands'))&Node.DOCUMENT_POSITION_FOLLOWING),'Property teasers precede the search controls and demand row');
  await assertLandingFirstFold(page,viewport);
  assert.equal(await page.locator('#landing-location-map,.maplibregl-map').count(),0,'The ordinary landing must not mount the interactive map');
  assert.deepEqual(mapRequests,[],'The ordinary landing does not contact map providers or load map geometry');
  const mapButton=page.locator('#landing-open-map');assert.equal(await mapButton.isVisible(),true);assert.match(await mapButton.innerText(),/Térkép/);assert.ok(await mapButton.locator('svg').count(),'Map search has a recognizable icon');if(viewport.width<768){const layout=await mapButton.evaluate(button=>{const icon=button.querySelector('svg').getBoundingClientRect(),label=button.querySelector('span').getBoundingClientRect();return {iconBottom:icon.bottom,labelTop:label.top,font:parseFloat(getComputedStyle(button.querySelector('span')).fontSize)};});assert.ok(layout.labelTop>=layout.iconBottom-1,'Mobile map caption sits below its icon');assert.ok(layout.font<=12,'Mobile map caption remains compact');}
  for(const [label,selector] of [['search','.landing-search-card'],['property','.landing-property-card']]){
   const first=page.locator('.landing-carousel-item.is-current '+selector);
   await first.evaluate(element=>new Promise(resolve=>{element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});requestAnimationFrame(()=>requestAnimationFrame(resolve));}));
   const box=await first.boundingBox();assert.ok(box,`The first ${label} card must be visible`);
   assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=viewport.width+1&&box.y+box.height<=viewport.height+1,`The complete first ${label} card must fit when scrolled into view in ${viewport.name}: ${JSON.stringify(box)}`);
  }
  const cardSizes=await page.locator('.landing-carousel-item.is-current .landing-search-card,.landing-carousel-item.is-current .landing-property-card').evaluateAll(items=>items.map(item=>{const r=item.getBoundingClientRect();return {width:r.width,height:r.height};}));
  assert.equal(cardSizes.length,2);assert.ok(cardSizes.every(box=>Math.abs(box.width-cardSizes[0].width)<=1.5&&Math.abs(box.height-cardSizes[0].height)<=1.5),'Search and property cards have the same width and height across both sections and every row');
  assert.ok(cardSizes.every(box=>box.height<=240),'The homepage keeps readable cards compact enough for one row, especially on mobile');
  const cardOverflow=await page.locator('.landing-carousel-item.is-current .landing-search-card,.landing-carousel-item.is-current .landing-property-card').evaluateAll(items=>items.map(item=>{
   const card=item.getBoundingClientRect(),cta=item.querySelector('.landing-card-cta'),button=cta?.getBoundingClientRect(),after=cta&&getComputedStyle(cta,'::after'),targetHeight=button?button.height+(after.content!=='none'?Math.max(0,-parseFloat(after.top)||0)+Math.max(0,-parseFloat(after.bottom)||0):0):null,specs=item.querySelector('.landing-search-specs,.landing-property-specs').getBoundingClientRect(),title=item.querySelector('.landing-ad-title').getBoundingClientRect(),place=item.querySelector('.landing-card-location').getBoundingClientRect();
   const priceElement=item.querySelector('.landing-property-price,.landing-budget strong'),price=priceElement.getBoundingClientRect(),priceStyle=getComputedStyle(priceElement),text=document.createRange();text.selectNodeContents(priceElement);const glyph=text.getBoundingClientRect();
   const digits=[...priceElement.textContent.matchAll(/\d/g)],numeric=document.createRange(),walker=document.createTreeWalker(priceElement,NodeFilter.SHOW_TEXT);let offset=0,node,started=false,ended=false;
   while(digits.length&&(node=walker.nextNode())){const end=offset+node.textContent.length;if(!started&&digits[0].index<end){numeric.setStart(node,digits[0].index-offset);started=true;}const last=digits.at(-1).index+1;if(started&&last<=end){numeric.setEnd(node,last-offset);ended=true;break;}offset=end;}
   const priceDigits=started&&ended&&[...numeric.getClientRects()].every(rect=>rect.left>=price.left-1&&rect.right<=price.right+1&&rect.top>=price.top-2&&rect.bottom<=price.bottom+2);
   return {inside:(button?.bottom??specs.bottom)<=card.bottom+1&&title.top>=card.top-1,clear:title.bottom<=place.top+1&&place.bottom<=price.top+1&&price.bottom<=specs.top+1&&(!button||specs.bottom<=button.top+1),priceLine:price.height>=parseFloat(priceStyle.lineHeight)-1,priceGlyph:glyph.height>=parseFloat(priceStyle.fontSize)*.75&&glyph.top>=price.top-2&&glyph.bottom<=price.bottom+2,priceDigits,priceContentFit:priceElement.scrollHeight<=priceElement.clientHeight+1&&priceElement.scrollWidth<=priceElement.clientWidth+1,priceClamp:priceStyle.webkitLineClamp!=='2'||price.height>=parseFloat(priceStyle.lineHeight)*2-1,titleVisible:title.height>0&&title.width>0,buttonHeight:button?.height??null,targetHeight,geometry:{kind:item.classList.contains('landing-search-card')?'search':'property',cardBottom:card.bottom,buttonTop:button?.top,buttonBottom:button?.bottom,titleBottom:title.bottom,placeTop:place.top,placeBottom:place.bottom,priceTop:price.top,priceBottom:price.bottom,specsTop:specs.top,specsBottom:specs.bottom}};
  }));
  assert.ok(cardOverflow.every(item=>item.inside&&item.clear&&item.titleVisible),'The compact footprint keeps titles, prices, specifications and CTAs visible in order without overlap: '+JSON.stringify(cardOverflow.filter(item=>!item.inside||!item.clear||!item.titleVisible).map(item=>item.geometry)));
  assert.ok(cardOverflow.every(item=>item.priceLine&&item.priceGlyph&&item.priceDigits&&item.priceContentFit&&item.priceClamp),'Every price/budget keeps its numeric amount visible horizontally and vertically inside its smaller card');
  const compactCards=await page.evaluate(()=>matchMedia('(max-width:1023px), (hover:none) and (pointer:coarse)').matches);
  assert.ok(cardOverflow.filter(item=>item.buttonHeight!==null).every(item=>compactCards?item.buttonHeight>=29&&item.buttonHeight<=36&&item.targetHeight>=43:item.buttonHeight>=39),'Compact actions keep their smaller visible button and a separate 44px touch target; desktop actions retain their ordinary size');
  if(compactCards)await assertCompactLandingCards(page,viewport);
  else assert.ok(cardSizes.every(box=>Math.abs(box.height-224)<=1),'A wide pointer desktop retains its original 224px cards');
  assert.equal(await currentCard(page,'search').locator('.landing-ad-title').evaluate(element=>getComputedStyle(element).webkitLineClamp),'3','Search titles can use three lines inside the compact card');
  for(const selector of ['.landing-search-specs','.landing-property-specs'])assert.ok(await page.locator('.landing-carousel-item.is-current '+selector).evaluate(element=>parseFloat(getComputedStyle(element).fontSize))>=10,'Basic facts use the newly available mobile card width for readable text');
  const benefitLayout=await page.locator('.landing-benefit-groups li').evaluateAll(items=>items.map(item=>{const icon=item.querySelector('.landing-benefit-icon').getBoundingClientRect(),copy=item.querySelector('.landing-benefit-copy').getBoundingClientRect(),title=item.querySelector('strong').getBoundingClientRect();return icon.right<=copy.left&&Math.abs(icon.top-title.top)<=5;}));assert.equal(benefitLayout.length,10);assert.ok(benefitLayout.every(Boolean),'Campaign benefit icons sit beside their aligned text on the homepage');
  for(const [section,kind,label]of[['.landing-demands','search','Én is ingatlant keresek'],['.landing-properties','property','Én is ajánlok egy ingatlant']]){const link=page.locator(section+' .landing-text-link[data-kind="'+kind+'"]');assert.match(await link.innerText(),new RegExp(label));assert.equal(await link.getAttribute('data-kind'),kind);assert.equal(await link.getAttribute('data-source'),null,'Generic footers create a blank profile rather than clone an unrelated card');assert.ok(await link.evaluate(element=>{const button=element.getBoundingClientRect(),section=element.closest('.landing-demands,.landing-properties').getBoundingClientRect();return (innerWidth<=720||innerWidth>=1024)&&element.closest('.landing-demands,.landing-properties').classList.contains('landing-demands')?button.left>=section.left&&button.right<=section.right&&button.left+button.width/2>section.left+section.width/2:Math.abs(button.left+button.width/2-section.left-section.width/2)<=2;}),'Each audience action is centered in its own footer position');}
  for(const [selector,href] of [['.landing-search-card','/kereses/'+canonicalSourceKey('search',0)],['.landing-property-card','/ingatlan/'+canonicalSourceKey('property',0)]]){
   const title=page.locator('.landing-carousel-item.is-current '+selector+' .landing-title-link');assert.equal(await title.getAttribute('href'),href);assert.match(await title.evaluate(element=>getComputedStyle(element).textDecorationLine),/underline/,'Listing titles look clickable without hovering');
  }
  const searchCtaColor=await currentCard(page,'search').locator('.landing-card-cta').evaluate(element=>getComputedStyle(element).backgroundColor);
  assert.equal(searchCtaColor,'rgb(201, 139, 93)','Search teaser actions retain their prominent orange treatment');
  assert.equal(await page.locator('.landing-property-card .landing-card-cta').count(),0,'Property teasers open their detail page without an extra creation button');
  for(const selector of ['.landing-search-card']){
   const cards=await page.locator('.landing-carousel-item.is-current '+selector).evaluateAll(items=>items.map(item=>{const box=item.getBoundingClientRect(),button=item.querySelector('.landing-card-cta').getBoundingClientRect();return{top:box.top,buttonTop:button.top,buttonBottom:button.bottom,bottomGap:box.bottom-button.bottom};}));
   assert.ok(cards.every(item=>Math.abs(item.bottomGap-cards[0].bottomGap)<=1.5),'Every CTA keeps the same gap from its own card bottom despite different title and metadata lengths');
   for(let index=0;index<cards.length;index++)for(const peer of cards.slice(index+1))if(Math.abs(cards[index].top-peer.top)<=1.5){assert.ok(Math.abs(cards[index].buttonTop-peer.buttonTop)<=1.5&&Math.abs(cards[index].buttonBottom-peer.buttonBottom)<=1.5,'CTAs in the same visual card row share one exact baseline');}
  }
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));await screenshot(page,`landing-card-actions-${viewport.name}.png`);
  assert.equal(await page.locator('#landing-region-note,.landing-region-status,#landing-region').count(),0,'The main page retains county selection internally without a visible picker');
  await assertLandingRows(page,viewport);
  assert.equal(await page.locator('.landing-footer a[href="https://www.geojs.io/privacy/"]').count(),1,'Provider privacy information belongs in the footer');
  const login=page.locator('.landing-header [data-mode="login"]');
  assert.equal(await page.locator('.landing [data-action="auth-mode"][data-mode="register"]').count(),0,'The homepage offers login rather than direct registration');assert.equal(await page.locator('#landing-final-action .btn-orange[data-mode="login"]').count(),1,'The final homepage call to action also opens login');
  const loginStyle=await login.evaluate(element=>({background:getComputedStyle(element).backgroundColor,height:element.getBoundingClientRect().height}));
  assert.equal(loginStyle.background,'rgb(182, 79, 48)','Login inherits the previous orange registration treatment');assert.ok(loginStyle.height>=40,'Login must remain a prominent, usable target');assert.doesNotMatch(loginStyle.background,/transparent|rgba\([^)]*,\s*0\)$/,'Login must not be a transparent text link');
  const sellerCta=page.locator('.landing-hero-actions [data-intent="sell"]');
  assert.match(await sellerCta.innerText(),/Megtalálom a vevőmet/);
  assert.equal(await page.locator('.landing-hero-actions [data-intent="search"]').count(),0);
  assert.equal(await page.locator('.landing-location-source,.location-source,.street-source').count(),0);
  assert.equal(await page.locator('.landing-footer a[href="/THIRD-PARTY-NOTICES.txt"]').count(),1);


  await fit(page.locator('body'));await fit(page.locator('.landing-header'));await fit(page.locator('#landing-search-cards'));await fit(page.locator('#landing-property-cards'));await fit(page.locator('#landing-showcase'));
  const demandGeometry=await assertLandingCarousel(page,'search');assert.ok(demandGeometry.window.left>=0&&demandGeometry.window.right<=viewport.width+1,'The demand carousel stays inside the viewport');
  await page.evaluate(()=>location.hash='campaign/seller');await page.locator('#seller-campaign-region').waitFor();await page.locator('#seller-campaign-region').selectOption('HU321');await page.waitForFunction(()=>document.querySelector('#seller-campaign-region')?.value==='HU321'&&document.querySelector('#seller-campaign-results')?.getAttribute('aria-busy')==='false');
  releaseGeo();await page.evaluate(()=>location.hash='landing');await readyRegion(page,'HU321');assert.match(await currentCard(page,'search').innerText(),/Debrecen/);
  let storage=await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage)));assert.equal(storage['otthonra.landing.region'],'HU321');assert.equal(JSON.stringify(storage).includes('203.0.113.77'),false);assert.equal(JSON.stringify(storage).includes('latitude'),false);
  const lookups=geoRequests,beforeRefresh=await currentCard(page,'search').innerText(),beforePropertyRefresh=await currentCard(page,'property').innerText();await page.reload({waitUntil:'domcontentloaded'});await readyRegion(page,'HU321');assert.equal(geoRequests,lookups,'A saved manual region must bypass coarse location detection');assert.notEqual(await currentCard(page,'search').innerText(),beforeRefresh,'Refreshing must display the newly requested selection, not stale frontend results');assert.notEqual(await currentCard(page,'property').innerText(),beforePropertyRefresh,'Refreshed property samples must also reach the page');
  await page.evaluate(()=>location.hash='campaign/seller');await page.locator('#seller-campaign-region').waitFor();await page.locator('#seller-campaign-region').selectOption('HU232');await page.waitForFunction(()=>document.querySelector('#seller-campaign-region')?.value==='HU232'&&document.querySelector('#seller-campaign-results')?.getAttribute('aria-busy')==='false');await page.evaluate(()=>location.hash='landing');await readyRegion(page,'HU232');assert.equal(await page.locator('.landing-search-card,.landing-property-card').count(),0);assert.match(await page.locator('#landing-results').innerText(),/Ebben a régióban még nincs keresés/);
  await interact(page.locator('.landing-demands [data-action="landing-national"]'));await readyRegion(page,'');assert.equal(await currentCard(page,'search').count(),1);await assertLandingCarousel(page,'search');assert.equal(await page.evaluate(()=>localStorage.getItem('otthonra.landing.region')),null);
  await interact(page.locator('.landing-header [data-mode="login"]'));await page.locator('#hosted-auth-form').waitFor();assert.equal(new URL(page.url()).hash,'#login');assert.equal(await page.locator('#f-name').count(),0);await fit(page.locator('.auth-main'));
  const createAccount=page.locator('[data-action="auth-mode"][data-mode="register"]');assert.equal(await createAccount.evaluate(button=>button.classList.contains('btn-orange')),true,'The login form highlights creating a new account in orange');await interact(createAccount);await page.locator('#f-name').waitFor();assert.equal(new URL(page.url()).hash,'#register');assert.equal(await page.locator('#f-accountType').count(),1);assert.equal(await page.locator('[data-action="auth-mode"][data-mode="login"]').evaluate(button=>button.classList.contains('btn-outline')),true,'The existing-account action keeps its outline treatment on registration');
  await interact(page.locator('.auth-back'));await page.locator('.landing-search-card').first().waitFor();
  for(const intent of ['sell','search']){
   if(intent==='search'){await interact(currentCard(page,'property').locator('.landing-title-link'));await page.locator('#public-listing').waitFor();await interact(page.locator('#public-listing .public-listing-actions [data-action="onboarding-start"]').first());await page.locator('.listing-entry-dialog').waitFor();assert.equal(await page.locator('#entity-form').count(),0,'A listing-seeded search offers existing or new profile selection first');await interact(page.locator('[data-action="listing-entry-new"]'));}
   else await interact(page.locator('.landing-hero-actions [data-intent="sell"]').first());
   await page.locator('#entity-form').waitFor();assert.equal(new URL(page.url()).hash,'#onboarding');assert.equal(await page.locator('.editor-progress [data-action="editor-step"]').count(),6,'Both audiences start the regular six-step anonymous editor');assert.equal(await page.locator('#hosted-auth-form').count(),0);await interact(page.locator('[data-action="onboarding-abandon"]'));
   await page.locator('.landing-search-card').first().waitFor();
  }
  for(const [selector,heading]of[['.landing-demands .landing-text-link[data-kind="search"]','Milyen otthonra vágysz?'],['.landing-properties .landing-text-link','Milyen ingatlanod van?']]){await interact(page.locator(selector));await page.locator('#entity-form').waitFor();assert.equal(await page.locator('.editor-heading-copy h2').innerText(),heading);assert.equal(await page.locator('.listing-entry-dialog').count(),0,'Generic audience actions open the requested blank form directly');await interact(page.locator('[data-action="onboarding-abandon"]'));await page.locator('.landing-search-card').first().waitFor();}
  if(viewport.width>=1024)await assertDesktopSellerEntry(page,interact);
  assert.equal(await page.evaluate(()=>globalThis.locationPermissionCalls),0);assert.ok(apiRequests.every(request=>!request.authorization),'Landing requests must be anonymous');assert.ok(apiRequests.every(request=>!request.region||/^HU\d{3}$/.test(request.region)),'Only canonical region IDs may be sent to the app API');assert.deepEqual(errors,[]);
  console.log(`Landing ${viewport.name}: both compact card types, seller and listing-seeded buyer entry, prominent login, clean county picker, real titles and first names, discreet types, fresh selections, coarse-region race and public privacy passed.`);
 }catch(error){await screenshot(page,`landing-${viewport.name}-failure.png`);throw error;}finally{releaseGeo();await context.close();}
}
async function swipeCarousel(page,kind){
 const window=page.locator(`#landing-${kind}-cards .landing-carousel-window`);await window.evaluate(element=>element.scrollIntoView({block:'center',behavior:'instant'}));await page.clock.runFor(32);
 const vertical=await window.evaluate(element=>element.closest('.landing-carousel').dataset.carouselOrientation==='vertical'),incoming=await page.locator(`#landing-${kind}-cards [data-carousel-preview="${vertical?'bottom':'right'}"]`).elementHandle(),initialScale=await incoming.evaluate(element=>new DOMMatrixReadOnly(getComputedStyle(element).transform).a);
 const box=await window.boundingBox(),session=await page.context().newCDPSession(page),fixed=vertical?box.x+box.width*.5:box.y+box.height*.4,start=vertical?box.y+box.height*.72:box.x+box.width*.72,end=vertical?box.y+box.height*.28:box.x+box.width*.28,point=position=>vertical?{x:fixed,y:position}:{x:position,y:fixed};
 try{
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point(start)]});
  for(let index=1;index<=5;index++){
   await page.clock.runFor(16);await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point(start+(end-start)*index/5)]});
   if(index===2){const drag=await incoming.evaluate(element=>({same:element.isConnected,dragging:element.closest('.landing-carousel').classList.contains('is-dragging'),scale:new DOMMatrixReadOnly(getComputedStyle(element).transform).a}));assert.ok(drag.same&&drag.dragging&&drag.scale>initialScale&&drag.scale<1,'During a touch drag the incoming card follows the finger and grows before release: '+JSON.stringify({initialScale,drag}));}
  }
  await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 }finally{await session.detach();}
 await page.clock.runFor(450);
}
/** Sample the browser's real transform transition at fixed progress points.
 * JavaScript playback deadlines use the fake clock; compositor time does not.
 */
async function assertCarouselPromotion(page,kind,trigger){
 await assertLandingCarousel(page,kind);
 const orientation=await page.locator(`#landing-${kind}-cards .landing-carousel`).getAttribute('data-carousel-orientation'),incoming=page.locator(`#landing-${kind}-cards [data-carousel-preview="${orientation==='vertical'?'bottom':'right'}"]`),handle=await incoming.elementHandle(),key=await incoming.getAttribute('data-carousel-key'),before=await incoming.boundingBox();
 const result=await trigger();
 const motion=await handle.evaluate(async(element,key)=>{
  const same=element.isConnected&&element.dataset.carouselKey===key,full=element.classList.contains('is-full');
  const transition=element.getAnimations().find(animation=>animation.transitionProperty==='transform');
  if(!transition)return {same,full,transition:false,transform:getComputedStyle(element).transform};
  transition.pause();await transition.ready;
  const duration=transition.effect.getComputedTiming().duration,samples=[];
  for(const progress of [0,.25,.5,.75,1]){transition.currentTime=duration*progress;const bounds=element.getBoundingClientRect();samples.push({progress,scale:new DOMMatrixReadOnly(getComputedStyle(element).transform).a,width:bounds.width,left:bounds.left});}
  transition.finish();
  return {same,full,transition:true,duration,samples};
 },key);
 const details=`${kind} incoming-card transition: ${JSON.stringify(motion)}`;
 assert.ok(motion.same&&motion.full,`The incoming preview reuses its DOM node as it reaches the foreground; ${details}`);
 assert.ok(motion.transition&&motion.duration>=450,`Promotion has a visible native transform animation; ${details}`);
 assert.ok(motion.samples[0].scale<.9&&Math.abs(motion.samples.at(-1).scale-1)<.01,`The background card grows continuously into full size; ${details}`);
 assert.ok(Math.abs(motion.samples[0].width-before.width)<=2,`The animation starts from the preview's actual position and size without a jump; ${details}`);
 for(let index=1;index<motion.samples.length;index++)assert.ok(motion.samples[index].scale>motion.samples[index-1].scale,`Every sampled frame grows rather than jumping or shrinking; ${details}`);
 await assertLandingCarousel(page,kind);
 return result;
}
async function assertCarouselResizeCancelsGesture(page,kind){
 const original=page.viewportSize();
 for(const [from,to]of [[800,1280],[1280,800]]){
  await page.setViewportSize({width:from,height:900});await page.clock.runFor(32);await assertLandingCarousel(page,kind);
  const viewport=page.locator(`#landing-${kind}-cards .landing-carousel-window`);await viewport.scrollIntoViewIfNeeded();const box=await page.locator(`#landing-${kind}-cards .landing-carousel-item.is-current`).boundingBox(),vertical=from>=1024,x=box.x+box.width*.5,y=box.y+box.height*.5,before=await page.locator(`#landing-${kind}-cards .landing-carousel-item.is-current`).getAttribute('data-carousel-key');
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+(vertical?0:-45),y+(vertical?-45:0),{steps:3});assert.equal(await page.locator(`#landing-${kind}-cards .landing-carousel`).evaluate(element=>element.classList.contains('is-dragging')),true,'The gesture is active before crossing the orientation breakpoint');
  await page.setViewportSize({width:to,height:900});await page.clock.runFor(32);await page.mouse.up();
  assert.equal(await page.locator(`#landing-${kind}-cards .landing-carousel-item.is-current`).getAttribute('data-carousel-key'),before,'Releasing a drag after an orientation change never commits the old axis');assert.equal(await page.locator(`#landing-${kind}-cards .landing-carousel`).evaluate(element=>element.classList.contains('is-dragging')),false,'Resizing cancels the held gesture');
  await viewport.evaluate(element=>element.dispatchEvent(new KeyboardEvent('keydown',{key:element.closest('.landing-carousel').dataset.carouselOrientation==='vertical'?'ArrowDown':'ArrowRight',bubbles:true})));assert.notEqual(await page.locator(`#landing-${kind}-cards .landing-carousel-item.is-current`).getAttribute('data-carousel-key'),before,'Manual navigation remains available after the cancelled drag');
 }
 await page.setViewportSize(original);await page.clock.runFor(32);await assertLandingCarousel(page,kind);
 const before=await page.locator(`#landing-${kind}-cards .landing-carousel-item.is-current`).getAttribute('data-carousel-key');await swipeCarousel(page,kind);assert.notEqual(await page.locator(`#landing-${kind}-cards .landing-carousel-item.is-current`).getAttribute('data-carousel-key'),before,'A real vertical touch swipe advances the carousel after resizing');await assertLandingCarousel(page,kind);
}
async function verifyLandingRotation(browser){
 for(const reduced of [false,true]){
  const context=await createContext(browser,viewports[reduced?2:0]),page=await context.newPage(),errors=[],batchRequests=[];let reads=0;
  page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});const instant=new Date('2026-12-27T12:00:00Z');await page.clock.install({time:instant});await page.clock.pauseAt(new Date(instant.getTime()+1000));
  await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({status:200,contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
  await context.route(`${origin}/api/public/landing**`,route=>{
   const request=route.request(),url=new URL(request.url());
   if(!url.pathname.endsWith('/batch')){reads++;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(landingFixture())});}
   const kind=url.searchParams.get('kind'),cursor=url.searchParams.get('cursor'),base=landingFixture()[kind==='property'?'properties':'searches'];batchRequests.push({kind,cursor,limit:url.searchParams.get('limit'),authorization:request.headers().authorization});
   const start=cursor?36:12,count=cursor?12:24,items=Array.from({length:count},(_,offset)=>{const index=start+offset;return {...base[index%base.length],key:`${kind}-${index}`,sourceKey:canonicalSourceKey(kind,index),title:`${kind==='property'?'Új ingatlan':'Új keresés'} ${index+1}`};});
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({kind,region:null,scope:'national',items,nextCursor:cursor?null:`next-${kind}`,hasMore:!cursor})});
  });
  await context.route(`${origin}/api/locations?*`,route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({items:[{id:'city:Debrecen',kind:'city',city:'Debrecen',name:'Debrecen',label:'Debrecen'}]})}));
  await context.route('https://get.geojs.io/v1/ip/geo.json',route=>route.fulfill({status:200,contentType:'application/json',body:'{}'}));
  const current=kind=>page.locator(`#landing-${kind}-cards .landing-carousel-item.is-current`).getAttribute('data-carousel-key');
  const step=async kind=>{const before=await current(kind);await page.locator(`#landing-${kind}-cards .landing-carousel-window`).evaluate(element=>element.dispatchEvent(new KeyboardEvent('keydown',{key:element.closest('.landing-carousel').dataset.carouselOrientation==='vertical'?'ArrowDown':'ArrowRight',bubbles:true})));await page.clock.runFor(20);const after=await current(kind);assert.notEqual(after,before,'Manual navigation advances to the neighboring listing');return after;};
  try{
   await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});await currentCard(page,'search').waitFor();await page.clock.runFor(350);await assertLandingCarousel(page,'search');await assertLandingCarousel(page,'property');
   const input=page.locator('#landing-location-input');await input.fill('Debrecen');await page.clock.runFor(250);await page.locator('#landing-location-options [data-location-id="city:Debrecen"]').evaluate(element=>element.click());await input.fill('Következő helyszín');
   const mounted=await input.elementHandle(),form=await page.locator('#landing-search-form').elementHandle(),before=await current('search'),storage=await page.evaluate(()=>JSON.stringify(localStorage)),calls=reads;
   if(reduced){
    await page.clock.runFor(15000);assert.equal(await current('search'),before,'Reduced motion disables automatic carousel playback');assert.equal(await input.evaluate(element=>element===document.activeElement),true,'Reduced-motion playback leaves the focused location input mounted');
    await swipeCarousel(page,'search');assert.notEqual(await current('search'),before,'A real mobile touch swipe advances the active card');assert.equal(new URL(page.url()).hash,'#landing','A swipe never follows a teaser link');await assertLandingCarousel(page,'search');
   }else{
    await page.clock.runFor(4000);assert.equal(await current('search'),before,'Playback does not advance before five seconds');await assertCarouselPromotion(page,'search',()=>page.clock.runFor(1350));assert.notEqual(await current('search'),before,'Playback advances after its five-second interval');
    const manual=await assertCarouselPromotion(page,'search',()=>step('search'));await input.focus();await page.clock.runFor(9979);assert.equal(await current('search'),manual,'Manual navigation pauses automatic movement for ten seconds');await page.clock.runFor(1);assert.notEqual(await current('search'),manual,'Automatic playback resumes ten seconds after manual navigation');
    const hidden=await current('search');await page.evaluate(()=>{globalThis.__carouselHidden=true;Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>globalThis.__carouselHidden?'hidden':'visible'});Object.defineProperty(document,'hidden',{configurable:true,get:()=>globalThis.__carouselHidden});document.dispatchEvent(new Event('visibilitychange'));});await page.clock.runFor(30000);assert.equal(await current('search'),hidden,'Background tabs do not advance or accumulate carousel movements');
    await page.evaluate(()=>{globalThis.__carouselHidden=false;document.dispatchEvent(new Event('visibilitychange'));});await page.clock.runFor(4999);assert.equal(await current('search'),hidden,'Returning to a tab starts a fresh interval rather than catching up');await page.clock.runFor(1);assert.notEqual(await current('search'),hidden,'A visible tab resumes playback after five seconds');
   }
   assert.equal(await mounted.evaluate(element=>element===document.getElementById('landing-location-input')),true);assert.equal(await form.evaluate(element=>element===document.getElementById('landing-search-form')),true);assert.equal(await input.inputValue(),'Következő helyszín');if(!reduced)assert.equal(await input.evaluate(element=>element===document.activeElement),true,'Playback preserves location input focus');assert.equal(await page.locator('#landing-location-chips [data-remove-location="city:Debrecen"]').count(),1);assert.equal(await page.evaluate(()=>JSON.stringify(localStorage)),storage);assert.equal(reads,calls,'Carousel movement never refetches or redraws the main landing response');assert.equal(batchRequests.length,0,'Nearby carousel moves use the initial buffer without API requests');
   const transitions=await page.locator('#landing-search-cards .landing-carousel-item.is-current').evaluate(element=>getComputedStyle(element).transitionDuration.split(',').map(value=>parseFloat(value)));assert.ok(transitions.every(value=>reduced?value===0:value>0),'Reduced motion disables movement transitions; ordinary playback remains animated');assert.equal(await page.locator('#landing-search-cards[inert],#landing-search-cards[aria-hidden]').count(),0,'The carousel keeps its active listing interactive');
   // Apply the native media-query change before advancing virtual deadlines.
   if(reduced){const manual=await current('search');await page.clock.runFor(15000);assert.equal(await current('search'),manual,'Manual touch navigation does not enable automatic playback under reduced motion');await page.emulateMedia({reducedMotion:'no-preference'});await page.waitForFunction(()=>document.querySelector('#landing-search-cards .landing-carousel').dataset.carouselMotion==='normal');await input.focus();await page.clock.runFor(10000);assert.notEqual(await current('search'),manual,'Restoring normal motion allows automatic playback again');}
   else{
    for(const kind of ['search','property']){
     const visited=new Set([await current(kind)]);for(let index=0;index<30;index++){visited.add(await step(kind));assert.ok(await page.locator(`#landing-${kind}-cards .landing-carousel-item`).count()<=LANDING_CAROUSEL_WINDOW_LIMIT,'Long browsing keeps a bounded number of listing elements mounted');}
     assert.ok([...visited].some(key=>Number.parseInt(key.split('-').at(-1),16)>16),'Browsing reaches listings beyond the initial sixteen');assert.ok(visited.size>=25,'Incremental loading provides distinct listings instead of cycling the initial set');
    }
    await page.clock.runFor(350);await assertLandingCarousel(page,'search');await assertLandingCarousel(page,'property');assert.ok(batchRequests.length>=2&&batchRequests.length<=4,'Two streams fetch bounded batches rather than refetching on every move');
    for(const kind of ['search','property']){const requests=batchRequests.filter(request=>request.kind===kind);assert.ok(requests.length>=1&&requests.length<=2);assert.equal(requests[0].cursor,null);if(requests.length===2)assert.equal(requests[1].cursor,`next-${kind}`);}
    assert.ok(batchRequests.every(request=>request.limit==='24'&&!request.authorization),'Carousel batches stay bounded and anonymous');
    await assertCarouselResizeCancelsGesture(page,'search');
   }
   const requestsBeforeLeave={reads,batches:batchRequests.length};await page.locator('.landing-header [data-mode="login"]').evaluate(button=>button.click());await page.locator('#hosted-auth-form').waitFor();const auth=await page.locator('#hosted-auth-form').elementHandle();await page.clock.runFor(60000);assert.equal(await auth.evaluate(element=>element===document.getElementById('hosted-auth-form')),true);assert.equal(await page.locator('#landing-showcase').count(),0);assert.deepEqual({reads,batches:batchRequests.length},requestsBeforeLeave,'Leaving the landing retires playback and incremental loads without replacing the new route');assert.deepEqual(errors,[]);
  }catch(error){await page.clock.resume();await screenshot(page,`landing-carousel-${reduced?'touch-reduced':'auto'}-failure.png`);throw error;}finally{await context.close();}
 }
 console.log('Landing carousel: half-visible neighbors, responsive full-card groups, native automatic/manual scale promotion, real touch swipe, five-second playback, ten-second manual pause, hidden/reduced-motion suspension, incremental distinct listings and bounded DOM/requests passed.');
}
async function verifyDesktopCarouselScroll(browser){
 const context=await createContext(browser,{...viewports[0],touch:true}),page=await context.newPage();let reads=0;
 page.setDefaultTimeout(10000);await page.emulateMedia({reducedMotion:'no-preference'});const instant=new Date('2026-12-27T12:00:00Z');await page.clock.install({time:instant});await page.clock.pauseAt(new Date(instant.getTime()+1000));
 await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
 await context.route(`${origin}/api/public/landing**`,route=>{reads++;const url=new URL(route.request().url()),batch=url.pathname.endsWith('/batch');return route.fulfill({contentType:'application/json',body:JSON.stringify(batch?{kind:url.searchParams.get('kind'),region:null,scope:'national',items:[],nextCursor:null,hasMore:false}:landingFixture())});});
 await context.route('https://get.geojs.io/v1/ip/geo.json',route=>route.fulfill({contentType:'application/json',body:'{}'}));
 const current=kind=>page.locator(`#landing-${kind}-cards .landing-carousel-item.is-current`).getAttribute('data-carousel-key'),step=kind=>page.locator(`#landing-${kind}-cards .landing-carousel-window`).evaluate(element=>element.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))),settle=async()=>{for(const kind of ['search','property'])await assertLandingCarousel(page,kind);};
 const drag=async(start,end,{cancel=false}={})=>{const session=await context.newCDPSession(page);try{await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});for(let index=1;index<=6;index++){await page.clock.runFor(16);await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+(end.x-start.x)*index/6,y:start.y+(end.y-start.y)*index/6}]});}await session.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]});}finally{await session.detach();}};
 try{
  await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});await currentCard(page,'search').waitFor();await page.clock.runFor(40);await settle();
  for(const placement of ['partially visible','below the hero']){
   await page.evaluate(placement=>{const box=document.getElementById('landing-showcase').getBoundingClientRect();scrollTo({top:scrollY+(placement==='partially visible'?box.top+180:box.bottom+160),behavior:'instant'});},placement);const position=await page.evaluate(()=>scrollY);assert.ok(position>100);
   const before=await current('search');await page.clock.runFor(5000);await settle();assert.notEqual(await current('search'),before,'Autoplay still advances '+placement);assert.ok(Math.abs(await page.evaluate(()=>scrollY)-position)<=1,'Automatic movement preserves native scrollY '+placement);
   for(const kind of ['search','property']){const previous=await current(kind);await step(kind);await settle();assert.notEqual(await current(kind),previous);assert.ok(Math.abs(await page.evaluate(()=>scrollY)-position)<=1,'Manual movement preserves native scrollY '+placement);}
   await page.clock.runFor(10000);await settle();assert.ok(Math.abs(await page.evaluate(()=>scrollY)-position)<=1,'Resumed playback preserves native scrollY '+placement);
  }
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));await settle();const beforeBackground=await current('search'),background=await page.locator('#landing-search-cards .landing-carousel-window').evaluate(element=>{
   const box=element.getBoundingClientRect(),cards=[...element.querySelectorAll('.landing-carousel-item.is-full,.landing-carousel-item[data-carousel-preview]')].filter(card=>Number(getComputedStyle(card).opacity)>0).map(card=>card.getBoundingClientRect());
   // Chromium may adjust a touch to a nearby card link even when point hit-testing finds the background.
   for(const x of [box.left+3,box.right-3])for(const fraction of [.12,.88,.3,.5,.7]){const y=box.top+box.height*fraction,target=document.elementFromPoint(x,y),clear=cards.every(card=>Math.hypot(Math.max(card.left-x,0,x-card.right),Math.max(card.top-y,0,y-card.bottom))>=16);if(clear&&target&&element.contains(target)&&!target.closest('.landing-carousel-item,[data-carousel-drag-band]'))return{x,y};}
   return null;
  });assert.ok(background,'A visible unused carousel background remains available for native page scrolling');const requests=reads;
  await drag(background,{x:background.x,y:background.y-150},{cancel:true});await page.waitForFunction(()=>scrollY>35);assert.equal(await current('search'),beforeBackground,'Dragging unused background scrolls the page without advancing a card');assert.equal(await page.locator('#landing-search-cards .landing-carousel').evaluate(element=>element.classList.contains('is-dragging')),false);assert.equal(reads,requests,'A page-pan gesture requests no listing batch');
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));await settle();const wheelCard=await currentCard(page,'search').boundingBox(),wheelBefore=await current('search');await page.mouse.move(wheelCard.x+wheelCard.width*.5,wheelCard.y+wheelCard.height*.5);await page.mouse.wheel(0,160);await page.waitForFunction(()=>scrollY>80);assert.equal(await current('search'),wheelBefore,'The wheel keeps its native page-scroll behavior even over a card');
  for(const surface of ['card','band']){
   await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));await settle();const target=surface==='card'?page.locator('#landing-search-cards .landing-carousel-item.is-current'):page.locator('#landing-search-cards [data-carousel-drag-band]');await target.waitFor({state:'visible'});const box=await target.boundingBox(),start={x:box.x+box.width*.5,y:box.y+box.height*.5},before=await current('search'),expected=await page.locator('#landing-search-cards .landing-carousel-item[data-carousel-offset="1"]').getAttribute('data-carousel-key'),position=await page.evaluate(()=>scrollY);
   await drag(start,{x:start.x,y:Math.max(3,start.y-90)});await settle();assert.notEqual(before,expected);assert.equal(await current('search'),expected,'Dragging the '+surface+' advances exactly one listing');assert.ok(Math.abs(await page.evaluate(()=>scrollY)-position)<=1,'Dragging the '+surface+' does not scroll the page');
  }
  assert.ok(reads<=3,'Native interactions use local cards and at most one continuation per stream');console.log('Desktop carousel: native scroll stays stable during automatic/manual steps below the hero; background touch and wheel scroll the page, while cards and the short top band drag listings.');
 }catch(error){await page.clock.resume();await screenshot(page,'desktop-carousel-scroll-failure.png');throw error;}finally{await context.close();}
}
async function verifyLandingEntryResume(browser){
 for(const signedIn of [false,true]){
  const context=await createContext(browser,signedIn?viewports[2]:viewports[0]),page=await context.newPage();let reads=0;
  page.setDefaultTimeout(10000);await page.emulateMedia({reducedMotion:'no-preference'});const instant=new Date('2026-12-27T12:00:00Z');await page.clock.install({time:instant});await page.clock.pauseAt(new Date(instant.getTime()+1000));
  await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({contentType:'text/javascript',body:`globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"${signedIn?'demo':'api'}",environment:"${signedIn?'local':'test'}"});`}));
  await context.route(`${origin}/api/public/landing**`,route=>{reads++;return route.fulfill({contentType:'application/json',body:JSON.stringify(landingFixture())});});
  await context.route(`${origin}/api/locations?*`,route=>route.fulfill({contentType:'application/json',body:JSON.stringify({items:[{id:'city:Debrecen',kind:'city',city:'Debrecen',name:'Debrecen',label:'Debrecen'}]})}));
  await context.route('https://get.geojs.io/v1/ip/geo.json',route=>route.fulfill({contentType:'application/json',body:'{}'}));
  try{
   await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});await currentCard(page,'search').waitFor();await page.clock.runFor(40);assert.equal(await page.locator('.landing-header #landing-discover').count(),signedIn?1:0);
   const input=page.locator('#landing-location-input'),inputNode=await input.elementHandle(),formNode=await page.locator('#landing-search-form').elementHandle(),roots=await page.locator('.landing-carousel').elementHandles(),current=()=>page.locator('#landing-search-cards .landing-carousel-item.is-current').getAttribute('data-carousel-key');
   for(const dismissal of ['button','backdrop']){
    await assertLandingCarousel(page,'search');const before=await current(),keys=await page.locator('#landing-search-cards .landing-carousel-item').evaluateAll(items=>items.map(item=>item.dataset.carouselKey)),requests=reads;
    await currentCard(page,'search').locator('[data-action="onboarding-start"]').click();await page.locator('.listing-entry-dialog').waitFor();await page.clock.runFor(20000);
    assert.equal(await current(),before,'Autoplay pauses under the entry chooser');
    if(dismissal==='button')await page.locator('.listing-entry-dialog .modal-close').click();else await page.locator('#modal-backdrop').evaluate(element=>element.click());
    await page.locator('.listing-entry-dialog').waitFor({state:'detached'});assert.equal(new URL(page.url()).hash,'#landing');assert.equal(await current(),before);
    assert.deepEqual(await page.locator('#landing-search-cards .landing-carousel-item').evaluateAll(items=>items.map(item=>item.dataset.carouselKey)),keys,'Closing the chooser preserves the loaded window');
    for(const root of roots)assert.ok(await root.evaluate(element=>element.isConnected&&element===document.querySelector(`[data-carousel-kind="${element.dataset.carouselKind}"]`)),'Both original carousel nodes survive');
    assert.equal(await inputNode.evaluate(element=>element===document.getElementById('landing-location-input')),true);assert.equal(await formNode.evaluate(element=>element===document.getElementById('landing-search-form')),true);assert.equal(reads,requests,'Opening and closing the chooser triggers no landing or batch reread');
    const manualAt=await page.evaluate(()=>Date.now());await page.locator('#landing-search-cards .landing-carousel-window').evaluate(element=>element.dispatchEvent(new KeyboardEvent('keydown',{key:element.closest('.landing-carousel').dataset.carouselOrientation==='vertical'?'ArrowDown':'ArrowRight',bubbles:true})));
    const manual=await current();assert.notEqual(manual,before,'Manual navigation remains wired after chooser dismissal');
    const selectedCity=page.locator('#landing-location-chips [data-remove-location="city:Debrecen"]');if(await selectedCity.count())await selectedCity.evaluate(element=>element.click());await input.fill('Debrecen');await page.clock.runFor(250);await page.locator('#landing-location-options [data-location-id="city:Debrecen"]').evaluate(element=>element.click());assert.equal(await page.locator('#landing-location-chips [data-remove-location="city:Debrecen"]').count(),1,'The preserved location picker remains interactive');await input.fill('Megmaradó szerkesztés');
    const elapsed=await page.evaluate(()=>Date.now())-manualAt;await page.clock.runFor(9999-elapsed);assert.equal(await current(),manual,'Manual navigation still postpones autoplay for ten seconds');await page.clock.runFor(1);const resumed=await current();assert.notEqual(resumed,manual,'Autoplay resumes after chooser dismissal');await page.clock.runFor(4999);assert.equal(await current(),resumed);await page.clock.runFor(1);assert.notEqual(await current(),resumed,'The five-second playback interval continues');assert.equal(await input.inputValue(),'Megmaradó szerkesztés');
   }
   console.log(`Landing entry ${signedIn?'signed-in mobile':'guest desktop'}: close button/backdrop preserve nodes, loaded cards, picker listeners, manual movement and ten/five-second playback without extra feed requests passed.`);
  }catch(error){await page.clock.resume();await screenshot(page,`landing-entry-resume-${signedIn?'signed-in':'guest'}-failure.png`);throw error;}finally{await context.close();}
 }
}
async function verifySignedInLanding(browser,viewport){
 const context=await createContext(browser,viewport),page=await context.newPage(),errors=[];let landingBrand;
 page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
 await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({status:200,contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"demo",environment:"local"});'}));
 await context.route(`${origin}/api/public/landing*`,route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(landingFixture())}));
 await context.route('https://get.geojs.io/v1/ip/geo.json',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({country_code:'HU',region:'Budapest'})}));
 try{
  await page.goto(origin+'/#landing',{waitUntil:'domcontentloaded'});
  for(const kind of ['search','property']){
   const title=await page.evaluate(async kind=>{const {model}=await import('/model.js'),state=model.getState(),entity=(kind==='property'?state.properties:state.searches)[0];model.activate(kind,entity.id);return entity.title;},kind);
   await page.reload({waitUntil:'domcontentloaded'});
   const avatar=page.locator('.landing-header #landing-discover');
   await avatar.waitFor();assert.equal(await avatar.evaluate(element=>element.classList.contains('avatar')&&element.classList.contains('landing-session-avatar')),true);
   assert.equal(await avatar.getAttribute('aria-label'),'Felfedezés megnyitása');assert.equal(await avatar.getAttribute('href'),'#discover');
   assert.equal(await page.locator('#landing-active-profile').count(),0,'The public header does not expose a private active profile');
   assert.ok(!(await page.locator('.landing-header').innerText()).includes(title));
   assert.equal(await page.locator('.landing-header #landing-discover').count(),1);
   assert.equal(await page.locator('.landing-header [data-action="auth-mode"]').count(),0);
   await fit(avatar);await fit(page.locator('.landing-header'));await fit(page.locator('body'));
   const box=await avatar.boundingBox(),header=await page.locator('.landing-header').boundingBox(),brand=await page.locator('.landing-header .brand').boundingBox();landingBrand=brand;
   assert.ok(box.x>=brand.x+brand.width&&box.y>=header.y&&box.y+box.height<=header.y+header.height+1,'The account avatar fits beside the brand');
   assert.ok(Math.abs(box.width-box.height)<=1,'The account action remains round');assert.ok(box.y+box.height<=viewport.height,'Discovery stays immediately visible');
   const publicStyle=await page.evaluate(()=>{const b=getComputedStyle(document.querySelector('.landing-header .brand')),a=getComputedStyle(document.getElementById('landing-discover'));return{brandSize:parseFloat(b.fontSize),brandSpacing:parseFloat(b.letterSpacing),brandBefore:getComputedStyle(document.querySelector('.landing-header .brand'),'::before').content,avatarWidth:parseFloat(a.width),avatarHeight:parseFloat(a.height),avatarBackground:a.backgroundColor};});assert.equal(publicStyle.brandSpacing,-1.7);assert.equal(publicStyle.brandBefore,'none','The added universal pseudo-logo is removed');assert.equal(publicStyle.brandSize,23,'Visible wordmarks share the sidebar-safe size');assert.equal(publicStyle.avatarWidth,viewport.width<=720?38:42);assert.equal(publicStyle.avatarHeight,publicStyle.avatarWidth);assert.equal(publicStyle.avatarBackground,'rgb(223, 182, 148)');
   const mounted=await avatar.elementHandle();await avatar.focus();await page.evaluate(()=>dispatchEvent(new Event('focus')));assert.ok(await mounted.evaluate(element=>element===document.getElementById('landing-discover')),'An unchanged resume keeps the focused avatar mounted');
  }
  if(viewport.width>1150){
   await page.setViewportSize({width:1440,height:viewport.height});const beforeGutter=await page.locator('.landing-header .site-brand').boundingBox();
   const oldRootStyle=await page.evaluate(()=>{const root=document.documentElement,previous={gutter:root.style.scrollbarGutter,overflow:root.style.overflowY};root.style.scrollbarGutter='stable';root.style.overflowY='scroll';return previous;});
   try{const afterGutter=await page.locator('.landing-header .site-brand').boundingBox();assert.ok(Math.abs(beforeGutter.x-afterGutter.x)<1&&Math.abs(beforeGutter.y-afterGutter.y)<1,'A classic scrollbar gutter cannot shift the wordmark between short and tall routes');}
   finally{await page.evaluate(previous=>{document.documentElement.style.scrollbarGutter=previous.gutter;document.documentElement.style.overflowY=previous.overflow;},oldRootStyle);await page.setViewportSize({width:viewport.width,height:viewport.height});}
  }
  if(viewport.width>=1024)await assertDesktopSellerEntry(page,locator=>viewport.touch?locator.tap():locator.click());
  const input=page.locator('#landing-location-input');await input.fill('Megmaradó helyszín');await page.evaluate(()=>dispatchEvent(new Event('focus')));assert.equal(await input.inputValue(),'Megmaradó helyszín');
  const seller=page.locator('[data-action="onboarding-start"][data-discovery-when-signed-in="true"]').first();await (viewport.touch?seller.tap():seller.click());await page.locator('#workspace-active-profile').waitFor();assert.equal(new URL(page.url()).hash,'#discover');
  const sameBrand=(actual,expected,label)=>{assert.ok(actual,`${label} is visible`);for(const key of ['x','y','width','height'])assert.ok(Math.abs(actual[key]-expected[key])<=1,`${label} keeps the shared ${key}: ${actual[key]} / ${expected[key]}`);};
  const workspaceStyle=await page.evaluate(()=>{const selector='.sidebar .workspace-brand',b=getComputedStyle(document.querySelector(selector)),a=getComputedStyle(document.querySelector('.topbar-avatar'));return{brandSize:parseFloat(b.fontSize),brandSpacing:parseFloat(b.letterSpacing),brandBefore:getComputedStyle(document.querySelector(selector),'::before').content,avatarWidth:parseFloat(a.width),avatarHeight:parseFloat(a.height),avatarBackground:a.backgroundColor};});
  assert.equal(workspaceStyle.brandSpacing,-1.7);assert.equal(workspaceStyle.brandBefore,'none');assert.equal(workspaceStyle.brandSize,23);assert.equal(workspaceStyle.avatarWidth,viewport.width<=720?29:32);assert.equal(workspaceStyle.avatarHeight,workspaceStyle.avatarWidth);assert.equal(workspaceStyle.avatarBackground,'rgb(238, 228, 215)','The original workspace avatar palette stays independent of landing avatars');
  const workspaceBrand=page.locator('.sidebar .workspace-brand'),menu=page.locator('.mobile-menu');
  if(viewport.width<=720){
   assert.equal(await page.locator('.site-brand').count(),1,'The closed mobile menu does not add a separate header wordmark');
   const closedDrawer=await workspaceBrand.boundingBox();assert.ok(!closedDrawer||closedDrawer.x+closedDrawer.width<=0,'The drawer wordmark stays outside the closed mobile viewport');
   assert.ok(Math.abs((await menu.boundingBox()).x-20)<=1,'The hamburger keeps its original left position');assert.equal(await page.locator('.breadcrumb').isVisible(),true,'The original mobile breadcrumb remains visible');
   const controls=['.mobile-menu','.breadcrumb','.topbar-right','#workspace-active-profile'],before=await Promise.all(controls.map(selector=>page.locator(selector).boundingBox()));
   await menu.tap();await page.waitForFunction(()=>document.querySelector('.sidebar.open')?.getBoundingClientRect().left>=-1);
   const sidebar=await page.locator('.sidebar').boundingBox(),drawer=await workspaceBrand.boundingBox();assert.ok(drawer&&drawer.x>=sidebar.x+14&&drawer.x+drawer.width<=sidebar.x+sidebar.width-14,'The original mobile drawer contains its complete wordmark with side margins');assert.ok(drawer.y>=sidebar.y&&drawer.y+drawer.height<=sidebar.y+sidebar.height);
   for(let index=0;index<controls.length;index++)sameBrand(await page.locator(controls[index]).boundingBox(),before[index],`${controls[index]} while the menu opens`);
   await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.sidebar')?.classList.contains('open'));assert.equal(await page.locator('.site-brand').count(),1);
  }else{
   assert.equal(await page.locator('.site-brand').count(),1,'Desktop navigation has one wordmark inside the sidebar');const brand=await workspaceBrand.boundingBox(),sidebar=await page.locator('.sidebar').boundingBox();sameBrand(brand,landingBrand,'The workspace wordmark');
   assert.ok(brand.x>=sidebar.x+14&&brand.x+brand.width<=sidebar.x+sidebar.width-14,'The full wordmark fits inside the sidebar with left and right margins');
   await page.evaluate(()=>{const spacer=document.createElement('div');spacer.id='brand-scroll-test-spacer';spacer.style.height='1200px';document.body.appendChild(spacer);scrollTo({top:180,behavior:'instant'});});
   try{const after=await workspaceBrand.boundingBox(),scroll=await page.evaluate(()=>scrollY);assert.ok(scroll>=170);sameBrand(after,brand,'The sidebar wordmark during main-content scrolling');assert.equal((await page.locator('.sidebar').boundingBox()).y,sidebar.y,'Main-content scrolling does not reposition the navigation');assert.equal(await workspaceBrand.evaluate(element=>getComputedStyle(element).position),'static');}
   finally{await page.evaluate(()=>{scrollTo({top:0,behavior:'instant'});document.getElementById('brand-scroll-test-spacer')?.remove();});}
  }
  if(viewport.width<=720){await menu.tap();await page.waitForFunction(()=>document.querySelector('.sidebar.open')?.getBoundingClientRect().left>=-1);}
  const menuBrandBefore=await workspaceBrand.boundingBox();
  await page.locator('#sidebar').evaluate(sidebar=>{const spacer=document.createElement('div');spacer.id='sidebar-wordmark-scroll-spacer';spacer.style.cssText='height:700px;flex:none';sidebar.appendChild(spacer);sidebar.scrollTop=80;});
  await page.waitForFunction(({before})=>{const sidebar=document.getElementById('sidebar'),brand=document.querySelector('.sidebar .workspace-brand');return sidebar.scrollTop>=70&&Math.abs(before-brand.getBoundingClientRect().top-sidebar.scrollTop)<=1;},{before:menuBrandBefore.y});
  if(viewport.width>720){
   await page.evaluate(()=>{const spacer=document.createElement('div');spacer.id='wordmark-combined-scroll-spacer';spacer.style.height='1200px';document.body.appendChild(spacer);scrollTo({top:120,behavior:'instant'});});
   const combined=await page.evaluate(()=>({window:scrollY,sidebar:document.getElementById('sidebar').scrollTop})),after=await workspaceBrand.boundingBox();assert.ok(combined.window>=110);assert.ok(Math.abs(menuBrandBefore.y-after.y-combined.sidebar)<=1,'The wordmark belongs to the sidebar flow, independent of page scrolling');
  }
  await page.locator('#sidebar').evaluate(sidebar=>{sidebar.scrollTop=0;document.getElementById('sidebar-wordmark-scroll-spacer')?.remove();});await page.evaluate(()=>{scrollTo({top:0,behavior:'instant'});document.getElementById('wordmark-combined-scroll-spacer')?.remove();});if(viewport.width<=720)await page.keyboard.press('Escape');
  const propertyKey=await page.evaluate(async()=>(await import('/model.js')).model.getState().properties[0].publicListingKey);
  const publicRoutes=[['/#login','#hosted-auth-form'],['/#register','#hosted-auth-form'],['/eladoknak/','.campaign-header'],['/otthonkeresoknek/','.campaign-header'],['/#listing/property/'+propertyKey,'.public-listing-header'],['/#map-search','#map-search-page'],['/?brand-editor-check#onboarding?kind=search','#entity-form']];
  for(const [route,ready]of publicRoutes){
   await page.goto(origin+route,{waitUntil:'domcontentloaded'});await page.locator(ready).waitFor();sameBrand(await page.locator('.site-brand').first().boundingBox(),landingBrand,`The wordmark on ${route}`);
   if(route==='/#map-search'){
    const brand=page.locator('.site-brand'),before=await brand.boundingBox();await page.locator('.landing-map-page').evaluate(container=>{const spacer=document.createElement('div');spacer.id='brand-map-scroll-spacer';spacer.style.cssText='height:1200px;flex:none';container.appendChild(spacer);container.scrollTop=180;});
    try{const after=await brand.boundingBox(),scroll=await page.locator('.landing-map-page').evaluate(container=>container.scrollTop);assert.ok(scroll>=170);assert.ok(Math.abs(before.y-after.y-scroll)<=1,'The map wordmark scrolls with the actual map-page container');}
    finally{await page.locator('.landing-map-page').evaluate(container=>{container.scrollTop=0;document.getElementById('brand-map-scroll-spacer')?.remove();});}
   }
  }
  assert.deepEqual(errors,[]);console.log(`Signed-in landing ${viewport.name}: round account avatar, signed-in seller discovery action, unchanged focus and usable location input passed.`);
 }catch(error){await screenshot(page,`signed-in-landing-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
const demoState=page=>page.evaluate(async()=>(await import('/model.js')).model.getState());
const rawDemo=page=>page.evaluate(async()=>JSON.parse(localStorage.getItem((await import('/model.js')).STORAGE_KEY)));
async function navigate(page,interact,name){if(await page.locator('.mobile-menu').isVisible())await interact(page.locator('.mobile-menu'));await interact(page.locator(name==='incoming'?'#incoming-nav-button':`.nav-button[data-page="${name}"]`));await page.waitForFunction(expected=>location.hash===`#${expected}`,name);}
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
  const notificationGeometry=await bell.evaluate(element=>{const box=node=>{const r=node.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom};};return{bell:box(element.querySelector('svg')),badge:box(element.querySelector('.notification-count'))};});assert.ok(notificationGeometry.bell.right<=notificationGeometry.badge.left+1,'The new-event label sits beside the bell rather than covering it');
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
  await interact(page.locator('#notifications-top-button'));await page.locator('#notification-popup-panel').waitFor({state:'detached'});assert.equal(new URL(page.url()).hash,'#discover');
  await navigate(page,interact,'credits');await page.locator('.ledger').waitFor();assert.match(await page.locator('.ledger').innerText(),/14 nap után visszatérítve/);assert.match(await page.locator('.ledger').innerText(),/\+2 kredit/);await fit(page.locator('.ledger'));
  await navigate(page,interact,'incoming');await navigate(page,interact,'outgoing');await page.locator('#outgoing-section-expired').waitFor();assert.equal(await page.locator('#outgoing-section-expired>h2').innerText(),'Lejárt kérelmek');assert.match(await page.locator('#outgoing-group-expired .incoming-expiry-label').first().innerText(),/^Lejárt:\s+/);assert.ok(await page.locator('#outgoing-group-expired .incoming-expiry-label time[datetime]').count()>0,'Expired requests retain their actual expiry date even after a refund');assert.match(await page.locator('#outgoing-group-expired').innerText(),/\+2 kredit visszatérítve/);
  await navigate(page,interact,'discover');const reportButton=page.locator('.report-tools [data-action="report-account"]').first();await reportButton.waitFor();assert.equal(await reportButton.innerText(),'Hirdetés jelentése');const entityId=await reportButton.getAttribute('data-id');await interact(reportButton);await page.getByRole('heading',{name:'Milyen szabálytalanságot tapasztaltál?',exact:true}).waitFor();await interact(page.getByRole('radio',{name:'A hirdetés már nem aktuális',exact:true}));await fit(page.locator('.modal'));await interact(page.locator('[data-action="confirm-report"]'));await page.locator('.modal').waitFor({state:'detached'});const reports=(await rawDemo(page)).reports;assert.ok(reports.some(item=>item.entityId===entityId&&item.reason==='no_longer_current'&&Number.isFinite(Date.parse(item.createdAt))));
  assert.deepEqual(errors,[]);console.log(`Refund/report ${viewport.name}: paid refund, unread/read persistence, mobile bell, credit history, saved-like status and new report reason passed.`);
 }catch(error){await screenshot(page,`refund-report-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
const browser=await chromium.launch({headless:true});
let failures=0;
try{try{await verifyLandingFirstViewport(browser);}catch(error){failures++;console.error(`verifyLandingFirstViewport: ${error.stack||error}`);}try{await verifyDesktopCarouselScroll(browser);}catch(error){failures++;console.error(`verifyDesktopCarouselScroll: ${error.stack||error}`);}try{await verifyLandingEntryResume(browser);}catch(error){failures++;console.error(`verifyLandingEntryResume: ${error.stack||error}`);}try{await verifyLandingRotation(browser);}catch(error){failures++;console.error(`verifyLandingRotation: ${error.stack||error}`);}for(const viewport of viewports){for(const verify of [verifyLanding,verifySignedInLanding,verifyRefundAndReport]){try{await verify(browser,viewport);}catch(error){failures++;console.error(`${verify.name} ${viewport.name}: ${error.stack||error}`);}}}}finally{await browser.close();}
if(failures)process.exitCode=1;
