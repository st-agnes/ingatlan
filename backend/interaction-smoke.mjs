import './smoke-email.mjs';
import {withTestAddress} from './smoke-address.mjs';
/** Actual MySQL/API coverage for account visibility, contextual reports and incoming likes. */
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,chmod} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {request as httpRequest} from 'node:http';
import {gunzipSync,brotliDecompressSync} from 'node:zlib';
const origin=new URL(process.argv[2]||'http://127.0.0.1:3000'),mode=process.argv[3];
if(origin.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(origin.hostname)||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw new Error('Use only a disposable loopback API.');
const fixturePath=resolve('.local/interaction-fixture.json');
async function api(path,{token,method='GET',body,status=200}={}){
 body=withTestAddress(path,method,body);
 const response=await fetch(new URL('/api'+path,origin),{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 assert.ok((Array.isArray(status)?status:[status]).includes(response.status),`${method} ${path}: HTTP ${response.status}`);
 const text=await response.text();return response.status>=400||!text?null:JSON.parse(text);
}
async function save(f){await mkdir(dirname(fixturePath),{recursive:true});await writeFile(fixturePath,JSON.stringify(f),{mode:0o600});await chmod(fixturePath,0o600);}
function rawApi(path,token,encoding){return new Promise((resolveRequest,reject)=>{
 const request=httpRequest(new URL('/api'+path,origin),{method:'GET',headers:{Authorization:`Bearer ${token}`,'Accept-Encoding':encoding},timeout:20000},response=>{
  const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>resolveRequest({status:response.statusCode,headers:response.headers,body:Buffer.concat(chunks)}));response.on('error',()=>reject(new Error('API compression response failed.')));
 });request.on('timeout',()=>request.destroy(new Error('API compression probe timed out.')));request.on('error',()=>reject(new Error('API compression probe failed.')));request.end();
});}
async function verifyCompression(token,expected){
 // fetch transparently decompresses; use raw HTTP to prove the actual wire
 // representation through the web proxy, without printing credentials.
 const [identity,gzip,brotli]=await Promise.all(['identity','gzip','br'].map(encoding=>rawApi('/me/entities',token,encoding)));
 for(const reply of [identity,gzip,brotli])assert.equal(reply.status,200);
 assert.equal(identity.headers['content-encoding'],undefined);assert.deepEqual(JSON.parse(identity.body),expected);
 for(const [reply,encoding,decompress] of [[gzip,'gzip',gunzipSync],[brotli,'br',brotliDecompressSync]]){
  assert.equal(reply.headers['content-encoding'],encoding);assert.match(reply.headers.vary||'',/(?:^|,)\s*Accept-Encoding\s*(?:,|$)/i);
  assert.deepEqual(JSON.parse(decompress(reply.body)),expected,'Negotiated compression preserves the complete API representation');
  assert.ok(reply.body.length<identity.body.length*.7,'JSON read compression must substantially reduce bytes on the wire');
 }
}
const active=(token,kind,id)=>api('/me/active',{token,method:'PUT',body:{kind,id}});
const decision=(token,p,s,liked=true,status=200)=>api('/decisions',{token,method:'POST',body:{propertyId:p.id,searchRequestId:s.id,liked},status});
async function pendingBadge(token,expected){assert.equal((await api('/me',{token})).pendingIncomingLikeCount,expected,'The navigation badge must count only the active owned profile’s unanswered interests');}
const displayNames={a1:'Nagy Péter',a2:'Tóth Márk',b1:'Kovács Anna',b2:'Szabó Eszter'};
function privatePage(page){for(const row of page.items){assert.equal(row.property.address,'');assert.ok(['pending','expired','rejected'].includes(row.status));assert.equal(row.myDecision,row.status==='rejected'?'passed':null);if(row.status==='rejected'){assert.ok(row.myDecisionId);assert.ok(Number.isFinite(Date.parse(row.rejectedAt)));assert.equal(row.rejectedAt,row.myDecisionAt);}assert.equal(row.matchId,null);for(const entity of [row.property,row.searchRequest]){for(const field of ['phone','email','contact','passwordHash','ownerName'])assert.equal(Object.hasOwn(entity,field),false);assert.ok(['Péter','Márk','Anna','Eszter'].includes(entity.ownerFirstName));}assert.ok(row.matchDetails.length>=5);assert.equal(row.likedYou,true);assert.ok(!Number.isNaN(Date.parse(row.likedAt)));}const serialized=JSON.stringify(page);for(const name of Object.values(displayNames))assert.ok(!serialized.includes(name),'Incoming cards must expose only the first name before contact access');}
function incomingSnapshot(page){
 const {snapshotAt,nextCursor,...persisted}=page;
 assert.equal(typeof snapshotAt,'string');assert.ok(Number.isFinite(Date.parse(snapshotAt)),'Each read captures a valid sorting boundary');
 assert.ok(Number.isInteger(page.limit)&&page.limit>=1&&page.limit<=50);
 if(page.hasMore){assert.equal(typeof nextCursor,'string');assert.match(nextCursor,/^[A-Za-z0-9_-]{1,768}$/);}
 else assert.equal(nextCursor,null);
 return persisted;
}
async function verify(f){
 for(const key of ['a1','b2']){const page=await api('/incoming-likes',{token:f.tokens[key]});privatePage(page);assert.deepEqual(incomingSnapshot(page),incomingSnapshot(f.incoming[key]),'Persisted incoming likes changed after a restart');await pendingBadge(f.tokens[key],page.items.filter(row=>row.status!=='rejected').length);}
 for(const key of Object.keys(f.tokens)){const profile=await api('/me',{token:f.tokens[key]});assert.equal(profile.credits,f.balances[key]);assert.deepEqual(await api('/credits/ledger',{token:f.tokens[key]}),f.ledgers[key]);}
 const rows=await api('/me/entities',{token:f.tokens.b2});assert.equal(rows.reportedEntities.length,7);assert.ok(rows.reportedEntities.every(row=>!Object.hasOwn(row,'createdAt')));
 const slim=await api('/me/entities?includeDecisions=false',{token:f.tokens.b2}),{decisions,decisionsIncluded,...unchanged}=rows;
 assert.equal(decisionsIncluded,true);assert.ok(decisions.length>0);assert.deepEqual(slim,{...unchanged,decisions:[],decisionsIncluded:false});
 assert.ok(JSON.stringify(slim).length<JSON.stringify(rows).length,'Ordinary workspace reads omit full historical counterpart cards');
 assert.deepEqual(await api('/me/entities?includeDecisions=true',{token:f.tokens.b2}),rows,'Legacy/default full history remains available on demand');
 await verifyCompression(f.tokens.b2,rows);
}
if(mode==='--verify'){
 await verify(JSON.parse(await readFile(fixturePath,'utf8')));console.log('Interaction restart preservation passed: incoming statuses/privacy, contextual report summaries, balances and ledger unchanged.');
}else if(mode==='--legacy-upgrade'){
 const f=JSON.parse(await readFile(fixturePath,'utf8')),legacy=f.legacy.report;
 const duplicate=await api('/reports',{token:f.tokens.b2,method:'POST',body:{entityKind:legacy.entityKind,entityId:legacy.entityId,reason:legacy.reason}});
 assert.equal(duplicate.id,legacy.id);assert.equal(duplicate.alreadyReported,true);assert.equal(Object.hasOwn(duplicate,'createdAt'),false);
 f.legacy.newReports=[];
 for(const [entityKind,entityId,reason] of [[legacy.entityKind,legacy.entityId,'misleading_content'],['search',f.entities.b1.s.id,'suspected_agent']]){
  const receipt=await api('/reports',{token:f.tokens.b2,method:'POST',body:{entityKind,entityId,reason},status:201});assert.equal(receipt.alreadyReported,false);
  f.legacy.newReports.push({id:receipt.id,reporterId:f.ids.b2,reportedUserId:f.ids.b1,entityKind,entityId,reason});
 }
 await save(f);console.log('Legacy report upgrade API passed: original report retained, independent reason and same-owner search report accepted.');
}else{
 const suffix=Date.now()+'-'+Math.random().toString(16).slice(2),tokens={},ids={};
 for(const [key,accountType] of [['a1','agent'],['a2','agent'],['b1','private'],['b2','private']]){
  const session=await api('/auth/register',{method:'POST',body:{name:displayNames[key],email:`interaction-${key}-${suffix}@example.test`,password:'InteractionSmoke2026!',phone:'+36 30 555 0888',accountType}});tokens[key]=session.accessToken;ids[key]=session.user.id;
 }
 const property={condition:'Jó',buildingFloors:3,hideStreet:true,hideHouseNumber:true,title:'Interakciós API-próba',locationId:'city:Őriszentpéter',city:'Őriszentpéter',district:'',type:'Lakás',price:55000000,area:77,rooms:3.5,wholeRooms:2,halfRooms:3,floor:2,address:'Private test street 10',images:[],balcony:false,elevator:false};
 const search={title:'Interakciós keresés',locationIds:['city:Őriszentpéter'],city:'Őriszentpéter',type:'Lakás',maxPrice:70000000,minArea:60,maxArea:100,minRooms:3,maxRooms:4,balcony:false,elevator:false};
 const entities={};for(const key of Object.keys(tokens))entities[key]={p:await api('/properties',{token:tokens[key],method:'POST',body:{...property,title:property.title+' '+key},status:201}),s:await api('/searches',{token:tokens[key],method:'POST',body:{...search,title:search.title+' '+key},status:201})};
 const empty=await api('/incoming-likes',{token:tokens.b2});assert.equal(empty.active,null);assert.deepEqual(empty.items,[]);assert.equal(empty.total,0);await pendingBadge(tokens.b2,0);
 await api('/incoming-likes',{status:401});
 for(const query of ['offset=-1','offset=1000001','limit=0','limit=101'])await api('/incoming-likes?'+query,{token:tokens.b2,status:400});
 await active(tokens.a1,'search',entities.a1.s.id);await active(tokens.a2,'property',entities.a2.p.id);await active(tokens.b1,'property',entities.b1.p.id);await active(tokens.b2,'search',entities.b2.s.id);
 for(const key of ['a1','a2']){const feed=await api('/feed',{token:tokens[key]});const counterpart=row=>key==='a1'?row.property:row.searchRequest;assert.ok(feed.items.length>=2);assert.ok(feed.items.every(row=>counterpart(row).ownerAccountType==='private'));assert.equal(feed.items.some(row=>(key==='a1'?row.propertyId:row.searchRequestId)===(key==='a1'?entities.a2.p.id:entities.a1.s.id)),false);}
 const privateFeed=await api('/feed',{token:tokens.b2});assert.ok(privateFeed.items.some(row=>row.property.ownerAccountType==='agent'));assert.ok(privateFeed.items.some(row=>row.property.ownerAccountType==='private'));
 for(const liked of [true,false]){await decision(tokens.a1,entities.a2.p,entities.a1.s,liked,400);await decision(tokens.a2,entities.a2.p,entities.a1.s,liked,400);}
 await api('/decisions',{token:tokens.a1,method:'POST',body:{propertyId:entities.a2.p.id,searchRequestId:entities.a1.s.id,liked:true,listingKey:entities.a2.p.publicListingKey},status:400});
 for(const key of ['a1','a2']){assert.equal((await api('/me/entities',{token:tokens[key]})).decisions.length,0);assert.deepEqual(await api('/credits/ledger',{token:tokens[key]}),[]);}
 for(const key of ['a1','a2','b1'])await api('/credits/demo-topup',{token:tokens[key],method:'POST',body:{amount:20}});
 await decision(tokens.b1,entities.b1.p,entities.a1.s);await decision(tokens.b1,entities.b1.p,entities.b2.s);await decision(tokens.a2,entities.a2.p,entities.b2.s);
 // Sent history is a bounded active-profile list, not the full workspace
 // decision history. Opening either list cannot debit or reveal contacts.
 const sentB1=await api('/outgoing-likes',{token:tokens.b1});
 assert.deepEqual(sentB1.active,{kind:'property',id:entities.b1.p.id});assert.equal(sentB1.total,2);assert.equal(sentB1.sort,'status');
 for(const row of sentB1.items){
  assert.equal(row.myDecision,'liked');assert.equal(row.replyDecision,null);assert.equal(row.matchId,null);
  assert.equal(row.likedYou,false);assert.equal(row.sentAt,row.likedAt);assert.ok(row.outgoingDecisionId);
  assert.equal(row.charged,2);assert.equal(row.refundedAt,null);assert.equal(row.recipientSeenAt,null);assert.equal(row.rejectedAt,null);assert.equal(row.status,'pending');
  assert.equal(Date.parse(row.expiresAt)-Date.parse(row.sentAt),14*24*60*60*1000);
  assert.equal(row.property.address,'');assert.ok(row.matchDetails.length>=5);
  for(const entity of [row.property,row.searchRequest])for(const field of ['phone','email','contact','ownerName'])assert.equal(Object.hasOwn(entity,field),false);
 }
 const sentFirst=await api('/outgoing-likes?limit=1',{token:tokens.b1});assert.equal(sentFirst.hasMore,true);assert.ok(sentFirst.nextCursor);
 const sentSecond=await api('/outgoing-likes?limit=1&cursor='+encodeURIComponent(sentFirst.nextCursor),{token:tokens.b1});
 assert.equal(sentSecond.items.length,1);assert.equal(sentSecond.hasMore,false);assert.equal(sentSecond.snapshotAt,sentFirst.snapshotAt);
 assert.notEqual(sentSecond.items[0].outgoingDecisionId,sentFirst.items[0].outgoingDecisionId);
 const sentDate=await api('/outgoing-likes?sort=date&limit=1',{token:tokens.b1});assert.equal(sentDate.sort,'date');
 await api('/outgoing-likes?sort=date&cursor='+encodeURIComponent(sentFirst.nextCursor),{token:tokens.b1,status:409});
 await api('/outgoing-likes?sort=status&cursor='+encodeURIComponent(sentDate.nextCursor),{token:tokens.b1,status:409});
 for(const query of ['offset=-1','limit=0','limit=101','cursor=invalid','sort=invalid'])await api('/outgoing-likes?'+query,{token:tokens.b1,status:400});
 await active(tokens.b1,'search',entities.b1.s.id);
 assert.equal((await api('/outgoing-likes',{token:tokens.b1})).total,0);
 await api('/outgoing-likes?cursor='+encodeURIComponent(sentFirst.nextCursor),{token:tokens.b1,status:409});
 await active(tokens.b1,'property',entities.b1.p.id);
 const beforeAgentView=await api('/me',{token:tokens.a1}),beforeLedger=await api('/credits/ledger',{token:tokens.a1});
 const incomingA=await api('/incoming-likes',{token:tokens.a1});privatePage(incomingA);assert.equal(incomingA.total,1);assert.equal(incomingA.items[0].propertyId,entities.b1.p.id);assert.equal(incomingA.items[0].myDecision,null);assert.equal(incomingA.items[0].compatible,true);assert.equal(incomingA.items[0].isExact,true);assert.equal(incomingA.items[0].compatibilityScore,100);assert.equal(incomingA.likeCost,1);
 const requestedFeed=(await api('/feed',{token:tokens.a1})).items.find(row=>row.propertyId===entities.b1.p.id);
 assert.equal(requestedFeed.likedYou,true);assert.equal(requestedFeed.incomingDecisionId,incomingA.items[0].incomingDecisionId);
 assert.equal(requestedFeed.likedAt,incomingA.items[0].likedAt);assert.equal(requestedFeed.expiresAt,incomingA.items[0].expiresAt);
 const requestedContext=await api('/listings/property/'+entities.b1.p.publicListingKey+'/context',{token:tokens.a1});
 assert.equal(requestedContext.item.likedYou,true);assert.equal(requestedContext.item.likedAt,requestedFeed.likedAt);
 assert.equal(requestedContext.item.expiresAt,requestedFeed.expiresAt);
 await api('/searches/'+entities.a1.s.id,{token:tokens.a1,method:'PUT',body:{...search,title:entities.a1.s.title,type:'Ház'}});
 try{
  const incompatibleRequest=await api('/listings/property/'+entities.b1.p.publicListingKey+'/context',{token:tokens.a1});
  assert.equal(incompatibleRequest.compatible,false);assert.equal(incompatibleRequest.canDecide,false);
  assert.equal(incompatibleRequest.item.likedYou,true,'A changed criterion cannot hide an unanswered incoming request.');
  assert.equal(incompatibleRequest.item.incomingDecisionId,requestedContext.item.incomingDecisionId);
  assert.equal(incompatibleRequest.item.likedAt,requestedContext.item.likedAt);
  assert.equal(incompatibleRequest.item.expiresAt,requestedContext.item.expiresAt);
 }finally{await api('/searches/'+entities.a1.s.id,{token:tokens.a1,method:'PUT',body:{...search,title:entities.a1.s.title}});}
 await pendingBadge(tokens.a1,1);await pendingBadge(tokens.b2,2);
 assert.equal((await api('/me',{token:tokens.a1})).credits,beforeAgentView.credits);assert.deepEqual(await api('/credits/ledger',{token:tokens.a1}),beforeLedger,'Viewing incoming likes is free');
 const seenReceipt=await api('/incoming-likes/seen',{token:tokens.a1,method:'POST',body:{kind:'search',id:entities.a1.s.id,decisionIds:[incomingA.items[0].incomingDecisionId]}});
 const seenSent=(await api('/outgoing-likes',{token:tokens.b1})).items.find(row=>row.searchRequestId===entities.a1.s.id);
 assert.equal(seenSent.recipientSeenAt,seenReceipt.items[0].seenAt);assert.equal(seenSent.status,'pending');
 const matchA=await decision(tokens.a1,entities.b1.p,entities.a1.s);assert.equal(matchA.charged,1);assert.ok(matchA.matchId);
 const matchedA=await api('/incoming-likes',{token:tokens.a1});assert.equal(matchedA.total,0);assert.deepEqual(matchedA.items,[]);assert.equal(matchedA.hasMore,false);assert.ok((await api('/matches',{token:tokens.a1})).some(row=>row.id===matchA.matchId));
 const afterAcceptedSent=await api('/outgoing-likes?limit=1',{token:tokens.b1});
 assert.equal(afterAcceptedSent.total,1);assert.equal(afterAcceptedSent.hasMore,false);
 assert.equal(afterAcceptedSent.items.some(row=>row.searchRequestId===entities.a1.s.id),false,'Accepted requests leave outgoing before counts and pagination');
 assert.equal((await api('/listings/property/'+entities.b1.p.publicListingKey+'/context',{token:tokens.a1})).item.likedYou,false,
  'An answered request must not keep the pending-request banner.');
 await pendingBadge(tokens.a1,0);
 const passedA2=await decision(tokens.b2,entities.a2.p,entities.b2.s,false);
 const rejectedSent=(await api('/outgoing-likes',{token:tokens.a2})).items.find(row=>row.searchRequestId===entities.b2.s.id);
 assert.equal(rejectedSent.replyDecision,'passed');assert.equal(rejectedSent.matchId,null);assert.equal(rejectedSent.status,'rejected');assert.ok(Number.isFinite(Date.parse(rejectedSent.rejectedAt)));
 const afterPass=await api('/incoming-likes',{token:tokens.b2});assert.equal(afterPass.total,2);assert.deepEqual(afterPass.items.filter(row=>row.status==='pending').map(row=>row.propertyId),[entities.b1.p.id]);
  const rejectedAfterPass=afterPass.items.filter(row=>row.status==='rejected');assert.equal(rejectedAfterPass.length,1);assert.equal(rejectedAfterPass[0].propertyId,entities.a2.p.id);assert.equal(rejectedAfterPass[0].searchRequestId,entities.b2.s.id);assert.equal(rejectedAfterPass[0].myDecisionId,passedA2.decisionId);privatePage(afterPass);
 await pendingBadge(tokens.b2,1);
 const matchB=await decision(tokens.b2,entities.b1.p,entities.b2.s);assert.equal(matchB.charged,0);assert.ok(matchB.matchId);
 const afterMatch=await api('/incoming-likes',{token:tokens.b2});assert.equal(afterMatch.total,1);assert.equal(afterMatch.items.length,1);assert.equal(afterMatch.items[0].status,'rejected');assert.equal(afterMatch.items[0].propertyId,entities.a2.p.id);assert.equal(afterMatch.items[0].myDecisionId,passedA2.decisionId);privatePage(afterMatch);assert.ok((await api('/matches',{token:tokens.b2})).some(row=>row.id===matchB.matchId));
 await pendingBadge(tokens.b2,0);
 // The original search already matched b1. Use a fresh search for pending
 // b1 offers, while retaining real passed/matched rows in that same inbox.
 const pagingSearch=await api('/searches',{token:tokens.b2,method:'POST',body:{...search,title:'Lapozható, önálló kapcsolatfelvételi próba'},status:201});entities.b2.pagingSearch=pagingSearch;
 await active(tokens.b2,'search',pagingSearch.id);
 await decision(tokens.a2,entities.a2.p,pagingSearch);
 const mixedSent=await api('/outgoing-likes?limit=1',{token:tokens.a2});assert.equal(mixedSent.total,2);assert.equal(mixedSent.items[0].searchRequestId,pagingSearch.id);assert.equal(mixedSent.items[0].status,'pending');
 const rejectedPage=await api('/outgoing-likes?limit=1&cursor='+encodeURIComponent(mixedSent.nextCursor),{token:tokens.a2});assert.equal(rejectedPage.items[0].status,'rejected');assert.equal(rejectedPage.items[0].searchRequestId,entities.b2.s.id);
 const passedPagingA2=await decision(tokens.b2,entities.a2.p,pagingSearch,false);
 const pagingMatchedHome=await api('/properties',{token:tokens.a1,method:'POST',body:{...property,title:'Lapozási próbában már párosított ajánlat'},status:201});
 await active(tokens.a1,'property',pagingMatchedHome.id);await decision(tokens.a1,pagingMatchedHome,pagingSearch);assert.ok((await decision(tokens.b2,pagingMatchedHome,pagingSearch)).matchId);
 const extras=[];for(let index=0;index<3;index++){const row=await api('/properties',{token:tokens.b1,method:'POST',body:{...property,title:'Később nem illeszkedő ajánlat '+index},status:201});extras.push(row);await active(tokens.b1,'property',row.id);await decision(tokens.b1,row,pagingSearch);}const extra=extras[0];
 const pages=[];for(let offset=0;offset<4;offset++){const page=await api(`/incoming-likes?offset=${offset}&limit=1`,{token:tokens.b2});assert.equal(page.total,4);assert.equal(page.items.length,1);assert.equal(page.offset,offset);assert.equal(page.hasMore,offset<3);privatePage(page);pages.push(page);}
  const pagedRows=pages.flatMap(page=>page.items);assert.deepEqual(pagedRows.filter(row=>row.status==='pending').map(row=>row.propertyId).sort(),extras.map(row=>row.id).sort());
  assert.deepEqual(pagedRows.map(row=>row.status),['pending','pending','pending','rejected'],'Rejected history follows every still-pending page');assert.equal(pagedRows[3].propertyId,entities.a2.p.id);assert.equal(pagedRows[3].searchRequestId,pagingSearch.id);assert.equal(pagedRows[3].myDecisionId,passedPagingA2.decisionId);
 await pendingBadge(tokens.b2,3);
 const pastEnd=await api('/incoming-likes?offset=4&limit=1',{token:tokens.b2});assert.equal(pastEnd.total,4);assert.deepEqual(pastEnd.items,[]);assert.equal(pastEnd.hasMore,false);
 let incomingB=await api('/incoming-likes',{token:tokens.b2});assert.equal(incomingB.items.some(row=>row.propertyId===pagingMatchedHome.id),false,'Mutual interests remain excluded before counting and pagination');assert.equal(incomingB.items.filter(row=>row.status==='rejected').length,1);assert.equal(incomingB.items.find(row=>row.status==='rejected').myDecisionId,passedPagingA2.decisionId);
 await api('/searches/'+pagingSearch.id,{token:tokens.b2,method:'PUT',body:{...search,maxPrice:10000000}});
 incomingB=await api('/incoming-likes',{token:tokens.b2});assert.equal(incomingB.total,4);assert.equal(incomingB.items.filter(row=>row.status==='pending').length,3);assert.equal(incomingB.items.filter(row=>row.status==='rejected').length,1);
 await pendingBadge(tokens.b2,3);
 assert.ok(incomingB.items.every(row=>row.compatible===true&&row.isExact===false&&row.compatibilityScore>=0&&row.compatibilityScore<100),
  'Over-budget incoming likes remain location/type eligible but must be marked as partial matches');
 privatePage(incomingB);
 for(const row of incomingB.items){
  const price=row.matchDetails.find(detail=>detail.key==='price');
  assert.equal(price.matches,false);assert.match(price.expected,/10.*M Ft/);assert.match(price.actual,/55.*M Ft/);
  assert.ok(row.matchDetails.some(detail=>detail.matches&&detail.key==='rooms'),
   'The incoming partial card must retain satisfied conditions beside the actual requested price');
 }
 assert.equal(incomingB.items.find(row=>row.propertyId===extra.id).myDecision,null);
 // Partial replies no longer need consent. A source key for a different
 // listing must still be rejected without consuming any pending request.
 await api('/decisions',{token:tokens.b2,method:'POST',body:{propertyId:extra.id,searchRequestId:pagingSearch.id,liked:true,listingKey:entities.a1.p.publicListingKey},status:400});
 await api('/searches/'+pagingSearch.id,{token:tokens.b2,method:'PUT',body:search});await api('/properties/'+extra.id,{token:tokens.b1,method:'DELETE',status:204});const afterArchive=await api('/incoming-likes',{token:tokens.b2});assert.equal(afterArchive.total,3);assert.deepEqual(afterArchive.items.filter(row=>row.status==='pending').map(row=>row.propertyId).sort(),extras.slice(1).map(row=>row.id).sort());assert.equal(afterArchive.items.find(row=>row.status==='rejected').myDecisionId,passedPagingA2.decisionId);await pendingBadge(tokens.b2,2);
 const secondSearch=await api('/searches',{token:tokens.a1,method:'POST',body:{...search,title:'Másik aktív keresés'},status:201});await active(tokens.a1,'search',secondSearch.id);assert.equal((await api('/incoming-likes',{token:tokens.a1})).total,0);await active(tokens.a1,'search',entities.a1.s.id);assert.equal((await api('/incoming-likes',{token:tokens.a1})).total,0);
 await pendingBadge(tokens.a1,0);
 await active(tokens.b2,'search',entities.b2.s.id);await decision(tokens.b2,entities.a1.p,entities.b2.s);await active(tokens.a1,'property',entities.a1.p.id);const sellerIncoming=await api('/incoming-likes',{token:tokens.a1});assert.equal(sellerIncoming.total,1);assert.equal(sellerIncoming.items[0].searchRequestId,entities.b2.s.id);assert.equal(sellerIncoming.likeCost,2);privatePage(sellerIncoming);
 await pendingBadge(tokens.a1,1);
 const sellerResponse=await decision(tokens.a1,entities.a1.p,entities.b2.s);assert.equal(sellerResponse.charged,2);assert.ok(sellerResponse.matchId);
 assert.equal((await api('/incoming-likes',{token:tokens.a1})).total,0);assert.ok((await api('/matches',{token:tokens.a1})).some(row=>row.id===sellerResponse.matchId));
 await pendingBadge(tokens.a1,0);
 await active(tokens.b2,'search',pagingSearch.id);const scoped=await api('/incoming-likes?entityId='+entities.a2.p.id,{token:tokens.b2});assert.equal(scoped.active.id,pagingSearch.id);assert.equal(scoped.total,3);assert.equal(scoped.items.filter(row=>row.status==='pending').length,2);assert.equal(scoped.items.filter(row=>row.status==='rejected').length,1);assert.equal(scoped.items.find(row=>row.status==='rejected').myDecisionId,passedPagingA2.decisionId);
 const reportStart=new Date().toISOString(),reports=[];
 const report=async(key,owner,kind,id,reason,status=201)=>{const receipt=await api('/reports',{token:tokens[key],method:'POST',body:{entityKind:kind,entityId:id,reason},status});if(status<400){assert.equal(Object.hasOwn(receipt,'createdAt'),false);assert.equal(receipt.reason,reason);if(!receipt.alreadyReported)reports.push({id:receipt.id,reporterId:ids[key],reportedUserId:ids[owner],entityKind:kind,entityId:id,reason});}return receipt;};
 const anchor=await report('b2','b1','property',entities.b1.p.id,'suspected_agent');const misleading=await report('b2','b1','property',entities.b1.p.id,'misleading_content');assert.notEqual(anchor.id,misleading.id);assert.equal((await report('b2','b1','property',entities.b1.p.id,'misleading_content',200)).id,misleading.id);
 assert.notEqual((await report('b2','b1','search',entities.b1.s.id,'suspected_agent')).id,anchor.id);
 await report('b2','a2','property',entities.a2.p.id,'misleading_content');await report('b2','a2','search',entities.a2.s.id,'other_violation');await report('a1','a2','property',entities.a2.p.id,'other_violation');
 const duplicateReplies=await Promise.all(Array.from({length:5},()=>api('/reports',{token:tokens.b2,method:'POST',body:{entityKind:'property',entityId:entities.b1.p.id,reason:'duplicate_listing'},status:[200,201]})));
 assert.equal(new Set(duplicateReplies.map(receipt=>receipt.id)).size,1);assert.equal(duplicateReplies.filter(receipt=>!receipt.alreadyReported).length,1,'Concurrent duplicate-listing reports create one receipt');
 for(const receipt of duplicateReplies){assert.equal(receipt.reason,'duplicate_listing');assert.equal(Object.hasOwn(receipt,'createdAt'),false);}
 reports.push({id:duplicateReplies[0].id,reporterId:ids.b2,reportedUserId:ids.b1,entityKind:'property',entityId:entities.b1.p.id,reason:'duplicate_listing'});
 const duplicateAgent=await report('b2','a2','property',entities.a2.p.id,'duplicate_listing');assert.notEqual(duplicateAgent.id,duplicateReplies[0].id,'The duplicate reason is scoped to the reported ad');
 assert.equal((await report('b2','a2','property',entities.a2.p.id,'duplicate_listing',200)).id,duplicateAgent.id);
 for(const [owner,kind,id,reason] of [['a2','property',entities.a2.p.id,'suspected_agent'],['b2','property',entities.b2.p.id,'other_violation'],['b1','property',entities.b1.p.id,'unknown'],['b1','property',entities.b1.p.id,'']])await report('b2',owner,kind,id,reason,400);
 const legacyDefault=await api('/reports',{token:tokens.b2,method:'POST',body:{entityKind:'property',entityId:entities.b1.p.id}});assert.equal(legacyDefault.id,anchor.id);assert.equal(legacyDefault.alreadyReported,true);
 const reportEnd=new Date().toISOString(),f={tokens,ids,entities,reports,reportStart,reportEnd,incoming:{},balances:{},ledgers:{}};
 for(const key of ['a1','b2'])f.incoming[key]=await api('/incoming-likes',{token:tokens[key]});
 for(const key of Object.keys(tokens)){f.balances[key]=(await api('/me',{token:tokens[key]})).credits;f.ledgers[key]=await api('/credits/ledger',{token:tokens[key]});}
 await verify(f);await save(f);console.log('Interaction API integration passed: agent exclusion on both sides, server decision enforcement, universal reason-aware reports including concurrent duplicate-listing deduplication for private and agent ads, incoming privacy/statuses/paging/activation, free viewing and normal reciprocal billing.');
}
