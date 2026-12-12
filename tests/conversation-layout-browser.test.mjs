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
async function verifySquareProfileCards(cards,viewport){
 const expectedSize=viewport.width<=720?104:112;
 const actual=await cards.evaluateAll(elements=>elements.filter(element=>!element.hidden).map(element=>{
  const box=element.getBoundingClientRect(),title=element.querySelector('.message-profile-title'),icon=element.querySelector('.message-profile-icon'),state=element.querySelector('.message-profile-state'),style=getComputedStyle(element),titleStyle=getComputedStyle(title),titleBox=title.getBoundingClientRect(),iconBox=icon.getBoundingClientRect();
  return{id:element.dataset.id,kind:element.dataset.kind,active:element.getAttribute('aria-pressed')==='true',width:box.width,height:box.height,background:style.backgroundColor,border:style.borderTopColor,titleClamp:titleStyle.webkitLineClamp,titleWhiteSpace:titleStyle.whiteSpace,titleHeight:titleBox.height,lineHeight:parseFloat(titleStyle.lineHeight),titleInside:titleBox.left>=box.left&&titleBox.right<=box.right&&titleBox.top>=box.top&&titleBox.bottom<=box.bottom,iconLabel:icon.getAttribute('aria-label'),iconRole:icon.getAttribute('role'),iconPaths:[...icon.querySelectorAll('svg path')].map(path=>path.getAttribute('d')).join(' '),iconVisible:iconBox.width>0&&iconBox.height>0,activeLabel:state.textContent.trim()};
 }));
 assert.ok(actual.length>0,'There is at least one visible owned profile card');
 for(const card of actual){
  assert.ok(Math.abs(card.width-card.height)<1,`Profile ${card.id} has an actual square border box`);assert.ok(Math.abs(card.width-expectedSize)<1,`Profile ${card.id} uses the compact ${expectedSize}px square`);
  assert.equal(card.titleClamp,'2');assert.notEqual(card.titleWhiteSpace,'nowrap');assert.ok(card.titleHeight<=card.lineHeight*2+1&&card.titleInside,'A title occupies at most two lines inside its card');
  assert.equal(card.iconRole,'img');assert.equal(card.iconLabel,card.kind==='property'?'Ingatlan':'Keresés');assert.ok(card.iconVisible,'Every profile has a visible semantic kind icon');assert.match(card.iconPaths,card.kind==='property'?/^M3 10 12 3l9 7/:/^M21 21l-4\.4-4\.4/,'The icon drawing matches the profile kind');
  assert.equal(card.activeLabel,card.active?'Aktív profil':'','The active profile is explicitly identified');
  if(card.active){assert.ok(['rgb(255, 244, 223)','rgb(255, 237, 200)'].includes(card.background),'Active and hovered active cards use an amber background');assert.ok(['rgb(200, 135, 50)','rgb(174, 107, 33)'].includes(card.border),'Active cards use an amber frame');}
 }
 return actual;
}
async function verifySwitchCards(page,expected){
 const progress=page.locator('#active-profile-progress');await progress.waitFor({state:'visible'});
 assert.equal(await progress.getAttribute('role'),'dialog');assert.equal(await progress.getAttribute('aria-modal'),'true');assert.equal(await progress.getAttribute('aria-busy'),'true');assert.equal(await progress.getAttribute('aria-labelledby'),'active-profile-progress-title');
 assert.equal(await progress.locator('button,[data-action="close"],.modal-close').count(),0,'The switching dialog has no close control');assert.equal(await progress.locator('.active-profile-switch-card').count(),2);
 for(const [side,profile]of Object.entries(expected)){
  const card=progress.locator(`[data-profile-side="${side}"]`);assert.equal(await card.getAttribute('data-profile-kind'),profile.kind);assert.equal(await card.getAttribute('data-profile-id'),profile.id);assert.equal(await card.locator('.active-profile-switch-name').innerText(),profile.title);assert.equal(await card.locator('.active-profile-switch-location').innerText(),profile.location);
  assert.equal(await card.locator('.active-profile-switch-facts').innerText(),profile.facts,'The mini-card keeps the actual owned profile facts');assert.equal(await card.locator('.active-profile-switch-kind').innerText(),profile.kind==='property'?'Ingatlan':'Keresés');
  assert.match(await card.locator('.active-profile-switch-kind-icon path').getAttribute('d'),profile.kind==='property'?/^M3 10 12 3l9 7/:/^M21 21l-4\.4-4\.4/);
  assert.equal(await card.locator('.active-profile-switch-photo').count(),profile.kind==='property'?1:0);if(profile.kind==='property')assert.equal(await card.locator('.active-profile-switch-photo').getAttribute('src'),profile.image,'The property mini-card uses its own thumbnail');
 }
 const layout=await progress.evaluate(root=>{
  const panel=root.querySelector('.active-profile-progress-dialog').getBoundingClientRect(),old=root.querySelector('[data-profile-side="old"]').getBoundingClientRect(),next=root.querySelector('[data-profile-side="new"]').getBoundingClientRect();return{panel:panel.toJSON(),old:old.toJSON(),next:next.toJSON(),width:innerWidth,height:innerHeight};
 });
 assert.ok(Math.abs((layout.panel.left+layout.panel.right)/2-layout.width/2)<1&&Math.abs((layout.panel.top+layout.panel.bottom)/2-layout.height/2)<1,'The independent dialog is centered in both viewport axes');assert.ok(layout.panel.left>=0&&layout.panel.right<=layout.width&&layout.panel.top>=0&&layout.panel.bottom<=layout.height,'The complete switching dialog fits the viewport');assert.ok(layout.old.right<layout.next.left&&Math.abs(layout.old.top-layout.next.top)<1,'The previous profile stays left and the next profile stays right at every size');
 assert.equal(await progress.locator('[data-profile-side="new"]').evaluate(element=>getComputedStyle(element).filter),'grayscale(1)','The target profile stays gray until acknowledgement');
 return progress;
}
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
 await finishProfileSwitch(page);
 assert.equal(new URL(page.url()).hash,'#insights','Switching the common header preserves the current workspace page');assert.equal(await page.locator('#workspace-active-profile').getAttribute('data-active-kind'),'property');
 await interact(page.locator('#workspace-active-profile [data-action="activate"]'));await interact(page.locator('.modal [data-action="activate-one"][data-kind="search"][data-id="own-s1"]'));await page.locator('.modal').waitFor({state:'detached'});
 await page.locator('#workspace-active-profile[data-active-kind="search"][data-active-id="own-s1"]').waitFor();
 await finishProfileSwitch(page);
 assert.equal(new URL(page.url()).hash,'#insights');assert.equal(await page.locator('#workspace-active-profile').getAttribute('data-active-id'),'own-s1');
 await page.goto(origin+'/#settings',{waitUntil:'domcontentloaded'});await page.locator('#profile-form').waitFor();
 const settingsForm=await page.locator('#profile-form').elementHandle(),settingsSwitch=await page.locator('#workspace-profile-switch').elementHandle();
 const expectedSwitch=await page.evaluate(async()=>{
  const {model}=await import('/model.js'),{getLocation}=await import('/locations.js'),snapshot=model.getState(),old=snapshot.searches.find(profile=>profile.id===snapshot.active.id),next=snapshot.properties.find(profile=>profile.id==='own-p1'),location=profile=>(profile.locationIds||[profile.locationId]).map(getLocation).filter(Boolean).map(place=>place.label).join(', ');
  return{old:{kind:'search',id:old.id,title:old.title,location:location(old),facts:'Lakás · 55–85 M Ft · 50–85 m² · 2–4 szoba'},new:{kind:'property',id:next.id,title:next.title,location:location(next),facts:'Lakás · 67,9 M Ft · 58 m² · 2 szoba',image:next.images[0]}};
 });
 await page.evaluate(async()=>{const {model}=await import('/model.js'),activate=model.activate;const pending=new Promise(resolve=>{globalThis.finishSettingsProfileActivation=resolve;});model.activate=async(...args)=>{await pending;model.activate=activate;return activate(...args);};});
 await page.locator('#f-name').fill('Még nem mentett profilnév');await interact(page.locator('#workspace-profile-switch'));const activationDialog=await page.locator('.modal').elementHandle(),bodyOverflowBefore=await page.evaluate(()=>document.body.style.overflow);
 // Trigger the ordinary activation action while the preserved editor owns
 // focus, so the independent overlay must restore the same input and caret.
 await page.evaluate(()=>{const input=document.getElementById('f-name');input.focus();input.setSelectionRange(3,8);document.querySelector('.modal [data-action="activate-one"][data-kind="property"][data-id="own-p1"]').click();});
 const switching=await verifySwitchCards(page,expectedSwitch);assert.equal(await switching.evaluate(element=>document.activeElement===element),true);assert.equal(await activationDialog.evaluate(element=>element.isConnected),true,'Progress preserves the existing activation dialog while the request is pending');
 await page.keyboard.press('Escape');await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');await interact(switching,{position:{x:2,y:2}});assert.equal(await switching.isVisible(),true,'Escape, keyboard traversal and the backdrop cannot dismiss a switch');assert.equal(await switching.evaluate(element=>document.activeElement===element),true,'Keyboard focus stays in the switching dialog');assert.equal(await activationDialog.evaluate(element=>element.isConnected),true,'Backdrop and Escape never dismiss the underlying dialog');
 const progressPanel=switching.locator('.active-profile-progress-dialog'),panelMaxHeight=await progressPanel.evaluate(element=>element.style.maxHeight),backgroundScroll=await page.evaluate(()=>document.scrollingElement.scrollTop);
 assert.equal(await page.evaluate(()=>document.body.style.overflow),'hidden','The underlying page stays locked while the switching dialog is open');assert.equal(await switching.evaluate(element=>getComputedStyle(element).touchAction),'pan-y');assert.equal(await progressPanel.evaluate(element=>getComputedStyle(element).overscrollBehaviorY),'contain');
 await progressPanel.evaluate(element=>{element.style.maxHeight='180px';element.scrollTop=0;});assert.equal(await progressPanel.evaluate(element=>element.scrollHeight>element.clientHeight),true,'The short dialog has real overflow');await page.keyboard.press('PageDown');await page.waitForFunction(()=>document.querySelector('.active-profile-progress-dialog').scrollTop>0);assert.equal(await switching.evaluate(element=>document.activeElement===element),true);assert.equal(await page.evaluate(()=>document.scrollingElement.scrollTop),backgroundScroll,'Page Down scrolls the dialog while the background stays still');await progressPanel.evaluate((element,maxHeight)=>{element.style.maxHeight=maxHeight;},panelMaxHeight);
 await page.locator('#f-name').evaluate(element=>element.focus());await page.keyboard.type('blokkolt');assert.equal(await page.locator('#f-name').inputValue(),'Még nem mentett profilnév','Background input cannot be edited during the switch');
 await page.evaluate(()=>{globalThis.finishSettingsProfileActivation();delete globalThis.finishSettingsProfileActivation;});await page.locator('.modal').waitFor({state:'detached'});await page.locator('#active-profile-progress.is-complete').waitFor();assert.equal(await switching.getAttribute('aria-busy'),'false');
 await page.locator('#workspace-active-profile[data-active-kind="property"][data-active-id="own-p1"]').waitFor();assert.equal(new URL(page.url()).hash,'#settings');assert.equal(await settingsForm.evaluate(element=>element.isConnected),true,'Switching the profile retains the unsaved settings form');assert.equal(await settingsSwitch.evaluate(element=>element.isConnected),true,'The header switch remains the same interactive node');assert.equal(await page.locator('#f-name').inputValue(),'Még nem mentett profilnév');
 // Finish the actual CSS transitions explicitly before sampling their final
 // colors; the separate browser-clock helper advances only the dismiss timer.
 const animations=await switching.locator('.active-profile-switch-card').evaluateAll(elements=>elements.map(element=>({side:element.dataset.profileSide,animations:element.getAnimations().map(animation=>({duration:animation.effect.getTiming().duration,filters:animation.effect.getKeyframes().map(frame=>frame.filter)}))})));
 for(const {side,animations:effects}of animations){const filters=side==='old'?['grayscale(0)','grayscale(1)']:['grayscale(1)','grayscale(0)'];assert.ok(effects.some(effect=>typeof effect.duration==='number'&&Math.abs(effect.duration-2000)<1&&effect.filters[0]===filters[0]&&effect.filters.at(-1)===filters[1]),`The ${side} profile has a real two-second grayscale animation in the correct direction`);}
 await switching.evaluate(root=>{for(const element of root.querySelectorAll('.active-profile-switch-card'))for(const animation of element.getAnimations())animation.finish();});assert.equal(await switching.locator('[data-profile-side="old"]').evaluate(element=>getComputedStyle(element).filter),'grayscale(1)');assert.equal(await switching.locator('[data-profile-side="new"]').evaluate(element=>getComputedStyle(element).filter),'grayscale(0)');await finishProfileSwitch(page);
 assert.equal(await page.evaluate(()=>document.body.style.overflow),bodyOverflowBefore,'Dismissal restores the original body overflow');
 assert.deepEqual(await page.locator('#f-name').evaluate(element=>({focused:document.activeElement===element,start:element.selectionStart,end:element.selectionEnd})),{focused:true,start:3,end:8},'After animation, focus and the selection return to the preserved editor input');
 // End the dirty-settings scenario with a fresh document: changing only the
 // hash can preserve that form while the next workspace view loads.
 await page.evaluate(async()=>{(await import('/model.js')).model.activate('search','own-s1');});
 await page.goto(origin+'/#messages',{waitUntil:'domcontentloaded'});await page.reload({waitUntil:'domcontentloaded'});await interact(page.locator('.conversation[data-id="m1"]'));await page.locator('#chat-form').waitFor();const chatForm=await page.locator('#chat-form').elementHandle();
 await page.locator('#chat-form input').fill('Még el nem küldött saját üzenet');await interact(page.locator('#workspace-profile-switch'));await interact(page.locator('.modal [data-action="activate-one"][data-kind="property"][data-id="own-p1"]'));await page.locator('.modal').waitFor({state:'detached'});
 await page.locator('#workspace-active-profile[data-active-kind="property"][data-active-id="own-p1"]').waitFor();assert.equal(new URL(page.url()).hash,'#messages');assert.equal(await chatForm.evaluate(element=>element.isConnected),false,'A profile switch removes the old conversation composer instead of retaining a cross-profile send target');assert.equal(await page.locator('#chat-form,.conversation-row').count(),0);
 await finishProfileSwitch(page);
}
async function verifyMessageProfilePicker(page,viewport,interact){
 // Build enough owned profiles to test width-driven folding and an unfiltered
 // title-search threshold, with real demo matches behind inactive unread counts.
 await page.evaluate(async()=>{
  const {createModel,STORAGE_KEY}=await import('/model.js');let raw;
  const demo=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}},()=>new Date().toISOString());demo.activate('search','own-s1');
  const search=raw.searches.find(item=>item.id==='own-s1'),property=raw.properties.find(item=>item.ownerId!==raw.userId),ownProperty=raw.properties.find(item=>item.ownerId===raw.userId);
  raw.searches=raw.searches.filter(item=>item.ownerId!==raw.userId);raw.properties=raw.properties.filter(item=>item.ownerId!==raw.userId);raw.matches=[];raw.decisions=[];
  for(let index=1;index<=13;index++){
   const id=index===1?'own-s1':index===2?'own-s2':'picker-search-'+index,title=index===1?'A':index===2?'B':index===3?'C':index===4?'D':`Tesztprofil ${String(index).padStart(2,'0')} hosszabb címmel`;
   raw.searches.push({...search,id,title,ownerId:raw.userId,archived:false});
   if(index<2||index>4)continue;
   const count=index===2?2:5,matchId='picker-match-'+index;
   raw.matches.push({id:matchId,propertyId:property.id,searchId:id,createdAt:new Date().toISOString(),messages:Array.from({length:count},(_,messageIndex)=>({id:matchId+'-message-'+messageIndex,senderId:property.ownerId,text:`${title} profil beérkezett üzenete ${messageIndex}`,createdAt:new Date().toISOString(),readAt:null}))});
   for(const [actorKind,actorId,actorUserId]of[['property',property.id,property.ownerId],['search',id,raw.userId]])raw.decisions.push({id:matchId+'-'+actorKind,propertyId:property.id,searchId:id,actorKind,actorId,actorUserId,liked:true,createdAt:new Date().toISOString(),charged:0});
  }
  raw.properties.push({...ownProperty,id:'picker-property',title:'Saját eladó lakás',ownerId:raw.userId,archived:false});
  raw.searches.push({...search,id:'archived-picker-search',title:'Archivált profil',ownerId:raw.userId,archived:true});localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));
 });
 // Raw localStorage fixtures require a fresh model; a hash-only visit can
 // keep the previous document's in-memory demo instance alive.
 await page.goto(origin+'/#messages',{waitUntil:'domcontentloaded'});await page.reload({waitUntil:'domcontentloaded'});await page.locator('#message-profile-strip').waitFor();
 assert.equal(await page.locator('.content>.page-heading').count(),0,'The message title and description are replaced by the owned-profile row');
 const strip=page.locator('#message-profile-strip'),cards=strip.locator('.message-profile-card');
 assert.equal(await cards.count(),14);assert.equal(await strip.locator('[data-id="archived-picker-search"]').count(),0);
 const ids=await cards.evaluateAll(items=>items.map(item=>item.dataset.id));assert.deepEqual(ids.slice(0,4),['own-s1','picker-search-3','picker-search-4','own-s2'],'Active first, then descending unread with stable source-order ties');
 assert.equal(await cards.first().getAttribute('aria-pressed'),'true');assert.equal(await strip.locator('[data-id="picker-search-3"] .profile-activity-badge').innerText(),'5');
 await page.waitForFunction(()=>!document.querySelector('#message-profile-strip .message-profile-more').hidden);
 await verifySquareProfileCards(cards,viewport);
 const geometry=await strip.evaluate(row=>{const visible=[...row.querySelectorAll('.message-profile-card,.message-profile-more')].filter(item=>!item.hidden).map(item=>item.getBoundingClientRect());return{row:row.getBoundingClientRect().toJSON(),scrollWidth:row.scrollWidth,clientWidth:row.clientWidth,cards:visible.map(box=>({left:box.left,top:box.top,right:box.right,bottom:box.bottom,width:box.width,height:box.height}))};});
 assert.ok(geometry.cards.every(box=>Math.abs(box.top-geometry.cards[0].top)<1&&box.left>=geometry.row.left-1&&box.right<=geometry.row.right+1&&Math.abs(box.width-box.height)<1),'Visible square cards and square overflow action stay within one measured row');assert.ok(geometry.scrollWidth<=geometry.clientWidth+1,'The profile row requires no horizontal scrolling');
 // The same profiles fit once actual width allows it; count alone never folds.
 await strip.evaluate(row=>{row.style.width='10000px';});await page.waitForFunction(()=>document.querySelector('#message-profile-strip .message-profile-more').hidden);
 assert.equal(await strip.locator('.message-profile-card:visible').count(),14);const expanded=await verifySquareProfileCards(cards,viewport);assert.ok(expanded.some(card=>card.id==='picker-search-12'&&card.titleHeight>card.lineHeight*1.5),'A longer title visibly wraps onto its second line');assert.ok(expanded.some(card=>card.kind==='property'),'The row also exercises the property icon');
 await strip.evaluate(row=>{row.style.width='';});await page.waitForFunction(()=>!document.querySelector('#message-profile-strip .message-profile-more').hidden);
 const third=strip.locator('[data-id="picker-search-3"]');if(await third.isVisible())await interact(third);else{await interact(strip.locator('.message-profile-more'));await interact(page.locator('.message-profile-popup-list [data-id="picker-search-3"]'));}await page.locator('#workspace-active-profile[data-active-id="picker-search-3"]').waitFor();await page.locator('.conversation[data-id="picker-match-3"]').waitFor();await finishProfileSwitch(page);
 assert.equal(await cards.first().getAttribute('data-id'),'picker-search-3','Clicking a row card activates its own conversations');assert.equal(new URL(page.url()).hash,'#messages');
 await interact(strip.locator('.message-profile-more'));await page.locator('#message-profile-filter').waitFor();
 const filter=page.locator('#message-profile-filter');assert.equal(await filter.evaluate(input=>getComputedStyle(input.parentElement).position),'sticky');
 const popupCards=page.locator('.message-profile-popup-list .message-profile-card');assert.equal(await popupCards.count(),14);const popup=await verifySquareProfileCards(popupCards,viewport);assert.ok(popup.some(card=>card.kind==='property'),'The overflow picker also shows the property kind icon');
 await filter.fill('tesztprofil 12');assert.equal(await page.locator('.message-profile-popup-list .message-profile-card:visible').count(),1);assert.equal(await filter.isVisible(),true);
 await filter.fill('nincs ilyen profil');assert.equal(await page.locator('.message-profile-popup-list .message-profile-card:visible').count(),0);assert.equal(await page.locator('.message-profile-popup [data-owned-profile-no-results]').isVisible(),true);assert.equal(await filter.isVisible(),true,'Empty results retain the filter based on the unfiltered count');
 await filter.fill('B');await interact(page.locator('.message-profile-popup-list [data-id="own-s2"]'));await page.locator('.modal').waitFor({state:'detached'});await page.locator('.conversation[data-id="picker-match-2"]').waitFor();
 await finishProfileSwitch(page);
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
  const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,isMobile:viewport.touch,reducedMotion:'no-preference'});
  await context.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//,route=>route.abort());await mockMapTiles(context);
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
  await installProfileSwitchClock(page);
  const interact=(locator,options)=>viewport.touch?locator.tap(options):locator.click(options);
  try{
   await verifyWorkspaceProfileHeader(page,viewport,interact);
   await page.evaluate(async()=>{(await import('/model.js')).model.activate('search','own-s1');});
   await page.reload({waitUntil:'domcontentloaded'});await page.locator('#message-profile-strip').waitFor();assert.equal(await page.locator('#chat-form').count(),0);
   const expected=await page.evaluate(async()=>{
    const {createModel,STORAGE_KEY}=await import('/model.js');let raw;
    const model=createModel({getItem:()=>null,setItem:(_key,value)=>{raw=JSON.parse(value);}},()=>new Date().toISOString());model.activate('search','own-s1');
    const now=Date.now(),first=raw.matches.find(item=>item.id==='m1');first.messages=Array.from({length:45},(_,index)=>({id:'chat-geometry-'+index,senderId:index%2?'me':'u2',text:`Üzenet ${index}: `+'A megtekintés részleteit egyeztetjük. '.repeat(3),createdAt:new Date(now-60000*(45-index)).toISOString(),readAt:null}));
    const property=raw.properties.find(item=>item.id==='own-p1'),search=raw.searches.find(item=>item.id==='s1'),base=raw.properties.find(item=>item.id===first.propertyId);
    const add=(id,propertyId,searchId,messages)=>{
     raw.matches.push({id,propertyId,searchId,createdAt:new Date(now-86400000).toISOString(),messages});const pairedProperty=raw.properties.find(item=>item.id===propertyId),pairedSearch=raw.searches.find(item=>item.id===searchId);
     for(const [actorKind,actorId,actorUserId]of[['property',propertyId,pairedProperty.ownerId],['search',searchId,pairedSearch.ownerId]]){const existing=raw.decisions.find(item=>item.propertyId===propertyId&&item.searchId===searchId&&item.actorKind===actorKind);if(existing)existing.liked=true;else raw.decisions.push({id:id+'-'+actorKind,propertyId,searchId,actorKind,actorId,actorUserId,liked:true,createdAt:new Date(now).toISOString(),charged:0});}
    };
    // Use deliberately unsorted received/sent arrays: list order follows the
    // actual latest timestamp, never a match creation date or array position.
    for(const [id,title]of[['newest-property','A legfrissebb kapott egyeztetés otthona'],['sent-property','A legfrissebb elküldött egyeztetés otthona'],['empty-property','Még nem megkezdett kapcsolat']])raw.properties.push({...base,id,title});
    add('newest-received','newest-property','own-s1',[{id:'newest-received-1',senderId:base.ownerId,text:'Legfrissebb kapott üzenet',createdAt:new Date(now-10000).toISOString(),readAt:null},{id:'newest-received-2',senderId:base.ownerId,text:'Régebbi kapott üzenet',createdAt:new Date(now-500000).toISOString(),readAt:null},{id:'old-sent-after-new',senderId:'me',text:'Régi saját üzenet az utolsó tömbelemben',createdAt:new Date(now-900000).toISOString(),readAt:null}]);
    add('newest-sent','sent-property','own-s1',[{id:'sent-old-received',senderId:base.ownerId,text:'Már olvasott előzmény',createdAt:new Date(now-600000).toISOString(),readAt:new Date(now-500000).toISOString()},{id:'sent-new',senderId:'me',text:'Legfrissebb elküldött üzenet',createdAt:new Date(now-20000).toISOString(),readAt:null}]);
    add('buyer-empty-chat','empty-property','own-s1',[]);add('seller-chat',property.id,search.id,[]);
    localStorage.setItem(STORAGE_KEY,JSON.stringify(raw));const current=createModel(localStorage),rows=current.matches();
    return rows.map(row=>{const kind=row.property.ownerId===raw.userId?'search':'property',entity=row[kind],ownKind=kind==='property'?'search':'property',own=row[ownKind],latest=[...(row.messages||[])].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))[0];return{id:row.id,kind,title:entity.title,key:entity.publicListingKey,ownKind,ownTitle:own.title,ownKey:own.publicListingKey,ownId:own.id,partner:row.partner.name,unread:row.unread,latestAt:latest?.createdAt||null,latestText:latest?.text||null};});
   });
   await page.goto(origin+'/#messages',{waitUntil:'domcontentloaded'});await page.reload({waitUntil:'domcontentloaded'});await page.locator('.messages-inbox').waitFor();
   const activeRows=expected.filter(row=>row.ownKind==='search'&&row.ownId==='own-s1'&&row.latestAt).sort((a,b)=>Date.parse(b.latestAt)-Date.parse(a.latestAt));
   assert.deepEqual(await page.locator('.conversation').evaluateAll(rows=>rows.map(row=>row.dataset.id)),activeRows.map(row=>row.id),'The list has one row per nonempty active-profile chat, newest received or sent timestamp first');assert.deepEqual(activeRows.map(row=>row.id),['newest-received','newest-sent','m1']);
   assert.equal(await page.locator('#chat-form,.chat').count(),0,'The default list never mounts a composer or selects a thread');assert.equal(await page.locator('.conversation button,.conversation a').count(),0,'The row-selection action has no nested interactive descendants');
   assert.equal(await page.locator('.conversation-profile-pair [data-profile-side="own"]').count(),0,'The active profile already appears in the shared header');
   for(const row of activeRows){
    const entry=page.locator(`.conversation-row[data-conversation-id="${row.id}"]`),title=entry.locator('.conversation-listing-link'),person=entry.locator('.conversation-person-label'),time=entry.locator('time.conversation-time'),unread=entry.locator('.conversation-unread');assert.equal(await title.innerText(),row.title,'The opposite advertisement is the main identity');assert.equal(await title.getAttribute('href'),`/${row.kind==='property'?'ingatlan':'kereses'}/${row.key}`);assert.equal(await entry.locator('.conversation-kind').innerText(),row.kind==='property'?'Ingatlan':'Keresés');assert.ok((await person.innerText()).includes(row.partner),'The human contact stays visible');assert.equal(await entry.locator('.conversation-preview').textContent(),row.latestText,'The preview follows the latest actual message');assert.equal(Date.parse(await time.getAttribute('datetime')),Date.parse(row.latestAt),'Each row displays the latest received or sent time');assert.equal(await time.innerText(),await page.evaluate(value=>new Date(value).toLocaleString('hu-HU',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}),row.latestAt));assert.equal(await unread.isHidden(),row.unread===0);if(row.unread){assert.equal(await unread.innerText(),String(row.unread),'Unread badges contain the actual received count');assert.equal(await unread.getAttribute('aria-label'),row.unread+' olvasatlan üzenet');}
    assert.equal(await person.locator('.advertiser-info button').count(),1,'The account-type disclosure remains separate from the row selection action');const geometry=await entry.evaluate(element=>{const box=element.getBoundingClientRect(),title=element.querySelector('.conversation-listing-link'),titleBox=title.getBoundingClientRect(),person=element.querySelector('.conversation-person-label'),personBox=person.getBoundingClientRect(),summary=element.querySelector('.conversation-summary').getBoundingClientRect(),clock=element.querySelector('time').getBoundingClientRect();return {width:box.width,inside:element.scrollWidth<=element.clientWidth+1&&box.left>=0&&box.right<=innerWidth+1,personBelow:personBox.top>=summary.bottom-1&&personBox.top>titleBox.bottom,personLeft:Math.abs(personBox.left-element.querySelector('.conversation-context').getBoundingClientRect().left)<1,personInside:personBox.bottom<=box.bottom,clockInside:clock.left>=box.left&&clock.right<=box.right,titleSize:parseFloat(getComputedStyle(title).fontSize),personSize:parseFloat(getComputedStyle(person).fontSize)};});assert.ok(geometry.inside&&geometry.personBelow&&geometry.personLeft&&geometry.personInside&&geometry.clockInside,'The smaller person stays at the lower left and the time fits the row');assert.ok(geometry.titleSize>=geometry.personSize+2,'Advertisement identity has a larger type size than the human contact');
   }
   const rowBoxes=await page.locator('.messages-inbox>.conversation-row').evaluateAll(rows=>rows.map(row=>{const box=row.getBoundingClientRect();return {left:box.left,right:box.right,top:box.top,bottom:box.bottom};}));assert.ok(rowBoxes.every((box,index)=>Math.abs(box.left-rowBoxes[0].left)<1&&Math.abs(box.right-rowBoxes[0].right)<1&&(!index||box.top>=rowBoxes[index-1].bottom-1)),'Every conversation occupies its own full-width list row');
   const unreadBefore=await page.evaluate(async()=> (await import('/model.js')).model.matches({activeOnly:true}).map(row=>({id:row.id,unread:row.unread})));assert.equal(unreadBefore.find(row=>row.id==='newest-received').unread,2,'Opening the list leaves both received messages unread');
   await page.reload({waitUntil:'domcontentloaded'});await page.locator('.messages-inbox').waitFor();assert.deepEqual(await page.evaluate(async()=> (await import('/model.js')).model.matches({activeOnly:true}).map(row=>({id:row.id,unread:row.unread}))),unreadBefore,'Refreshing the list never acknowledges messages');
   await interact(page.locator('.conversation[data-id="m1"]'));await page.locator('#chat-form').waitFor();assert.equal(new URL(page.url()).hash,'#messages/chat/m1');assert.equal(await page.locator('.messages-inbox,.conversation-row').count(),0,'Opening a row shows one standalone chat');
   assert.equal(await page.locator('.messages-layout>.chat').count(),1,'Browser parsing keeps the standalone chat inside its white frame');
   assert.equal(await page.locator('.conversation-profile>small').count(),0,'Counterpart cards have no redundant role caption');for(const selector of ['.conversation-listing-card','.conversation-listing-cover','.conversation-listing-location','.conversation-listing-facts'])assert.equal(await page.locator('.chat-header '+selector).count(),1);
   const first=activeRows.find(row=>row.id==='m1');assert.equal(await page.locator('.chat-header .conversation-listing-link').innerText(),first.title);assert.equal(await page.locator('.chat-header .conversation-listing-link').getAttribute('href'),`/ingatlan/${first.key}`);
   const geometry=await page.evaluate(()=>{
    const frame=document.querySelector('.messages-layout'),chat=frame.querySelector(':scope>.chat'),header=chat.querySelector('.chat-header'),history=chat.querySelector('#chat-messages'),form=chat.querySelector('#chat-form'),rect=element=>{const r=element.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    return{frame:rect(frame),chat:rect(chat),header:rect(header),history:rect(history),form:rect(form),scrollHeight:history.scrollHeight,clientHeight:history.clientHeight};
   });
   assert.ok(geometry.history.y>=geometry.header.bottom-1);assert.ok(geometry.history.bottom<=geometry.form.y+1);assert.ok(geometry.form.bottom<=geometry.frame.bottom+1,'The composer stays inside the frame');assert.ok(geometry.history.right<=geometry.frame.right+1);assert.ok(geometry.scrollHeight>geometry.clientHeight+50,'Long histories scroll in their own bounded frame');
   await page.locator('#chat-messages').evaluate(element=>{element.scrollTop=element.scrollHeight;});await page.locator('#chat-form input').fill('Új üzenet a kereten belül <szöveg>');await interact(page.locator('#chat-form button'));await page.locator('.bubble.mine').filter({hasText:'Új üzenet a kereten belül <szöveg>'}).waitFor();assert.equal(await page.locator('.messages-layout>.chat #chat-messages .bubble.mine').filter({hasText:'Új üzenet a kereten belül <szöveg>'}).count(),1);
   // Native Back and Forward retain the exact thread route; refresh and the
   // explicit control both have a deterministic route back to the list.
   await page.goBack();await page.locator('.messages-inbox').waitFor();assert.equal(new URL(page.url()).hash,'#messages');assert.equal(await page.locator('#chat-form').count(),0);assert.equal(await page.locator('.conversation').first().getAttribute('data-id'),'m1','Sending moves the thread to the top');
   await page.goForward();await page.locator('#chat-form').waitFor();assert.equal(new URL(page.url()).hash,'#messages/chat/m1');await page.reload({waitUntil:'domcontentloaded'});await page.locator('#chat-form').waitFor();assert.equal(await page.locator('#chat-messages').getAttribute('data-match-id'),'m1');await interact(page.locator('[data-action="messages-back"]'));await page.locator('.messages-inbox').waitFor();assert.equal(new URL(page.url()).hash,'#messages');
   assert.equal(await page.locator('.conversation[data-id="buyer-empty-chat"]').count(),0);await interact(page.locator('[data-action="new-message"]').first());await page.locator('#new-message-search').waitFor();assert.equal(await page.locator('.modal [data-action="start-chat"]').count(),expected.filter(row=>row.ownKind==='search'&&row.ownId==='own-s1').length,'The new-message picker includes every current-profile match, including empty chats');assert.equal(await page.locator('.modal [data-id="seller-chat"]').count(),0,'The picker excludes another owned profile');await page.locator('#new-message-search').fill('Még nem megkezdett');assert.equal(await page.locator('.modal [data-action="start-chat"]:visible').count(),1);await interact(page.locator('.modal [data-action="start-chat"][data-id="buyer-empty-chat"]'));await page.locator('#chat-form').waitFor();assert.equal(new URL(page.url()).hash,'#messages/chat/buyer-empty-chat');assert.equal(await page.locator('#chat-messages .bubble').count(),0);await interact(page.locator('[data-action="messages-back"]'));await page.locator('.messages-inbox').waitFor();assert.equal(await page.locator('.conversation[data-id="buyer-empty-chat"]').count(),0,'Opening and closing an empty chat never adds it to the list');
   await interact(page.locator('[data-action="new-message"]').first());await interact(page.locator('.modal [data-action="start-chat"][data-id="buyer-empty-chat"]'));await page.locator('#chat-form input').fill('Az első tényleges üzenet');await interact(page.locator('#chat-form button'));await page.locator('.bubble.mine').filter({hasText:'Az első tényleges üzenet'}).waitFor();await interact(page.locator('[data-action="messages-back"]'));await page.locator('.conversation[data-id="buyer-empty-chat"]').waitFor();assert.equal(await page.locator('.conversation').first().getAttribute('data-id'),'buyer-empty-chat','The first send inserts the formerly empty chat at the top');
   const seller=expected.find(row=>row.id==='seller-chat');assert.equal(await page.locator('.conversation[data-id="seller-chat"]').count(),0,'The search inbox excludes a different owned property conversation');
   await interact(page.locator('#workspace-profile-switch'));await interact(page.locator('.modal [data-action="activate-one"][data-kind="property"][data-id="own-p1"]'));await page.locator('.modal').waitFor({state:'detached'});await finishProfileSwitch(page);assert.equal(await page.locator('.conversation-row,#chat-form').count(),0,'An empty property match stays out of the list');await interact(page.locator('[data-action="new-message"]').first());await interact(page.locator('.modal [data-action="start-chat"][data-id="seller-chat"]'));await page.locator('#chat-form').waitFor();assert.equal(await page.locator('.chat-header [data-profile-side="counterpart"] .conversation-listing-link').getAttribute('href'),`/kereses/${seller.key}`);assert.equal(await page.locator('.chat-header [data-profile-side="counterpart"] .conversation-listing-link').innerText(),seller.title);
   await interact(page.locator('.chat-header [data-action="contact"]'));assert.equal(await page.locator('.modal .matched-listing-link').getAttribute('href'),`/kereses/${seller.key}`);assert.equal(await page.locator('.modal [data-action="open-chat"][data-id="seller-chat"]').count(),1);await interact(page.locator('.modal-close'));await page.locator('#chat-form input').fill('Eladói első üzenet');await interact(page.locator('#chat-form button'));await page.locator('.bubble.mine').filter({hasText:'Eladói első üzenet'}).waitFor();
   await interact(page.locator('#workspace-profile-switch'));await interact(page.locator('.modal [data-action="activate-one"][data-kind="search"][data-id="own-s1"]'));await page.locator('.modal').waitFor({state:'detached'});await finishProfileSwitch(page);
   await page.goto(origin+'/#matches',{waitUntil:'domcontentloaded'});await page.locator('.match-card').first().waitFor();
   for(const row of expected){const anchor=page.locator(`.match-card .matched-listing-link[href="/${row.kind==='property'?'ingatlan':'kereses'}/${row.key}"]`);assert.equal(await anchor.count(),row.ownKind==='search'&&row.ownId==='own-s1'?1:0);if(await anchor.count())assert.match(await anchor.evaluate(element=>getComputedStyle(element).textDecorationLine),/underline/);}
   await page.evaluate(async()=>{(await import('/model.js')).model.activate('property','own-p1');});await page.reload({waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile[data-active-kind="property"]').waitFor();assert.equal(await page.locator('.match-card').count(),1);assert.equal(await page.locator('.match-card .matched-listing-link').getAttribute('href'),`/kereses/${seller.key}`);
   await page.goto(origin+'/#messages',{waitUntil:'domcontentloaded'});await page.locator('.messages-inbox').waitFor();assert.equal(await page.locator('.conversation-row').count(),1,'Only the active property nonempty conversation is returned');assert.equal(await page.locator('.conversation[data-id="seller-chat"]').count(),1);
   await page.evaluate(async()=>{(await import('/model.js')).model.activate('search','own-s1');});
   // A new reciprocal decision exercises the actual confirmation dialog.
   await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.locator('#candidate').waitFor();await interact(page.locator('.discovery-decision-dock [data-action="like"]'));await page.getByRole('heading',{name:'Kölcsönös az érdeklődés!',exact:true}).waitFor();
   const modal=page.locator('.match-celebrate');assert.equal(await modal.locator('.match-connection-art [data-icon="contact"]').count(),1);assert.equal(await modal.locator('.match-hearts').count(),0);assert.equal(await modal.locator('p').innerText(),'Beszéljétek meg a következő lépést!');
   const actions=await modal.locator('.match-celebrate-actions>.btn').evaluateAll(items=>items.map(item=>{const r=item.getBoundingClientRect();return{x:r.x,y:r.y,height:r.height,bottom:r.bottom};}));assert.equal(actions.length,2);if(Math.abs(actions[0].y-actions[1].y)<2)assert.ok(Math.abs(actions[0].bottom-actions[1].bottom)<2,'Side-by-side confirmation buttons align');
   const connectedId=await modal.locator('[data-action="open-chat"]').getAttribute('data-id'),partner=await page.evaluate(async id=>(await import('/model.js')).model.matches({activeOnly:true}).find(row=>row.id===id)?.partner,connectedId);assert.ok(partner?.phone&&partner.email,'The confirmed mutual match has authorized contact details');
   assert.equal(await modal.locator('a[href^="tel:"]').getAttribute('href'),'tel:'+partner.phone);assert.equal(await modal.locator('a[href^="mailto:"]').getAttribute('href'),'mailto:'+partner.email);assert.equal(await modal.getByRole('button',{name:'Üzenet küldése',exact:true}).count(),1);
   const contactBounds=await modal.locator('.matched-contact-method').evaluateAll(items=>items.map(element=>{const box=element.getBoundingClientRect();return{left:box.left,right:box.right,width:box.width,viewport:innerWidth};}));for(const box of contactBounds)assert.ok(box.width>100&&box.left>=0&&box.right<=box.viewport+1,'Each contact method stays visible inside the popup');
   await interact(modal.getByRole('button',{name:'Üzenet küldése',exact:true}));await page.locator('#chat-form').waitFor();assert.equal(new URL(page.url()).hash,'#messages/chat/'+connectedId);
   await verifyMessageProfilePicker(page,viewport,interact);
   assert.deepEqual(errors,[]);console.log(`Conversation layout ${viewport.name}: compact counterpart cards, bounded scrolling messages/composer, exact buyer/seller links, immediate phone/email choice and chat action passed.`);
  }catch(error){await mkdir(screenshots,{recursive:true});await page.screenshot({path:resolve(screenshots,`conversation-layout-${viewport.name}-failure.png`),fullPage:true}).catch(()=>{});throw error;}finally{await context.close();}
 }
}finally{await browser.close();}
