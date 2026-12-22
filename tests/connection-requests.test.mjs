import test from 'node:test';
import assert from 'node:assert/strict';
import {createModel,STORAGE_KEY} from '../dist/model.js';

const instant='2026-12-20T12:00:00.000Z';
const clock=()=>instant;
function fixture(){
 const values=new Map(),storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)};
 const seed=createModel(storage,clock);seed.activate('search','own-s1');
 const data=JSON.parse(storage.getItem(STORAGE_KEY));data.decisions=[];data.matches=[];data.notifications=[];data.credits=100;
 for(const user of data.users)user.accountType='private';
 const decision=(id,actorKind,propertyId,searchId,liked=true,createdAt='2026-12-19T10:00:00.000Z')=>({id,actorKind,actorId:actorKind==='property'?propertyId:searchId,actorUserId:actorKind==='property'?data.properties.find(p=>p.id===propertyId).ownerId:data.searches.find(s=>s.id===searchId).ownerId,propertyId,searchId,liked,createdAt,charged:0});
 const load=()=>{storage.setItem(STORAGE_KEY,JSON.stringify(data));return createModel(storage,clock);};
 return{data,storage,decision,load};
}

test('outgoing history excludes accepted requests and exposes pending/rejected/expired states only for the active profile',()=>{
 const f=fixture();
 f.data.decisions=[f.decision('pending','search','p1','own-s1'),f.decision('declined','search','p2','own-s1'),f.decision('reply-pass','property','p2','own-s1',false),f.decision('mutual','search','p3','own-s1'),f.decision('reply-like','property','p3','own-s1'),f.decision('expired','search','p4','own-s1',true,'2026-11-01T10:00:00.000Z'),f.decision('other-search','search','p5','own-s2'),f.decision('incoming','property','p6','own-s1'),f.decision('my-pass','search','p6','own-s1',false)];
 f.data.matches=[{id:'mutual-match',propertyId:'p3',searchId:'own-s1',createdAt:'2026-12-19T11:00:00.000Z',messages:[],unread:0}];
 const m=f.load(),before=f.storage.getItem(STORAGE_KEY),page=m.outgoingRequests({limit:50});
 assert.deepEqual(page.active,{kind:'search',id:'own-s1'});assert.equal(page.total,3);assert.equal(page.hasMore,false);
 const byId=new Map(page.items.map(row=>[row.outgoingDecisionId,row]));
 assert.deepEqual([...byId.keys()].sort(),['declined','expired','pending']);
 assert.equal(byId.get('pending').replyDecision,null);assert.equal(byId.get('declined').replyDecision,'passed');assert.equal(byId.has('mutual'),false);assert.equal(byId.get('declined').rejectedAt,'2026-12-19T10:00:00.000Z');assert.deepEqual(page.items.map(row=>row.status),['pending','rejected','expired']);
 assert.equal(byId.get('expired').isExpired,true);assert.equal(byId.get('declined').isExpired,false);
 for(const row of page.items){assert.equal(row.myDecision,'liked');assert.equal(row.likedYou,false);assert.equal(row.sentAt,row.likedAt);assert.equal(Date.parse(row.expiresAt)-Date.parse(row.sentAt),14*86400000);}
 assert.doesNotMatch(JSON.stringify(page),/"(?:email|phone|addressDetails|latitude|longitude)"\s*:/);
 assert.equal(f.storage.getItem(STORAGE_KEY),before,'An outgoing history read does not acknowledge, decide, activate or charge');
 m.activate('search','own-s2');assert.deepEqual(m.outgoingRequests().items.map(row=>row.outgoingDecisionId),['other-search']);
});

test('outgoing cursor pages are deterministic, snapshot-bounded and bound to the active profile',()=>{
 const f=fixture(),template=f.data.properties.find(row=>row.id==='p1');
 for(let index=0;index<7;index++){
  const property={...template,id:`outgoing-property-${index}`};f.data.properties.push(property);
  f.data.decisions.push(f.decision(`outgoing-${index}`,'search',property.id,'own-s1',true,`2026-12-19T10:0${index}:00.000Z`));
 }
 const m=f.load(),one=m.outgoingRequests({limit:3}),two=m.outgoingRequests({limit:3,cursor:one.nextCursor}),three=m.outgoingRequests({limit:3,cursor:two.nextCursor});
 assert.deepEqual([...one.items,...two.items,...three.items].map(row=>row.outgoingDecisionId),['outgoing-6','outgoing-5','outgoing-4','outgoing-3','outgoing-2','outgoing-1','outgoing-0']);
 assert.equal(one.hasMore,true);assert.equal(two.hasMore,true);assert.equal(three.hasMore,false);assert.equal(three.nextCursor,null);
 assert.equal(new Set([...one.items,...two.items,...three.items].map(row=>row.id)).size,7);
 const late=JSON.parse(f.storage.getItem(STORAGE_KEY));late.decisions.push(f.decision('after-snapshot','search','p2','own-s1',true,'2026-12-20T12:00:01.000Z'));f.storage.setItem(STORAGE_KEY,JSON.stringify(late));
 const resumed=createModel(f.storage,clock).outgoingRequests({limit:10,cursor:one.nextCursor});assert.equal(resumed.total,7);assert.equal(resumed.items.some(row=>row.outgoingDecisionId==='after-snapshot'),false);
 m.activate('search','own-s2');assert.throws(()=>m.outgoingRequests({cursor:one.nextCursor}),/lapoz|profil/i);
});

test('seller outgoing cards use the displayed search budget and cancel before any work',()=>{
 const f=fixture(),search=f.data.searches.find(row=>row.id==='s1');search.maxPrice=100;search.publicMaxPrice=55;
 f.data.active={kind:'property',id:'own-p1'};f.data.decisions=[f.decision('seller-request','property','own-p1','s1')];
 const m=f.load(),before=f.storage.getItem(STORAGE_KEY),row=m.outgoingRequests().items[0];assert.ok(row);assert.equal(row.maxPrice,55);assert.equal('publicMaxPrice'in row,false);assert.equal('email'in row,false);assert.equal(row.kind,'search');
 const controller=new AbortController();controller.abort();assert.throws(()=>m.outgoingRequests({signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(f.storage.getItem(STORAGE_KEY),before);
 assert.throws(()=>m.outgoingRequests({limit:101}),/lapozási/);assert.throws(()=>m.outgoingRequests({offset:-1}),/lapozási/);
});


test('outgoing status/date sort uses separate snapshot-bound cursors across every state boundary',()=>{
 const f=fixture(),template=f.data.properties.find(row=>row.id==='p1');
 const inputs=[['expired-new','2026-12-01T11:00:00.000Z',null],['pending-old','2026-12-18T10:00:00.000Z',null],['rejected-new','2026-12-19T12:00:00.000Z','2026-12-19T13:00:00.000Z'],['pending-new','2026-12-19T15:00:00.000Z',null],['rejected-old','2026-11-18T10:00:00.000Z','2026-11-19T11:00:00.000Z'],['expired-old','2026-10-01T10:00:00.000Z',null]];
 for(const [id,createdAt,rejectedAt]of inputs){const property={...template,id:'property-'+id};f.data.properties.push(property);const decision=f.decision(id,'search',property.id,'own-s1',true,createdAt);decision.recipientSeenAt=id==='pending-old'?'2026-12-19T17:00:00.000Z':null;f.data.decisions.push(decision);if(rejectedAt)f.data.decisions.push(f.decision('reply-'+id,'property',property.id,'own-s1',false,rejectedAt));}
 const m=f.load(),collect=sort=>{const pages=[];let cursor;do{const page=m.outgoingRequests({sort,limit:2,...(cursor?{cursor}:{})});pages.push(page);cursor=page.nextCursor;}while(cursor);return pages;};
 const status=collect('status'),date=collect('date');
 assert.deepEqual(status.flatMap(page=>page.items.map(row=>row.outgoingDecisionId)),['pending-new','pending-old','rejected-new','rejected-old','expired-new','expired-old']);
 assert.deepEqual(date.flatMap(page=>page.items.map(row=>row.outgoingDecisionId)),['pending-new','rejected-new','pending-old','expired-new','rejected-old','expired-old']);
 assert.ok(status.every(page=>page.total===6&&page.sort==='status'));assert.ok(date.every(page=>page.total===6&&page.sort==='date'));
 assert.equal(status[0].items[1].recipientSeenAt,'2026-12-19T17:00:00.000Z');assert.equal(status[0].items[0].recipientSeenAt,null);
 assert.equal(status[1].items[1].rejectedAt,'2026-11-19T11:00:00.000Z');assert.equal(status[1].items[1].isExpired,false,'Rejection wins even when original sending deadline is old');
 assert.throws(()=>m.outgoingRequests({sort:'date',cursor:status[0].nextCursor}),/kurzor/);assert.throws(()=>m.outgoingRequests({sort:'status',cursor:date[0].nextCursor}),/kurzor/);assert.throws(()=>m.outgoingRequests({sort:'unknown'}),/rendez/);
});

test('outgoing continuation freezes rejection, seen and expiry at its snapshot while dropping accepted rows',()=>{
 const f=fixture(),template=f.data.properties.find(row=>row.id==='p1');
 for(let i=0;i<4;i++){const property={...template,id:'freeze-'+i};f.data.properties.push(property);f.data.decisions.push(f.decision('freeze-sent-'+i,'search',property.id,'own-s1',true,'2026-12-19T10:0'+i+':00.000Z'));}
 const m=f.load(),first=m.outgoingRequests({limit:1}),later=JSON.parse(f.storage.getItem(STORAGE_KEY));
 later.decisions.push(f.decision('late-rejection','property','freeze-2','own-s1',false,'2026-12-20T13:00:00.000Z'));
 later.decisions.find(row=>row.id==='freeze-sent-2').recipientSeenAt='2026-12-20T13:00:00.000Z';
 later.decisions.push(f.decision('late-acceptance','property','freeze-1','own-s1',true,'2026-12-20T13:00:00.000Z'));
 f.storage.setItem(STORAGE_KEY,JSON.stringify(later));const resumed=createModel(f.storage,()=> '2026-12-21T11:59:59.000Z').outgoingRequests({cursor:first.nextCursor,limit:50});
 assert.deepEqual(resumed.items.map(row=>row.outgoingDecisionId),['freeze-sent-2','freeze-sent-0']);assert.equal(resumed.total,3);
 assert.equal(resumed.items[0].replyDecision,null);assert.equal(resumed.items[0].rejectedAt,null);assert.equal(resumed.items[0].recipientSeenAt,null);assert.equal(resumed.items[0].status,'pending');
});
