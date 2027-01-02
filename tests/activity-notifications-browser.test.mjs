/** Account-wide notification navigation at desktop, tablet and mobile sizes.
 * HTTP fixtures keep event identity, menu-visit counts and per-row reads deterministic; the real
 * MySQL companion smoke verifies atomic creation, privacy and restart behavior.
 */
import {mockMapTiles} from './map-browser-network.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {getLocation} from '../dist/locations.js';

const modulePath=process.env.PLAYWRIGHT_MODULE;
const playwrightUrl=modulePath?(modulePath.startsWith('file:')?modulePath:pathToFileURL(resolve(modulePath)).href):new URL('../.local/browser-tests/node_modules/playwright/index.mjs',import.meta.url).href;
const {chromium}=await import(playwrightUrl);
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000').origin;
const viewports=[{name:'desktop',width:1280,height:900,touch:false},{name:'tablet',width:800,height:1100,touch:true},{name:'mobile',width:390,height:844,touch:true}];
const notificationBadgeSources=new WeakMap(),incomingBadgeSources=new WeakMap();
const city=getLocation('city:Debrecen');
const ids={user:'10000000-0000-4000-8000-000000000001',search:'20000000-0000-4000-8000-000000000001',property:'30000000-0000-4000-8000-000000000001',inactive:'30000000-0000-4000-8000-000000000002',deleted:'30000000-0000-4000-8000-000000000003',foreignSearch:'40000000-0000-4000-8000-000000000001',foreignProperty:'50000000-0000-4000-8000-000000000001',match:'60000000-0000-4000-8000-000000000001',secondMatch:'60000000-0000-4000-8000-000000000002'};
const notices=Object.fromEntries(['like','match','message','feedback','credit','refund','completed','expired','deleted'].map((kind,index)=>[kind,`70000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`]));
const timestamp='2026-11-19T10:00:00Z',incomingTimestamp=new Date(Date.now()-3600000).toISOString(),incomingExpiresAt=new Date(Date.now()+14*86400000-3600000).toISOString();
const clone=value=>JSON.parse(JSON.stringify(value));
const interact=(viewport,locator)=>viewport.touch?locator.tap():locator.click();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function eventually(check,message,timeout=2000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await pause(10);}assert.ok(await check(),message);}
// Freeze wall time before asking Playwright to pause at that instant. Reading a
// running Date.now() and pausing in a later protocol call can already be in the past.
// Restore normal Date semantics while paused so runFor still advances expiry timers.
async function pauseActivityClock(page){
 const instant=await page.evaluate(()=>Date.now());
 await page.clock.setFixedTime(instant);
 await page.clock.pauseAt(instant);
 await page.clock.setSystemTime(instant);
}
async function finishProfileSwitch(page){
 await page.waitForFunction(()=>{const progress=document.getElementById('active-profile-progress');return !progress||progress.hidden||progress.classList.contains('is-complete');});
 const progress=page.locator('#active-profile-progress');if(await progress.isVisible()){await page.clock.runFor(2200);await progress.waitFor({state:'hidden'});await page.clock.resume();}
}
function gate(){let release;const promise=new Promise(resolve=>{release=resolve;});return {promise,release};}
function property(id,ownerId,title){return {id,publicListingKey:'property-'+id.replace(/[^a-f0-9]/g,'').padStart(64,'0'),ownerId,title,type:'Lakás',locationId:city.id,location:city,city:city.city,price:65000000,area:60,rooms:2,wholeRooms:2,halfRooms:0,condition:'Jó',building:'Tégla',images:[],address:'',balcony:false,elevator:false,archived:false,createdAt:timestamp};}
function search(id,ownerId,title){return {id,publicListingKey:'search-'+id.replace(/[^a-f0-9]/g,'').padStart(64,'0'),ownerId,title,type:'Lakás',locationIds:[city.id],locations:[city],city:city.city,minPrice:null,maxPrice:90000000,minArea:40,maxArea:null,minRooms:1,maxRooms:null,conditions:[],buildings:[],constructionAges:[],views:[],floors:[],heatingTypes:[],balcony:false,elevator:false,description:'A pontos feltételek alapján keresek.',archived:false,createdAt:timestamp};}
function target(page,entityKind=null,entityId=null,propertyId=null,searchRequestId=null,matchId=null){return {page,entityKind,entityId,propertyId,searchRequestId,matchId};}
function notice(id,kind,text,to,extra={}){return {id,kind,text,target:to,amount:0,decisionId:null,feedbackPackageId:null,createdAt:timestamp,readAt:null,...extra};}
function initialNotices(){return [
 notice(notices.like,'incoming_like','Eszter kedvelte a második ingatlanodat.',target('incoming','property',ids.inactive,ids.inactive,ids.foreignSearch)),
 notice(notices.match,'match_created','Új párosításod született.',target('messages','search',ids.search,ids.foreignProperty,ids.search,ids.match)),
 notice(notices.message,'message_received','Új üzenet érkezett a keresésedhez.',target('messages','search',ids.search,ids.foreignProperty,ids.search,ids.match)),
 notice(notices.feedback,'feedback_received','Új név nélküli visszajelzés érkezett.',target('insights','property',ids.inactive,ids.inactive)),
 notice(notices.credit,'credit_added','Kreditjóváírás <b>csak szöveg</b>.',target('credits'),{amount:20}),
 notice(notices.refund,'like_refund','Korábbi kedvelésed kreditjeit visszatérítettük.',target('credits'),{amount:2,readAt:'2026-11-19T10:01:00Z'}),
 notice(notices.completed,'feedback_completed','A visszajelzés-csomag teljesült.',target('insights','property',ids.inactive,ids.inactive)),
 notice(notices.expired,'feedback_expired','Lejárt a visszajelzés-csomag.',target('insights','property',ids.inactive,ids.inactive)),
 notice(notices.deleted,'incoming_like','Egy régebbi, már törölt profilodhoz tartozó kedvelés.',target('incoming','property',ids.deleted,ids.deleted,ids.foreignSearch))
 ];}
function match(id,ownedProperty,foreignSearch){return {id,property:ownedProperty,searchRequest:foreignSearch,score:100,isExact:true,compatible:true,seenAt:null,contact:{id:'foreign-match-owner',name:'Teszt Eszter',email:'mutual-contact@example.test',phone:'+36 30 555 0101'},createdAt:timestamp,messages:[{id:'message-'+id,matchId:id,senderId:'foreign-match-owner',text:'Megőrzött beszélgetés törölt profilhoz.',createdAt:timestamp,readAt:null}],unread:1};}
async function fixture(browser,viewport){
 const context=await browser.newContext({viewport:{width:viewport.width,height:viewport.height},hasTouch:viewport.touch,reducedMotion:'reduce'});
 await mockMapTiles(context);
 const ownedSearch=search(ids.search,ids.user,'Aktív keresés'),foreignSearch=search(ids.foreignSearch,'foreign-search-owner','Régebbi, pontosan ezt az otthont kereső igény');
 foreignSearch.description='Világos, kényelmes otthont keresek, jól használható szobákkal és csendes környezettel. '.repeat(50);
 foreignSearch.ownerFirstName='Eszter';foreignSearch.ownerAccountType='private';foreignSearch.email='PRIVATE_FOREIGN_CONTACT@example.test';foreignSearch.phone='PRIVATE_FOREIGN_PHONE';
 const server={properties:[property(ids.property,ids.user,'Első eladó ingatlan'),property(ids.inactive,ids.user,'Második, nem aktív ingatlan')],searches:[ownedSearch],foreignSearch,active:{kind:'search',id:ids.search},notifications:initialNotices(),gets:[],writes:[],reads:[],messageReads:[],seenReads:[],incomingSeen:new Map(),incomingSeenReads:[],pendingPairCount:51,distinctPendingOwners:false,incomingPageGate:null,incomingPageGets:[],incomingSnapshots:new Map(),matchSnapshots:new Map(),matchPageGate:null,expiredIncomingIds:new Set(),incomingExpiries:new Map(),activations:[],incomingOffsets:[],decisions:[],deletions:[],pauseGets:[],unhandled:[],errors:[],markGate:null,messageReadGate:null,matchesGate:null,seenGate:null,includeProfileActivity:false,credits:100,lastVisit:null,visits:[],clock:Date.parse(timestamp)+600000};
 server.matches=[match(ids.match,property(ids.foreignProperty,'foreign-property-owner','Meglévő párosítás ingatlana'),ownedSearch)];
 const pendingPairs=(profile=server.active)=>{const own=profile?.kind==='property'?server.properties.find(item=>item.id===profile.id):null,allPairs=own?.id===ids.inactive?Array.from({length:server.pendingPairCount},(_,index)=>({property:clone(own),searchRequest:index===50?clone(server.foreignSearch):search(`40000000-0000-4000-8000-${String(index+100).padStart(12,'0')}`,server.distinctPendingOwners?'other-search-owner-'+index:'other-search-owner',index===0?'Debrecenben keresek világos, kertkapcsolatos lakást egy csendes, parkos környéken, hosszú távra tervezve és rugalmas költözési időponttal':index===1?'Kis lakást keresek':`Újabb érdeklődő ${index+1}`),compatibilityScore:100,isExact:true,compatible:true,likedYou:true,likedAt:incomingTimestamp,incomingDecisionId:'50000000-0000-4000-8000-'+String(index+1).padStart(12,'0'),incomingSeenAt:server.incomingSeen.get('50000000-0000-4000-8000-'+String(index+1).padStart(12,'0'))||null,isExpired:server.expiredIncomingIds.has('50000000-0000-4000-8000-'+String(index+1).padStart(12,'0')),expiresAt:server.incomingExpiries.get('50000000-0000-4000-8000-'+String(index+1).padStart(12,'0'))||incomingExpiresAt,myDecision:null,matchId:null})):[];return allPairs.filter(item=>!server.decisions.some(decision=>decision.propertyId===item.property.id&&decision.searchRequestId===item.searchRequest.id)&&!server.matches.some(value=>value.property.id===item.property.id&&value.searchRequest.id===item.searchRequest.id));};
 const profileActivity=()=>[['property',server.properties],['search',server.searches]].flatMap(([kind,profiles])=>profiles.filter(profile=>!profile.archived).map(profile=>{const rows=server.matches.filter(match=>(kind==='property'?match.property:match.searchRequest).id===profile.id);return {kind,id:profile.id,pendingIncomingLikeCount:pendingPairs({kind,id:profile.id}).length,unseenIncomingLikeCount:pendingPairs({kind,id:profile.id}).filter(item=>!item.incomingSeenAt&&!item.isExpired).length,totalMatchCount:rows.length,conversationCount:rows.filter(item=>item.messages.length>0).length,unreadMessageCount:rows.reduce((sum,match)=>sum+match.unread,0),unseenMatchCount:rows.filter(match=>!match.seenAt).length};}));
 const pageFor=(rows,category,{cursor=null,offset=0,limit=50}={})=>{
  const snapshots=category==='incoming'?server.incomingSnapshots:server.matchSnapshots,key=item=>category==='incoming'?item.incomingDecisionId:item.id;
  let snapshot=cursor?snapshots.get(cursor):null;if(cursor)assert.ok(snapshot,'A continuation uses the opaque cursor returned by this fixture');
  if(!snapshot){const ordered=category==='incoming'?[...rows].sort((a,b)=>Number(a.isExpired)-Number(b.isExpired)||Number(!!a.incomingSeenAt)-Number(!!b.incomingSeenAt)):[...rows].sort((a,b)=>Number(!!a.seenAt)-Number(!!b.seenAt));snapshot={active:clone(server.active),snapshotAt:new Date().toISOString(),ids:ordered.map(key),offset};}
  const start=cursor?snapshot.offset:offset,byId=new Map(rows.map(item=>[key(item),item])),items=snapshot.ids.slice(start,start+limit).map(id=>byId.get(id)).filter(Boolean),hasMore=start+limit<snapshot.ids.length,nextCursor=hasMore?`fixture-${category}-${snapshots.size+1}-${start+limit}`:null;
  if(nextCursor)snapshots.set(nextCursor,{...snapshot,offset:start+limit});return {active:clone(snapshot.active),items:clone(items),total:snapshot.ids.length,offset:start,limit,hasMore,nextCursor,snapshotAt:snapshot.snapshotAt};
 };
 const unread=()=>server.notifications.filter(item=>!item.readAt).length;
 const newCount=()=>server.notifications.filter(item=>server.lastVisit==null||Date.parse(item.createdAt)>Date.parse(server.lastVisit)).length;
 const tick=()=>new Date(server.clock+=1000).toISOString();
 const receipt=item=>({...clone(item),unreadCount:unread()});
 const contextFor=item=>{
  const to=item.target,own=(to?.entityKind==='property'?server.properties:server.searches).find(entity=>entity.id===to?.entityId);
  const hasMatch=to?.page==='messages'&&server.matches.some(value=>value.id===to.matchId);
  const available=to?.page==='credits'||hasMatch||!!own&&!own.archived;
  const incoming=available&&item.kind==='incoming_like'?{property:clone(own),searchRequest:clone(server.foreignSearch),propertyId:own.id,searchRequestId:server.foreignSearch.id,compatibilityScore:100,isExact:true,reasons:[],matchDetails:[],likedYou:true,likedAt:incomingTimestamp,expiresAt:incomingExpiresAt,isExpired:false,incomingDecisionId:'50000000-0000-4000-8000-000000000051',incomingSeenAt:server.incomingSeen.get('50000000-0000-4000-8000-000000000051')||null,myDecision:null,matchId:null,compatible:true,searchSpecificity:65,valueForMoney:1}:null;
  return {notification:clone(item),available,target:clone(to),canActivate:available&&!!own&&!own.archived,item:incoming};
 };
 await context.addInitScript(origin=>localStorage.setItem('otthonra.api',JSON.stringify({baseUrl:origin,token:'notification-browser-session'})),origin);
 await context.addInitScript(()=>{
  const nativeFetch=globalThis.fetch.bind(globalThis);
  globalThis.fetch=(input,options={})=>{
   const url=new URL(typeof input==='string'||input instanceof URL?String(input):input.url,location.href),method=String(options.method||input?.method||'GET').toUpperCase();
   const incoming=url.pathname==='/api/incoming-likes/seen',matches=url.pathname==='/api/matches/seen';
   if((!incoming&&!matches)||method!=='POST')return nativeFetch(input,options);
   const headers=new Headers(options.headers||input?.headers),root=document.querySelector('.modal')||document;
   if(matches){
    // Capture before the synchronous fetch: the intercepted request can reach
    // its route handler after a legitimate navigation has retired these cards.
    const matchIds=[...root.querySelectorAll('[data-seen-match-id]')].filter(element=>element.offsetParent!==null&&element.getClientRects().length>0).map(element=>element.dataset.seenMatchId);
    headers.set('x-fixture-painted-match-receipt',JSON.stringify({matchIds,visibility:document.visibilityState,hidden:document.hidden}));
   }else{
    let painted=false;try{const ids=JSON.parse(options.body).decisionIds,visible=new Set([...root.querySelectorAll('[data-incoming-decision-id]')].filter(element=>element.offsetParent!==null&&element.getClientRects().length>0).map(element=>element.dataset.incomingDecisionId));painted=Array.isArray(ids)&&ids.length>0&&ids.every(id=>typeof id==='string'&&visible.has(id));}catch{}
    headers.set('x-fixture-painted-incoming-receipt',painted?'yes':'no');
   }
   return nativeFetch(input,{...options,headers});
  };
 });
 await context.route('https://fonts.googleapis.com/**',route=>route.abort());await context.route('https://fonts.gstatic.com/**',route=>route.abort());
 await context.route('https://get.geojs.io/**',route=>route.fulfill({status:200,contentType:'application/json',body:'{"country_code":"XX"}'}));
 await context.route(`${origin}/runtime-config.js`,route=>route.fulfill({status:200,contentType:'text/javascript',body:'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
 await context.route(`${origin}/api/**`,async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname.slice(4),method=request.method();
  const json=async(data,status=200)=>{try{return await route.fulfill({status,contentType:'application/json',body:data==null?'':JSON.stringify(data)});}catch(error){if(!/closed|handled|intercept|abort/i.test(String(error)))throw error;}};
  const paintSnapshot=async()=>{try{return await page.evaluate(()=>({visibility:document.visibilityState,matchIds:[...document.querySelectorAll('[data-seen-match-id]')].filter(element=>element.offsetParent!==null).map(element=>element.dataset.seenMatchId),chatText:document.getElementById('chat-messages')?.innerText||''}));}catch(error){
   // A previous fixture's already queued receipt may be cancelled as its
   // document is retired. Abort before recording or mutating that receipt;
   // every accepted request below still proves its actual rendered snapshot.
   if(!/Execution context was destroyed|Target page, context or browser has been closed|Cannot find context|Target closed/i.test(String(error)))throw error;
   try{await route.abort('aborted');}catch(abortError){if(!/closed|handled|intercept|abort/i.test(String(abortError)))throw abortError;}return null;
  }};
  if(method==='GET')server.gets.push(path);else server.writes.push({path,method,body:request.postData()?request.postDataJSON():null});
  if(path==='/public/landing')return json({regions:[],region:null,scope:'national',searches:[],properties:[]});
  if(path==='/me'&&method==='GET')return json({id:ids.user,name:'Teszt Tulajdonos',email:'owner@example.test',phone:'',accountType:server.accountType||'private',credits:server.credits,unreadNotificationCount:unread(),newNotificationCount:newCount(),notificationLastVisitAt:server.lastVisit,pendingIncomingLikeCount:pendingPairs().length,...(server.includeProfileActivity?{profileActivity:server.profileActivityOverride??profileActivity()}:{} )});
  if(path==='/email/settings'&&method==='GET')return json({email:'owner@example.test',emailVerified:true,deliveryAvailable:false,preferences:{contactRequests:true,matches:true,messages:true,accountActivity:true}});
  if(path==='/me/entities')return json({properties:clone(server.properties.filter(item=>!item.archived)),searchRequests:clone(server.searches.filter(item=>!item.archived)),active:clone(server.active),decisions:[],reportedOwnerIds:[],reportedEntities:[]});
  if(/^\/listings\/(?:property|search)\/(?:property|search)-[a-f0-9]{64}\/connection$/.test(path)&&method==='GET')return json({connected:false});
  if(path==='/credits/ledger')return json({items:[{id:'initial-credit',amount:100,description:'Kezdő tesztkreditek',createdAt:timestamp}]});
  if(path==='/notifications'&&method==='GET'){const pending=server.notificationsGate;if(pending){server.notificationsGate=null;pending.started=true;await pending.promise;}return json({items:clone(server.notifications),total:server.notifications.length,unreadCount:unread(),newCount:newCount(),visitedAt:server.lastVisit,visitThrough:tick(),offset:0,limit:50,hasMore:false});}
  if(path==='/notifications/visit'&&method==='POST'){const {through}=request.postDataJSON();assert.ok(Number.isFinite(Date.parse(through)));assert.ok(Date.parse(through)<=server.clock,'A visit acknowledges only events through the returned page watermark');server.visits.push(through);if(server.lastVisit==null||Date.parse(through)>Date.parse(server.lastVisit))server.lastVisit=through;return json({newCount:newCount(),visitedAt:server.lastVisit});}
  const contextPath=path.match(/^\/notifications\/([^/]+)\/context$/);
  if(contextPath){const item=server.notifications.find(value=>value.id===contextPath[1]);return item?json(contextFor(item)):json({message:'Az értesítés nem található.'},404);}
  const readPath=path.match(/^\/notifications\/([^/]+)\/read$/);
  if(readPath&&method==='PUT'){
   const item=server.notifications.find(value=>value.id===readPath[1]);if(!item)return json({message:'Az értesítés nem található.'},404);
   server.reads.push(item.id);const pending=server.markGate;if(pending)await pending.promise;
   item.readAt??='2026-11-19T10:05:00Z';return json(receipt(item));
  }
  if(path==='/me/active'&&method==='PUT'){const body=request.postDataJSON();server.activations.push(body);const own=(body.kind==='property'?server.properties:server.searches).find(item=>item.id===body.id&&!item.archived);if(!own)return json({message:'A profil már törölve lett.'},404);server.active={kind:body.kind,id:body.id};return json(server.active);}
  if(path==='/incoming-likes'){
   const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||50),cursor=url.searchParams.get('cursor'),response={...pageFor(pendingPairs(),'incoming',{offset,limit,cursor}),likeCost:server.active?.kind==='property'?2:0};server.incomingOffsets.push(response.offset);server.incomingPageGets.push({active:clone(server.active),offset:response.offset,limit,cursor,snapshotAt:response.snapshotAt});
   const pending=response.offset>0?server.incomingPageGate:null;if(pending){server.incomingPageGate=null;pending.started=true;await pending.promise;}return json(response);
  }
  if(path==='/incoming-likes/seen'&&method==='POST'){
   const body=request.postDataJSON();assert.deepEqual(Object.keys(body).sort(),['decisionIds','id','kind']);assert.ok(Array.isArray(body.decisionIds)&&body.decisionIds.length>0&&body.decisionIds.length<=500);assert.equal(new Set(body.decisionIds).size,body.decisionIds.length);
   const own=(body.kind==='property'?server.properties:server.searches).find(item=>item.id===body.id&&!item.archived);assert.ok(own,'Only a live owned profile receives view receipts');if(server.active.kind!==body.kind||server.active.id!==body.id)return json({message:'Az aktív profil megváltozott.'},409);
   assert.equal(request.headers()['x-fixture-painted-incoming-receipt'],'yes','Incoming receipts describe only exact pending cards painted at dispatch');const pending=new Set(pendingPairs(body).map(item=>item.incomingDecisionId));for(const id of body.decisionIds)assert.ok(pending.has(id),'A receipt identifies an authorized still-pending incoming decision');
   server.incomingSeenReads.push(clone(body));if(server.incomingSeenGate)await server.incomingSeenGate.promise;for(const id of body.decisionIds)if(!server.incomingSeen.has(id))server.incomingSeen.set(id,tick());
   return json({items:body.decisionIds.map(id=>({id,seenAt:server.incomingSeen.get(id)})),activity:{kind:body.kind,id:body.id,unseenIncomingLikeCount:pendingPairs(body).filter(item=>!item.incomingSeenAt&&!item.isExpired).length}});
  }
  if(path==='/matches'){
   const active=server.active,activeOnly=url.searchParams.get('activeOnly')==='true',messageMode=url.searchParams.get('messageMode')||'full',matchId=url.searchParams.get('matchId');assert.ok(['none','latest','full'].includes(messageMode));
   const scoped=activeOnly?server.matches.filter(match=>active?.kind==='property'?match.property.id===active.id:active?.kind==='search'&&match.searchRequest.id===active.id):server.matches,items=matchId?scoped.filter(match=>match.id===matchId):scoped;
   const projected=items.map(item=>{const row=clone(item);row.messagesIncluded=messageMode==='full';if(messageMode!=='full'){if(messageMode==='latest')row.lastMessage=[...row.messages].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||String(b.id).localeCompare(String(a.id)))[0]||null;row.messages=[];}return row;});
   (server.matchGets??=[]).push({active:clone(active),activeOnly,messageMode,matchId,ids:projected.map(item=>item.id),historyCount:projected.reduce((sum,item)=>sum+item.messages.length,0),latestCount:projected.filter(item=>item.lastMessage).length});
   const snapshot=url.searchParams.get('paged')==='true'?pageFor(projected,'matches',{limit:Number(url.searchParams.get('limit')||50),cursor:url.searchParams.get('cursor')}):{items:projected},pending=snapshot.offset>0?server.matchPageGate:server.matchesGate;Object.assign(server.matchGets.at(-1),{paged:url.searchParams.get('paged')==='true',cursor:url.searchParams.get('cursor'),offset:snapshot.offset||0,ids:snapshot.items.map(item=>item.id)});if(pending){if(snapshot.offset>0)server.matchPageGate=null;else server.matchesGate=null;pending.started=true;await pending.promise;}return json(snapshot);
  }
  if(path==='/matches/seen'&&method==='POST'){
   const body=request.postDataJSON();assert.deepEqual(Object.keys(body),['matchIds']);assert.ok(Array.isArray(body.matchIds)&&body.matchIds.length>0&&body.matchIds.length<=500);assert.equal(new Set(body.matchIds).size,body.matchIds.length);
   const painted=JSON.parse(request.headers()['x-fixture-painted-match-receipt']||'null');
   assert.ok(painted&&Array.isArray(painted.matchIds)&&body.matchIds.every(id=>typeof id==='string'&&painted.matchIds.includes(id)),'Every acknowledged match must have a visible rendered card, conversation or mutual-interest dialog at dispatch');
   assert.equal(painted.visibility,'visible');assert.equal(painted.hidden,false);server.seenReads.push([...body.matchIds]);
   const pending=server.seenGate;if(pending)await pending.promise;
   const items=body.matchIds.map(id=>server.matches.find(item=>item.id===id)).filter(Boolean);for(const item of items)item.seenAt??=tick();
   return json({items:items.map(item=>({id:item.id,seenAt:item.seenAt}))});
  }
  const matchRead=path.match(/^\/matches\/([^/]+)\/messages\/read$/);if(matchRead&&method==='POST'){
   const item=server.matches.find(value=>value.id===matchRead[1]);if(!item)return json({message:'A párosítás nem található.'},404);
   const body=request.postDataJSON();assert.deepEqual(Object.keys(body),['messageIds']);assert.ok(Array.isArray(body.messageIds)&&body.messageIds.length>0&&body.messageIds.length<=500);assert.equal(new Set(body.messageIds).size,body.messageIds.length);
   const received=body.messageIds.map(id=>item.messages.find(message=>message.id===id));assert.ok(received.every(message=>message&&message.senderId!==ids.user),'Only received messages can be acknowledged');
   const painted=await paintSnapshot();if(!painted)return;assert.ok(received.every(message=>painted.chatText.includes(message.text)),'A message receipt is sent only after its text has rendered in the conversation');server.messageReads.push({matchId:item.id,messageIds:[...body.messageIds]});
   const pending=server.messageReadGate;if(pending)await pending.promise;for(const message of received)message.readAt??=tick();item.unread=item.messages.filter(message=>message.senderId!==ids.user&&!message.readAt).length;return json({matchId:item.id,unread:item.unread});
  }
  if(path==='/feedback/pending')return json({feedbackPrompt:null});
  if(path==='/test/feedback-scenario')return json({available:false});
  if(path==='/feed'){
   const active=clone(server.active),items=server.discoveryRows?.filter(item=>item.searchRequest.id===active?.id&&!server.decisions.some(decision=>decision.propertyId===item.property.id&&decision.searchRequestId===item.searchRequest.id)).slice(0,50)||[],pending=server.feedGate;
   if(pending){server.feedGate=null;pending.started=true;await pending.promise;}
   return json({active,items:clone(items),stage:items.length?'exact':'empty',hasApproximate:false,requiresApproximateConsent:false});
  }
  if(path==='/impressions'&&method==='POST')return json({recorded:true});
  if(path.endsWith('/insights')){const id=path.split('/')[2];return json({propertyId:id,stats:{uniqueViewers:10,buyerLikes:3,sellerLikes:2,matchedViewers:1,matchRate:10},feedback:{total:1,items:[{id:'anonymous-feedback',reason:'layout',createdAt:timestamp}],reasonCounts:[{reason:'layout',count:1}],offset:0,limit:50,hasMore:false},activePackage:null,packages:[]});}
  if(path==='/decisions'&&method==='POST'){
   const body=request.postDataJSON();
   if(server.discoveryRows){
    const pending=server.decisionGate;if(pending){server.decisionGate=null;pending.started=true;await pending.promise;}
    if(server.failNextDecision){server.failNextDecision=false;return json({message:'A tesztdöntés nem lett elmentve.'},503);}
    const candidate=server.discoveryRows.find(item=>item.property.id===body.propertyId&&item.searchRequest.id===body.searchRequestId);assert.ok(candidate,'Only the displayed owned-profile pair can be decided');assert.equal(body.searchRequestId,server.active.id);
    assert.ok(!server.decisions.some(item=>item.propertyId===body.propertyId&&item.searchRequestId===body.searchRequestId),'A queued pair is submitted at most once');server.decisions.push(body);const charged=body.liked&&server.accountType==='agent'?1:0;server.credits-=charged;
    return json({charged,credits:server.credits,matchId:null,feedbackPrompt:null,active:clone(server.active)});
   }
   server.decisions.push(body);assert.equal(server.active.kind,'property');assert.equal(server.active.id,ids.inactive);
   assert.deepEqual([body.propertyId,body.searchRequestId,body.liked],[ids.inactive,ids.foreignSearch,true]);
   server.matches.push(match(ids.secondMatch,clone(server.properties.find(item=>item.id===ids.inactive)),clone(server.foreignSearch)));server.credits-=2;
   return json({matchId:ids.secondMatch,match:clone(server.matches.at(-1)),charged:2,credits:server.credits,feedbackPrompt:null});
  }
  const sending=path.match(/^\/matches\/([^/]+)\/messages$/);if(sending&&method==='POST'){
   const conversation=server.matches.find(item=>item.id===sending[1]);if(!conversation)return json({message:'A párosítás nem található.'},404);
   const body=request.postDataJSON();(server.sends??=[]).push({matchId:conversation.id,text:body.text});const pending=server.sendGate;if(pending){server.sendGate=null;pending.started=true;await pending.promise;}
   const message={id:'sent-message-'+server.sends.length,matchId:conversation.id,senderId:ids.user,text:body.text,createdAt:tick(),readAt:null};conversation.messages.push(message);return json(message,201);
  }
  const pauseInfo=path.match(/^\/(properties|searches)\/([^/]+)\/pause$/);
  if(pauseInfo&&method==='GET'){
   const kind=pauseInfo[1]==='properties'?'property':'search',collection=kind==='property'?server.properties:server.searches,item=collection.find(value=>value.id===pauseInfo[2]&&value.ownerId===ids.user&&!value.archived);
   server.pauseGets.push({kind,id:pauseInfo[2]});if(!item)return json({message:'A profil nem található.'},404);
   const pendingIncomingCount=pendingPairs({kind,id:item.id}).filter(value=>!value.isExpired).length;
   return json({kind,id:item.id,paused:item.paused===true,pendingIncomingCount});
  }
  const deleting=path.match(/^\/(properties|searches)\/([^/]+)$/);
  if(deleting&&method==='DELETE'){
   const collection=deleting[1]==='properties'?server.properties:server.searches,item=collection.find(value=>value.id===deleting[2]&&value.ownerId===ids.user&&!value.archived);if(!item)return json({message:'A profil nem található.'},404);
   item.archived=true;server.deletions.push(item.id);if(server.active?.id===item.id)server.active=null;return json(null,204);
  }
  server.unhandled.push(method+' '+path);return json({message:'Unexpected notification browser fixture route'},404);
 });
 const page=await context.newPage();await page.clock.install({time:new Date()});page.setDefaultTimeout(10000);page.on('pageerror',error=>server.errors.push(error.message));
 notificationBadgeSources.set(page,{unread,newCount});incomingBadgeSources.set(page,{server,pendingPairs,profileActivity});
 return {context,page,server,unread,newCount,tick};
}
async function navigate(page,viewport,destination){
 if(viewport.width<=720&&!await page.locator('#sidebar').evaluate(element=>element.classList.contains('open')))await interact(viewport,page.locator('.mobile-menu'));
 await interact(viewport,page.locator(destination==='incoming'?'#incoming-nav-button':`.nav-button[data-page="${destination}"]`));await page.waitForFunction(value=>location.hash==='#'+value,destination,{timeout:2000});await finishProfileSwitch(page);
}
async function screenshot(page,name){await mkdir(resolve('.local/browser-tests/screenshots'),{recursive:true});await page.screenshot({path:resolve('.local/browser-tests/screenshots',name),fullPage:true}).catch(()=>{});}
async function assertZeroNewOutline(locator,color){
 assert.equal(await locator.innerText(),'0 új');assert.deepEqual(await locator.evaluate(element=>{const style=getComputedStyle(element);return {background:style.backgroundColor,color:style.color,border:style.borderTopColor,width:style.borderTopWidth};}),{background:'rgba(0, 0, 0, 0)',color,border:color,width:'1px'});
}
async function inspect(t,verify,name){try{await verify();assert.deepEqual(t.server.unhandled,[]);assert.deepEqual(t.server.errors,[]);}catch(error){await screenshot(t.page,`activity-notifications-${name}-failure.png`);throw error;}finally{t.server.markGate?.release();t.server.incomingSeenGate?.release();t.server.incomingPageGate?.release();t.server.matchPageGate?.release();t.server.messageReadGate?.release();t.server.matchesGate?.release();t.server.seenGate?.release();await t.context.close();}}
async function readyNotifications(page){await page.locator('#notifications-list').waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});}
async function matchPayload(server,messageMode,matchId=null){
 await eventually(()=>server.matchGets?.at(-1)?.messageMode===messageMode&&server.matchGets.at(-1).matchId===matchId,'The view requests its scoped message payload');const request=server.matchGets.at(-1);assert.equal(request.activeOnly,true,'Workspace reads remain scoped to the current owned profile');assert.equal(request.messageMode,messageMode,'Each view requests only the message payload that it displays');assert.equal(request.matchId,matchId);
 if(messageMode==='full'){assert.deepEqual(request.ids,[matchId],'Opening a thread loads only its exact authorized match history');}
 else{assert.equal(request.historyCount,0,'Cards and chat lists never download conversation histories');if(messageMode==='none')assert.equal(request.latestCount,0,'Matched cards do not request unused message previews');}
 return request;
}
async function badge(page,value){
 const source=notificationBadgeSources.get(page);assert.equal(source.newCount(),value,'The expected new-event count matches the durable menu watermark');
 const count=value||source.unread(),text=value?`${value} új`:String(count);
 await eventually(async()=>{for(const selector of ['#notifications-nav-count','#notifications-top-count']){const indicator=page.locator(selector),visibleCount=selector==='#notifications-top-count'?value:count;if(!visibleCount){if(!await indicator.isHidden())return false;}else if(!await indicator.isVisible()||await indicator.innerText()!==text||!await indicator.evaluate((element,fresh)=>element.classList.contains('is-notification')&&element.classList.contains(fresh?'is-new':'is-total'),value>0))return false;}return true;},`The notification menu should show ${text}; the bell retains only new events`);
}
async function incomingBadge(page,value){
 const {server,pendingPairs,profileActivity}=incomingBadgeSources.get(page);assert.equal(pendingPairs().length,value,'Pending total is independent of its first-view receipts');
 const indicator=page.locator('#incoming-nav-count');
 await eventually(async()=>{
  // The actual after-paint acknowledgement may complete while this UI settles.
  // Recompute NEW from the durable fixture each attempt; TOTAL remains fixed.
  const rows=profileActivity().filter(row=>server.includeProfileActivity||row.kind===server.active.kind&&row.id===server.active.id),own=rows.filter(row=>row.kind===server.active.kind&&row.id===server.active.id),other=rows.filter(row=>row.kind!==server.active.kind||row.id!==server.active.id),sum=(items,key)=>items.reduce((total,row)=>total+row[key],0);
  const ownNew=sum(own,'unseenIncomingLikeCount'),otherNew=sum(other,'unseenIncomingLikeCount'),ownTotal=sum(own,'pendingIncomingLikeCount'),count=ownNew||otherNew||ownTotal||sum(other,'pendingIncomingLikeCount'),fresh=!!(ownNew||otherNew),inactive=!ownNew&&(!!otherNew||!ownTotal),text=fresh?`${count} új`:String(count);
  return !count?await indicator.isHidden():await indicator.isVisible()&&await indicator.innerText()===text&&await indicator.evaluate((element,{fresh,inactive})=>element.classList.contains(fresh?'is-new':'is-total')&&element.classList.contains(inactive?'is-inactive':'is-active')&&getComputedStyle(element).backgroundColor===(fresh?(inactive?'rgb(43, 97, 181)':'rgb(190, 50, 54)'):(inactive?'rgb(220, 231, 248)':'rgb(245, 220, 223)')),{fresh,inactive});
 },'The pending badge follows the current durable new/total count, scope and freshness');
 assert.equal(pendingPairs().length,value,'A view acknowledgement cannot remove a pending request');
}
async function assertSearchHeaderSizing(page,{expectedHeight=null,requireClampedExample=false}={}){
 const proof=await page.locator('.connection-card .entity-search-cover').evaluateAll(headers=>headers.slice(0,5).map(header=>{const title=header.querySelector('.connection-search-title'),box=header.getBoundingClientRect(),style=getComputedStyle(title);return {height:box.height,titleHeight:title.clientHeight,titleScroll:title.scrollHeight,lineHeight:parseFloat(style.lineHeight),clamp:style.webkitLineClamp,overflow:style.overflow};}));
 assert.ok(proof.length>0,'The search cards have a visible title header');for(const item of proof){assert.ok(Math.abs(item.height-proof[0].height)<=1,'Short and three-line titles retain equal header heights');assert.ok(item.titleHeight>=item.lineHeight*3-2,'Each header reserves a full three-line title block');assert.equal(item.clamp,'3');assert.equal(item.overflow,'hidden');if(expectedHeight!=null)assert.ok(Math.abs(item.height-expectedHeight)<=1,'Incoming and matched search cards share the same header height');}
 if(requireClampedExample)assert.ok(proof.some(item=>item.titleScroll>item.titleHeight+1),'A genuinely longer title is truncated at three lines');return proof[0].height;
}
async function inspectIncomingPresentation(page,viewport,server){
 const headerHeight=await assertSearchHeaderSizing(page,{requireClampedExample:true});
 assert.equal(await page.locator('.notice').filter({hasText:'Itt látod, kik kedvelték ezt a profilt.'}).count(),0,'Incoming interests omit the redundant explanatory banner');
 const columns=await page.locator('.incoming-card').evaluateAll(items=>{
  const boxes=items.slice(0,5).map(item=>item.getBoundingClientRect());
  return boxes.filter(box=>Math.abs(box.y-boxes[0].y)<2).length;
 });
 if(viewport.width>=760)assert.ok(columns>=(viewport.name==='tablet'?2:3),'The responsive grid retains multiple usable cards while reserving room for the uniform match badge');
 const edgeCard=page.locator('.incoming-card').nth(columns-1),trigger=edgeCard.locator('[data-account-help]'),panel=edgeCard.locator('[data-account-help-panel]');
 await trigger.scrollIntoViewIfNeeded();
 assert.equal(await panel.isVisible(),false,'Incoming advertiser explanations start hidden');assert.equal(await trigger.getAttribute('title'),null);
 await trigger.focus();assert.equal(await panel.isVisible(),false,'Tab focus does not reveal account type text');
 if(!viewport.touch){await trigger.hover();assert.equal(await panel.isVisible(),false,'Hover does not reveal account type text');}
 const ownerOrder=await edgeCard.locator('.public-listing-author').evaluate(author=>{
  const badge=author.querySelector('[data-account-help]'),name=author.querySelector('.owner-first-name'),a=badge.getBoundingClientRect(),b=name.getBoundingClientRect();
  return {precedes:!!(badge.compareDocumentPosition(name)&Node.DOCUMENT_POSITION_FOLLOWING),badgeRight:a.right,nameLeft:b.left,nameWidth:b.width};
 });
 assert.ok(ownerOrder.precedes&&ownerOrder.badgeRight<=ownerOrder.nameLeft+1,'The account-type icon appears before the advertiser name');assert.ok(ownerOrder.nameWidth>=32,'The advertiser name remains visible and independently tappable beside the match badge');
 const before={hash:new URL(page.url()).hash,active:clone(server.active),decisions:server.decisions.length};
 await interact(viewport,trigger);await panel.waitFor({state:'visible'});assert.equal(await trigger.getAttribute('aria-expanded'),'true');
 const visible=await panel.evaluate(element=>{
  const box=element.getBoundingClientRect(),inset=3;
  const points=[[box.left+inset,box.top+inset],[box.right-inset,box.top+inset],[box.left+box.width/2,box.top+box.height/2],[box.left+inset,box.bottom-inset],[box.right-inset,box.bottom-inset]];
  return {left:box.left,right:box.right,top:box.top,bottom:box.bottom,width:innerWidth,height:innerHeight,
   unclipped:points.every(([x,y])=>{const hit=document.elementFromPoint(x,y);return hit===element||element.contains(hit);})};
 });
 assert.ok(visible.left>=0&&visible.top>=0&&visible.right<=visible.width&&visible.bottom<=visible.height,'The entire account-type explanation stays inside the viewport');
 assert.ok(visible.unclipped,'Card boundaries cannot clip the account-type explanation or cover its edges');
 assert.match(await panel.innerText(),/Magánszemély|Ingatlanközvetítő/);
 await interact(viewport,panel);assert.equal(new URL(page.url()).hash,before.hash,'Tapping the explanation itself does not open the surrounding listing');
 await interact(viewport,page.locator('.page-heading h1'));await panel.waitFor({state:'hidden'});assert.equal(await trigger.getAttribute('aria-expanded'),'false');
 await interact(viewport,trigger);await panel.waitFor({state:'visible'});await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});assert.equal(await trigger.getAttribute('aria-expanded'),'false');
 assert.equal(new URL(page.url()).hash,before.hash,'Opening and dismissing account-type information never opens the card');
 assert.deepEqual(server.active,before.active);assert.equal(server.decisions.length,before.decisions,'Account-type help cannot answer an incoming interest');
 return headerHeight;
}
async function verifyNotificationIncomingGeometry(page){
 const dialog=page.locator('.modal.notification-incoming-dialog');await dialog.waitFor();await finishProfileSwitch(page);
 assert.equal((await dialog.locator('#notification-incoming-title').innerText()).trim(),'Beérkező kapcsolatfelvételi kérelem');
 assert.equal(await dialog.locator('.connection-card.incoming-card').count(),1,'An incoming notification reuses the ordinary incoming-request card');
 assert.equal(await dialog.locator('.notification-incoming-footer,.notification-like-context,[data-action="report-account"]').count(),0,'The shared card replaces the former detailed popup and repeated footer');
 const proof=await dialog.evaluate(element=>{const box=element.getBoundingClientRect(),card=element.querySelector('.connection-card'),body=card.getBoundingClientRect(),heading=element.querySelector('#notification-incoming-title');return {left:box.left,right:box.right,top:box.top,bottom:box.bottom,width:innerWidth,height:innerHeight,cardWidth:body.width,cardScroll:card.scrollWidth,headingAlign:getComputedStyle(heading).textAlign,actionsPosition:getComputedStyle(card.querySelector('.incoming-actions')).position};});
 assert.ok(proof.left>=0&&proof.top>=0&&proof.right<=proof.width&&proof.bottom<=proof.height,'The notification card fits inside the viewport');
 assert.ok(proof.cardScroll<=proof.cardWidth+1,'The shared card has no horizontal overflow');assert.ok(['left','start'].includes(proof.headingAlign),'The incoming heading is left aligned');assert.equal(proof.actionsPosition,'static','Replies stay in the shared card normal flow');
 for(const action of ['incoming-pass','incoming-like']){
  const button=dialog.locator(`[data-action="${action}"]`);assert.equal(await button.count(),1);await button.scrollIntoViewIfNeeded();
  const reachable=await button.evaluate(element=>{const b=element.getBoundingClientRect(),hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return b.top>=0&&b.bottom<=innerHeight&&(hit===element||element.contains(hit));});assert.ok(reachable,'Each reply remains reachable inside the scrollable notification card');
 }
}

const card=(page,id)=>page.locator(`[data-notification-id="${id}"]`);
async function openNotice(page,viewport,id){await interact(viewport,card(page,id).locator('[data-action="notification-open"]'));}

async function assertCreditHud(page,{delta,before,after}){
 const hud=page.locator('#workspace-credit-feedback');await hud.waitFor();assert.equal(await hud.getAttribute('data-delta'),String(delta));assert.equal(await hud.getAttribute('data-before'),String(before));assert.equal(await hud.getAttribute('data-after'),String(after));assert.match(await hud.innerText(),new RegExp(`${Math.abs(delta)} kredit ${delta<0?'levonva':'jóváírva'}`));
 assert.equal(await hud.locator('.credit-feedback-before b').innerText(),String(before));assert.equal(await hud.locator('.credit-feedback-after b').innerText(),`${after} kredit`);
 assert.equal(await hud.evaluate(element=>{const style=getComputedStyle(element);return element.parentElement===document.body&&element.matches(':popover-open')&&style.position==='fixed'&&style.pointerEvents==='none'&&!element.contains(document.activeElement);}),true,'The noninteractive, focus-free receipt is outside the app in the browser top layer');
 const box=await hud.boundingBox(),viewport=page.viewportSize();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=viewport.width&&box.y+box.height<=viewport.height);return box;
}

async function accountWideLikes(browser,viewport){
 const t=await fixture(browser,viewport),{page,server,unread,tick}=t;
 // Current servers return per-profile NEW/TOTAL counters. Legacy omission is
 // still exercised by the other notification scenarios in this fixture.
 server.includeProfileActivity=true;
 await inspect(t,async()=>{
  await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();await badge(page,9);await incomingBadge(page,0);assert.equal(unread(),8,'An already-read event still counts as new until the notifications menu is visited');assert.equal(server.visits.length,0);
  await navigate(page,viewport,'notifications');await readyNotifications(page);
  assert.equal(await page.locator('[data-notification-id]').count(),9);await badge(page,0);assert.equal(server.visits.length,1);assert.equal(await page.locator('.notification-card.is-unread').count(),8,'Opening the menu does not read individual notification rows');
  assert.equal(server.reads.length,0,'Viewing the list cannot silently mark every event as read');assert.equal(server.active.id,ids.search);
  for(const label of ['Új kedvelés','Új párosítás','Új üzenet','Új visszajelzés','Kreditjóváírás','Kreditvisszatérítés','Teljesült a visszajelzés-csomagod','Lejárt a visszajelzés-csomagod'])assert.ok((await page.locator('#notifications-list').innerText()).includes(label),label);
  assert.match(await card(page,notices.like).innerText(),/Második, nem aktív ingatlan/);
  assert.doesNotMatch(await page.locator('#notifications-list').innerText(),/PRIVATE_FOREIGN_CONTACT|PRIVATE_FOREIGN_PHONE/);
  assert.equal(await card(page,notices.credit).locator('b').count(),0,'Notification text must be escaped');
  assert.equal(await card(page,notices.like).locator('.refund-amount').count(),0,'Noncredit activity is not displayed as a refund');
  server.markGate=gate();await interact(viewport,card(page,notices.credit).locator('[data-action="notification-read"]'));
  await eventually(()=>server.reads.includes(notices.credit),'Mark-read should reach the API');await badge(page,0);assert.match(await card(page,notices.credit).getAttribute('class'),/is-unread/);
  server.markGate.release();server.markGate=null;await eventually(async()=>!(await card(page,notices.credit).getAttribute('class')).includes('is-unread'),'The explicit read receipt updates only its notification row');await badge(page,0);
  const firstRead=server.notifications.find(item=>item.id===notices.credit).readAt;
  await openNotice(page,viewport,notices.like);await page.locator(`.modal[data-notification-context="${notices.like}"]`).waitFor();await verifyNotificationIncomingGeometry(page);
  assert.deepEqual(server.activations.at(-1),{kind:'property',id:ids.inactive});assert.equal(server.active.id,ids.inactive);
  assert.equal(server.decisions.length,0,'Opening a notification does not send a reciprocal like');
  assert.match(await page.locator('.modal .connection-search-title').innerText(),/Régebbi, pontosan ezt az otthont kereső igény/);
  assert.doesNotMatch(await page.locator('.modal').innerText(),/PRIVATE_FOREIGN_CONTACT|PRIVATE_FOREIGN_PHONE|mutual-contact@example/);
  assert.ok(server.gets.includes(`/notifications/${notices.like}/context`));assert.ok(server.gets.includes('/incoming-likes'));
  assert.equal(await page.locator('#incoming-feed .incoming-card').count(),50);await incomingBadge(page,51);assert.equal(await page.locator(`#incoming-feed .incoming-card[data-id="${ids.foreignSearch}"]`).count(),0,'The notified older like is beyond the ordinary first page');assert.ok(server.incomingOffsets.every(offset=>offset===0),'Opening one older event does not scan every incoming page');
  await badge(page,0);assert.equal((await page.locator('.breadcrumb').textContent()).trim(),'Bejövő kérelmek');
  await pauseActivityClock(page);await interact(viewport,page.locator('.modal [data-action="incoming-like"]'));await eventually(()=>server.decisions.length===1,'The exact notification context should remain actionable');
  assert.deepEqual([server.decisions[0].propertyId,server.decisions[0].searchRequestId],[ids.inactive,ids.foreignSearch]);
  await page.getByRole('heading',{name:'Kölcsönös az érdeklődés!',exact:true}).waitFor();await assertCreditHud(page,{delta:-2,before:100,after:98});assert.equal(await page.locator('#workspace-credit-feedback').evaluate(element=>element.closest('.modal,#app')===null),true,'The mutual-interest backdrop cannot blur or hide the debit receipt');await page.clock.runFor(2800);await page.locator('#workspace-credit-feedback').waitFor({state:'detached'});await page.clock.resume();await interact(viewport,page.locator('.modal [data-action="close"]').last());await incomingBadge(page,50);
  const headerHeight=await inspectIncomingPresentation(page,viewport,server);
  await navigate(page,viewport,'matches');await page.locator('.matched-listing-card .entity-search-cover').waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});await assertSearchHeaderSizing(page,{expectedHeight:headerHeight});
  await navigate(page,viewport,'notifications');await readyNotifications(page);await badge(page,0);
  assert.doesNotMatch(await card(page,notices.like).getAttribute('class'),/is-unread/);assert.equal(server.notifications.find(item=>item.id===notices.credit).readAt,firstRead);
  await page.reload({waitUntil:'domcontentloaded'});await readyNotifications(page);await badge(page,0);assert.equal(server.notifications.find(item=>item.id===notices.credit).readAt,firstRead);
  // A later event is new even when its row is read without visiting the menu.
  await navigate(page,viewport,'discover');const laterId='70000000-0000-4000-8000-000000000010';
  server.notifications.push(notice(laterId,'credit_added','Újabb esemény az előző menümegnyitás után.',target('credits'),{createdAt:tick(),amount:1}));
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#workspace-active-profile').waitFor();await badge(page,1);const visitsBeforeRead=server.visits.length;
  await page.evaluate(async id=>{const model=(await import('/api.js')).getModel();await model.getNotificationContext(id);await model.markNotificationRead(id);},laterId);
  await navigate(page,viewport,'properties');await page.locator('.entity-grid').waitFor();await badge(page,1);assert.equal(server.visits.length,visitsBeforeRead,'Context lookup and explicit per-row read do not acknowledge a menu visit');assert.ok(server.notifications.find(item=>item.id===laterId).readAt);
  await navigate(page,viewport,'notifications');await readyNotifications(page);await badge(page,0);assert.equal(server.visits.length,visitsBeforeRead+1);assert.doesNotMatch(await card(page,laterId).getAttribute('class'),/is-unread/);
  console.log(`Activity notifications likes ${viewport.name}: account-wide kinds, independent durable row reads and menu-visit badges, inactive profile activation and exact older-like context/reply passed.`);
 },`likes-${viewport.name}`);
}
async function eventTargets(browser,viewport){
 const t=await fixture(browser,viewport),{page,server,tick}=t;server.active={kind:'property',id:ids.property};
 await inspect(t,async()=>{
  const conversation=server.matches[0],initialMessage=conversation.messages[0],otherConversation=match('60000000-0000-4000-8000-000000000003',property('50000000-0000-4000-8000-000000000002','other-property-owner','Másik, nem megnyitott beszélgetés'),clone(server.searches[0]));server.matches.push(otherConversation);conversation.messages.push({id:'own-sent-message',matchId:conversation.id,senderId:ids.user,text:'Saját, korábban elküldött üzenet.',createdAt:timestamp,readAt:null});server.messageReadGate=gate();
  await page.goto(origin+'/#notifications',{waitUntil:'domcontentloaded'});await readyNotifications(page);
  assert.equal(server.messageReads.length,0,'Reading notifications does not acknowledge the conversation');
  await openNotice(page,viewport,notices.message);await page.locator('#chat-form').waitFor();await finishProfileSwitch(page);assert.equal(new URL(page.url()).hash,'#messages/chat/'+ids.match);
  const threadRead=await matchPayload(server,'full',ids.match);assert.equal(threadRead.historyCount,2,'Only the selected thread history is downloaded, not another active-profile conversation');assert.equal(otherConversation.messages[0].readAt,null);
  assert.deepEqual(server.activations.at(-1),{kind:'search',id:ids.search});assert.match(await page.locator('.chat-header').innerText(),/Teszt Eszter/);assert.match(await page.locator('#chat-messages').innerText(),/Megőrzött beszélgetés/);
  await page.locator('#chat-form input').fill('Megőrzött szöveg a nyugtázás alatt');const composer=await page.locator('#chat-form').elementHandle(),composerInput=await page.locator('#chat-form input').elementHandle();
  await eventually(()=>server.messageReads.length===1,'The displayed received message is acknowledged');assert.deepEqual(server.messageReads[0],{matchId:ids.match,messageIds:[initialMessage.id]});
  const laterMessage={id:'message-arriving-after-snapshot',matchId:ids.match,senderId:'foreign-match-owner',text:'Az első megjelenítés után érkezett üzenet.',createdAt:tick(),readAt:null};conversation.messages.push(laterMessage);conversation.unread=2;server.messageReadGate.release();server.messageReadGate=null;
  await eventually(()=>!!initialMessage.readAt,'The displayed snapshot persists its read receipt');await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});assert.equal(await composer.evaluate(element=>element.isConnected),true,'A successful read receipt preserves the composer node');assert.equal(await composerInput.evaluate(element=>element.isConnected),true);assert.equal(await page.locator('#chat-form input').inputValue(),'Megőrzött szöveg a nyugtázás alatt');assert.equal(laterMessage.readAt,null,'A later arrival remains unread when the older snapshot is acknowledged');assert.equal(conversation.unread,1);assert.equal(conversation.messages.find(message=>message.id==='own-sent-message').readAt,null,'Own messages are not read receipts');
  const targetUnread=()=>page.locator(`[data-seen-match-id="${ids.match}"] .connection-unread-badge`);
  await navigate(page,viewport,'matches');await targetUnread().waitFor();assert.equal(await targetUnread().innerText(),'1 új');assert.equal(server.messageReads.length,1,'Viewing matched cards does not acknowledge messages');await matchPayload(server,'none');
  await page.reload({waitUntil:'domcontentloaded'});await targetUnread().waitFor();assert.equal(await targetUnread().innerText(),'1 új','The unread arrival remains after reload');await matchPayload(server,'none');await navigate(page,viewport,'messages');await page.locator(`.conversation[data-id="${ids.match}"]`).waitFor();const listRead=await matchPayload(server,'latest');assert.equal(listRead.latestCount,2,'The chat list receives only one latest-message preview per nonempty conversation');assert.equal(await page.locator('.conversation-row').count(),2);assert.equal(await page.locator(`.conversation-row[data-conversation-id="${ids.match}"] .conversation-preview`).textContent(),laterMessage.text);assert.equal(await page.locator('#chat-form').count(),0,'Opening the list does not choose a chat');assert.equal(laterMessage.readAt,null,'The list leaves received messages unread');assert.equal(server.messageReads.length,1);await page.reload({waitUntil:'domcontentloaded'});await page.locator(`.conversation[data-id="${ids.match}"]`).waitFor();await matchPayload(server,'latest');assert.equal(server.messageReads.length,1,'Reloading the list does not acknowledge messages');await interact(viewport,page.locator(`.conversation[data-id="${ids.match}"]`));await page.locator('#chat-form').waitFor();await matchPayload(server,'full',ids.match);await eventually(()=>!!laterMessage.readAt,'The newly displayed received message is acknowledged');assert.deepEqual(server.messageReads.at(-1),{matchId:ids.match,messageIds:[laterMessage.id]});assert.equal(conversation.unread,0);assert.equal(otherConversation.messages[0].readAt,null,'An exact thread read never acknowledges an unopened conversation');
  const sendForm=await page.locator('#chat-form').elementHandle(),sendInput=await page.locator('#chat-form input').elementHandle(),getsBeforeSend=server.gets.length,queriesBeforeSend=server.matchGets.length,readsBeforeSend=server.messageReads.length,sendPending=gate(),refreshPending=gate();server.sendGate=sendPending;
  try{
   await page.locator('#chat-form input').fill('Az első célzott üzenet');await interact(viewport,page.locator('#chat-form button'));await eventually(()=>sendPending.started,'The actual message write is held before acknowledgement');
   const incomingDuringSend={id:'received-during-send',matchId:ids.match,senderId:'foreign-match-owner',text:'A küldés közben érkezett válasz.',createdAt:tick(),readAt:null};conversation.messages.push(incomingDuringSend);conversation.unread++;
   await page.locator('#chat-form input').fill('A következő, még el nem küldött üzenet');server.matchesGate=refreshPending;sendPending.release();await page.locator('#chat-messages .bubble.mine').filter({hasText:'Az első célzott üzenet'}).waitFor();await eventually(()=>refreshPending.started,'The acknowledged send starts one exact-thread background reconciliation');
   assert.deepEqual(server.sends,[{matchId:ids.match,text:'Az első célzott üzenet'}],'A slow reconciliation never retries the message POST');assert.deepEqual(server.gets.slice(getsBeforeSend),['/matches'],'Sending reconciles only this thread, without profile, entity or all-inbox rereads');assert.equal(server.matchGets.length,queriesBeforeSend+1);await matchPayload(server,'full',ids.match);
   assert.equal(await page.locator('#chat-messages .bubble').filter({hasText:incomingDuringSend.text}).count(),0,'The own-message receipt paints before the held background history arrives');assert.equal(incomingDuringSend.readAt,null);assert.equal(server.messageReads.length,readsBeforeSend,'Sending cannot acknowledge an unseen concurrent received message');
   assert.equal(await sendForm.evaluate(element=>element.isConnected),true,'The message acknowledgement retains the current composer node');assert.equal(await sendInput.evaluate(element=>element.isConnected),true);assert.equal(await page.locator('#chat-form input').inputValue(),'A következő, még el nem küldött üzenet');assert.equal(await page.locator('#chat-form input').evaluate(element=>document.activeElement===element),true,'The next draft keeps keyboard focus');
   refreshPending.release();await page.locator('#chat-messages .bubble').filter({hasText:incomingDuringSend.text}).waitFor();await eventually(()=>!!incomingDuringSend.readAt,'The concurrent received message is acknowledged only after the reconciled history paints');
   assert.deepEqual(server.messageReads.slice(readsBeforeSend),[{matchId:ids.match,messageIds:[incomingDuringSend.id]}]);assert.equal(otherConversation.messages[0].readAt,null,'The targeted reconciliation leaves another conversation unread');assert.equal(await page.locator('#chat-messages .bubble.mine').filter({hasText:'Az első célzott üzenet'}).count(),1,'The write acknowledgement and background snapshot deduplicate the sent message');
   assert.equal(await sendForm.evaluate(element=>element.isConnected),true,'The background snapshot also retains the original composer');assert.equal(await sendInput.evaluate(element=>element.isConnected),true);assert.equal(await page.locator('#chat-form input').inputValue(),'A következő, még el nem küldött üzenet');assert.equal(await page.locator('#chat-form input').evaluate(element=>document.activeElement===element),true);assert.deepEqual(server.gets.slice(getsBeforeSend),['/matches']);assert.equal(server.matchGets.length,queriesBeforeSend+1);assert.equal(server.sends.length,1);
  }finally{sendPending.release();refreshPending.release();}
  await navigate(page,viewport,'notifications');await readyNotifications(page);await openNotice(page,viewport,notices.feedback);
  await page.locator(`.property-insights[data-property-id="${ids.inactive}"]`).waitFor();assert.equal(server.active.id,ids.inactive);assert.match(await page.locator('.insights-property-heading h2').innerText(),/Második, nem aktív ingatlan/);assert.match(await page.locator('.feedback-results').innerText(),/Nem tetszik az ingatlan elrendezése/);
  const beforeCredits=server.activations.length;await navigate(page,viewport,'notifications');await readyNotifications(page);await openNotice(page,viewport,notices.credit);
  await page.waitForFunction(()=>location.hash==='#credits');await page.locator('.credit-hero').waitFor();assert.equal(server.activations.length,beforeCredits,'A balance notification must not activate an arbitrary profile');
  assert.ok(server.notifications.find(item=>item.id===notices.message).readAt);assert.ok(server.notifications.find(item=>item.id===notices.feedback).readAt);assert.ok(server.notifications.find(item=>item.id===notices.credit).readAt);
  console.log(`Activity notifications targets ${viewport.name}: specific conversation, seller feedback profile and credits destinations passed.`);
 },`targets-${viewport.name}`);
}
async function deletionAndUnavailable(browser,viewport){
 const t=await fixture(browser,viewport),{page,server}=t;server.notifications=server.notifications.filter(item=>item.id===notices.deleted);
 server.matches=[match(ids.secondMatch,clone(server.properties.find(item=>item.id===ids.inactive)),clone(server.foreignSearch))];
 await inspect(t,async()=>{
  await page.goto(origin+'/#notifications',{waitUntil:'domcontentloaded'});await readyNotifications(page);await badge(page,0);assert.equal(server.notifications[0].readAt,null);await openNotice(page,viewport,notices.deleted);
  await page.getByRole('heading',{name:'Az esemény már nem nyitható meg.',exact:true}).waitFor();await badge(page,0);assert.equal(server.activations.length,0);assert.equal(server.decisions.length,0);
  await interact(viewport,page.locator('.modal').getByRole('button',{name:'Rendben',exact:true}));
  await navigate(page,viewport,'properties');const deleting=page.locator(`[data-action="delete"][data-kind="property"][data-id="${ids.inactive}"]`);await deleting.waitFor();
  assert.match((await deleting.getAttribute('aria-label'))||'',/törlés/i);await interact(viewport,deleting);
  const confirmation=page.locator('.modal');assert.match(await confirmation.innerText(),/Törl/);assert.doesNotMatch(await confirmation.innerText(),/Archiv/);
  assert.deepEqual(server.pauseGets,[{kind:'property',id:ids.inactive}],'Deletion first checks the exact owned profile');assert.deepEqual(server.deletions,[],'The confirmation preflight never deletes a profile');
  assert.equal(await confirmation.locator('.listing-pause-warning').innerText(),'A hirdetésedre érkezett 50 kapcsolatfelvételi kérelem el lesz utasítva.','The warning counts unanswered live incoming requests, excluding the existing mutual connection');
  await interact(viewport,confirmation.locator(`[data-action="confirm-delete"][data-id="${ids.inactive}"]`));
  await eventually(()=>server.deletions.includes(ids.inactive),'The delete action should use the existing soft-retaining API');
  await eventually(async()=>await page.locator(`[data-action="delete"][data-id="${ids.inactive}"]`).count()===0,'Deleted profiles disappear from the owner list');
  assert.equal(server.properties.find(item=>item.id===ids.inactive).archived,true);assert.equal(server.matches.length,1);assert.equal(await page.locator('[data-action="restore"]').count(),0);
  const archivedMatch=notice(notices.match,'match_created','Meglévő párosítás a törölt profilodból.',target('messages','property',ids.inactive,ids.inactive,ids.foreignSearch,ids.secondMatch));server.notifications.push(archivedMatch);
  await navigate(page,viewport,'notifications');await readyNotifications(page);const beforeHistory=server.activations.length,beforeActive={...server.active};await openNotice(page,viewport,notices.match);
  await page.locator('.modal h2').waitFor();assert.match(await page.locator('.modal h2').innerText(),/már nem nyitható meg/);
  assert.equal(new URL(page.url()).hash,'#notifications');assert.equal(await page.locator('#chat-form').count(),0);assert.equal(server.activations.length,beforeHistory,'An archived own profile cannot be restored or selected by a notification');assert.deepEqual(server.active,beforeActive);
  assert.ok(JSON.stringify(server.matches).includes('Megőrzött beszélgetés törölt profilhoz'),'The historical messages remain stored despite being outside the active inbox');assert.equal(server.notifications.find(item=>item.id===notices.match).readAt,'2026-11-19T10:05:00Z');
  console.log(`Activity notifications deletion ${viewport.name}: selected unavailable event is seen, zero badges hide, deletion wording is honest and archived conversations stay stored outside the active inbox passed.`);
 },`delete-${viewport.name}`);
}

async function headerPopupWorkflow(browser,viewport){
 const t=await fixture(browser,viewport),{page,server}=t;
 let pending=null;await inspect(t,async()=>{try{
  await page.goto(origin+'/#settings',{waitUntil:'domcontentloaded'});await page.locator('#profile-form').waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});
  const field=page.locator('#f-name');await field.fill('Nem mentett keresztnevem');const activeBefore={...server.active};
  assert.equal(await page.locator('#notifications-top-button').getAttribute('data-page'),null);await interact(viewport,page.locator('#notifications-top-button'));await page.locator('#notification-popup-list').waitFor();await badge(page,0);
  assert.equal(new URL(page.url()).hash,'#settings');assert.equal(await field.inputValue(),'Nem mentett keresztnevem');assert.equal(server.visits.length,1);assert.equal(server.reads.length,0);assert.deepEqual(server.active,activeBefore);
  const popup=page.locator('#notification-popup-panel');assert.equal(await popup.getAttribute('aria-label'),'Értesítések');assert.equal(await popup.locator('.notification-popup-heading,.notification-summary,[data-action="notifications-popup-close"]').count(),0,'The popup contains notification content without a title, subtitle, or close button');assert.equal(await popup.locator('[data-notification-id]').count(),9);assert.doesNotMatch(await popup.innerText(),/PRIVATE_FOREIGN_CONTACT|PRIVATE_FOREIGN_PHONE/);
  const bell=page.locator('#notifications-top-button'),bellBounds=await bell.boundingBox(),popupBounds=await popup.boundingBox();assert.ok(popupBounds.y>=bellBounds.y+bellBounds.height+6,'The dropdown opens below the bell');assert.equal(await bell.evaluate(element=>{const box=element.getBoundingClientRect();return element.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));}),true,'The open dropdown leaves the bell clickable');assert.equal(await page.locator('.main').getAttribute('inert'),null,'The bell is not disabled by a modal workspace fence');
  await interact(viewport,popup.locator(`[data-notification-id="${notices.credit}"] [data-action="notification-read"]`));await eventually(()=>server.reads.includes(notices.credit),'Popup read reaches the same authorized notification API');
  await page.keyboard.press('Escape');await popup.waitFor({state:'detached'});assert.equal(new URL(page.url()).hash,'#settings');assert.equal(await field.inputValue(),'Nem mentett keresztnevem');assert.equal(await page.locator('.main').getAttribute('inert'),null);
  const getsBefore=server.gets.filter(path=>path==='/notifications').length;pending=gate();server.notificationsGate=pending;await interact(viewport,bell);await eventually(()=>pending.started,'Hold the notification read to exercise the loading toggle');await page.locator('.notification-popup-status').waitFor();await interact(viewport,bell);await popup.waitFor({state:'detached'});pending.release();pending=null;await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(server.gets.filter(path=>path==='/notifications').length,getsBefore+1,'Two bell clicks perform one read and then close');assert.equal(server.visits.length,1,'Closing before the list paints does not acknowledge unseen events');assert.equal(new URL(page.url()).hash,'#settings');assert.equal(await field.inputValue(),'Nem mentett keresztnevem');
  await interact(viewport,bell);await page.locator('#notification-popup-list').waitFor();await eventually(()=>server.visits.length===2,'Each deliberate popup opening acknowledges its rendered page boundary');
  if(viewport.touch)await page.touchscreen.tap(2,150);else await page.mouse.click(2,150);await popup.waitFor({state:'detached'});assert.equal(await field.inputValue(),'Nem mentett keresztnevem','Outside dismissal preserves the editor');await interact(viewport,bell);await page.locator('#notification-popup-list').waitFor();await eventually(()=>server.visits.length===3,'Reopening after outside dismissal records only the new rendered visit');
  await interact(viewport,page.locator(`#notification-popup-panel [data-notification-id="${notices.credit}"] [data-action="notification-open"]`));await page.waitForFunction(()=>location.hash==='#credits');await page.locator('#notification-popup-panel').waitFor({state:'detached'});assert.deepEqual(server.active,activeBefore);
  console.log(`Activity notifications popup ${viewport.name}: retained settings draft, independent overlay, menu visit, explicit reads, Escape and deliberate target navigation passed.`);
 }finally{pending?.release();}},`popup-${viewport.name}`);
}

async function profileActivityNavigation(browser,viewport){
 const t=await fixture(browser,viewport),{page,server}=t;
 server.includeProfileActivity=true;server.active={kind:'property',id:ids.property};
 server.matches.push(match(ids.secondMatch,clone(server.properties.find(item=>item.id===ids.inactive)),clone(server.foreignSearch)));
 const indicator=async(pageId,count,scope,fresh=true)=>{
  // Read one connected navigation snapshot while profile follow-up reads may
  // replace the sidebar. Count, scope, color and accessible label must agree.
  await eventually(()=>page.evaluate(({pageId,count,scope,fresh})=>{
   const badge=document.getElementById(pageId+'-nav-count'),button=document.getElementById(pageId+'-nav-button');
   if(!badge?.isConnected||!button?.isConnected||!button.contains(badge))return false;
   const style=getComputedStyle(badge),hidden=badge.hidden||style.display==='none'||style.visibility!=='visible'||badge.getClientRects().length===0;
   if(count===0)return hidden;
   return !hidden&&badge.textContent.trim()===String(count)+(fresh?' új':'')&&badge.classList.contains(fresh?'is-new':'is-total')&&badge.classList.contains('is-'+scope)&&!badge.classList.contains(scope==='active'?'is-inactive':'is-active')
    &&style.backgroundColor===(fresh?(scope==='active'?'rgb(190, 50, 54)':'rgb(43, 97, 181)'):(scope==='active'?'rgb(245, 220, 223)':'rgb(220, 231, 248)'))
    &&(button.getAttribute('aria-label')||'').includes(scope==='active'?'aktív profilodhoz':'más profiljaidhoz');
  },{pageId,count,scope,fresh}),`${pageId} should show ${count} ${scope||''} events with the matching color and accessible scope`);
 };
 const select=async(kind,id)=>{
  await interact(viewport,page.locator('#workspace-profile-switch'));
  await interact(viewport,page.locator(`.modal [data-action="activate-one"][data-kind="${kind}"][data-id="${id}"]`));
  await eventually(()=>server.active?.kind===kind&&server.active?.id===id,'Profile activation reaches the requested owner profile');
  await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});await finishProfileSwitch(page);
 };
 await inspect(t,async()=>{
  await page.goto(origin+'/#settings',{waitUntil:'domcontentloaded'});await page.locator('#profile-form').waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});
  await indicator('incoming',50,'inactive');await indicator('messages',2,'inactive');await indicator('matches',2,'inactive');
  assert.deepEqual(server.seenReads,[],'Loading compact activity on an unrelated page never acknowledges matches');
  await select('search',ids.search);
  await indicator('messages',1,'active');await indicator('matches',1,'active');await indicator('incoming',50,'inactive');
  assert.deepEqual(server.seenReads,[],'Selecting a profile without displaying a match leaves it unseen');
  const notificationBefore=server.notifications.map(item=>({id:item.id,readAt:item.readAt}));
  server.seenGate=gate();await navigate(page,viewport,'matches');await page.locator(`[data-seen-match-id="${ids.match}"]`).waitFor();
  await eventually(()=>server.seenReads.length===1,'The displayed card receives an explicit first-view acknowledgement');
  assert.deepEqual(server.seenReads[0],[ids.match]);assert.equal(server.matches[0].seenAt,null);await indicator('matches',1,'active');
  assert.equal(server.matches[1].seenAt,null,'An inactive profile match absent from the painted cards remains unseen');
  server.seenGate.release();server.seenGate=null;
  await eventually(()=>!!server.matches[0].seenAt,'The successful card receipt persists its first timestamp');
  const firstSeen=server.matches[0].seenAt;
  await indicator('matches',1,'inactive');await indicator('messages',1,'active');
  assert.equal(server.messageReads.length,0,'Displaying matched cards does not acknowledge messages');
  assert.deepEqual(server.notifications.map(item=>({id:item.id,readAt:item.readAt})),notificationBefore,'Match receipts do not read activity notifications');
  await navigate(page,viewport,'settings');await page.locator('#profile-form').waitFor();await page.reload({waitUntil:'domcontentloaded'});await page.locator('#profile-form').waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});
  await indicator('matches',1,'inactive');assert.equal(server.matches[0].seenAt,firstSeen);assert.equal(server.seenReads.length,1,'A reload on another page keeps the durable first-view state');
  await select('property',ids.property);await indicator('messages',2,'inactive');await indicator('matches',1,'inactive');
  await select('property',ids.inactive);await indicator('messages',1,'active');await indicator('matches',1,'active');await indicator('incoming',50,'active');
  await navigate(page,viewport,'matches');await page.locator(`[data-seen-match-id="${ids.secondMatch}"]`).waitFor();
  await eventually(()=>!!server.matches[1].seenAt,'Only the second profile card is acknowledged after that profile is displayed');
  await indicator('matches',1,'active',false);await indicator('messages',1,'active');
  assert.deepEqual(server.seenReads,[[ids.match],[ids.secondMatch]]);assert.equal(server.messageReads.length,0);
  assert.deepEqual(server.notifications.map(item=>({id:item.id,readAt:item.readAt})),notificationBefore);
  const decisionsBefore=clone(server.decisions),creditsBefore=server.credits;server.incomingSeenGate=gate();
  await navigate(page,viewport,'incoming');await page.locator('[data-incoming-decision-id]').first().waitFor();await eventually(()=>server.incomingSeenReads.length===1,'Only painted pending request IDs begin a view receipt');
  assert.equal(server.incomingSeenReads[0].decisionIds.length,50);assert.equal(server.incomingSeen.size,0,'The new count changes only after the receipt succeeds');await indicator('incoming',50,'active');
  server.incomingSeenGate.release();server.incomingSeenGate=null;await eventually(()=>server.incomingSeen.size===50,'Every displayed pending request gets its immutable first-view timestamp');await indicator('incoming',50,'active',false);
  const firstIncomingSeen=[...server.incomingSeen];assert.deepEqual(server.decisions,decisionsBefore,'Viewing requests cannot accept or reject them');assert.equal(server.credits,creditsBefore);assert.deepEqual(server.notifications.map(item=>({id:item.id,readAt:item.readAt})),notificationBefore,'Incoming views do not read account notifications');
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('[data-incoming-decision-id]').first().waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});await indicator('incoming',50,'active',false);assert.deepEqual([...server.incomingSeen],firstIncomingSeen);assert.equal(server.incomingSeenReads.length,1,'A reload reuses durable incoming-view timestamps without another acknowledgement');
  for(const category of ['incoming','matches','messages']){
   if(category!=='incoming')await navigate(page,viewport,category);const overview=page.locator('#activity-profile-overview');
   await page.evaluate(()=>window.scrollTo(0,0));await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});
   const geometry=await overview.evaluate((row,category)=>{const cards=[...row.querySelectorAll('.activity-profile-summary')],heading=document.querySelector(category==='messages'?'.messages-toolbar':'.page-heading'),box=row.getBoundingClientRect();return {count:cards.length,below:box.top-heading.getBoundingClientRect().bottom,width:box.width,cards:cards.map(card=>{const rect=card.getBoundingClientRect();return {x:rect.x,y:rect.y,width:rect.width,height:rect.height};})};},category);
   assert.equal(geometry.count,2);assert.ok(geometry.below>=0,`${category} summaries follow the page title`);assert.ok(Math.abs(geometry.cards[0].y-geometry.cards[1].y)<=1);assert.ok(geometry.cards.every(card=>card.width>card.height),`${category} uses two rectangular cards: ${JSON.stringify(geometry)}`);
   const source=incomingBadgeSources.get(page).profileActivity(),own=source.find(row=>row.kind===server.active.kind&&row.id===server.active.id),other=source.filter(row=>row.kind!==server.active.kind||row.id!==server.active.id),fields={incoming:['unseenIncomingLikeCount','pendingIncomingLikeCount'],matches:['unseenMatchCount','totalMatchCount'],messages:['unreadMessageCount','conversationCount']}[category];
   for(const [scope,rows]of [['own',[own]],['others',other]]){const counts=overview.locator(`[data-profile-summary="${scope}"] .activity-profile-counts`);assert.equal(await counts.innerText(),`${rows.reduce((sum,row)=>sum+row[fields[0]],0)} új\n${rows.reduce((sum,row)=>sum+row[fields[1]],0)} összesen`);}
   await interact(viewport,overview.locator('[data-action="message-profiles"]'));const popup=page.locator('.message-profile-popup');await popup.waitFor();assert.equal(await popup.locator('.message-profile-card').count(),3,'Every category picker contains all live owner profiles');
   const rows=await popup.locator('.message-profile-card').evaluateAll(cards=>cards.map(card=>{const box=card.getBoundingClientRect(),list=card.parentElement.getBoundingClientRect();return {top:box.top,bottom:box.bottom,width:box.width,listWidth:list.width};}));assert.ok(rows.every((row,index)=>Math.abs(row.width-row.listWidth)<=1&&(!index||row.top>=rows[index-1].bottom)),'Category profiles each occupy their own full-width row');
   const getsBefore=server.gets.length,activationsBefore=server.activations.length,urlBefore=page.url();await interact(viewport,popup.locator('.message-profile-card.is-active'));await popup.waitFor({state:'detached'});assert.equal(page.url(),urlBefore);assert.equal(server.gets.length,getsBefore,'Selecting the active profile does not reread any endpoint');assert.equal(server.activations.length,activationsBefore);assert.equal(await page.locator('#active-profile-progress:not([hidden])').count(),0);

  }

  console.log(`Profile activity ${viewport.name}: compact inactive blue counts, active red precedence, zero hiding, explicit after-paint match receipts, reload persistence and independent unread messages passed.`);
 },`profile-activity-${viewport.name}`);
}

async function assertCompactProfileOverview(page){
 const geometry=await page.locator('#activity-profile-overview').evaluate(row=>[...row.querySelectorAll('.activity-profile-summary')].map(card=>{
  const body=card.querySelector('.activity-profile-summary-body'),label=card.querySelector('.activity-profile-summary-label'),counts=card.querySelector('.activity-profile-counts'),box=card.getBoundingClientRect(),bodyBox=body.getBoundingClientRect(),labelBox=label.getBoundingClientRect(),countBox=counts.getBoundingClientRect(),text=document.createRange();text.selectNodeContents(label);
  const natural=card.cloneNode(true);natural.style.cssText='position:fixed;left:0;top:0;width:max-content;max-width:none;visibility:hidden';row.append(natural);const naturalWidth=natural.getBoundingClientRect().width;natural.remove();
  return {width:box.width,naturalWidth,height:box.height,selected:card.classList.contains('is-active'),tab:bodyBox.top-labelBox.top,overlap:labelBox.bottom-bodyBox.top,textClearance:bodyBox.top-text.getBoundingClientRect().bottom,countInset:countBox.top-bodyBox.top,overflow:card.scrollWidth>card.clientWidth+1||row.scrollWidth>row.clientWidth+1,badges:[...counts.children].map(badge=>{const rect=badge.getBoundingClientRect();return {size:parseFloat(getComputedStyle(badge).fontSize),left:rect.left-bodyBox.left,right:bodyBox.right-rect.right};})};
 }));
 assert.equal(geometry.length,2);
 for(const card of geometry){
  assert.ok(card.tab>=20&&card.overlap>=8&&card.textClearance>=0,`The whole label protrudes above and behind its card: ${JSON.stringify(card)}`);
  assert.ok(card.width<=card.naturalWidth+1,`Summary panels only occupy the width their content needs: ${JSON.stringify(card)}`);
  assert.equal(card.overflow,false,'Summary tabs and counts fit their card');
  assert.ok(card.badges.every(badge=>badge.size>=13&&badge.left>=0&&badge.right>=0),'Both count lines remain legible and contained');
  if(card.selected){assert.ok(card.height<=100,`The selected summary stays compact: ${JSON.stringify(card)}`);assert.ok(card.countInset<=12,'Counts sit immediately inside the rectangle');}
 }
}

async function profileOverviewLayouts(browser,viewport){
 const t=await fixture(browser,viewport),{page,server}=t;server.includeProfileActivity=true;server.pendingPairCount=0;server.matches=[];
 const polishOnly=process.env.ACTIVITY_BROWSER_POLISH_ONLY==='1';
 // Expose the ordinary preserved API refresh only in this intercepted test copy.
 // It exercises live badge patches while a picker and its filter remain mounted.
 await t.context.route(`${origin}/app.js`,async route=>{const response=await route.fetch();await route.fulfill({response,body:await response.text()+'\nglobalThis.__refreshActivityForBrowserTest=()=>render({preserve:true});'});});
 await inspect(t,async()=>{
  const initialSearch=clone(server.searches[0]),initialProperty=clone(server.properties[0]);
  for(const size of polishOnly?[2]:[0,1,2]){
   server.searches=size?[clone(initialSearch)]:[];server.properties=size===2?[{...clone(initialProperty),paused:true}]:[];server.active=size===1?{kind:'search',id:ids.search}:null;
   for(const category of ['incoming','matches','messages']){
    await page.goto(origin+'/#'+category,{waitUntil:'domcontentloaded'});await page.locator('.topbar').waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});await finishProfileSwitch(page);
    assert.equal(await page.locator('#activity-profile-overview').count(),size===2?1:0,`${size} live profiles determine overview visibility independently of zero activity`);
    if(size===2){assert.equal(await page.locator('.activity-profile-summary').count(),2);assert.equal(await page.locator('[data-profile-summary="own"] .activity-profile-summary-label').innerText(),'Nincs aktív hirdetésed');assert.equal(await page.locator('.activity-profile-summary.is-active').count(),0);assert.equal(await page.locator('.activity-profile-summary-placeholder').innerText(),'Válassz egy hirdetést a folytatáshoz.');for(const scope of ['own','others'])assert.equal(await page.locator(`[data-profile-summary="${scope}"] .activity-profile-counts`).innerText(),'0 új\n0 összesen');await assertZeroNewOutline(page.locator('[data-profile-summary="own"] .is-new'),'rgb(190, 50, 54)');await assertZeroNewOutline(page.locator('[data-profile-summary="others"] .is-new'),'rgb(43, 97, 181)');await assertCompactProfileOverview(page);}
    assert.equal(server.activations.length,0,'Rendering a missing active profile never activates another listing');
    if(size===2&&category==='messages')await screenshot(page,`profile-polish-zero-${viewport.name}.png`);
   }
  }
  const purple=await page.evaluate(async()=>{const {activityBadgeClasses}=await import('/activity-presentation.js'),node=document.createElement('span');node.className=activityBadgeClasses({count:0,isNew:true},{notification:true});node.textContent='0 új';document.body.append(node);const style=getComputedStyle(node),result={background:style.backgroundColor,color:style.color,border:style.borderTopColor,width:style.borderTopWidth};node.remove();return result;});assert.deepEqual(purple,{background:'rgba(0, 0, 0, 0)',color:'rgb(128, 80, 160)',border:'rgb(128, 80, 160)',width:'1px'});
  const otherSearch=search('21000000-0000-4000-8000-000000000002',ids.user,'Második keresés'),pausedProperty={...clone(initialProperty),paused:true},archivedProperty={...property(ids.deleted,ids.user,'Törölt hirdetés'),archived:true};
  server.searches=[clone(initialSearch),otherSearch,...Array.from({length:9},(_,index)=>search(`22000000-0000-4000-8000-${String(index).padStart(12,'0')}`,ids.user,`Nullás keresés ${index+1}`))];server.properties=[pausedProperty,archivedProperty];server.active={kind:'search',id:ids.search};
  const activity=(kind,id,fresh,total)=>({kind,id,unseenIncomingLikeCount:fresh,pendingIncomingLikeCount:total,unseenMatchCount:fresh,totalMatchCount:total,unreadMessageCount:fresh,conversationCount:total});
  server.profileActivityOverride=[activity('search',ids.search,2,5),activity('property',ids.property,3,7),activity('search',otherSearch.id,4,8),activity('property',ids.deleted,99,99)];
  for(const category of ['incoming','matches','messages']){
   await page.goto(origin+'/#'+category,{waitUntil:'domcontentloaded'});await page.locator('#activity-profile-overview').waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});await finishProfileSwitch(page);
   assert.equal(await page.locator('#activity-profile-overview').getAttribute('data-total-profiles'),'12');assert.equal(await page.locator('[data-profile-summary="own"] .activity-profile-summary-label').innerText(),'Ez a keresésed');assert.equal(await page.locator('[data-profile-summary="own"] .activity-profile-counts').innerText(),'2 új\n5 összesen');assert.equal(await page.locator('[data-profile-summary="others"] .activity-profile-counts').innerText(),'7 új\n15 összesen','All other property/search activity is included once, paused profiles retained, missing zero and archived excluded');
   const overview=page.locator('#activity-profile-overview'),title={incoming:'Hirdetéseid kapcsolatfelvételi kérelmei',matches:'Hirdetéseid párosításai',messages:'Hirdetéseid beszélgetései'}[category];assert.equal(await overview.locator('.activity-profile-summary-title,.activity-profile-summary-link').count(),0);assert.doesNotMatch(await overview.innerText(),/Továbbiak megtekintése|Első eladó ingatlan/);assert.equal(await overview.locator('[data-profile-summary="others"]').getAttribute('aria-label'),null);assert.equal(await overview.locator('..').getAttribute('aria-label'),title);await assertCompactProfileOverview(page);
   await interact(viewport,overview.locator('[data-profile-summary="others"]'));await page.locator('.message-profile-popup').waitFor();assert.equal(await page.locator('.message-profile-popup h2').innerText(),title);await page.keyboard.press('Escape');await page.locator('.message-profile-popup').waitFor({state:'detached'});
   await screenshot(page,`profile-overview-${category}-${viewport.name}.png`);
  }
  await interact(viewport,page.locator('[data-profile-summary="others"]'));const categoryPicker=page.locator('.message-profile-popup');await categoryPicker.waitFor();
  const categoryCards=categoryPicker.locator('.message-profile-card');assert.equal(await categoryCards.count(),12);assert.deepEqual(await categoryCards.evaluateAll(cards=>cards.slice(0,3).map(card=>card.dataset.id)),[ids.search,otherSearch.id,ids.property]);
  const categoryFilter=categoryPicker.locator('#message-profile-filter');assert.equal(await categoryPicker.locator('label').innerText(),'Keresés cím szerint');assert.equal(await categoryFilter.getAttribute('placeholder'),'Profil címe…');assert.equal(await categoryFilter.evaluate(input=>input===document.activeElement),false);await categoryFilter.fill('Masodik kereses');assert.equal(await categoryPicker.locator('.message-profile-card:visible').count(),1);await categoryFilter.fill('');
  const categoryBoxes=await categoryCards.evaluateAll(cards=>cards.map(card=>{const box=card.getBoundingClientRect();return {width:box.width,top:box.top,bottom:box.bottom,listWidth:card.parentElement.getBoundingClientRect().width};}));assert.ok(categoryBoxes.every((box,index)=>Math.abs(box.width-box.listWidth)<=1&&(!index||box.top>=categoryBoxes[index-1].bottom)));await screenshot(page,`profile-category-picker-${viewport.name}.png`);await page.keyboard.press('Escape');await categoryPicker.waitFor({state:'detached'});
  await interact(viewport,page.locator('#workspace-profile-switch'));const picker=page.locator('.activation-profile-picker');await picker.waitFor();
  assert.deepEqual(await picker.locator(':scope > .activation-profile-create button').allTextContents(),['Új keresés','Új ingatlan']);assert.equal(await picker.locator('.activate-option').count(),12);assert.equal(await picker.locator('.profile-activity-badge').count(),9);assert.doesNotMatch(await picker.innerText(),/Az aktív profil határozza meg|Új profil létrehozása/);
  const active=picker.locator('.activate-option.selected');assert.deepEqual(await active.locator('.profile-activity-badge').allTextContents(),['2 új üzenet','2 új kapcsolatfelvételi kérelem','2 új kölcsönös érdeklődés']);assert.equal(await active.locator('.is-active.is-new').count(),3);
  const zero=picker.locator('.activate-option').filter({hasText:'Nullás keresés 1'});assert.equal(await zero.locator('.profile-activity-badge').count(),0);assert.equal(await zero.locator('.activation-profile-badges').isHidden(),true);
  const filter=picker.locator('#activation-profile-filter');assert.equal(await picker.locator('label[for="activation-profile-filter"]').innerText(),'Keresés');assert.equal(await filter.getAttribute('placeholder'),'hirdetés címe');assert.equal(await filter.evaluate(input=>input===document.activeElement),false,'The chooser never autofocuses its filter');await filter.fill('nullas kereses 1');assert.equal(await picker.locator('.activate-option:visible').count(),1);await filter.fill('');
  const buttons=await picker.locator('.activation-profile-create button').evaluateAll(nodes=>nodes.map(node=>{const box=node.getBoundingClientRect();return {x:box.x,y:box.y,width:box.width};}));assert.equal(buttons[0].y,buttons[1].y);assert.ok(buttons[1].x>buttons[0].x+buttons[0].width);await filter.evaluate(input=>input.blur());await screenshot(page,`profile-chooser-${viewport.name}.png`);
  const retainedPicker=await picker.elementHandle(),retainedFilter=await filter.elementHandle(),zeroId=await zero.getAttribute('data-id');
  const zeroRow=activity('search',zeroId,0,0);server.profileActivityOverride.push(zeroRow);await filter.fill('nullas kereses 1');
  for(const [category,fields,label]of [['messages',['unreadMessageCount','conversationCount'],'üzenet'],['incoming',['unseenIncomingLikeCount','pendingIncomingLikeCount'],'kapcsolatfelvételi kérelem'],['matches',['unseenMatchCount','totalMatchCount'],'kölcsönös érdeklődés']]){
   zeroRow[fields[0]]=2;zeroRow[fields[1]]=4;await page.evaluate(()=>globalThis.__refreshActivityForBrowserTest());assert.deepEqual(await zero.locator('.profile-activity-badge').allTextContents(),['2 új '+label]);assert.match(await zero.locator('.profile-activity-badge').getAttribute('class'),/is-inactive is-new/);assert.equal(await zero.locator('.activation-profile-badges').isVisible(),true);
   zeroRow[fields[0]]=0;await page.evaluate(()=>globalThis.__refreshActivityForBrowserTest());assert.equal(await zero.locator(`[data-profile-activity="${category}"]`).innerText(),'4 '+label);assert.match(await zero.locator('.profile-activity-badge').getAttribute('class'),/is-inactive is-total/);
   zeroRow[fields[1]]=0;await page.evaluate(()=>globalThis.__refreshActivityForBrowserTest());assert.equal(await zero.locator('.profile-activity-badge').count(),0);assert.equal(await zero.locator('.activation-profile-badges').isHidden(),true);
  }
  assert.equal(await retainedPicker.evaluate(element=>element===document.querySelector('.activation-profile-picker')),true);assert.equal(await retainedFilter.evaluate(element=>element===document.querySelector('#activation-profile-filter')),true);assert.equal(await filter.inputValue(),'nullas kereses 1');assert.equal(await picker.locator('.activate-option:visible').count(),1);await filter.fill('');
  if(viewport.touch)await page.touchscreen.tap(1,1);else await page.mouse.click(1,1);await picker.waitFor({state:'detached'});assert.equal(server.activations.length,0);
  if(!polishOnly){for(const kind of ['search','property']){
   await page.goto(origin+'/#settings',{waitUntil:'domcontentloaded'});await page.locator('#profile-form').waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});await finishProfileSwitch(page);await interact(viewport,page.locator('#workspace-profile-switch'));await interact(viewport,page.locator(`.activation-profile-create [data-kind="${kind}"]`));await page.locator('#entity-form').waitFor();assert.equal(new URL(page.url()).hash,'#onboarding');assert.equal(await page.locator('.activation-profile-picker').count(),0);assert.match(await page.locator('#editor-step-button-0').innerText(),new RegExp(kind==='search'?'Helyszín':'Ingatlan típusa'));assert.equal(server.activations.length,0,'Typed creation uses the existing draft flow without activation');
  }
  await page.goto(origin+'/#settings',{waitUntil:'domcontentloaded'});await page.locator('#email-preferences-form').waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});await finishProfileSwitch(page);const email=page.locator('#email-settings-panel');assert.equal(await email.locator('h3').innerText(),'Emailes értesítések');assert.equal(await email.locator('[data-email-preference]').count(),4);assert.equal(await email.locator('[data-email-preference="discovery"]').count(),0);const emailRows=await email.locator('.checks>label').evaluateAll(labels=>labels.map(label=>{const box=label.getBoundingClientRect();return {left:box.left,top:box.top,bottom:box.bottom};}));assert.ok(emailRows.every((row,index)=>Math.abs(row.left-emailRows[0].left)<=1&&(!index||row.top>=emailRows[index-1].bottom)),'The four email options use a single vertical column');await screenshot(page,`email-settings-${viewport.name}.png`);}
  console.log(`Profile overview ${viewport.name}: ${polishOnly?'simplified summaries, outlined zero counts, listing headings, hidden zero badges and live chooser transitions':'zero/single/multiple profiles, honest missing-active state, mixed totals, paused/archived filtering, category rows, chooser badge transitions/filter and typed creation'} passed.`);
 },`profile-overview-${viewport.name}`);
}

async function infiniteActivityPages(browser,viewport){
 for(const category of ['incoming','matches']){
  const t=await fixture(browser,viewport),{page,server}=t;server.includeProfileActivity=true;server.pendingPairCount=62;server.distinctPendingOwners=true;
  if(category==='incoming')server.active={kind:'property',id:ids.inactive};
  else{server.active={kind:'search',id:ids.search};server.matches=Array.from({length:62},(_,index)=>{const listing=property(`81000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`,'matched-owner-'+index,'Valódi párosítás '+(index+1)),row=match(`82000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`,listing,clone(server.searches[0]));row.messages=[];row.unread=0;row.contact.id=listing.ownerId;return row;});}
  const firstReceipt=gate();let nextReceipt=null;if(category==='incoming')server.incomingSeenGate=firstReceipt;else server.seenGate=firstReceipt;
  const allIds=category==='incoming'?incomingBadgeSources.get(page).pendingPairs().map(item=>item.incomingDecisionId):server.matches.map(item=>item.id),seenCalls=()=>category==='incoming'?server.incomingSeenReads.map(item=>item.decisionIds):server.seenReads,seenSize=()=>category==='incoming'?server.incomingSeen.size:server.matches.filter(item=>item.seenAt).length,requests=()=>category==='incoming'?server.incomingPageGets:server.matchGets.filter(item=>item.paged),cards=page.locator(category==='incoming'?'#incoming-feed .incoming-card':'#matches-grid .matched-listing-card');
  await inspect(t,async()=>{try{
   const beforeCredits=server.credits,beforeNotifications=server.notifications.map(({id,readAt})=>({id,readAt}));await page.goto(origin+'/#'+category,{waitUntil:'domcontentloaded'});await cards.first().waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});await eventually(()=>seenCalls().length===1,'Only the first painted fifty IDs begin a view acknowledgement');
   assert.equal(await cards.count(),50);assert.equal(new Set(allIds).size,62,'All sixty-two pending/paired entities are distinct and genuinely present');assert.equal(requests().length,1);assert.deepEqual(seenCalls()[0],allIds.slice(0,50));assert.equal(seenSize(),0);assert.equal(await page.locator('[data-action="incoming-more"],[data-action="matches-more"]').count(),0,'Pagination has no manual More control');
   firstReceipt.release();if(category==='incoming')server.incomingSeenGate=null;else server.seenGate=null;await eventually(()=>seenSize()===50,'The first page acknowledges exactly its displayed fifty entities');await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(requests().length,1,'A short viewport does not preload the remaining page');assert.equal(await cards.locator('.activity-new-label').count(),50,'Acknowledged NEW labels stay visible for this page visit');
   const accountReads=()=>server.gets.filter(path=>path==='/me'||path==='/me/entities').length,accountReadBaseline=accountReads(),badge=page.locator('#'+category+'-nav-count');await eventually(async()=>await badge.innerText()==='12 új','The twelve off-page NEW entries remain in the navigation');if(category==='incoming')assert.equal(incomingBadgeSources.get(page).pendingPairs().length,62,'Viewing preserves the full pending total');
   const next=gate();nextReceipt=next;if(category==='incoming')server.incomingPageGate=next;else server.matchPageGate=next;const sentinel=page.locator('#'+category+'-scroll-sentinel');await sentinel.scrollIntoViewIfNeeded();await eventually(()=>next.started,'Approaching the real sentinel starts one bounded next-page read');await page.evaluate(()=>{window.dispatchEvent(new Event('scroll'));window.dispatchEvent(new Event('scroll'));});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(requests().length,2,'Repeated scroll callbacks coalesce during the same pending cursor request');assert.equal(requests()[1].offset,50);assert.ok(requests()[1].cursor,'The continuation uses the original stable cursor rather than a new first page');assert.equal(await cards.count(),50,'Held unpainted tail rows cannot be acknowledged');assert.equal(seenSize(),50);
   next.release();await eventually(async()=>await cards.count()===62,'The next twelve cards append without replacing the first page');await eventually(()=>seenSize()===62,'Only the twelve newly painted tail IDs receive the next acknowledgement');assert.deepEqual(seenCalls(),[allIds.slice(0,50),allIds.slice(50)]);assert.equal(accountReads(),accountReadBaseline,'Appending and acknowledging a page do not reload the account or all owned entities');assert.equal(await cards.locator('.activity-new-label').count(),62,'Both batches retain their visit-scoped NEW labels');await eventually(async()=>await badge.innerText()==='62'&&await badge.evaluate(element=>element.classList.contains('is-total')&&element.classList.contains('is-active')),'Zero new events reveal the muted total');
   await navigate(page,viewport,'settings');await page.locator('#profile-form').waitFor();await navigate(page,viewport,category);await cards.first().waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});assert.equal(await cards.locator('.activity-new-label').count(),0,'A later visit reads durable timestamps and removes the sticky NEW labels');assert.equal(seenCalls().length,2);await page.reload({waitUntil:'domcontentloaded'});await cards.first().waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});assert.equal(seenCalls().length,2,'Reloads cannot acknowledge unrendered entries or repeat old receipts');assert.equal(server.credits,beforeCredits);assert.deepEqual(server.decisions,[]);assert.deepEqual(server.notifications.map(({id,readAt})=>({id,readAt})),beforeNotifications);
   console.log(`Infinite ${category} ${viewport.name}: sixty-two genuine rows, fifty-plus-twelve bounded cursor reads, coalesced scrolling, exact painted receipts, sticky NEW labels and durable muted totals passed.`);
  }finally{firstReceipt.release();nextReceipt?.release();server.incomingPageGate?.release();server.matchPageGate?.release();}},`infinite-${category}-${viewport.name}`);
 }
}

async function expiredIncomingCards(browser,viewport){
 const t=await fixture(browser,viewport),{page,server}=t;server.includeProfileActivity=true;server.active={kind:'property',id:ids.inactive};server.pendingPairCount=6;server.distinctPendingOwners=true;const decisionId=index=>'50000000-0000-4000-8000-'+String(index+1).padStart(12,'0');
 for(const index of [1,4,5])server.incomingSeen.set(decisionId(index),timestamp);for(const index of [3,4]){server.expiredIncomingIds.add(decisionId(index));server.incomingExpiries.set(decisionId(index),new Date(Date.now()-86400000).toISOString());}server.incomingExpiries.set(decisionId(2),new Date(Date.now()+12*3600000).toISOString());
 await inspect(t,async()=>{
  await page.goto(origin+'/#incoming',{waitUntil:'domcontentloaded'});await page.locator('#incoming-feed').waitFor();await eventually(()=>server.incomingSeen.size===6,'All actual rendered unseen history rows record their own first-view timestamps');const valid=page.locator('#incoming-valid-grid .incoming-card'),expired=page.locator('#incoming-expired-grid .incoming-card');assert.equal(await valid.count(),4);assert.equal(await expired.count(),2);assert.equal(await page.locator('.incoming-expired-section h2').innerText(),'Lejárt kérelmek');
  assert.deepEqual(await valid.evaluateAll(rows=>rows.map(row=>row.dataset.incomingDecisionId)),[decisionId(0),decisionId(2),decisionId(1),decisionId(5)],'Unseen valid requests precede seen valid requests without own receipt reordering');assert.equal(await page.locator('#incoming-feed .activity-new-label').count(),3,'Expired unseen history also retains its red NEW label until leaving this visit');
  for(const card of await expired.all()){assert.equal(await card.evaluate(element=>element.classList.contains('is-expired')),true);assert.equal(await card.getAttribute('data-action'),null,'Expired history has no whole-card reply/details action');assert.ok(await card.locator('button').evaluateAll(buttons=>buttons.every(button=>['public-listing-contact-info','account-type-info'].includes(button.dataset.action)?!button.disabled&&!button.closest('[inert]'):button.disabled||!!button.closest('[inert]'))),'Expired cards retain person/account information while every decision and comparison stays disabled');assert.equal(await card.locator('[data-action="incoming-like"]:disabled,[data-action="incoming-pass"]:disabled').count(),2);assert.equal(await card.locator('[data-action="connection-score"]:disabled').count(),1);assert.equal(await card.locator('a:not([tabindex="-1"])').count(),1,'The advertisement title remains the only navigation link');assert.ok(await card.locator('a:not([tabindex="-1"])').getAttribute('href'));assert.ok(await card.evaluate(element=>{const style=getComputedStyle(element),channels=(style.color.match(/\d+/g)||[]).slice(0,3).map(Number);return channels.length===3&&Math.max(...channels)-Math.min(...channels)<=20&&style.backgroundColor!=='rgb(255, 255, 255)';}),'Expired cards use muted grey text and a distinct neutral background');}
  const firstExpired=expired.first(),beforeOwner={decisions:server.decisions.length,credits:server.credits,active:clone(server.active),url:page.url()};await interact(viewport,firstExpired.locator('[data-account-help]'));await firstExpired.locator('[data-account-help-panel]').waitFor({state:'visible'});await page.keyboard.press('Escape');await firstExpired.locator('[data-account-help-panel]').waitFor({state:'hidden'});await interact(viewport,firstExpired.locator('[data-action="public-listing-contact-info"]'));const person=page.locator('.person-info-popup');await person.getByText(/elérhetőségei jelenleg rejtve vannak\./).waitFor();assert.equal(await person.locator('.contact-person-type').innerText(),'Magánszemély');assert.equal(await person.locator('a[href^="tel:"],a[href^="mailto:"],[data-action="owner-popup-open-chat"]').count(),0,'An expired unanswered request never reveals contact data');await interact(viewport,page.locator('.modal [data-action="close"]').last());await person.waitFor({state:'detached'});assert.equal(page.url(),beforeOwner.url);assert.deepEqual(server.active,beforeOwner.active);assert.equal(server.decisions.length,beforeOwner.decisions);assert.equal(server.credits,beforeOwner.credits,'Inspecting an expired advertiser cannot submit a response or debit credits');
  const urgent=page.locator(`[data-expires-at="${server.incomingExpiries.get(decisionId(2))}"]`);assert.equal(await urgent.count(),1);assert.equal(await urgent.evaluate(element=>element.classList.contains('is-urgent')),true);assert.match(await valid.first().locator('.incoming-expiry-label').innerText(),/nap/);await incomingBadge(page,6);assert.equal(server.decisions.length,0);await navigate(page,viewport,'settings');await navigate(page,viewport,'incoming');await page.locator('#incoming-feed').waitFor();assert.equal(await page.locator('#incoming-feed .activity-new-label').count(),0);assert.equal(server.incomingSeenReads.length,1);
  console.log(`Expired incoming ${viewport.name}: stable new/seen/history order, muted expired cards with private identity popups and disabled replies, urgent deadline, six preserved pending rows and visit-scoped NEW labels passed.`);
 },`expired-incoming-${viewport.name}`);
}

async function staleIncomingPage(browser,viewport){
 for(const fence of ['route','profile']){
  const t=await fixture(browser,viewport),{page,server}=t,pending=gate();server.includeProfileActivity=true;server.active={kind:'property',id:ids.inactive};server.pendingPairCount=62;server.distinctPendingOwners=true;
  await inspect(t,async()=>{try{
   await page.goto(origin+'/#incoming',{waitUntil:'domcontentloaded'});await page.locator('#incoming-feed').waitFor();await eventually(()=>server.incomingSeen.size===50,'The first page is genuinely displayed before its continuation is retired');server.incomingPageGate=pending;await page.locator('#incoming-scroll-sentinel').scrollIntoViewIfNeeded();await eventually(()=>pending.started,'The next twelve cards are held before they can render');
   if(fence==='route'){await navigate(page,viewport,'settings');await page.locator('#profile-form').waitFor();}
   else{await interact(viewport,page.locator('#workspace-profile-switch'));await interact(viewport,page.locator(`.modal [data-action="activate-one"][data-kind="property"][data-id="${ids.property}"]`));await page.locator(`#workspace-active-profile[data-active-id="${ids.property}"]`).waitFor();await finishProfileSwitch(page);}
   const before=server.incomingSeenReads.length;pending.release();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(server.incomingSeen.size,50,'A discarded unpainted tail cannot receive a view timestamp');assert.equal(server.incomingSeenReads.length,before);assert.equal(await page.locator('#incoming-feed').count(),0,'The retired page cannot append private cards into a different view');assert.equal(new URL(page.url()).hash,fence==='route'?'#settings':'#incoming');if(fence==='profile')assert.deepEqual(server.active,{kind:'property',id:ids.property});assert.equal(server.decisions.length,0);
   console.log(`Incoming cursor fence ${fence} ${viewport.name}: retired twelve-card response cannot render or acknowledge another route/profile passed.`);
  }finally{pending.release();}},`incoming-page-${fence}-${viewport.name}`);
 }
}

async function messageListFences(browser,viewport){
 for(const fence of ['profile','session','receipt']){
  const t=await fixture(browser,viewport),{page,server}=t,pending=gate();server.includeProfileActivity=true;
  server.matches.push(match(ids.secondMatch,clone(server.properties.find(item=>item.id===ids.inactive)),clone(server.foreignSearch)));
  try{await inspect(t,async()=>{
   // A stale background read requires an already painted authenticated shell.
   // The first uncached load intentionally waits for its private data before
   // mounting any profile control; hold only the subsequent scoped inbox GET.
   await page.goto(origin+'/#settings',{waitUntil:'domcontentloaded'});await page.locator('#profile-form').waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});
   if(fence!=='receipt')server.matchesGate=pending;
   await navigate(page,viewport,'messages');await page.locator('#workspace-profile-switch').waitFor();
   if(fence==='profile'){
    await eventually(()=>pending.started,'The old-profile scoped match read is held in flight');await interact(viewport,page.locator('#workspace-profile-switch'));await interact(viewport,page.locator(`.modal [data-action="activate-one"][data-kind="property"][data-id="${ids.inactive}"]`));await page.locator(`.conversation[data-id="${ids.secondMatch}"]`).waitFor();await finishProfileSwitch(page);pending.release();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(new URL(page.url()).hash,'#messages');assert.deepEqual(server.active,{kind:'property',id:ids.inactive});assert.equal(await page.locator(`.conversation[data-id="${ids.match}"]`).count(),0,'A late old-profile response never restores its previous row');assert.equal(await page.locator('.conversation-row').count(),1);assert.equal(await page.locator('#chat-form').count(),0);assert.deepEqual(server.messageReads,[],'Neither profile list acknowledges a chat');
   }else if(fence==='session'){
    await eventually(()=>pending.started,'The old-session match read is held in flight');await navigate(page,viewport,'settings');await page.locator('#profile-form').waitFor();await interact(viewport,page.locator('[data-action="disconnect"]').first());await page.locator('#landing-search-form').waitFor();pending.release();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(new URL(page.url()).hash,'#landing');assert.equal(await page.locator('.conversation-row,#chat-form').count(),0,'A retired session never restores private messages after its read completes');assert.deepEqual(server.messageReads,[]);
   }else{
    await page.locator(`.conversation[data-id="${ids.match}"]`).waitFor();assert.deepEqual(server.messageReads,[],'The initial list performs no receipt');server.messageReadGate=pending;await interact(viewport,page.locator(`.conversation[data-id="${ids.match}"]`));await page.locator('#chat-form').waitFor();await eventually(()=>server.messageReads.length===1,'The displayed chat begins its explicit receipt');assert.deepEqual(server.messageReads[0],{matchId:ids.match,messageIds:['message-'+ids.match]});await interact(viewport,page.locator('[data-action="messages-back"]'));await page.locator('.messages-inbox').waitFor();pending.release();server.messageReadGate=null;await eventually(()=>!!server.matches[0].messages[0].readAt,'The already displayed message receipt can complete');await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(new URL(page.url()).hash,'#messages');assert.equal(await page.locator('#chat-form').count(),0,'A late receipt never reopens the departed thread');assert.equal(await page.locator('.conversation-row').count(),1);assert.equal(server.messageReads.length,1,'Retiring a receipt never replays it from the list');
   }
  },`messages-${fence}-${viewport.name}`);}finally{pending.release();}
 }
 console.log(`Message list fences ${viewport.name}: unread list, stale profile and session responses, and late explicit receipts remain scoped.`);
}

async function bufferedDiscovery(browser,viewport){
 const t=await fixture(browser,viewport),{page,server}=t;server.accountType='agent';server.notifications=[];
 const own=server.searches[0],title=index=>`Pufferelt tesztotthon ${String(index).padStart(2,'0')}`;
 server.discoveryRows=Array.from({length:80},(_,index)=>{const listing={...property(`80000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`,'foreign-discovery-owner',title(index+1)),images:['/assets/living.jpg','/assets/kitchen.jpg'],ownerFirstName:'Anna',ownerAccountType:'private'};return {property:listing,searchRequest:clone(own),propertyId:listing.id,searchRequestId:own.id,compatibilityScore:100,isExact:true,compatible:true,reasons:[],matchDetails:[],likedYou:false};});
 let refill=null;
 await inspect(t,async()=>{try{
  await page.goto(origin+'/#discover',{waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:title(1),exact:true}).waitFor();await page.locator('#workspace-refresh-status').waitFor({state:'hidden'});
  const baseline=[...server.gets],counts=()=>Object.fromEntries(['/me','/me/entities','/feed','/feedback/pending'].map(path=>[path,server.gets.filter(value=>value===path).length]));assert.equal(counts()['/feed'],1,'The first real API read loads the initial batch of fifty');
  const candidate=await page.locator('#candidate').elementHandle();await interact(viewport,page.locator('#candidate [data-action="photo-gallery-open"][data-photo-index="1"]'));await page.locator('dialog.property-photo-lightbox').waitFor();assert.equal(await page.locator('.property-photo-lightbox-status').innerText(),'2 / 2');assert.ok((await page.locator('.property-photo-lightbox-canvas img').getAttribute('src')).endsWith('/kitchen.jpg'));
  await interact(viewport,page.locator('.property-photo-lightbox-previous'));assert.ok((await page.locator('.property-photo-lightbox-canvas img').getAttribute('src')).endsWith('/living.jpg'));await interact(viewport,page.locator('.property-photo-lightbox-close'));await page.locator('dialog.property-photo-lightbox').waitFor({state:'detached'});
  assert.equal(await candidate.evaluate(element=>element.isConnected),true,'Gallery navigation retains the recommendation card');assert.deepEqual(server.gets,baseline,'Photo navigation is entirely local and cannot rerun matching or owned-profile reads');
  server.failNextDecision=true;await interact(viewport,page.locator('.discovery-decision-dock [data-action="pass"]'));await page.locator('#toast').filter({hasText:'A tesztdöntés nem lett elmentve.'}).waitFor();assert.equal(await page.getByRole('heading',{name:title(1),exact:true}).count(),1,'A failed decision keeps the unacknowledged card');assert.equal(server.decisions.length,0);assert.deepEqual(server.gets,baseline,'A failed write does not start a speculative full refresh');
  const advance=async(index,liked=false)=>{await interact(viewport,page.locator('.discovery-decision-dock [data-action="'+(liked?'like':'pass')+'"]'));await page.getByRole('heading',{name:title(index+1),exact:true}).waitFor();assert.equal(server.decisions.length,index,'Each next card follows one acknowledged decision');};
  await advance(1);assert.equal(await page.locator('#workspace-credit-feedback').count(),0,'A free pass never invents a charge animation');await pauseActivityClock(page);await advance(2,true);const hud=await page.locator('#workspace-credit-feedback').elementHandle(),beforeScroll=await assertCreditHud(page,{delta:-1,before:100,after:99});assert.equal(server.credits,99);assert.equal(await page.locator('#workspace-credit-amount').innerText(),'99','The visible balance comes from the decision acknowledgement');assert.deepEqual(server.gets,baseline,'Normal decisions use the already loaded batch, not GET me/entities/feed/pending');
  await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));assert.deepEqual(await assertCreditHud(page,{delta:-1,before:100,after:99}),beforeScroll,'Automatic or manual scrolling does not move the viewport receipt');
  await interact(viewport,page.locator('#candidate [data-action="photo-gallery-open"]').first());await page.locator('dialog.property-photo-lightbox').waitFor();await assertCreditHud(page,{delta:-1,before:100,after:99});assert.equal(await hud.evaluate(element=>element===document.getElementById('workspace-credit-feedback')),true,'Opening a native gallery promotes the existing receipt rather than starting it again');await interact(viewport,page.locator('.property-photo-lightbox-close'));await page.locator('dialog.property-photo-lightbox').waitFor({state:'detached'});await page.clock.runFor(2800);await page.locator('#workspace-credit-feedback').waitFor({state:'detached'});await page.clock.resume();
  for(let index=3;index<=39;index++)await advance(index);
  assert.deepEqual(server.gets,baseline,'The first39 decisions consume the loaded fifty without any replacement feed');
  const beforeRefill=counts();refill=gate();server.feedGate=refill;await advance(40);await eventually(()=>refill.started,'A single low-water refill starts with ten cached cards remaining');
  assert.equal(counts()['/feed'],beforeRefill['/feed']+1);for(const path of ['/me','/me/entities','/feedback/pending'])assert.equal(counts()[path],beforeRefill[path],'Background refill fetches only recommendations');
  assert.equal(await page.locator('.workspace-candidates-loading').count(),0,'The buffered next card remains usable while a replacement batch is held');await advance(41);assert.equal(counts()['/feed'],beforeRefill['/feed']+1,'More decisions during a held refill cannot start another refill');
  await interact(viewport,page.locator('#workspace-profile-summary'));await page.locator('.criteria-summary').waitFor();const retainedModal=await page.locator('.modal').elementHandle();
  const refillResponse=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/feed');refill.release();await (await refillResponse).finished();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await retainedModal.evaluate(element=>element.isConnected),true,'A background refill cannot remount or dismiss a currently open profile summary');assert.equal(await page.locator('.criteria-summary').count(),1);await interact(viewport,page.locator('.criteria-summary-actions [data-action="close"]'));await page.locator('.modal').waitFor({state:'detached'});
  for(let index=42;index<=50;index++)await advance(index);
  assert.equal(await page.getByRole('heading',{name:title(51),exact:true}).count(),1,'Refill deduplicates the overlapping ten cards and appends the next unseen advertisement');assert.equal(new Set(server.decisions.map(item=>item.propertyId+':'+item.searchRequestId)).size,50,'Every accepted pair is decided once despite the overlapping feed response');
  assert.equal(counts()['/feed'],beforeRefill['/feed']+1,'The overlapping refill is merged once rather than triggering extra parallel reads');for(const path of ['/me','/me/entities','/feedback/pending'])assert.equal(counts()[path],beforeRefill[path]);
  console.log(`Buffered discovery ${viewport.name}: fifty-card consumption, acknowledged balance, local photo changes, failed-write retention, one background refill and overlapping-row deduplication passed.`);
 }finally{refill?.release();}},`buffered-discovery-${viewport.name}`);
}

const browser=await chromium.launch({headless:true});let failures=0;
const selectedCases=new Set((process.env.ACTIVITY_BROWSER_CASES||'').split(',').filter(Boolean)),selectedViewports=new Set((process.env.ACTIVITY_BROWSER_VIEWPORTS||'').split(',').filter(Boolean));
try{for(const viewport of viewports.filter(value=>!selectedViewports.size||selectedViewports.has(value.name)))for(const verify of [headerPopupWorkflow,accountWideLikes,eventTargets,deletionAndUnavailable,profileActivityNavigation,profileOverviewLayouts,infiniteActivityPages,expiredIncomingCards,staleIncomingPage,messageListFences,bufferedDiscovery].filter(value=>!selectedCases.size||selectedCases.has(value.name))){try{await verify(browser,viewport);}catch(error){failures++;console.error(`${verify.name} ${viewport.name}: ${error.stack||error}`);}}}finally{await browser.close();}
if(failures)process.exitCode=1;
