/** Physical pointer/touch coverage for shared scores, request details and outgoing navigation. */
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mockMapTiles} from './map-browser-network.mjs';
const modulePath=process.env.PLAYWRIGHT_MODULE;
const {chromium}=await import(modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href);
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const viewports=[{name:'desktop',width:1280,height:900,touch:false},{name:'tablet',width:800,height:1100,touch:true},{name:'mobile',width:390,height:844,touch:true}];
const raw=page=>page.evaluate(async()=>JSON.parse(localStorage.getItem((await import('/model.js')).STORAGE_KEY)));
async function close(page,interact){await interact(page.locator('.modal [data-action="close"]').last());await page.locator('.modal').waitFor({state:'detached'});}
async function configure(page,kind){
 await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();
 const fixture=await page.evaluate(async kind=>{
  const {createModel,STORAGE_KEY}=await import('/model.js');let saved;const seed=createModel({getItem:()=>null,setItem:(_key,value)=>saved=value});seed.activate('search','own-s1');const data=JSON.parse(saved);
  data.decisions=[];data.matches=[];data.notifications=[];data.reports=[];data.credits=100;for(const user of data.users)user.accountType='private';
  const criteria={type:'Lakás',locationIds:['district:Budapest:13'],city:'Budapest',districts:['XIII.'],minPrice:null,maxPrice:120,publicMaxPrice:null,minArea:20,maxArea:null,minRooms:1,maxRooms:null,conditions:[],buildings:[],constructionAges:[],views:[],floors:[],heatingTypes:[],ceilingHeight:'',balcony:false,elevator:false,excludeTopFloor:false,excludeGroundFloorAndBelow:false,airConditioning:false,privateGarden:false,atticPreference:'',minEnergyRating:''};
  for(const item of data.searches)Object.assign(item,criteria);
  for(const item of data.properties)Object.assign(item,{type:'Lakás',locationId:'district:Budapest:13',city:'Budapest',district:'XIII.',price:70,area:65,rooms:3,wholeRooms:3,halfRooms:0});
  const sentAt=new Date(Date.now()-2*3600000).toISOString(),decision=(id,actorKind,propertyId,searchId)=>({id,actorKind,actorId:actorKind==='property'?propertyId:searchId,actorUserId:actorKind==='property'?data.properties.find(p=>p.id===propertyId).ownerId:data.searches.find(s=>s.id===searchId).ownerId,propertyId,searchId,liked:true,createdAt:sentAt,charged:0});
  data.active={kind,id:kind==='property'?'own-p1':'own-s1'};
  data.decisions=kind==='search'?[decision('request-for-search','property','p1','own-s1'),decision('sent-from-search','search','p2','own-s1'),decision('inactive-incoming','property','p4','own-s2')]:[decision('request-for-property','search','own-p1','s1'),decision('sent-from-property','property','own-p1','s2')];
  localStorage.setItem(STORAGE_KEY,JSON.stringify(data));return{sentAt,incomingId:kind==='search'?'p1':'s1',outgoingId:kind==='search'?'p2':'s2',otherKind:kind==='search'?'property':'search'};
 },kind);
 await page.reload({waitUntil:'domcontentloaded'});await page.locator('#candidate .incoming-interest-badge').waitFor();return fixture;
}
async function scoreContract(score){
 assert.equal(await score.locator('svg').count(),0,'The shared compatibility badge has no information icon');assert.equal(await score.locator('.match-score-label').innerText(),'egyezés');
 const style=await score.evaluate(element=>{const value=element.querySelector('.match-score-value'),label=element.querySelector('.match-score-label'),v=value.getBoundingClientRect(),l=label.getBoundingClientRect();return{valueSize:parseFloat(getComputedStyle(value).fontSize),labelSize:parseFloat(getComputedStyle(label).fontSize),valueBottom:v.bottom,labelTop:l.top};});
 assert.ok(style.valueSize>style.labelSize,'The percentage is larger than its caption');assert.ok(style.labelTop>=style.valueBottom-1,'The caption is below the percentage');
}
async function popupContract(page,fixture){
 const popup=page.locator('#incoming-request-dialog');await popup.waitFor();assert.equal(await popup.locator('.incoming-request-chip').count(),3);
 assert.match(await popup.locator('#incoming-request-sender').innerText(),/Péter/);
 const expected=await page.evaluate(sentAt=>{const format=value=>new Intl.DateTimeFormat('hu-HU',{year:'numeric',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZoneName:'short'}).format(new Date(value));return[format(sentAt),format(new Date(Date.parse(sentAt)+14*86400000).toISOString())];},fixture.sentAt);
 assert.equal(await popup.locator('#incoming-request-sent-at>span').innerText(),expected[0]);assert.equal(await popup.locator('#incoming-request-expires-at>span').innerText(),expected[1]);
 assert.equal(await popup.locator('[data-action="incoming-request-pass"]').getAttribute('aria-label'),'Köszönöm, nem');assert.match(await popup.locator('[data-action="incoming-request-accept"]').getAttribute('aria-label'),/^Elfogadom(?:, 2 kredit)?$/);
 await page.waitForFunction(()=>!document.querySelector('#incoming-request-dialog [data-action="incoming-request-accept"]')?.disabled);
 const size=await popup.evaluate(element=>({width:element.clientWidth,scrollWidth:element.scrollWidth}));assert.ok(size.scrollWidth<=size.width+1,'Request details fit the screen without horizontal overflow');
}
async function navigateWorkspace(page,interact,id){const menu=page.locator('.mobile-menu');if(await menu.isVisible())await interact(menu);await interact(page.locator(id));}
async function verify(browser,viewport,kind){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});await mockMapTiles(context);await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(7000);const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  const f=await configure(page,kind),before=await raw(page),badge=page.locator('#candidate .incoming-interest-badge'),score=page.locator('#candidate .discovery-match-score');
  assert.equal(await page.locator('[data-action="tab"][data-tab="liked"],[data-action="tab"][data-tab="recommended"]').count(),0,'Discovery has one recommendation view without redundant tabs');await scoreContract(score);
  const sizes=await Promise.all([badge.boundingBox(),score.boundingBox()]);assert.ok(Math.abs(sizes[0].width-sizes[1].width)<=1&&Math.abs(sizes[0].height-sizes[1].height)<=1,'Interest and match badges have identical dimensions');
  await interact(badge);await popupContract(page,f);await close(page,interact);assert.equal((await raw(page)).decisions.length,before.decisions.length);assert.equal((await raw(page)).credits,100,'Inspecting a request is free and does not answer it');
  await interact(page.locator('#candidate .owner-first-name'));await page.locator('.person-info-popup').waitFor();assert.equal(await page.locator('.person-info-popup .contact-person-type').innerText(),'Magánszemély');assert.match(await page.locator('.person-info-popup').innerText(),/A felhasználó adatai rejtve vannak/);assert.equal(await page.locator('.person-info-popup a[href^="tel:"],.person-info-popup a[href^="mailto:"],.contact-listing-context').count(),0);await close(page,interact);
  await interact(page.locator('#candidate .listing-title-link'));await page.locator('#public-listing').waitFor();const detailBadge=page.locator('#public-listing-incoming-interest-region .public-listing-incoming-interest');await detailBadge.waitFor();
  const beforeScroll=await detailBadge.boundingBox();await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));await page.waitForFunction(()=>scrollY>0||document.documentElement.scrollHeight<=innerHeight);const afterScroll=await detailBadge.boundingBox();assert.ok(Math.abs(afterScroll.y-beforeScroll.y)<=1,'The incoming badge remains fixed while scrolling');assert.ok(Math.abs(afterScroll.x+afterScroll.width/2-viewport.width/2)<=2,'The badge floats at the horizontal viewport center');
  await scoreContract(page.locator('.public-listing-match-score'));await interact(detailBadge);await popupContract(page,f);
  const reply=kind==='search'?'incoming-request-pass':'incoming-request-accept';await interact(page.locator(`#incoming-request-dialog [data-action="${reply}"]`));
  if(kind==='property'){await page.getByRole('heading',{name:'Kölcsönös az érdeklődés!',exact:true}).waitFor();await close(page,interact);}
  await page.evaluate(async()=>{globalThis.__requestProbe=await import('/model.js');});await page.waitForFunction(kind=>globalThis.__requestProbe.model.getState().decisions.some(row=>row.actorKind===kind&&(kind==='search'?row.propertyId==='p1'&&row.searchId==='own-s1':row.propertyId==='own-p1'&&row.searchId==='s1')),kind);
  const after=await raw(page),replyRow=after.decisions.find(row=>row.actorKind===kind&&(kind==='search'?row.propertyId==='p1'&&row.searchId==='own-s1':row.propertyId==='own-p1'&&row.searchId==='s1'));assert.equal(replyRow.liked,kind==='property');assert.equal(after.credits,kind==='property'?98:100,'Request-popup replies retain ordinary seller pricing');
  await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();await navigateWorkspace(page,interact,'#incoming-nav-button');await page.locator('#incoming-subnav-button').waitFor();assert.equal(await page.locator('#incoming-nav-button').getAttribute('aria-expanded'),'true');assert.equal(new URL(page.url()).hash,'#incoming');
  await navigateWorkspace(page,interact,'#outgoing-subnav-button');await page.locator('#outgoing-grid .outgoing-card').first().waitFor();assert.equal(new URL(page.url()).hash,'#outgoing');const card=page.locator(`.outgoing-card[data-id="${f.outgoingId}"]`);await card.waitFor();assert.equal(await card.locator('.incoming-new-badge,.incoming-decision-dock,[data-action="incoming-like"],[data-action="incoming-pass"]').count(),0,'Outgoing cards have no incoming-only new label or reply controls');assert.equal(await card.locator('.outgoing-sent-date time').getAttribute('datetime'),f.sentAt);await scoreContract(card.locator('.incoming-match-score'));
  await interact(card.locator('.incoming-match-score'));await page.locator('.connection-score-dialog').waitFor();const heading=await page.locator('#connection-score-title').evaluate(element=>({className:element.className,color:getComputedStyle(element).color}));assert.doesNotMatch(heading.className,/match-score/);assert.ok(Math.max(...heading.color.match(/\d+/g).slice(0,3).map(Number))<90,'Comparison headings stay dark');await close(page,interact);
  await interact(card.locator('.owner-first-name'));await page.locator('.person-info-popup .contact-person-type').waitFor();assert.equal(await page.locator('.contact-listing-context').count(),0);await close(page,interact);
  await interact(card.locator('h3 a'));await page.locator('#public-listing').waitFor();await interact(page.locator('[data-action="public-listing-back"]'));await card.waitFor();assert.equal(new URL(page.url()).hash,'#outgoing','Back restores the exact outgoing source');
  assert.deepEqual(errors,[]);console.log(`Connection requests ${kind}/${viewport.name}: stacked badges, exact timestamps, fixed detail badge, private person popup, ${kind==='search'?'decline':'accept/billing'} and outgoing navigation passed.`);
 }catch(error){await mkdir('.local/browser-tests/screenshots',{recursive:true});await page.screenshot({path:resolve(`.local/browser-tests/screenshots/connection-requests-${kind}-${viewport.name}.png`),fullPage:true}).catch(()=>{});throw error;}finally{await context.close();}
}
const browser=await chromium.launch({headless:true});try{for(const viewport of viewports)for(const kind of ['search','property'])await verify(browser,viewport,kind);}finally{await browser.close();}
