import './smoke-email.mjs';
/** Account-wide activity notifications against an explicitly disposable CI API. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile,readFile,chmod} from 'node:fs/promises';
import {resolve} from 'node:path';
import {withTestAddress} from './smoke-address.mjs';

const origin=new URL(process.argv[2]||'http://127.0.0.1:3000');
if(process.env.CI!=='true'||origin.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(origin.hostname)||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw new Error('Use only a disposable loopback CI API.');
const fixturePath=resolve('.local/activity-notifications-fixture.json');
const mode=process.argv[3]||'--create';
const guid=value=>{assert.match(value,/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);return value;};
async function save(value){await mkdir(resolve('.local'),{recursive:true});await writeFile(fixturePath,JSON.stringify(value),{mode:0o600});await chmod(fixturePath,0o600);}
async function api(path,{token,method='GET',body,status=200}={}){
 body=withTestAddress(path,method,body);
 const response=await fetch(new URL('/api'+path,origin),{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 assert.ok((Array.isArray(status)?status:[status]).includes(response.status),`${method} ${path}: HTTP ${response.status}`);
 const raw=await response.text();return raw?JSON.parse(raw):null;
}
const active=(owner,kind,id)=>api('/me/active',{token:owner.token,method:'PUT',body:{kind,id}});
const page=(owner,offset=0)=>api(`/notifications?offset=${offset}&limit=50`,{token:owner.token});
const context=(owner,id,status=200)=>api(`/notifications/${id}/context`,{token:owner.token,status});
const mark=(owner,id,status=200)=>api(`/notifications/${id}/read`,{token:owner.token,method:'PUT',status});
const visit=(owner,through)=>api('/notifications/visit',{token:owner.token,method:'POST',body:{through}});
const profile=owner=>api('/me',{token:owner.token});
const conversation=async(owner,id)=>(await api('/matches',{token:owner.token})).find(item=>item.id===id);
const readMessages=(owner,id,messageIds,status=200)=>api(`/matches/${id}/messages/read`,{token:owner?.token,method:'POST',body:{messageIds},status});
function conversationSummary(rows){return rows.map(row=>({id:row.id,unread:row.unread,messages:row.messages.map(message=>({id:message.id,senderId:message.senderId,text:message.text,createdAt:message.createdAt,readAt:message.readAt}))})).sort((a,b)=>a.id.localeCompare(b.id));}
const decide=(owner,property,search,liked=true)=>api('/decisions',{token:owner.token,method:'POST',body:{propertyId:property.id,searchRequestId:search.id,liked}});
const hasTarget=(item,kind,id)=>item.target?.entityKind===kind&&item.target?.entityId===id;
async function onlyNotice(owner,kind,predicate=()=>true){const rows=(await page(owner)).items.filter(item=>item.kind===kind&&predicate(item));assert.equal(rows.length,1,`Expected exactly one ${kind} event`);return rows[0];}
function noContact(value,f){
 const raw=JSON.stringify(value);for(const item of f.owners)for(const secret of [item.email,item.phone])assert.ok(!raw.includes(secret),'Unmatched notification/context leaked a contact');
 const inspect=node=>{if(!node||typeof node!=='object')return;for(const [key,child]of Object.entries(node)){if(key==='addressDetails')assert.equal(child,null,'An unmatched property may expose only a null private-address placeholder');else assert.doesNotMatch(key,/^(?:geocodingPlaceId|latitude|longitude|position|coordinates|password(?:Hash)?)$/i,'Unmatched notification/context leaked a private field');inspect(child);}};inspect(value);
}
function sourceSummary(items){return items.map(item=>({kind:item.kind,amount:item.amount,target:item.target??null,text:item.text,readAt:item.readAt??null})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));}
async function checkpoint(f){f.snapshots={};for(const owner of f.owners){const notices=await page(owner);const me=await profile(owner);assert.equal(me.unreadNotificationCount,notices.unreadCount);assert.equal(me.newNotificationCount,notices.newCount);assert.equal(me.notificationLastVisitAt,notices.visitedAt);assert.ok(Number.isFinite(Date.parse(notices.visitThrough)));f.snapshots[owner.id]={credits:me.credits,total:notices.total,unreadCount:notices.unreadCount,newCount:notices.newCount,visitedAt:notices.visitedAt,items:sourceSummary(notices.items),conversations:conversationSummary(await api('/matches',{token:owner.token}))};}await save(f);}


const lifecyclePath=resolve('.local/request-lifecycle-fixture.json');
async function saveLifecycle(f){await mkdir(resolve('.local'),{recursive:true});await writeFile(lifecyclePath,JSON.stringify(f),{mode:0o600});await chmod(lifecyclePath,0o600);}
const loadLifecycle=async()=>JSON.parse(await readFile(lifecyclePath,'utf8'));
const change=(owner,id,action,requestId=randomUUID(),status=200)=>api('/decisions/'+id+'/change',{token:owner.token,method:'POST',body:{action,requestId},status});
const freshDeadline=(at,deadline)=>assert.equal(Date.parse(deadline)-Date.parse(at),14*24*60*60*1000);
async function runLifecycleMode(){
 const criteria={locationIds:['city:Debrecen'],city:'Debrecen',type:'Lakás',minPrice:null,maxPrice:90000000,minArea:20,maxArea:null,minRooms:1,maxRooms:null,balcony:false,elevator:false};
 const listing={condition:'Jó',floor:1,buildingFloors:3,hideStreet:true,hideHouseNumber:true,locationId:'city:Debrecen',city:'Debrecen',type:'Lakás',price:50000000,area:60,rooms:2,wholeRooms:2,halfRooms:0,balcony:false,elevator:false,images:[],street:'OTTHONRA TEST',houseNumber:'1',postalCode:null};
 let address=100;
 const makeSearch=(owner,title)=>api('/searches',{token:owner.token,method:'POST',body:{...criteria,title},status:201});
 const makeProperty=(owner,title,extra={})=>api('/properties',{token:owner.token,method:'POST',body:{...listing,title,houseNumber:String(++address),...extra},status:201});
 if(mode==='--lifecycle-create'){
  const suffix=randomUUID(),owners=[];
  for(const [name,phone]of [['Lifecycle Eladó','+36 30 555 9111'],['Lifecycle Kereső','+36 30 555 9122'],['Lifecycle Kívülálló','+36 30 555 9133']]){
   const email='lifecycle-'+owners.length+'-'+suffix+'@example.test';
   const session=await api('/auth/register',{method:'POST',body:{name,email,phone,password:'LifecycleIntegration2026!',accountType:'private'}});
   owners.push({id:guid(session.user.id),token:session.accessToken,email,phone:session.user.phone});
  }
  const [seller,buyer,outsider]=owners;
  await api('/credits/demo-topup',{token:seller.token,method:'POST',body:{amount:20}});
  const cases={};
  for(const key of ['resend','blocked','accept','release','late','reconsider','reconsiderLate']){
   const property=await makeProperty(seller,'Életciklus '+key),search=await makeSearch(buyer,'Életciklus '+key);
   cases[key]={property,search};
  }
  for(const key of ['resend','blocked','late','reconsiderLate']){
   const row=cases[key];await active(seller,'property',row.property.id);
   row.sent=await decide(seller,row.property,row.search);guid(row.sent.decisionId);assert.equal(row.sent.charged,2);
  }
  for(const key of ['blocked','release','reconsiderLate']){
   const row=cases[key];await active(buyer,'search',row.search.id);
   row.negative=await decide(buyer,row.property,row.search,false);guid(row.negative.decisionId);
  }
  const accepted=cases.accept;
  await active(buyer,'search',accepted.search.id);accepted.sent=await decide(buyer,accepted.property,accepted.search);
  await active(seller,'property',accepted.property.id);accepted.negative=await decide(seller,accepted.property,accepted.search,false);
  const reconsider=cases.reconsider;await active(seller,'property',reconsider.property.id);
  reconsider.negative=await decide(seller,reconsider.property,reconsider.search,false);
  const reviewSearch=await makeSearch(outsider,'Ötvennél több korábbi elutasítás');
  const f={owners,seller,buyer,outsider,cases,review:{search:reviewSearch},changes:[],createdAt:new Date().toISOString()};
  await saveLifecycle(f);
  console.log('Lifecycle MySQL fixture: seven isolated real API pairs, immutable current decisions and paid original ledger sources prepared.');
  return;
 }
 const f=await loadLifecycle(),{seller,buyer,outsider,cases}=f;
 const remember=(owner,id,action,requestId,result)=>{f.changes.push({actorUserId:owner.id,sourceDecisionId:id,action,requestId,createdDecisionId:result.decisionId??null});return result;};
 if(mode==='--lifecycle'){
  // All ages are prepared in the disposable MySQL helper, never in the product API.
  let row=cases.blocked;
  await active(buyer,'search',row.search.id);
  const rejected=(await api('/incoming-likes',{token:buyer.token})).items.find(item=>item.incomingDecisionId===row.sent.decisionId);
  assert.ok(rejected);assert.equal(rejected.status,'rejected');assert.equal(rejected.myDecision,'passed');assert.equal(rejected.myDecisionId,row.negative.decisionId);
  assert.equal(rejected.oppositeDecisionId,row.sent.decisionId);assert.ok(rejected.rejectedAt);
  assert.equal((await profile(buyer)).pendingIncomingLikeCount,0,'Rejected history is not a pending new request');
  const seenBody={kind:'search',id:row.search.id,decisionIds:[row.sent.decisionId]};
  const seen=await api('/incoming-likes/seen',{token:buyer.token,method:'POST',body:seenBody});
  assert.equal(seen.items.length,1);assert.ok(seen.items[0].seenAt,'An explicitly displayed rejected history can be acknowledged');
  const seenAgain=await api('/incoming-likes/seen',{token:buyer.token,method:'POST',body:seenBody});
  assert.equal(seenAgain.items[0].seenAt,seen.items[0].seenAt);assert.equal(seenAgain.activity.unseenIncomingLikeCount,0);

  await api('/decisions',{token:buyer.token,method:'POST',body:{propertyId:row.property.id,searchRequestId:row.search.id,liked:true},status:409});
  await change(buyer,row.negative.decisionId,'accept',randomUUID(),409);
  await active(seller,'property',row.property.id);
  const blockedCredits=(await profile(seller)).credits;
  await change(seller,row.sent.decisionId,'resend',randomUUID(),409);
  assert.equal((await profile(seller)).credits,blockedCredits,'A declined sender cannot renew the request or spend credits');
  await active(buyer,'search',row.search.id);
  const releaseKey=randomUUID(),released=await Promise.all(Array.from({length:6},()=>change(buyer,row.negative.decisionId,'release',releaseKey)));
  assert.equal(released.filter(item=>item.recorded).length,1);assert.ok(released.every(item=>item.decisionId===null&&item.myDecision===null&&item.charged===0));
  remember(buyer,row.negative.decisionId,'release',releaseKey,released[0]);
  await change(buyer,row.negative.decisionId,'release',randomUUID(),409);
  await active(seller,'property',row.property.id);
  const renewKey=randomUUID(),renew=remember(seller,row.sent.decisionId,'resend',renewKey,await change(seller,row.sent.decisionId,'resend',renewKey));
  assert.equal(renew.charged,2);assert.notEqual(renew.decisionId,row.sent.decisionId);row.renewed=renew;
  row=cases.resend;await active(seller,'property',row.property.id);
  const before=(await profile(seller)).credits,key=randomUUID();
  const renewed=await Promise.all(Array.from({length:8},()=>change(seller,row.sent.decisionId,'resend',key)));
  assert.equal(renewed.filter(item=>item.recorded).length,1);assert.equal(renewed.filter(item=>item.charged===2).length,1);
  assert.ok(renewed.every(item=>item.decisionId===renewed[0].decisionId));assert.notEqual(renewed[0].decisionId,row.sent.decisionId);
  assert.equal((await profile(seller)).credits,before-2,'Concurrent resends charge exactly once');
  row.renewed=remember(seller,row.sent.decisionId,'resend',key,renewed[0]);
  assert.ok(Date.parse(row.renewed.decidedAt)>=Date.now()-60000);
  const outbound=(await api('/outgoing-likes',{token:seller.token})).items.find(item=>item.outgoingDecisionId===row.renewed.decisionId);
  assert.ok(outbound);assert.equal(outbound.status,'pending');freshDeadline(outbound.sentAt,outbound.expiresAt);
  const replay=await decide(seller,row.property,row.search);assert.equal(replay.recorded,false);assert.equal(replay.charged,0);assert.equal(replay.decisionId,row.renewed.decisionId);
  await change(outsider,row.sent.decisionId,'resend',randomUUID(),404);
  await change(seller,row.sent.decisionId,'release',key,409);
  row=cases.accept;await active(seller,'property',row.property.id);
  const acceptCredits=(await profile(seller)).credits,acceptKey=randomUUID();
  const accepted=await Promise.all(Array.from({length:6},()=>change(seller,row.negative.decisionId,'accept',acceptKey)));
  assert.equal(accepted.filter(item=>item.recorded).length,1);assert.equal(accepted.filter(item=>item.charged===2).length,1);
  assert.ok(accepted.every(item=>item.matchId===accepted[0].matchId&&item.matchId));
  assert.equal((await profile(seller)).credits,acceptCredits-2);
  row.accepted=remember(seller,row.negative.decisionId,'accept',acceptKey,accepted[0]);
  row=cases.reconsider;await active(seller,'property',row.property.id);
  const reconsiderCredits=(await profile(seller)).credits,reconsiderKey=randomUUID();
  await change(outsider,row.negative.decisionId,'reconsider',randomUUID(),404);
  const reconsidered=await Promise.all(Array.from({length:6},()=>change(seller,row.negative.decisionId,'reconsider',reconsiderKey)));
  assert.equal(reconsidered.filter(item=>item.recorded).length,1);assert.equal(reconsidered.filter(item=>item.charged===2).length,1);
  assert.ok(reconsidered.every(item=>item.decisionId===reconsidered[0].decisionId&&!item.matchId));
  assert.equal((await profile(seller)).credits,reconsiderCredits-2,'Reconsidering a rejected recommendation sends one normally priced request');
  row.reconsidered=remember(seller,row.negative.decisionId,'reconsider',reconsiderKey,reconsidered.find(item=>item.recorded));
  const reconsiderOutbound=(await api('/outgoing-likes',{token:seller.token})).items.find(item=>item.outgoingDecisionId===row.reconsidered.decisionId);
  assert.ok(reconsiderOutbound);assert.equal(reconsiderOutbound.status,'pending');freshDeadline(reconsiderOutbound.sentAt,reconsiderOutbound.expiresAt);
  await active(buyer,'search',row.search.id);
  const reconsiderIncoming=(await api('/incoming-likes',{token:buyer.token})).items.find(item=>item.incomingDecisionId===row.reconsidered.decisionId);
  assert.ok(reconsiderIncoming,'The action must deliver an actual incoming request, not merely clear the old rejection');
  await active(seller,'property',row.property.id);
  await change(seller,row.negative.decisionId,'reconsider',randomUUID(),409);
  await change(seller,row.reconsidered.decisionId,'reconsider',randomUUID(),409);
  await change(seller,row.negative.decisionId,'accept',reconsiderKey,409);
  row=cases.reconsiderLate;await active(buyer,'search',row.search.id);
  await change(buyer,row.negative.decisionId,'accept',randomUUID(),409);
  const lateKey=randomUUID();row.reconsidered=remember(buyer,row.negative.decisionId,'reconsider',lateKey,await change(buyer,row.negative.decisionId,'reconsider',lateKey));
  assert.ok(row.reconsidered.matchId,'Explicit reconsideration can accept still-present consent after the old request deadline');
  assert.equal(row.reconsidered.charged,0);assert.notEqual(row.reconsidered.decisionId,row.negative.decisionId);
  row=cases.late;await active(buyer,'search',row.search.id);
  row.accepted=await decide(buyer,row.property,row.search);assert.ok(row.accepted.matchId,'Expired sender consent remains valid for late ordinary acceptance');
  assert.equal(row.accepted.charged,0);
  row=cases.release;await active(buyer,'search',row.search.id);
  const unpromptedKey=randomUUID();row.released=remember(buyer,row.negative.decisionId,'release',unpromptedKey,await change(buyer,row.negative.decisionId,'release',unpromptedKey));
  assert.equal(row.released.hasRejected,false);
  row.repeatedPass=await decide(buyer,row.property,row.search,false);assert.notEqual(row.repeatedPass.decisionId,row.negative.decisionId);
  assert.equal(row.repeatedPass.charged,0);
  const freeKey=randomUUID(),freeReconsider=await Promise.all(Array.from({length:4},()=>change(buyer,row.repeatedPass.decisionId,'reconsider',freeKey)));
  assert.equal(freeReconsider.filter(item=>item.recorded).length,1);assert.ok(freeReconsider.every(item=>item.charged===0&&!item.matchId&&item.myDecision==='liked'));
  row.reconsidered=remember(buyer,row.repeatedPass.decisionId,'reconsider',freeKey,freeReconsider.find(item=>item.recorded));
  assert.notEqual(row.reconsidered.decisionId,row.repeatedPass.decisionId);
  // A full first page must not trap review in the same first fifty rejected cards.
  await active(outsider,'search',f.review.search.id);
  f.review.properties=[];f.review.decisions=[];
  for(let index=0;index<52;index++){
   const property=await makeProperty(seller,'Korábbi elutasítás '+index,{area:60+index,price:50000000+index*100000});
   f.review.properties.push(property);
   f.review.decisions.push((await decide(outsider,property,f.review.search,false)).decisionId);
  }
  const first=await api('/feed?reviewRejected=true',{token:outsider.token});
  assert.equal(first.reviewRejected,true);assert.equal(first.items.length,50);assert.ok(first.nextCursor);
  assert.ok(first.items.every(item=>item.myDecision==='passed'&&item.myDecisionId));
  const firstCard=first.items[0],reviewKey=randomUUID();
  remember(outsider,firstCard.myDecisionId,'release',reviewKey,await change(outsider,firstCard.myDecisionId,'release',reviewKey));
  const second=await api('/feed?reviewRejected=true&cursor='+encodeURIComponent(first.nextCursor),{token:outsider.token});
  assert.equal(second.items.length,2,'Releasing an earlier card cannot offset-skip the remaining rejected records');
  assert.ok(second.nextCursor);const third=await api('/feed?reviewRejected=true&cursor='+encodeURIComponent(second.nextCursor),{token:outsider.token});assert.equal(third.items.length,0);assert.equal(third.nextCursor,null);assert.equal(new Set([...first.items,...second.items].map(item=>item.myDecisionId)).size,52);
  await active(buyer,'search',cases.release.search.id);
  await api('/feed?reviewRejected=true&cursor='+encodeURIComponent(first.nextCursor),{token:buyer.token,status:[400,409]});
  f.review.firstPage=first.items.map(item=>item.myDecisionId);f.review.secondPage=second.items.map(item=>item.myDecisionId);
  f.review.releasedDecisionId=firstCard.myDecisionId;
  f.finalCredits={seller:(await profile(seller)).credits,buyer:(await profile(buyer)).credits};
  await saveLifecycle(f);
  console.log('Lifecycle MySQL API: charged/idempotent fresh14day resends, declined gating, reconsideration, release, late consent, rejected history and ranked review beyond50 passed.');
  return;
 }
 if(mode==='--lifecycle-refund'){
  const sourceId=f.cases.blocked.renewed.decisionId;
  await profile(seller);await profile(seller);
  const notice=await onlyNotice(seller,'like_refund',item=>item.decisionId===sourceId);assert.equal(notice.amount,2);
  assert.equal((await page(seller)).items.filter(item=>item.kind==='like_refund'&&item.decisionId===sourceId).length,1);
  f.freshRoundRefund={decisionId:sourceId,noticeId:notice.id};await saveLifecycle(f);
  console.log('Lifecycle MySQL refunds: a cleared earlier-round rejection cannot suppress the fresh paid request refund and repeated catch-up refunds once.');
  return;
 }
 if(mode==='--lifecycle-alerts-create'){
  const search=await makeSearch(buyer,'Értesítést váró külön keresés');
  await active(buyer,'search',search.id);
  // Owned-profile bells work before the owner has exhausted existing results.
  const alertPath='/discovery-alerts/search/'+search.id;
  assert.ok((await api('/feed',{token:buyer.token})).items.length>0,'The owned-profile toggle must be exercised with existing results');
  const noticesBeforeEnable=(await page(buyer)).items.filter(item=>item.kind==='discovery_available'&&hasTarget(item,'search',search.id)).length;
  assert.equal((await api(alertPath,{token:buyer.token,method:'PUT',body:{enabled:true}})).enabled,true);
  assert.equal((await api(alertPath,{token:buyer.token})).enabled,true);
  assert.equal((await page(buyer)).items.filter(item=>item.kind==='discovery_available'&&hasTarget(item,'search',search.id)).length,noticesBeforeEnable,'Enabling alerts is a settings write, not an immediate old-stock notification');
  assert.equal((await api(alertPath,{token:buyer.token,method:'PUT',body:{enabled:false}})).enabled,false);
  // Exhaust the small isolated CI catalogue through ordinary real decisions.
  let drained=0;
  while(true){
   const feed=await api('/feed',{token:buyer.token});if(!feed.items.length)break;
   for(const item of feed.items){
    await api('/decisions',{token:buyer.token,method:'POST',body:{propertyId:item.propertyId,searchRequestId:item.searchRequestId,liked:false}});
    assert.ok(++drained<=500,'Disposable alert setup unexpectedly exceeds its bounded catalogue');
   }
  }
  await api(alertPath,{method:'PUT',body:{enabled:true},status:401});
  await api(alertPath,{token:outsider.token,method:'PUT',body:{enabled:true},status:404});
  const enabled=await api(alertPath,{token:buyer.token,method:'PUT',body:{enabled:true}});
  assert.equal(enabled.enabled,true);
  const duplicate=await api(alertPath,{token:buyer.token,method:'PUT',body:{enabled:true}});assert.deepEqual(duplicate,enabled);
  const own=(await api('/discovery-alerts',{token:buyer.token})).items;
  assert.equal(own.filter(item=>item.id===search.id).length,1);
  const property=await makeProperty(seller,'Új ajánlat az értesítéshez',{houseNumber:'701'});
  assert.ok((await api('/feed',{token:buyer.token})).items.some(item=>item.propertyId===property.id),'The new source must satisfy the ordinary canonical feed before checking alerts');
  f.alerts={search,property,drained,path:alertPath,before:(await page(buyer)).items.filter(item=>item.kind==='discovery_available'&&hasTarget(item,'search',search.id)).length};
  await saveLifecycle(f);
  console.log('Discovery alert MySQL fixture: live-feed and exhausted-feed toggles, foreign/anonymous guards and one idempotent subscription prepared with a new compatible source.');
  return;
 }
 if(mode==='--lifecycle-alerts-run'){
  await api('/test/activity/discovery-alerts/run',{method:'POST',status:401});
  const checked=await api('/test/activity/discovery-alerts/run',{token:buyer.token,method:'POST'});
  if(checked.emitted===0){const diagnostic=await readFile(resolve('.local/dev.log'),'utf8'),start=diagnostic.lastIndexOf('A discovery alert batch failed');if(start>=0)console.log(diagnostic.slice(start,start+6000));}
  const notice=await onlyNotice(buyer,'discovery_available',item=>hasTarget(item,'search',f.alerts.search.id));
  assert.equal(notice.readAt,null);
  await active(buyer,'search',cases.release.search.id);
  const resolved=await context(buyer,notice.id);assert.equal(resolved.available,true);assert.equal(resolved.canActivate,true);
  assert.equal(resolved.target.page,'discover');assert.equal(resolved.target.entityId,f.alerts.search.id);noContact(resolved,f);
  await context(outsider,notice.id,404);await mark(outsider,notice.id,404);
  const read=await mark(buyer,notice.id);assert.ok(read.readAt);
  f.alerts.notice={id:notice.id,readAt:read.readAt};
  // A second source version is material, but the counterpart is already observed.
  await api('/properties/'+f.alerts.property.id,{token:seller.token,method:'PUT',body:{...listing,title:f.alerts.property.title,houseNumber:'701',price:f.alerts.property.price+100000}});
  await saveLifecycle(f);
  console.log('Discovery alert MySQL API: committed source produces owner notification, inactive-profile target, private context and independent first-read receipt.');
  return;
 }
 if(mode==='--lifecycle-alerts-dedup'){
  await api('/test/activity/discovery-alerts/run',{token:buyer.token,method:'POST'});
  const notice=await onlyNotice(buyer,'discovery_available',item=>hasTarget(item,'search',f.alerts.search.id));
  assert.equal(notice.id,f.alerts.notice.id);assert.equal(notice.readAt,f.alerts.notice.readAt);
  await api(f.alerts.path,{token:buyer.token,method:'PUT',body:{enabled:false}});
  assert.equal((await api(f.alerts.path,{token:buyer.token})).enabled,false);
  assert.ok(!(await api('/discovery-alerts',{token:buyer.token})).items.some(item=>item.id===f.alerts.search.id));
  f.alerts.afterUnsubscribe=await makeProperty(seller,'Már nem kér értesítést',{houseNumber:'702'});
  await saveLifecycle(f);
  console.log('Discovery alert MySQL API: a repeated material edit is deduplicated and the owner can unsubscribe.');
  return;
 }
 if(mode==='--lifecycle-alerts-disabled'){
  await api('/test/activity/discovery-alerts/run',{token:buyer.token,method:'POST'});
  const notice=await onlyNotice(buyer,'discovery_available',item=>hasTarget(item,'search',f.alerts.search.id));
  assert.equal(notice.id,f.alerts.notice.id);assert.equal(notice.readAt,f.alerts.notice.readAt);
  console.log('Discovery alert MySQL API: disabled subscription creates no new notification even after a new eligible committed source.');
  return;
 }
 throw new Error('Unknown lifecycle integration phase');
}
if(mode.startsWith('--lifecycle')){await runLifecycleMode();process.exit(0);}

if(mode==='--verify'||mode==='--verify-upgrade'){
 const f=JSON.parse(await readFile(fixturePath,'utf8'));
 for(const owner of f.owners){
  const notices=await page(owner),me=await profile(owner),before=f.snapshots[owner.id];
  assert.equal(me.credits,before.credits,'Notification migration/restart must not change credits');
  assert.equal(me.unreadNotificationCount,notices.unreadCount);
  assert.equal(me.newNotificationCount,notices.newCount);
  assert.equal(me.notificationLastVisitAt,notices.visitedAt);
  assert.equal(notices.total,before.total,'Notification catch-up cannot duplicate source events');
  assert.deepEqual(conversationSummary(await api('/matches',{token:owner.token})),before.conversations,'Message first-read receipts and unread counts must survive notification upgrade and restart independently');
  // Legacy refunds retain their exact first-read timestamp even when generic activities are backfilled.
  if(owner.id===f.sender.id){const legacy=notices.items.find(item=>item.id===f.legacyRefund.id);assert.ok(legacy);assert.equal(legacy.kind,'like_refund');assert.equal(legacy.readAt,f.legacyRefund.readAt);assert.equal(legacy.decisionId,f.legacyRefund.decisionId);}
  if(mode==='--verify'){
   assert.equal(notices.newCount,before.newCount,'An ordinary restart must preserve the menu visit watermark');
   assert.equal(notices.visitedAt,before.visitedAt);
   assert.deepEqual(sourceSummary(notices.items),before.items,'Same-source startup must preserve the complete activity/read snapshot');
  }else {assert.equal(notices.visitedAt,null);assert.equal(notices.newCount,notices.total,'An additive upgrade from a schema without a visit watermark starts without hiding any historical activity');}
 }
 if(mode==='--verify-upgrade')f.deletedNoticeId=(await onlyNotice(f.recipient,'incoming_like',item=>hasTarget(item,'search',f.searchC.id))).id;
 const gone=await context(f.recipient,f.deletedNoticeId);assert.equal(gone.available,false);assert.equal(gone.canActivate,false);assert.equal(gone.item??null,null);
 if(mode==='--verify-upgrade'){
  // Persist a real visit after the additive old-schema upgrade. The next API
  // restart must preserve it while the independently read refund stays read.
  const opening=await page(f.sender),receipt=await visit(f.sender,opening.visitThrough);assert.equal(receipt.newCount,0);
  assert.equal((await page(f.sender)).unreadCount,opening.unreadCount);
  f.persistedVisit={ownerId:f.sender.id,visitedAt:receipt.visitedAt};
  await checkpoint(f);
 }
 console.log(`Activity notifications ${mode.slice(2)}: owner activity count, credit balances, first-read refund state, unavailable deleted context and restart/backfill deduplication passed.`);
 process.exit(0);
}
if(mode==='--feedback'){
 const f=JSON.parse(await readFile(fixturePath,'utf8'));
 // The store helper sets only this disposable buyer's sampling counter to19.
 await active(f.sender,'search',f.senderSearch.id);
 const passed=await decide(f.sender,f.feedbackProperty,f.senderSearch,false);assert.ok(passed.feedbackPrompt?.id,'The prepared rejection must issue a feedback request');
 const promptId=guid(passed.feedbackPrompt.id);
 const before=(await page(f.recipient)).items.filter(item=>item.kind==='feedback_received').length;
 const answers=await Promise.all(Array.from({length:6},()=>api(`/feedback/${promptId}`,{token:f.sender.token,method:'POST',body:{reason:'layout'}})));
 assert.equal(answers.filter(item=>item.alreadyAnswered===false).length,1);assert.ok(answers.every(item=>item.accepted));
 const received=await onlyNotice(f.recipient,'feedback_received',item=>hasTarget(item,'property',f.feedbackProperty.id));assert.equal(received.readAt,null);assert.equal((await page(f.recipient)).items.filter(item=>item.kind==='feedback_received').length,before+1);
 const target=await context(f.recipient,received.id);assert.equal(target.available,true);assert.equal(target.target.page,'insights');assert.equal(target.target.entityId,f.feedbackProperty.id);assert.equal(target.item??null,null);
 await context(f.outsider,received.id,404);
 // Backdating the unanswered paid like causes the existing, real refund path to run.
 const refunded=await onlyNotice(f.sender,'like_refund',item=>item.decisionId===f.deletedDecisionId);assert.equal(refunded.amount,2);
 const marked=await mark(f.sender,refunded.id);assert.ok(marked.readAt);f.legacyRefund={id:marked.id,readAt:marked.readAt,decisionId:marked.decisionId};
 await checkpoint(f);
 console.log('Activity notification feedback: concurrent paid response creates one seller event with anonymous context; legacy paid-like refund remains independently readable.');
 process.exit(0);
}
assert.equal(mode,'--create');
const suffix=randomUUID(),owners=[];
for(const [name,phone]of [['Recipient Ági','+36 30 555 9011'],['Sender Péter','+36 30 555 9022'],['Outsider Anna','+36 30 555 9033']]){
 const email=`activity-${owners.length}-${suffix}@example.test`;
 const session=await api('/auth/register',{method:'POST',body:{name,email,phone,password:'NotificationIntegration2026!',accountType:'private'}});
 owners.push({id:guid(session.user.id),token:session.accessToken,email,phone:session.user.phone});
}
const [recipient,sender,outsider]=owners;
const criteria={locationIds:['city:Debrecen'],city:'Debrecen',type:'Lakás',minPrice:null,maxPrice:90000000,minArea:20,maxArea:null,minRooms:1,maxRooms:null,balcony:false,elevator:false};
const listing={condition:'Jó',floor:1,buildingFloors:3,hideStreet:true,hideHouseNumber:true,locationId:'city:Debrecen',city:'Debrecen',type:'Lakás',price:50000000,area:60,rooms:2,wholeRooms:2,halfRooms:0,balcony:false,elevator:false,images:[],street:'OTTHONRA TEST',houseNumber:'1',postalCode:null};
const createSearch=(owner,title)=>api('/searches',{token:owner.token,method:'POST',body:{...criteria,title},status:201});
const createProperty=(owner,title)=>api('/properties',{token:owner.token,method:'POST',body:{...listing,title},status:201});
const searchA=await createSearch(recipient,'Éppen aktív keresés'),searchB=await createSearch(recipient,'Másik, nem aktív keresés'),searchC=await createSearch(recipient,'Később törölt keresés');
const senderSearch=await createSearch(sender,'Visszajelzést adó kereső');
const p1=await createProperty(sender,'Az első beérkező ajánlat'),p2=await createProperty(sender,'Ajánlat később törölt profilra'),feedbackProperty=await createProperty(recipient,'Visszajelzést váró ingatlan');
await api('/credits/demo-topup',{token:sender.token,method:'POST',body:{amount:20}});await active(recipient,'search',searchA.id);await active(sender,'property',p1.id);
const creditsBefore=(await profile(sender)).credits;
const likes=await Promise.all(Array.from({length:8},()=>decide(sender,p1,searchB)));
assert.equal(likes.filter(item=>item.charged===2).length,1);assert.equal((await profile(sender)).credits,creditsBefore-2);
let liked=await onlyNotice(recipient,'incoming_like',item=>hasTarget(item,'search',searchB.id));assert.equal(liked.readAt,null);assert.equal(liked.target.page,'incoming');
assert.equal((await api('/me/entities',{token:recipient.token})).active.id,searchA.id,'Receiving a notification must not change the selected profile');
await api('/notifications',{status:401});await context(outsider,liked.id,404);await mark(outsider,liked.id,404);
let resolved=await context(recipient,liked.id);assert.equal(resolved.available,true);assert.equal(resolved.canActivate,true);assert.equal(resolved.item.propertyId,p1.id);assert.equal(resolved.item.searchRequestId,searchB.id);assert.equal(resolved.item.matchId??null,null);
noContact(resolved,{owners});assert.equal((await api('/me/entities',{token:recipient.token})).active.id,searchA.id,'Viewing a context must not activate it implicitly');
assert.equal((await onlyNotice(recipient,'incoming_like')).readAt,null,'Listing/fetching notifications alone never marks them read');
const reads=await Promise.all(Array.from({length:8},()=>mark(recipient,liked.id)));assert.ok(reads[0].readAt);assert.ok(reads.every(item=>item.readAt===reads[0].readAt));assert.ok(reads.every(item=>Number.isInteger(item.unreadCount)));assert.equal((await mark(recipient,liked.id)).readAt,reads[0].readAt);
await active(recipient,'search',searchB.id);const mutual=await decide(recipient,p1,searchB);assert.ok(mutual.matchId);const matchId=guid(mutual.matchId);
const matchesR=await onlyNotice(recipient,'match_created',item=>item.target?.matchId===matchId),matchesS=await onlyNotice(sender,'match_created',item=>item.target?.matchId===matchId);assert.notEqual(matchesR.id,matchesS.id);
assert.ok(hasTarget(matchesR,'search',searchB.id));assert.ok(hasTarget(matchesS,'property',p1.id));
await api(`/matches/${matchId}/messages`,{token:outsider.token,method:'POST',body:{text:'Unauthorized message'},status:404});
const sent=await api(`/matches/${matchId}/messages`,{token:sender.token,method:'POST',body:{text:'Érdeklődés a másik saját profilhoz.'},status:201});
const message=await onlyNotice(recipient,'message_received',item=>item.target?.matchId===matchId);assert.ok(hasTarget(message,'search',searchB.id));assert.equal((await page(sender)).items.filter(item=>item.kind==='message_received').length,0);
await readMessages(null,matchId,[sent.id],401);await readMessages(outsider,matchId,[sent.id],404);await readMessages(recipient,randomUUID(),[sent.id],404);
let chat=await conversation(recipient,matchId);assert.equal(chat.unread,1);assert.equal(chat.messages[0].readAt,null,'Loading a conversation never acknowledges its messages');
assert.equal((await conversation(sender,matchId)).unread,0,'Own sent messages never count as unread');
await api(`/matches/${matchId}/messages/read`,{token:recipient.token,method:'POST',body:{},status:400});
await readMessages(recipient,matchId,null,400);await readMessages(recipient,matchId,['00000000-0000-0000-0000-000000000000'],400);await readMessages(recipient,matchId,Array(501).fill(sent.id),400);
await mark(recipient,message.id);assert.equal((await conversation(recipient,matchId)).unread,1,'Reading an activity notification must leave the corresponding message unread');
const shownIds=chat.messages.filter(item=>item.senderId!==recipient.id).map(item=>item.id);
const later=await api(`/matches/${matchId}/messages`,{token:sender.token,method:'POST',body:{text:'A megjelenítés után érkezett üzenet.'},status:201});
const noticeBeforeRead=sourceSummary((await page(recipient)).items);
assert.equal((await readMessages(recipient,matchId,[...shownIds,sent.id,randomUUID()])).unread,1,'A message arriving after the displayed snapshot must stay unread');
assert.deepEqual(sourceSummary((await page(recipient)).items),noticeBeforeRead,'Reading messages must preserve all activity notification receipts');
chat=await conversation(recipient,matchId);const firstMessageReadAt=chat.messages.find(item=>item.id===sent.id).readAt;assert.ok(firstMessageReadAt);assert.equal(chat.messages.find(item=>item.id===later.id).readAt,null);
const concurrentReads=Array.from({length:8},()=>readMessages(recipient,matchId,shownIds));
const [concurrentMessage]=await Promise.all([api(`/matches/${matchId}/messages`,{token:sender.token,method:'POST',body:{text:'Párhuzamos nyugtázás közben érkezett üzenet.'},status:201}),...concurrentReads]);
chat=await conversation(recipient,matchId);assert.equal(chat.unread,2);assert.equal(chat.messages.find(item=>item.id===sent.id).readAt,firstMessageReadAt,'Repeated concurrent acknowledgements preserve the first read timestamp');assert.equal(chat.messages.find(item=>item.id===concurrentMessage.id).readAt,null);
const reply=await api(`/matches/${matchId}/messages`,{token:recipient.token,method:'POST',body:{text:'Válasz az egyeztetésre.'},status:201});
assert.equal((await readMessages(recipient,matchId,[reply.id])).unread,2);assert.equal((await conversation(recipient,matchId)).messages.find(item=>item.id===reply.id).readAt,null,'A sender cannot acknowledge their own message for the recipient');
assert.equal((await readMessages(sender,matchId,[sent.id])).unread,1);assert.equal((await conversation(recipient,matchId)).messages.find(item=>item.id===sent.id).readAt,firstMessageReadAt);
assert.equal((await readMessages(sender,matchId,[reply.id])).unread,0);
await active(recipient,'search',searchA.id);resolved=await context(recipient,message.id);assert.equal(resolved.available,true);assert.equal(resolved.target.matchId,matchId);assert.equal(resolved.target.page,'messages');
assert.deepEqual(await api('/matches?activeOnly=true',{token:recipient.token}),[],'Active-profile cards exclude unread historical conversations');
await api(`/searches/${searchB.id}`,{token:recipient.token,method:'DELETE',status:204});
assert.equal((await readMessages(recipient,matchId,[])).unread,2,'Archived owned profiles retain account-wide conversation access');
// Both fixed profiles must be unconnected for a new conversation between the
// same two people. The original property retains its archived-search history.
const otherProperty=await createProperty(sender,'Másik ingatlan az új kereséshez');await active(sender,'property',otherProperty.id);
await decide(sender,otherProperty,searchA);const otherMutual=await decide(recipient,otherProperty,searchA);assert.ok(otherMutual.matchId);
const otherMessage=await api(`/matches/${otherMutual.matchId}/messages`,{token:sender.token,method:'POST',body:{text:'Másik kereséshez tartozó beszélgetés.'},status:201});
assert.equal((await readMessages(recipient,matchId,[otherMessage.id])).unread,2);
assert.equal((await conversation(recipient,otherMutual.matchId)).messages.find(item=>item.id===otherMessage.id).readAt,null,'A displayed ID from another conversation cannot acknowledge that message');
assert.equal((await readMessages(recipient,otherMutual.matchId,[later.id])).unread,1);
assert.equal((await conversation(recipient,matchId)).messages.find(item=>item.id===later.id).readAt,null,'Cross-conversation IDs must leave the original unread receipt untouched');
assert.deepEqual((await api('/matches?activeOnly=true',{token:recipient.token})).map(item=>item.id),[otherMutual.matchId]);
await active(sender,'property',p2.id);await decide(sender,p2,searchC);const deletedNotice=await onlyNotice(recipient,'incoming_like',item=>hasTarget(item,'search',searchC.id));
await api(`/searches/${searchC.id}`,{token:recipient.token,method:'DELETE',status:204});assert.ok(!(await api('/me/entities',{token:recipient.token})).searchRequests.some(item=>item.id===searchC.id));
resolved=await context(recipient,deletedNotice.id);assert.equal(resolved.available,false);assert.equal(resolved.canActivate,false);assert.equal(resolved.item??null,null);await mark(recipient,deletedNotice.id);
const credit=await onlyNotice(sender,'credit_added');assert.equal(credit.amount,20);assert.equal(credit.target.page,'credits');
await api('/credits/demo-topup',{token:recipient.token,method:'POST',body:{amount:20}});
const campaign=await api(`/properties/${feedbackProperty.id}/feedback-packages`,{token:recipient.token,method:'POST',body:{size:10,requestId:randomUUID()}});assert.ok(campaign.package?.id);
// The badge means activity since the menu's last opening, not unread items.
// Merely loading pages/context or acknowledging a row must not clear it.
await api('/notifications/visit',{method:'POST',body:{through:new Date().toISOString()},status:401});
await api('/notifications/visit',{token:recipient.token,method:'POST',body:{through:'not-a-date'},status:400});
await api('/notifications/visit',{token:recipient.token,method:'POST',body:{},status:400});
await api('/notifications/visit',{token:recipient.token,method:'POST',body:{through:'0001-01-01T00:00:00Z'},status:400});
const initialPage=await page(recipient),initialUnread=initialPage.unreadCount;
assert.equal(initialPage.visitedAt,null);
assert.equal(initialPage.newCount,initialPage.total);assert.ok(initialUnread<initialPage.newCount);
assert.equal((await profile(recipient)).newNotificationCount,initialPage.total);
await page(recipient,1);await context(recipient,message.id);await mark(recipient,liked.id);
assert.equal((await page(recipient)).newCount,initialPage.total);
const originalReads=new Map(initialPage.items.map(item=>[item.id,item.readAt]));
const opening=await page(recipient);
await api(`/matches/${matchId}/messages`,{token:sender.token,method:'POST',body:{text:'Új értesítés a menü megnyitása közben.'},status:201});
let acknowledged=await visit(recipient,opening.visitThrough);
assert.equal(acknowledged.visitedAt,opening.visitThrough);assert.equal(acknowledged.newCount,1,'A new event after the captured opening boundary must remain new');
assert.equal((await page(recipient)).unreadCount,initialUnread+1,'A menu visit must never mark individual notifications read');
const outsiderReceipt=await visit(outsider,opening.visitThrough);assert.equal(outsiderReceipt.newCount,0);assert.equal((await page(recipient)).newCount,1);
const futureReceipt=await visit(recipient,'2099-01-01T00:00:00.000000Z');assert.ok(Date.parse(futureReceipt.visitedAt)<=Date.now());assert.equal(futureReceipt.newCount,0);
await api(`/matches/${matchId}/messages`,{token:sender.token,method:'POST',body:{text:'Egy jövőbeli időbélyeg sem rejtheti el ezt.'},status:201});
acknowledged=await visit(recipient,opening.visitThrough);assert.equal(acknowledged.visitedAt,futureReceipt.visitedAt);assert.equal(acknowledged.newCount,1,'An old tab must not move the menu watermark backwards');
const newerOpening=await page(recipient);
await api(`/matches/${matchId}/messages`,{token:sender.token,method:'POST',body:{text:'Párhuzamos böngészőfülek után is új marad.'},status:201});
const concurrentVisits=await Promise.all(Array.from({length:8},(_,index)=>visit(recipient,index%2?opening.visitThrough:newerOpening.visitThrough)));
assert.ok(concurrentVisits.every(item=>item.newCount>=1));
acknowledged=await visit(recipient,opening.visitThrough);assert.equal(acknowledged.visitedAt,newerOpening.visitThrough);assert.equal(acknowledged.newCount,1);
const finalPage=await page(recipient);assert.equal(finalPage.newCount,1);assert.equal((await profile(recipient)).newNotificationCount,1);
assert.equal(finalPage.visitedAt,newerOpening.visitThrough);assert.match(finalPage.visitedAt,/Z$/);assert.equal((await profile(recipient)).notificationLastVisitAt,finalPage.visitedAt);
for(const item of finalPage.items)if(originalReads.has(item.id))assert.equal(item.readAt,originalReads.get(item.id),'Menu visits must preserve every first-read timestamp');
const f={owners,recipient,sender,outsider,searchA,searchB,searchC,senderSearch,p1,p2,feedbackProperty,matchId,messageId:sent.id,deletedNoticeId:deletedNotice.id,deletedDecisionId:null,packageId:guid(campaign.package.id),readNotice:{id:liked.id,readAt:reads[0].readAt}};
await save(f);
console.log('Account activity MySQL API: inactive profile likes, concurrent idempotent event/billing, owner privacy, exact context, independent first-read states, both match recipients, new message and deleted-subject history passed.');
