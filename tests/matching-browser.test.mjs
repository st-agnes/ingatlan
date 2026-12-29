/** Real-browser automatic exact-first discovery and specialization in the shared demo model. */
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
function scorePalette(score){return score===100?{name:'green',accent:'rgb(69, 106, 81)',readable:'rgb(69, 106, 81)'}:score>=90?{name:'blue',accent:'rgb(23, 108, 145)',readable:'rgb(23, 108, 145)'}:score>=80?{name:'purple',accent:'rgb(117, 67, 167)',readable:'rgb(117, 67, 167)'}:score>=70?{name:'yellow',accent:'rgb(242, 201, 76)',readable:'rgb(128, 99, 0)'}:score>=50?{name:'orange',accent:'rgb(169, 76, 20)',readable:'rgb(169, 76, 20)'}:{name:'red',accent:'rgb(183, 53, 67)',readable:'rgb(183, 53, 67)'};}
async function scoreColor(element,score,{heading=false}={}){const expected=scorePalette(score),actual=await element.evaluate(element=>({classes:element.className,background:getComputedStyle(element).backgroundColor,color:getComputedStyle(element).color}));if(heading){assert.doesNotMatch(actual.classes,/\bmatch-score(?:-|\b)/,'Comparison headings are independent of compatibility colors');const channels=actual.color.match(/\d+/g).slice(0,3).map(Number);assert.ok(Math.max(...channels)<90&&Math.max(...channels)-Math.min(...channels)<40,'Explanation headings use ordinary dark text');return;}assert.match(actual.classes,new RegExp('\\bmatch-score-'+expected.name+'\\b'),'Compatibility uses the globally defined score band');assert.equal(actual.background,expected.accent,'The score band has the same color on each surface');}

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
  const distantAddress={...baseProperty.addressDetails,street:'Böszörményi út',streetId:'street:aae22ff8e2d0fa698c0291dc',houseNumber:'12',postalCode:'4027',latitude:distantPoint.latitude,longitude:distantPoint.longitude};
  // Keep catalogue identities so Details opens a genuine public demo page;
  // the ranking-specific parameters below remain private to this browser test.
  raw.properties=raw.properties.filter(item=>item.ownerId==='me');raw.properties.push(property('p1','Tökéletes tesztotthon',70),property('p2','Részleges tesztotthon',88,{rooms:1,wholeRooms:1,halfRooms:0,floor:3}),property('p3','Másik város',5,{locationId:'city:Debrecen',city:'Debrecen',district:'',neighborhood:'Sestakert',neighborhoodIds:[...distantPoint.membershipIds],streetId:distantAddress.streetId,addressDetails:distantAddress}));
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
async function interestNotice(page,name){
 const notice=page.locator('#discovery-interest-feedback');await notice.waitFor();
 // Geometry is checked after the entrance animation settles; its initial
 // translate/scale intentionally does not represent the final stacked layout.
 await page.waitForFunction(()=>{const element=document.getElementById('discovery-interest-feedback');if(!element)return false;const style=getComputedStyle(element),matrix=new DOMMatrixReadOnly(style.transform);return Number(style.opacity)>=.99&&Math.abs(matrix.m41)<.1&&Math.abs(matrix.m42)<.1&&Math.abs(matrix.m11-1)<.001&&Math.abs(matrix.m22-1)<.001;});
 assert.equal((await notice.innerText()).replace(/\s+/gu,' ').trim(),`Elküldtük a kapcsolatfelvételi kérelmedet ${name} számára. Most rajta a sor, hogy reagáljon.`);
 assert.equal(await notice.getAttribute('role'),'status','A successful ordinary interest is announced without moving focus');
 const placement=await notice.evaluate(element=>{const box=element.getBoundingClientRect(),style=getComputedStyle(element);return{bodyChild:element.parentElement===document.body,position:style.position,top:box.top,right:box.right,width:box.width,viewportWidth:innerWidth,viewportHeight:innerHeight,fontSize:parseFloat(style.fontSize),zIndex:Number(style.zIndex)};});
 const credit=await page.locator('#workspace-credit-feedback').count()?await page.locator('#workspace-credit-feedback').boundingBox():null;if(credit)assert.ok(placement.top>=credit.y+credit.height+4,'The credit debit and request receipt remain separately visible');
 assert.equal(placement.bodyChild,true,'The independent receipt survives replacement of the recommendation and header');assert.equal(placement.position,'fixed');assert.ok(placement.top>=0&&placement.top<placement.viewportHeight/3,'The confirmation floats near the top of the viewport');assert.ok(placement.right<=placement.viewportWidth+1&&placement.viewportWidth-placement.right<=32,'The confirmation aligns with the right edge');assert.ok(placement.width<=placement.viewportWidth&&placement.fontSize>=14&&placement.zIndex>0,'The prominent notice fits its viewport');
 assert.equal(await page.locator('#toast.show').count(),0,'Discovery never duplicates its successful interest in the old bottom toast');
 return notice;
}
async function compactCriteria(page,selector){
 const layout=await page.locator(selector).evaluate(element=>{const rows=[...element.querySelectorAll('li')];return{width:element.clientWidth,scrollWidth:element.scrollWidth,items:rows.map(row=>{const box=row.getBoundingClientRect();return{x:box.x,y:box.y,width:box.width};})};});
 assert.ok(layout.scrollWidth<=layout.width+1,'Criteria must fit without horizontal scrolling');
 assert.ok(layout.items.length>=2,'The fixture must provide multiple criteria');
 assert.ok(layout.items.some((item,index)=>layout.items.slice(index+1).some(next=>Math.abs(item.y-next.y)<2)),
  'Short criteria must share a line rather than force one row per criterion');
}
async function sellerCaption(page){
 const button=await page.locator('.card-actions [data-action="like"]').boundingBox(),label=page.locator('.decision-like-caption'),pending=await label.evaluate(element=>element.closest('.decision-dock').classList.contains('has-incoming-request')),expected=pending?'Elfogadom, vegyük fel a kapcsolatot!':'Vegyük fel a kapcsolatot!';
 assert.equal(await label.evaluate(element=>{const copy=element.querySelector('.decision-caption-text').cloneNode(true);copy.querySelector('.decision-credit-cost')?.remove();return copy.textContent.replace(/\s+/g,' ').trim();}),expected);
 assert.equal(await page.locator('.card-actions [data-action="like"]').getAttribute('aria-label'),expected+', 2 kredit');assert.equal(await page.locator('.card-actions [data-action="like"] svg[data-icon="contact"]').count(),1,'The positive decision uses a contact icon instead of a heart');
 const main=await label.locator('.decision-caption-text').boundingBox(),coin=label.locator('.decision-credit-cost');assert.equal(await coin.getAttribute('aria-label'),'2 kredit');assert.equal(await coin.locator('text').textContent(),'2');assert.equal(await label.locator('small').count(),0,'The paid action has no extra credit row');
 assert.ok(button&&main);assert.ok(await coin.evaluate(coin=>{const caption=coin.closest('.decision-caption-text'),text=[...caption.childNodes].filter(node=>node.nodeType===Node.TEXT_NODE&&node.textContent.trim()).at(-1),range=document.createRange();range.selectNodeContents(text);const line=[...range.getClientRects()].at(-1),box=coin.getBoundingClientRect();return coin.parentElement===caption&&box.top<line.bottom&&box.bottom>line.top&&box.left>=line.right-1;}),'The dynamic cost coin stays inline after the final action-caption line');
 assert.ok(Math.abs(main.x+main.width/2-button.x-button.width/2)<=2,'Seller caption stays centered below the contact icon');
}
async function activeHeaderGeometry(page,interact){
 const geometry=await page.locator('#workspace-active-profile').evaluate(profile=>{
  const copy=profile.querySelector('.workspace-profile-copy'),title=profile.querySelector('#workspace-profile-title'),summary=profile.querySelector('#workspace-profile-summary'),switcher=profile.querySelector('#workspace-profile-switch'),chevron=profile.querySelector('#workspace-profile-switch-icon'),box=profile.getBoundingClientRect(),c=copy.getBoundingClientRect(),t=title.getBoundingClientRect(),s=switcher.getBoundingClientRect(),arrow=chevron.getBoundingClientRect(),hit=document.elementFromPoint(t.x+Math.min(t.width/2,20),t.y+t.height/2);
  return{width:profile.clientWidth,scrollWidth:profile.scrollWidth,titleLength:title.textContent.length,titleTag:title.tagName,copyRight:c.right,titleRight:t.right,titleWidth:t.width,switchLeft:s.left,switchRight:s.right,switchWidth:s.width,switchHeight:s.height,profileRight:box.right,chevronLeft:arrow.left,containsCopy:switcher.contains(copy),containsChevron:switcher.contains(chevron),summaryHit:hit?.closest('#workspace-profile-summary')===summary,arrowSize:parseFloat(getComputedStyle(chevron.querySelector('svg')).width)};
 });
 assert.ok(geometry.titleLength>90);assert.ok(geometry.scrollWidth<=geometry.width+1);assert.ok(geometry.titleWidth>0);assert.equal(geometry.titleTag,'SPAN');assert.ok(geometry.titleRight<=geometry.copyRight+1);assert.ok(geometry.copyRight<=geometry.switchLeft+1,'The title cannot overlap the separate selector');assert.ok(geometry.switchRight<=geometry.profileRight+1);assert.equal(geometry.containsCopy,false);assert.ok(geometry.containsChevron&&geometry.switchWidth>=44&&geometry.switchHeight>=44&&geometry.summaryHit);assert.ok(geometry.arrowSize>=22,'The selector chevron is visibly larger');
 const before=await readState(page),beforeUrl=page.url();
 for(const selector of ['#workspace-profile-title','#workspace-profile-label']){
  await interact(page.locator(selector));await page.locator('.criteria-summary').waitFor();assert.equal(await page.locator('.modal [data-action="activate-one"]').count(),0);await interact(page.locator('.modal [data-action="close"]').last());await page.locator('.modal').waitFor({state:'detached'});
 }
 await interact(page.locator('#workspace-profile-switch-icon'));await page.locator('.modal [data-action="activate-one"]').first().waitFor();assert.equal(await page.locator('.criteria-summary').count(),0);await interact(page.locator('.modal [data-action="close"]').last());await page.locator('.modal').waitFor({state:'detached'});
 assert.equal(page.url(),beforeUrl);assert.deepEqual((await readState(page)).active,before.active);
}

async function stackedPercentage(badge,valueSelector,labelSelector,{focus=false}={}){
 assert.equal(await badge.locator('svg').count(),0,'The whole percentage is the explanation target without an information icon');
 const layout=await badge.evaluate((element,{valueSelector,labelSelector})=>{const value=element.querySelector(valueSelector),label=element.querySelector(labelSelector),box=element.getBoundingClientRect(),v=value.getBoundingClientRect(),l=label.getBoundingClientRect();return{width:box.width,height:box.height,valueSize:parseFloat(getComputedStyle(value).fontSize),labelSize:parseFloat(getComputedStyle(label).fontSize),valueBottom:v.bottom,labelTop:l.top,valueCenter:v.left+v.width/2,labelCenter:l.left+l.width/2,mobile:innerWidth<=720};},{valueSelector,labelSelector});
 assert.ok(layout.valueSize>=20&&layout.valueSize>layout.labelSize,'The percentage is visibly larger than its caption');assert.ok(layout.labelTop>=layout.valueBottom-1,'The caption is stacked below its percentage');assert.ok(Math.abs(layout.valueCenter-layout.labelCenter)<=1,'The value and caption are centered together');assert.ok(layout.width>=(layout.mobile?72:96)&&layout.width<=(layout.mobile?84:104)&&layout.height>=(layout.mobile?48:60),'Mobile percentages use a smaller usable badge than desktop and tablet');
 if(focus)assert.match(await badge.locator(labelSelector).innerText(),/fókuszált keresés/);else assert.equal(await badge.locator(labelSelector).innerText(),'egyezés');
}
async function discoveryCardPresentation(page,interact,activeKind){
 const search=activeKind==='property',candidate=page.locator('#candidate'),hero=candidate.locator(search?'.discovery-search-cover':'.property-image'),owner=hero.locator('.discovery-owner'),score=hero.locator('button.score.discovery-match-score[data-action="connection-score"]');
 assert.equal(await candidate.getAttribute('class').then(value=>value.includes(search?'discovery-search-card':'discovery-property-card')),true);assert.equal(await owner.count(),1,'The advertiser belongs to the upper-right visual area');assert.equal(await candidate.locator('.owner-first-name').count(),1,'The advertiser is not repeated below the hero');assert.equal(await score.count(),1);assert.equal(await score.getAttribute('data-kind'),search?'search':'property');assert.equal(await score.getAttribute('aria-haspopup'),'dialog');assert.equal(await score.locator('svg').count(),0,'The whole percentage opens criteria without an information icon');assert.equal(await score.locator('.match-score-value').count(),1);assert.equal(await score.locator('.match-score-label').innerText(),'egyezés');
 const geometry=await candidate.evaluate(card=>{const search=card.classList.contains('discovery-search-card'),hero=card.querySelector(search?'.discovery-search-cover':'.property-image'),owner=card.querySelector('.discovery-owner'),score=card.querySelector('.discovery-match-score'),features=card.querySelector('.property-features'),description=card.querySelector('.seller-description'),title=card.querySelector('h2'),range=document.createRange(),location=card.querySelector('.listing-location-link'),price=card.querySelector('.price'),h=hero.getBoundingClientRect(),o=owner.getBoundingClientRect(),m=score.getBoundingClientRect(),f=features.getBoundingClientRect(),d=description.getBoundingClientRect(),t=title.getBoundingClientRect(),l=location.getBoundingClientRect(),p=price.getBoundingClientRect(),style=getComputedStyle(score);range.selectNodeContents(title);return{width:card.clientWidth,scrollWidth:card.scrollWidth,hero:{left:h.left,right:h.right,top:h.top,bottom:h.bottom},owner:{left:o.left,right:o.right,top:o.top,bottom:o.bottom},score:{left:m.left,right:m.right,top:m.top,bottom:m.bottom,fontSize:parseFloat(style.fontSize),family:style.fontFamily,color:style.color},facts:{bottom:f.bottom,fontSize:parseFloat(getComputedStyle(features).fontSize)},descriptionTop:d.top,title:{top:t.top,bottom:t.bottom,contentBottom:range.getBoundingClientRect().bottom},locationTop:l.top,price:{top:p.top,bottom:p.bottom}};});
 assert.ok(geometry.scrollWidth<=geometry.width+1,'The recommendation remains within every viewport');assert.ok(geometry.owner.right<=geometry.hero.right+1&&geometry.hero.right-geometry.owner.right<=32,'The advertiser is aligned with the right edge of the hero');assert.ok(geometry.owner.top>=geometry.hero.top&&geometry.owner.bottom<=geometry.hero.bottom,'The advertiser stays inside the hero');assert.ok(geometry.score.right<=geometry.owner.left+1||geometry.score.bottom<=geometry.owner.top+1||geometry.owner.bottom<=geometry.score.top+1,'The owner and compatibility targets never overlap');await stackedPercentage(score,'.match-score-value','.match-score-label');assert.ok(geometry.facts.fontSize>=14,'Basic facts use readable text');assert.ok(geometry.facts.bottom<=geometry.descriptionTop+1,'Facts precede the advertisement text');
 const before=await readState(page),criteria=await candidate.locator('.match-comparison').innerHTML(),percentage=Math.round(Number((await score.locator('span').innerText()).match(/[\d,]+/)?.[0].replace(',','.'))),requests=[],recordRequest=request=>{if(new URL(request.url()).pathname.startsWith('/api/'))requests.push(request.url());};
 page.on('request',recordRequest);await interact(score.locator('span').first());const comparison=page.locator('.modal.connection-score-dialog');await comparison.locator('.match-comparison').waitFor();page.off('request',recordRequest);
 await scoreColor(score,percentage);await scoreColor(comparison.locator('#connection-score-title'),percentage,{heading:true});
 assert.equal(await comparison.locator('#connection-score-title').innerText(),search?(percentage===100?'Az ingatlanod 100%-ban megfelel ennek a keresésnek.':`Az ingatlanod ${percentage}%-ban felel meg ennek a keresésnek`):`${percentage}% egyezés a keresési feltételeiddel`);assert.equal(await comparison.locator('.match-comparison').innerHTML(),criteria,'Discovery reuses the already loaded fulfilled and unfulfilled criteria');assert.equal(await comparison.locator('#connection-score-title a,.connection-score-summary').count(),0,'The shared criteria popup omits the advertisement title and duplicate score');const criteriaSize=await comparison.locator('.match-criterion').first().evaluate(element=>({body:parseFloat(getComputedStyle(element).fontSize),label:parseFloat(getComputedStyle(element.querySelector('strong')).fontSize)}));assert.ok(criteriaSize.body>=13&&criteriaSize.label>=13,'Criteria in the match popup use readable text without changing its heading');assert.deepEqual(requests,[],'Opening loaded discovery criteria needs no API request');await interact(comparison.locator('[data-action="close"]').last());await comparison.waitFor({state:'detached'});assert.deepEqual(await readState(page),before,'Inspecting criteria never decides, charges or changes profiles');
 if(search){
  const titleLayout=await hero.evaluate(element=>{const header=element.querySelector('.discovery-hero-top').getBoundingClientRect(),heading=element.querySelector('.discovery-search-heading').getBoundingClientRect();return{columns:getComputedStyle(element.querySelector('.discovery-hero-top')).gridTemplateColumns.split(/\s+/).length,headingTop:heading.top,headerBottom:header.bottom};});assert.equal(titleLayout.columns,2,'Discovery uses its original score/owner header row');assert.ok(titleLayout.headingTop>=titleLayout.headerBottom,'The search title and budget remain below the label row');
  assert.equal(await hero.locator('h2 .listing-title-link').count(),1);assert.equal(await hero.locator('.avatar,.seller-status').count(),0,'The search title replaces the unexplained initial');assert.ok(geometry.price.top>=geometry.title.bottom-1&&geometry.price.bottom<=geometry.hero.bottom+1,'The budget sits below the hero title');assert.deepEqual(await hero.locator('.discovery-search-heading').evaluate(heading=>[getComputedStyle(heading.querySelector('h2')).textAlign,getComputedStyle(heading.querySelector('.price')).textAlign]),['center','center'],'The search title and budget are centered together');
  const focus=hero.locator('button.specialization[data-action="focus-info"]');assert.equal(await focus.count(),1,'The full focus percentage is the explanation button');await stackedPercentage(focus,'.focus-score-value','.focus-score-label',{focus:true});const presentation=await focus.evaluate(element=>{const box=element.getBoundingClientRect(),style=getComputedStyle(element);return{left:box.left,right:box.right,top:box.top,bottom:box.bottom,family:style.fontFamily,color:style.color};});assert.ok(presentation.top>=geometry.score.bottom-1&&Math.abs(presentation.left-geometry.score.left)<=1,'Search focus stays beneath compatibility on desktop, tablet and mobile');assert.equal(presentation.family,geometry.score.family);assert.notEqual(presentation.color,geometry.score.color,'The two different percentages have distinct colors');
  await interact(focus.locator('span').first());await page.getByRole('heading',{name:'Mit jelent a fókuszált keresés?',exact:true}).waitFor();assert.ok((await page.locator('.modal').innerText()).includes('A százalék azt mutatja, mennyire szűkítette a kereső a megadott igényeit. A pontosabb helyszín, a szűkebb ár-, méret- és szobatartomány, valamint a több kiválasztott feltétel magasabb értéket eredményez.'));assert.equal(await page.locator('.modal strong').innerText(),'Minél magasabb értéket kapsz, annál nagyobb lehet az előnyöd más ingatlanokkal szemben, amennyiben a tied megfelel a keresési kritériumok zömének.');await interact(page.locator('.modal [data-action="close"]').last());await page.locator('.modal').waitFor({state:'detached'});
 }else{
  assert.equal(await hero.locator('.save-note').count(),0,'The owner replaces the old image information action');if(await page.evaluate(()=>innerWidth<=720))assert.ok(geometry.price.top-geometry.title.contentBottom<=32,'The mobile property price follows the visible title without a large empty gap');assert.ok(geometry.title.top<geometry.locationTop&&geometry.price.top<geometry.locationTop,'The listing title and price precede the location');
 }
}
async function emptyDiscoveryTileGeometry(page,initialRaw,kind){
 await page.evaluate(async initialRaw=>{
  const {createModel,STORAGE_KEY}=await import('/model.js');let raw=JSON.parse(initialRaw);raw.feedbackPackages=[];raw.feedbackInvitations=[];
  const fixture=createModel({getItem:()=>JSON.stringify(raw),setItem:(_key,value)=>{raw=JSON.parse(value);}});
  for(let count=0;count<50;count++){const item=fixture.feed()[0];if(!item)break;fixture.decide(item,false);}
  localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
 },initialRaw);
 await page.goto(origin+'/?discovery-empty-fixture='+encodeURIComponent(kind)+'#discover',{waitUntil:'domcontentloaded'});await page.locator('.discovery-review-button').waitFor();
 const heading=await page.locator('.discovery-empty-state h2').innerText();assert.ok(heading.startsWith('Egyelőre '));assert.ok(!heading.toLowerCase().endsWith('egyelőre'));
 const tiles=await page.locator('.discovery-empty-actions>button').evaluateAll(elements=>elements.map(element=>{const box=element.getBoundingClientRect(),icon=element.querySelector('svg').getBoundingClientRect(),label=element.querySelector('span').getBoundingClientRect();return{action:element.dataset.action,x:box.x,y:box.y,width:box.width,height:box.height,iconBottom:icon.bottom,labelTop:label.top,scrollWidth:element.scrollWidth,clientWidth:element.clientWidth};}));
 assert.deepEqual(tiles.map(tile=>tile.action),['discovery-share','discovery-alert-toggle','review-rejected'],'Exhausted discovery offers sharing first, notifications second and rejected review third');assert.ok(Math.abs(tiles[0].y-tiles[1].y)<=1,'Sharing and notifications stay beside each other');
 for(const tile of tiles){assert.ok(Math.abs(tile.width-tile.height)<=3,'Each action is square');assert.ok(tile.iconBottom<=tile.labelTop,'The icon sits above its caption');assert.ok(tile.scrollWidth<=tile.clientWidth+1,'The complete caption fits the tile');}
 assert.ok(tiles[0].x+tiles[0].width<=tiles[1].x,'The options do not overlap');
 const bounds=await page.locator('.discovery-empty-actions').evaluate(element=>{const box=element.getBoundingClientRect();return{left:box.left,right:box.right,center:box.x+box.width/2,width:innerWidth,clientWidth:element.clientWidth,scrollWidth:element.scrollWidth};});
 assert.ok(bounds.left>=0&&bounds.right<=bounds.width+1&&bounds.scrollWidth<=bounds.clientWidth+1,'All exhausted options fit without horizontal overflow');assert.ok(tiles[2].y>=Math.max(tiles[0].y+tiles[0].height,tiles[1].y+tiles[1].height),'The review tile wraps below the first row');assert.ok(Math.abs(tiles[2].x+tiles[2].width/2-bounds.center)<=1,'The wrapped review tile is centered');
 assert.match(await page.locator('.discovery-review-button path').getAttribute('d'),/^M23 4v6h-6M1 20v-6h6/,'Review uses a circular refresh icon');
 // Initial empty discovery retains the two permanent sharing/notification
 // actions; only rejected review is optional. Check their resulting row too.
 await page.locator('.discovery-review-button').evaluate(element=>element.remove());
 const permanent=await page.locator('.discovery-empty-actions').evaluate(element=>{const outer=element.getBoundingClientRect(),tiles=[...element.querySelectorAll(':scope>button')].map(button=>{const box=button.getBoundingClientRect(),icon=button.querySelector('svg').getBoundingClientRect(),text=button.querySelector('span').getBoundingClientRect();return{action:button.dataset.action,left:box.left,right:box.right,top:box.top,width:box.width,height:box.height,iconBottom:icon.bottom,textTop:text.top,clientWidth:button.clientWidth,scrollWidth:button.scrollWidth};});return{outerCenter:outer.x+outer.width/2,tiles};});
 assert.deepEqual(permanent.tiles.map(tile=>tile.action),['discovery-share','discovery-alert-toggle']);assert.ok(Math.abs(permanent.tiles[0].top-permanent.tiles[1].top)<=1&&permanent.tiles[0].right<=permanent.tiles[1].left,'Without rejected review the permanent actions still share a nonoverlapping row');assert.ok(Math.abs((permanent.tiles[0].left+permanent.tiles[1].right)/2-permanent.outerCenter)<=1,'The two permanent actions stay centered together');for(const tile of permanent.tiles){assert.ok(Math.abs(tile.width-tile.height)<=3);assert.ok(tile.iconBottom<=tile.textTop);assert.ok(tile.scrollWidth<=tile.clientWidth+1);}
}
async function verify(browser,viewport,kind){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});
 await mockMapTiles(context);
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 const page=await context.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',error=>errors.push(error.message));const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await configure(page,kind);const initialMatchingRaw=await page.evaluate(async()=>localStorage.getItem((await import('/model.js')).STORAGE_KEY));
  await activeHeaderGeometry(page,interact);
  await discoveryCardPresentation(page,interact,kind);
  assert.match(await page.locator('#candidate .score').innerText(),/100%/);assert.doesNotMatch(await page.locator('#app').innerText(),/Másik város/);
  const exactExplanation=await page.locator('#candidate .feature-tags').innerText();assert.doesNotMatch(exactExplanation,/Helyszín|Ingatlantípus|Keresés:|Ingatlan:|M Ft|m²/);assert.equal(await page.locator('#candidate .feature-tags [data-criterion="location"],#candidate .feature-tags [data-criterion="type"]').count(),0);await compactCriteria(page,'#candidate .match-passed ul');assert.equal(await page.locator('#candidate .feature-tags [data-criterion="floor"]').count(),1);assert.equal(await page.locator('#candidate [data-criterion="floor"]').innerText(),'Megfelelő emelet');
  assert.match(await page.locator('.keyboard-hint').innerText(),/→\s*Vegyük fel a kapcsolatot!/,'The keyboard hint names the same contact action as the button');
  assert.equal(await page.locator('.decision-headings').count(),0,'The compact dock has no additional title row');assert.equal((await page.locator('.decision-labels>span').first().innerText()).replace(/\s+/g,' ').trim(),'Nem az igazi, lássuk a következőt!');assert.equal(await page.locator('.discovery-decision-dock .card-actions>button').count(),2);assert.equal(await page.locator('.discovery-decision-dock [data-action="details"]').count(),0);
  const contactIcon=page.locator('.card-actions [data-action="like"] svg[data-icon="contact"]');assert.equal(await contactIcon.locator('path[data-part="phone"]').count(),1);assert.equal(await contactIcon.locator('path[data-part="message"]').count(),1,'Interest uses a combined telephone and message icon');
  const place=page.locator('#candidate .listing-location-link'),placePresentation=await place.evaluate(element=>({size:parseFloat(getComputedStyle(element).fontSize),decoration:getComputedStyle(element.querySelector('.listing-location-name')).textDecorationLine}));assert.ok(placePresentation.size>=14,'A clickable location is readable on every viewport');assert.match(placePresentation.decoration,/underline/);assert.match(await place.innerText(),/Térképen/);
  const beforeDetails=await readState(page),candidateTitle=await page.locator('#candidate h2').innerText();
  assert.equal(await page.getByRole('heading',{name:candidateTitle,exact:true}).count(),1,'The clickable recommendation heading keeps the listing title as its accessible name');assert.equal(await page.locator('#candidate h2').getByRole('link',{name:candidateTitle,exact:true}).count(),1);
  const titlePresentation=await page.locator('#candidate h2 .listing-title-link').evaluate(element=>({underline:getComputedStyle(element).textDecorationLine,hovered:element.matches(':hover')}));assert.equal(titlePresentation.hovered,false);assert.match(titlePresentation.underline,/underline/,'A recommendation title visibly looks like a link before hover or selection');
  assert.equal(await page.locator('.page-heading,.explore-grid>.aside').count(),0,'Discovery puts the recommendations directly below the shared header without an own-profile sidebar');
  const layout=await page.locator('.explore-grid').evaluate(grid=>{const main=grid.querySelector('.discovery-main'),dock=document.querySelector('.discovery-decision-dock'),g=grid.getBoundingClientRect(),m=main.getBoundingClientRect(),d=dock.getBoundingClientRect();return{available:g.width,used:m.width,dockMid:d.x+d.width/2,mainMid:m.x+m.width/2};});
  assert.ok(Math.abs(layout.available-layout.used)<=2,'The recommendation column uses the full discovery grid width');assert.equal(await page.locator('.discovery-toolbar,.filter-button').count(),0,'Discovery omits the former filters toolbar and its divider');assert.ok(Math.abs(layout.dockMid-layout.mainMid)<=2,'The decision dock remains centered on the wider recommendation column');
  const headerProfile=page.locator('#workspace-profile-title');assert.equal(await headerProfile.getAttribute('data-action'),null);assert.equal(await headerProfile.getAttribute('href'),null);
  await interact(page.locator('#workspace-profile-summary'));await page.locator('.criteria-summary').waitFor();const overview=await page.locator('.criteria-summary').innerText();assert.equal(await page.locator('.criteria-summary-title a.own-profile-link').count(),1,'The overview retains a real link to the owned listing');await interact(page.locator('.criteria-summary-actions [data-action="close"]'));await page.locator('.modal').waitFor({state:'detached'});
  await interact(page.locator('#workspace-profile-summary'));await page.locator('.criteria-summary').waitFor();assert.equal(await page.locator('.criteria-summary').innerText(),overview,'The header repeatedly opens the same current profile overview');await interact(page.locator('.criteria-summary-actions [data-action="close"]'));await page.locator('.modal').waitFor({state:'detached'});
  const titleHref=await page.locator('#candidate h2 .listing-title-link').getAttribute('href');assert.match(titleHref,/^\/(?:ingatlan\/property|kereses\/search)-[a-f0-9]{64}$/);
  await interact(page.locator('#candidate .listing-title-link'));await page.locator('#public-listing').waitFor();
  assert.match(new URL(page.url()).pathname,new RegExp(`^/${kind==='search'?'ingatlan/property':'kereses/search'}-[a-f0-9]{64}$`));assert.equal(new URL(page.url()).hash,'','Public listing navigation uses a clean URL without a fragment');assert.equal(await page.locator('.modal').count(),0,'Details is a separate public listing page');
  const detailContact=page.locator('.public-listing-decision-dock [data-action="public-listing-decision"][data-liked="true"]').first();assert.match(await detailContact.getAttribute('aria-label'),/^Vegyük fel a kapcsolatot!/,'Both free buyer and paid seller detail actions use the contact caption');assert.equal(await detailContact.locator('svg').count(),1,'The detailed recommendation keeps a contact icon alongside its caption');
  assert.equal(await page.locator('.public-listing-active-profile [data-action="public-listing-decision"]').count(),0,'Interest and rejection never appear inside the user’s own active-profile card');assert.equal(await page.locator('.public-listing-decision-dock [data-action="public-listing-decision"]').count(),2);assert.equal(await page.locator('.public-listing-context [data-action="public-listing-decision"]').count(),0);assert.equal(await page.locator('.public-listing-target-response,.public-listing-response-heading,[data-action="public-listing-profile-top"]').count(),0);assert.equal(await page.locator('.public-listing-header [data-action="public-listing-back"]').count(),1);assert.equal(await page.locator('.public-listing-header nav a[href="#discover"]').count(),0,'Only the contextual Back link appears when returning to discovery');assert.equal(await page.locator('.public-listing-header .landing-session-avatar').count(),0,'The original detail header has no added account avatar');assert.doesNotMatch(await page.locator('#public-listing').innerText(),/Erről (?:az ingatlanról|a keresésről) döntesz/);
  await interact(page.locator('[data-action="public-listing-back"]').first());await page.locator('#candidate').waitFor();assert.equal(new URL(page.url()).hash,'#discover');assert.equal(await page.locator('#candidate h2').innerText(),candidateTitle,'Returning from details keeps the same recommendation');
  await interact(page.locator('#candidate h2 .listing-title-link'));await page.locator('#public-listing').waitFor();assert.equal(new URL(page.url()).pathname,titleHref,'The recommendation title opens the same shared detail route as Details');await page.goBack();await page.locator('#candidate').waitFor();assert.equal(await page.locator('#candidate h2').innerText(),candidateTitle);
  const afterDetails=await readState(page);assert.deepEqual(afterDetails.active,beforeDetails.active);assert.deepEqual(afterDetails.decisions,beforeDetails.decisions);assert.equal(afterDetails.credits,beforeDetails.credits,'Viewing details cannot bill or decide about a candidate');
  if(kind==='property'){
   assert.match(await page.locator('#candidate').innerText(),/Szűk tesztkeresés/);assert.match(await page.locator('#candidate .specialization').innerText(),/[\d,]+%\s*fókuszált keresés/);assert.doesNotMatch(await page.locator('#candidate .specialization').innerText(),/\/100/);await sellerCaption(page);await interact(page.locator('#candidate [data-action="focus-info"]'));await page.getByRole('heading',{name:'Mit jelent a fókuszált keresés?',exact:true}).waitFor();assert.match(await page.locator('.modal').innerText(),/feltétel|helyszín|szűk/i);await interact(page.locator('.modal [data-action="close"]').last());await page.locator('.modal').waitFor({state:'detached'});
   await interact(page.locator('.card-actions [data-action="pass"]'));await page.getByRole('heading',{name:'Tág tesztkeresés',exact:true}).waitFor();assert.match(await page.locator('#candidate .score').innerText(),/100%/);
  }
  const beforePartial=await readState(page);
  await interact(page.locator('.card-actions [data-action="pass"]'));await page.getByRole('heading',{name:kind==='search'?'Részleges tesztotthon':'Részleges tesztkeresés',exact:true}).waitFor();
  assert.equal(await page.locator('.approximate-offer,[data-action="approximate-accept"],[data-action="approximate-decline"]').count(),0,'Partial discovery starts automatically after the last exact decision');
  const afterPartial=await readState(page);assert.equal(afterPartial.decisions.length,beforePartial.decisions.length+1,'Automatic continuation records only the deliberate exact-card decision');assert.equal(afterPartial.credits,beforePartial.credits,'Loading the partial stage never charges a credit');
  const score=Number((await page.locator('#candidate .score').innerText()).match(/\d+/)?.[0]);assert.ok(score>=20&&score<100);await scoreColor(page.locator('#candidate .score'),score);assert.equal(await page.locator('.matching-stage').count(),0,'Partial discovery uses the same content without a yellow warning');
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
  await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:kind==='search'?'Részleges tesztotthon':'Részleges tesztkeresés',exact:true}).waitFor();assert.equal(await page.locator('.approximate-offer,[data-action="approximate-accept"]').count(),0,'Reloading continues directly with the eligible partial stage');
  if(kind==='search'){
   await interact(page.locator('#workspace-profile-summary'));await page.locator('.criteria-summary').waitFor();await interact(page.locator('.criteria-summary-actions [data-action="edit-criteria"]'));await page.locator('#entity-form').waitFor();await (await editorField(page,'#f-maxPrice',interact)).fill('81');await editorSave(page,interact);
   await page.getByRole('heading',{name:'Részleges tesztotthon',exact:true}).waitFor();assert.equal(await page.locator('.approximate-offer,[data-action="approximate-accept"]').count(),0,'Edited criteria refresh partial matches without another consent step');
   // Keep the real zero-score regression, but discovery now hides every
   // below20 result instead of displaying an irrelevant partial card.
   const zeroScore=await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js');const {evaluateMatch}=await import('/matching.js');const raw=JSON.parse(localStorage.getItem(STORAGE_KEY));const search=raw.searches.find(item=>item.id===raw.active.id),property=raw.properties.find(item=>item.id==='p2');Object.assign(search,{maxPrice:1,minArea:1000000,maxArea:null,minRooms:1000,maxRooms:null,floors:[],conditions:['Átlagos'],buildings:['Tégla']});Object.assign(property,{condition:'Jó',building:'Tégla',hideStreet:true,hideHouseNumber:true,street:'PRIVATE ZERO STREET',houseNumber:'PRIVATE ZERO HOUSE'});localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));return evaluateMatch(property,search).score;});
   assert.equal(zeroScore,0,'The display regression must receive a real zero score from the matching algorithm');
   await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:'Egyelőre minden, a keresésed alapján szóba jöhető ingatlant végignéztél',exact:true}).waitFor();assert.equal(await page.locator('#candidate').count(),0,'Real zero-percent results stay out of discovery');assert.equal(await page.locator('[data-action="approximate-accept"]').count(),0,'Below20 candidates must not trigger a phantom partial offer');
   // The static browser harness proxies clean document entries to the .NET
   // server. Re-enter through the supported SPA route to restore this demo's
   // edited local state without depending on an unrelated API process.
   await page.goto(origin+'/#listing/property/'+partialHref.split('/').at(-1),{waitUntil:'domcontentloaded'});await page.locator('.public-listing-match-score').waitFor();
   assert.match(await page.locator('.public-listing-match-score').innerText(),/^0%/);await scoreColor(page.locator('.public-listing-match-score'),0);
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
   await interact(page.locator('.card-actions [data-action="pass"]'));await page.getByRole('heading',{name:'Részleges tesztotthon',exact:true}).waitFor();assert.equal(await page.locator('.approximate-offer').count(),0,'The new role automatically continues after its own exact stage');
  }
  await emptyDiscoveryTileGeometry(page,initialMatchingRaw,kind);
  assert.deepEqual(errors,[]);console.log(`Matching ${kind} ${viewport.name}: automatic exact-first discovery, concise fulfilled criteria and counterpart-only mismatch values, first names, partial percentages, refreshed profile criteria and specialization passed.`);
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
  await interact(page.locator('#workspace-profile-summary'));await page.locator('.criteria-summary').waitFor();assert.match(await page.locator('[data-summary-field="maxPrice"]').innerText(),/80/);assert.match(await page.locator('[data-summary-field="publicMaxPrice"]').innerText(),/70/,'The owner sees both independent budgets in their criteria summary');
  await interact(page.locator('.criteria-summary-actions [data-action="close"]'));await interact(page.locator('.card-actions [data-action="like"]'));await page.waitForFunction(async()=>(await import('/model.js')).model.getState().decisions.length===1);assert.equal((await readState(page)).decisions[0].liked,true,'An exact buyer-side like needs no approximate consent');
  await configureBudget('property');await page.locator('#candidate').waitFor();assert.equal(await page.locator('.matching-stage').count(),0,'Seller partial discovery has no redundant warning');assert.equal(await page.locator('.approximate-offer').count(),0);
  const score=Number((await page.locator('#candidate .score').innerText()).match(/\d+/)?.[0]);assert.ok(score<100);await scoreColor(page.locator('#candidate .score'),score);assert.match(await page.locator('#candidate .price').innerText(),/70/);assert.doesNotMatch(await page.locator('#candidate').innerText(),/80\s*M\s*Ft|80\s*millió/,'The seller card cannot reveal the private budget');
  assert.match(await page.locator('#candidate [data-criterion="price"]').innerText(),/70/);assert.doesNotMatch(JSON.stringify(await page.evaluate(async()=>(await import('/model.js')).model.feed({includeApproximate:true}))),/"maxPrice":80|"publicMaxPrice":80|"privateMaxPrice"/,'Even the seller feed object contains only the public cap');
  // This isolated budget fixture intentionally has no public catalogue row.
  // An unavailable detail must still navigate safely and let browser Back
  // restore the automatic partial card without billing or exposing its cap.
  const beforeDetails=await readState(page);
  await interact(page.locator('#candidate .listing-title-link'));await page.locator('.public-listing-error').waitFor();assert.match(new URL(page.url()).pathname,/^\/kereses\/search-[a-f0-9]{64}$/);assert.equal(await page.locator('.modal').count(),0);assert.doesNotMatch(await page.locator('.public-listing-error').innerText(),/80\s*M\s*Ft/);
  await page.goBack();await page.locator('#candidate').waitFor();assert.equal(new URL(page.url()).hash,'#discover');assert.equal(await page.locator('.matching-stage').count(),0,'Partial discovery uses the same content without a yellow warning');assert.match(await page.locator('#candidate .price').innerText(),/70/);
  const afterDetails=await readState(page);assert.deepEqual(afterDetails.active,beforeDetails.active);assert.deepEqual(afterDetails.decisions,beforeDetails.decisions);assert.equal(afterDetails.credits,beforeDetails.credits);
  await interact(page.locator('.card-actions [data-action="like"]'));await page.waitForFunction(async()=>(await import('/model.js')).model.getState().decisions.length===1);const final=await readState(page);assert.equal(final.credits,98);assert.equal(final.decisions[0].liked,true);assert.doesNotMatch(JSON.stringify(final.decisions[0].search),/"maxPrice":80|"publicMaxPrice":80|"privateMaxPrice"/,'Saved seller history keeps the same price privacy');await interestNotice(page,'Péter');
  assert.deepEqual(errors,[]);console.log(`Public budget ${viewport.name}: buyer-private exactness, seller-public automatic partial discovery, private owner summary, hidden foreign cap and ordinary billing passed.`);
 }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`public-budget-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}finally{await context.close();}
}
/** Ordinary decisions advance the buffered card in place and acknowledge its public recipient. */

async function startDecisionMotionSample(page){
 await page.evaluate(()=>{
  const old=document.getElementById('candidate'),sample={old,out:[],incoming:[],incomingY:[],started:performance.now()};window.decisionMotion=sample;
  const frame=()=>{
   const candidate=document.getElementById('candidate');
   if(old?.isConnected){const matrix=new DOMMatrixReadOnly(getComputedStyle(old).transform);sample.out.push(matrix.m41);}
   if(candidate&&candidate!==old){const matrix=new DOMMatrixReadOnly(getComputedStyle(candidate).transform);sample.incoming.push(Math.hypot(matrix.m11,matrix.m12));sample.incomingY.push(matrix.m42);}
   if(window.decisionMotion===sample&&performance.now()-sample.started<3000)requestAnimationFrame(frame);
  };requestAnimationFrame(frame);
 });
}
async function touchDrag(page,selector,dx,dy=0,{cancel=false}={}){
 const target=page.locator(selector).first();
 await target.evaluate(element=>element.scrollIntoView({block:'center',inline:'center',behavior:'instant'}));
 const start=await target.evaluate((element,dx)=>{
  const rects=[...element.getClientRects()].map(r=>({left:Math.max(8,r.left,dx<0?8-dx:8),right:Math.min(innerWidth-8,r.right,dx>0?innerWidth-8-dx:innerWidth-8),top:Math.max(90,r.top),bottom:Math.min(innerHeight-190,r.bottom)})).filter(r=>r.right>r.left&&r.bottom>r.top).sort((a,b)=>(b.right-b.left)*(b.bottom-b.top)-(a.right-a.left)*(a.bottom-a.top));
  for(const r of rects){const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2,hit=document.elementFromPoint(x,y);if(hit===element||element.contains(hit))return{x,y};}
  throw new Error('No visible swipe target fragment is reachable: '+element.tagName+'.'+element.className);
 },dx);
 await startDecisionMotionSample(page);
 const initialScroll=await page.evaluate(()=>scrollY);
 const cdp=await page.context().newCDPSession(page),point=(x,y)=>({id:0,x,y,radiusX:4,radiusY:4,force:1});
 try{
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point(start.x,start.y)]});
  for(let step=1;step<=8;step++){
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point(start.x+dx*step/8,start.y+dy*step/8)]});await page.waitForTimeout(16);
   if(step===4&&Math.abs(dx)>=80&&Math.abs(dx)>Math.abs(dy)*2){const movement=await page.locator('#candidate').evaluate(element=>new DOMMatrixReadOnly(getComputedStyle(element).transform).m41);assert.ok(Math.sign(movement)===Math.sign(dx)&&Math.abs(movement)>=Math.abs(dx)/3,'The card follows the finger before release, including immediately after an arrival');}
  }
  await cdp.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]});
 }finally{await cdp.detach();}
 return initialScroll;
}
async function verifyDecisionFeedback(browser){
 const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,reducedMotion:'no-preference'});await mockMapTiles(context);
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 const page=await context.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
 try{
  for(const kind of ['search','property']){
   await page.emulateMedia({reducedMotion:'no-preference'});await configure(page,kind);
   await page.evaluate(async()=>{
    const {STORAGE_KEY}=await import('/model.js'),raw=JSON.parse(localStorage.getItem(STORAGE_KEY)),property=raw.properties.find(item=>item.id==='p1'),search=raw.searches.find(item=>item.id==='s1');
    const description='Világos, kényelmes otthont szeretnénk, csendes környezetben, jó közlekedéssel. '.repeat(22),copies=seed=>Array.from({length:16},(_,index)=>({...seed,id:'feedback-'+seed.id+'-'+index,ownerId:'u1',title:'Azonos hosszúságú teszthirdetés '+(index+1),description}));
    raw.properties=[...raw.properties.filter(item=>item.ownerId==='me'),...copies(property)];raw.searches=[...raw.searches.filter(item=>item.ownerId==='me'),...copies(search)];
    Object.assign(raw.users.find(user=>user.id==='u1'),{firstName:'Éva',lastName:'Titkosvezetéknév'});raw.decisions=[];raw.matches=[];raw.feedbackPackages=[];raw.feedbackInvitations=[];raw.propertyImpressions=[];
    localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
   });
   await page.reload({waitUntil:'domcontentloaded'});await page.locator('#candidate').waitFor();assert.equal(await page.locator('#candidate .owner-first-name').innerText(),'Éva');
   await page.evaluate(async()=>{
    const {model}=await import('/model.js');window.decisionFeedbackReads={};window.discoveryWrites=0;
    for(const key of ['getState','recommendations','pendingFeedback']){const method=model[key];if(typeof method==='function')model[key]=function(...args){window.decisionFeedbackReads[key]=(window.decisionFeedbackReads[key]||0)+1;return method.apply(this,args);};}
    const decide=model.decide;model.decide=function(...args){window.discoveryWrites++;return decide.apply(this,args);};
   });
   const descriptionSelector='#candidate .seller-description';
   async function advance(action,{reduced=false,selector=null}={}){
    if(!selector)await page.evaluate(()=>window.scrollTo(0,250));
    const before=await page.evaluate(()=>({scrollY,title:document.querySelector('#candidate h2')?.textContent,writes:window.discoveryWrites}));
    if(selector)await touchDrag(page,selector,action==='like'?140:-140);
    else{await startDecisionMotionSample(page);await page.locator('.card-actions [data-action="'+action+'"]').tap();}
    const scrollBeforeSwap=selector?await page.evaluate(()=>scrollY):before.scrollY;
    await page.waitForFunction(title=>document.querySelector('#candidate h2')?.textContent!==title,before.title).catch(async error=>{
     const diagnostics=await page.evaluate(()=>({hash:location.hash,writes:window.discoveryWrites,scrollY,title:document.querySelector('#candidate h2')?.textContent,dialog:document.querySelector('.modal h2')?.textContent,cardClass:document.getElementById('candidate')?.className,transform:document.getElementById('candidate')?.style.transform}));
     throw new Error('Discovery did not advance: '+JSON.stringify({kind,action,reduced,selector,before,diagnostics}),{cause:error});
    });
    await page.waitForFunction(()=>window.decisionMotion.incoming.some(scale=>scale>=.999));
    const sample=await page.evaluate(()=>({out:window.decisionMotion.out,incoming:window.decisionMotion.incoming,incomingY:window.decisionMotion.incomingY,scrollY,writes:window.discoveryWrites,hash:location.hash,galleries:document.querySelectorAll('.property-photo-lightbox[open]').length}));
    assert.equal(sample.writes,before.writes+1,'Each gesture or button commits exactly once');
    assert.equal(sample.hash,'#discover');assert.equal(sample.galleries,0,'A dragged photo cannot also open its gallery');
    assert.ok(Math.abs(sample.scrollY-scrollBeforeSwap)<=3,'Replacement preserves the current reading position');
    if(reduced){if(!selector)assert.ok(sample.out.every(x=>Math.abs(x)<1));assert.ok(sample.incoming.every(scale=>Math.abs(scale-1)<.001));assert.ok(sample.incomingY.every(y=>Math.abs(y)<1));}
    else{
     assert.ok(sample.out.some(x=>action==='like'?x>40:x< -40),'The outgoing card visibly leaves in the decision direction');
     assert.ok(sample.incomingY.some(y=>y>60),'The replacement visibly comes up from below');
    }
   }
   await advance('pass');assert.equal(await page.locator('#discovery-interest-feedback').count(),0,'Passing has no text confirmation');
   await advance('like');const notice=await interestNotice(page,'Éva');assert.doesNotMatch(await notice.innerText(),/Titkosvezetéknév/);
   const style=await notice.evaluate(element=>({color:getComputedStyle(element).color,background:getComputedStyle(element).backgroundColor,checkColor:getComputedStyle(element.querySelector('svg')).color,pointerEvents:getComputedStyle(element).pointerEvents,duration:getComputedStyle(element).animationDuration}));
   assert.equal(style.background,'rgb(223, 120, 85)','The confirmation uses the contact action orange');assert.equal(style.color,'rgb(255, 255, 255)','Confirmation text stays white');const checkChannels=style.checkColor.match(/\d+/g).map(Number);assert.ok(checkChannels[1]>checkChannels[0]&&checkChannels[1]>checkChannels[2],'The success check is green');assert.equal(style.pointerEvents,'auto','The receipt accepts its own touch dismissal while the next card remains interactive');assert.equal(style.duration,'5s');
   const beforeDismiss=await page.evaluate(()=>window.discoveryWrites);
   await touchDrag(page,'#discovery-interest-feedback',20);assert.equal(await page.locator('#discovery-interest-feedback').count(),1,'A short touch jitter does not dismiss the receipt');
   await touchDrag(page,'#discovery-interest-feedback',5,-80,{cancel:true});assert.equal(await page.locator('#discovery-interest-feedback').count(),1,'A vertical/canceled touch keeps the receipt');
   await touchDrag(page,'#discovery-interest-feedback',70);await page.locator('#discovery-interest-feedback').waitFor({state:'detached'});
   assert.equal(await page.evaluate(()=>window.discoveryWrites),beforeDismiss,'Dismissing a receipt never answers the next card');
   await advance('like');const replacementNotice=await interestNotice(page,'Éva');
   await replacementNotice.evaluate(element=>window.firstDiscoveryReceipt=element);
   await advance('like',{selector:descriptionSelector});
   assert.equal(await page.evaluate(()=>window.firstDiscoveryReceipt.isConnected),false,'A new decision replaces the still-visible receipt');
   assert.equal(await page.locator('#discovery-interest-feedback').count(),1);await interestNotice(page,'Éva');
   await advance('pass',{selector:'#candidate .listing-title-link'});assert.equal(await page.locator('#discovery-interest-feedback').count(),0,'Passing retires the previous interest confirmation');
   if(kind==='search'){
    await advance('like',{selector:'#candidate .property-photo-tile img'});
    const writes=await page.evaluate(()=>window.discoveryWrites);
    await touchDrag(page,'#candidate .property-photo-tile img',30);
    assert.equal(await page.evaluate(()=>window.discoveryWrites),writes,'A short drag does not decide');
    await page.locator('#candidate .property-photo-tile').first().tap();await page.locator('.property-photo-lightbox[open]').waitFor();
    await page.locator('.property-photo-lightbox-close').tap();assert.equal(await page.evaluate(()=>window.discoveryWrites),writes,'A normal photo tap retains its gallery behavior');
   }
   const beforeCancel=await page.evaluate(()=>window.discoveryWrites);
   await touchDrag(page,descriptionSelector,110,0,{cancel:true});
   assert.equal(await page.evaluate(()=>window.discoveryWrites),beforeCancel);assert.equal(await page.locator('#candidate').evaluate(element=>element.style.transform),'','A canceled drag restores the card');
   const beforeScroll=await touchDrag(page,descriptionSelector,5,-170,{cancel:true});
   await page.waitForFunction(before=>scrollY>before+20,beforeScroll);
   await page.evaluate(()=>window.discoveryScrollRest={y:scrollY,frames:0});
   await page.waitForFunction(()=>{const rest=window.discoveryScrollRest;rest.frames=Math.abs(rest.y-scrollY)<.5?rest.frames+1:0;rest.y=scrollY;return rest.frames>=3;});
   assert.equal(await page.evaluate(()=>window.discoveryWrites),beforeCancel,'A vertical scroll never becomes a decision');
   await page.emulateMedia({reducedMotion:'reduce'});await advance('pass',{reduced:true});await advance('like',{reduced:true,selector:descriptionSelector});
   assert.deepEqual(await page.evaluate(()=>window.decisionFeedbackReads),{},'Buffered swaps and confirmation do not reload account/feed/feedback');
   const final=await readState(page),likes=final.decisions.filter(decision=>decision.liked).length;
   assert.equal(final.decisions.length,await page.evaluate(()=>window.discoveryWrites));assert.equal(final.credits,100-(kind==='property'?likes*2:0),'Each interest charges only its normal authoritative cost');
   assert.equal(await page.locator('.match-celebrate').count(),0);
   await page.locator('[data-page="messages"]').first().evaluate(element=>element.click());await page.locator('#discovery-interest-feedback').waitFor({state:'detached'});
   assert.equal(new URL(page.url()).hash,'#messages');
  }
  assert.deepEqual(errors,[]);console.log('Discovery gestures: native touch on photos/text/links, finite directional exits, upward replacements, touch-dismissible orange receipts, cancellation, scroll, reduced motion and exactly-once billing passed.');
 }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,'decision-feedback-mobile-failure.png'),fullPage:true}).catch(()=>{});throw error;}finally{await context.close();}
}
const browser=await chromium.launch({headless:true});
try{for(const viewport of viewports){for(const kind of ['search','property'])await verify(browser,viewport,kind);await verifyPublicBudget(browser,viewport);}await verifyDecisionFeedback(browser);}finally{await browser.close();}
