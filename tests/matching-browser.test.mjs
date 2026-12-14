/** Real-browser discovery staging, consent and specialization in the shared demo model. */
import {mockMapTiles} from './map-browser-network.mjs';
import assert from 'node:assert/strict';
import {editorField,editorSave} from './editor-browser-helpers.mjs';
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
async function configure(page,kind){
 await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();
 await page.evaluate(async kind=>{
  const {createModel,STORAGE_KEY}=await import('/model.js');let raw;
  const {neighborhoodDemoPoints}=await import('/neighborhood-demo-points.js');
  const model=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}},()=> '2026-11-10T10:00:00.000Z');model.activate('search','own-s1');
  raw.decisions=[];raw.matches=[];raw.reports=[];raw.credits=100;
  const baseProperty=raw.properties.find(item=>item.id==='p1');
  const property=(id,title,price,extra={})=>({...baseProperty,id,title,ownerId:id==='p2'?'u2':'u1',locationId:'district:Budapest:13',city:'Budapest',district:'XIII.',price,area:60,rooms:3,wholeRooms:3,halfRooms:0,floor:1,...extra});
  // A different town needs its own fictional point. Keeping the cloned
  // Budapest coordinates would produce a near-zero geographic mismatch and
  // legitimately outrank the multi-criterion layout fixture below.
  const distantPoint=neighborhoodDemoPoints.find(point=>point.synthetic&&point.city==='Debrecen'&&point.name==='Sestakert');
  if(!distantPoint)throw new Error('A távoli böngészős tesztpont hiányzik.');
  const distantAddress={...baseProperty.addressDetails,street:'Fiktív debreceni tesztutca',streetId:null,houseNumber:'99999',postalCode:'4027',latitude:distantPoint.latitude,longitude:distantPoint.longitude};
  // Keep catalogue identities so Details opens a genuine public demo page;
  // the ranking-specific parameters below remain private to this browser test.
  raw.properties=raw.properties.filter(item=>item.ownerId==='me');raw.properties.push(property('p1','Tökéletes tesztotthon',70),property('p2','Részleges tesztotthon',88,{rooms:1,wholeRooms:1,halfRooms:0,floor:3}),property('p3','Másik város',5,{locationId:'city:Debrecen',city:'Debrecen',district:'',neighborhood:'Sestakert',neighborhoodIds:[...distantPoint.membershipIds],streetId:null,addressDetails:distantAddress}));
  const criteria={locationIds:['district:Budapest:13'],city:'Budapest',districts:['XIII.'],type:'Lakás',minPrice:null,maxPrice:80,minArea:50,maxArea:85,minRooms:2,maxRooms:4,conditions:[],buildings:[],constructionAges:[],views:[],floors:[1],heatingTypes:[],ceilingHeight:'',balcony:false,elevator:false};
  for(const id of ['own-s1','own-s2'])Object.assign(raw.searches.find(item=>item.id===id),criteria,{title:id==='own-s1'?'Aktív tesztkeresés hosszú címmel: világos, erkélyes otthont keresünk a családunknak a XI. és XIII. kerületben':'Másik tesztkeresés'});
  Object.assign(raw.properties.find(item=>item.id==='own-p1'),property('own-p1','Saját tesztotthon hosszú címmel: napfényes, erkélyes lakás jó közlekedéssel, zöld környezetben a családnak',80),{ownerId:'me'});
  raw.searches=raw.searches.filter(item=>item.ownerId==='me');
  const request=(id,title,extra)=>({...criteria,id,title,ownerId:id==='s3'?'u3':'u1',description:'Kitalált böngészős tesztkeresés.',...extra});
  raw.searches.push(request('s1','Szűk tesztkeresés',{minPrice:75,maxPrice:85,minArea:58,maxArea:65,minRooms:3,maxRooms:3}),request('s2','Tág tesztkeresés',{maxPrice:100,minArea:20,maxArea:200,minRooms:1,maxRooms:10}),request('s3','Részleges tesztkeresés',{maxPrice:70,floors:[0]}));
  raw.active={kind,id:kind==='property'?'own-p1':'own-s1'};localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
 },kind);
 await page.reload({waitUntil:'domcontentloaded'});await page.locator('#candidate').waitFor();
}
async function compactCriteria(page,selector){
 const layout=await page.locator(selector).evaluate(element=>{const rows=[...element.querySelectorAll('li')];return{width:element.clientWidth,scrollWidth:element.scrollWidth,items:rows.map(row=>{const box=row.getBoundingClientRect();return{x:box.x,y:box.y,width:box.width};})};});
 assert.ok(layout.scrollWidth<=layout.width+1,'Criteria must fit without horizontal scrolling');
 assert.ok(layout.items.length>=2,'The fixture must provide multiple criteria');
 assert.ok(layout.items.some((item,index)=>layout.items.slice(index+1).some(next=>Math.abs(item.y-next.y)<2)),
  'Short criteria must share a line rather than force one row per criterion');
}
async function sellerCaption(page){
 const button=await page.locator('.card-actions [data-action="like"]').boundingBox(),label=page.locator('.decision-like-caption');
 assert.match(await label.innerText(),/Vegyük fel a kapcsolatot!\s+2 kredit/);
 assert.match(await page.locator('.card-actions [data-action="like"]').getAttribute('aria-label'),/^Vegyük fel a kapcsolatot!/);assert.equal(await page.locator('.card-actions [data-action="like"] svg[data-icon="contact"]').count(),1,'The positive decision uses a contact icon instead of a heart');
 const main=await label.locator('span').first().boundingBox(),cost=await label.locator('small').boundingBox();
 assert.ok(button&&main&&cost);assert.ok(cost.y>=main.y+main.height-1,'Credit cost belongs below the main caption');
 assert.ok(Math.abs(cost.x+cost.width/2-main.x-main.width/2)<=2,'Credit cost stays centered below the caption');
 assert.ok(Math.abs(main.x+main.width/2-button.x-button.width/2)<=2,'Seller caption stays centered below the contact icon');
}
async function activeHeaderGeometry(page,interact){
 const geometry=await page.locator('#workspace-active-profile').evaluate(profile=>{
  const copy=profile.querySelector('.workspace-profile-copy'),title=profile.querySelector('#workspace-profile-title'),switcher=profile.querySelector('#workspace-profile-switch'),chevron=profile.querySelector('#workspace-profile-switch-icon'),box=profile.getBoundingClientRect(),c=copy.getBoundingClientRect(),t=title.getBoundingClientRect(),s=switcher.getBoundingClientRect(),arrow=chevron.getBoundingClientRect(),hit=document.elementFromPoint(t.x+Math.min(t.width/2,20),t.y+t.height/2);
  return{width:profile.clientWidth,scrollWidth:profile.scrollWidth,titleLength:title.textContent.length,titleTag:title.tagName,copyRight:c.right,titleRight:t.right,titleWidth:t.width,switchLeft:s.left,switchRight:s.right,switchWidth:s.width,switchHeight:s.height,profileRight:box.right,chevronLeft:arrow.left,containsCopy:switcher.contains(copy),containsChevron:switcher.contains(chevron),switchHit:hit?.closest('#workspace-profile-switch')===switcher};
 });
 assert.ok(geometry.titleLength>90,'The active profile fixture exercises a long heading');assert.ok(geometry.scrollWidth<=geometry.width+1,'The complete profile header fits its available width');assert.ok(geometry.titleWidth>0);assert.equal(geometry.titleTag,'SPAN');assert.ok(geometry.titleRight<=geometry.copyRight+1,'Long title text is bounded by its own column');assert.ok(geometry.copyRight<=geometry.chevronLeft+1,'The profile title and its chevron retain separate visible space');assert.ok(geometry.switchRight<=geometry.profileRight+1);assert.ok(geometry.containsCopy&&geometry.containsChevron&&geometry.switchWidth>=32&&geometry.switchHeight>=32&&geometry.switchHit,'The same unobstructed button contains the title and chevron');
 const before=await readState(page),beforeUrl=page.url();
 for(const selector of ['#workspace-profile-title','#workspace-profile-label','#workspace-profile-switch-icon']){
  await interact(page.locator(selector));await page.locator('.modal [data-action="activate-one"]').first().waitFor();assert.equal(await page.locator('.criteria-summary').count(),0,'Every part of the header opens the profile picker');await interact(page.locator('.modal [data-action="close"]').last());await page.locator('.modal').waitFor({state:'detached'});assert.equal(page.url(),beforeUrl);assert.deepEqual((await readState(page)).active,before.active,'Opening the switch preserves the current profile and route');
 }
}
async function discoveryCardPresentation(page,interact,activeKind){
 const search=activeKind==='property',candidate=page.locator('#candidate'),hero=candidate.locator(search?'.discovery-search-cover':'.property-image'),owner=hero.locator('.discovery-owner'),score=hero.locator('button.score.discovery-match-score[data-action="connection-score"]');
 assert.equal(await candidate.getAttribute('class').then(value=>value.includes(search?'discovery-search-card':'discovery-property-card')),true);assert.equal(await owner.count(),1,'The advertiser belongs to the upper-right visual area');assert.equal(await candidate.locator('.owner-first-name').count(),1,'The advertiser is not repeated below the hero');assert.equal(await score.count(),1);assert.equal(await score.getAttribute('data-kind'),search?'search':'property');assert.equal(await score.getAttribute('aria-haspopup'),'dialog');assert.equal(await score.locator('svg').count(),1,'Compatibility has its own information icon');
 const geometry=await candidate.evaluate(card=>{const search=card.classList.contains('discovery-search-card'),hero=card.querySelector(search?'.discovery-search-cover':'.property-image'),owner=card.querySelector('.discovery-owner'),score=card.querySelector('.discovery-match-score'),features=card.querySelector('.property-features'),description=card.querySelector('.seller-description'),title=card.querySelector('h2'),range=document.createRange(),location=card.querySelector('.listing-location-link'),price=card.querySelector('.price'),h=hero.getBoundingClientRect(),o=owner.getBoundingClientRect(),m=score.getBoundingClientRect(),f=features.getBoundingClientRect(),d=description.getBoundingClientRect(),t=title.getBoundingClientRect(),l=location.getBoundingClientRect(),p=price.getBoundingClientRect(),style=getComputedStyle(score);range.selectNodeContents(title);return{width:card.clientWidth,scrollWidth:card.scrollWidth,hero:{left:h.left,right:h.right,top:h.top,bottom:h.bottom},owner:{left:o.left,right:o.right,top:o.top,bottom:o.bottom},score:{left:m.left,right:m.right,top:m.top,bottom:m.bottom,fontSize:parseFloat(style.fontSize),family:style.fontFamily,color:style.color},facts:{bottom:f.bottom,fontSize:parseFloat(getComputedStyle(features).fontSize)},descriptionTop:d.top,title:{top:t.top,bottom:t.bottom,contentBottom:range.getBoundingClientRect().bottom},locationTop:l.top,price:{top:p.top,bottom:p.bottom}};});
 assert.ok(geometry.scrollWidth<=geometry.width+1,'The recommendation remains within every viewport');assert.ok(geometry.owner.right<=geometry.hero.right+1&&geometry.hero.right-geometry.owner.right<=32,'The advertiser is aligned with the right edge of the hero');assert.ok(geometry.owner.top>=geometry.hero.top&&geometry.owner.bottom<=geometry.hero.bottom,'The advertiser stays inside the hero');assert.ok(geometry.score.right<=geometry.owner.left+1||geometry.score.bottom<=geometry.owner.top+1||geometry.owner.bottom<=geometry.score.top+1,'The owner and compatibility targets never overlap');assert.ok(geometry.score.fontSize>=14,'The compatibility percentage is more prominent than the previous small label');assert.ok(geometry.facts.fontSize>=14,'Basic facts use readable text');assert.ok(geometry.facts.bottom<=geometry.descriptionTop+1,'Facts precede the advertisement text');
 const before=await readState(page),criteria=await candidate.locator('.match-comparison').innerHTML(),percentage=Math.round(Number((await score.locator('span').innerText()).match(/[\d,]+/)?.[0].replace(',','.'))),requests=[],recordRequest=request=>{if(new URL(request.url()).pathname.startsWith('/api/'))requests.push(request.url());};
 page.on('request',recordRequest);await interact(score.locator('span').first());const comparison=page.locator('.modal.connection-score-dialog');await comparison.locator('.match-comparison').waitFor();page.off('request',recordRequest);
 assert.equal(await comparison.locator('#connection-score-title').innerText(),search?`Az ingatlanod ${percentage}%-ban felel meg ennek a keresésnek`:`${percentage}% egyezés a keresési feltételeiddel`);assert.equal(await comparison.locator('.match-comparison').innerHTML(),criteria,'Discovery reuses the already loaded fulfilled and unfulfilled criteria');assert.equal(await comparison.locator('#connection-score-title a,.connection-score-summary').count(),0,'The shared criteria popup omits the advertisement title and duplicate score');assert.deepEqual(requests,[],'Opening loaded discovery criteria needs no API request');await interact(comparison.locator('[data-action="close"]').last());await comparison.waitFor({state:'detached'});assert.deepEqual(await readState(page),before,'Inspecting criteria never decides, charges or changes profiles');
 if(search){
  assert.equal(await hero.locator('h2 .listing-title-link').count(),1);assert.equal(await hero.locator('.avatar,.seller-status').count(),0,'The search title replaces the unexplained initial');assert.ok(geometry.price.top>=geometry.title.bottom-1&&geometry.price.bottom<=geometry.hero.bottom+1,'The budget sits below the hero title');assert.ok(geometry.score.fontSize>12&&geometry.score.fontSize<16,'Search metrics stay readable while using less space than the previous 16px badges');assert.deepEqual(await hero.locator('.discovery-search-heading').evaluate(heading=>[getComputedStyle(heading.querySelector('h2')).textAlign,getComputedStyle(heading.querySelector('.price')).textAlign]),['center','center'],'The search title and budget are centered together');
  const focus=hero.locator('button.specialization[data-action="focus-info"]');assert.equal(await focus.count(),1,'The full focus percentage is the explanation button');const presentation=await focus.evaluate(element=>{const box=element.getBoundingClientRect(),style=getComputedStyle(element);return{left:box.left,top:box.top,fontSize:parseFloat(style.fontSize),family:style.fontFamily,color:style.color};});assert.ok(presentation.top>=geometry.score.bottom-1);assert.ok(Math.abs(presentation.left-geometry.score.left)<=1,'Compatibility and focus share one left-aligned stack');assert.equal(presentation.fontSize,geometry.score.fontSize);assert.equal(presentation.family,geometry.score.family);assert.notEqual(presentation.color,geometry.score.color,'The two different percentages have distinct colors');
  await interact(focus.locator('span').first());await page.getByRole('heading',{name:'Mit jelent a fókuszált keresés?',exact:true}).waitFor();assert.ok((await page.locator('.modal').innerText()).includes('A százalék azt mutatja, mennyire szűkítette a kereső a megadott igényeit. A pontosabb helyszín, a szűkebb ár-, méret- és szobatartomány, valamint a több kiválasztott feltétel magasabb értéket eredményez.'));assert.equal(await page.locator('.modal strong').innerText(),'Minél magasabb értéket kapsz, annál nagyobb lehet az előnyöd más ingatlanokkal szemben, amennyiben a tied megfelel a keresési kritériumok zömének.');await interact(page.locator('.modal [data-action="close"]').last());await page.locator('.modal').waitFor({state:'detached'});
 }else{
  assert.equal(await hero.locator('.save-note').count(),0,'The owner replaces the old image information action');if(await page.evaluate(()=>innerWidth<=720))assert.ok(geometry.price.top-geometry.title.contentBottom<=32,'The mobile property price follows the visible title without a large empty gap');assert.ok(geometry.title.top<geometry.locationTop&&geometry.price.top<geometry.locationTop,'The listing title and price precede the location');
 }
}
async function verify(browser,viewport,kind){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});
 await mockMapTiles(context);
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 const page=await context.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',error=>errors.push(error.message));const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await configure(page,kind);
  await activeHeaderGeometry(page,interact);
  await discoveryCardPresentation(page,interact,kind);
  assert.match(await page.locator('#candidate .score').innerText(),/100%/);assert.doesNotMatch(await page.locator('#app').innerText(),/Másik város/);
  const exactExplanation=await page.locator('#candidate .feature-tags').innerText();assert.doesNotMatch(exactExplanation,/Helyszín|Ingatlantípus|Keresés:|Ingatlan:|M Ft|m²/);assert.equal(await page.locator('#candidate .feature-tags [data-criterion="location"],#candidate .feature-tags [data-criterion="type"]').count(),0);await compactCriteria(page,'#candidate .match-passed ul');assert.equal(await page.locator('#candidate .feature-tags [data-criterion="floor"]').count(),1);assert.equal(await page.locator('#candidate [data-criterion="floor"]').innerText(),'Megfelelő emelet');
  assert.match(await page.locator('.keyboard-hint').innerText(),/→\s*Vegyük fel a kapcsolatot!/,'The keyboard hint names the same contact action as the button');
  assert.equal(await page.locator('.decision-headings').count(),0,'The compact dock has no additional title row');assert.equal(await page.locator('.decision-labels>span').first().innerText(),'Nem az igazi');assert.equal(await page.locator('.discovery-decision-dock .card-actions>button').count(),2);assert.equal(await page.locator('.discovery-decision-dock [data-action="details"]').count(),0);
  const contactIcon=page.locator('.card-actions [data-action="like"] svg[data-icon="contact"]');assert.equal(await contactIcon.locator('path[data-part="phone"]').count(),1);assert.equal(await contactIcon.locator('path[data-part="message"]').count(),1,'Interest uses a combined telephone and message icon');
  const place=page.locator('#candidate .listing-location-link'),placePresentation=await place.evaluate(element=>({size:parseFloat(getComputedStyle(element).fontSize),decoration:getComputedStyle(element.querySelector('.listing-location-name')).textDecorationLine}));assert.ok(placePresentation.size>=14,'A clickable location is readable on every viewport');assert.match(placePresentation.decoration,/underline/);assert.match(await place.innerText(),/Térképen/);
  const beforeDetails=await readState(page),candidateTitle=await page.locator('#candidate h2').innerText();
  assert.equal(await page.getByRole('heading',{name:candidateTitle,exact:true}).count(),1,'The clickable recommendation heading keeps the listing title as its accessible name');assert.equal(await page.locator('#candidate h2').getByRole('link',{name:candidateTitle,exact:true}).count(),1);
  const titlePresentation=await page.locator('#candidate h2 .listing-title-link').evaluate(element=>({underline:getComputedStyle(element).textDecorationLine,hovered:element.matches(':hover')}));assert.equal(titlePresentation.hovered,false);assert.match(titlePresentation.underline,/underline/,'A recommendation title visibly looks like a link before hover or selection');
  assert.equal(await page.locator('.page-heading,.explore-grid>.aside').count(),0,'Discovery puts the recommendations directly below the shared header without an own-profile sidebar');
  const layout=await page.locator('.explore-grid').evaluate(grid=>{const main=grid.querySelector('.discovery-main'),tabs=grid.querySelector('.tabs-row'),filter=tabs.querySelector('.filter-button'),tab=tabs.querySelector('.tab'),dock=document.querySelector('.discovery-decision-dock'),g=grid.getBoundingClientRect(),m=main.getBoundingClientRect(),a=tab.getBoundingClientRect(),b=filter.getBoundingClientRect(),d=dock.getBoundingClientRect();return{available:g.width,used:m.width,tabMid:a.y+a.height/2,filterMid:b.y+b.height/2,dockMid:d.x+d.width/2,mainMid:m.x+m.width/2};});
  assert.ok(Math.abs(layout.available-layout.used)<=2,'The recommendation column uses the full discovery grid width');assert.ok(Math.abs(layout.tabMid-layout.filterMid)<=2,'Filters share the tab row');assert.ok(Math.abs(layout.dockMid-layout.mainMid)<=2,'The decision dock remains centered on the wider recommendation column');
  const headerProfile=page.locator('#workspace-profile-title');assert.equal(await headerProfile.getAttribute('data-action'),null);assert.equal(await headerProfile.getAttribute('href'),null);
  await interact(page.locator('.filter-button'));await page.locator('.criteria-summary').waitFor();const overview=await page.locator('.criteria-summary').innerText();assert.equal(await page.locator('.criteria-summary-title a.own-profile-link').count(),1,'The overview retains a real link to the owned listing');await interact(page.locator('.criteria-summary-actions [data-action="close"]'));await page.locator('.modal').waitFor({state:'detached'});
  await interact(page.locator('.filter-button'));await page.locator('.criteria-summary').waitFor();assert.equal(await page.locator('.criteria-summary').innerText(),overview,'The header and Filters open the same current profile overview');await interact(page.locator('.criteria-summary-actions [data-action="close"]'));await page.locator('.modal').waitFor({state:'detached'});
  const titleHref=await page.locator('#candidate h2 .listing-title-link').getAttribute('href');assert.match(titleHref,/^\/(?:ingatlan\/property|kereses\/search)-[a-f0-9]{64}$/);
  await interact(page.locator('#candidate .listing-title-link'));await page.locator('#public-listing').waitFor();
  assert.match(new URL(page.url()).pathname,new RegExp(`^/${kind==='search'?'ingatlan/property':'kereses/search'}-[a-f0-9]{64}$`));assert.equal(new URL(page.url()).hash,'','Public listing navigation uses a clean URL without a fragment');assert.equal(await page.locator('.modal').count(),0,'Details is a separate public listing page');
  const detailContact=page.locator('.public-listing-decision-dock [data-action="public-listing-decision"][data-liked="true"]').first();assert.match(await detailContact.getAttribute('aria-label'),/^Vegyük fel a kapcsolatot!/,'Both free buyer and paid seller detail actions use the contact caption');assert.equal(await detailContact.locator('svg').count(),1,'The detailed recommendation keeps a contact icon alongside its caption');
  assert.equal(await page.locator('.public-listing-active-profile [data-action="public-listing-decision"]').count(),0,'Interest and rejection never appear inside the user’s own active-profile card');assert.equal(await page.locator('.public-listing-decision-dock [data-action="public-listing-decision"]').count(),2);assert.equal(await page.locator('.public-listing-context [data-action="public-listing-decision"]').count(),0);assert.equal(await page.locator('.public-listing-target-response,.public-listing-response-heading,[data-action="public-listing-profile-top"]').count(),0);assert.equal(await page.locator('.public-listing-header [data-action="public-listing-back"]').count(),1);assert.equal(await page.locator('.public-listing-header nav a[href="#discover"]').count(),0,'Only the contextual Back link appears when returning to discovery');assert.doesNotMatch(await page.locator('#public-listing').innerText(),/Erről (?:az ingatlanról|a keresésről) döntesz/);
  await interact(page.locator('[data-action="public-listing-back"]').first());await page.locator('#candidate').waitFor();assert.equal(new URL(page.url()).hash,'#discover');assert.equal(await page.locator('#candidate h2').innerText(),candidateTitle,'Returning from details keeps the same recommendation');
  await interact(page.locator('#candidate h2 .listing-title-link'));await page.locator('#public-listing').waitFor();assert.equal(new URL(page.url()).pathname,titleHref,'The recommendation title opens the same shared detail route as Details');await page.goBack();await page.locator('#candidate').waitFor();assert.equal(await page.locator('#candidate h2').innerText(),candidateTitle);
  const afterDetails=await readState(page);assert.deepEqual(afterDetails.active,beforeDetails.active);assert.deepEqual(afterDetails.decisions,beforeDetails.decisions);assert.equal(afterDetails.credits,beforeDetails.credits,'Viewing details cannot bill or decide about a candidate');
  if(kind==='property'){
   assert.match(await page.locator('#candidate').innerText(),/Szűk tesztkeresés/);assert.match(await page.locator('#candidate .specialization').innerText(),/[\d,]+%-ban fókuszált keresés/);assert.doesNotMatch(await page.locator('#candidate .specialization').innerText(),/\/100/);await sellerCaption(page);await interact(page.locator('#candidate [data-action="focus-info"]'));await page.getByRole('heading',{name:'Mit jelent a fókuszált keresés?',exact:true}).waitFor();assert.match(await page.locator('.modal').innerText(),/feltétel|helyszín|szűk/i);await interact(page.locator('.modal [data-action="close"]').last());await page.locator('.modal').waitFor({state:'detached'});
   await interact(page.locator('.card-actions [data-action="pass"]'));await page.getByRole('heading',{name:'Tág tesztkeresés',exact:true}).waitFor();assert.match(await page.locator('#candidate .score').innerText(),/100%/);
  }
  await interact(page.locator('.card-actions [data-action="pass"]'));await page.getByRole('heading',{name:'Elfogytak a tökéletes egyezések.',exact:true}).waitFor();
  assert.equal(await page.locator('#candidate').count(),0,'No partial card may appear before consent');
  const before=await readState(page);assert.equal(await page.locator('[data-action="approximate-decline"]').count(),0);assert.equal(await page.locator('.approximate-offer button').count(),1);await page.waitForTimeout(120);assert.equal(await page.locator('#candidate').count(),0);assert.deepEqual(await readState(page),before,'Leaving partial matches closed does not consume or bill a candidate');
  const geometry=await page.locator('.approximate-offer').evaluate(element=>({width:element.clientWidth,scrollWidth:element.scrollWidth}));assert.ok(geometry.scrollWidth<=geometry.width+1,'Consent controls must fit on screen');
  await interact(page.locator('[data-action="approximate-accept"]'));await page.locator('#candidate').waitFor();const score=Number((await page.locator('#candidate .score').innerText()).match(/\d+/)?.[0]);assert.ok(score<100);assert.match(await page.locator('.matching-stage').innerText(),/Részleges egyezések/);
  await page.getByRole('heading',{name:kind==='search'?'Részleges tesztotthon':'Részleges tesztkeresés',exact:true}).waitFor();
  assert.ok(await page.locator('#candidate .criterion-different').count()>0);assert.equal(await page.locator('#candidate .match-different h4').innerText(),kind==='property'?'Nem teljesülő feltételek':'Az elképzeléseidtől eltérő paraméterek');assert.ok(await page.locator('#candidate .criterion-passed').count()>0);await compactCriteria(page,'#candidate .match-different ul');if(kind==='property')await sellerCaption(page);
  const explanation=await page.locator('#candidate .feature-tags').innerText(),priceExplanation=await page.locator('#candidate [data-criterion="price"]').innerText();
  assert.equal(await page.locator('#candidate .feature-tags [data-criterion="location"],#candidate .feature-tags [data-criterion="type"]').count(),0);
  assert.doesNotMatch(explanation,/Keresés:|Ingatlan:|Helyszín|Ingatlantípus/);assert.equal(await page.locator('#candidate .feature-tags [data-criterion="floor"]').count(),1);assert.equal(await page.locator('#candidate [data-criterion="floor"]').innerText(),'Nem megfelelő emelet');assert.equal(await page.locator('#candidate [data-criterion="excludeTopFloor"],#candidate [data-criterion="excludeGroundFloorAndBelow"],#candidate [data-criterion="attic"]').count(),0);
  assert.match(priceExplanation,kind==='search'?/88.*M Ft/:/70.*M Ft/);
  assert.doesNotMatch(priceExplanation,/80.*M Ft/,'An unmet criterion must not repeat the active entity value');
  const fulfilled=await page.locator('#candidate .match-passed').innerText();
  assert.match(fulfilled,/Megfelelő alapterület/);assert.doesNotMatch(fulfilled,/50|85|60|m²|\d+\s*szoba/,'Fulfilled conditions use concise labels without numeric comparison details');
  assert.equal(await page.locator('[data-action="approximate-decline"]').count(),0);assert.ok(await page.locator('#candidate .owner-first-name').count()>0);
  const partialHref=await page.locator('#candidate .listing-title-link').getAttribute('href');
  await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:'Elfogytak a tökéletes egyezések.',exact:true}).waitFor();assert.equal(await page.locator('#candidate').count(),0,'Consent does not survive a new browser session view');
  await interact(page.locator('[data-action="approximate-accept"]'));await page.locator('#candidate').waitFor();
  if(kind==='search'){
   await interact(page.locator('.filter-button'));await page.locator('.criteria-summary').waitFor();await interact(page.locator('.criteria-summary-actions [data-action="edit-criteria"]'));await page.locator('#entity-form').waitFor();await (await editorField(page,'#f-maxPrice',interact)).fill('81');await editorSave(page,interact);
   await page.getByRole('heading',{name:'Elfogytak a tökéletes egyezések.',exact:true}).waitFor();assert.equal(await page.locator('#candidate').count(),0,'Editing criteria resets consent');
   // Keep the real zero-score regression, but discovery now hides every
   // below20 result instead of offering an empty partial-consent action.
   const zeroScore=await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js');const {evaluateMatch}=await import('/matching.js');const raw=JSON.parse(localStorage.getItem(STORAGE_KEY));const search=raw.searches.find(item=>item.id===raw.active.id),property=raw.properties.find(item=>item.id==='p2');Object.assign(search,{maxPrice:1,minArea:1000000,maxArea:null,minRooms:1000,maxRooms:null,floors:[],conditions:['Átlagos'],buildings:['Tégla']});Object.assign(property,{condition:'Jó',building:'Tégla',hideStreet:true,hideHouseNumber:true,street:'PRIVATE ZERO STREET',houseNumber:'PRIVATE ZERO HOUSE'});localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));return evaluateMatch(property,search).score;});
   assert.equal(zeroScore,0,'The display regression must receive a real zero score from the matching algorithm');
   await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:'Nincs több ajánlás egyelőre.',exact:true}).waitFor();assert.equal(await page.locator('#candidate').count(),0,'Real zero-percent results stay out of discovery');assert.equal(await page.locator('[data-action="approximate-accept"]').count(),0,'Below20 candidates must not trigger a phantom partial offer');
   // The static browser harness proxies clean document entries to the .NET
   // server. Re-enter through the supported SPA route to restore this demo's
   // edited local state without depending on an unrelated API process.
   await page.goto(origin+'/#listing/property/'+partialHref.split('/').at(-1),{waitUntil:'domcontentloaded'});await page.locator('.public-listing-match-score').waitFor();
   assert.match(await page.locator('.public-listing-match-score').innerText(),/^0%/);
   const relevance=page.locator('.public-listing-relevance');assert.equal(await relevance.locator('.criterion-different[data-criterion="price"],.criterion-different[data-criterion="rooms"],.criterion-different[data-criterion="area"]').count(),3,'A real zero score still explains each known failed requirement');
   assert.equal(await relevance.locator('.criterion-passed[data-criterion="condition"],.criterion-passed[data-criterion="building"]').count(),2,'Zero-percent details retain fulfilled criteria too');
   assert.doesNotMatch(await page.locator('#public-listing').innerText(),/PRIVATE ZERO STREET|PRIVATE ZERO HOUSE/,'The comparison cannot expose hidden address input');
   const beforeIncompatible=await readState(page);
   const decisionsBeforeIncompatible=await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js');return JSON.parse(localStorage.getItem(STORAGE_KEY)).decisions;});
   await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js');const raw=JSON.parse(localStorage.getItem(STORAGE_KEY));Object.assign(raw.searches.find(item=>item.id===raw.active.id),{type:'Ház',maxPrice:80,minArea:50,minRooms:2});localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));});
   await page.reload({waitUntil:'domcontentloaded'});await page.locator('.public-listing-relevance [data-criterion="type"]').waitFor();
   assert.match(await page.locator('.public-listing-match-score').innerText(),/^0%/);assert.match(await page.locator('.public-listing-relevance [data-criterion="type"]').innerText(),/Lakás/,'An excluded type is visible as the counterpart’s real type');
   assert.equal(await page.locator('.public-listing-relevance .criterion-passed[data-criterion="area"]').count(),1);
   assert.equal(await page.locator('.public-listing-decision-dock [data-action="public-listing-decision"]').count(),0,'Explanations do not make a hard-incompatible pair actionable');
   const afterIncompatible=await readState(page),decisionsAfterIncompatible=await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js');return JSON.parse(localStorage.getItem(STORAGE_KEY)).decisions;});
   assert.deepEqual(afterIncompatible.active,beforeIncompatible.active);assert.deepEqual(decisionsAfterIncompatible,decisionsBeforeIncompatible,'Viewing the incompatible advertisement cannot create or alter a persisted decision');assert.equal(afterIncompatible.credits,beforeIncompatible.credits);
  }else{
   await interact(page.locator('[data-action="activate"]').first());await interact(page.locator('.modal [data-action="activate-one"][data-kind="search"][data-id="own-s1"]'));
   // The global switcher preserves discovery while activation refreshes its
   // feed, so an existing partial card is not proof that the new role is ready.
   await page.locator('.modal').waitFor({state:'detached'});
   await page.waitForFunction(async()=>{const {active}=(await import('/model.js')).model.getState();return active.kind==='search'&&active.id==='own-s1';});
   await page.locator('#candidate').getByRole('heading',{name:'Tökéletes tesztotthon',exact:true}).waitFor();assert.match(await page.locator('#candidate .score').innerText(),/100%/);
   await interact(page.locator('.card-actions [data-action="pass"]'));await page.getByRole('heading',{name:'Elfogytak a tökéletes egyezések.',exact:true}).waitFor();assert.equal(await page.locator('#candidate').count(),0,'Switching roles resets consent');
  }
  assert.deepEqual(errors,[]);console.log(`Matching ${kind} ${viewport.name}: exact-first discovery, single explicit opt-in, concise fulfilled criteria and counterpart-only mismatch values, first names, partial percentages, scoped consent and specialization passed.`);
 }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`matching-${kind}-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}
 finally{await context.close();}
}
/** One price can be perfect for the buyer and partial for the seller without exposing the private cap. */
async function verifyPublicBudget(browser,viewport){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});await mockMapTiles(context);
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 const page=await context.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',error=>errors.push(error.message));const interact=locator=>viewport.touch?locator.tap():locator.click();
 async function configureBudget(kind){
  await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();
  await page.evaluate(async kind=>{
   const {createModel,STORAGE_KEY}=await import('/model.js');let raw;const seed=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}});seed.activate('search','own-s1');
   const sourceProperty=raw.properties.find(value=>value.id==='p1'),sourceSearch=raw.searches.find(value=>value.id==='own-s1');
   const property={...sourceProperty,locationId:'city:Debrecen',city:'Debrecen',district:'',type:'Lakás',price:75,area:60,rooms:2,wholeRooms:2,halfRooms:0};
   const search={...sourceSearch,locationIds:['city:Debrecen'],city:'Debrecen',districts:[],type:'Lakás',minPrice:null,maxPrice:80,publicMaxPrice:70,minArea:40,maxArea:null,minRooms:1,maxRooms:null,conditions:[],buildings:[],constructionAges:[],views:[],floors:[],heatingTypes:[],ceilingHeight:'',balcony:false,elevator:false,excludeTopFloor:false,excludeGroundFloorAndBelow:false,airConditioning:false,privateGarden:false,atticPreference:'',minEnergyRating:''};
   raw.properties=[{...property,id:'own-p1',ownerId:'me',title:'Saját árteszt ingatlan'},{...property,id:'budget-property',ownerId:'u1',title:'A kereső valódi keretébe férő otthon'}];
   raw.searches=[{...search,id:'own-s1',ownerId:'me',title:'Saját árteszt keresés'},{...search,id:'budget-search',ownerId:'u1',title:'Publikus kerettel keresünk otthont'}];
   raw.decisions=[];raw.matches=[];raw.reports=[];raw.propertyImpressions=[];raw.feedbackInvitations=[];raw.feedbackPackages=[];raw.notifications=[];raw.credits=100;raw.active={kind,id:kind==='search'?'own-s1':'own-p1'};
   localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
  },kind);
  await page.reload({waitUntil:'domcontentloaded'});
 }
 try{
  await configureBudget('search');await page.locator('#candidate').waitFor();assert.match(await page.locator('#candidate .score').innerText(),/100%/,'The buyer uses the private maximum of 80 for a 75-million property');
  assert.equal(await page.locator('.approximate-offer').count(),0);
  await interact(page.locator('.filter-button'));await page.locator('.criteria-summary').waitFor();assert.match(await page.locator('[data-summary-field="maxPrice"]').innerText(),/80/);assert.match(await page.locator('[data-summary-field="publicMaxPrice"]').innerText(),/70/,'The owner sees both independent budgets in their criteria summary');
  await interact(page.locator('.criteria-summary-actions [data-action="close"]'));await interact(page.locator('.card-actions [data-action="like"]'));await page.waitForFunction(async()=>(await import('/model.js')).model.getState().decisions.length===1);assert.equal((await readState(page)).decisions[0].liked,true,'An exact buyer-side like needs no approximate consent');
  await configureBudget('property');await page.getByRole('heading',{name:'Elfogytak a tökéletes egyezések.',exact:true}).waitFor();assert.equal(await page.locator('#candidate').count(),0,'The seller cannot see the same 75-million property as exact against a public maximum of 70');
  await interact(page.locator('[data-action="approximate-accept"]'));await page.locator('#candidate').waitFor();
  const score=Number((await page.locator('#candidate .score').innerText()).match(/\d+/)?.[0]);assert.ok(score<100);assert.match(await page.locator('#candidate .price').innerText(),/70/);assert.doesNotMatch(await page.locator('#candidate').innerText(),/80\s*M\s*Ft|80\s*millió/,'The seller card cannot reveal the private budget');
  assert.match(await page.locator('#candidate [data-criterion="price"]').innerText(),/70/);assert.doesNotMatch(JSON.stringify(await page.evaluate(async()=>(await import('/model.js')).model.feed({includeApproximate:true}))),/"maxPrice":80|"publicMaxPrice":80|"privateMaxPrice"/,'Even the seller feed object contains only the public cap');
  // This isolated budget fixture intentionally has no public catalogue row.
  // An unavailable detail must still navigate safely and let browser Back
  // restore the consented partial card without billing or exposing its cap.
  const beforeDetails=await readState(page);
  await interact(page.locator('#candidate .listing-title-link'));await page.locator('.public-listing-error').waitFor();assert.match(new URL(page.url()).pathname,/^\/kereses\/search-[a-f0-9]{64}$/);assert.equal(await page.locator('.modal').count(),0);assert.doesNotMatch(await page.locator('.public-listing-error').innerText(),/80\s*M\s*Ft/);
  await page.goBack();await page.locator('#candidate').waitFor();assert.equal(new URL(page.url()).hash,'#discover');assert.match(await page.locator('.matching-stage').innerText(),/Részleges egyezések/);assert.match(await page.locator('#candidate .price').innerText(),/70/);
  const afterDetails=await readState(page);assert.deepEqual(afterDetails.active,beforeDetails.active);assert.deepEqual(afterDetails.decisions,beforeDetails.decisions);assert.equal(afterDetails.credits,beforeDetails.credits);
  await interact(page.locator('.card-actions [data-action="like"]'));await page.waitForFunction(async()=>(await import('/model.js')).model.getState().decisions.length===1);const final=await readState(page);assert.equal(final.credits,98);assert.equal(final.decisions[0].liked,true);assert.doesNotMatch(JSON.stringify(final.decisions[0].search),/"maxPrice":80|"publicMaxPrice":80|"privateMaxPrice"/,'Saved seller history keeps the same price privacy');await page.waitForFunction(message=>document.getElementById('toast')?.textContent===message,'Elküldtük érdeklődésedet! Most a másik félen a sor, hogy felvegyétek a kapcsolatot.').catch(async error=>{
   const diagnostics=await page.evaluate(()=>({path:location.pathname,hash:location.hash,toast:{text:document.getElementById('toast')?.textContent,className:document.getElementById('toast')?.className},modalTitles:[...document.querySelectorAll('.modal h2')].map(element=>element.textContent),feedbackOpen:!!document.querySelector('.feedback-question,.feedback-prompt'),notificationPopupOpen:!!document.querySelector('.notification-popup-panel'),workspaceStatus:document.querySelector('.workspace-refresh-status')?.textContent,candidates:document.querySelectorAll('#candidate').length})).catch(()=>({pageUnavailable:true}));
   throw new Error('The exact interest confirmation did not appear: '+JSON.stringify({...diagnostics,pageErrors:errors}),{cause:error});
  });
  assert.deepEqual(errors,[]);console.log(`Public budget ${viewport.name}: buyer-private exactness, seller-public partial consent, private owner summary, hidden foreign cap and ordinary billing passed.`);
 }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`public-budget-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}finally{await context.close();}
}
const browser=await chromium.launch({headless:true});
try{for(const viewport of viewports){for(const kind of ['search','property'])await verify(browser,viewport,kind);await verifyPublicBudget(browser,viewport);}}finally{await browser.close();}
