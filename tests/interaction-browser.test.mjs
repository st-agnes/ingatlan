/** Browser coverage for owner labels, reporting reasons and active-profile incoming likes. */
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
async function installProfileSwitchClock(page){await page.clock.install({time:new Date()});}
async function finishProfileSwitch(page){
 await page.waitForFunction(()=>{
  const progress=document.getElementById('active-profile-progress');
  return !progress||progress.hidden||progress.classList.contains('is-complete');
 });
 const progress=page.locator('#active-profile-progress');
 if(await progress.isVisible()){
  // Only an acknowledged switch may advance its independent dismissal timer.
  await page.clock.runFor(2200);
  await progress.waitFor({state:'hidden'});
  await page.clock.resume();
 }
}
let visit=0;
const current=page=>page.evaluate(async()=> (await import('/model.js')).model.getState());
const raw=page=>page.evaluate(async()=>JSON.parse(localStorage.getItem((await import('/model.js')).STORAGE_KEY)));
const candidates=page=>page.evaluate(async()=> (await import('/model.js')).model.feed());
const profileSwitchClocks=new WeakSet();
async function go(page,name='discover'){if(!profileSwitchClocks.has(page)){await installProfileSwitchClock(page);profileSwitchClocks.add(page);}await page.goto(`${origin}/?interaction-visit=${++visit}#${name}`,{waitUntil:'domcontentloaded'});await page.locator(name==='discover'?'#workspace-active-profile':'.page-heading').waitFor();}
async function createContext(browser,viewport){const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});await mockMapTiles(context);await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());return context;}
async function configure(page,accountType='private',partialIncoming=false){
 await go(page);
 await page.evaluate(async({accountType,partialIncoming})=>{
  const {createModel,STORAGE_KEY}=await import('/model.js');let serialized;
  const demo=createModel({getItem:()=>null,setItem:(_key,value)=>{serialized=value;}});demo.activate('search','own-s1');
  const fixture=JSON.parse(serialized);fixture.users.find(user=>user.id==='me').accountType=accountType;fixture.users.find(user=>user.id==='u1').accountType='private';fixture.users.find(user=>user.id==='u2').accountType='agent';fixture.credits=24;fixture.reports=[];fixture.matches=[];fixture.properties.find(item=>item.id==='p2').area=50;
  const secondary=fixture.searches.find(search=>search.id==='own-s2');Object.assign(secondary,{title:'Másik saját keresés',locationIds:['district:Budapest:13'],city:'Budapest',districts:['XIII.']});
  if(partialIncoming){fixture.properties.find(item=>item.id==='p2').price=95;fixture.searches.find(item=>item.id==='s2').maxPrice=60;fixture.searches.find(item=>item.id==='s1').title='Közös családi otthonunkat keressük világos szobákkal és jó közlekedéssel';}
  const decision=(id,actorKind,actorId,propertyId,searchId,owner)=>({id,actorKind,actorId,actorUserId:owner,propertyId,searchId,liked:true,createdAt:'2026-11-07T08:00:00.000Z'});
  fixture.decisions=[decision('incoming-p1','property','p1','p1','own-s1','u1'),decision('incoming-p2','property','p2','p2','own-s1','u2'),decision('incoming-p4-other','property','p4','p4','own-s2','u4'),decision('incoming-s1','search','s1','own-p1','s1','u1'),decision('incoming-s2','search','s2','own-p1','s2','u2')];
  localStorage.setItem(STORAGE_KEY,JSON.stringify(fixture));
 },{accountType,partialIncoming});
 await go(page);
}
async function closeModal(page,interact){await interact(page.locator('.modal [data-action="close"]').last());await page.locator('.modal').waitFor({state:'detached'});}
async function activate(page,interact,kind,id){await go(page,kind==='property'?'properties':'searches');await interact(page.locator(`[data-action="activate-one"][data-kind="${kind}"][data-id="${id}"]`));await page.waitForFunction(expected=>{const profile=document.querySelector('#workspace-active-profile');return location.hash==='#discover'&&profile?.dataset.activeKind===expected.kind&&profile.dataset.activeId===expected.id;},{kind,id});await finishProfileSwitch(page);}
async function chooseCandidate(page,interact,type){for(let count=0;count<20;count++){const first=(await candidates(page))[0];assert.ok(first,'Expected another candidate');if(first.ownerAccountType===type)return first;await interact(page.locator('.card-actions [data-action="pass"]'));}throw new Error('No candidate with the expected owner type.');}
async function screenshot(page,name){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,name),fullPage:true}).catch(()=>{});}
async function fit(locator){const geometry=await locator.evaluate(element=>({width:element.clientWidth,scrollWidth:element.scrollWidth}));assert.ok(geometry.scrollWidth<=geometry.width+1,'Interaction controls must fit without horizontal scrolling');}
async function matchContacts(page){
 const methods=page.locator('.modal .matched-contact-methods');await methods.waitFor();assert.equal(await methods.locator('.matched-contact-method').count(),2,'A new mutual match exposes both authorized contact methods immediately');assert.equal(await methods.locator('a[href^="mailto:"]').getAttribute('href'),'mailto:peter@example.hu');assert.equal(await methods.locator('a[href^="tel:"]').getAttribute('href'),'tel:+36 30 555 0141');assert.equal(await page.locator('.modal [data-action="open-chat"]').innerText(),'Üzenet küldése');await fit(methods);
}
async function installReceiptStorageTrace(page){
 await page.addInitScript(()=>{
  const nativeSet=Storage.prototype.setItem,nativeGet=Storage.prototype.getItem,traceKey='otthonra.test.receipt-write-trace',documentId=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);
  Storage.prototype.setItem=function(key,value){
   const result=nativeSet.call(this,key,value);if(this!==localStorage||key!=='otthonra.demo.v3')return result;
   try{const state=JSON.parse(value),entry={documentId,url:location.href,at:performance.now(),userId:state.userId,active:state.active,stack:new Error().stack.split('\n').slice(1,7),matches:(state.matches||[]).filter(row=>row.propertyId==='p1'&&row.searchId==='own-s1').slice(0,2).map(row=>({id:row.id,messages:(row.messages||[]).slice(0,10).map(({id,senderId,readAt})=>({id,senderId,readAt}))}))},journal=JSON.parse(nativeGet.call(sessionStorage,traceKey)||'[]');nativeSet.call(sessionStorage,traceKey,JSON.stringify([...journal,entry].slice(-20)));}catch{}
   return result;
  };
 });
}
async function activityBadge(page,category){
 // The explicit first-view receipt can complete between assertions. Read the
 // authoritative demo summary and its currently connected navigation together.
 await page.waitForFunction(async category=>{
  const state=(await import('/model.js')).model.getState(),keys={incoming:['unseenIncomingLikeCount','pendingIncomingLikeCount'],matches:['unseenMatchCount','totalMatchCount'],messages:['unreadMessageCount','conversationCount']}[category];
  const own=state.profileActivity.filter(row=>row.kind===state.active.kind&&row.id===state.active.id),other=state.profileActivity.filter(row=>row.kind!==state.active.kind||row.id!==state.active.id),sum=(rows,key)=>rows.reduce((total,row)=>total+(Number(row[key])||0),0),ownNew=sum(own,keys[0]),otherNew=sum(other,keys[0]),ownTotal=sum(own,keys[1]),otherTotal=sum(other,keys[1]),count=ownNew||otherNew||ownTotal||otherTotal,fresh=ownNew>0||otherNew>0,inactive=!ownNew&&(otherNew>0||!ownTotal),badge=document.getElementById(category+'-nav-count'),button=document.getElementById(category+'-nav-button');
  if(!badge?.isConnected||!button?.contains(badge))return false;if(!count)return badge.hidden;
  const color=fresh?(inactive?'rgb(43, 97, 181)':'rgb(190, 50, 54)'):(inactive?'rgb(220, 231, 248)':'rgb(245, 220, 223)');
  return !badge.hidden&&badge.textContent.trim()===String(count)+(fresh?' új':'')&&badge.classList.contains(fresh?'is-new':'is-total')&&badge.classList.contains(inactive?'is-inactive':'is-active')&&getComputedStyle(badge).backgroundColor===color&&(button.getAttribute('aria-label')||'').includes(inactive?'más profiljaidhoz':'az aktív profilodhoz');
 },category);
}
async function pendingBadge(page,value,{inactiveCount}={}){
 const state=await current(page),activity=state.profileActivity;
 assert.ok(Array.isArray(activity),'Incoming badges use the authoritative account activity summary');
 const active=activity.find(row=>row.kind===state.active.kind&&row.id===state.active.id),activeCount=active?.pendingIncomingLikeCount||0;
 assert.equal(activeCount,value,'The expected pending count belongs to the selected profile');
 const otherCount=activity.filter(row=>row.kind!==state.active.kind||row.id!==state.active.id).reduce((sum,row)=>sum+row.pendingIncomingLikeCount,0);
 if(inactiveCount!==undefined)assert.equal(otherCount,inactiveCount,'Pending interests on the other owned profiles remain available');
 await activityBadge(page,'incoming');
}
async function scorePopup(page,interact,card,{matched=false,escape=false}={}){
 const score=card.locator('button.incoming-match-score[data-action="connection-score"]');assert.equal(await score.count(),1,'Every connection percentage is an accessible button');assert.equal(await score.getAttribute('aria-haspopup'),'dialog');
 const kind=await score.getAttribute('data-kind'),id=await score.getAttribute('data-id');
 const item=await page.evaluate(async({kind,id,matched})=>{const {model}=await import('/model.js');if(!matched)return model.incomingLikes().items.find(item=>item.kind===kind&&item.id===id);const match=model.matches({activeOnly:true}).find(row=>row[kind]?.id===id);return model.getListingContext(kind,match[kind].publicListingKey).item;},{kind,id,matched});
 assert.ok(item?.matchDetails?.length,'The comparison fixture contains real match criteria');
 const before=await raw(page),beforeUrl=page.url();await interact(score);const dialog=page.locator('.modal.connection-score-dialog');await dialog.waitFor();await dialog.locator('.match-comparison').waitFor();
 assert.equal(page.url(),beforeUrl,'A percentage opens its comparison without following the card link');assert.equal(await page.locator('#public-listing').count(),0);assert.equal(await dialog.locator('#connection-score-title').innerText(),before.active.kind==='property'?`Az ingatlanod ${Math.round(item.score)}%-ban felel meg ennek a keresésnek`:`${Math.round(item.score)}% egyezés a keresési feltételeiddel`);assert.equal(await dialog.locator('.connection-score-summary,.connection-score-title-link').count(),0,'The comparison heading describes the active profile and contains no advertisement title or duplicate percentage');
 const visible=item.matchDetails.filter(detail=>!['type','sharedGarden'].includes(detail.key)&&(detail.key!=='location'||!detail.matches)),floorKeys=['floor','excludeTopFloor','excludeGroundFloorAndBelow','atticPreference'];
 const keys=[...new Set(visible.map(detail=>floorKeys.includes(detail.key)?'floor':detail.key))];
 assert.deepEqual((await dialog.locator('.match-criterion').evaluateAll(rows=>rows.map(row=>row.dataset.criterion))).sort(),keys.sort(),'The popup includes each requested criterion, with floor restrictions grouped once');
 for(const key of keys){
  const details=visible.filter(detail=>(floorKeys.includes(detail.key)?'floor':detail.key)===key),passes=details.every(detail=>detail.matches),row=dialog.locator(`[data-criterion="${key}"]`);
  assert.equal(await row.evaluate((element,passes)=>element.classList.contains(passes?'criterion-passed':'criterion-different'),passes),true);
  if(passes)assert.equal(await row.locator('.criterion-actual,.criterion-expected').count(),0,'Fulfilled criteria keep the normal concise labels');
  if(!passes&&key!=='floor')assert.equal(await row.locator(kind==='search'?'.criterion-expected':'.criterion-actual').innerText(),kind==='search'?details[0].expected:details[0].actual,'Differences display the counterpart value');
 }
 if(visible.some(detail=>!detail.matches))assert.equal(await dialog.locator('.match-different h4').innerText(),kind==='search'?'Nem teljesülő feltételek':'Az elképzeléseidtől eltérő paraméterek');
 if(visible.some(detail=>detail.matches&&!floorKeys.includes(detail.key)))assert.equal(await dialog.locator('.match-passed h4').innerText(),'Teljesülő feltételek');
 assert.equal(await dialog.locator('[data-action="incoming-like"],[data-action="incoming-pass"],[data-action="like"],[data-action="pass"]').count(),0);await fit(dialog);
 assert.equal(await dialog.locator('#connection-score-title a').count(),0,'The advertisement remains linked on its card, outside the criteria popup');
 if(escape)await page.keyboard.press('Escape');else await interact(dialog.locator('[data-action="close"]').last());await dialog.waitFor({state:'detached'});
 assert.equal(page.url(),beforeUrl);const after=await raw(page);assert.deepEqual(after.decisions,before.decisions,'Opening and closing a comparison never makes a decision');assert.equal(after.credits,before.credits);assert.deepEqual(after.active,before.active);assert.deepEqual(after.matches,before.matches,'Comparing a match does not acknowledge unread messages');
}
async function searchCardTitle(card){
 const title=card.locator('.entity-search-cover h3.connection-search-title a');assert.equal(await title.count(),1,'A search title is linked inside its visual header');assert.match(await title.getAttribute('href'),/^\/kereses\/search-[a-f0-9]{64}$/);assert.match(await title.evaluate(element=>getComputedStyle(element).textDecorationLine),/underline/);assert.equal(await card.locator('.entity-card-content>h3').count(),0,'The search title appears once');const layout=await title.evaluate(element=>{const box=element.getBoundingClientRect(),cover=element.closest('.entity-search-cover').getBoundingClientRect();return{left:box.left,right:box.right,top:box.top,bottom:box.bottom,coverLeft:cover.left,coverRight:cover.right,coverTop:cover.top,coverBottom:cover.bottom};});assert.ok(layout.left>=layout.coverLeft-1&&layout.right<=layout.coverRight+1&&layout.top>=layout.coverTop-1&&layout.bottom<=layout.coverBottom+1,'A wrapped search title remains fully inside its cover');await fit(card.locator('.entity-search-cover'));
}
async function matchedActions(page,interact,card,{unread=0,openChat=false}={}){
 const matchId=await card.getAttribute('data-match-id'),match=await page.evaluate(async id=>(await import('/model.js')).model.matches({activeOnly:true}).find(item=>item.id===id),matchId),actions=card.locator('.connection-quick-actions');assert.equal(match.unread,unread,'The fixture has the expected actual received unread count');
 assert.equal(await card.locator('.decision-dock,.mutual-contact-panel,[data-action="contact"],[data-action="incoming-like"],[data-action="incoming-pass"],[data-action="report-account"]').count(),0,'Matched cards use direct contact choices without decision controls');
 assert.equal(await actions.locator('.connection-quick-action').count(),3);const chat=actions.locator('[data-action="open-chat"]');assert.match(await chat.innerText(),/^Üzenetek/);assert.equal(await chat.getAttribute('data-id'),matchId);
 const phone=actions.locator('a[href^="tel:"]'),email=actions.locator('a[href^="mailto:"]');assert.equal(await phone.innerText(),'Hívás');assert.equal(await phone.getAttribute('href'),'tel:'+match.partner.phone.replace(/\s/g,''));assert.equal(await email.innerText(),'Email');assert.equal(await email.getAttribute('href'),'mailto:'+match.partner.email);assert.equal(await chat.locator('.connection-unread-badge').count(),unread?1:0,'The per-conversation badge exists only for unread messages');if(unread)assert.equal(await chat.locator('.connection-unread-badge').innerText(),String(unread)+' új');await fit(actions);
 if(openChat){
  const before=await current(page),beforeUrl=page.url();
  // Keep the operating system's contact handlers outside this isolated
  // browser, while exercising each real anchor and its bubbling click.
  for(const link of [phone,email]){await link.evaluate(element=>element.addEventListener('click',event=>event.preventDefault(),{once:true}));await interact(link);assert.equal(page.url(),beforeUrl,'A contact choice does not follow the enclosing card');assert.equal(await page.locator('.modal,#public-listing').count(),0);}
  await interact(chat);await page.locator('#chat-form').waitFor();assert.equal(new URL(page.url()).hash,'#messages/chat/'+matchId);assert.equal(await page.locator('#chat-messages').getAttribute('data-match-id'),matchId);assert.equal(await page.locator('.conversation-row').count(),0,'An opened chat has its own page');const receivedIds=match.messages.filter(message=>message.senderId!==before.user.id).map(message=>message.id);assert.equal(new Set(receivedIds).size,receivedIds.length,'The displayed receipt snapshot contains exact unique message IDs');assert.equal(match.messages.filter(message=>message.senderId!==before.user.id&&!message.readAt).length,unread);
  try{await page.waitForFunction(async({matchId,ids})=>{const {model,STORAGE_KEY}=await import('/model.js'),memory=model.matches({activeOnly:true}).find(match=>match.id===matchId),stored=JSON.parse(localStorage.getItem(STORAGE_KEY)).matches.find(match=>match.id===matchId);return memory?.unread===0&&!!stored&&ids.every(id=>stored.messages.some(message=>message.id===id&&typeof message.readAt==='string'&&message.readAt.length>0));},{matchId,ids:receivedIds});}catch(error){const diagnostic=await page.evaluate(async({matchId,ids})=>{const {model,STORAGE_KEY}=await import('/model.js'),state=model.getState(),memory=model.matches({activeOnly:true}).find(match=>match.id===matchId),stored=JSON.parse(localStorage.getItem(STORAGE_KEY)).matches.find(match=>match.id===matchId);return{matchId,expectedIds:ids.slice(0,10),active:state.active,memoryUnread:memory?.unread,memory:memory?.messages.slice(0,10).map(({id,readAt})=>({id,readAt})),stored:stored?.messages.slice(0,10).map(({id,readAt})=>({id,readAt}))};},{matchId,ids:receivedIds});throw new Error('The exact displayed receipt is not durable: '+JSON.stringify(diagnostic),{cause:error});}
  await activityBadge(page,'messages');const persisted=await raw(page),storedMatch=persisted.matches.find(item=>item.id===matchId);const unreadStored=storedMatch.messages.filter(message=>message.senderId!==persisted.userId&&!message.readAt);if(unreadStored.length){const memory=await page.evaluate(async id=>(await import('/model.js')).model.matches({activeOnly:true}).find(row=>row.id===id),matchId);assert.fail('Displayed received messages persist their read timestamps before leaving the conversation: '+JSON.stringify({matchId,expectedIds:receivedIds.slice(0,10),initialUnread:unread,userId:persisted.userId,initialUserId:before.user.id,duplicateMatchIds:persisted.matches.filter(row=>row.id===matchId).length,storageTrace:await page.evaluate(()=>JSON.parse(sessionStorage.getItem('otthonra.test.receipt-write-trace')||'[]')),active:persisted.active,memoryUnread:memory?.unread,memory:memory?.messages.slice(0,10).map(({id,readAt,senderId})=>({id,readAt,senderId})),stored:storedMatch.messages.slice(0,10).map(({id,readAt,senderId})=>({id,readAt,senderId}))}));}const after=await current(page);assert.deepEqual(after.active,before.active);assert.deepEqual(after.decisions,before.decisions);assert.equal(after.credits,before.credits);
 }
}
async function incomingPresentation(page,activeKind,interact){
 const heading=page.locator('.page-heading');assert.equal(await heading.locator('h1').innerText(),activeKind==='property'?'Akiknek tetszik az ingatlanod':'Akiknek lehet számodra megfelelő ingatlanuk');
 assert.doesNotMatch(await heading.innerText(),/Akiknek tetszik a profilod|Az aktív ingatlanod vagy keresésed iránt érdeklődők egy helyen\.|A te otthonra munkatered/);
 const expected=await page.evaluate(async()=> (await import('/model.js')).model.incomingLikes().items.map(item=>({id:item.id,score:item.score})));
 assert.ok(expected.some(item=>item.score===100)&&expected.some(item=>item.score<100),'Both roles exercise fulfilled criteria and differing criteria');
 assert.equal(await page.locator('.incoming-card .incoming-match-score').count(),expected.length,'Every received request, including an exact match, shows its compatibility percentage');
 assert.equal(await page.locator('.incoming-card .specialization').count(),0,'Incoming request cards emphasize compatibility rather than search focus');
 assert.equal(await page.locator('.incoming-card [data-action="report-account"]').count(),0,'Pending request cards delegate reporting to the full listing');
 for(const item of expected){
  const card=page.locator(`.incoming-card[data-id="${item.id}"]`),label=await card.locator('.incoming-match-score').innerText(),score=label.match(/(\d+(?:[,.]\d+)?)\s*%/);
  assert.ok(score,'A compatibility label contains a numeric percentage');assert.equal(Number(score[1].replace(',','.')),item.score);assert.match(label,/egyezés/i);
  const header=card.locator('.connection-card-top'),ownerBox=await header.locator('.owner-info').boundingBox(),scoreBox=await header.locator('.incoming-match-score').boundingBox();assert.ok(ownerBox&&scoreBox);assert.ok(scoreBox.x>=ownerBox.x+ownerBox.width-1,'The percentage sits to the right of the advertiser');assert.ok(Math.abs((ownerBox.y+ownerBox.height/2)-(scoreBox.y+scoreBox.height/2))<2,'The advertiser and percentage share one aligned header row');await fit(header);
  const facts=await card.locator('.entity-card-content>p').innerText();assert.match(facts,/m²/,'Both property and search cards show their size or size range');assert.match(facts,/szoba/,'Both property and search cards show their room count or room range');
  if(activeKind==='property')await searchCardTitle(card);await scorePopup(page,interact,card,{escape:item.score===100});
 }
}
async function enterIncoming(page,interact){const menu=page.locator('.mobile-menu');if(await menu.isVisible())await interact(menu);await interact(page.locator('.nav-button[data-page="incoming"]'));await page.waitForFunction(()=>location.hash==='#incoming');await page.locator('.incoming-grid,.empty-state,.empty').first().waitFor().catch(()=>{});}
async function switchIncoming(page,interact,kind,id){await interact(page.locator('[data-action="activate"]').first());await interact(page.locator(`.modal [data-action="activate-one"][data-kind="${kind}"][data-id="${id}"]`));await page.waitForFunction(()=>location.hash==='#incoming'&&!document.querySelector('.modal'));await finishProfileSwitch(page);}
async function report(page,interact,kind,id,label){await interact(page.locator(`[data-action="report-account"][data-kind="${kind}"][data-id="${id}"]`).first());await page.getByRole('heading',{name:'Milyen szabálytalanságot tapasztaltál?',exact:true}).waitFor();const radio=page.getByRole('radio',{name:label,exact:true});await interact(radio);assert.equal(await radio.isChecked(),true);const reason=await radio.getAttribute('value');await interact(page.locator('.modal [data-action="confirm-report"]'));await page.locator('.modal').waitFor({state:'detached'});await page.waitForTimeout(30);return reason;}
async function verifyReports(browser,viewport){
 const context=await createContext(browser,viewport),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await configure(page);const privateCandidate=await chooseCandidate(page,interact,'private');assert.equal(await page.locator('#candidate .private-badge').getAttribute('aria-label'),'Magánszemély');
  const reportButton=page.locator(`[data-action="report-account"][data-kind="property"][data-id="${privateCandidate.id}"]`).first();assert.equal(await reportButton.innerText(),'Hirdetés jelentése');
  await interact(reportButton);await page.getByRole('heading',{name:'Milyen szabálytalanságot tapasztaltál?',exact:true}).waitFor();
  const options=await page.locator('#f-reportReason label').evaluateAll(items=>items.map(item=>item.textContent.trim()));assert.deepEqual(options,['A hirdető ingatlanközvetítő','Hamis, megtévesztő tartalom','A hirdetés már nem aktuális','Duplikált hirdetés','Egyéb szabálytalanság']);
  assert.equal(await page.locator('#f-reportReason select').count(),0);assert.equal(await page.locator('#f-reportReason input[type="radio"]').count(),5);assert.doesNotMatch(await page.locator('.modal').innerText(),/Jelentés oka/);assert.equal((await page.locator('.modal').innerText()).includes(privateCandidate.title),false);
  await interact(page.locator('.modal [data-action="confirm-report"]'));assert.equal(await page.locator('.modal').count(),1,'A report requires one explicit reason');assert.equal((await raw(page)).reports.length,0);
  await closeModal(page,interact);
  const firstReason=await report(page,interact,'property',privateCandidate.id,'A hirdető ingatlanközvetítő');assert.equal(firstReason,'suspected_agent');let reports=(await raw(page)).reports;assert.equal(reports.length,1);assert.equal(reports[0].reason,firstReason);assert.equal(reports[0].entityId,privateCandidate.id);assert.ok(!Number.isNaN(Date.parse(reports[0].createdAt)));assert.equal((await current(page)).credits,24);
  await report(page,interact,'property',privateCandidate.id,'A hirdető ingatlanközvetítő');assert.equal((await raw(page)).reports.length,1,'The same entity and reason must be idempotent');
  const secondReason=await report(page,interact,'property',privateCandidate.id,'Hamis, megtévesztő tartalom');assert.equal(secondReason,'misleading_content');assert.equal((await raw(page)).reports.length,2,'Another reason on the same entity remains reportable');
  assert.equal(await report(page,interact,'property',privateCandidate.id,'Duplikált hirdetés'),'duplicate_listing');assert.equal((await raw(page)).reports.length,3);await report(page,interact,'property',privateCandidate.id,'Duplikált hirdetés');assert.equal((await raw(page)).reports.length,3,'A repeated duplicate-listing report remains idempotent');
  await go(page);assert.equal(await page.locator(`[data-action="report-account"][data-id="${privateCandidate.id}"]`).first().isEnabled(),true);assert.equal((await page.locator('#app').innerText()).includes(reports[0].createdAt),false,'Report timestamps must not render');
  const agentCandidate=await chooseCandidate(page,interact,'agent');assert.equal(await page.locator('#candidate .agent-badge').getAttribute('aria-label'),'Ingatlanközvetítő');
  await interact(page.locator(`[data-action="report-account"][data-kind="property"][data-id="${agentCandidate.id}"]`).first());
  const agentOptions=await page.locator('#f-reportReason label').evaluateAll(items=>items.map(item=>item.textContent.trim()));assert.deepEqual(agentOptions,['Hamis, megtévesztő tartalom','A hirdetés már nem aktuális','Duplikált hirdetés','Egyéb szabálytalanság']);await closeModal(page,interact);
  await report(page,interact,'property',agentCandidate.id,'Hamis, megtévesztő tartalom');reports=(await raw(page)).reports;assert.ok(reports.some(item=>item.entityId===agentCandidate.id&&item.reason==='misleading_content'));
  await activate(page,interact,'property','own-p1');const search=await chooseCandidate(page,interact,'private');assert.equal(search.kind,'search');assert.equal(await page.locator('#candidate .private-badge').getAttribute('aria-label'),'Magánszemély');
  const other=await report(page,interact,'search',search.id,'Egyéb szabálytalanság');assert.equal(other,'other_violation');assert.ok((await raw(page)).reports.some(item=>item.entityKind==='search'&&item.entityId===search.id&&item.reason===other),'Search reports persist their own source and chosen reason');assert.equal((await current(page)).credits,24);
  await fit(page.locator('#candidate'));assert.deepEqual(errors,[]);console.log(`Interaction reports ${viewport.name}: explicit owner labels, universal reporting, owner-specific reasons, contextual deduplication, reload and timestamp privacy passed.`);
 }catch(error){await screenshot(page,`interaction-reports-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
async function verifyPrivateIncoming(browser,viewport){
 const context=await createContext(browser,viewport),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await installReceiptStorageTrace(page);await configure(page,'private',true);assert.match(await page.locator('.nav-button[data-page="incoming"]').innerText(),/Kapcsolatfelvételi kérelmek/);await pendingBadge(page,2);await enterIncoming(page,interact);
  assert.equal(await page.locator('.incoming-card').count(),2);assert.equal(await page.locator('.incoming-card[data-id="p1"] .private-badge').getAttribute('aria-label'),'Magánszemély');assert.equal(await page.locator('.incoming-card[data-id="p2"] .agent-badge').getAttribute('aria-label'),'Ingatlanközvetítő');
  await incomingPresentation(page,'search',interact);
  const visible=await page.locator('#app').innerText();assert.equal(visible.includes('peter@example.hu'),false);assert.equal(visible.includes('+36 30 555 0141'),false);const unchanged=await current(page);assert.equal(unchanged.decisions.length,0,'Viewing incoming likes cannot make a decision');assert.equal(unchanged.credits,24);
  const title=page.locator('.incoming-card[data-id="p1"] h3 a');assert.match(await title.getAttribute('href'),/^\/ingatlan\/property-[a-f0-9]{64}$/);assert.match(await title.evaluate(element=>getComputedStyle(element).textDecorationLine),/underline/,'The title is visibly linked before hovering');assert.equal(await page.locator('.incoming-card button[data-action="incoming-details"]').count(),0,'The title replaces the redundant Details button');await interact(title);await page.locator('#public-listing').waitFor();assert.match(new URL(page.url()).pathname,/^\/ingatlan\/property-[a-f0-9]{64}$/);assert.equal(new URL(page.url()).hash,'','Public listing navigation uses a clean URL without a fragment');assert.doesNotMatch(await page.locator('#public-listing').innerText(),/peter@example\.hu|\+36 30 555 0141/);assert.equal(await page.locator('#public-listing .private-badge').first().getAttribute('aria-label'),'Magánszemély');await fit(page.locator('#public-listing'));assert.equal(await page.locator('[data-action="public-listing-back"]').innerText(),'Vissza');await interact(page.locator('[data-action="public-listing-back"]'));await page.locator('.incoming-grid').waitFor();assert.equal(new URL(page.url()).hash,'#incoming');assert.equal(await page.locator('.incoming-card').count(),2);
  // The whole incoming card follows the same public route; native Back keeps
  // its original active profile and does not make a decision or spend credits.
  await interact(page.locator('.incoming-card[data-id="p2"] h3'));await page.locator('#public-listing').waitFor();assert.equal(await page.locator('#public-listing .agent-badge').first().getAttribute('aria-label'),'Ingatlanközvetítő');assert.doesNotMatch(await page.locator('#public-listing').innerText(),/eszter@example\.hu|\+36 20 555 0142/);await page.goBack();await page.locator('.incoming-grid').waitFor();assert.equal(new URL(page.url()).hash,'#incoming');assert.equal((await current(page)).active.id,'own-s1');assert.equal((await current(page)).decisions.length,0);assert.equal((await current(page)).credits,24);
  await interact(page.locator('.incoming-card[data-id="p1"] [data-action="incoming-like"]'));await page.getByRole('heading',{name:'Kölcsönös az érdeklődés!',exact:true}).waitFor();await matchContacts(page);assert.equal((await current(page)).credits,24);await closeModal(page,interact);
  const accepted=(await current(page)).decisions.find(item=>item.actorKind==='search'&&item.propertyId==='p1'&&item.searchId==='own-s1');assert.equal(accepted.liked,true);assert.equal(await page.locator('.incoming-card[data-id="p1"]').count(),0,'A returned like leaves the actionable incoming list');assert.ok((await raw(page)).matches.some(item=>item.propertyId==='p1'&&item.searchId==='own-s1'),'The mutual pair remains available in matches');await pendingBadge(page,1);
  await go(page,'matches');const matchedCard=page.locator('.match-card.connection-card').first(),matchedTitle=matchedCard.locator('.matched-listing-link');await matchedTitle.waitFor();assert.match(await matchedTitle.getAttribute('href'),/^\/ingatlan\/property-[a-f0-9]{64}$/);assert.match(await matchedTitle.evaluate(element=>getComputedStyle(element).textDecorationLine),/underline/,'A matched listing title looks clickable before hover');const matchedScore=(await page.evaluate(async()=> (await import('/model.js')).model.matches({activeOnly:true})))[0].score;assert.ok((await matchedCard.locator('.incoming-match-score').innerText()).includes(matchedScore+'%'));await matchedActions(page,interact,matchedCard);await scorePopup(page,interact,matchedCard,{matched:true});await fit(matchedCard);
  // Received messages keep their badge while inspecting criteria, and only
  // disappear after the corresponding conversation has actually rendered.
  await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js'),fixture=JSON.parse(localStorage.getItem(STORAGE_KEY)),match=fixture.matches.find(item=>item.propertyId==='p1'&&item.searchId==='own-s1');match.unread=3;match.messages=Array.from({length:3},(_,index)=>({id:'connection-unread-'+index,senderId:'u1',text:'Olvasatlan egyeztetés '+(index+1),createdAt:'2026-12-01T10:00:00.000Z',readAt:null}));localStorage.setItem(STORAGE_KEY,JSON.stringify(fixture));});
  await go(page,'matches');await matchedActions(page,interact,matchedCard,{unread:3});await scorePopup(page,interact,matchedCard,{matched:true,escape:true});await matchedActions(page,interact,matchedCard,{unread:3,openChat:true});assert.match(await page.locator('#chat-messages').innerText(),/Olvasatlan egyeztetés 3/);await go(page,'matches');await matchedActions(page,interact,matchedCard);
  await interact(matchedTitle);await page.locator('#public-listing').waitFor();await page.locator('.public-listing-mutual-dock [data-action="public-listing-open-chat"]').waitFor();assert.equal(await page.locator('.public-listing-mutual-dock .connection-quick-action').count(),3);await page.goBack();await page.locator('.match-card').waitFor();assert.equal(new URL(page.url()).hash,'#matches');assert.equal((await current(page)).credits,24,'Inspecting a matched profile never adds another interest charge');
  await go(page,'incoming');assert.equal(await page.locator('.incoming-card').count(),1,'Reloading cannot restore a returned like to the pending list');assert.equal(await page.locator('.incoming-card[data-id="p2"]').count(),1);
  await switchIncoming(page,interact,'search','own-s2');assert.equal((await current(page)).active.id,'own-s2');assert.equal(await page.locator('.incoming-card').count(),1);assert.equal(await page.locator('.incoming-card[data-id="p4"]').count(),1);await pendingBadge(page,1);assert.equal(await page.locator('.incoming-card[data-id="p1"]').count(),0,'Switching active profiles must discard the former incoming list');
  await interact(page.locator('.incoming-card[data-id="p4"] [data-action="incoming-pass"]'));await page.waitForFunction(async()=>{const state=(await import('/model.js')).model.getState();return state.decisions.some(item=>item.propertyId==='p4'&&item.searchId==='own-s2'&&item.liked===false);});assert.equal((await current(page)).credits,24);assert.equal(await page.locator('.incoming-card[data-id="p4"]').count(),0,'A final rejection removes the whole pending item');await pendingBadge(page,0,{inactiveCount:3});await go(page,'incoming');assert.equal(await page.locator('.incoming-card[data-id="p4"]').count(),0,'Rejection remains excluded after reload');
  await switchIncoming(page,interact,'property','own-p1');await pendingBadge(page,2);assert.equal(await page.locator('.incoming-card').count(),2);assert.equal(await page.locator('.incoming-card[data-id="s1"] .private-badge').getAttribute('aria-label'),'Magánszemély');assert.equal(await page.locator('.incoming-card[data-id="s2"] .agent-badge').getAttribute('aria-label'),'Ingatlanközvetítő');
  await incomingPresentation(page,'property',interact);
  await interact(page.locator('.incoming-card[data-id="s1"] [data-action="incoming-like"]'));await page.getByRole('heading',{name:'Kölcsönös az érdeklődés!',exact:true}).waitFor();await matchContacts(page);assert.equal((await current(page)).credits,22,'An incoming search costs the ordinary seller price');await closeModal(page,interact);assert.ok((await current(page)).decisions.some(item=>item.actorKind==='property'&&item.propertyId==='own-p1'&&item.searchId==='s1'&&item.liked));assert.equal(await page.locator('.incoming-card[data-id="s1"]').count(),0);assert.ok((await raw(page)).matches.some(item=>item.propertyId==='own-p1'&&item.searchId==='s1'));await pendingBadge(page,1);
  const searchTitle=page.locator('.incoming-card[data-id="s2"] .entity-search-cover h3 a'),searchHref=await searchTitle.getAttribute('href');await interact(searchTitle);await page.locator('#public-listing').waitFor();assert.equal(new URL(page.url()).pathname,searchHref,'The incoming search header opens its public listing');await page.goBack();await page.locator('.incoming-grid').waitFor();
  await go(page,'matches');const searchMatch=page.locator('.match-card.connection-card').first();await searchCardTitle(searchMatch);await scorePopup(page,interact,searchMatch,{matched:true});await matchedActions(page,interact,searchMatch,{openChat:true});await go(page,'matches');const matchedSearchTitle=searchMatch.locator('.entity-search-cover .matched-listing-link'),matchedSearchHref=await matchedSearchTitle.getAttribute('href');await interact(matchedSearchTitle);await page.locator('#public-listing').waitFor();assert.equal(new URL(page.url()).pathname,matchedSearchHref,'The matched search header opens its public listing');await page.goBack();await page.locator('.match-card').waitFor();await go(page,'incoming');
  await fit(page.locator('.incoming-grid'));assert.deepEqual(errors,[]);console.log(`Incoming private ${viewport.name}: separate navigation, both sides and owner labels, privacy, active switching, final responses and normal seller billing passed.`);
 }catch(error){await screenshot(page,`interaction-incoming-private-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
async function verifyAgentIncoming(browser,viewport){
 const context=await createContext(browser,viewport),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await configure(page,'agent');assert.ok((await candidates(page)).length>0);assert.ok((await candidates(page)).every(item=>item.ownerAccountType==='private'),'Agent search discovery must exclude agents');assert.equal(await page.locator('#candidate .private-badge').getAttribute('aria-label'),'Magánszemély');assert.equal(await page.locator('#workspace-active-profile .account-badge').count(),0);
  for(const destination of ['properties','searches']){await go(page,destination);assert.equal(await page.locator('.entity-grid .account-badge').count(),0,'Own cards must not repeat the profile type');assert.equal(await page.locator('.entity-grid [data-action="report-account"]').count(),0);}
  await go(page);await pendingBadge(page,1);await enterIncoming(page,interact);assert.equal(await page.locator('.incoming-card').count(),1);assert.equal(await page.locator('.incoming-card[data-id="p1"]').count(),1);assert.equal(await page.locator('.incoming-card[data-id="p2"]').count(),0,'Agent sources must not leak into incoming likes for an agent');
  await interact(page.locator('.incoming-card[data-id="p1"] [data-action="incoming-like"]'));await page.getByRole('heading',{name:'Kölcsönös az érdeklődés!',exact:true}).waitFor();await matchContacts(page);assert.equal((await current(page)).credits,23);assert.equal((await current(page)).ledger.filter(item=>item.amount===-1).length,1);await closeModal(page,interact);await pendingBadge(page,0,{inactiveCount:2});assert.equal(await page.locator('.incoming-card[data-id="p1"]').count(),0);assert.ok((await raw(page)).matches.some(item=>item.propertyId==='p1'&&item.searchId==='own-s1'));
  await switchIncoming(page,interact,'property','own-p1');await pendingBadge(page,1);assert.equal(await page.locator('.incoming-card').count(),1);assert.equal(await page.locator('.incoming-card[data-id="s1"]').count(),1);assert.equal(await page.locator('.incoming-card[data-id="s2"]').count(),0);
  await go(page);assert.ok((await candidates(page)).length>0);assert.ok((await candidates(page)).every(item=>item.ownerAccountType==='private'),'Agent seller discovery must exclude agents');assert.equal(await page.locator('#candidate .private-badge').getAttribute('aria-label'),'Magánszemély');await fit(page.locator('#candidate'));assert.deepEqual(errors,[]);console.log(`Incoming agent ${viewport.name}: agent-to-agent exclusion on both sides, hidden own labels, filtered incoming lists and one-credit reciprocity passed.`);
 }catch(error){await screenshot(page,`interaction-incoming-agent-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
async function verifyNoProfileChoices(browser,viewport){
 const context=await createContext(browser,viewport),page=await context.newPage();page.setDefaultTimeout(10000);const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  await configure(page);await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js'),fixture=JSON.parse(localStorage.getItem(STORAGE_KEY));for(const key of ['properties','searches'])fixture[key]=fixture[key].filter(entity=>entity.ownerId!==fixture.userId);fixture.active={kind:'search',id:null};localStorage.setItem(STORAGE_KEY,JSON.stringify(fixture));});await go(page);
  const chooser=page.locator('.discovery-profile-chooser');await chooser.waitFor();assert.equal(await chooser.locator('.choose-type button').count(),2);assert.equal(await page.locator('.modal').count(),0);assert.doesNotMatch(await page.locator('#app').innerText(),/Hozd létre az első profilodat|Új keresés vagy hirdetés/);await fit(chooser);
  for(const kind of ['search','property']){await interact(chooser.locator(`[data-action="new"][data-kind="${kind}"]`));await page.locator('#entity-form').waitFor();assert.equal(await page.locator('#editor-header h2').innerText(),kind==='search'?'Milyen otthonra vágysz?':'Milyen ingatlanod van?');await closeModal(page,interact);}
  for(const destination of ['properties','searches','settings']){await go(page,destination);const create=page.locator('#workspace-profile-switch');assert.equal(await create.getAttribute('data-action'),'new-profile');assert.equal(await create.innerText(),'Új profil');await interact(create);assert.equal(await page.locator('.modal .choose-type button').count(),2);await closeModal(page,interact);}
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 }catch(error){await screenshot(page,`interaction-no-profile-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
async function verifyInsufficientCreditChoices(browser,viewport){
 const context=await createContext(browser,viewport),page=await context.newPage();page.setDefaultTimeout(10000);const interact=locator=>viewport.touch?locator.tap():locator.click();
 try{
  for(const surface of ['discovery','incoming','public']){
   await configure(page,'agent');await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js'),fixture=JSON.parse(localStorage.getItem(STORAGE_KEY));fixture.credits=0;localStorage.setItem(STORAGE_KEY,JSON.stringify(fixture));});await go(page,surface==='incoming'?'incoming':'discover');
   if(surface==='public'){await interact(page.locator('#candidate .listing-title-link'));await page.locator('#public-listing').waitFor();}
   const action=surface==='discovery'?page.locator('.discovery-decision-dock [data-action="like"]'):surface==='incoming'?page.locator('.incoming-card[data-id="p1"] [data-action="incoming-like"]'):page.locator('[data-action="public-listing-decision"][data-liked="true"]');
   assert.equal(await action.isEnabled(),true);assert.equal(await action.evaluate(element=>getComputedStyle(element).opacity),'1');assert.doesNotMatch(await page.locator('#app').innerText(),/nincs elegendő kredited/);
   const before=await current(page),beforeUrl=page.url();await interact(action);const dialog=page.locator('.modal.credits-needed-dialog');await dialog.waitFor();assert.deepEqual(await dialog.locator('[data-action="buy"]').evaluateAll(buttons=>buttons.map(button=>Number(button.dataset.amount))),[20,60,150]);assert.match(await dialog.innerText(),/egyenleged 0 kredit/);assert.match(await dialog.innerText(),/1 990 Ft/);assert.match(await dialog.innerText(),/4 990 Ft/);assert.match(await dialog.innerText(),/9 990 Ft/);await fit(dialog);await fit(dialog.locator('.packages'));
   await closeModal(page,interact);assert.equal(page.url(),beforeUrl);const after=await current(page);assert.equal(after.credits,0);assert.deepEqual(after.decisions,before.decisions);assert.deepEqual(after.ledger,before.ledger);
  }
 }catch(error){await screenshot(page,`interaction-insufficient-credits-${viewport.name}-failure.png`);throw error;}finally{await context.close();}
}
const browser=await chromium.launch({headless:true});
try{for(const viewport of viewports){await verifyReports(browser,viewport);await verifyPrivateIncoming(browser,viewport);await verifyAgentIncoming(browser,viewport);await verifyNoProfileChoices(browser,viewport);await verifyInsufficientCreditChoices(browser,viewport);}}finally{await browser.close();}
