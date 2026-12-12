/** Actual HTML parsing and frame geometry for matched conversations and confirmation actions. */
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mockMapTiles} from './map-browser-network.mjs';
const modulePath=process.env.PLAYWRIGHT_MODULE;
const playwrightUrl=modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href;
const {chromium}=await import(playwrightUrl);
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const screenshots=resolve('.local/browser-tests/screenshots');
const viewports=[{name:'desktop',width:1280,height:900,touch:false},{name:'tablet',width:800,height:1100,touch:true},{name:'mobile',width:390,height:844,touch:true}];
async function verifyWorkspaceProfileHeader(page,viewport,interact){
 const pages=['discover','properties','searches','incoming','matches','messages','credits','settings','notifications','insights'];
 for(const name of pages){
  await page.goto(origin+'/#'+name,{waitUntil:'domcontentloaded'});const profile=page.locator('.topbar>#workspace-active-profile');await profile.waitFor();
  assert.equal(await page.locator('#workspace-active-profile').count(),1,`One shared active profile on ${name}`);assert.equal(await page.locator('.content .active-strip').count(),0,'The content does not repeat the active-profile control');
  assert.equal(await profile.locator('.workspace-profile-title').isVisible(),true);assert.equal(await profile.locator('[data-action="activate"]').isVisible(),true);assert.equal(await page.locator('.topbar [data-page="credits"]').isVisible(),true);
  const bounds=await profile.evaluate(element=>{const box=element.getBoundingClientRect(),title=element.querySelector('.workspace-profile-title').getBoundingClientRect(),button=element.querySelector('[data-action="activate"]').getBoundingClientRect();return{left:box.left,right:box.right,width:box.width,titleLeft:title.left,titleRight:title.right,buttonRight:button.right,viewport:innerWidth,border:getComputedStyle(element).borderTopWidth};});
  assert.ok(bounds.width>200&&bounds.left>=0&&bounds.right<=bounds.viewport+1,'The framed active profile fits the workspace viewport');assert.ok(bounds.titleLeft>=bounds.left&&bounds.titleRight<=bounds.right&&bounds.buttonRight<=bounds.right+1);assert.ok(parseFloat(bounds.border)>=2,'The active profile has a visible frame');
 }
 await interact(page.locator('#workspace-active-profile [data-action="activate"]'));await page.locator('.modal .activate-option').first().waitFor();
 await interact(page.locator('.modal [data-action="activate-one"][data-kind="property"][data-id="own-p1"]'));await page.locator('.modal').waitFor({state:'detached'});
 await page.locator('#workspace-active-profile[data-active-kind="property"][data-active-id="own-p1"]').waitFor();
 assert.equal(new URL(page.url()).hash,'#insights','Switching the common header preserves the current workspace page');assert.equal(await page.locator('#workspace-active-profile').getAttribute('data-active-kind'),'property');
 await interact(page.locator('#workspace-active-profile [data-action="activate"]'));await interact(page.locator('.modal [data-action="activate-one"][data-kind="search"][data-id="own-s1"]'));await page.locator('.modal').waitFor({state:'detached'});
 await page.locator('#workspace-active-profile[data-active-kind="search"][data-active-id="own-s1"]').waitFor();
 assert.equal(new URL(page.url()).hash,'#insights');assert.equal(await page.locator('#workspace-active-profile').getAttribute('data-active-id'),'own-s1');
 await page.goto(origin+'/#settings',{waitUntil:'domcontentloaded'});await page.locator('#profile-form').waitFor();
 const settingsForm=await page.locator('#profile-form').elementHandle(),settingsSwitch=await page.locator('#workspace-profile-switch').elementHandle();
 await page.locator('#f-name').fill('Még nem mentett profilnév');await interact(page.locator('#workspace-profile-switch'));await interact(page.locator('.modal [data-action="activate-one"][data-kind="property"][data-id="own-p1"]'));await page.locator('.modal').waitFor({state:'detached'});
 await page.locator('#workspace-active-profile[data-active-kind="property"][data-active-id="own-p1"]').waitFor();assert.equal(new URL(page.url()).hash,'#settings');assert.equal(await settingsForm.evaluate(element=>element.isConnected),true,'Switching the profile retains the unsaved settings form');assert.equal(await settingsSwitch.evaluate(element=>element.isConnected),true,'The header switch remains the same interactive node');assert.equal(await page.locator('#f-name').inputValue(),'Még nem mentett profilnév');
 // End the dirty-settings scenario with a fresh document: changing only the
 // hash can preserve that form while the next workspace view loads.
 await page.evaluate(async()=>{(await import('/model.js')).model.activate('search','own-s1');});
 await page.goto(origin+'/#messages',{waitUntil:'domcontentloaded'});await page.reload({waitUntil:'domcontentloaded'});await interact(page.locator('.conversation[data-id="m1"]'));await page.locator('#chat-form').waitFor();const chatForm=await page.locator('#chat-form').elementHandle();
 await page.locator('#chat-form input').fill('Még el nem küldött saját üzenet');await interact(page.locator('#workspace-profile-switch'));await interact(page.locator('.modal [data-action="activate-one"][data-kind="property"][data-id="own-p1"]'));await page.locator('.modal').waitFor({state:'detached'});
 await page.locator('#workspace-active-profile[data-active-kind="property"][data-active-id="own-p1"]').waitFor();assert.equal(new URL(page.url()).hash,'#messages');assert.equal(await chatForm.evaluate(element=>element.isConnected),false,'A profile switch removes the old conversation composer instead of retaining a cross-profile send target');assert.equal(await page.locator('#chat-form,.conversation-row').count(),0);
}
async function verifyMessageProfilePicker(page,viewport,interact){
 // Build enough owned profiles to test width-driven folding and an unfiltered
 // title-search threshold, with real demo matches behind inactive unread counts.
 await page.evaluate(async()=>{
  const {createModel,STORAGE_KEY}=await import('/model.js');let raw;
  const demo=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}},()=>new Date().toISOString());demo.activate('search','own-s1');
  const search=raw.searches.find(item=>item.id==='own-s1'),property=raw.properties.find(item=>item.ownerId!==raw.userId);
  raw.searches=raw.searches.filter(item=>item.ownerId!==raw.userId);raw.properties=raw.properties.filter(item=>item.ownerId!==raw.userId);raw.matches=[];raw.decisions=[];
  for(let index=1;index<=13;index++){
   const id=index===1?'own-s1':index===2?'own-s2':'picker-search-'+index,title=index===1?'A':index===2?'B':index===3?'C':index===4?'D':`Tesztprofil ${String(index).padStart(2,'0')} hosszabb címmel`;
   raw.searches.push({...search,id,title,ownerId:raw.userId,archived:false});
   if(index<2||index>4)continue;
   const count=index===2?2:5,matchId='picker-match-'+index;
   raw.matches.push({id:matchId,propertyId:property.id,searchId:id,createdAt:new Date().toISOString(),messages:Array.from({length:count},(_,messageIndex)=>({id:matchId+'-message-'+messageIndex,senderId:property.ownerId,text:`${title} profil beérkezett üzenete ${messageIndex}`,createdAt:new Date().toISOString(),readAt:null}))});
   for(const [actorKind,actorId,actorUserId]of[['property',property.id,property.ownerId],['search',id,raw.userId]])raw.decisions.push({id:matchId+'-'+actorKind,propertyId:property.id,searchId:id,actorKind,actorId,actorUserId,liked:true,createdAt:new Date().toISOString(),charged:0});
  }
  raw.searches.push({...search,id:'archived-picker-search',title:'Archivált profil',ownerId:raw.userId,archived:true});localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
 });
 // Raw localStorage fixtures require a fresh model; a hash-only visit can
 // keep the previous document's in-memory demo instance alive.
 await page.goto(origin+'/#messages',{waitUntil:'domcontentloaded'});await page.reload({waitUntil:'domcontentloaded'});await page.locator('#message-profile-strip').waitFor();
 assert.equal(await page.locator('.content>.page-heading').count(),0,'The message title and description are replaced by the owned-profile row');
 const strip=page.locator('#message-profile-strip'),cards=strip.locator('.message-profile-card');
 assert.equal(await cards.count(),13);assert.equal(await strip.locator('[data-id="archived-picker-search"]').count(),0);
 const ids=await cards.evaluateAll(items=>items.map(item=>item.dataset.id));assert.deepEqual(ids.slice(0,4),['own-s1','picker-search-3','picker-search-4','own-s2'],'Active first, then descending unread with stable source-order ties');
 assert.equal(await cards.first().getAttribute('aria-pressed'),'true');assert.equal(await strip.locator('[data-id="picker-search-3"] .profile-activity-badge').innerText(),'5');
 await page.waitForFunction(()=>!document.querySelector('#message-profile-strip .message-profile-more').hidden);
 const geometry=await strip.evaluate(row=>{const visible=[...row.querySelectorAll('.message-profile-card,.message-profile-more')].filter(item=>!item.hidden).map(item=>item.getBoundingClientRect());return{row:row.getBoundingClientRect().toJSON(),cards:visible.map(box=>({top:box.top,right:box.right,bottom:box.bottom}))};});
 assert.ok(geometry.cards.every(box=>Math.abs(box.top-geometry.cards[0].top)<1&&box.right<=geometry.row.right+1),'Visible cards and overflow action stay within one measured row');
 // The same 13 cards fit once actual width allows it; count alone never folds.
 await strip.evaluate(row=>{row.style.width='10000px';});await page.waitForFunction(()=>document.querySelector('#message-profile-strip .message-profile-more').hidden);
 assert.equal(await strip.locator('.message-profile-card:visible').count(),13);
 await strip.evaluate(row=>{row.style.width='';});await page.waitForFunction(()=>!document.querySelector('#message-profile-strip .message-profile-more').hidden);
 await interact(strip.locator('[data-id="picker-search-3"]'));await page.locator('#workspace-active-profile[data-active-id="picker-search-3"]').waitFor();await page.locator('.conversation[data-id="picker-match-3"]').waitFor();
 assert.equal(await cards.first().getAttribute('data-id'),'picker-search-3','Clicking a row card activates its own conversations');assert.equal(new URL(page.url()).hash,'#messages');
 await interact(strip.locator('.message-profile-more'));await page.locator('#message-profile-filter').waitFor();
 const filter=page.locator('#message-profile-filter');assert.equal(await filter.evaluate(input=>getComputedStyle(input.parentElement).position),'sticky');
 assert.equal(await page.locator('.message-profile-popup-list .message-profile-card').count(),13);
 await filter.fill('tesztprofil 12');assert.equal(await page.locator('.message-profile-popup-list .message-profile-card:visible').count(),1);assert.equal(await filter.isVisible(),true);
 await filter.fill('nincs ilyen profil');assert.equal(await page.locator('.message-profile-popup-list .message-profile-card:visible').count(),0);assert.equal(await page.locator('.message-profile-popup [data-owned-profile-no-results]').isVisible(),true);assert.equal(await filter.isVisible(),true,'Empty results retain the filter based on the unfiltered count');
 await filter.fill('B');await interact(page.locator('.message-profile-popup-list [data-id="own-s2"]'));await page.locator('.modal').waitFor({state:'detached'});await page.locator('.conversation[data-id="picker-match-2"]').waitFor();
 assert.equal(await cards.first().getAttribute('data-id'),'own-s2');
 await interact(page.locator('#workspace-profile-switch'));await page.locator('#activation-profile-filter').waitFor();
 assert.equal(await page.locator('#activation-profile-filter').evaluate(input=>getComputedStyle(input.parentElement).position),'sticky');
 const sticky=await page.locator('#activation-profile-filter').evaluate(async input=>{const modal=input.closest('.modal');modal.scrollTop=modal.scrollHeight;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const control=input.getBoundingClientRect(),dialog=modal.getBoundingClientRect();return{scrolled:modal.scrollTop>0,inside:control.top>=dialog.top-1&&control.bottom<=dialog.bottom+1};});assert.ok(sticky.scrolled&&sticky.inside,'The title filter stays reachable while the long activation list scrolls');
 await page.locator('#activation-profile-filter').fill('tesztprofil 13');assert.equal(await page.locator('.modal .activate-option:visible').count(),1);await page.locator('#activation-profile-filter').fill('semmi találat');assert.equal(await page.locator('.modal .activate-option:visible').count(),0);assert.equal(await page.locator('#activation-profile-filter').isVisible(),true);await interact(page.locator('.modal-close'));
 await page.goto(origin+'/#searches',{waitUntil:'domcontentloaded'});await page.locator('#owned-entities-filter').waitFor();await page.locator('#owned-entities-filter').fill('tesztprofil 11');assert.equal(await page.locator('.entity-card:visible').count(),1);assert.equal(await page.locator('.entity-card:visible h3').innerText(),'Tesztprofil 11 hosszabb címmel');
 await page.evaluate(async()=>{const {STORAGE_KEY}=await import('/model.js'),raw=JSON.parse(localStorage.getItem(STORAGE_KEY)),property=raw.properties[0];for(let index=1;index<=13;index++)raw.properties.push({...property,id:'picker-property-'+index,ownerId:raw.userId,title:`Saját statisztika ${String(index).padStart(2,'0')}`,archived:false});localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));});
 await page.goto(origin+'/#insights',{waitUntil:'domcontentloaded'});await page.reload({waitUntil:'domcontentloaded'});await page.locator('#insights-profile-filter').waitFor();await page.locator('#insights-profile-filter').fill('statisztika 12');assert.deepEqual(await page.locator('#insights-property option').evaluateAll(options=>options.filter(option=>!option.hidden&&!option.disabled).map(option=>option.textContent)),['Saját statisztika 12']);
 await page.locator('#insights-profile-filter').fill('semmi találat');assert.equal(await page.locator('.insights-property-selector [data-owned-profile-no-results]').isVisible(),true);assert.equal(await page.locator('#insights-profile-filter').isVisible(),true);
 console.log(`Message profile picker ${viewport.name}: unread ordering, activation, measured overflow and unfiltered title searches including statistics passed.`);
}
const browser=await chromium.launch({headless:true});
try{
 for(const viewport of viewports){
  const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,isMobile:viewport.touch});
  await context.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//,route=>route.abort());await mockMapTiles(context);
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
  const interact=locator=>viewport.touch?locator.tap():locator.click();
  try{
   await verifyWorkspaceProfileHeader(page,viewport,interact);
   await page.evaluate(async()=>{(await import('/model.js')).model.activate('search','own-s1');});
   await page.reload({waitUntil:'domcontentloaded'});await page.locator('.messages-layout>.chat').waitFor();
   const expected=await page.evaluate(async()=>{
    const {createModel,STORAGE_KEY}=await import('/model.js');let raw;
    const model=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}},()=>new Date().toISOString());model.activate('search','own-s1');
    const first=raw.matches.find(item=>item.id==='m1');first.messages=Array.from({length:45},(_,index)=>({id:'chat-geometry-'+index,senderId:index%2?'me':'u2',text:`Üzenet ${index}: `+'A megtekintés részleteit egyeztetjük. '.repeat(3),createdAt:new Date(Date.now()-60000*(45-index)).toISOString()}));
    const property=raw.properties.find(item=>item.id==='own-p1'),search=raw.searches.find(item=>item.id==='s1');
    raw.matches.push({id:'seller-chat',propertyId:property.id,searchId:search.id,createdAt:new Date(Date.now()-86400000).toISOString(),messages:[],unread:0});
    for(const [actorKind,actorId,actorUserId] of [['property',property.id,property.ownerId],['search',search.id,search.ownerId]]){const existing=raw.decisions.find(item=>item.propertyId===property.id&&item.searchId===search.id&&item.actorKind===actorKind);if(existing)existing.liked=true;else raw.decisions.push({id:'seller-chat-'+actorKind,propertyId:property.id,searchId:search.id,actorKind,actorId,actorUserId,liked:true,createdAt:new Date().toISOString(),charged:0});}
    localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));const current=createModel(localStorage),rows=current.matches();
    return rows.map(row=>{const kind=row.property.ownerId===raw.userId?'search':'property',entity=row[kind];const ownKind=kind==='property'?'search':'property',own=row[ownKind];return{id:row.id,kind,title:entity.title,key:entity.publicListingKey,ownKind,ownTitle:own.title,ownKey:own.publicListingKey,ownId:own.id};});
   });
   await page.reload({waitUntil:'domcontentloaded'});await page.locator('.messages-layout').waitFor();await interact(page.locator('.conversation[data-id="m1"]'));
   assert.equal(await page.locator('.messages-layout>.conversation-list').count(),1);assert.equal(await page.locator('.messages-layout>.chat').count(),1,'Browser parsing keeps chat inside its white frame');
   assert.equal(await page.locator('.conversation button,.conversation a').count(),0,'Conversation-selection buttons contain no nested interactive badge or link');
   const activeRows=expected.filter(row=>row.ownKind==='search'&&row.ownId==='own-s1');
   assert.equal(await page.locator('.conversation-row .conversation-person-row .advertiser-info button').count(),activeRows.length,'Account badge buttons remain independent siblings');
   assert.equal(await page.locator('.conversation-profile-pair [data-profile-side="own"]').count(),0,'The active profile already appears in the shared header, not repeated in conversations');
   assert.equal(await page.locator('.conversation-profile>small').count(),0,'Counterpart cards have no redundant role caption');assert.equal(await page.locator('.chat-header .conversation-listing-card').count(),1);assert.equal(await page.locator('.chat-header .conversation-listing-cover').count(),1);assert.equal(await page.locator('.chat-header .conversation-listing-location').count(),1);assert.equal(await page.locator('.chat-header .conversation-listing-facts').count(),1);
   for(const row of activeRows){const entry=page.locator(`.conversation-row:has(.conversation[data-id="${row.id}"])`),anchor=entry.locator('[data-profile-side="counterpart"] .conversation-listing-link');assert.equal(await anchor.innerText(),row.title);assert.equal(await anchor.getAttribute('href'),`/${row.kind==='property'?'ingatlan':'kereses'}/${row.key}`);}
   const geometry=await page.evaluate(()=>{
    const frame=document.querySelector('.messages-layout'),chat=frame.querySelector(':scope>.chat'),header=chat.querySelector('.chat-header'),history=chat.querySelector('#chat-messages'),form=chat.querySelector('#chat-form');
    const rect=element=>{const r=element.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    return{frame:rect(frame),chat:rect(chat),header:rect(header),history:rect(history),form:rect(form),scrollHeight:history.scrollHeight,clientHeight:history.clientHeight};
   });
   assert.ok(geometry.history.y>=geometry.header.bottom-1);assert.ok(geometry.history.bottom<=geometry.form.y+1);assert.ok(geometry.form.bottom<=geometry.frame.bottom+1,'The composer stays inside the frame');assert.ok(geometry.history.right<=geometry.frame.right+1);assert.ok(geometry.scrollHeight>geometry.clientHeight+50,'Long histories scroll in their own bounded frame');
   await page.locator('#chat-messages').evaluate(element=>{element.scrollTop=element.scrollHeight;});
   await page.locator('#chat-form input').fill('Új üzenet a kereten belül <szöveg>');await interact(page.locator('#chat-form button'));await page.locator('.bubble.mine').filter({hasText:'Új üzenet a kereten belül <szöveg>'}).waitFor();
   assert.equal(await page.locator('.messages-layout>.chat #chat-messages .bubble.mine').filter({hasText:'Új üzenet a kereten belül <szöveg>'}).count(),1);
   const seller=expected.find(row=>row.id==='seller-chat');assert.equal(await page.locator('.conversation[data-id="seller-chat"]').count(),0,'The search inbox excludes a different owned property conversation');
   await interact(page.locator('#workspace-profile-switch'));await interact(page.locator('.modal [data-action="activate-one"][data-kind="property"][data-id="own-p1"]'));await page.locator('.modal').waitFor({state:'detached'});await page.locator('.conversation[data-id="seller-chat"]').waitFor();assert.equal(await page.locator('.conversation-row').count(),1);assert.equal(await page.locator('.conversation[data-id="m1"]').count(),0);await interact(page.locator('.conversation[data-id="seller-chat"]'));assert.equal(await page.locator('.chat-header [data-profile-side="counterpart"] .conversation-listing-link').getAttribute('href'),`/kereses/${seller.key}`);assert.equal(await page.locator('.chat-header [data-profile-side="counterpart"] .conversation-listing-link').innerText(),seller.title);
   await interact(page.locator('.chat-header [data-action="contact"]'));assert.equal(await page.locator('.modal .matched-listing-link').getAttribute('href'),`/kereses/${seller.key}`);assert.equal(await page.locator('.modal [data-action="open-chat"][data-id="seller-chat"]').count(),1);await interact(page.locator('.modal-close'));
   await interact(page.locator('#workspace-profile-switch'));await interact(page.locator('.modal [data-action="activate-one"][data-kind="search"][data-id="own-s1"]'));await page.locator('.modal').waitFor({state:'detached'});
   await page.goto(origin+'/#matches',{waitUntil:'domcontentloaded'});await page.locator('.match-card').first().waitFor();
   for(const row of expected){const anchor=page.locator(`.match-card .matched-listing-link[href="/${row.kind==='property'?'ingatlan':'kereses'}/${row.key}"]`);assert.equal(await anchor.count(),row.ownKind==='search'&&row.ownId==='own-s1'?1:0);if(await anchor.count())assert.match(await anchor.evaluate(element=>getComputedStyle(element).textDecorationLine),/underline/);}
   await page.evaluate(async()=>{(await import('/model.js')).model.activate('property','own-p1');});await page.reload({waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile[data-active-kind="property"]').waitFor();assert.equal(await page.locator('.match-card').count(),1);assert.equal(await page.locator('.match-card .matched-listing-link').getAttribute('href'),`/kereses/${seller.key}`);
   await page.goto(origin+'/#messages',{waitUntil:'domcontentloaded'});await page.locator('.messages-layout').waitFor();assert.equal(await page.locator('.conversation-row').count(),1,'Only the active property conversation is returned');assert.equal(await page.locator('.conversation[data-id="seller-chat"]').count(),1);
   await page.evaluate(async()=>{(await import('/model.js')).model.activate('search','own-s1');});
   // A new reciprocal decision exercises the actual confirmation dialog.
   await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.locator('#candidate').waitFor();await interact(page.locator('.discovery-decision-dock [data-action="like"]'));await page.getByRole('heading',{name:'Kölcsönös az érdeklődés!',exact:true}).waitFor();
   const modal=page.locator('.match-celebrate');assert.equal(await modal.locator('.match-connection-art [data-icon="contact"]').count(),1);assert.equal(await modal.locator('.match-hearts').count(),0);assert.equal(await modal.locator('p').innerText(),'Beszéljétek meg a következő lépést!');
   const actions=await modal.locator('.match-celebrate-actions>.btn').evaluateAll(items=>items.map(item=>{const r=item.getBoundingClientRect();return{x:r.x,y:r.y,height:r.height,bottom:r.bottom};}));assert.equal(actions.length,2);if(Math.abs(actions[0].y-actions[1].y)<2)assert.ok(Math.abs(actions[0].bottom-actions[1].bottom)<2,'Side-by-side confirmation buttons align');
   const connectedId=await modal.locator('[data-action="open-chat"]').getAttribute('data-id'),partner=await page.evaluate(async id=>(await import('/model.js')).model.matches({activeOnly:true}).find(row=>row.id===id)?.partner,connectedId);assert.ok(partner?.phone&&partner.email,'The confirmed mutual match has authorized contact details');
   assert.equal(await modal.locator('a[href^="tel:"]').getAttribute('href'),'tel:'+partner.phone);assert.equal(await modal.locator('a[href^="mailto:"]').getAttribute('href'),'mailto:'+partner.email);assert.equal(await modal.getByRole('button',{name:'Üzenet küldése',exact:true}).count(),1);
   const contactBounds=await modal.locator('.matched-contact-method').evaluateAll(items=>items.map(element=>{const box=element.getBoundingClientRect();return{left:box.left,right:box.right,width:box.width,viewport:innerWidth};}));for(const box of contactBounds)assert.ok(box.width>100&&box.left>=0&&box.right<=box.viewport+1,'Each contact method stays visible inside the popup');
   await interact(modal.getByRole('button',{name:'Üzenet küldése',exact:true}));await page.locator('#chat-form').waitFor();assert.equal(new URL(page.url()).hash,'#messages');
   await verifyMessageProfilePicker(page,viewport,interact);
   assert.deepEqual(errors,[]);console.log(`Conversation layout ${viewport.name}: compact counterpart cards, bounded scrolling messages/composer, exact buyer/seller links, immediate phone/email choice and chat action passed.`);
  }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`conversation-layout-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}finally{await context.close();}
 }
}finally{await browser.close();}
