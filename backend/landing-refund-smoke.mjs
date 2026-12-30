import './smoke-email.mjs';
import {withTestAddress} from './smoke-address.mjs';
/** Real API integration. Loopback disposable CI only; the companion SQL fixture ages known decisions. */
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,chmod} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {locations} from '../dist/locations.js';
import {agglomerations} from '../dist/agglomerations-data.js';

const origin=new URL(process.argv[2]||'http://127.0.0.1:3000');
const mode=process.argv[3]||'--setup';
if(process.env.CI!=='true'||origin.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(origin.hostname)||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw new Error('Use only a disposable loopback CI API.');
const fixturePath=resolve('.local/landing-refund-fixture.json');
async function api(path,{token,method='GET',body,status=200}={}){
 body=withTestAddress(path,method,body);
 // The web proxy deliberately forwards only /api; internal jobs target the API directly.
 const internal=path.startsWith('/internal/');
 const response=await fetch(new URL(internal?path:'/api'+path,internal?'http://127.0.0.1:5080':origin),{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 assert.ok((Array.isArray(status)?status:[status]).includes(response.status),`${method} ${path}: HTTP ${response.status}`);
 const text=await response.text();return response.status>=400||!text?null:JSON.parse(text);
}
async function save(f){await mkdir(dirname(fixturePath),{recursive:true});await writeFile(fixturePath,JSON.stringify(f),{mode:0o600});await chmod(fixturePath,0o600);}
const active=(token,kind,id)=>api('/me/active',{token,method:'PUT',body:{kind,id}});
const decision=(token,p,s,liked=true)=>api('/decisions',{token,method:'POST',body:{propertyId:p.id,searchRequestId:s.id,liked}});
const byId=rows=>[...rows].sort((a,b)=>a.id.localeCompare(b.id));
// Only the per-request menu-opening boundary is volatile. Keep receipt/read
// timestamps, counts and the persisted visit watermark in restart snapshots.
function notificationSnapshot({visitThrough,...snapshot}){return snapshot;}
function noPrivateFields(value,path=[]){
 if(Array.isArray(value)){value.forEach((item,index)=>noPrivateFields(item,[...path,index]));return;}
 if(!value||typeof value!=='object')return;
 for(const [key,item] of Object.entries(value)){
  // One explicitly public image is allowed on a property teaser, never in a private owner object or a nested seed.
  if(key==='image'&&path.length===2&&path[0]==='properties'&&Number.isInteger(path[1])){
   assert.equal(typeof item,'string');assert.ok(item.length<=2000);
   if(item){const image=new URL(item);assert.equal(image.protocol,'https:');assert.equal(image.username,'');assert.equal(image.password,'');assert.ok(!/\s/.test(item));}
   continue;
  }
  assert.ok(!['ownerId','userId','name','email','phone','contact','address','description','passwordHash','images','image','imageUrl','propertyId','searchRequestId','searchId','creationRequestId','creationRequestHash','creationRequestHashVersion','publicListingKey','addressDetails','latitude','longitude','position','coordinates','geocodedAt','geocodingProvider','geocodingPlaceId','geocodingAddressKey'].includes(key),`Public teaser leaked ${key}`);
  noPrivateFields(item,[...path,key]);
 }
}
async function publicLanding(f){
 const national=await api('/public/landing');assert.equal(national.scope,'national');assert.equal(national.region,null);
 assert.equal(national.regions.length,20);assert.equal(new Set(national.regions.map(r=>r.id)).size,20);
 assert.ok(national.searches.length>0&&national.searches.length<=16);assert.ok(national.properties.length>0&&national.properties.length<=16);
 // The carousel extends beyond the diverse first sample through bounded,
 // anonymous pages. Replaying a continuation never skips its lookahead row.
 for(const kind of ['property','search']){
  const first=await api(`/public/landing/batch?kind=${kind}&limit=7`);
  assert.equal(first.kind,kind);assert.equal(first.scope,'national');assert.equal(first.region,null);assert.ok(first.items.length<=7);
  const seen=new Set();let page=first;
  for(let index=0;index<3;index++){
   noPrivateFields({properties:kind==='property'?page.items:[],searches:kind==='search'?page.items:[]});
   assert.ok(!JSON.stringify(page).includes(f.secret));
   for(const item of page.items){assert.match(item.sourceKey,new RegExp(`^${kind}-[a-f0-9]{64}$`));assert.ok(!seen.has(item.sourceKey),'Keyset continuation repeated a source');seen.add(item.sourceKey);}
   assert.equal(page.hasMore,typeof page.nextCursor==='string');
   if(!page.hasMore)break;
   assert.ok(page.nextCursor.length<=1024);
   const path=`/public/landing/batch?kind=${kind}&limit=7&cursor=${encodeURIComponent(page.nextCursor)}`;
   const next=await api(path);
   if(index===0){const replay=await api(path);assert.deepEqual(replay.items,next.items,'The same signed page can be retried without losing sources');assert.equal(replay.hasMore,next.hasMore);await api(`/public/landing/batch?kind=${kind==='property'?'search':'property'}&cursor=${encodeURIComponent(page.nextCursor)}`,{status:400});await api(`/public/landing/batch?kind=${kind}&region=HU321&cursor=${encodeURIComponent(page.nextCursor)}`,{status:400});}
   page=next;
  }
  const county=new Set();let cursor=null;
  for(let index=0;index<16;index++){
   const batch=await api(`/public/landing/batch?kind=${kind}&region=HU222&limit=48${cursor?'&cursor='+encodeURIComponent(cursor):''}`);
   assert.equal(batch.region.id,'HU222');assert.equal(batch.scope,'region');
   for(const item of batch.items){assert.ok(!county.has(item.sourceKey),'County continuation repeated a source');county.add(item.sourceKey);if(kind==='property')assert.equal(item.location,'Őriszentpéter');}
   if(!batch.hasMore){cursor=null;break;}assert.notEqual(batch.nextCursor,cursor,'Even an empty sparse-county window must advance');cursor=batch.nextCursor;
  }
  assert.equal(cursor,null,'A finite regional catalogue reaches its real end');
  assert.ok(county.size>0);
 }
 for(const suffix of ['kind=property&limit=49','kind=property&limit=0','kind=owner','kind=property&cursor=invalid','kind=property&region=missing'])await api('/public/landing/batch?'+suffix,{status:400});
 for(const page of [national,await api('/public/landing?region=HU222'),await api('/public/landing?region=HU321')]){
  noPrivateFields(page);const raw=JSON.stringify(page);assert.ok(!raw.includes(f.secret),'Public landing exposed a private description or address');
  for(const teaser of [...page.searches,...page.properties]){
   assert.equal(typeof teaser.ownerFirstName,'string');assert.ok(teaser.title.trim());
   assert.match(teaser.sourceKey,/^(property|search)-[a-f0-9]{64}$/);
   const kind=teaser.sourceKey.startsWith('property-')?'property':'search';assert.equal(teaser.href,`#listing/${kind}/${teaser.sourceKey}`);
  }
  for(const name of Object.values(f.displayNames))assert.ok(!raw.includes(name),'Anonymous cards must expose only the first name');
  for(const id of [...Object.values(f.ids),...Object.values(f.properties).map(p=>p.id),f.search.id,f.agentSearch.id])assert.ok(!raw.includes(id),'Public landing exposed source/owner IDs');
 }
 const vas=await api('/public/landing?region=HU222');assert.equal(vas.scope,'region');assert.equal(vas.region.id,'HU222');
 assert.ok(vas.properties.length>0);assert.ok(vas.properties.every(p=>p.location==='Őriszentpéter'),'County selection must filter properties before limiting');
 const hajdu=await api('/public/landing?region=HU321');assert.equal(hajdu.region.id,'HU321');assert.ok(hajdu.searches.length>0);
 const counties=JSON.parse(await readFile(new URL('./Otthonra.Api/Data/regions.json',import.meta.url),'utf8'));
 const countyCities=new Set(counties.regions.find(region=>region.id==='HU321').settlements);
 const regionLabels=new Set(locations.filter(location=>location.kind==='area'?agglomerations.find(area=>area.id===location.id).settlements.some(city=>countyCities.has(city)):countyCities.has(location.city)).map(location=>location.label));
 assert.ok(hajdu.searches.every(search=>search.locations.some(label=>regionLabels.has(label))),'Every varied preview must still match the selected county, including cross-county searches and areas');
 await api('/public/landing?region=unknown',{status:400});
}

if(mode==='--setup'){
 const suffix=Date.now()+'-'+Math.random().toString(16).slice(2),secret='PRIVATE-CONTENT-'+suffix.replace(/[0-9]/g,d=>String.fromCharCode(97+Number(d))),tokens={},ids={};
 const displayNames={seller:'Nagy Péter',buyer:'Kovács Anna',agent:'Szabó Eszter'};
 for(const [key,accountType] of [['seller','private'],['buyer','private'],['agent','agent']]){
  const session=await api('/auth/register',{method:'POST',body:{name:displayNames[key],email:`refund-${key}-${suffix}@example.test`,password:'RefundIntegration2026!',phone:'+36 30 555 0777',accountType}});tokens[key]=session.accessToken;ids[key]=session.user.id;
 }
 // Eleven seller requests spend22 credits; fund this disposable fixture with
 // the next supported package, while keeping production balances untouched.
 for(const key of ['seller','agent'])await api('/credits/demo-topup',{token:tokens[key],method:'POST',body:{amount:key==='seller'?50:20}});
 const property={condition:'Jó',buildingFloors:3,hideStreet:true,hideHouseNumber:true,title:'Napfényes otthon az Őrségben',description:secret,locationId:'city:Őriszentpéter',city:'Őriszentpéter',district:'',type:'Lakás',price:55000000,area:77,rooms:3,wholeRooms:3,halfRooms:0,floor:2,address:secret+' street 10',images:[],balcony:false,elevator:false};
 const criteria={title:'Tágas otthont keresek több városban',description:secret,locationIds:['city:Őriszentpéter','city:Debrecen'],city:'Őriszentpéter',type:'Lakás',maxPrice:70000000,minArea:60,maxArea:100,minRooms:2,maxRooms:4,balcony:false,elevator:false};
 const search=await api('/searches',{token:tokens.buyer,method:'POST',body:criteria,status:201});
 const agentSearch=await api('/searches',{token:tokens.agent,method:'POST',body:criteria,status:201});
 await active(tokens.buyer,'search',search.id);await active(tokens.agent,'search',agentSearch.id);
 const properties={},cases={};
 for(const name of ['due','timelyPass','timelyLike','latePass','lateLike','young','freePass','agentDue','privateFree','seenBefore','seenAt','seenAfter','warningUnseen','warningSeen','warningFree']){
  const p=await api('/properties',{token:tokens.seller,method:'POST',body:property,status:201});properties[name]=p;
  if(name==='agentDue'){assert.equal((await decision(tokens.agent,p,agentSearch)).charged,1);cases[name]={actor:'agent',kind:'search',propertyId:p.id,searchId:agentSearch.id,expected:1};}
  else if(['privateFree','warningFree'].includes(name)){await active(tokens.buyer,'search',search.id);assert.equal((await decision(tokens.buyer,p,search)).charged,0);cases[name]={actor:'buyer',kind:'search',propertyId:p.id,searchId:search.id,expected:0};}
  else{
   // Each mutual case needs two unconnected fixed profiles. Keep the pending
   // refund search unconnected until its own late reply in --verify.
   const caseSearch=['timelyLike','lateLike'].includes(name)
    ?await api('/searches',{token:tokens.buyer,method:'POST',body:{...criteria,title:'Önálló kölcsönös visszatérítéspróba: '+name},status:201})
    :search;
   await active(tokens.seller,'property',p.id);assert.equal((await decision(tokens.seller,p,caseSearch,name!=='freePass')).charged,name==='freePass'?0:2);
   cases[name]={actor:'seller',kind:'property',propertyId:p.id,searchId:caseSearch.id,expected:['due','latePass','lateLike','seenAfter'].includes(name)?2:0};
   if(['timelyPass','timelyLike','latePass','lateLike'].includes(name)){
    await active(tokens.buyer,'search',caseSearch.id);
    await decision(tokens.buyer,p,caseSearch,name.endsWith('Like'));
   }
  }
 }
 await active(tokens.buyer,'search',search.id);
 const reports=[];
 for(const [entityKind,entityId] of [['property',properties.due.id],['search',agentSearch.id]]){
  const receipt=await api('/reports',{token:tokens.buyer,method:'POST',body:{entityKind,entityId,reason:'no_longer_current'},status:201});
  assert.equal(receipt.reason,'no_longer_current');assert.equal(Object.hasOwn(receipt,'createdAt'),false);
  const repeat=await api('/reports',{token:tokens.buyer,method:'POST',body:{entityKind,entityId,reason:'no_longer_current'}});assert.equal(repeat.id,receipt.id);assert.equal(repeat.alreadyReported,true);reports.push({id:receipt.id,entityKind,entityId});
 }
 const f={tokens,ids,properties,search,agentSearch,cases,reports,secret,displayNames,balances:{},notificationBaselines:{}};
 for(const key of Object.keys(tokens)){
  const entities=await api('/me/entities',{token:tokens[key]});
  for(const c of Object.values(cases).filter(c=>c.actor===key)){
   const row=entities.decisions.find(d=>d.propertyId===c.propertyId&&d.searchId===c.searchId&&d.actorKind===c.kind);assert.ok(row);c.decisionId=row.id;
  }
  f.balances[key]=(await api('/me',{token:tokens[key]})).credits;
  const notes=await api('/notifications',{token:tokens[key]});
  assert.equal(notes.items.filter(item=>item.kind==='like_refund').length,0);
  assert.equal(notes.unreadCount,notes.total,'Existing activity starts independently unread');
  f.notificationBaselines[key]={total:notes.total,unreadCount:notes.unreadCount};
 }
 await api('/notifications',{status:401});
 await api('/internal/refunds/run',{token:tokens.seller,method:'POST',status:[401,403,404]});
 await publicLanding(f);await save(f);
 console.log('Landing/refund setup passed: anonymous privacy and counties, new report reason for both roles, real paid/free/replied decision cases.');
}else{
 const f=JSON.parse(await readFile(fixturePath,'utf8'));
 if(mode==='--verify'){
  const inbox=await api('/incoming-likes?limit=50',{token:f.tokens.buyer});
  assert.equal(inbox.items.length,inbox.total,'This isolated fixture fits in one page, including rejected history');
  const rejectedInbox=inbox.items.filter(item=>item.status==='rejected');
  const rejectedCases=[f.cases.timelyPass,f.cases.latePass];
  assert.deepEqual(rejectedInbox.map(item=>item.incomingDecisionId).sort(),rejectedCases.map(item=>item.decisionId).sort(),
   'Timely and late rejections remain visible as history of their original requests');
  const ownDecisions=(await api('/me/entities',{token:f.tokens.buyer})).decisions;
  for(const item of rejectedInbox){
   const source=rejectedCases.find(c=>c.decisionId===item.incomingDecisionId);
   assert.equal(item.propertyId,source.propertyId);assert.equal(item.searchRequestId,source.searchId);
   assert.equal(item.myDecision,'passed');assert.equal(item.oppositeDecisionId,source.decisionId);assert.equal(item.oppositeDecisionLiked,true);
   const own=ownDecisions.find(row=>row.propertyId===source.propertyId&&row.searchRequestId===source.searchId&&row.actorKind==='search');
   assert.ok(own);assert.equal(own.liked,false);assert.equal(item.myDecisionId,own.id);
   assert.equal(item.myDecisionAt,own.createdAt);assert.equal(item.rejectedAt,own.createdAt);
  }
  const pendingInbox=inbox.items.filter(item=>item.status!=='rejected');
  assert.ok(pendingInbox.every(item=>item.myDecision===null),'Only unanswered requests contribute to pending activity');
  const expired=inbox.items.find(item=>item.incomingDecisionId===f.cases.due.decisionId);
  assert.ok(expired,'Expired unanswered requests remain in the recipient history');assert.equal(expired.isExpired,true);assert.equal(expired.incomingSeenAt,null);
  assert.equal(Date.parse(expired.expiresAt)-Date.parse(f.originalCreatedAt[f.cases.due.decisionId]),14*24*60*60*1000,'The deadline is derived from the immutable original request time');
  // An actual first view after expiry remains useful history, but cannot erase
  // the credit refund already owed at the original fourteen-day deadline.
  const viewed=await api('/incoming-likes/seen',{token:f.tokens.buyer,method:'POST',body:{kind:'search',id:f.search.id,decisionIds:[f.cases.due.decisionId]}});
  assert.equal(viewed.items.length,1);assert.equal(viewed.items[0].id,f.cases.due.decisionId);assert.ok(Date.parse(viewed.items[0].seenAt));
  // Simultaneous catch-up paths exercise the same durable refunds independently.
  await Promise.all(Array.from({length:12},(_,i)=>api(['/me','/credits/ledger','/notifications','/me/entities'][i%4],{token:f.tokens[i%2===0?'seller':'agent']})));
  await Promise.all(Array.from({length:6},()=>api('/notifications',{token:f.tokens.buyer})));
  for(const [key,expectedRefund,count,warnings] of [['seller',8,4,1],['agent',1,1,0],['buyer',0,0,2]]){
   const token=f.tokens[key],profile=await api('/me',{token}),baseline=f.notificationBaselines[key];assert.equal(profile.credits,f.balances[key]+expectedRefund);assert.equal(profile.unreadNotificationCount,baseline.unreadCount+count+warnings);
   if(key==='buyer'){const counts=profile.profileActivity.find(item=>item.kind==='search'&&item.id===f.search.id);assert.equal(counts.pendingIncomingLikeCount,pendingInbox.length,'Pending activity includes expired unanswered requests and excludes rejected history');assert.equal(counts.unseenIncomingLikeCount,2,'Only the young and last-day unseen requests count as NEW; expired unseen rows do not');}
   const notifications=await api('/notifications',{token});assert.equal(notifications.total,baseline.total+count+warnings);assert.equal(notifications.unreadCount,baseline.unreadCount+count+warnings);assert.equal(notifications.items.length,notifications.total);
   const refundItems=notifications.items.filter(item=>item.kind==='like_refund');assert.equal(refundItems.length,count);
   const expiring=notifications.items.filter(item=>item.kind==='incoming_expiring');assert.equal(expiring.length,warnings,'Only still-pending requests inside their last24h receive a once-only warning, irrespective of seen state or price');
   if(warnings){
    assert.deepEqual(expiring.map(item=>item.target.propertyId).sort(),(key==='seller'?[f.properties.warningFree.id]:[f.properties.warningUnseen.id,f.properties.warningSeen.id]).sort());
    for(const notice of expiring){assert.equal(notice.target.page,'incoming');assert.equal(notice.target.entityKind,key==='seller'?'property':'search');assert.equal(notice.target.entityId,key==='seller'?f.properties.warningFree.id:f.search.id);assert.equal(notice.decisionId,null);assert.equal(notice.readAt,null);assert.match(notice.text,/24/);const context=await api('/notifications/'+notice.id+'/context',{token});assert.equal(context.available,true);assert.equal(context.item.myDecision,null);assert.equal(context.item.searchRequestId,f.search.id);await api('/notifications/'+notice.id+'/context',{token:f.tokens[key==='seller'?'buyer':'seller'],status:404});}
   }
   const expectedCases=Object.values(f.cases).filter(c=>c.actor===key&&c.expected>0);
   assert.deepEqual(refundItems.map(n=>n.decisionId).sort(),expectedCases.map(c=>c.decisionId).sort());
   for(const n of refundItems){assert.equal(n.amount,expectedCases.find(c=>c.decisionId===n.decisionId).expected);assert.ok(n.text.includes('14'));assert.equal(n.readAt,null);assert.ok(!Object.hasOwn(n,'userId'));}
   const ledger=await api('/credits/ledger',{token}),refunds=ledger.filter(e=>e.refundedDecisionId);
   assert.equal(refunds.length,count);assert.equal(refunds.reduce((sum,e)=>sum+e.amount,0),expectedRefund);
   const entities=await api('/me/entities',{token});for(const c of Object.values(f.cases).filter(c=>c.actor===key)){const d=entities.decisions.find(d=>d.id===c.decisionId);assert.equal(Boolean(d.refundedAt),c.expected>0);}
   for(const query of ['offset=-1','limit=0','limit=101'])await api('/notifications?'+query,{token,status:400});
  }
  const sellerNotes=await api('/notifications',{token:f.tokens.seller}),first=sellerNotes.items.find(item=>item.kind==='like_refund');assert.ok(first);
  await api('/notifications/'+first.id+'/read',{token:f.tokens.buyer,method:'PUT',status:404});
  const read=await api('/notifications/'+first.id+'/read',{token:f.tokens.seller,method:'PUT'});assert.ok(read.readAt);
  assert.equal((await api('/notifications/'+first.id+'/read',{token:f.tokens.seller,method:'PUT'})).readAt,read.readAt);
  assert.equal((await api('/me',{token:f.tokens.seller})).unreadNotificationCount,sellerNotes.unreadCount-1);
  const pages=await Promise.all([0,1,sellerNotes.total-1].map(offset=>api('/notifications?offset='+offset+'&limit=1',{token:f.tokens.seller})));
  assert.equal(new Set(pages.flatMap(p=>p.items.map(n=>n.id))).size,3);assert.equal(pages[0].hasMore,true);assert.equal(pages[2].hasMore,false);
  // A late reply can still match the original like without reclaiming the refund.
  const late=await decision(f.tokens.buyer,f.properties.due,f.search);assert.ok(late.matchId);assert.equal(late.charged,0);
  await active(f.tokens.seller,'property',f.properties.due.id);
  const repeat=await decision(f.tokens.seller,f.properties.due,f.search);assert.equal(repeat.charged,0);assert.equal(repeat.recorded,false);assert.equal(repeat.credits,f.balances.seller+8);
  // Replaying the original request after an opposite rejection neither resends
  // interest nor starts a new paid period; the opposite choice stays immutable.
  await active(f.tokens.seller,'property',f.properties.timelyPass.id);
  const rejectedReplay=await decision(f.tokens.seller,f.properties.timelyPass,{id:f.cases.timelyPass.searchId});assert.equal(rejectedReplay.recorded,false);assert.equal(rejectedReplay.charged,0);
  await api('/decisions',{token:f.tokens.seller,method:'POST',body:{propertyId:f.properties.timelyPass.id,searchRequestId:f.cases.timelyPass.searchId,liked:false},status:409});
  f.final={};for(const key of Object.keys(f.tokens))f.final[key]={credits:(await api('/me',{token:f.tokens[key]})).credits,notifications:notificationSnapshot(await api('/notifications',{token:f.tokens[key]})),ledger:byId(await api('/credits/ledger',{token:f.tokens[key]}))};
  await save(f);console.log('Refund API verification passed: seen-before/at-deadline suppress refunds, late views/replies preserve owed credits, seen/unseen last-day warnings arrive once, rejected/expired replay is immutable, concurrent refunds and late mutual match preserve privacy/history.');
 }else if(mode==='--preserved'){
  for(const key of Object.keys(f.tokens)){
   assert.equal((await api('/me',{token:f.tokens[key]})).credits,f.final[key].credits);
   assert.deepEqual(notificationSnapshot(await api('/notifications',{token:f.tokens[key]})),f.final[key].notifications);
   assert.deepEqual(byId(await api('/credits/ledger',{token:f.tokens[key]})),f.final[key].ledger);
  }
  console.log('Refund restart preservation passed: balances, unique credits, original notifications/read timestamps and charge ledger remain unchanged.');
 }else throw new Error('Unknown landing/refund smoke phase.');
}
