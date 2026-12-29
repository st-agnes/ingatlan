import test from 'node:test';
import assert from 'node:assert/strict';
import {createModel,isCompatible,STORAGE_KEY,demoLanding,demoPublicListing} from '../dist/model.js';
import {locations, getLocation} from '../dist/locations.js';
import {demoPropertyAddresses} from '../dist/demo-property-addresses.js';
// Valid seller facts shared by unrelated write-flow fixtures; required-field tests override these explicitly.
const exactAddress={condition:'Jó',floor:1,buildingFloors:12,street:'Fiktív teszt utca',houseNumber:'12',postalCode:'1234'};
const store=()=>{const values=new Map();return{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)}};
const setup=()=>createModel(store(),()=>new Date('2026-10-31T12:00:00Z').toISOString());

test('feed respects every explicit search limit and excludes own or previously judged properties',()=>{
 const m=setup(),s=m.getState(),q=s.searches.find(q=>q.id===s.active.id);
 assert.equal(m.feed()[0].id,'p1');
 for(const p of m.feed())assert.equal(isCompatible({...p,ownerId:'another'},q),true);
 assert.equal(m.feed().some(p=>p.id.startsWith('incompatible')||p.ownerId==='me'),false);
 const first=m.feed()[0];m.decide(first,false);assert.equal(m.feed().some(p=>p.id===first.id),false);
 assert.throws(()=>m.decide(first,true),/már döntöttél/);
});
test('buyer like is free; contacts appear only after a reciprocal like',()=>{
 const m=setup();const card=m.feed()[0];assert.equal('email'in card,false);assert.equal('phone'in card,false);
 const before=m.getState().credits;const result=m.decide(card,true);
 assert.equal(result.charged,0);assert.equal(result.credits,before);assert.equal(result.recorded,true);assert.equal(result.matchCreated,true);assert.equal(result.matchId,result.match?.id);assert.equal(m.getState().credits,before);
 assert.ok(result.match.partner.email);assert.equal(m.matches().length,4);
 const noReciprocal=m.feed().find(p=>!p.likedYou),unmatched=m.decide(noReciprocal,true);assert.equal(unmatched.match,null);assert.equal(unmatched.matchId,null);assert.equal(unmatched.matchCreated,false);assert.equal(unmatched.recorded,true);assert.equal(unmatched.credits,before);
});

test('a historical match cannot be charged or decided again without a prior actor receipt',()=>{
 const memory=store(),initial=createModel(memory);initial.activate('search','own-s1');const card=initial.feed()[0],raw=JSON.parse(memory.getItem(STORAGE_KEY));
 raw.matches.push({id:'historical-before-decision',...card.pair,createdAt:'2026-10-30T12:00:00Z',unread:0,messages:[]});memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 const m=createModel(memory),before=memory.getItem(STORAGE_KEY);
 assert.throws(()=>m.decide(card,true),/már kapcsolatban/);assert.equal(memory.getItem(STORAGE_KEY),before,'A blocked new decision preserves every charge, decision and historical row');
});

test('demo decision receipts return only the changed active counters and post-commit mutual notification totals',()=>{
 const m=setup(),before=m.getState(),incoming=m.feed().find(item=>item.likedYou);assert.ok(incoming);
 const receipt=m.decide(incoming,true),after=m.getState(),row=after.profileActivity.find(item=>item.kind===after.active.kind&&item.id===after.active.id);
 assert.equal(receipt.matchCreated,true);assert.deepEqual(receipt.activity,{kind:after.active.kind,id:after.active.id,pendingIncomingLikeCount:row.pendingIncomingLikeCount,unseenIncomingLikeCount:row.unseenIncomingLikeCount,unseenMatchCount:row.unseenMatchCount,totalMatchCount:row.totalMatchCount});
 assert.deepEqual(receipt.notificationSummary,{unreadCount:after.unreadNotificationCount,newCount:after.newNotificationCount,visitedAt:after.notificationLastVisitAt});assert.ok(receipt.notificationSummary.newCount>before.newNotificationCount,'The receipt includes the newly committed mutual event');
 const ordinary=m.feed().find(item=>!item.likedYou);assert.ok(ordinary);const untouched=m.decide(ordinary,false);assert.equal(untouched.activity,null);assert.equal(untouched.notificationSummary,null,'An ordinary decision does not request or invent unaffected counters');
 const reply=setup(),active=reply.getState().active,prior=reply.getState().pendingIncomingLikeCount,pass=reply.decide(reply.feed().find(item=>item.likedYou),false);
 assert.deepEqual(pass.activity,{kind:active.kind,id:active.id,pendingIncomingLikeCount:prior-1,unseenIncomingLikeCount:prior-1});assert.equal(pass.matchCreated,false);assert.equal(pass.notificationSummary,null);assert.equal(Object.hasOwn(pass.activity,'unseenMatchCount'),false,'A declined incoming interest does not rewrite unrelated unseen matches');
});
test('matched-card scores retain canonical buyer and seller perspectives without changing match history',()=>{
 const memory=store(),clock=()=>new Date('2026-10-31T12:00:00Z').toISOString(),seed=createModel(memory,clock);seed.activate('search','own-s1');
 const raw=JSON.parse(memory.getItem(STORAGE_KEY)),record=raw.matches.find(row=>row.id==='m1'),property=raw.properties.find(row=>row.id===record.propertyId),search=raw.searches.find(row=>row.id===record.searchId);
 Object.assign(property,{city:'Debrecen',locationId:'city:Debrecen',district:'',type:'Lakás',price:75,area:60,rooms:2,wholeRooms:2,halfRooms:0});
 Object.assign(search,{city:'Debrecen',locationIds:['city:Debrecen'],districts:[],type:'Lakás',minPrice:null,maxPrice:80,publicMaxPrice:70,minArea:null,maxArea:null,minRooms:null,maxRooms:null,conditions:[],buildings:[],constructionAges:[],views:[],floors:[],heatingTypes:[],ceilingHeight:'',balcony:false,elevator:false,excludeTopFloor:false,excludeGroundFloorAndBelow:false,airConditioning:false,privateGarden:false,atticPreference:'',minEnergyRating:''});
 for(const seller of [false,true]){
  raw.userId=seller?property.ownerId:search.ownerId;raw.active={kind:seller?'property':'search',id:seller?property.id:search.id};memory.setItem(STORAGE_KEY,JSON.stringify(raw));
  const m=createModel(memory,clock),before=m.getState(),match=m.matches().find(row=>row.id===record.id),context=m.getListingContext(seller?'search':'property',seller?match.search.publicListingKey:match.property.publicListingKey);
  assert.ok(match);assert.equal(match.compatible,true);assert.equal(match.score,context.compatibilityScore);assert.equal(match.isExact,!seller);
  if(seller){assert.ok(match.score<100);assert.equal(match.search.maxPrice,70);assert.equal('publicMaxPrice'in match.search,false);}else assert.equal(match.score,100);
  assert.deepEqual(m.getState(),before,'Scoring existing mutual pairs cannot activate, debit or change history');
 }
});
test('historical matches remain accessible with unavailable relevance after archive or incompatible edits',()=>{
 const memory=store(),clock=()=>new Date('2026-10-31T12:00:00Z').toISOString(),seed=createModel(memory,clock);seed.activate('search','own-s1');const original=JSON.parse(memory.getItem(STORAGE_KEY));
 for(const change of [{archived:true},{type:'Telek'}]){
  const raw=structuredClone(original),record=raw.matches.find(row=>row.id==='m1');Object.assign(raw.properties.find(row=>row.id===record.propertyId),change);memory.setItem(STORAGE_KEY,JSON.stringify(raw));
  const m=createModel(memory,clock),match=m.matches().find(row=>row.id===record.id);assert.ok(match?.partner.email);assert.equal(match.score,null);assert.equal(match.isExact,false);assert.equal(match.compatible,false);assert.equal(match.messages.length,record.messages.length);
 }
});
test('a public detail context evaluates its own pair and retains the decision and price perspective',()=>{
 const m=setup(),card=m.feed()[1],context=m.getListingContext('property',card.publicListingKey);
 assert.deepEqual(context.item.pair,card.pair);assert.equal(context.compatibilityScore,card.score);assert.equal(context.canDecide,true);assert.equal(context.likeCost,0);
 assert.equal(context.active.kind,'search');assert.equal(context.active.id,m.getState().active.id);
 m.decide(context.item,false);const handled=m.getListingContext('property',card.publicListingKey);
 assert.equal(handled.myDecision,'passed');assert.equal(handled.canDecide,false);
 m.activate('property','own-p1');const incoming=m.feed()[0],seller=m.getListingContext('search',incoming.publicListingKey);
 assert.equal(seller.active.kind,'property');assert.equal(seller.item.maxPrice,incoming.maxPrice);assert.equal(seller.likeCost,2);
 assert.equal(m.getListingContext('property',card.publicListingKey).active,null,'An active same-kind profile cannot decide against the listing');
});
test('own listing context takes precedence over missing, same-kind and opposite active profiles',()=>{
 const storage=store(),clock=()=>new Date('2026-10-31T12:00:00Z').toISOString(),initial=createModel(storage,clock);
 initial.activate('search','own-s1');const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 for(const active of [null,{kind:'property',id:'own-p1'},{kind:'search',id:'own-s1'}]){
  storage.setItem(STORAGE_KEY,JSON.stringify({...raw,active}));const m=createModel(storage,clock),before=m.getState();
  for(const [kind,entity]of [['property',before.properties.find(row=>row.id==='own-p1')],['search',before.searches.find(row=>row.id==='own-s1')]]){
   const context=m.getListingContext(kind,entity.publicListingKey);
   assert.equal(context.unavailableReason,'own_listing');assert.equal(context.item,null);assert.equal(context.canDecide,false);
   assert.equal(context.myDecision,null);assert.equal(context.matchId,null);
   assert.doesNotMatch(JSON.stringify(context),/"(?:email|phone|contact|addressDetails|latitude|longitude)"\s*:/);
  }
  assert.deepEqual(m.getState(),before,'Inspecting an owned listing cannot activate a profile, bill or make a decision');
 }
});
test('a direct detail decision permits partials while discovery keeps exact-first ordering and address privacy',()=>{
 const storage=store(),m=createModel(storage),initial=m.feed()[0];m.activate('search',m.getState().active.id);const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 const property=raw.properties.find(item=>item.id===initial.id);property.price=500;property.hideStreet=true;property.hideHouseNumber=true;
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));const current=createModel(storage),partial=current.getListingContext('property',initial.publicListingKey);
 assert.equal(partial.isExact,false);assert.equal(partial.hasUnseenExact,false);assert.equal(partial.canDecide,true);assert.equal(partial.requiresApproximateConsent,false);
 const before=current.getState();assert.ok(current.feed().length,'Unseen exact recommendations remain');
 assert.throws(()=>current.decide(partial.item,false),/tökéletes|részleges|engedély/i,'Discovery still requires exhausting exact matches');
 assert.throws(()=>current.decide(partial.item,false,{listingKey:'property-'+'0'.repeat(64)}),/hirdetésazonosító/i);
 assert.equal(current.getState().decisions.length,before.decisions.length,'A mismatched direct listing key cannot create a decision');
 const reply=current.decide(partial.item,false,{listingKey:initial.publicListingKey});assert.equal(reply.charged,0);
 assert.equal(current.getListingContext('property',initial.publicListingKey).myDecision,'passed');assert.ok(current.feed().length);
 const outline=current.getListingMap('property',initial.publicListingKey);assert.equal(outline.available,true);assert.equal(outline.externalUrl,null);assert.ok(outline.locationIds.length);
 assert.doesNotMatch(JSON.stringify(outline),/99999|latitude|longitude|addressDetails|formattedAddress|provider/i);
 const street=raw.properties.find(item=>item.id===initial.id);street.hideStreet=false;street.hideHouseNumber=false;storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const unchanged=createModel(storage).getListingMap('property',initial.publicListingKey);assert.equal(unchanged.externalUrl,null,'The fictional public catalogue never exposes an address from a visitor-private demo mutation');
});
test('detail profile choices page only owned live opposite profiles without changing workspace or credits',()=>{
 const storage=store(),initial=createModel(storage),card=initial.feed()[0];initial.activate('search',initial.getState().active.id);
 const raw=JSON.parse(storage.getItem(STORAGE_KEY)),template=raw.searches.find(row=>row.ownerId===raw.userId);
 for(let index=0;index<54;index++)raw.searches.push({...template,id:`picker-search-${index}`,title:`Választható ${String(index).padStart(2,'0')}`,archived:false});
 raw.searches.push({...template,id:'picker-archived',title:'Archivált',archived:true});storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const m=createModel(storage),before=storage.getItem(STORAGE_KEY),first=m.getListingProfiles('property',card.publicListingKey),second=m.getListingProfiles('property',card.publicListingKey,{offset:50,limit:50});
 const own=m.getState().searches.filter(row=>!row.archived);assert.equal(first.kind,'search');assert.equal(first.total,own.length);assert.equal(first.items.length,50);assert.equal(first.hasMore,true);
 assert.equal(second.items.length,own.length-50);assert.equal(second.hasMore,false);assert.equal(new Set([...first.items,...second.items].map(row=>row.profile.id)).size,own.length);
 assert.equal(first.items[0].profile.id,raw.active.id);assert.equal(first.items[0].isActive,true);
 for(const row of [...first.items,...second.items]){assert.ok(own.some(profile=>profile.id===row.profile.id));assert.equal(row.profile.kind,'search');assert.ok(Number.isInteger(row.score)&&row.score>=0&&row.score<=100);}
 assert.doesNotMatch(JSON.stringify(first),/"(?:ownerId|email|phone|latitude|longitude|street|houseNumber|addressDetails)"/);
 assert.equal(storage.getItem(STORAGE_KEY),before,'Simply viewing profile choices must not persist, activate, charge, or refund');
 assert.throws(()=>m.getListingProfiles('property',card.publicListingKey,{limit:51}),/lapozási/);
});
test('profile choice scores use actual own search budgets and public counterpart budgets',()=>{
 const storage=store(),m=createModel(storage),property=m.feed()[0];m.activate('property','own-p1');const search=m.feed()[0],raw=JSON.parse(storage.getItem(STORAGE_KEY));
 const mine=raw.searches.find(row=>row.ownerId===raw.userId),theirs=raw.searches.find(row=>row.id===search.id),ownProperty=raw.properties.find(row=>row.id==='own-p1');
 mine.maxPrice=property.price+20;mine.publicMaxPrice=1;theirs.maxPrice=ownProperty.price+20;theirs.publicMaxPrice=1;
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));const current=createModel(storage);
 const seller=current.getListingProfiles('search',search.publicListingKey).items.find(row=>row.profile.id===ownProperty.id);
 assert.equal(seller.score,current.getListingContext('search',search.publicListingKey).compatibilityScore);assert.equal(seller.isExact,false,'A seller cannot rank with the buyer private cap');
 current.activate('search',mine.id);const buyer=current.getListingProfiles('property',property.publicListingKey).items.find(row=>row.profile.id===mine.id);
 assert.equal(buyer.score,current.getListingContext('property',property.publicListingKey).compatibilityScore);assert.equal(buyer.profile.maxPrice,mine.maxPrice,'The owner sees their own actual cap');assert.ok(buyer.score>seller.score);
 current.activate('property','own-p1');const ownKey=current.getState().properties.find(row=>row.id==='own-p1').publicListingKey;
 assert.deepEqual(current.getListingProfiles('property',ownKey).items,[]);assert.equal(current.getListingProfiles('property',ownKey).unavailableReason,'own_listing');
});
test('seller is charged exactly once for a compatible like and passing is free',()=>{
 const m=setup();m.activate('property','own-p1');const first=m.feed()[0];assert.ok(first);
 const before=m.getState().credits;assert.equal(m.decide(first,true).charged,2);assert.equal(m.getState().credits,before-2);
 assert.throws(()=>m.decide(first,true),/már döntöttél/);assert.equal(m.getState().credits,before-2);
 const next=m.feed()[0];m.decide(next,false);assert.equal(m.getState().credits,before-2);
 assert.equal(m.getState().ledger.filter(l=>l.type==='seller_like').length,1);
});
test('insufficient balance leaves decisions and ledger untouched',()=>{
 const storage=store();const m=createModel(storage);m.activate('property','own-p1');m.buyDemoCredits(1);
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.credits=1;storage.setItem(STORAGE_KEY,JSON.stringify(raw));const reloaded=createModel(storage);
 const before=reloaded.getState();assert.throws(()=>reloaded.decide(reloaded.feed()[0],true),/elegendő/);assert.deepEqual(reloaded.getState(),before);
});
test('judgements persist across reloads, returned objects cannot mutate state',()=>{
 const storage=store();const m=createModel(storage);const first=m.feed()[0];m.decide(first,false);
 const again=createModel(storage);assert.equal(again.feed().some(p=>p.id===first.id),false);
 const state=again.getState();state.credits=999;state.searches[0].title='Tampered';assert.notEqual(again.getState().credits,999);assert.notEqual(again.getState().searches[0].title,'Tampered');
});
test('both profile types can be created, validated, activated, and archived without losing matches',()=>{
 const m=setup();assert.throws(()=>m.saveEntity('search',{title:'Bad',locationIds:['district:Budapest:11'],minPrice:80,maxPrice:50}),/minimum/);
 const q=m.saveEntity('search',{title:'Új keresésem',locationIds:['district:Budapest:11'],minPrice:55,maxPrice:80,minArea:50,maxArea:70,minRooms:2,maxRooms:3});m.activate('search',q.id);assert.ok(m.feed({includeApproximate:true}).length);
 m.deleteEntity('search',q.id);assert.notEqual(m.getState().active.id,q.id);assert.equal(m.matches().length,3);
 assert.throws(()=>m.activate('search',q.id),/aktiválható/);
 assert.throws(()=>m.activate('property','p1'),/aktiválható/);
});
test('messages require a reciprocal match and accept literal text safely',()=>{
 const m=setup();assert.throws(()=>m.sendMessage('fake','hello'),/kölcsönös/);assert.throws(()=>m.sendMessage('m1','  '),/1–4000/);
 m.sendMessage('m1','<script>alert(1)</script>');assert.equal(m.matches().find(m=>m.id==='m1').messages.at(-1).text,'<script>alert(1)</script>');
});
test('compatibility handles required balcony/elevator and exact district/type/size/budget',()=>{
 const p={ownerId:'a',city:'Budapest',district:'XI.',type:'Lakás',price:60,area:60,rooms:2,balcony:false,elevator:true};
 const s={ownerId:'b',city:'Budapest',districts:['XI.'],type:'Lakás',minPrice:55,maxPrice:70,minArea:50,maxArea:75,minRooms:2,maxRooms:3};
 assert.ok(isCompatible(p,s));assert.equal(isCompatible(p,{...s,balcony:true}),false);assert.equal(isCompatible(p,{...s,districts:['XIII.']}),false);assert.equal(isCompatible(p,{...s,minRooms:3}),false);assert.equal(isCompatible(p,{...s,maxPrice:59}),false);assert.equal(isCompatible(p,{...s,type:'Ház'}),false);
});
test('storage failure does not commit mutation',()=>{const m=createModel({getItem:()=>null,setItem:()=>{throw new Error('quota')}});assert.throws(()=>m.buyDemoCredits(20),/tárhely/);assert.equal(m.getState().credits,24)});

test('several towns and Budapest districts form an OR filter, with Budapest city covering every district',()=>{
 const property={ownerId:'seller',type:'Lakás',price:60,area:60,rooms:2};
 const search={ownerId:'buyer',type:'Lakás',locationIds:['city:Debrecen','city:Hajdúszoboszló','city:Hajdúsámson']};
 for(const city of ['Debrecen','Hajdúszoboszló','Hajdúsámson'])assert.ok(isCompatible({...property,locationId:`city:${city}`},search));
 assert.equal(isCompatible({...property,locationId:'city:Szeged'},search),false);
 const mixed={...search,locationIds:['district:Budapest:5','district:Budapest:9','city:Solymár','city:Pilisvörösvár']};
 for(const id of mixed.locationIds)assert.ok(isCompatible({...property,locationId:id},mixed));
 assert.equal(isCompatible({...property,locationId:'district:Budapest:11'},mixed),false);
 assert.ok(isCompatible({...property,locationId:'district:Budapest:11'},{...mixed,locationIds:['city:Budapest']}));
 assert.equal(isCompatible({...property,locationId:'city:Budapest'},{...mixed,locationIds:['district:Budapest:5']}),false);
});

test('unselected or unknown locations are rejected and canonical selections override stale legacy fields',()=>{
 const m=setup();const data={title:'Új keresés',maxPrice:80};
 for(const locationIds of [[],['city:Nemlétező'],['city:Debrecen','city:Nemlétező']])assert.throws(()=>m.saveEntity('search',{...data,locationIds}),/találati listából/);
 assert.throws(()=>m.saveEntity('search',data),/találati listából/);
 assert.throws(()=>m.saveEntity('property',{...exactAddress,title:'Ismeretlen ház',locationId:'city:Nemlétező',price:50,area:70,rooms:3}),/találati listából/);
 const q=m.saveEntity('search',{...data,locationIds:['city:Debrecen','city:Solymár'],city:'Szeged'});
 assert.deepEqual(q.locations.map(location=>location.city),['Debrecen','Solymár']);assert.equal(q.city,'Debrecen');
 const p=m.saveEntity('property',{...exactAddress,title:'Debreceni lakás',locationId:'city:Debrecen',city:'Budapest',district:'XI.',price:60,area:60,rooms:2});
 assert.equal(p.city,'Debrecen');assert.equal(p.district,'');
});

test('blank optional limits remain null after saving and reloading, with no artificial upper bound or invalid score',()=>{
 const storage=store();const m=createModel(storage);
 const q=m.saveEntity('search',{title:'Korlátok nélküli keresés',locationIds:['city:Budapest'],minPrice:'',maxPrice:200,minArea:1,maxArea:'',minRooms:1,maxRooms:null});
 m.activate('search',q.id);
 const again=createModel(storage);const saved=again.getState().searches.find(search=>search.id===q.id);
 assert.deepEqual([saved.minPrice,saved.maxArea,saved.maxRooms],[null,null,null]);
 assert.ok(again.feed().length);assert.ok(again.feed().every(card=>Number.isFinite(card.score)));
 assert.ok(isCompatible({ownerId:'seller',locationId:'district:Budapest:5',type:'Lakás',price:0.01,area:2000001,rooms:1000001},saved));
});

test('legacy v3 records migrate in memory without losing decisions, matches, credits or IDs',()=>{
 const storage=store();const initial=createModel(storage);const first=initial.feed()[0];initial.decide(first,false);
 const old=JSON.parse(storage.getItem(STORAGE_KEY));
 for(const property of old.properties){delete property.locationId;delete property.location;delete property.lotArea;}
 for(const search of old.searches){delete search.locationIds;delete search.locations;}
 storage.setItem(STORAGE_KEY,JSON.stringify(old));
 const migrated=createModel(storage);const state=migrated.getState();
 assert.equal(state.properties[0].id,'own-p1');assert.equal(state.properties[0].locationId,'district:Budapest:11');
 assert.deepEqual(state.searches[0].locationIds,['district:Budapest:13','district:Budapest:11','district:Budapest:2']);
 assert.equal(migrated.feed().some(card=>card.id===first.id),false);assert.equal(migrated.matches().length,3);assert.equal(state.credits,24);
 assert.equal(storage.getItem(STORAGE_KEY),JSON.stringify(old),'migration does not overwrite a saved store until a successful edit');
});

test('house plot area survives save and reload and is cleared when changing to an apartment',()=>{
 const storage=store();const m=createModel(storage);
 const p=m.saveEntity('property',{...exactAddress,title:'Családi ház Solymáron',locationId:'city:Solymár',type:'Ház',price:95,area:110,rooms:4,lotArea:'750.5'});
 assert.equal(p.location.city,'Solymár');assert.equal(p.lotArea,750.5);
 const again=createModel(storage);assert.equal(again.getState().properties.find(property=>property.id===p.id).lotArea,750.5);
 assert.throws(()=>again.saveEntity('property',{...exactAddress,...p,lotArea:0},p.id),/telekméret/);
 assert.throws(()=>again.saveEntity('property',{...exactAddress,...p,lotArea:'hibás'},p.id),/telekméret/);
 const changed=again.saveEntity('property',{...exactAddress,...p,type:'Lakás',floor:0,buildingFloors:3},p.id);assert.equal(changed.lotArea,null);
});

test('new optional property data and multiselect filters persist without turning unknown details into defaults',()=>{
 const storage=store(),m=createModel(storage);
 const p=m.saveEntity('property',{...exactAddress,title:'Részletes tesztlakás',locationId:'district:Budapest:13',type:'Lakás',price:78,area:68,rooms:3,condition:'Jó',building:'Tégla',constructionAge:'10–30 év közötti',view:'Kertre néző',ceilingHeight:'3 m feletti',floor:0,heatingType:'Hőszivattyú',insulated:false,energyRating:'A+',airConditioning:true,solarPanels:null,parkingType:'Garázs'});
 const q=m.saveEntity('search',{title:'Részletes keresés',locationIds:['district:Budapest:13'],conditions:['Jó','Átlagos'],buildings:['Panel','Tégla'],constructionAges:['10–30 év közötti'],views:['Kertre néző','Panorámás'],ceilingHeight:'3 m feletti',floors:[0,11]});
 const again=createModel(storage),saved=again.getState().properties.find(item=>item.id===p.id),savedSearch=again.getState().searches.find(item=>item.id===q.id);
 for(const field of ['condition','building','constructionAge','view','ceilingHeight','floor','heatingType','insulated','energyRating','airConditioning','solarPanels','parkingType'])assert.deepEqual(saved[field],p[field],field);
 assert.deepEqual(savedSearch.conditions,['Jó','Átlagos']);assert.deepEqual(savedSearch.floors,[0,8]);
 const blank=again.saveEntity('property',{...exactAddress,title:'Opcionális mezők nélkül',locationId:'city:Debrecen',type:'Lakás',price:40,area:50,rooms:2});
 assert.deepEqual([blank.condition,blank.building,blank.floor,blank.insulated,blank.airConditioning,blank.solarPanels],['Jó','',1,null,null,null]);
 const cleared=again.saveEntity('property',{...exactAddress,...p,building:'',constructionAge:'',view:'',ceilingHeight:'',insulated:'',airConditioning:'',solarPanels:''},p.id);
 assert.deepEqual([cleared.floor,cleared.insulated,cleared.airConditioning,cleared.solarPanels],[p.floor,null,null,null]);
});

test('new attributes constrain actual demo feeds, using OR within lists and rejecting missing seller data',()=>{
 const m=setup();
 const all=m.feed();assert.ok(all.length);
 const base=m.getState().searches.find(item=>item.id==='own-s1');
 m.saveEntity('search',{...base,conditions:['Új/felújított'],buildings:['Tégla','Panel'],floors:[3]},base.id);
 assert.ok(m.feed().length);assert.ok(m.feed().every(item=>item.condition==='Új/felújított'&&item.floor===3));
 m.saveEntity('search',{...base,views:['Panorámás']},base.id);assert.equal(m.recommendations().stage,'approximate');assert.ok(m.feed().length);assert.ok(m.feed().every(item=>!item.isExact&&item.matchDetails.some(detail=>detail.key==='view'&&!detail.matches)));
 m.saveEntity('search',{...base,views:[],conditions:[],buildings:[],floors:[]},base.id);assert.equal(m.feed().length,all.length);
});

test('legacy custom facts remain readable but a save requires a canonical condition while unrelated wall text survives',()=>{
 const storage=store(),m=createModel(storage);m.buyDemoCredits(20);
 const raw=JSON.parse(storage.getItem(STORAGE_KEY)),own=raw.properties.find(item=>item.id==='own-p1');
 own.condition='Régi egyedi állapot';own.building='Régi egyedi falazat';
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const again=createModel(storage),before=again.getState(),existing=before.properties.find(item=>item.id===own.id);
 assert.equal(existing.condition,own.condition);assert.equal(existing.building,own.building);
 assert.throws(()=>again.saveEntity('property',{...exactAddress,...existing,title:'Csak a név változott'},existing.id),/Érvénytelen/);
 again.saveEntity('property',{...exactAddress,...existing,condition:'Jó',title:'Javított állapot'},existing.id);
 assert.equal(again.getState().properties.find(item=>item.id===own.id).condition,'Jó');
 assert.equal(again.getState().properties.find(item=>item.id===own.id).building,own.building);
 assert.equal(again.getState().credits,before.credits);assert.deepEqual(again.matches(),m.matches());
 assert.throws(()=>again.saveEntity('property',{...exactAddress,...existing,condition:'Más ismeretlen'},existing.id),/Érvénytelen/);
 assert.throws(()=>again.saveEntity('search',{title:'Hibás új szűrő',locationIds:['city:Budapest'],floors:[12]}),/Érvénytelen/);
});


test('city areas remain compact saved search choices and reload without resetting business data',()=>{
 const storage=store(),m=createModel(storage),before=m.getState();
 const selected=['area:Budapest','area:Debrecen','city:Szeged'];
 const q=m.saveEntity('search',{title:'Nagyvárosok környékén keresek',locationIds:selected,maxPrice:100});
 assert.deepEqual(q.locationIds,selected);assert.equal(q.locations[0].settlementCount,81);assert.equal(q.locations[1].settlementCount,13);
 assert.equal(q.locations.length,3);assert.match(q.locations[0].label,/\(81 település\)$/);
 m.activate('search',q.id);
 const again=createModel(storage),state=again.getState();
 assert.deepEqual(state.searches.find(value=>value.id===q.id).locationIds,selected);
 assert.deepEqual(state.active,{kind:'search',id:q.id});assert.equal(state.credits,before.credits);
 assert.deepEqual(state.ledger,before.ledger);assert.deepEqual(state.decisions,before.decisions);assert.equal(again.matches().length,m.matches().length);
 assert.equal(isCompatible({ownerId:'seller',type:'Lakás',locationId:'district:Budapest:23',price:60,area:60,rooms:3},q),true);
 assert.equal(isCompatible({ownerId:'seller',type:'Lakás',locationId:'city:Szeged',price:60,area:60,rooms:3},q),true);
 assert.equal(isCompatible({ownerId:'seller',type:'Lakás',locationId:'city:Szeged',price:101,area:60,rooms:3},q),false);
});

test('a region can expand into up to two hundred search selections and cannot be a property',()=>{
 const m=setup(),towns=locations.filter(value=>value.kind==='city').slice(0,200).map(value=>value.id);
 const fifty=['area:Budapest',...towns.slice(0,199)];
 const q=m.saveEntity('search',{title:'Kétszáz kiválasztott hely',locationIds:fifty});assert.deepEqual(q.locationIds,fifty);
 assert.throws(()=>m.saveEntity('search',{title:'Túl sok hely',locationIds:[...fifty,towns[199]]}),/találati listából/);
 assert.throws(()=>m.saveEntity('property',{...exactAddress,title:'Nem pontos hirdetési hely',locationId:'area:Budapest',city:'Budapest',district:'XIII.',price:80,area:60,rooms:3}),/találati listából/);
 assert.equal(getLocation('area:Budapest').settlementCount,81);
});

test('an invalid stored property region never falls back to its central town for matching',()=>{
 const storage=store(),m=createModel(storage);m.activate('search','own-s1');
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));const invalid=raw.properties.find(value=>value.id==='p1');invalid.locationId='area:Budapest';
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const again=createModel(storage);assert.equal(again.feed().some(value=>value.id==='p1'),false);
 assert.equal(isCompatible({ownerId:'seller',type:'Lakás',locationId:'area:Budapest',city:'Budapest',price:60,area:60,rooms:3},{ownerId:'buyer',locationIds:['city:Budapest']}),false);
 assert.equal(isCompatible({ownerId:'seller',type:'Lakás',location:{id:'area:Budapest'},city:'Budapest',price:60,area:60,rooms:3},{ownerId:'buyer',locationIds:['city:Budapest']}),false);
});

test('read migration preserves invalid explicit location IDs instead of reviving their legacy cities',()=>{
 for(const invalidId of ['area:Budapest','city:Unknown']){
  const storage=store();createModel(storage,()=> '2026-11-10T12:00:00Z').buyDemoCredits(1);
  const raw=JSON.parse(storage.getItem(STORAGE_KEY)),property=raw.properties.find(item=>item.id==='p1');
  property.locationId=invalidId;storage.setItem(STORAGE_KEY,JSON.stringify(raw));
  const m=createModel(storage,()=> '2026-11-10T12:00:00Z');
  assert.equal(m.feed({includeApproximate:true}).some(item=>item.id==='p1'),false);
 }
 for(const invalidIds of [['city:Unknown'],['city:Budapest','city:Unknown'],'city:Budapest']){
  const storage=store();createModel(storage,()=> '2026-11-10T12:00:00Z').buyDemoCredits(1);
  const raw=JSON.parse(storage.getItem(STORAGE_KEY)),search=raw.searches.find(item=>item.id==='own-s1');
  search.locationIds=invalidIds;storage.setItem(STORAGE_KEY,JSON.stringify(raw));const before=storage.getItem(STORAGE_KEY);
  const m=createModel(storage,()=> '2026-11-10T12:00:00Z');
  assert.deepEqual(m.getState().searches.find(item=>item.id==='own-s1').locationIds,invalidIds);
  assert.deepEqual(m.feed({includeApproximate:true}),[]);
  assert.equal(storage.getItem(STORAGE_KEY),before,'Read migration must preserve the original stored row');
 }
 const storage=store();createModel(storage,()=> '2026-11-10T12:00:00Z').buyDemoCredits(1);
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.properties.find(item=>item.id==='p1').locationId='  ';
 raw.searches.find(item=>item.id==='own-s1').locationIds=[];storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 assert.equal(createModel(storage,()=> '2026-11-10T12:00:00Z').feed().some(item=>item.id==='p1'),true,'Genuinely blank legacy selections still resolve known cities');
});

test('explicit room composition survives save, reload and old-client total-only edits without changing weighted search matching',()=>{
 const storage=store(),m=createModel(storage);
 const p=m.saveEntity('property',{...exactAddress,title:'Fél szobás otthon',locationId:'city:Debrecen',type:'Lakás',price:60,area:70,wholeRooms:2,halfRooms:3});
 assert.deepEqual([p.wholeRooms,p.halfRooms,p.rooms],[2,3,3.5]);
 const again=createModel(storage),loaded=again.getState().properties.find(item=>item.id===p.id);
 assert.deepEqual([loaded.wholeRooms,loaded.halfRooms,loaded.rooms],[2,3,3.5]);
 const unchanged=again.saveEntity('property',{...exactAddress,rooms:3.5,title:'Csak a név módosul'},p.id);
 assert.deepEqual([unchanged.wholeRooms,unchanged.halfRooms],[2,3]);
 const changed=again.saveEntity('property',{...exactAddress,rooms:4},p.id);assert.deepEqual([changed.wholeRooms,changed.halfRooms,changed.rooms],[4,0,4]);
 const countEdit=again.saveEntity('property',{...exactAddress,wholeRooms:1,halfRooms:3},p.id);assert.deepEqual([countEdit.wholeRooms,countEdit.halfRooms,countEdit.rooms],[1,3,2.5]);
 const halfOnly=again.saveEntity('property',{...exactAddress,halfRooms:1},p.id);assert.deepEqual([halfOnly.wholeRooms,halfOnly.halfRooms,halfOnly.rooms],[0,1,0.5],'a missing count counterpart means zero rather than the old stored count');
 const search={ownerId:'other',locationIds:['city:Debrecen'],minRooms:3.5,maxRooms:3.5};
 assert.equal(isCompatible(p,search),true);assert.equal(isCompatible({...p,rooms:100},search),true,'explicit composition is authoritative for compatibility');
 assert.equal(isCompatible(p,{...search,minRooms:4,maxRooms:null}),false);
});

test('old room and house data load unchanged without rewriting storage or unrelated account data',()=>{
 const storage=store(),m=createModel(storage);m.buyDemoCredits(1);
 const raw=JSON.parse(storage.getItem(STORAGE_KEY)),old=raw.properties.find(item=>item.id==='own-p1');
 Object.assign(old,{type:'Ház',lotArea:null,floor:3,balcony:true,elevator:true,rooms:3.2});delete old.wholeRooms;delete old.halfRooms;
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const again=createModel(storage),before=again.getState(),loaded=before.properties.find(item=>item.id===old.id);
 assert.deepEqual([loaded.rooms,loaded.wholeRooms,loaded.halfRooms,loaded.floor,loaded.balcony,loaded.elevator],[3.2,null,null,3,true,true]);
 assert.equal(storage.getItem(STORAGE_KEY),JSON.stringify(raw));
 assert.throws(()=>again.saveEntity('property',{...exactAddress,title:'Új név változatlan telekkel'},old.id),/telekméret/);
 const updated=again.saveEntity('property',{...exactAddress,lotArea:750},old.id);
 assert.deepEqual([updated.rooms,updated.wholeRooms,updated.halfRooms,updated.floor,updated.balcony,updated.elevator],[3.2,null,null,null,null,false]);
 const after=again.getState();assert.equal(after.credits,before.credits);assert.deepEqual(after.ledger,before.ledger);assert.deepEqual(after.decisions,before.decisions);assert.equal(again.matches().length,m.matches().length);
});

test('house saves require positive plot area and clear hidden property and search controls',()=>{
 const m=setup(),base={title:'Ház a város szélén',locationId:'city:Solymár',type:'Ház',price:90,area:120,wholeRooms:4,halfRooms:1};
 for(const lotArea of [undefined,null,'',0,-1,'hibás',true,10000001])assert.throws(()=>m.saveEntity('property',{...exactAddress,...base,lotArea}),/telekméret/);
 const house=m.saveEntity('property',{...exactAddress,...base,lotArea:500,floor:'invalid',balcony:true,elevator:true});
 assert.deepEqual([house.floor,house.balcony,house.elevator],[null,null,false]);
 const q=m.saveEntity('search',{title:'Családi házat keresünk',locationIds:['city:Solymár'],type:'Ház',floors:[3],balcony:true,elevator:true});
 assert.deepEqual([q.floors,q.balcony,q.elevator],[[],false,false]);
 assert.equal(isCompatible(house,{...q,ownerId:'other',floors:[3],balcony:true,elevator:true}),true,'hidden constraints from old house searches do not block matching');
});

test('heating and parking data persist while new invalid options or negative measurements leave state untouched',()=>{
 const storage=store(),m=createModel(storage),base={title:'Kényelmes lakás',locationId:'city:Debrecen',type:'Lakás',price:60,area:70,wholeRooms:2,halfRooms:1,heatingType:'Hőszivattyú',secondaryHeatingType:'Klíma',parkingTypes:['Garázs','Udvari beálló','Garázs']};
 const p=m.saveEntity('property',{...exactAddress,...base}),again=createModel(storage),loaded=again.getState().properties.find(item=>item.id===p.id);
 assert.deepEqual([loaded.heatingType,loaded.secondaryHeatingType,loaded.parkingTypes],['Hőszivattyú',undefined,['Garázs','Udvari beálló']]);
 for(const field of ['secondaryHeatingType','sharedGarden'])assert.equal(Object.hasOwn(loaded,field),false,field);
 const oldClient=again.saveEntity('property',{...exactAddress,parkingType:loaded.parkingType},p.id);assert.deepEqual(oldClient.parkingTypes,loaded.parkingTypes);
 const changed=again.saveEntity('property',{...exactAddress,parkingType:'Utcai parkolás'},p.id);assert.deepEqual(changed.parkingTypes,['Utcai parkolás']);
 const before=again.getState();
 for(const changes of [{price:-1},{area:-1},{wholeRooms:-1},{halfRooms:-1},{rooms:-1,wholeRooms:null,halfRooms:null},{heatingType:'Új kitalált fűtés'},{parkingTypes:['Más']}])assert.throws(()=>again.saveEntity('property',{...exactAddress,...base,...changes}));
 for(const key of ['minPrice','maxPrice','minArea','maxArea','minRooms','maxRooms'])assert.throws(()=>again.saveEntity('search',{title:'Hibás keresés',locationIds:['city:Debrecen'],[key]:-1}));
 assert.deepEqual(again.getState(),before);
 const q=again.saveEntity('search',{title:'Fűtésre szűrt keresés',locationIds:['city:Debrecen'],heatingTypes:['Hőszivattyú','Klíma','Hőszivattyú']});
 assert.deepEqual(q.heatingTypes,['Hőszivattyú','Fűtő klíma']);
 assert.equal(isCompatible(loaded,{...q,ownerId:'other'}),true);
 assert.equal(isCompatible({...loaded,heatingType:'Nincs fűtés'},{...q,ownerId:'other'}),false);
});

test('legacy account declarations migrate in memory without resetting business data and owner labels cannot be forged',()=>{
 const storage=store(),m=createModel(storage);m.buyDemoCredits(1);
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));for(const user of raw.users)delete user.accountType;
 raw.properties.find(p=>p.id==='p1').ownerAccountType='agent';
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));const oldSaved=storage.getItem(STORAGE_KEY),again=createModel(storage),state=again.getState();
 assert.equal(state.user.accountType,'private');assert.equal(state.likeCost,0);assert.deepEqual(state.reportedOwnerIds,[]);
 assert.equal(again.feed().find(p=>p.id==='p1').ownerAccountType,'private');
 assert.equal(storage.getItem(STORAGE_KEY),oldSaved,'reading must not rewrite old saved records');
 assert.equal(state.credits,raw.credits);assert.deepEqual(state.ledger,raw.ledger);assert.equal(state.decisions.length,raw.decisions.filter(d=>d.actorKind==='search'&&d.actorId==='own-s1').length);
 assert.equal(again.matches().length,m.matches().length);
 const saved=again.saveEntity('property',{...exactAddress,title:'Magánszemély hirdetése',locationId:'city:Debrecen',price:60,area:60,rooms:2,ownerAccountType:'agent'});
 assert.equal(saved.ownerAccountType,'private');assert.equal(again.getState().properties.find(p=>p.id===saved.id).ownerAccountType,'private');
});

test('agent search likes cost one credit once, passes are free and insufficient balance commits nothing',()=>{
 const storage=store(),m=createModel(storage);m.buyDemoCredits(1);
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.users.find(user=>user.id==='me').accountType='agent';raw.credits=0;
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));let again=createModel(storage),first=again.feed()[0],before=again.getState();
 assert.equal(before.likeCost,1);assert.throws(()=>again.decide(first,true),/1 kredit/);assert.deepEqual(again.getState(),before);
 assert.equal(again.decide(first,false).charged,0);assert.equal(again.getState().credits,0);
 again.buyDemoCredits(1);const next=again.feed()[0],balance=again.getState().credits,result=again.decide(next,true);
 assert.equal(result.charged,1);assert.equal(again.getState().credits,balance-1);
 const entry=again.getState().ledger[0];assert.equal(entry.amount,-1);assert.equal(entry.type,'agent_search_like');assert.match(entry.description,/Közvetítői keresés/);
 const after=again.getState();assert.throws(()=>again.decide(next,true),/már döntöttél/);assert.deepEqual(again.getState(),after);
 again=createModel(storage);assert.equal(again.getState().credits,0);assert.equal(again.getState().user.accountType,'agent');
 again.activate('property','own-p1');assert.equal(again.getState().likeCost,2);again.buyDemoCredits(2);assert.equal(again.decide(again.feed()[0],true).charged,2);
});

test('owner declarations are available consistently in property and search feeds, decisions and matches',()=>{
 const m=setup();assert.equal(m.getState().user.accountType,'private');
 m.activate('search','own-s2');assert.equal(m.feed({includeApproximate:true}).find(p=>p.id==='p2').ownerAccountType,'agent');m.activate('search','own-s1');
 const privateCard=m.feed().find(p=>p.id==='p1');assert.equal(privateCard.ownerAccountType,'private');assert.equal('email' in privateCard,false);assert.equal('phone' in privateCard,false);
 m.decide(privateCard,false);const history=m.getState().decisions.find(d=>d.propertyId==='p1');assert.equal(history.property.ownerAccountType,'private');assert.equal(history.search.ownerAccountType,'private');
 const match=m.matches().find(match=>match.id==='m1');assert.equal(match.partner.accountType,'agent');assert.equal(match.property.ownerAccountType,'agent');assert.equal(match.search.ownerAccountType,'private');
 m.activate('property','own-p1');assert.equal(m.feed().find(s=>s.id==='s2').ownerAccountType,'agent');
 const before=m.getState().user;m.updateProfile({accountType:'agent'});assert.equal(m.getState().user.accountType,before.accountType,'profile updates cannot turn a declaration into a billing switch');
});

test('reports retain private UTC timestamps while deduplicating per source entity and selected reason',()=>{
 const storage=store(),at='2026-11-07T09:10:11.000Z',m=createModel(storage,()=>at),before=m.getState(),matches=m.matches();
 const first=m.reportAccount('property','p1','suspected_agent');assert.equal(first.reported,true);assert.equal(first.alreadyReported,false);assert.equal(first.reportedOwnerId,'u1');assert.equal('createdAt' in first,false);
 assert.deepEqual(m.getState().reportedOwnerIds,['u1']);assert.equal('reports' in m.getState(),false);
 const repeat=m.reportAccount('property','p1');assert.equal(repeat.id,first.id);assert.equal(repeat.alreadyReported,true);
 const otherEntity=m.reportAccount('search','s1','suspected_agent');assert.notEqual(otherEntity.id,first.id);assert.equal(otherEntity.alreadyReported,false);
 const otherReason=m.reportAccount('property','p1','misleading_content');assert.notEqual(otherReason.id,first.id);assert.equal(otherReason.alreadyReported,false);
 const stored=JSON.parse(storage.getItem(STORAGE_KEY));assert.equal(stored.reports.length,3);assert.deepEqual(stored.reports[0],{id:first.id,reporterId:'me',reportedUserId:'u1',entityKind:'property',entityId:'p1',reason:'suspected_agent',createdAt:at});
 assert.deepEqual(m.getState().reportedEntities,[{entityKind:'property',entityId:'p1',reason:'suspected_agent'},{entityKind:'search',entityId:'s1',reason:'suspected_agent'},{entityKind:'property',entityId:'p1',reason:'misleading_content'}]);
 const after=m.getState();for(const field of ['credits','ledger','decisions','properties','searches','active','user'])assert.deepEqual(after[field],before[field]);assert.deepEqual(m.matches(),matches);
 const again=createModel(storage,()=>new Date().toISOString());assert.deepEqual(again.getState().reportedOwnerIds,['u1']);assert.equal(again.reportAccount('property','p1').alreadyReported,true);assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).reports[0].createdAt,at);
});

test('public listing reports work without an active profile and share ID report deduplication',()=>{
 const storage=store(),initial=createModel(storage);initial.activate('search','own-s1');const first=initial.feed().find(item=>item.id==='p1'),raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.active=null;storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const m=createModel(storage),before=m.getState(),receipt=m.reportListing('property',first.publicListingKey,'misleading_content');assert.equal(receipt.reported,true);assert.equal(receipt.alreadyReported,false);
 assert.equal(m.reportAccount('property','p1','misleading_content').id,receipt.id);assert.equal(m.reportListing('property',first.publicListingKey,'misleading_content').alreadyReported,true);
 const after=m.getState();for(const key of ['user','active','credits','ledger','decisions','properties','searches'])assert.deepEqual(after[key],before[key]);
 for(const [kind,key]of [['search',first.publicListingKey],['user',first.publicListingKey],['property','property-'+('f'.repeat(64))]])assert.throws(()=>m.reportListing(kind,key,'other_violation'));
 assert.throws(()=>m.reportListing('property',before.properties[0].publicListingKey,'misleading_content'),/saját/);
});

test('reporting rejects invalid sources and a disguised-agent reason for declared agents atomically',()=>{
 const m=setup(),before=m.getState();
 for(const [kind,id] of [['user','u1'],['property','unknown'],['property','own-p1'],['property','p2'],['search','s2']])assert.throws(()=>m.reportAccount(kind,id));
 assert.deepEqual(m.getState(),before);
 const storage=store(),initial=createModel(storage);initial.buyDemoCredits(1);const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 raw.properties.find(p=>p.id==='p1').archived=true;raw.reports=[{id:'other-report',reporterId:'u3',reportedUserId:'u1',reason:'suspected_agent',createdAt:'2026-11-07T00:00:00Z'}];
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));const again=createModel(storage);assert.deepEqual(again.getState().reportedOwnerIds,[],'other reporters are private');
 assert.throws(()=>again.reportAccount('property','p1'),/nem érhető/);assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).reports.length,1);
});

test('agents cannot discover or decide about another agent on either side even with forged entity labels',()=>{
 const storage=store(),initial=createModel(storage);initial.buyDemoCredits(1);const raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.users.find(user=>user.id==='me').accountType='agent';
 raw.properties.find(item=>item.id==='p2').ownerAccountType='private';raw.searches.find(item=>item.id==='s2').ownerAccountType='private';storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const m=createModel(storage);assert.ok(m.feed().length);assert.ok(m.feed().every(item=>item.ownerAccountType==='private'));
 const before=m.getState();for(const liked of [true,false])assert.throws(()=>m.decide({pair:{propertyId:'p2',searchId:'own-s1'}},liked),/nem érhető/);assert.deepEqual(m.getState(),before);
 m.activate('property','own-p1');assert.ok(m.feed().length);assert.ok(m.feed().every(item=>item.ownerAccountType==='private'));for(const liked of [true,false])assert.throws(()=>m.decide({pair:{propertyId:'own-p1',searchId:'s2'}},liked),/nem érhető/);
 assert.equal(m.matches().some(match=>match.partner.accountType==='agent'),true,'Historical conversations remain available');
});

test('general report reasons apply to declared agents and legacy reports migrate without rewriting stored data',()=>{
 const storage=store(),m=createModel(storage),first=m.reportAccount('property','p2','misleading_content');assert.equal(first.alreadyReported,false);assert.equal(m.reportAccount('property','p2','misleading_content').alreadyReported,true);
 assert.equal(m.reportAccount('search','s2','other_violation').alreadyReported,false);const before=m.getState();
 for(const reason of ['',false,'unknown','suspected_agent'])assert.throws(()=>m.reportAccount('property','p2',reason));assert.deepEqual(m.getState(),before);
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.reports.push({id:'legacy',reporterId:'me',reportedUserId:'u1',entityKind:'property',entityId:'p1',createdAt:'2026-11-01T00:00:00Z'});storage.setItem(STORAGE_KEY,JSON.stringify(raw));const original=storage.getItem(STORAGE_KEY),again=createModel(storage);
 assert.equal(storage.getItem(STORAGE_KEY),original,'Reading does not rewrite older report rows');assert.ok(again.getState().reportedEntities.some(item=>item.entityId==='p1'&&item.reason==='suspected_agent'));
 assert.equal(again.reportAccount('property','p1').id,'legacy');assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).reports.find(report=>report.id==='legacy').createdAt,'2026-11-01T00:00:00Z');
});

test('incoming likes filter every own response and mutual match before counting and pagination',()=>{
 const storage=store(),initial=createModel(storage);initial.buyDemoCredits(1);const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 raw.properties.find(item=>item.id==='p4').ownerId='u5';
 raw.properties.find(item=>item.id==='p1').address='Private exact street 42';
 for(const decision of raw.decisions)if(decision.actorKind==='property')decision.createdAt=decision.propertyId==='p1'?'2026-11-07T00:00:00Z':'2026-11-01T00:00:00Z';
 raw.decisions.push({id:'newest-incoming',actorKind:'property',actorId:'p3',propertyId:'p3',searchId:'own-s1',liked:true,createdAt:'2026-11-08T00:00:00Z'});
 raw.decisions.push({id:'own-pass',actorKind:'search',actorId:'own-s1',propertyId:'p3',searchId:'own-s1',liked:false,createdAt:'2026-11-08T00:00:01Z'});
 raw.decisions.push({id:'different-active',actorKind:'property',actorId:'p4',propertyId:'p4',searchId:'own-s2',liked:true,createdAt:'2026-11-09T00:00:00Z'});
 raw.decisions.push({id:'other-pending',actorKind:'property',actorId:'p4',propertyId:'p4',searchId:'own-s1',liked:true,createdAt:'2026-11-06T00:00:00Z'});
 raw.searches.find(item=>item.id==='own-s1').maxPrice=70;storage.setItem(STORAGE_KEY,JSON.stringify(raw));const m=createModel(storage),before=storage.getItem(STORAGE_KEY),page=m.incomingLikes({limit:1});
 assert.deepEqual(page.active,{kind:'search',id:'own-s1'});assert.equal(page.total,2);assert.equal(page.offset,0);assert.equal(page.limit,1);assert.equal(page.hasMore,true);assert.equal(page.likeCost,0);
 assert.equal(page.items[0].id,'p1');assert.equal(page.items[0].address,'');assert.equal(page.items[0].myDecision,null);assert.equal(page.items[0].likedYou,true);assert.deepEqual(page.items[0].pair,{propertyId:'p1',searchId:'own-s1'});
 for(const item of page.items){assert.equal('phone' in item,false);assert.equal('email' in item,false);assert.equal('partner' in item,false);assert.equal('contact' in item,false);}
 const rest=m.incomingLikes({offset:1,limit:100});assert.equal(rest.hasMore,false);assert.equal(rest.items.length,1);assert.equal(rest.items[0].id,'p4');assert.equal(rest.total,2);assert.ok([...page.items,...rest.items].every(item=>item.myDecision===null&&!item.matchId));assert.equal(storage.getItem(STORAGE_KEY),before,'Viewing incoming likes is free and read-only');
 m.activate('property','own-p1');const seller=m.incomingLikes();assert.deepEqual(seller.active,{kind:'property',id:'own-p1'});assert.equal(seller.items.length,1);assert.equal(seller.items[0].id,'s1');assert.equal(seller.items[0].kind,'search');assert.equal(seller.likeCost,2);
 for(const options of [{offset:-1},{limit:101},{offset:1.5}])assert.throws(()=>m.incomingLikes(options),/lapozási/);
});

test('the pending-interest badge counts the entire current inbox and follows replies, profile switches and deletion',()=>{
 const storage=store(),initial=createModel(storage);initial.buyDemoCredits(1);const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 raw.matches=[];raw.decisions=[];
 const source=raw.properties.find(row=>row.id==='p1');
 for(let index=0;index<63;index++){
  const id=`badge-property-${index}`,ownerId=`badge-seller-${index}`;raw.users.push({...raw.users.find(row=>row.id===source.ownerId),id:ownerId});raw.properties.push({...source,id,ownerId});
  raw.decisions.push({id:`badge-like-${index}`,actorKind:'property',actorId:id,propertyId:id,searchId:'own-s1',liked:true,createdAt:'2026-11-09T10:00:00Z'});
 }
 raw.decisions.push({id:'badge-other-search',actorKind:'property',actorId:'p1',propertyId:'p1',searchId:'own-s2',liked:true,createdAt:'2026-11-09T10:00:00Z'});
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));const m=createModel(storage),before=storage.getItem(STORAGE_KEY);
 assert.equal(m.getState().pendingIncomingLikeCount,63);assert.equal(m.incomingLikes({limit:50}).items.length,50);assert.equal(m.incomingLikes().total,63);
 assert.equal(storage.getItem(STORAGE_KEY),before,'Counting does not create decisions, charges or notification receipts');
 const changed=JSON.parse(before);changed.decisions.push({id:'badge-own-pass',actorKind:'search',actorId:'own-s1',propertyId:'badge-property-0',searchId:'own-s1',liked:false,createdAt:'2026-11-09T11:00:00Z'});
 changed.matches.push({id:'badge-mutual',propertyId:'badge-property-1',searchId:'own-s1',createdAt:'2026-11-09T11:00:00Z',messages:[]});
 changed.properties.find(row=>row.id==='badge-property-2').archived=true;storage.setItem(STORAGE_KEY,JSON.stringify(changed));
 const reloaded=createModel(storage);assert.equal(reloaded.getState().pendingIncomingLikeCount,60);assert.equal(reloaded.incomingLikes().total,61);assert.equal(reloaded.incomingLikes({limit:50}).items.some(row=>row.status==='rejected'),false,'Rejected history follows every unanswered request');
 reloaded.activate('search','own-s2');assert.equal(reloaded.getState().pendingIncomingLikeCount,1);
 reloaded.deleteEntity('search','own-s2');assert.equal(reloaded.getState().active.id,'own-s1');assert.equal(reloaded.getState().pendingIncomingLikeCount,60);
 const inactive=JSON.parse(storage.getItem(STORAGE_KEY));inactive.active={kind:'search',id:null};storage.setItem(STORAGE_KEY,JSON.stringify(inactive));assert.equal(createModel(storage).getState().pendingIncomingLikeCount,0);
});

test('incoming pagination is stable, excludes invalid counterparties and isolates all agent interactions',()=>{
 // Seed existing likes before the equal-time pagination candidates, independent of the wall clock.
 const storage=store(),initial=createModel(storage,()=> '2026-11-09T11:00:00.000Z');initial.buyDemoCredits(1);const raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.users.find(user=>user.id==='me').accountType='agent';
 raw.decisions=raw.decisions.filter(decision=>decision.id!=='seed-prelike');raw.properties.find(item=>item.id==='p3').ownerId='u5';
 for(const [index,id] of ['p1','p2','p3','p4'].entries())raw.decisions.push({id:'same-time-'+index,actorKind:'property',actorId:id,propertyId:id,searchId:'own-s1',liked:true,createdAt:'2026-11-09T12:00:00Z'});
 raw.properties.find(item=>item.id==='p4').archived=true;storage.setItem(STORAGE_KEY,JSON.stringify(raw));const m=createModel(storage,()=> '2026-11-09T13:00:00.000Z');const first=m.incomingLikes({limit:1}),next=m.incomingLikes({offset:1,limit:1});assert.equal(first.items[0].id,'p3');assert.equal(next.items[0].id,'p1');assert.ok(m.incomingLikes().items.every(item=>item.ownerAccountType==='private'));assert.equal(first.likeCost,1);
 const noActive=JSON.parse(storage.getItem(STORAGE_KEY));noActive.active={kind:'search',id:null};storage.setItem(STORAGE_KEY,JSON.stringify(noActive));assert.deepEqual(createModel(storage,()=> '2026-11-09T13:00:00.000Z').incomingLikes(),{active:null,items:[],total:0,offset:0,limit:50,hasMore:false,likeCost:0});
});

test('incoming cursor pages preserve unseen valid, seen valid and expired order through fifty first-view acknowledgments',()=>{
 const storage=store();let clock='2026-12-13T10:00:00.000Z';createModel(storage,()=>clock).reset();const raw=JSON.parse(storage.getItem(STORAGE_KEY)),source=raw.properties.find(row=>row.id==='p1');raw.matches=[];raw.decisions=[];
 for(let index=0;index<70;index++){const id='cursor-property-'+index,ownerId='cursor-owner-'+index;raw.users.push({...raw.users.find(row=>row.id===source.ownerId),id:ownerId});raw.properties.push({...source,id,ownerId});raw.decisions.push({id:'cursor-decision-'+String(index).padStart(3,'0'),actorKind:'property',actorId:id,propertyId:id,searchId:'own-s1',liked:true,createdAt:index>=65?'2026-11-28T10:00:00.000Z':'2026-12-12T10:00:00.000Z',...(index>=62&&index<65?{recipientSeenAt:'2026-12-13T09:00:00.000Z'}:{})});}
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));const m=createModel(storage,()=>clock),before=storage.getItem(STORAGE_KEY),first=m.incomingLikes();assert.equal(first.total,70);assert.equal(first.items.length,50);assert.equal(first.hasMore,true);assert.ok(first.nextCursor);assert.equal(first.snapshotAt,clock);assert.ok(first.items.every(row=>!row.incomingSeenAt&&!row.isExpired));assert.equal(storage.getItem(STORAGE_KEY),before);
 const row=()=>m.getState().profileActivity.find(row=>row.id==='own-s1');assert.equal(row().unseenIncomingLikeCount,62);m.markIncomingLikesSeen('search','own-s1',first.items.map(row=>row.incomingDecisionId));assert.equal(row().unseenIncomingLikeCount,12);assert.equal(row().pendingIncomingLikeCount,70);
 const next=m.incomingLikes({cursor:first.nextCursor});assert.equal(next.total,70);assert.equal(next.items.length,20);assert.equal(next.hasMore,false);assert.equal(next.nextCursor,null);assert.equal(next.snapshotAt,first.snapshotAt);const ids=[...first.items,...next.items].map(row=>row.incomingDecisionId);assert.equal(new Set(ids).size,70,'First-view acknowledgments at the exact snapshot instant cannot reorder or duplicate pages');assert.ok(next.items.slice(0,12).every(row=>!row.incomingSeenAt&&!row.isExpired));assert.ok(next.items.slice(12,15).every(row=>!!row.incomingSeenAt&&!row.isExpired));assert.ok(next.items.slice(15).every(row=>row.isExpired));
 m.markIncomingLikesSeen('search','own-s1',next.items.map(row=>row.incomingDecisionId));assert.equal(row().unseenIncomingLikeCount,0);assert.equal(row().pendingIncomingLikeCount,70);const reloaded=createModel(storage,()=>clock);assert.equal(reloaded.getState().profileActivity.find(row=>row.id==='own-s1').unseenIncomingLikeCount,0);assert.equal(reloaded.incomingLikes().total,70,'Expired history and unanswered seen requests remain accessible after reopening');assert.ok(JSON.parse(storage.getItem(STORAGE_KEY)).decisions.every(row=>row.recipientSeenAt));
 for(const cursor of ['',false,'foreign',first.nextCursor+'!',Array(5000).fill('x').join('')])assert.throws(()=>m.incomingLikes({cursor}),/kurzor/);m.activate('search','own-s2');assert.throws(()=>m.incomingLikes({cursor:first.nextCursor}),/kurzor/);m.activate('search','own-s1');clock='2026-12-14T10:00:00.001Z';assert.throws(()=>m.incomingLikes({cursor:first.nextCursor}),/kurzor/);
});
test('matched-card cursor pages stay bounded and stable after seen receipts without loading or altering chat history',()=>{
 const storage=store(),at='2026-12-13T10:00:00.000Z';createModel(storage,()=>at).reset();const raw=JSON.parse(storage.getItem(STORAGE_KEY)),source=raw.properties.find(row=>row.id==='p1');raw.matches=[];raw.decisions=[];
 for(let index=0;index<65;index++){const propertyId='paged-match-property-'+index;raw.properties.push({...source,id:propertyId});const createdAt=new Date(Date.parse(at)-index*1000).toISOString();for(const kind of ['property','search'])raw.decisions.push({id:kind+'-'+index,actorKind:kind,actorId:kind==='property'?propertyId:'own-s1',propertyId,searchId:'own-s1',liked:true,createdAt});raw.matches.push({id:'paged-match-'+index,propertyId,searchId:'own-s1',createdAt,messages:[{id:'paged-message-'+index,senderId:'u1',text:'Megőrzendő beszélgetés '+index,createdAt,readAt:null}]});}
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));const m=createModel(storage,()=>at),before=storage.getItem(STORAGE_KEY),first=m.matchesPage();assert.equal(first.items.length,50);assert.equal(first.total,65);assert.ok(first.items.every(row=>row.messagesIncluded===false&&row.messages.length===0&&!Object.hasOwn(row,'lastMessage')));assert.equal(storage.getItem(STORAGE_KEY),before);m.markMatchesSeen(first.items.map(row=>row.id));const second=m.getMatchesPage({cursor:first.nextCursor});assert.equal(second.items.length,15);assert.equal(second.hasMore,false);assert.equal(new Set([...first.items,...second.items].map(row=>row.id)).size,65);assert.equal(second.snapshotAt,first.snapshotAt);
 const historical=m.matches({activeOnly:true,matchId:second.items[0].id});assert.equal(historical[0].messages[0].text,'Megőrzendő beszélgetés 50');assert.equal(historical[0].unread,1);assert.equal(m.matches().length,65,'The legacy full-history array is retained');assert.throws(()=>m.matchesPage({limit:51}),/lapozási/);assert.throws(()=>m.matchesPage({cursor:m.incomingLikes().nextCursor||'invalid'}),/kurzor/);const cancel=new AbortController();cancel.abort();assert.throws(()=>m.matchesPage({signal:cancel.signal}),error=>error.code==='API_READ_CANCELLED');
});

const refunds=model=>model.notifications({limit:100}).items.filter(item=>item.kind==='like_refund');
const REFUND_START='2026-11-01T12:00:00.000Z';
const REFUND_DEADLINE='2026-11-15T12:00:00.000Z';
function refundFixture({agent=false}={}) {
 const storage=store();let clock=REFUND_START;
 let m=createModel(storage,()=>clock);
 m.buyDemoCredits(1);
 if(agent){const raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.users.find(user=>user.id==='me').accountType='agent';storage.setItem(STORAGE_KEY,JSON.stringify(raw));m=createModel(storage,()=>clock);}
 else m.activate('property','own-p1');
 const item=m.feed().find(item=>!item.likedYou);
 assert.ok(item,'A compatible unanswered candidate is available');
 const balance=m.getState().credits,result=m.decide(item,true);
 assert.equal(result.charged,agent?1:2);assert.equal(result.match,null);
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 const decision=raw.decisions.find(d=>d.propertyId===item.pair.propertyId&&d.searchId===item.pair.searchId&&d.actorKind===(agent?'search':'property'));
 return {storage,m,item,decision,balance,setClock:value=>{clock=value;},reload:()=>createModel(storage,()=>clock)};
}

test('the decision receipt balance includes refund catch-up performed before the accepted write',()=>{
 const t=refundFixture(),next=t.m.feed()[0],before=t.m.getState().credits;
 assert.equal(before,t.balance-2);t.setClock(REFUND_DEADLINE);
 const receipt=t.m.decide(next,false);
 assert.equal(receipt.recorded,true);assert.equal(receipt.matchCreated,false);assert.equal(receipt.charged,0);assert.equal(receipt.credits,t.balance);
 assert.notEqual(receipt.credits,before-receipt.charged,'The receipt cannot be reconstructed from the old UI balance minus this write charge');
 assert.equal(t.m.getState().credits,receipt.credits);assert.equal(refunds(t.m).length,1);
});

test('paid unanswered likes refund exactly at fourteen days once, persisting a private notification and ledger reference',()=>{
 const t=refundFixture();t.setClock('2026-11-15T11:59:59.999Z');
 assert.equal(t.m.getState().credits,t.balance-2);assert.equal(refunds(t.m).length,0);
 t.setClock(REFUND_DEADLINE);const refunded=t.m.getState();
 assert.equal(refunded.credits,t.balance);assert.equal(refunded.unreadNotificationCount,t.m.notifications().unreadCount);
 const entry=refunded.ledger.find(entry=>entry.type==='like_refund');assert.equal(entry.amount,2);assert.equal(entry.refundedDecisionId,t.decision.id);
 const page=t.m.notifications();assert.equal(refunds(t.m).length,1);assert.equal(page.unreadCount,page.total);assert.equal(page.hasMore,false);
 assert.deepEqual(Object.keys(page.items[0]).sort(),['amount','createdAt','decisionId','feedbackPackageId','id','kind','readAt','target','text']);
 assert.equal(page.items[0].kind,'like_refund');assert.equal(page.items[0].amount,2);assert.match(page.items[0].text,/14 napon/);assert.equal(page.items[0].readAt,null);
 assert.equal(t.m.getState().decisions.find(d=>d.id===t.decision.id).refundedAt,REFUND_DEADLINE);
 const again=t.reload();for(let i=0;i<3;i++){assert.equal(again.getState().credits,t.balance);assert.equal(refunds(again).length,1);}
 assert.equal(again.getState().ledger.filter(entry=>entry.type==='like_refund').length,1);
});

test('any opposite decision at or before the deadline blocks a refund, including pre-existing passes',()=>{
 for(const liked of [false,true])for(const createdAt of ['2026-10-31T12:00:00.000Z',REFUND_DEADLINE]){
  const t=refundFixture(),raw=JSON.parse(t.storage.getItem(STORAGE_KEY));
  raw.decisions.push({id:'opposite',actorKind:'search',actorId:t.item.pair.searchId,...t.item.pair,liked,charged:0,createdAt});
  t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));t.setClock('2026-11-20T12:00:00.000Z');
  const m=t.reload();assert.equal(m.getState().credits,t.balance-2);assert.equal(refunds(m).length,0);
 }
});

test('a reaction after fourteen days keeps the due refund and a later mutual match remains usable',()=>{
 const t=refundFixture(),raw=JSON.parse(t.storage.getItem(STORAGE_KEY));
 raw.decisions.push({id:'late',actorKind:'search',actorId:t.item.pair.searchId,...t.item.pair,liked:true,charged:0,createdAt:'2026-11-15T12:00:00.001Z'});
 raw.matches.push({id:'late-match',...t.item.pair,createdAt:'2026-11-15T12:00:00.001Z',unread:0,messages:[]});
 t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));t.setClock('2026-11-16T12:00:00.000Z');
 const m=t.reload();assert.equal(m.getState().credits,t.balance);assert.equal(refunds(m).length,1);assert.ok(m.matches().find(item=>item.id==='late-match').partner.email);
});
test('only an unanswered request not viewed by its exact deadline refunds, while late views retain the owed credit',()=>{
 for(const [seenAt,refunded]of [[null,true],['2026-11-15T11:59:59.999Z',false],[REFUND_DEADLINE,false],['2026-11-15T12:00:00.001Z',true]]){
  const t=refundFixture(),raw=JSON.parse(t.storage.getItem(STORAGE_KEY)),decision=raw.decisions.find(row=>row.id===t.decision.id);if(seenAt)decision.recipientSeenAt=seenAt;t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));t.setClock('2026-11-16T12:00:00.000Z');const m=t.reload();assert.equal(m.getState().credits,t.balance-(refunded?0:2));assert.equal(refunds(m).length,refunded?1:0);assert.equal(m.getState().decisions.find(row=>row.id===t.decision.id).refundedAt??null,refunded?'2026-11-16T12:00:00.000Z':null);
 }
 const t=refundFixture();t.setClock('2026-11-15T12:00:00.001Z');let raw=JSON.parse(t.storage.getItem(STORAGE_KEY));const target=raw.searches.find(row=>row.id===t.item.pair.searchId),sender=raw.userId;raw.userId=target.ownerId;raw.active={kind:'search',id:target.id};t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));const receiver=t.reload(),receipt=receiver.markIncomingLikesSeen('search',target.id,[t.decision.id]);assert.equal(receipt.items.length,1);assert.equal(receipt.activity.unseenIncomingLikeCount,0,'Viewing expired history does not create a new-request badge');raw=JSON.parse(t.storage.getItem(STORAGE_KEY));raw.userId=sender;raw.active={kind:'property',id:t.item.pair.propertyId};t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));const actor=t.reload();assert.equal(actor.getState().credits,t.balance);assert.equal(refunds(actor).length,1);assert.equal(actor.getState().decisions.find(row=>row.id===t.decision.id).refundedAt,'2026-11-15T12:00:00.001Z');
});
test('an expired request remains visible and a late public-detail reply can match without cancelling or repeating its refund',()=>{
 const t=refundFixture();t.setClock('2026-11-16T12:00:00.000Z');assert.equal(t.m.getState().credits,t.balance);assert.equal(refunds(t.m).length,1);let raw=JSON.parse(t.storage.getItem(STORAGE_KEY));const sender=raw.userId,target=raw.searches.find(row=>row.id===t.item.pair.searchId);raw.userId=target.ownerId;raw.active={kind:'search',id:target.id};t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));const recipient=t.reload(),incoming=recipient.incomingLikes().items.find(row=>row.incomingDecisionId===t.decision.id);assert.ok(incoming?.isExpired);assert.equal(incoming.expiresAt,REFUND_DEADLINE);const context=recipient.getListingContext('property',incoming.publicListingKey);assert.equal(context.canDecide,true);assert.equal(context.item.isExpired,true);const result=recipient.decide(context.item,true,{listingKey:incoming.publicListingKey});assert.equal(result.matchCreated,true);const balance=result.credits,saved=t.storage.getItem(STORAGE_KEY);assert.throws(()=>recipient.decide(context.item,true,{listingKey:incoming.publicListingKey}),/már döntöttél/);assert.equal(recipient.getState().credits,balance);assert.equal(t.storage.getItem(STORAGE_KEY),saved);raw=JSON.parse(t.storage.getItem(STORAGE_KEY));raw.userId=sender;raw.active={kind:'property',id:t.item.pair.propertyId};t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));const reloaded=t.reload();assert.equal(refunds(reloaded).length,1);assert.equal(reloaded.getState().credits,t.balance);assert.ok(reloaded.matches().some(row=>row.id===result.matchId));assert.equal(reloaded.getState().ledger.filter(row=>row.type==='like_refund'&&row.refundedDecisionId===t.decision.id).length,1);
});
test('one recipient warning is created in the final twenty-four hours for seen or unseen pending requests with typed private targets',()=>{
 for(const seen of [false,true]){
  const t=refundFixture(),raw=JSON.parse(t.storage.getItem(STORAGE_KEY)),decision=raw.decisions.find(row=>row.id===t.decision.id);decision.charged=0;if(seen)decision.recipientSeenAt='2026-11-14T10:00:00.000Z';t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));t.setClock('2026-11-14T11:59:59.999Z');let m=t.reload();m.getState();assert.ok(!JSON.parse(t.storage.getItem(STORAGE_KEY)).notifications.some(row=>row.kind==='incoming_expiring'));
  t.setClock('2026-11-14T12:00:00.000Z');m=t.reload();const before=m.getState(),saved=JSON.parse(t.storage.getItem(STORAGE_KEY)),warnings=saved.notifications.filter(row=>row.kind==='incoming_expiring'&&row.decisionId===decision.id);assert.equal(warnings.length,1);const warning=warnings[0],target=raw.searches.find(row=>row.id===decision.searchId);assert.equal(warning.userId,target.ownerId);assert.equal(warning.eventKey,'incoming_expiring:'+decision.id);assert.deepEqual(warning.target,{page:'incoming',entityKind:'search',entityId:target.id,propertyId:decision.propertyId,searchRequestId:target.id,matchId:null});assert.match(warning.text,/24 órán belül lejár/);assert.equal(m.getState().credits,before.credits);assert.equal(refunds(m).length,0);m=t.reload();m.getState();m.notifications();assert.equal(JSON.parse(t.storage.getItem(STORAGE_KEY)).notifications.filter(row=>row.eventKey===warning.eventKey).length,1);
  saved.userId=target.ownerId;saved.active={kind:'search',id:target.id};t.storage.setItem(STORAGE_KEY,JSON.stringify(saved));const receiver=t.reload(),notice=receiver.notifications().items.find(row=>row.kind==='incoming_expiring'),context=receiver.getNotificationContext(notice.id);assert.equal(context.available,true);assert.equal(context.item.incomingDecisionId,decision.id);assert.equal(context.item.isExpired,false);assert.doesNotMatch(JSON.stringify(context.item),/email|phone|recipientSeenAt/);
 }
 for(const variant of ['expired','answered','archived','broker']){const t=refundFixture(),raw=JSON.parse(t.storage.getItem(STORAGE_KEY)),decision=raw.decisions.find(row=>row.id===t.decision.id),property=raw.properties.find(row=>row.id===decision.propertyId),search=raw.searches.find(row=>row.id===decision.searchId);if(variant==='answered')raw.decisions.push({id:'answer',actorKind:'search',actorId:search.id,propertyId:property.id,searchId:search.id,liked:false,createdAt:'2026-11-14T10:00:00.000Z'});if(variant==='archived')search.archived=true;if(variant==='broker')for(const owner of [property.ownerId,search.ownerId])raw.users.find(row=>row.id===owner).accountType='agent';t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));t.setClock(variant==='expired'?REFUND_DEADLINE:'2026-11-14T12:00:00.000Z');t.reload().getState();assert.equal(JSON.parse(t.storage.getItem(STORAGE_KEY)).notifications.some(row=>row.kind==='incoming_expiring'&&row.decisionId===decision.id),false,variant);}
});

test('agent search refunds the charged one credit; free, passed, foreign and legacy uncharged decisions never create money',()=>{
 const t=refundFixture({agent:true});t.setClock(REFUND_DEADLINE);
 assert.equal(t.m.getState().credits,t.balance);assert.equal(t.m.notifications().items[0].amount,1);
 const storage=store();let clock=REFUND_START;const m=createModel(storage,()=>clock);m.decide(m.feed().find(item=>!item.likedYou),true);
 m.activate('property','own-p1');m.decide(m.feed()[0],false);clock='2026-12-01T12:00:00.000Z';
 assert.equal(m.getState().credits,24);assert.equal(refunds(m).length,0,'Free, pass and foreign seeded likes do not refund');
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.decisions.push({id:'legacy-uncharged',actorKind:'property',actorId:'own-p1',propertyId:'own-p1',searchId:'s3',liked:true,createdAt:REFUND_START});storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 assert.equal(createModel(storage,()=>clock).getState().credits,24);
});

test('notification reads are owner-scoped and idempotent, with bounded pagination and stable saved timestamps',()=>{
 const t=refundFixture();t.setClock(REFUND_DEADLINE);const item=t.m.notifications().items[0];
 const unread=t.m.notifications().unreadCount;assert.ok(unread>1);assert.equal(t.m.getState().unreadNotificationCount,unread);const marked=t.m.markNotificationRead(item.id);assert.equal(marked.readAt,REFUND_DEADLINE);
 t.setClock('2026-11-16T12:00:00.000Z');assert.deepEqual(t.m.markNotificationRead(item.id),marked);assert.equal(t.m.getState().unreadNotificationCount,unread-1);
 assert.equal(t.reload().notifications().unreadCount,unread-1);assert.equal(t.m.notifications({offset:t.m.notifications().total,limit:1}).items.length,0);
 for(const options of [{offset:-1},{limit:101}])assert.throws(()=>t.m.notifications(options),/lapozási/);
 assert.throws(()=>t.m.markNotificationRead('missing'),/nem található/);
 const raw=JSON.parse(t.storage.getItem(STORAGE_KEY));raw.notifications.push({...item,id:'foreign-notification',userId:'u1'});t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const again=t.reload();assert.equal(refunds(again).length,1);assert.throws(()=>again.markNotificationRead('foreign-notification'),/nem található/);
});

test('notification menu visits persist an owner-scoped monotonic boundary without changing individual read state',()=>{
 const t=activityFixture(raw=>{raw.notifications=[
  {id:'new-unread',userId:'me',kind:'credit_added',text:'Első',amount:1,createdAt:'2026-11-19T09:00:00.000Z',readAt:null},
  {id:'already-read',userId:'me',kind:'credit_added',text:'Második',amount:1,createdAt:'2026-11-19T09:30:00.000Z',readAt:'2026-11-19T09:45:00.000Z'},
  {id:'other-owner',userId:'u1',kind:'credit_added',text:'Más fiók',amount:1,createdAt:'2026-11-19T09:00:00.000Z',readAt:null}
 ];});
 const page=t.model.notifications(),saved=t.storage.getItem(STORAGE_KEY);assert.equal(page.newCount,2);assert.equal(page.unreadCount,1);assert.equal(t.model.getState().newNotificationCount,2);
 assert.equal(t.model.notifications().visitThrough,'2026-11-19T10:00:00.000Z');assert.equal(t.storage.getItem(STORAGE_KEY),saved,'Page reads do not record a visit');
 t.model.markNotificationRead('new-unread');assert.equal(t.model.getState().unreadNotificationCount,0);assert.equal(t.model.getState().newNotificationCount,2,'Reading an individual row does not clear new events');
 t.at('2026-11-19T10:01:00.000Z');t.model.buyDemoCredits(10);
 const receipt=t.model.markNotificationsVisited({through:page.visitThrough});assert.deepEqual(receipt,{newCount:1,visitedAt:page.visitThrough});assert.equal(t.reload().getState().newNotificationCount,1,'Events after the rendered page boundary stay new');
 assert.equal(t.reload().notifications().unreadCount,1,'Menu visits do not mark rows read');
 t.at('2026-11-19T10:02:00.000Z');const second=t.model.markNotificationsVisited({through:t.model.notifications().visitThrough});assert.equal(second.newCount,0);
 assert.deepEqual(t.model.markNotificationsVisited({through:page.visitThrough}),second,'A late earlier visit cannot roll back the persisted boundary');
 t.at('2026-11-19T10:03:00.000Z');assert.equal(t.model.markNotificationsVisited({through:'2099-01-01T00:00:00Z'}).visitedAt,'2026-11-19T10:03:00.000Z');
 for(const through of [null,'',1,'invalid'])assert.throws(()=>t.model.markNotificationsVisited({through}),/értesítési időpont/);
 t.edit(raw=>{raw.userId='u1';raw.active={kind:'search',id:null};});const other=t.reload();assert.equal(other.getState().newNotificationCount,1);assert.equal(other.getState().user.notificationLastVisitAt,undefined,'The first owner visit does not affect another account');
});

test('a stale demo tab cannot roll back another tab notification visit boundary',()=>{
 const t=activityFixture(),earlier=t.reload(),later=t.reload();t.at('2026-11-19T12:00:00.000Z');
 const latest=later.markNotificationsVisited({through:'2026-11-19T12:00:00.000Z'});
 assert.deepEqual(earlier.markNotificationsVisited({through:'2026-11-19T11:00:00.000Z'}),latest);assert.equal(t.reload().getState().notificationLastVisitAt,latest.visitedAt);
});

test('refund storage failure commits neither balance, decision marker, ledger nor notification',()=>{
 const t=refundFixture();t.setClock(REFUND_DEADLINE);const before=t.storage.getItem(STORAGE_KEY);
 const m=createModel({getItem:key=>t.storage.getItem(key),setItem:()=>{throw new Error('quota');}},()=>REFUND_DEADLINE);
 assert.throws(()=>m.getState(),/tárhely/);assert.equal(t.storage.getItem(STORAGE_KEY),before);
 assert.equal(t.reload().getState().credits,t.balance);assert.equal(refunds(t.reload()).length,1);
});

test('no-longer-current reports apply to both account types and keep existing contextual deduplication',()=>{
 const storage=store(),m=createModel(storage,()=>REFUND_START);
 for(const id of ['p1','p2']){
  const receipt=m.reportAccount('property',id,'no_longer_current');assert.equal(receipt.alreadyReported,false);assert.equal(m.reportAccount('property',id,'no_longer_current').id,receipt.id);
 }
 assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).reports.every(report=>report.reason==='no_longer_current'&&report.createdAt===REFUND_START),true);
 assert.equal(m.getState().reportedEntities.length,2);
});

test('legacy paid decisions with no valid recorded timestamp cannot produce a synthetic refund',()=>{
 for(const createdAt of [null,'',undefined,'invalid']){
  const t=refundFixture(),raw=JSON.parse(t.storage.getItem(STORAGE_KEY));raw.decisions.find(item=>item.id===t.decision.id).createdAt=createdAt;t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));t.setClock(REFUND_DEADLINE);
  const m=t.reload();assert.equal(m.getState().credits,t.balance-2);assert.equal(refunds(m).length,0);
 }
});

function activityFixture(edit=()=>{}) {
 const storage=store();let at='2026-11-19T10:00:00.000Z';
 const initial=createModel(storage,()=>at);initial.activate('search','own-s1');
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.decisions=[];raw.matches=[];raw.ledger=[];raw.notifications=[];
 edit(raw);storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 return {storage,model:createModel(storage,()=>at),reload:()=>createModel(storage,()=>at),at:value=>{at=value;},
  edit:change=>{const value=JSON.parse(storage.getItem(STORAGE_KEY));change(value);storage.setItem(STORAGE_KEY,JSON.stringify(value));}};
}

test('account activity includes inactive owned profiles and resolves exact incoming cards outside the first page',()=>{
 const t=activityFixture(raw=>{
  raw.decisions=[{id:'older-like',actorKind:'search',actorId:'s1',propertyId:'own-p1',searchId:'s1',liked:true,createdAt:'2026-11-18T10:00:00.000Z'},
   {id:'newer-like',actorKind:'property',actorId:'p1',propertyId:'p1',searchId:'own-s1',liked:true,createdAt:'2026-11-19T10:00:00.000Z'}];
 });
 const saved=t.storage.getItem(STORAGE_KEY),page=t.model.notifications({limit:1});assert.equal(page.total,2);assert.equal(page.hasMore,true);
 const old=t.model.notifications({offset:1,limit:1}).items[0];assert.equal(old.target.entityId,'own-p1');assert.equal(old.kind,'incoming_like');
 const before=t.model.getState(),context=t.model.getNotificationContext(old.id);
 assert.equal(context.available,true);assert.equal(context.canActivate,true);assert.equal(context.item.id,'s1');assert.equal(context.item.kind,'search');
 assert.deepEqual(context.item.pair,{propertyId:'own-p1',searchId:'s1'});assert.equal(context.item.myDecision,null);
 assert.deepEqual(t.model.getState(),before);assert.equal(t.storage.getItem(STORAGE_KEY),saved,'Reading exact context cannot activate, mark read or write storage');
 assert.doesNotMatch(JSON.stringify({page,context}),/anna@example|peter@example|phone|addressDetails|eventKey|userId|latitude|longitude/);
 const property=t.model.getNotificationContext(page.items[0].id).item;assert.equal(property.address,'');assert.equal('addressDetails' in property,false);
 assert.equal(t.model.getState().unreadNotificationCount,2);t.model.activate(context.target.entityKind,context.target.entityId);assert.equal(t.model.incomingLikes().items[0].id,'s1');
});

test('live likes, mutual matches and messages notify the correct owners once across inactive-profile switches and reloads',()=>{
 const t=activityFixture(),first=t.model.feed().find(item=>item.id==='p1');
 assert.equal(t.model.decide(first,true).match,null);assert.equal(t.model.notifications().total,0);
 t.edit(raw=>{raw.userId='u1';raw.active={kind:'property',id:'p1'};});
 const seller=t.reload();assert.equal(seller.notifications().items.filter(item=>item.kind==='incoming_like').length,1);
 const result=seller.decide(seller.feed().find(item=>item.id==='own-s1'),true);assert.ok(result.match);seller.sendMessage(result.match.id,'Szia!');
 assert.equal(seller.notifications().items.filter(item=>item.kind==='match_created').length,1);assert.equal(seller.notifications().items.filter(item=>item.kind==='message_received').length,0);
 t.edit(raw=>{raw.userId='me';raw.active={kind:'search',id:'own-s2'};});
 const buyer=t.reload(),items=buyer.notifications().items;
 assert.deepEqual(items.map(item=>item.kind).sort(),['incoming_like','match_created','message_received']);assert.ok(items.every(item=>item.target.entityId==='own-s1'));
 const context=buyer.getNotificationContext(items.find(item=>item.kind==='incoming_like').id);assert.equal(context.item.myDecision,'liked');assert.equal(context.item.matchId,result.match.id);
 const unread=buyer.notifications().unreadCount,marked=buyer.markNotificationRead(items[0].id);assert.equal(marked.unreadCount,unread-1);
 t.at('2026-11-19T11:00:00.000Z');assert.deepEqual(buyer.markNotificationRead(items[0].id),marked);assert.equal(t.reload().notifications().unreadCount,unread-1);
 assert.deepEqual(t.reload().notifications().items.map(item=>item.id),buyer.notifications().items.map(item=>item.id));
 assert.throws(()=>buyer.markNotificationRead('missing'),/nem található/);assert.throws(()=>buyer.getNotificationContext('missing'),/nem található/);
 const ownNotice=items[0].id;t.edit(raw=>{raw.userId='u3';raw.active=null;});const other=t.reload();assert.throws(()=>other.getNotificationContext(ownNotice),/nem található/);assert.throws(()=>other.markNotificationRead(ownNotice),/nem található/);
});

test('deleted profile targets retain notification history, disable incoming actions and still open established conversations',()=>{
 const t=activityFixture(raw=>{
  raw.decisions=[{id:'buyer',actorKind:'search',actorId:'own-s1',propertyId:'p1',searchId:'own-s1',liked:true,createdAt:REFUND_START},
   {id:'seller',actorKind:'property',actorId:'p1',propertyId:'p1',searchId:'own-s1',liked:true,createdAt:REFUND_START}];
  raw.matches=[{id:'conversation',propertyId:'p1',searchId:'own-s1',createdAt:REFUND_START,messages:[{id:'received-message',senderId:'u1',text:'Szia!',createdAt:REFUND_START}],unread:1}];
 });
 const before=t.model.notifications().items;t.model.deleteEntity('search','own-s1');
 assert.equal(t.model.notifications().total,before.length);
 for(const item of before){const context=t.model.getNotificationContext(item.id);assert.equal(context.canActivate,false);assert.equal(context.available,item.kind!=='incoming_like');assert.equal(context.item,null);}
 assert.ok(t.model.matches().find(item=>item.id==='conversation').partner.email,'Contacts remain reachable only through the validated mutual-match route');
});

test('accepted anonymous feedback and completed packages notify sellers but declining never counts as feedback',()=>{
 const t=activityFixture(raw=>{
  raw.userId='u1';raw.active={kind:'search',id:'s1'};
  raw.feedbackPackages=[{id:'package',ownerId:'me',propertyId:'own-p1',size:10,receivedCount:8,createdAt:'2026-11-18T10:00:00.000Z',expiresAt:'2026-12-02T10:00:00.000Z',refundedAt:null}];
  raw.feedbackInvitations=['accepted-a','declined','accepted-b'].map(id=>({id,packageId:'package',propertyId:'own-p1',buyerId:'u1',createdAt:'2026-11-19T10:00:00.000Z',expiresAt:'2026-11-19T10:15:00.000Z',answeredAt:null,reason:null}));
 });
 assert.equal(t.model.answerFeedback('accepted-a','layout').accepted,true);assert.equal(t.model.answerFeedback('declined','decline').accepted,false);assert.equal(t.model.answerFeedback('accepted-b','lighting').accepted,true);
 assert.equal(t.model.notifications().total,0);t.edit(raw=>{raw.userId='me';raw.active={kind:'search',id:'own-s2'};});
 const seller=t.reload(),page=seller.notifications();assert.equal(page.items.filter(item=>item.kind==='feedback_received').length,2);assert.equal(page.items.filter(item=>item.kind==='feedback_completed').length,1);assert.equal(page.total,3);
 assert.doesNotMatch(JSON.stringify(page),/layout|lighting|decline|buyerId|peter@example/);
 for(const item of page.items){const context=seller.getNotificationContext(item.id);assert.equal(context.available,true);assert.equal(context.target.page,'insights');assert.equal(context.target.entityId,'own-p1');assert.equal(context.item,null);}
 seller.markNotificationRead(page.items[0].id);assert.equal(t.reload().notifications().total,3);assert.equal(t.reload().notifications().unreadCount,2);
 seller.deleteEntity('property','own-p1');assert.ok(seller.notifications().items.every(item=>!seller.getNotificationContext(item.id).available));
});

test('positive credits and expired feedback packages have separate durable receipts without duplicating refunds',()=>{
 const t=activityFixture(raw=>{
  raw.feedbackPackages=[{id:'expired-package',ownerId:'me',propertyId:'own-p1',size:10,receivedCount:8,createdAt:'2026-11-05T10:00:00.000Z',expiresAt:'2026-11-19T10:00:00.000Z',refundedAt:null}];
 });
 const balance=t.model.getState().credits;assert.equal(balance,26);
 const refunded=t.model.notifications().items;assert.deepEqual(refunded.map(item=>item.kind).sort(),['feedback_expired','feedback_refund']);
 t.model.buyDemoCredits(10);const page=t.model.notifications();assert.equal(page.items.filter(item=>item.kind==='credit_added').length,1);assert.equal(page.items.find(item=>item.kind==='credit_added').amount,10);
 assert.equal(t.reload().notifications().total,3);assert.equal(t.reload().getState().credits,balance+10);assert.equal(t.reload().getState().ledger.filter(item=>item.type==='feedback_refund').length,1);
 const refund=page.items.find(item=>item.kind==='feedback_refund');t.model.deleteEntity('property','own-p1');assert.equal(t.model.getNotificationContext(refund.id).available,true);assert.equal(t.model.getNotificationContext(refund.id).target.page,'credits');
});

const publicFingerprint=items=>items.map(({key,sourceKey,...item})=>JSON.stringify(item)).sort();
test('public demo previews cover different budgets, sizes, room counts and districts without touching saved profiles',()=>{
 const storage=store(),m=createModel(storage,()=>REFUND_START);m.activate('property','own-p1');const before=JSON.stringify(m.getState()),saved=storage.getItem(STORAGE_KEY);
 const preview=demoLanding(null,()=>0);assert.equal(preview.searches.length,16);assert.equal(preview.properties.length,16);
 for(const items of [preview.searches,preview.properties])assert.equal(new Set(items.map(item=>item.type)).size,3,'Apartments, houses and land should be represented');
 assert.ok(Math.min(...preview.properties.map(item=>item.price))<=50);assert.ok(Math.max(...preview.properties.map(item=>item.price))>=120);
 assert.ok(Math.min(...preview.properties.map(item=>item.area))<=40);assert.ok(Math.max(...preview.properties.map(item=>item.area))>=100);
 assert.ok(new Set(preview.properties.map(item=>item.rooms)).size>=3);assert.ok(new Set(preview.properties.map(item=>item.location)).size>=3);
 assert.ok(preview.searches.some(item=>item.maxPrice!=null&&item.maxPrice<=55));assert.ok(preview.searches.some(item=>item.maxPrice==null||item.maxPrice>=150));
 assert.equal(JSON.stringify(m.getState()),before);assert.equal(storage.getItem(STORAGE_KEY),saved);
});
test('public demo refresh changes selected membership with deterministic randomness while keeping the response private',()=>{
 const region={id:'HU110',label:'Budapest'};let previous;
 for(let i=0;i<6;i++){
  const preview=demoLanding(region,()=>0);assert.equal(preview.searches.length,16);assert.equal(preview.properties.length,16);
  const current={searches:publicFingerprint(preview.searches),properties:publicFingerprint(preview.properties)};
  if(previous){assert.notDeepEqual(current.searches,previous.searches);assert.notDeepEqual(current.properties,previous.properties);}
  for(const item of [...preview.searches,...preview.properties])for(const key of ['id','ownerId','userId','description','address','images','email','phone'])assert.equal(Object.hasOwn(item,key),false);
  assert.doesNotMatch(JSON.stringify(preview),/@|Pozsonyi|public-search|public-property/);previous=current;
 }
 const empty=demoLanding({id:'HU321',label:'Hajdú-Bihar'},()=>0);assert.deepEqual(empty.searches,[]);assert.deepEqual(empty.properties,[]);
});

function rankedFixture({seller=false, manyExact=0}={}) {
 const storage=store(),clock=()=> '2026-11-10T12:00:00.000Z';
 createModel(storage,clock).buyDemoCredits(1);
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 const property=(id,extras={})=>({id,ownerId:'u1',title:id,locationId:'city:Debrecen',city:'Debrecen',district:'',type:'Lakás',
  price:80,area:60,rooms:3,wholeRooms:3,halfRooms:0,condition:'Jó',building:'Tégla',floor:2,balcony:false,elevator:false,
  heatingType:'Gázkazán',address:'Privát utca 99',images:[],archived:false,createdAt:clock(),...extras});
 const search=(id,extras={})=>({id,ownerId:'me',title:id,locationIds:['city:Debrecen'],city:'Debrecen',type:'Lakás',
  minPrice:null,maxPrice:100,minArea:60,maxArea:null,minRooms:3,maxRooms:null,conditions:[],buildings:[],floors:[],
  constructionAges:[],views:[],heatingTypes:[],ceilingHeight:'',balcony:false,elevator:false,archived:false,createdAt:clock(),...extras});
 raw.decisions=[];raw.matches=[];raw.reports=[];raw.notifications=[];
 raw.searches=[search('own-query')];
 raw.properties=[property('exact-liked',{price:95}),property('exact-value',{price:70,area:75}),
  property('near-small',{ownerId:'u3',price:110}),property('near-large',{ownerId:'u4',price:150}),
  property('wrong-place',{ownerId:'u3',locationId:'city:Szeged',city:'Szeged'}),
  property('wrong-type',{ownerId:'u3',type:'Ház',floor:null,lotArea:700}),property('archived',{archived:true}),
  property('own-home',{ownerId:'me'})];
 raw.active={kind:seller?'property':'search',id:seller?'own-home':'own-query'};
 const incoming=(id,propertyId,searchId,actorKind)=>({id,propertyId,searchId,actorKind,
  actorId:actorKind==='property'?propertyId:searchId,liked:true,charged:0,createdAt:clock()});
 if(seller){
  raw.searches=[search('own-query'),search('liked-broad',{ownerId:'u1',minArea:null,minRooms:null,maxPrice:200}),
   search('specific',{ownerId:'u3',minPrice:75,maxPrice:85,minArea:58,maxArea:62,minRooms:3,maxRooms:3,conditions:['Jó'],buildings:['Tégla'],floors:[2],heatingTypes:['Gázkazán']}),
   search('broad',{ownerId:'u4',maxPrice:200,minArea:null,minRooms:null}),
   search('liked-near',{ownerId:'u1',maxPrice:70}),search('closer-near',{ownerId:'u3',maxPrice:79}),
   search('wrong-place-query',{ownerId:'u3',locationIds:['city:Szeged'],city:'Szeged'}),
   search('wrong-type-query',{ownerId:'u3',type:'Ház'})];
  raw.decisions.push(incoming('liked-broad-first','own-home','liked-broad','search'),incoming('liked-near-first','own-home','liked-near','search'));
 }else{
  raw.decisions.push(incoming('liked-exact-first','exact-liked','own-query','property'),incoming('liked-near-first','near-large','own-query','property'));
  if(manyExact)raw.properties=[...Array.from({length:manyExact},(_,i)=>property(`many-${String(i).padStart(3,'0')}`)),property('near-small',{price:110})];
 }
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 return {m:createModel(storage,clock),storage,property,search};
}

test('demo discovery prepares nearby areas once and automatically continues partials with ordinary billing in both roles',async()=>{
 for(const seller of [false,true]){
  const fixture=rankedFixture({seller}),raw=JSON.parse(fixture.storage.getItem(STORAGE_KEY));
  if(seller){
   raw.properties=raw.properties.filter(property=>property.id==='own-home');
   raw.searches=raw.searches.filter(search=>search.id==='wrong-place-query');
  }else{
   raw.properties=raw.properties.filter(property=>property.id==='wrong-place');
   raw.searches=raw.searches.filter(search=>search.id==='own-query');
   raw.searches[0].locationIds=['city:Debrecen','city:Budapest'];
  }
  raw.decisions=[];
  for(const property of raw.properties)property.addressDetails={latitude:47.5,longitude:20.1};
  fixture.storage.setItem(STORAGE_KEY,JSON.stringify(raw));
  const calls=[],model=createModel(fixture.storage,()=> '2026-11-10T12:00:00.000Z',{
   geographyLoader:async ids=>{
    calls.push([...ids]);
    return {geometries:new Map(ids.map(id=>[id,{id}])),distance:(_point,geometry)=>geometry.id==='city:Budapest'?100:5};
   }
  });
  assert.deepEqual(model.feed({includeApproximate:true}),[],'Missing geometry cannot silently invent nearby matches');
  assert.equal(await model.prepareRecommendations(),true);
  assert.equal(calls.length,1);assert.equal(await model.prepareRecommendations(),true);assert.equal(calls.length,1);
  assert.equal(model.recommendations().requiresApproximateConsent,false);assert.equal(model.recommendations().stage,'approximate');
  const card=model.feed({includeApproximate:true})[0];
  assert.ok(card);assert.equal(card.isExact,false);assert.equal(card.score,74,'The closest of all selected areas determines the location loss');
  assert.equal(card.matchDetails.find(detail=>detail.key==='location').matches,false);
  const before=model.getState().credits;
  assert.equal(model.getState().decisions.length,0,'Reading automatic partials does not write decisions');
  const decision=model.decide(card,true);
  assert.equal(decision.charged,seller?2:0);assert.equal(model.getState().credits,before-(seller?2:0));
  assert.deepEqual(model.feed({includeApproximate:true}),[]);
 }
});

test('exact buyer recommendations are all 100 percent and exhaust before automatic partial recommendations',()=>{
 const {m,storage}=rankedFixture();
 const exact=m.recommendations({includeApproximate:true});
 assert.deepEqual(exact.items.map(item=>item.id),['exact-liked','exact-value']);
 assert.equal(exact.stage,'exact');assert.equal(exact.hasApproximate,false);assert.equal(exact.requiresApproximateConsent,false);
 assert.ok(exact.items.every(item=>item.isExact&&item.score===100&&item.address===''));
 const nearPair={pair:{propertyId:'near-small',searchId:'own-query'}},before=storage.getItem(STORAGE_KEY);
 assert.throws(()=>m.decide(nearPair,true,{allowApproximate:true}),/tökéletes egyezéseket/);
 assert.equal(storage.getItem(STORAGE_KEY),before,'An early partial decision must not change credits or decisions');
 for(const item of exact.items)m.decide(item,false);
 const pending=m.recommendations();
 assert.deepEqual(pending.items.map(item=>item.id),['near-small','near-large']);assert.equal(pending.stage,'approximate');assert.equal(pending.requiresApproximateConsent,false);
 assert.deepEqual(m.feed(),pending.items);assert.equal(m.getState().credits,25);
 const partial=m.recommendations({includeApproximate:true});
 assert.equal(partial.stage,'approximate');assert.equal(partial.requiresApproximateConsent,false);
 assert.deepEqual(partial.items.map(item=>item.id),['near-small','near-large'],'Buyer percentage precedes the liked-you tie breaker');
 assert.ok(partial.items.every(item=>!item.isExact&&item.score<100));
 assert.deepEqual(partial,pending,'The former opt-in flag does not change automatic continuation');
 m.decide(partial.items[0],false);
 const result=m.decide(m.feed()[0],true);
 assert.equal(result.charged,0);assert.ok(result.match);assert.ok(result.match.partner.phone);
});

test('discovery relevance floor retains rounded20 and excludes19 and zero in both roles without a phantom partial stage',()=>{
 for(const seller of [false,true]){
  const {storage,property,search}=rankedFixture({seller}),raw=JSON.parse(storage.getItem(STORAGE_KEY));
  const criteria={maxPrice:null,minArea:null,maxArea:50,minRooms:null};
  raw.decisions=[];
  if(seller){
   raw.properties=[property('own-home',{ownerId:'me',area:250})];
   raw.searches=[search('threshold20',{ownerId:'u1',...criteria}),search('threshold19',{ownerId:'u3',...criteria,maxArea:48}),search('threshold0',{ownerId:'u4',...criteria,maxArea:1})];
   raw.decisions.push({id:'low-score-incoming',propertyId:'own-home',searchId:'threshold19',actorKind:'search',actorId:'threshold19',liked:true,createdAt:'2026-11-10T11:00:00Z'});
  }else{
   raw.searches=[search('own-query',criteria)];
   raw.properties=[property('threshold20',{area:250}),property('threshold19',{ownerId:'u3',area:260}),property('threshold0',{ownerId:'u4',area:10000})];
   raw.decisions.push({id:'low-score-incoming',propertyId:'threshold19',searchId:'own-query',actorKind:'property',actorId:'threshold19',liked:true,createdAt:'2026-11-10T11:00:00Z'});
  }
  storage.setItem(STORAGE_KEY,JSON.stringify(raw));
  const model=createModel(storage,()=> '2026-11-10T12:00:00.000Z');
  assert.equal(model.recommendations().requiresApproximateConsent,false);
  const partial=model.recommendations({includeApproximate:true});
  assert.deepEqual(partial.items.map(item=>[item.id,item.score]),[['threshold20',20]],'An incoming interest must not rescue a discovery result below20');
  model.decide(partial.items[0],false);
  for(const options of [{},{includeApproximate:true}]){
   const empty=model.recommendations(options);assert.deepEqual(empty.items,[]);assert.equal(empty.hasApproximate,false);assert.equal(empty.requiresApproximateConsent,false);assert.equal(empty.stage,'empty');
  }
 }
});

test('buyer ties prioritize incoming likes and then the stronger price-to-living-area value',()=>{
 const {m,storage}=rankedFixture();
 const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 raw.decisions=[];raw.properties=raw.properties.filter(item=>item.id.startsWith('exact-'));
 raw.properties.push({...raw.properties[0],id:'exact-poor',price:100,area:60});
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const model=createModel(storage,()=> '2026-11-10T12:00:00.000Z'),items=model.feed();
 assert.deepEqual(items.map(item=>item.id),['exact-value','exact-liked','exact-poor']);
 assert.ok(items.every(item=>item.score===100));assert.ok(items[0].valueForMoney>items[1].valueForMoney);
 assert.ok(items.every(item=>Number.isInteger(item.searchSpecificity)));
});

test('seller recommendations prioritize incoming likes and then exact search specialization',()=>{
 const {m}=rankedFixture({seller:true}),page=m.recommendations({includeApproximate:true});
 assert.deepEqual(page.items.map(item=>item.id),['liked-broad','specific','broad']);
 assert.ok(page.items.every(item=>item.score===100));assert.ok(page.items[1].searchSpecificity>page.items[2].searchSpecificity);
 for(const item of page.items)m.decide(item,false);
 assert.equal(m.recommendations().requiresApproximateConsent,false);
 const partial=m.feed();
 assert.deepEqual(partial.map(item=>item.id),['liked-near','closer-near']);
 assert.ok(partial[0].score<partial[1].score,'Seller incoming likes precede percentage across partial matches');
 assert.deepEqual(m.feed({includeApproximate:true}),partial);
 const result=m.decide(partial[0],true);assert.equal(result.charged,2);assert.ok(result.match);
});

test('hard location and type exclusions cannot be bypassed by approximate consent on either discovery side',()=>{
 for(const seller of [false,true]){
  const {m,storage}=rankedFixture({seller}),before=storage.getItem(STORAGE_KEY);
  const pairs=seller?[{propertyId:'own-home',searchId:'wrong-place-query'},{propertyId:'own-home',searchId:'wrong-type-query'}]
   :[{propertyId:'wrong-place',searchId:'own-query'},{propertyId:'wrong-type',searchId:'own-query'},{propertyId:'own-home',searchId:'own-query'}];
  for(const pair of pairs)for(const liked of [false,true])assert.throws(()=>m.decide({pair},liked,{allowApproximate:true}),/nem érhető/);
  assert.equal(storage.getItem(STORAGE_KEY),before);
  assert.ok(m.feed({includeApproximate:true}).every(item=>!item.id.startsWith('wrong-')));
 }
});

test('all exact pages remain ahead of automatic partial matches across a normal reload',()=>{
 const {m,storage}=rankedFixture({manyExact:51});
 assert.equal(m.feed({includeApproximate:true}).length,50);
 for(let count=0;count<50;count++)m.decide(m.feed()[0],false);
 assert.equal(m.feed({includeApproximate:true}).length,1);assert.equal(m.feed()[0].score,100);
 m.decide(m.feed()[0],false);
 assert.equal(m.recommendations().requiresApproximateConsent,false);assert.equal(m.feed()[0].id,'near-small');
 const reloaded=createModel(storage,()=> '2026-11-10T12:00:00.000Z');
 assert.deepEqual(reloaded.feed(),m.feed());assert.equal(reloaded.recommendations().requiresApproximateConsent,false);assert.equal(reloaded.recommendations().stage,'approximate');
});

test('search specialization is derived for own entities and cannot be forged or persisted by form payloads',()=>{
 const {m,storage,search}=rankedFixture();
 const own=m.getState().searches.find(item=>item.id==='own-query');assert.ok(Number.isInteger(own.searchSpecificity));
 const saved=m.saveEntity('search',{...search('unused'),title:'Tágabb új keresés',maxPrice:null,minArea:null,minRooms:null,searchSpecificity:100});
 assert.ok(saved.searchSpecificity<own.searchSpecificity);
 const stored=JSON.parse(storage.getItem(STORAGE_KEY)).searches.find(item=>item.id===saved.id);
 assert.equal(Object.hasOwn(stored,'searchSpecificity'),false);
 assert.equal(createModel(storage).getState().searches.find(item=>item.id===saved.id).searchSpecificity,saved.searchSpecificity);
});

test('public first names derive from owners and forged listing fields cannot override them',()=>{
 const storage=store(),m=createModel(storage);m.buyDemoCredits(1);const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 raw.properties.find(item=>item.id==='p1').ownerFirstName='FORGED';storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const reloaded=createModel(storage),card=reloaded.feed().find(item=>item.id==='p1');
 assert.equal(card.ownerFirstName,'Péter');assert.equal('phone' in card,false);assert.equal('email' in card,false);
 const saved=reloaded.saveEntity('search',{...reloaded.getState().searches[0],id:undefined,title:'Új saját keresés',ownerFirstName:'FORGED'});
 assert.equal(saved.ownerFirstName,'Anna');assert.equal(Object.hasOwn(JSON.parse(storage.getItem(STORAGE_KEY)).searches.find(item=>item.id===saved.id),'ownerFirstName'),false);
 const preview=demoLanding(null,()=>0);
 for(const item of [...preview.searches,...preview.properties]){
  assert.ok(item.title.length>8);assert.ok(item.ownerFirstName);assert.doesNotMatch(item.ownerFirstName,/\s|@|\d/);
  assert.doesNotMatch(item.title,/^(?:Lakást|Házat) keres$|^Eladó (?:lakás|ház)$/);
 }
});

test('partial demo cards and incoming likes contain fulfilled and unfulfilled concrete search criteria',()=>{
 const {m}=rankedFixture();for(const item of [...m.feed()])m.decide(item,false);
 const card=m.feed({includeApproximate:true})[0];
 assert.equal(card.isExact,false);assert.ok(card.matchDetails.some(item=>item.matches));assert.ok(card.matchDetails.some(item=>!item.matches));
 assert.ok(card.matchDetails.every(item=>item.expected&&item.actual));
 assert.ok(card.matchDetails.some(item=>item.key==='price'&&item.expected.includes('M Ft')));
});


test('fictional landing source identities survive reordered national and regional selections without exposing demo IDs',()=>{
 const known=new Map();let repeated=0;
 for(let iteration=0;iteration<12;iteration++){
  const page=demoLanding(iteration%2?{id:'HU110',label:'Budapest'}:null,()=>iteration%3/3);
  for(const [kind,items] of [['search',page.searches],['property',page.properties]]){
   assert.equal(new Set(items.map(item=>item.sourceKey)).size,items.length);
   for(const {key,sourceKey,...visible} of items){
    assert.match(sourceKey,new RegExp('^'+kind+'-[a-f0-9]{64}$'));
    const fingerprint=kind+':'+JSON.stringify(visible);
    if(known.has(fingerprint)){assert.equal(sourceKey,known.get(fingerprint));repeated++;}
    else known.set(fingerprint,sourceKey);
    assert.doesNotMatch(sourceKey,/own-|matched-|public-search|public-property/);
   }
  }
 }
 assert.ok(repeated>20,'Revisited examples must retain identity when their teaser positions change');
});

test('new building and garden fields persist across demo reload and clear only when inapplicable',()=>{
 const storage=store(),m=createModel(storage);
 const p=m.saveEntity('property',{...exactAddress,title:'Emeleti kerti lakás',locationId:'city:Debrecen',type:'Lakás',price:60,area:60,rooms:3,floor:'2',buildingFloors:'4',privateGarden:false,sharedGarden:true,airConditioning:true});
 const q=m.saveEntity('search',{title:'Kerti lakás keresése',locationIds:['city:Debrecen'],type:'Lakás',excludeTopFloor:true,excludeGroundFloorAndBelow:true,airConditioning:true,privateGarden:true,sharedGarden:false});
 let again=createModel(storage),state=again.getState();
 const saved=state.properties.find(x=>x.id===p.id),search=state.searches.find(x=>x.id===q.id);
 assert.deepEqual([saved.floor,saved.buildingFloors,saved.privateGarden,saved.sharedGarden,saved.airConditioning],[2,4,false,undefined,true]);
 assert.deepEqual([search.excludeTopFloor,search.excludeGroundFloorAndBelow,search.airConditioning,search.privateGarden,search.sharedGarden],[true,true,true,true,undefined]);
 const before=again.getState();assert.throws(()=>again.saveEntity('property',{...exactAddress,...saved,buildingFloors:1},p.id),/magasabb/);assert.deepEqual(again.getState(),before);
 const house=again.saveEntity('property',{...exactAddress,...saved,type:'Ház',lotArea:400},p.id);
 assert.deepEqual([house.floor,house.buildingFloors,house.privateGarden,house.sharedGarden],[null,null,null,undefined]);
 const houseSearch=again.saveEntity('search',{...search,type:'Ház'},q.id);
 assert.deepEqual([houseSearch.excludeTopFloor,houseSearch.excludeGroundFloorAndBelow,houseSearch.airConditioning,houseSearch.privateGarden,houseSearch.sharedGarden],[false,false,true,false,undefined]);
});

test('new demo floor and amenity requirements govern exact feeds and retain exact-first automatic partial discovery',()=>{
 const storage=store(),m=createModel(storage);
 const q=m.saveEntity('search',{title:'Emeleti lakás kell',locationIds:['district:Budapest:13'],type:'Lakás',excludeTopFloor:true,excludeGroundFloorAndBelow:true,airConditioning:true,privateGarden:true});m.activate('search',q.id);
 let raw=JSON.parse(storage.getItem(STORAGE_KEY));
 for(const p of raw.properties){if(p.id==='p1')Object.assign(p,{floor:2,buildingFloors:3,airConditioning:true,privateGarden:true,sharedGarden:false});else if(p.ownerId!==raw.userId)p.archived=true;}
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));let model=createModel(storage);
 assert.ok(model.feed().some(p=>p.id==='p1'));
 raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.properties.find(p=>p.id==='p1').buildingFloors=2;storage.setItem(STORAGE_KEY,JSON.stringify(raw));model=createModel(storage);
 const partial=model.feed().find(p=>p.id==='p1');assert.ok(partial);assert.equal(partial.isExact,false);assert.ok(partial.score<100);
 const before=model.getState();assert.deepEqual(model.feed({includeApproximate:true}),model.feed());assert.deepEqual(model.getState(),before,'Automatic partial reads retain decision and credit state');
 model.saveEntity('search',{...q,excludeTopFloor:false,excludeGroundFloorAndBelow:false,airConditioning:false,privateGarden:false},q.id);
 assert.ok(model.feed().some(p=>p.id==='p1'));
});


test('demo raised and upper-range floors survive storage while a cleared move-in choice remains empty',()=>{
 const storage=store(),m=createModel(storage),base={...exactAddress,title:'Magasföldszinti tesztlakás',locationId:'city:Debrecen',type:'Lakás',price:60,area:60,rooms:3};
 const p=m.saveEntity('property',{...base,floor:0.5,buildingFloors:0});
 const upper=m.saveEntity('property',{...base,title:'Felső emeleti lakás',floor:9,floorIsUpperRange:true,buildingFloors:12});
 const exact=m.saveEntity('property',{...base,title:'Pontos magas emelet',floor:12,buildingFloors:12});
 const q=m.saveEntity('search',{title:'Emeleti otthont keresek',locationIds:['city:Debrecen'],type:'Lakás',floors:[0.5,11],moveIn:''});
 const state=createModel(storage).getState();assert.equal(state.properties.find(x=>x.id===p.id).floor,0.5);assert.equal(state.properties.find(x=>x.id===upper.id).floorIsUpperRange,true);assert.equal(state.properties.find(x=>x.id===exact.id).floor,12);
 assert.deepEqual(state.searches.find(x=>x.id===q.id).floors,[0.5,8]);assert.equal(state.searches.find(x=>x.id===q.id).moveIn,'');
 const before=state.searches.length;assert.throws(()=>m.saveEntity('search',{title:'Kapcsolatos hibás keresés',locationIds:['city:Debrecen'],description:'Anna kukac pelda pont hu'}),/Elérhetőséget/);assert.equal(m.getState().searches.length,before);
});

test('public detail lookup resolves every opaque teaser without reading saved account data or exposing private source fields',()=>{
 for(const preview of [demoLanding(null,()=>0),demoLanding({id:'HU110',label:'Budapest'},()=>.5)]){
  assert.equal(preview.searches.length,16);assert.equal(preview.properties.length,16);
  for(const kind of ['property','search'])for(const teaser of kind==='property'?preview.properties:preview.searches){
   const detail=demoPublicListing(kind,teaser.sourceKey);assert.equal(detail.title,teaser.title);assert.equal(detail.sourceKey,teaser.sourceKey);assert.equal(teaser.href,`#listing/${kind}/${teaser.sourceKey}`);
   for(const privateKey of ['id','ownerId','email','phone','addressDetails','latitude','longitude','creationRequestId'])assert.equal(Object.hasOwn(detail.listing,privateKey),false,privateKey);
   if(kind==='property')assert.equal(detail.listing.address,'');else assert.equal(detail.clonePrefill.maxPrice,detail.prefill.maxPrice);
  }
 }
 assert.throws(()=>demoPublicListing('property','property-'+'0'.repeat(64)),/hirdetés/);
});

test('demo address visibility survives reload and hides street matching without blocking town or neighborhood alternatives',()=>{
 const storage=store(),m=createModel(storage);m.buyDemoCredits(1);const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 const property=raw.properties.find(p=>p.id==='p1'),street=getLocation(property.addressDetails.streetId),search=raw.searches.find(s=>s.id==='own-s1');
 assert.ok(street);raw.active={kind:'search',id:search.id};search.locationIds=[street.id];search.locations=[street];search.city=street.city;search.districts=[];
 property.hideStreet=true;property.hideHouseNumber=false;storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 let again=createModel(storage);assert.ok(!again.feed().some(item=>item.id===property.id));
 property.hideStreet=false;property.hideHouseNumber=true;storage.setItem(STORAGE_KEY,JSON.stringify(raw));again=createModel(storage);
 const card=again.feed().find(item=>item.id===property.id);assert.ok(card);assert.equal(card.address,property.addressDetails.street);assert.equal(card.houseNumber,undefined);assert.equal(Object.hasOwn(card,'addressDetails'),false);
 property.hideStreet=true;search.locationIds=[street.id,'city:Budapest'];search.locations=[street,getLocation('city:Budapest')];storage.setItem(STORAGE_KEY,JSON.stringify(raw));again=createModel(storage);
 const byTown=again.feed().find(item=>item.id===property.id);assert.ok(byTown);assert.equal(byTown.address,'');
});

test('demo buyer and seller discovery use different caps without leaking the true cap through incoming likes, notifications or matches',()=>{
 const {storage,property,search}=rankedFixture({seller:true}),clock=()=> '2026-11-10T12:00:00.000Z';
 let raw=JSON.parse(storage.getItem(STORAGE_KEY));
 raw.properties=[property('own-home',{ownerId:'me',price:75})];
 raw.searches=[search('protected-query',{ownerId:'u1',maxPrice:123.456,publicMaxPrice:70})];
 raw.decisions=[];raw.matches=[];raw.notifications=[];raw.active={kind:'property',id:'own-home'};
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));let seller=createModel(storage,clock);
 assert.equal(seller.recommendations().requiresApproximateConsent,false);
 const offer=seller.feed({includeApproximate:true})[0];assert.equal(offer.maxPrice,70);assert.ok(offer.score<100);assert.equal('publicMaxPrice' in offer,false);
 assert.equal(offer.matchDetails.find(x=>x.key==='price').expected,'legfeljebb 70 M Ft');
 const snapshot=storage.getItem(STORAGE_KEY);assert.equal(seller.recommendations().stage,'approximate');assert.equal(storage.getItem(STORAGE_KEY),snapshot,'Reading automatic partials does not write a decision or spend credit');
 raw=JSON.parse(snapshot);raw.userId='u1';raw.active={kind:'search',id:'protected-query'};storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const buyer=createModel(storage,clock),wanted=buyer.getState().searches[0];assert.equal(wanted.maxPrice,123.456);assert.equal(wanted.publicMaxPrice,70);
 const home=buyer.feed()[0];assert.equal(home.score,100);buyer.decide(home,true);
 raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.userId='me';raw.active={kind:'property',id:'own-home'};storage.setItem(STORAGE_KEY,JSON.stringify(raw));seller=createModel(storage,clock);
 const incoming=seller.incomingLikes().items[0];assert.equal(incoming.maxPrice,70);assert.ok(incoming.score<100);assert.equal('publicMaxPrice' in incoming,false);
 const notification=seller.notifications().items.find(n=>n.kind==='incoming_like');assert.ok(notification);
 const context=seller.getNotificationContext(notification.id);assert.equal(context.item.maxPrice,70);assert.ok(context.item.score<100);
 const result=seller.decide(incoming,true);assert.ok(result.match);assert.equal(result.match.search.maxPrice,70);assert.equal('publicMaxPrice' in result.match.search,false);
 assert.equal(seller.matches()[0].search.maxPrice,70);assert.equal(seller.getState().decisions[0].search.maxPrice,70);
 for(const value of [seller.incomingLikes(),seller.getState(),seller.matches(),context])assert.equal(JSON.stringify(value).includes('123.456'),false);
 raw=JSON.parse(storage.getItem(STORAGE_KEY));raw.userId='u1';raw.active={kind:'search',id:'protected-query'};storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 assert.equal(createModel(storage,clock).matches()[0].search.maxPrice,123.456,'The owner still sees their true cap after matching');
});

test('public budget validation rejects impossible values and round-trips an optional cap independently',()=>{
 const m=setup(),base={title:'Védett árkeret',locationIds:['city:Debrecen'],type:'Lakás',maxPrice:80,minPrice:20,minArea:20};
 for(const publicMaxPrice of [-1,0,19,81,'nem szám'])assert.throws(()=>m.saveEntity('search',{...base,publicMaxPrice}),/publikus maximumár/);
 assert.throws(()=>m.saveEntity('search',{...base,maxPrice:2000000,publicMaxPrice:1000001}),/publikus maximumár/);
 const saved=m.saveEntity('search',{...base,publicMaxPrice:70});assert.equal(saved.maxPrice,80);assert.equal(saved.publicMaxPrice,70);
 assert.equal(m.saveEntity('search',{...base,publicMaxPrice:null},saved.id).publicMaxPrice,null);
});

test('demo profile updates require a phone while legacy phone-less profiles remain readable',()=>{
 const storage=store(),initial=createModel(storage).reset(),raw=JSON.parse(storage.getItem(STORAGE_KEY));
 raw.users.find(user=>user.id===raw.userId).phone='';storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const model=createModel(storage);assert.equal(model.getState().user.phone,'');
 for(const phone of ['', ' \t '])assert.throws(()=>model.updateProfile({phone}),/telefonszám/);
 assert.equal(model.getState().user.name,initial.user.name);assert.equal(model.getState().user.phone,'');
 const saved=model.updateProfile({phone:' +36 30 555 0199 '});assert.equal(saved.phone,'+36305550199');
 assert.equal(createModel(storage).getState().user.phone,'+36305550199');
});

test('demo listing connections belong to the viewed reciprocal pair independently of active selection',()=>{
 const storage=store(),m=createModel(storage);m.activate('property','own-p1');
 const baseline=JSON.parse(storage.getItem(STORAGE_KEY)),matched=m.matches().find(row=>row.property.ownerId!==baseline.userId);
 assert.ok(matched);const key=matched.property.publicListingKey;
 const before=storage.getItem(STORAGE_KEY),connection=m.getListingConnection('property',key);
 assert.equal(connection.connected,true);assert.equal(connection.matchId,matched.id);assert.equal(connection.contact.email,matched.partner.email);
 assert.equal(connection.property.publicListingKey,key);assert.deepEqual(m.getState().active,{kind:'property',id:'own-p1'});assert.equal(storage.getItem(STORAGE_KEY),before,'Contact lookup is read-only');
 const unmatched=m.feed().find(row=>!m.matches().some(match=>match.search.id===row.id));
 if(unmatched)assert.deepEqual(m.getListingConnection('search',unmatched.publicListingKey),{connected:false});
 assert.deepEqual(m.getListingConnection('property','property-'+'0'.repeat(64)),{connected:false});
 const raw=JSON.parse(before),ownSearch=raw.searches.find(row=>row.id===matched.search.id);ownSearch.archived=true;
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));const archived=createModel(storage);assert.equal(archived.getListingConnection('property',key).connected,true,'Archiving the owned profile preserves the existing conversation');
 raw.properties.find(row=>row.id===matched.property.id).archived=true;storage.setItem(STORAGE_KEY,JSON.stringify(raw));assert.deepEqual(createModel(storage).getListingConnection('property',key),{connected:false});
});


test('active-only matches scope leaves account-wide conversations available after switching profiles',()=>{
 const m=setup(),all=m.matches();assert.ok(all.length);
 assert.deepEqual(m.matches({activeOnly:true}).map(row=>row.id),all.map(row=>row.id));
 m.activate('search','own-s2');assert.deepEqual(m.matches({activeOnly:true}),[]);assert.deepEqual(m.matches().map(row=>row.id),all.map(row=>row.id));
 m.activate('property','own-p1');assert.deepEqual(m.matches({activeOnly:true}),[]);assert.deepEqual(m.matches().map(row=>row.id),all.map(row=>row.id));
 const original=all[0].messages.length;m.sendMessage(all[0].id,'A profilváltás után is elérem ezt a beszélgetést.');
 assert.equal(m.matches().find(row=>row.id===all[0].id).messages.length,original+1);
});

test('demo match message projections and exact selection mirror the hosted card list and thread contracts',()=>{
 const memory=store(),initial=createModel(memory);initial.activate('search','own-s1');const raw=JSON.parse(memory.getItem(STORAGE_KEY)),record=raw.matches.find(row=>row.id==='m1');
 const other=raw.properties.find(row=>row.id===record.propertyId).ownerId;
 record.messages=[
  {id:'received-new',senderId:other,text:'Friss kapott üzenet',createdAt:'2026-12-13T08:02:00Z',readAt:null},
  {id:'sent-latest',senderId:raw.userId,text:'A legfrissebb elküldött üzenet',createdAt:'2026-12-13T08:03:00Z',readAt:null},
  {id:'received-read',senderId:other,text:'Már olvasott üzenet',createdAt:'2026-12-13T08:01:00Z',readAt:'2026-12-13T08:02:00Z'},
  {id:'received-old',senderId:other,text:'Régebbi kapott üzenet a tömb végén',createdAt:'2026-12-13T08:00:00Z',readAt:null}
 ];memory.setItem(STORAGE_KEY,JSON.stringify(raw));const m=createModel(memory),full=m.matches({activeOnly:true,matchId:'m1'});
 assert.equal(full.length,1);assert.equal(full[0].messages.length,4);assert.equal(full[0].unread,2);assert.equal(Object.hasOwn(full[0],'lastMessage'),false);
 const before=memory.getItem(STORAGE_KEY),latest=m.matches({activeOnly:true,messageMode:'latest',matchId:'m1'})[0];
 assert.equal(latest.messagesIncluded,false);assert.deepEqual(latest.messages,[]);assert.equal(latest.lastMessage.id,'sent-latest');assert.equal(latest.lastMessage.senderId,raw.userId);assert.equal(latest.unread,2);
 latest.lastMessage.text='A megjelenített másolat módosítása';assert.equal(m.matches({matchId:'m1'})[0].messages.find(message=>message.id==='sent-latest').text,'A legfrissebb elküldött üzenet');
 const none=m.matches({activeOnly:true,messageMode:'none',matchId:'m1'})[0];assert.equal(none.messagesIncluded,false);assert.deepEqual(none.messages,[]);assert.equal(Object.hasOwn(none,'lastMessage'),false);assert.equal(none.unread,2);assert.equal(memory.getItem(STORAGE_KEY),before,'List and card reads never mark messages or matches seen');
 assert.deepEqual(m.matches({matchId:'unknown-conversation'}),[]);m.activate('search','own-s2');assert.deepEqual(m.matches({activeOnly:true,messageMode:'latest',matchId:'m1'}),[]);assert.equal(m.matches({messageMode:'latest',matchId:'m1'}).length,1,'An explicit account-wide historical query retains ownership-based access');
 for(const messageMode of ['',null,false,'recent','FULL'])assert.throws(()=>m.matches({messageMode}),/beszélgetés-lekérdezés/);
 for(const matchId of ['',false,1,[], 'x'.repeat(201),'bad\nid'])assert.throws(()=>m.matches({matchId}),/beszélgetésazonosító/);
 const controller=new AbortController();controller.abort();assert.throws(()=>m.matches({signal:controller.signal,messageMode:'none'}),error=>error.code==='API_READ_CANCELLED');
});


test('demo personal names have one canonical stored representation and allow clearing the optional family name',()=>{
 const storage=store(),model=createModel(storage),before=model.reset(),raw=JSON.parse(storage.getItem(STORAGE_KEY));
 assert.ok(raw.users.every(user=>typeof user.firstName==='string'&&typeof user.lastName==='string'&&!Object.hasOwn(user,'name')));
 const saved=model.updateProfile({firstName:'Anna Mária',lastName:'',email:before.user.email,phone:'06 30 555 0199'});
 assert.equal(saved.firstName,'Anna Mária');assert.equal(saved.lastName,'');assert.equal(saved.name,'Anna Mária');assert.equal(saved.phone,'+36305550199');
 const stored=JSON.parse(storage.getItem(STORAGE_KEY)),person=stored.users.find(user=>user.id===stored.userId);
 assert.equal(Object.hasOwn(person,'name'),false);assert.equal(Object.hasOwn(person,'displayName'),false);
 assert.deepEqual(stored.decisions,raw.decisions);assert.deepEqual(stored.matches,raw.matches);assert.equal(stored.credits,raw.credits);
 const reloaded=createModel(storage).getState().user;
 assert.equal(reloaded.firstName,'Anna Mária');assert.equal(reloaded.lastName,'');assert.equal(reloaded.name,'Anna Mária');
 assert.throws(()=>model.updateProfile({firstName:'',lastName:'Nagy'}),/keresztnév/);
});

test('demo upgrades legacy full names without losing identity and public cards expose only the declared given name',()=>{
 const storage=store(),original=createModel(storage).reset(),raw=JSON.parse(storage.getItem(STORAGE_KEY));
 const mine=raw.users.find(user=>user.id===raw.userId);delete mine.firstName;delete mine.lastName;mine.name='Nagy Anna';
 const other=raw.users.find(user=>user.id==='u1');other.firstName='Péter Pál';other.lastName='PRIVATE FAMILY NAME';
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const model=createModel(storage),current=model.getState();
 assert.equal(current.user.id,original.user.id);assert.equal(current.user.firstName,'Anna');assert.equal(current.user.lastName,'Nagy');assert.equal(current.user.name,'Nagy Anna');
 assert.equal(current.credits,original.credits);assert.deepEqual(current.active,original.active);
 const card=model.feed().find(item=>item.id==='p1');assert.equal(card.ownerFirstName,'Péter Pál');assert.equal(JSON.stringify(card).includes('PRIVATE FAMILY NAME'),false);
 model.updateProfile({firstName:'Anna',lastName:'Nagy'});
 assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).users.some(user=>Object.hasOwn(user,'name')),false);
});


test('demo feedback names come from canonical given names and never include the seller family name',()=>{
 const at='2026-11-19T10:00:00.000Z',storage=store();createModel(storage,()=>at).reset();
 const raw=JSON.parse(storage.getItem(STORAGE_KEY)),seller=raw.users.find(user=>user.id==='u1');seller.firstName='Anna Mária';seller.lastName='PRIVATE FAMILY NAME';
 raw.feedbackPackages=[{id:'name-package',ownerId:'u1',propertyId:'p1',size:10,receivedCount:0,createdAt:at,expiresAt:'2026-12-03T10:00:00.000Z',refundedAt:null}];
 raw.feedbackInvitations=[{id:'name-invitation',packageId:'name-package',propertyId:'p1',buyerId:'me',createdAt:at,expiresAt:'2026-11-19T10:15:00.000Z',answeredAt:null,reason:null}];
 storage.setItem(STORAGE_KEY,JSON.stringify(raw));
 const prompt=createModel(storage,()=>at).pendingFeedback();
 assert.equal(prompt.sellerFirstName,'Anna Mária');assert.equal(prompt.title,'Segíts Anna Máriának egy visszajelzéssel');assert.equal(JSON.stringify(prompt).includes('PRIVATE FAMILY NAME'),false);
});


test('demo seller saves reject missing required facts without changing stored profiles',()=>{
 const storage=store(),model=createModel(storage),before=model.getState();
 const base={...exactAddress,title:'Kötelező eladói adatok',locationId:'city:Debrecen',type:'Lakás',price:40,area:50,rooms:2};
 for(const field of ['condition','floor','buildingFloors']){
  for(const missing of [undefined,null,''])assert.throws(()=>model.saveEntity('property',{...base,[field]:missing}),/kötelező/);
  assert.deepEqual(model.getState(),before);
 }
 const ground=model.saveEntity('property',{...base,floor:0,buildingFloors:0});assert.equal(ground.floor,0);assert.equal(ground.buildingFloors,0);
 const house=model.saveEntity('property',{...base,type:'Ház',lotArea:300,floor:undefined,buildingFloors:undefined});assert.equal(house.floor,null);assert.equal(house.buildingFloors,null);
 const plot=model.saveEntity('property',{...base,type:'Telek',floor:undefined,buildingFloors:undefined});assert.equal(plot.floor,null);assert.equal(plot.buildingFloors,null);
});

test('demo unread receipts persist per received message and own sends preserve unseen received messages',()=>{
 const memory=store(),at='2026-12-12T10:00:00.000Z';createModel(memory,()=>at).reset();const raw=JSON.parse(memory.getItem(STORAGE_KEY)),record=raw.matches.find(item=>item.id==='m1');
 record.messages=[{id:'received-one',senderId:'u2',text:'Első',createdAt:at,readAt:null},{id:'received-two',senderId:'u2',text:'Második',createdAt:at,readAt:null},{id:'sent-one',senderId:'me',text:'Válasz',createdAt:at,readAt:null}];record.unread=99;
 const other=raw.matches.find(item=>item.id==='m2');other.messages=[{id:'other-message',senderId:'u3',text:'Másik beszélgetés',createdAt:at,readAt:null}];memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 const model=createModel(memory,()=>at);assert.equal(model.matches().find(item=>item.id==='m1').unread,2);model.sendMessage('m1','Saját új üzenet');assert.equal(model.matches().find(item=>item.id==='m1').unread,2);
 assert.deepEqual(model.markRead('m1',['received-one','received-one','sent-one','other-message','unknown']),{matchId:'m1',unread:1});
 let match=model.matches().find(item=>item.id==='m1');assert.equal(match.messages.find(item=>item.id==='received-one').readAt,at);assert.equal(match.messages.find(item=>item.id==='sent-one').readAt,null);assert.equal(match.messages.find(item=>item.id==='received-two').readAt,null);assert.equal(model.matches().find(item=>item.id==='m2').unread,1);
 const reloaded=createModel(memory,()=> '2026-12-13T10:00:00.000Z');assert.deepEqual(reloaded.markRead('m1',[]),{matchId:'m1',unread:1});assert.deepEqual(reloaded.markRead('m1',['received-one']),{matchId:'m1',unread:1});assert.equal(reloaded.matches().find(item=>item.id==='m1').messages[0].readAt,at);
 assert.deepEqual(reloaded.markRead('m1',['received-two']),{matchId:'m1',unread:0});
 const before=memory.getItem(STORAGE_KEY);for(const value of [undefined,null,'all',[null],[''],Array(501).fill('received-one')])assert.throws(()=>reloaded.markRead('m1',value),/500/);assert.throws(()=>reloaded.markRead('missing',[]),/nem érhető/);assert.equal(memory.getItem(STORAGE_KEY),before);
 const controller=new AbortController();controller.abort();assert.throws(()=>reloaded.markRead('m2',['other-message'],{signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(reloaded.matches().find(item=>item.id==='m2').unread,1);
 // The single recipient timestamp follows the conversation when its other owner logs in.
 const sellerRaw=JSON.parse(memory.getItem(STORAGE_KEY));sellerRaw.userId='u2';sellerRaw.active={kind:'property',id:record.propertyId};memory.setItem(STORAGE_KEY,JSON.stringify(sellerRaw));const seller=createModel(memory,()=>at),sellerMatch=seller.matches().find(item=>item.id==='m1');assert.equal(sellerMatch.unread,2);assert.equal(sellerMatch.messages.find(item=>item.id==='received-one').readAt,at);
});

test('legacy demo unread totals migrate to exact received messages without rewriting storage during reads',()=>{
 const memory=store(),at='2026-12-12T10:00:00.000Z';createModel(memory,()=>at).reset();const raw=JSON.parse(memory.getItem(STORAGE_KEY)),record=raw.matches.find(item=>item.id==='m1');
 record.unread=1;record.messages=[{id:'old-read',senderId:'u2',text:'Korábbi',createdAt:at},{id:'last-unread',senderId:'u2',text:'Új',createdAt:at},{id:'own-unseen',senderId:'me',text:'Saját',createdAt:at}];memory.setItem(STORAGE_KEY,JSON.stringify(raw));const before=memory.getItem(STORAGE_KEY),model=createModel(memory,()=>at),row=model.matches().find(item=>item.id==='m1');
 assert.equal(row.unread,1);assert.equal(row.messages[0].readAt,at);assert.equal(row.messages[1].readAt,null);assert.equal(row.messages[2].readAt,null);assert.equal(memory.getItem(STORAGE_KEY),before);model.markRead('m1',['last-unread']);assert.equal(createModel(memory,()=>at).matches().find(item=>item.id==='m1').unread,0);assert.equal(Object.hasOwn(JSON.parse(memory.getItem(STORAGE_KEY)).matches.find(item=>item.id==='m1'),'unread'),false);
});
test('stale-tab read and seen acknowledgments preserve newer cross-operation receipts and unrelated account writes',()=>{
 const memory=store(),at='2026-12-12T10:00:00.000Z',later='2026-12-13T10:00:00.000Z',writer=createModel(memory,()=>at);writer.reset();
 const staleRead=createModel(memory,()=>later),staleSeen=createModel(memory,()=>later),staleIncoming=createModel(memory,()=>later),incoming=writer.incomingLikes().items[0];assert.ok(incoming);
 writer.markRead('m1',['seed-message']);writer.markMatchesSeen(['m2']);writer.buyDemoCredits(7);const sent=writer.sendMessage('m2','Másik lapon elküldött friss üzenet.');const notification=writer.notifications().items[0];writer.markNotificationRead(notification.id);writer.activate('search','own-s2');
 const current=JSON.parse(memory.getItem(STORAGE_KEY));staleSeen.markMatchesSeen(['m1']);let persisted=JSON.parse(memory.getItem(STORAGE_KEY));
 assert.equal(persisted.matches.find(row=>row.id==='m1').messages[0].readAt,at,'A later match-seen receipt must not undo the already persisted message read');assert.equal(persisted.matches.find(row=>row.id==='m2').searchSeenAt,at);assert.equal(persisted.matches.find(row=>row.id==='m1').searchSeenAt,later);
 staleRead.markRead('m1',['seed-message']);persisted=JSON.parse(memory.getItem(STORAGE_KEY));assert.equal(persisted.matches.find(row=>row.id==='m1').messages[0].readAt,at,'A stale replay cannot replace the original recipient timestamp');assert.equal(persisted.matches.find(row=>row.id==='m1').searchSeenAt,later);assert.equal(persisted.matches.find(row=>row.id==='m2').searchSeenAt,at);assert.equal(persisted.matches.find(row=>row.id==='m2').messages[0].id,sent.id);
 for(const field of ['credits','ledger','notifications','decisions','active'])assert.deepEqual(persisted[field],current[field],`A bounded acknowledgment preserves the newest ${field}`);
 assert.equal(staleRead.getState().active.id,'own-s2','Historical conversation receipts remain authorized without requiring the previously active profile');
 createModel(memory,()=>later).activate('search','own-s1');staleIncoming.markIncomingLikesSeen('search','own-s1',[incoming.incomingDecisionId]);staleRead.markRead('m1',['seed-message']);staleSeen.markMatchesSeen(['m1']);persisted=JSON.parse(memory.getItem(STORAGE_KEY));assert.equal(persisted.decisions.find(row=>row.id===incoming.incomingDecisionId).recipientSeenAt,later);assert.equal(persisted.matches.find(row=>row.id==='m1').messages[0].readAt,at);assert.equal(persisted.matches.find(row=>row.id==='m1').searchSeenAt,later);
});
test('explicit demo read receipts reject replaced accounts and failed writes atomically',()=>{
 for(const operation of ['message','match','incoming']){
  const memory=store(),at='2026-12-12T10:00:00.000Z',writer=createModel(memory,()=>at);writer.reset();const stale=createModel(memory,()=>at),before=stale.getState(),incoming=stale.incomingLikes().items[0];
  const acknowledge=()=>operation==='message'?stale.markRead('m1',['seed-message']):operation==='match'?stale.markMatchesSeen(['m1']):stale.markIncomingLikesSeen('search','own-s1',[incoming.incomingDecisionId]);
  const saved=memory.getItem(STORAGE_KEY),write=memory.setItem;memory.setItem=()=>{throw new Error('full');};assert.throws(acknowledge,/tárhely/);assert.deepEqual(stale.getState(),before);assert.equal(memory.getItem(STORAGE_KEY),saved);memory.setItem=write;
  const other=JSON.parse(saved);other.userId='u2';other.active={kind:'property',id:'matched-p1'};memory.setItem(STORAGE_KEY,JSON.stringify(other));const replaced=memory.getItem(STORAGE_KEY);assert.throws(acknowledge,error=>error.status===409);assert.equal(memory.getItem(STORAGE_KEY),replaced);assert.deepEqual(stale.getState(),before);
 }
});

test('profile activity counts scalar live-owned activity and persists independent first-seen receipts for each match recipient',()=>{
 const memory=store(),at='2026-12-12T10:00:00.000Z',model=createModel(memory,()=>at);model.activate('search','own-s2');
 const before=model.getState(),active=before.profileActivity.find(row=>row.kind==='search'&&row.id==='own-s2'),inactive=before.profileActivity.find(row=>row.kind==='search'&&row.id==='own-s1');
 assert.deepEqual(active,{kind:'search',id:'own-s2',pendingIncomingLikeCount:0,unseenIncomingLikeCount:0,unreadMessageCount:0,unseenMatchCount:0,totalMatchCount:0,conversationCount:0});assert.equal(inactive.unreadMessageCount,1);assert.equal(inactive.unseenMatchCount,3);assert.equal(inactive.totalMatchCount,3);assert.equal(inactive.conversationCount,1);
 const historical=model.matches().find(row=>row.id==='m1');assert.equal(historical.seenAt,null);const notices=before.unreadNotificationCount;
 assert.deepEqual(model.markMatchesSeen(['m1','m1','unknown']),{items:[{id:'m1',seenAt:at}]});assert.equal(model.matches().find(row=>row.id==='m1').unread,1);assert.equal(model.getState().unreadNotificationCount,notices);assert.equal(model.getState().profileActivity.find(row=>row.id==='own-s1').unseenMatchCount,2);
 const reloaded=createModel(memory,()=> '2026-12-13T10:00:00.000Z');assert.deepEqual(reloaded.markMatchesSeen(['m1']),{items:[{id:'m1',seenAt:at}]});assert.equal(reloaded.matches().find(row=>row.id==='m1').seenAt,at);
 reloaded.deleteEntity('search','own-s1');assert.equal(reloaded.getState().profileActivity.some(row=>row.id==='own-s1'),false);assert.equal(reloaded.matches().find(row=>row.id==='m1').seenAt,at,'Historical conversation access survives deletion');
 const raw=JSON.parse(memory.getItem(STORAGE_KEY)),record=raw.matches.find(row=>row.id==='m1');raw.userId=raw.properties.find(row=>row.id===record.propertyId).ownerId;raw.active={kind:'property',id:record.propertyId};memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 const other=createModel(memory,()=> '2026-12-14T10:00:00.000Z');assert.equal(other.matches().find(row=>row.id==='m1').seenAt,null);assert.deepEqual(other.markMatchesSeen(['m1']),{items:[{id:'m1',seenAt:'2026-12-14T10:00:00.000Z'}]});
 const privateKeys=Object.keys(other.matches().find(row=>row.id==='m1'));assert.equal(privateKeys.includes('propertySeenAt'),false);assert.equal(privateKeys.includes('searchSeenAt'),false);
 const persisted=memory.getItem(STORAGE_KEY);for(const value of [undefined,null,'all',[null],[''],Array(501).fill('m1')])assert.throws(()=>other.markMatchesSeen(value),/500/);assert.equal(memory.getItem(STORAGE_KEY),persisted);
 const cancelled=new AbortController();cancelled.abort();assert.throws(()=>other.markMatchesSeen(['m2'],{signal:cancelled.signal}),error=>error.code==='API_READ_CANCELLED');
});

test('listing profile search filters titles while its threshold retains every owned live profile',()=>{
 const model=setup(),key=demoPublicListing('property',model.feed()[0].publicListingKey).key,before=model.getState(),all=model.getListingProfiles('property',key);
 const result=model.getListingProfiles('property',key,{q:'  elso  '});assert.equal(result.unfilteredTotal,all.total);assert.ok(result.items.length>0);assert.ok(result.items.every(row=>row.profile.title.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().includes('elso')));
 const none=model.getListingProfiles('property',key,{q:'A cím biztosan nem létezik'});assert.equal(none.total,0);assert.equal(none.unfilteredTotal,all.total);assert.deepEqual(model.getState(),before);assert.throws(()=>model.getListingProfiles('property',key,{q:'x'.repeat(121)}),/120/);
});


// Two independent reciprocal pairs between the same people exercise both fixed
// profile axes without turning the rule into an account-wide connection ban.
function connectedProfileFixture(){
 const memory=store(),clock=()=> '2026-12-13T10:00:00.000Z';createModel(memory,clock).buyDemoCredits(1);
 const raw=JSON.parse(memory.getItem(STORAGE_KEY)),property=raw.properties[0],search=raw.searches[0];
 raw.properties=[['mine-p1','me'],['mine-p2','me'],['other-p1','u1'],['other-p2','u1'],['free-p','u3']].map(([id,ownerId])=>({...property,id,ownerId,title:id}));
 raw.searches=[['mine-s1','me'],['mine-s2','me'],['other-s1','u1'],['other-s2','u1'],['free-s','u3']].map(([id,ownerId])=>({...search,id,ownerId,title:id,locationIds:['city:Budapest'],districts:[],minPrice:null,maxPrice:100,minArea:null,maxArea:null,minRooms:null,maxRooms:null}));
 raw.decisions=[];raw.matches=[];raw.notifications=[];raw.active={kind:'search',id:'mine-s1'};memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 const preview=createModel(memory,clock),cards=new Map(preview.feed().map(row=>[row.id,row]));preview.activate('property','mine-p1');for(const row of preview.feed())cards.set(row.id,row);
 const addLike=(propertyId,searchId,actorKind,id)=>raw.decisions.push({id,propertyId,searchId,actorKind,actorId:actorKind==='property'?propertyId:searchId,liked:true,charged:0,createdAt:clock()});
 for(const [id,propertyId,searchId]of [['buyer-connection','other-p1','mine-s1'],['seller-connection','mine-p1','other-s1']]){
  raw.matches.push({id,propertyId,searchId,createdAt:clock(),messages:[{id:id+'-message',senderId:'u1',text:'A meglevő kapcsolat üzenete.',createdAt:clock()}]});
  addLike(propertyId,searchId,'property',id+'-seller');addLike(propertyId,searchId,'search',id+'-buyer');
 }
 for(const [propertyId,searchId,actorKind]of [['other-p1','mine-s2','property'],['other-p2','mine-s1','property'],['other-p2','mine-s2','property'],['mine-p2','other-s1','search'],['mine-p1','other-s2','search'],['mine-p2','other-s2','search']])addLike(propertyId,searchId,actorKind,'pending-'+raw.decisions.length);
 memory.setItem(STORAGE_KEY,JSON.stringify(raw));return {memory,raw,cards,clock,model:createModel(memory,clock)};
}

test('demo connection exclusions cover both profile axes for buyers and sellers without banning the account pair',()=>{
 for(const [kind,activeId,blockedId,allowedId,targetKind]of [['search','mine-s2','other-p1','other-p2','property'],['property','mine-p2','other-s1','other-s2','search']]){
  const t=connectedProfileFixture(),m=t.model;m.activate(kind,activeId);
  const feed=m.recommendations();assert.equal(feed.items.some(row=>row.id===blockedId),false);assert.ok(feed.items.some(row=>row.id===allowedId),'Different profiles on both sides may still connect');
  const page=m.incomingLikes();assert.deepEqual(page.items.map(row=>row.id),[allowedId]);assert.equal(page.total,1);assert.equal(m.getState().pendingIncomingLikeCount,1);
  const context=m.getListingContext(targetKind,t.cards.get(blockedId).publicListingKey);
  assert.equal(context.matchId,null);assert.equal(context.unavailableReason,'already_connected');assert.equal(context.canDecide,false);assert.equal(context.existingConnection.connected,true);
  assert.equal(context.existingConnection.contact.id,'u1');assert.equal(context.existingConnection.matchId,kind==='search'?'buyer-connection':'seller-connection');
  const before=t.memory.getItem(STORAGE_KEY);for(const liked of [false,true])assert.throws(()=>m.decide(context.item,liked,{listingKey:t.cards.get(blockedId).publicListingKey}),/már kapcsolatban/);
  assert.equal(t.memory.getItem(STORAGE_KEY),before,'Blocked decisions never charge, insert decisions or mutate historical conversations');
  const allowed=m.getListingContext(targetKind,t.cards.get(allowedId).publicListingKey);assert.equal(allowed.canDecide,true);assert.equal(m.decide(allowed.item,true,{listingKey:t.cards.get(allowedId).publicListingKey}).matchCreated,true);
 }
});

test('inverse same-owner exclusions retain the actual previous pair while current-pair match IDs stay exact',()=>{
 for(const [kind,activeId,viewedId,targetKind,matchedForeignId,matchId]of [['search','mine-s1','other-p2','property','other-p1','buyer-connection'],['property','mine-p1','other-s2','search','other-s1','seller-connection']]){
  const t=connectedProfileFixture(),m=t.model;m.activate(kind,activeId);const key=t.cards.get(viewedId).publicListingKey;
  assert.equal(m.feed().some(row=>row.id===viewedId),false);assert.equal(m.incomingLikes().total,0);assert.equal(m.getState().pendingIncomingLikeCount,0);
  const context=m.getListingContext(targetKind,key),connection=context.existingConnection;
  assert.equal(context.matchId,null);assert.equal(context.canDecide,false);assert.equal(context.unavailableReason,'already_connected');assert.equal(connection.matchId,matchId);
  assert.equal((targetKind==='property'?connection.property:connection.searchRequest).id,matchedForeignId);
  assert.equal((kind==='property'?connection.property:connection.searchRequest).id,activeId);
  assert.deepEqual(m.getListingConnection(targetKind,key),{connected:false},'The strict viewed-entity lookup cannot relabel a different profile as this listing');
  const exact=m.getListingContext(targetKind,t.cards.get(matchedForeignId).publicListingKey);assert.equal(exact.matchId,matchId);assert.equal(exact.canDecide,false);assert.equal(exact.existingConnection,undefined);
 }
});

test('archiving a connected owned profile preserves its exclusions, contact access and message history',()=>{
 for(const [kind,oldId,newId,foreignId,targetKind]of [['search','mine-s1','mine-s2','other-p1','property'],['property','mine-p1','mine-p2','other-s1','search']]){
  const t=connectedProfileFixture(),m=t.model,before=m.matches().map(row=>({id:row.id,messages:row.messages}));m.deleteEntity(kind,oldId);m.activate(kind,newId);
  assert.equal(m.feed({includeApproximate:true}).some(row=>row.id===foreignId),false);
  const context=m.getListingContext(targetKind,t.cards.get(foreignId).publicListingKey);assert.equal(context.unavailableReason,'already_connected');assert.equal(context.existingConnection.connected,true);
  assert.equal(m.getListingConnection(targetKind,t.cards.get(foreignId).publicListingKey).connected,true);
  assert.deepEqual(m.matches().map(row=>({id:row.id,messages:row.messages})),before);
 }
});

test('blocked exact candidates are removed before the 50-card limit and automatic partial phase',()=>{
 const t=connectedProfileFixture(),raw=JSON.parse(t.memory.getItem(STORAGE_KEY)),base=raw.properties.find(row=>row.id==='other-p2');
 raw.properties=raw.properties.filter(row=>row.ownerId==='me'||row.id==='other-p1');
 for(let index=0;index<75;index++)raw.properties.push({...base,id:'blocked-exact-'+index});
 raw.properties.push({...base,id:'allowed-partial',ownerId:'u3',price:110});
 raw.active={kind:'search',id:'mine-s1'};t.memory.setItem(STORAGE_KEY,JSON.stringify(raw));const m=createModel(t.memory,t.clock),snapshot=m.recommendations();
 assert.deepEqual(snapshot.items.map(row=>row.id),['allowed-partial']);assert.equal(snapshot.hasApproximate,true);assert.equal(snapshot.requiresApproximateConsent,false);assert.equal(snapshot.stage,'approximate');
 const partial=m.recommendations({includeApproximate:true});assert.deepEqual(partial.items.map(row=>row.id),['allowed-partial']);assert.equal(partial.stage,'approximate');assert.ok(partial.items[0].score<100);
});

test('listing entry ranks every owned profile before pagination and suggests only the best two improvements',()=>{
 for(const [kind,targetKind,targetId,activeId]of [['search','property','other-p2','mine-s1'],['property','search','other-s2','mine-p1']]){
  const t=connectedProfileFixture(),raw=JSON.parse(t.memory.getItem(STORAGE_KEY)),list=kind==='search'?'searches':'properties',base=raw[list].find(row=>row.id===activeId),foreign=raw[list].filter(row=>row.ownerId!==raw.userId);
  const profile=(id,title,good=false)=>({...base,id,title,...(kind==='search'?{maxPrice:good?100:10,minPrice:null}:{price:good?70:200})});
  raw[list]=[...foreign,profile(activeId,'Aktív profil'),...Array.from({length:74},(_,index)=>profile('alphabetically-first-'+index,'A korábbi profil '+index)),profile('globally-best-1','Z legjobb profil 1',true),profile('globally-best-2','Z legjobb profil 2',true)];
  raw.matches=[];raw.decisions=[];raw.notifications=[];raw.active={kind,id:activeId};t.memory.setItem(STORAGE_KEY,JSON.stringify(raw));
  const m=createModel(t.memory,t.clock),key=t.cards.get(targetId).publicListingKey,before=t.memory.getItem(STORAGE_KEY),summary=m.getListingEntry(targetKind,key);
  assert.equal(summary.total,77);assert.equal(summary.active.profile.id,activeId);assert.ok(summary.active.score<100);assert.deepEqual(summary.alternatives.map(row=>row.profile.id),['globally-best-1','globally-best-2']);assert.ok(summary.alternatives.every(row=>row.score===100&&row.matchDetails.length>0));
  const first=m.getListingProfiles(targetKind,key,{rank:true,limit:50}),second=m.getListingProfiles(targetKind,key,{rank:true,offset:50,limit:50});
  assert.deepEqual(first.items.slice(0,2).map(row=>row.profile.id),['globally-best-1','globally-best-2']);assert.equal(first.total,77);assert.equal(second.items.length,27);assert.equal(new Set([...first.items,...second.items].map(row=>row.profile.id)).size,77);
  const filtered=m.getListingProfiles(targetKind,key,{rank:true,q:'legjobb'});assert.equal(filtered.total,2);assert.equal(filtered.unfilteredTotal,77);assert.deepEqual(filtered.items.map(row=>row.profile.id),['globally-best-1','globally-best-2']);
  assert.equal(t.memory.getItem(STORAGE_KEY),before,'Ranking and reading criteria neither activate profiles nor save any entity');
 }
});
test('decision preflight skips already judged and incompatible better profiles before selecting alternatives in both roles',()=>{
 for(const [kind,targetKind,targetId,activeId]of [['search','property','other-p2','mine-s1'],['property','search','other-s2','mine-p1']]){
  const t=connectedProfileFixture(),raw=JSON.parse(t.memory.getItem(STORAGE_KEY)),list=kind==='search'?'searches':'properties',base=raw[list].find(row=>row.id===activeId),foreign=raw[list].filter(row=>row.ownerId!==raw.userId);
  const profile=(id,title,good=false,change={})=>({...base,id,title,...(kind==='search'?{maxPrice:good?100:10,minPrice:null}:{price:good?70:200}),...change});
  raw[list]=[...foreign,profile(activeId,'Aktív profil'),profile('a-already-liked','A már érdeklődő',true),profile('b-already-passed','B már elutasító',true),profile('c-available','C most választható',true),profile('wrong-type','Eltérő típus',true,{type:'Telek'})];
  raw.matches=[];raw.notifications=[];raw.active={kind,id:activeId};raw.decisions=['a-already-liked','b-already-passed'].map((id,index)=>({id:'decision-'+id,actorKind:kind,actorId:id,propertyId:kind==='property'?id:targetId,searchId:kind==='search'?id:targetId,liked:index===0,createdAt:t.clock()}));t.memory.setItem(STORAGE_KEY,JSON.stringify(raw));
  const m=createModel(t.memory,t.clock),key=t.cards.get(targetId).publicListingKey,before=t.memory.getItem(STORAGE_KEY);
  const ordinary=m.getListingEntry(targetKind,key);assert.deepEqual(ordinary.alternatives.map(row=>row.profile.id),['a-already-liked','b-already-passed'],'Normal entry retains its existing view choices');
  const decision=m.getListingEntry(targetKind,key,{forDecision:true});assert.equal(decision.active.profile.id,activeId);assert.deepEqual(decision.alternatives.map(row=>row.profile.id),['c-available']);assert.ok(decision.alternatives[0].score>decision.active.score);
  assert.equal(t.memory.getItem(STORAGE_KEY),before,'Decision suggestions neither activate profiles nor spend credit');
 }
});
test('listing entry uses only viewed-source connections globally and retains a no-active inverse fallback',()=>{
 const t=connectedProfileFixture(),m=t.model;
 const direct=m.getListingEntry('property',t.cards.get('other-p1').publicListingKey);assert.equal(direct.connection.matchId,'buyer-connection');assert.equal(direct.active,null);assert.deepEqual(direct.alternatives,[]);
 m.activate('property','mine-p2');const inverse=m.getListingEntry('property',t.cards.get('other-p2').publicListingKey);
 assert.equal(inverse.connection,null);assert.equal(inverse.active,null);assert.equal(inverse.alternatives.length,2);assert.ok(inverse.alternatives.some(row=>row.alreadyConnected),'A wrong-kind active profile still offers the existing owned inverse profile for viewing');
});

function unseenIncomingFixture(){
 const memory=store(),at='2026-12-13T10:00:00.000Z';createModel(memory,()=>at).buyDemoCredits(1);const raw=JSON.parse(memory.getItem(STORAGE_KEY));
 raw.matches=[];raw.notifications=[];raw.decisions=[];raw.active={kind:'search',id:'own-s1'};
 for(const [id,propertyId,searchId,recipientSeenAt]of [['painted','p1','own-s1'],['unpainted','p2','own-s1'],['old-seen','p4','own-s1','2026-12-12T10:00:00.000Z'],['inactive-target','p3','own-s2'],['answered','p5','own-s1']])raw.decisions.push({id,actorKind:'property',actorId:propertyId,propertyId,searchId,liked:true,createdAt:at,...(recipientSeenAt?{recipientSeenAt}:{})});
 raw.decisions.push({id:'answer',actorKind:'search',actorId:'own-s1',propertyId:'p5',searchId:'own-s1',liked:false,createdAt:at});
 memory.setItem(STORAGE_KEY,JSON.stringify(raw));return {memory,at,model:createModel(memory,()=>at)};
}
test('public detail projects immutable incoming metadata without reading it and retains rejected history after responding',()=>{
 const t=unseenIncomingFixture(),m=t.model,card=m.incomingLikes().items.find(row=>row.incomingDecisionId==='painted'),saved=t.memory.getItem(STORAGE_KEY);
 const context=m.getListingContext('property',card.publicListingKey);assert.equal(context.canDecide,true);assert.equal(context.item.incomingDecisionId,'painted');assert.equal(context.item.incomingSeenAt,null);assert.equal(t.memory.getItem(STORAGE_KEY),saved,'A direct detail GET is not an implicit painted acknowledgment');
 m.markIncomingLikesSeen('search','own-s1',['painted']);assert.equal(m.getListingContext('property',card.publicListingKey).item.incomingSeenAt,t.at);
 m.decide(context.item,false,{listingKey:card.publicListingKey});const answered=m.getListingContext('property',card.publicListingKey);assert.equal(answered.canDecide,false);assert.equal(answered.item.incomingDecisionId,'painted');assert.equal(answered.item.myDecision,'passed');assert.ok(answered.item.myDecisionId);assert.equal(answered.item.oppositeDecisionLiked,true);
});
test('incoming reads remain unseen until an explicit painted receipt, independently of notifications and total pending',()=>{
 const t=unseenIncomingFixture(),m=t.model,before=m.getState(),profile=()=>m.getState().profileActivity.find(row=>row.id==='own-s1');
 assert.equal(profile().pendingIncomingLikeCount,3);assert.equal(profile().unseenIncomingLikeCount,2);
 const saved=t.memory.getItem(STORAGE_KEY),page=m.incomingLikes({limit:1});assert.equal(page.total,4);assert.ok(page.items[0].incomingDecisionId);assert.equal(m.incomingLikes().items.at(-1).status,'rejected');assert.equal(t.memory.getItem(STORAGE_KEY),saved,'GET/list pagination never marks cards seen');
 const result=m.markIncomingLikesSeen('search','own-s1',['painted','painted','unknown','inactive-target','answered']);
 assert.deepEqual(result,{items:[{id:'painted',seenAt:t.at}],activity:{kind:'search',id:'own-s1',unseenIncomingLikeCount:1}});
 assert.equal(profile().pendingIncomingLikeCount,3);assert.equal(profile().unseenIncomingLikeCount,1);assert.equal(m.incomingLikes().items.find(row=>row.incomingDecisionId==='painted').incomingSeenAt,t.at);assert.equal(m.incomingLikes().items.find(row=>row.incomingDecisionId==='unpainted').incomingSeenAt,null);
 const after=m.getState();assert.equal(after.credits,before.credits);assert.deepEqual(after.active,before.active);assert.deepEqual(after.ledger,before.ledger);assert.equal(after.unreadNotificationCount,before.unreadNotificationCount);assert.equal(after.newNotificationCount,before.newNotificationCount);
 const notification=m.notifications().items.find(row=>row.kind==='incoming_like'&&row.target?.propertyId==='p2');assert.ok(notification);m.markNotificationRead(notification.id);assert.equal(profile().unseenIncomingLikeCount,1,'Reading a notification does not read the separate pending card');
 const raw=JSON.parse(t.memory.getItem(STORAGE_KEY));raw.userId='u1';raw.active={kind:'property',id:'p1'};t.memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 const sender=createModel(t.memory,()=>t.at).getState().decisions.find(row=>row.id==='painted');assert.equal(Object.hasOwn(sender,'recipientSeenAt'),false,'The recipient receipt is private to the target, not a sender read-status feature');
});
test('incoming receipt replays preserve first timestamps, current decisions and captured active/account boundaries across stale tabs',()=>{
 const t=unseenIncomingFixture(),stale=createModel(t.memory,()=> '2026-12-14T10:00:00.000Z');
 t.model.markIncomingLikesSeen('search','own-s1',['painted']);assert.deepEqual(stale.markIncomingLikesSeen('search','own-s1',['painted']).items,[{id:'painted',seenAt:t.at}]);
 const responder=createModel(t.memory,()=>t.at),card=responder.incomingLikes().items.find(row=>row.incomingDecisionId==='unpainted');responder.decide(card,false,{listingKey:card.publicListingKey});
 assert.deepEqual(stale.markIncomingLikesSeen('search','own-s1',['unpainted']).items,[]);assert.ok(JSON.parse(t.memory.getItem(STORAGE_KEY)).decisions.some(row=>row.propertyId===card.pair.propertyId&&row.actorKind==='search'&&row.liked===false),'A stale tab never resurrects an interest already answered elsewhere');
 const switching=createModel(t.memory,()=>t.at);switching.activate('search','own-s2');const switched=t.memory.getItem(STORAGE_KEY);assert.throws(()=>stale.markIncomingLikesSeen('search','own-s1',['painted']),error=>error.status===409);assert.equal(t.memory.getItem(STORAGE_KEY),switched);
 const other=JSON.parse(switched);other.userId='u1';other.active={kind:'property',id:'p1'};t.memory.setItem(STORAGE_KEY,JSON.stringify(other));const otherAccount=t.memory.getItem(STORAGE_KEY);assert.throws(()=>stale.markIncomingLikesSeen('search','own-s1',['painted']),error=>error.status===409);assert.equal(t.memory.getItem(STORAGE_KEY),otherAccount);
});
test('incoming receipts reject invalid or cancelled snapshots and failed storage cannot acknowledge a card',()=>{
 const t=unseenIncomingFixture(),m=t.model,saved=t.memory.getItem(STORAGE_KEY),before=m.getState();
 for(const args of [['other','own-s1',['painted']],['search','',['painted']],['search','own-s1',null],['search','own-s1',[null]],['search','own-s1',['']],['search','own-s1',Array(501).fill('painted')]])assert.throws(()=>m.markIncomingLikesSeen(...args),/500/);
 const controller=new AbortController();controller.abort();assert.throws(()=>m.markIncomingLikesSeen('search','own-s1',['painted'],{signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(t.memory.getItem(STORAGE_KEY),saved);
 const write=t.memory.setItem;t.memory.setItem=()=>{throw new Error('full');};assert.throws(()=>m.markIncomingLikesSeen('search','own-s1',['painted']),/tárhely/);assert.equal(t.memory.getItem(STORAGE_KEY),saved);assert.deepEqual(m.getState(),before);t.memory.setItem=write;
});
test('conversation totals count nonempty chats once and remain distinct from unread messages and unseen matches',()=>{
 const m=setup();
 const active=()=>m.getState().profileActivity.find(row=>row.id==='own-s1');assert.equal(active().totalMatchCount,3);assert.equal(active().conversationCount,1);assert.equal(active().unreadMessageCount,1);
 m.markRead('m1',m.matches().find(row=>row.id==='m1').messages.map(row=>row.id));assert.equal(active().unreadMessageCount,0);assert.equal(active().conversationCount,1);
 m.sendMessage('m2','Egy új beszélgetés első üzenete.');m.sendMessage('m2','Ugyanannak a beszélgetésnek egy újabb üzenete.');assert.equal(active().conversationCount,2);assert.equal(active().totalMatchCount,3);
 m.markMatchesSeen(['m1','m2','m3']);assert.equal(active().unseenMatchCount,0);assert.equal(active().totalMatchCount,3);assert.equal(active().conversationCount,2);
});
test('seller-side search impressions count actual viewers once across owned properties and keep the first viewed pair',()=>{
 const memory=store(),at='2026-12-13T10:00:00.000Z';createModel(memory,()=>at).buyDemoCredits(1);const raw=JSON.parse(memory.getItem(STORAGE_KEY)),source=raw.properties.find(row=>row.id==='own-p1');
 raw.properties.push({...source,id:'second-own-property'});raw.matches=[];raw.decisions=[];raw.searchImpressions=[];raw.active={kind:'property',id:'own-p1'};memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 const m=createModel(memory,()=>at),before=memory.getItem(STORAGE_KEY);m.feed();m.recommendations();assert.equal(memory.getItem(STORAGE_KEY),before,'Background candidates are never inferred as search impressions');
 assert.deepEqual(m.recordImpression('own-p1','s1'),{recorded:true});assert.deepEqual(m.recordImpression('own-p1','s1'),{recorded:false});m.activate('property','second-own-property');assert.deepEqual(m.recordImpression('second-own-property','s1'),{recorded:false});
 const stored=JSON.parse(memory.getItem(STORAGE_KEY));assert.equal(stored.searchImpressions.length,1);assert.equal(stored.searchImpressions[0].propertyId,'own-p1');assert.equal(stored.propertyImpressions.length,0);assert.throws(()=>m.recordImpression('p1','s1'));assert.throws(()=>m.recordImpression('second-own-property','own-s1'));
 stored.userId='u1';stored.active={kind:'search',id:'s1'};memory.setItem(STORAGE_KEY,JSON.stringify(stored));assert.equal(createModel(memory,()=>at).getSearchInsights('s1').stats.uniqueViewers,1);
});
test('search statistics use viewer people and owner perspective, exclude unseen match viewers, and never expose property or contact records',()=>{
 const memory=store(),at='2026-12-13T10:00:00.000Z';createModel(memory,()=>at).buyDemoCredits(1);const raw=JSON.parse(memory.getItem(STORAGE_KEY)),base=raw.properties[0];
 raw.properties=[{...base,id:'p-a1',ownerId:'u1'},{...base,id:'p-a2',ownerId:'u1'},{...base,id:'p-b',ownerId:'u2'},{...base,id:'p-unseen',ownerId:'u6'}];
 raw.decisions=[{id:'seller-a1',propertyId:'p-a1',searchId:'own-s1',actorKind:'property',liked:true},{id:'seller-a2',propertyId:'p-a2',searchId:'own-s1',actorKind:'property',liked:true},{id:'seller-b',propertyId:'p-b',searchId:'own-s1',actorKind:'property',liked:true},{id:'buyer-a1',propertyId:'p-a1',searchId:'own-s1',actorKind:'search',liked:true},{id:'buyer-a2',propertyId:'p-a2',searchId:'own-s1',actorKind:'search',liked:true}];
 raw.searchImpressions=['u1','u3','u4'].map((viewerUserId,index)=>({id:'view-'+index,searchRequestId:'own-s1',propertyId:'p-a1',viewerUserId,createdAt:at}));raw.matches=[{id:'match-a1',propertyId:'p-a1',searchId:'own-s1',messages:[]},{id:'match-a2',propertyId:'p-a2',searchId:'own-s1',messages:[]},{id:'match-unseen',propertyId:'p-unseen',searchId:'own-s1',messages:[]}];memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 const m=createModel(memory,()=>at),before=memory.getItem(STORAGE_KEY),result=m.getSearchInsights('own-s1');assert.deepEqual(result,{searchRequestId:'own-s1',stats:{uniqueViewers:3,sellerLikes:2,buyerLikes:2,matchedViewers:1,matchRate:33.3}});assert.equal(memory.getItem(STORAGE_KEY),before);assert.doesNotMatch(JSON.stringify(result),/ownerId|viewerUserId|propertyId|email|phone|feedback/);
 assert.throws(()=>m.getSearchInsights('s1'),/nem található/);const controller=new AbortController();controller.abort();assert.throws(()=>m.getSearchInsights('own-s1',{signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');
});

test('paid photo places cost one credit each, retain stable identity on reorder and expire after six calendar months',()=>{
 const memory=store();let at='2027-08-31T12:15:16.000Z';const m=createModel(memory,()=>at),before=m.getState(),base=before.properties[0],images=Array.from({length:12},(_,i)=>`https://photos.example.test/linear-${i}.webp`);
 const saved=m.saveEntity('property',{...base,title:'Tizenkét fényképes lakás',images,photoCapacity:12,photoPurchaseCredits:2});
 assert.equal(saved.photoSlots.length,2);assert.equal(saved.photoCapacity,12);assert.equal(saved.availablePhotoSlots,0);assert.equal(saved.expiredPhotoCount,0);assert.equal(m.getState().credits,before.credits-2);
 for(const slot of saved.photoSlots){assert.equal(slot.expiresAt,'2028-02-29T12:15:16.000Z');assert.equal(slot.expired,false);assert.equal(slot.isFree,false);}
 const paid=saved.photoSlots[0],reordered=[paid.url,...images.filter(url=>url!==paid.url)],edited=m.saveEntity('property',{...saved,images:reordered},saved.id);
 assert.equal(edited.images[0],paid.url);assert.equal(edited.photoSlots.find(slot=>slot.id===paid.id).url,paid.url);assert.equal(m.getState().credits,before.credits-2,'Moving a paid photo into the first ten does not buy or free another place');
 const emptied=m.saveEntity('property',{...edited,images:reordered.filter(url=>url!==paid.url),photoCapacity:11},saved.id);
 assert.equal(emptied.photoCapacity,12);assert.equal(emptied.availablePhotoSlots,1);assert.equal(emptied.photoSlots.find(slot=>slot.id===paid.id).url,null);
 const replaced=m.saveEntity('property',{...emptied,images:[...emptied.images,'https://photos.example.test/replacement.webp']},saved.id);
 assert.equal(replaced.photoSlots.find(slot=>slot.id===paid.id).expiresAt,paid.expiresAt);assert.equal(replaced.photoSlots.find(slot=>slot.id===paid.id).url,'https://photos.example.test/replacement.webp');assert.equal(m.getState().credits,before.credits-2);
 at=paid.expiresAt;const expired=m.getState().properties.find(property=>property.id===saved.id);
 assert.equal(expired.photoCapacity,10);assert.equal(expired.expiredPhotoCount,2);assert.equal(expired.images.length,12,'Owner keeps expired originals during the grace period');assert.equal(m.notifications().items.filter(item=>item.kind==='photo_expired').length,2);
 m.getState();m.notifications();assert.equal(m.notifications().items.filter(item=>item.kind==='photo_expired').length,2,'Each paid term emits one durable expiry notification');
 const notification=m.notifications().items.find(item=>item.kind==='photo_expired'),context=m.getNotificationContext(notification.id);assert.equal(context.available,true);assert.equal(context.target.page,'photos');assert.equal(context.target.propertyId,saved.id);
});

test('expired photo places are hidden in foreign recommendations and exact detail comparisons while owners retain them',()=>{
 const memory=store();let at='2026-12-14T12:00:00.000Z';const seed=createModel(memory,()=>at);seed.activate('search','own-s1');const raw=JSON.parse(memory.getItem(STORAGE_KEY)),property=raw.properties.find(item=>item.id==='p1'),images=Array.from({length:11},(_,i)=>`https://photos.example.test/privacy-${i}.webp`);
 property.images=images;property.photoSlots=[{id:'expired-foreign-slot',url:images[0],expiresAt:at}];memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 const m=createModel(memory,()=>at),card=m.feed().find(item=>item.id==='p1');assert.ok(card);assert.deepEqual(card.images,images.slice(1));assert.equal(Object.hasOwn(card,'photoSlots'),false);assert.equal(Object.hasOwn(card,'expiredPhotoCount'),false);
 const detail=m.getListingContext('property',card.publicListingKey);assert.deepEqual(detail.item.images,images.slice(1));assert.equal(Object.hasOwn(detail.item,'photoSlots'),false);
 const historical=m.decide(card,true).match;assert.ok(historical);assert.deepEqual(historical.property.images,images.slice(1),'Conversation and match cards cannot resurrect expired paid images');
 const stored=JSON.parse(memory.getItem(STORAGE_KEY));assert.equal(stored.properties.find(item=>item.id==='p1').images.length,11,'Foreign views do not remove originals inside the grace period');
});

test('renewing an expired photo is owner-bound, charged once across tabs and grants a new six-month term',()=>{
 const memory=store();let at='2027-01-31T12:00:00.000Z';const m=createModel(memory,()=>at),before=m.getState(),base=before.properties[0],images=Array.from({length:11},(_,i)=>`https://photos.example.test/renew-${i}.webp`),saved=m.saveEntity('property',{...base,title:'Újravásárolható fénykép',images,photoCapacity:11,photoPurchaseCredits:1}),slot=saved.photoSlots[0],requestId='d246c23d-324d-4c3f-a8f7-808e5f112eba';
 assert.throws(()=>m.renewPropertyPhotoSlot(saved.id,slot.id,{requestId}),/nem vásárolható/);
 at='2027-08-01T12:00:00.000Z';const freshTab=createModel(memory,()=>at),receipt=m.renewPropertyPhotoSlot(saved.id,slot.id,{requestId});
 assert.equal(receipt.charged,1);assert.equal(receipt.credits,before.credits-2);assert.equal(receipt.slot.expiresAt,'2028-02-01T12:00:00.000Z');assert.equal(receipt.property.expiredPhotoCount,0);
 const replay=freshTab.renewPropertyPhotoSlot(saved.id,slot.id,{requestId});assert.equal(replay.slot.expiresAt,receipt.slot.expiresAt);assert.equal(freshTab.getState().credits,before.credits-2);assert.equal(freshTab.getState().ledger.filter(row=>row.type==='photo_renewal').length,1);
 assert.throws(()=>freshTab.renewPropertyPhotoSlot('p1',slot.id,{requestId:'eedf2693-0cc6-43d1-b6f8-b1e3ba80c546'}),/nem szerkeszthető/);
 assert.throws(()=>freshTab.renewPropertyPhotoSlot(saved.id,'another-slot',{requestId}),/másik fénykép/);
});

test('expired empty paid places disappear immediately and occupied photos are permanently removed after fourteen days',()=>{
 const memory=store();let at='2027-01-31T12:00:00.000Z';const m=createModel(memory,()=>at),base=m.getState().properties[0],images=Array.from({length:12},(_,i)=>`https://photos.example.test/purge-${i}.webp`),saved=m.saveEntity('property',{...base,title:'Lejáró fényképek',images,photoCapacity:12,photoPurchaseCredits:2}),first=saved.photoSlots[0],second=saved.photoSlots[1];
 const edited=m.saveEntity('property',{...saved,images:images.filter(url=>url!==second.url)},saved.id);assert.equal(edited.photoSlots.length,2);assert.equal(edited.availablePhotoSlots,1);
 at=first.expiresAt;const expired=m.getState().properties.find(property=>property.id===saved.id);assert.equal(expired.photoSlots.length,1);assert.equal(expired.photoSlots[0].id,first.id);assert.equal(expired.expiredPhotoCount,1);
 at=new Date(Date.parse(first.expiresAt)+14*86400000).toISOString();const purged=m.getState().properties.find(property=>property.id===saved.id);assert.equal(purged.photoSlots.length,0);assert.equal(purged.photoCapacity,10);assert.equal(purged.expiredPhotoCount,0);assert.equal(purged.images.includes(first.url),false);
 assert.throws(()=>m.renewPropertyPhotoSlot(saved.id,first.id,{requestId:'760c3845-90d9-43db-a7bb-1f54cdcbb1f4'}),/nem vásárolható/);
});

test('photo renewal and new paid selections roll back fully when credits are unavailable',()=>{
 const memory=store();let at='2027-01-01T12:00:00.000Z';const seed=createModel(memory,()=>at),base=seed.getState().properties[0],images=Array.from({length:11},(_,i)=>`https://photos.example.test/empty-${i}.webp`),saved=seed.saveEntity('property',{...base,title:'Elfogyott kreditek',images,photoCapacity:11,photoPurchaseCredits:1}),raw=JSON.parse(memory.getItem(STORAGE_KEY));raw.credits=0;memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 at=saved.photoSlots[0].expiresAt;const m=createModel(memory,()=>at),before=m.getState(),snapshot=memory.getItem(STORAGE_KEY);
 assert.throws(()=>m.renewPropertyPhotoSlot(saved.id,saved.photoSlots[0].id,{requestId:'5454357d-7f51-4c9f-bfee-d5d8a32294ca'}),error=>error.status===402);assert.equal(memory.getItem(STORAGE_KEY),snapshot);
 assert.throws(()=>m.saveEntity('property',{...before.properties[0],title:'Új fizetett kép',images,photoCapacity:11,photoPurchaseCredits:1}),error=>error.status===402);assert.equal(m.getState().credits,0);assert.equal(memory.getItem(STORAGE_KEY),snapshot);
});

test('expiry during an edit cannot turn a previously free slot reuse into an unapproved debit',()=>{
 const memory=store();let at='2027-01-01T10:00:00.000Z';const m=createModel(memory,()=>at),base=m.getState().properties[0],images=Array.from({length:11},(_,i)=>`https://photos.example.test/consent-${i}.webp`);
 const paid=m.saveEntity('property',{...base,title:'Fénykép jóváhagyási próba',images,photoCapacity:11,photoPurchaseCredits:1}),slot=paid.photoSlots[0],empty=m.saveEntity('property',{...paid,images:images.slice(0,10)},paid.id),balance=m.getState().credits;
 assert.equal(empty.availablePhotoSlots,1);at=slot.expiresAt;const before=m.getState(),snapshot=memory.getItem(STORAGE_KEY),replacement=[...images.slice(0,10),'https://photos.example.test/new-after-expiry.webp'];
 assert.throws(()=>m.saveEntity('property',{...empty,images:replacement,photoCapacity:11,photoPurchaseCredits:0},paid.id),error=>error.status===409);assert.equal(memory.getItem(STORAGE_KEY),snapshot);assert.equal(m.getState().credits,balance);
 const accepted=m.saveEntity('property',{...before.properties.find(property=>property.id===paid.id),images:replacement,photoCapacity:11,photoPurchaseCredits:1},paid.id);assert.equal(accepted.photoSlots.length,1);assert.equal(m.getState().credits,balance-1);
});

test('built-in demo properties use source-backed complete addresses and the matching source point and memberships',()=>{
 const storage=store(),model=createModel(storage);model.buyDemoCredits(1);const raw=JSON.parse(storage.getItem(STORAGE_KEY));
 assert.ok(raw.properties.length>=12);
 for(const property of raw.properties){
  const address=property.addressDetails,source=demoPropertyAddresses.find(row=>row.locationId===property.locationId&&row.streetId===address.streetId&&row.houseNumber===address.houseNumber&&row.latitude===address.latitude&&row.longitude===address.longitude);
  assert.ok(source,property.id+' must use one actual address/point pair, not independently invented parts');
  assert.equal(getLocation(address.streetId)?.streetName,address.street);assert.equal(address.postalCode,source.postalCode);
  assert.deepEqual(property.neighborhoodIds,source.neighborhoodIds);
  assert.doesNotMatch(address.street+' '+address.houseNumber,/99999|fiktív|OTTHONRA TEST/i);
 }
});

test('demo land profiles save, reload, edit and switch type without residential requirements or stale land facts',()=>{
 const memory=store(),m=createModel(memory),data={...exactAddress,title:'Közműves építési telek',locationId:'city:Debrecen',type:'Telek',price:25,area:850,landType:'Lakóövezeti telek',landPosition:'Belterület',landZone:'Lke',maxBuildability:30,maxBuildingHeight:7.5,landElectricity:'plot',landWater:'street',landGas:'none',rooms:-1,condition:'invalid',floor:'invalid'};
 const p=m.saveEntity('property',data);assert.deepEqual([p.rooms,p.wholeRooms,p.halfRooms,p.condition,p.floor,p.lotArea],[0,null,null,'',null,null]);
 const loaded=createModel(memory).getState().properties.find(item=>item.id===p.id);assert.equal(loaded.landType,data.landType);assert.equal(loaded.maxBuildability,30);
 const q=m.saveEntity('search',{title:'Telket keresek',type:'Telek',locationIds:['city:Debrecen'],maxPrice:40,minArea:700,landTypes:[data.landType],landElectricityOptions:['plot','street'],minBuildability:25,minBuildingHeight:6,minRooms:4,conditions:['invalid'],floors:['invalid']});assert.equal(isCompatible({...p,ownerId:'another'},q),true);assert.equal(q.minRooms,null);assert.deepEqual(q.conditions,[]);
 const changed=m.saveEntity('property',{...exactAddress,...p,type:'Lakás',rooms:2,wholeRooms:2,halfRooms:0,condition:'Jó',floor:1,buildingFloors:3,street:'Fiktív teszt utca',houseNumber:'12',postalCode:'1234'},p.id);assert.equal(changed.landType,'');assert.equal(changed.maxBuildability,null);
 assert.ok(m.getState().searches.some(item=>item.type==='Telek'));assert.ok(demoLanding().properties.some(item=>item.type==='Telek'));
});

test('map-only land validation and saves use selected-town polygons without postal lookup or invented coordinates',async()=>{
 const memory=store(),town='city:Debrecen',neighborhood=locations.find(place=>place.kind==='neighborhood'&&place.city==='Debrecen'),loads=[];
 const townShape={west:21.4,east:21.9,south:47.4,north:47.7},localShape={west:21.6,east:21.7,south:47.5,north:47.6};
 const geographyLoader=async ids=>{loads.push([...ids]);return {geometries:new Map([[town,townShape],[neighborhood.id,localShape]]),distance:([lon,lat],box)=>lon>=box.west&&lon<=box.east&&lat>=box.south&&lat<=box.north?0:1};};
 const m=createModel(memory,()=>new Date('2026-10-31T12:00:00Z').toISOString(),{geographyLoader,streetLoader:async()=>{throw new Error('Postal catalogue must not load for map-only land');}});
 const input={title:'Külterületi telek a város szélén',type:'Telek',locationId:town,price:25,area:800,noPostalAddress:true,mapLatitude:'47.53',mapLongitude:'21.63',street:'STALE STREET',streetId:'stale',houseNumber:'STALE HOUSE',postalCode:'bad',latitude:1,longitude:2,provider:'PRIVATE'};
 const address=await m.validatePropertyAddress(input);assert.equal(address.noPostalAddress,true);assert.equal(address.mapLatitude,47.53);assert.equal(address.mapLongitude,21.63);assert.equal(address.streetId,null);
 assert.equal(loads.length,1);assert.ok(loads[0].includes(town));assert.ok(loads[0].includes(neighborhood.id));assert.equal(loads[0].some(id=>id.startsWith('street:')),false);
 const request='bb853da8-ac30-4b3d-8d3c-a6d348ffda09',saved=await m.saveEntity('property',input,undefined,{creationRequestId:request});
 assert.equal(loads.length,1,'Step validation supplies the same bounded geometry evidence to the final save');
 assert.equal(saved.address,'');assert.equal(saved.hideStreet,true);assert.equal(saved.hideHouseNumber,true);assert.deepEqual(saved.neighborhoodIds,[neighborhood.id]);
 assert.equal(saved.addressDetails.noPostalAddress,true);assert.equal(saved.addressDetails.latitude,47.53);assert.equal(saved.addressDetails.longitude,21.63);assert.equal(saved.addressDetails.provider,'manual-map');assert.equal(saved.addressDetails.quality,'USER_SELECTED');
 for(const field of ['street','houseNumber','postalCode'])assert.equal(saved.addressDetails[field],'');assert.equal(saved.addressDetails.streetId,null);
 for(const field of ['noPostalAddress','mapLatitude','mapLongitude','latitude','longitude','provider','street'])assert.equal(Object.hasOwn(saved,field),false,field);
 const reloaded=createModel(memory,undefined,{geographyLoader:async()=>{throw new Error('Receipt replay and unchanged points need no geometry reload');}});
 const own=reloaded.getState().properties.find(property=>property.id===saved.id);assert.deepEqual(own.addressDetails,saved.addressDetails);assert.deepEqual(own.neighborhoodIds,[neighborhood.id]);
 assert.equal((await reloaded.saveEntity('property',input,undefined,{creationRequestId:request})).id,saved.id);
 const edited=await reloaded.saveEntity('property',{title:'Változatlan helyszínű telek',price:26},saved.id);assert.equal(edited.addressDetails.latitude,47.53);assert.equal(edited.addressDetails.longitude,21.63);
 assert.throws(()=>reloaded.saveEntity('property',{noPostalAddress:false},saved.id),/utcáját és házszámát/);
 const restored=await reloaded.saveEntity('property',{noPostalAddress:false,street:'Böszörményi út',houseNumber:'1',postalCode:'4027'},saved.id);assert.equal(restored.addressDetails.noPostalAddress,undefined);assert.equal(restored.addressDetails.latitude,null);assert.equal(restored.addressDetails.longitude,null);assert.equal(restored.addressDetails.geocodingStatus,'demo-unverified');
});

test('map-only demo properties remain private in foreign recommendations and source data',async()=>{
 const memory=store(),town='city:Debrecen',geographyLoader=async()=>({geometries:new Map([[town,{}]]),distance:()=>0}),m=createModel(memory,undefined,{geographyLoader});
 const property=await m.saveEntity('property',{title:'Térképen megadott eladó telek',type:'Telek',locationId:town,price:25,area:800,noPostalAddress:true,mapLatitude:47.53,mapLongitude:21.63});
 const query=m.saveEntity('search',{title:'Debreceni telket keresek',type:'Telek',locationIds:[town],maxPrice:30,minArea:700});m.activate('search',query.id);
 const raw=JSON.parse(memory.getItem(STORAGE_KEY));raw.properties.find(item=>item.id===property.id).ownerId='u1';memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 const viewer=createModel(memory,undefined,{geographyLoader}),foreign=viewer.feed().find(item=>item.id===property.id);assert.ok(foreign);
 for(const field of ['addressDetails','latitude','longitude','mapLatitude','mapLongitude','noPostalAddress','streetId'])assert.equal(Object.hasOwn(foreign,field),false,field);
 assert.equal(foreign.address,'');assert.equal(foreign.hideStreet,true);
 const detail=viewer.getListingContext('property',foreign.publicListingKey);assert.ok(detail.item);assert.doesNotMatch(JSON.stringify(detail),/mapLatitude|mapLongitude|addressDetails|manual-map|USER_SELECTED/);
});

test('map-only demo validation rejects wrong towns and missing geometry before saving and honors cancellation',async()=>{
 const town='city:Debrecen',input={title:'Térképes telek',type:'Telek',locationId:town,price:25,area:800,noPostalAddress:true,mapLatitude:47.53,mapLongitude:21.63};
 for(const loaded of [null,{geometries:new Map(),distance:()=>0},{geometries:new Map([[town,{}]]),distance:()=>1}]){
  const memory=store(),m=createModel(memory,undefined,{geographyLoader:async()=>loaded});m.activate('search',m.getState().active.id);const before=memory.getItem(STORAGE_KEY);
  await assert.rejects(m.validatePropertyAddress(input),/település/);await assert.rejects(async()=>m.saveEntity('property',input),/település/);assert.equal(memory.getItem(STORAGE_KEY),before);
 }
 let release,count=0;const m=createModel(store(),undefined,{geographyLoader:async()=>{count++;return await new Promise(resolve=>{release=resolve;});}}),controller=new AbortController();
 const pending=m.validatePropertyAddress(input,{signal:controller.signal});controller.abort();release({geometries:new Map([[town,{}]]),distance:()=>0});await assert.rejects(pending,error=>error.code==='API_READ_CANCELLED');assert.equal(count,1);
 await assert.rejects(m.validatePropertyAddress(input,{signal:controller.signal}),error=>error.code==='API_READ_CANCELLED');assert.equal(count,1);
 for(const invalid of [{...input,mapLatitude:''},{...input,mapLongitude:null},{...input,type:'Ház',lotArea:800}])await assert.rejects(async()=>m.saveEntity('property',invalid),/térkép|telek/);
});

test('commercial profiles save and reload optional floors and subtypes without retaining room data',()=>{
 const memory=store(),m=createModel(memory),data={...exactAddress,title:'Csendes udvari üzlethelyiség',type:'Üzlethelyiség',commercialType:'Udvarban található',locationId:'city:Debrecen',price:30,area:55,floor:null,buildingFloors:null,rooms:'bad',wholeRooms:-2};
 const property=m.saveEntity('property',data);assert.equal(property.commercialType,data.commercialType);assert.deepEqual([property.rooms,property.wholeRooms,property.halfRooms,property.floor,property.buildingFloors],[0,null,null,null,null]);
 const search=m.saveEntity('search',{title:'Üzletet keresek Debrecenben',type:data.type,locationIds:[data.locationId],commercialTypes:[data.commercialType,'Egyéb'],maxPrice:40,minArea:40,minRooms:'bad',maxRooms:-3});assert.equal(search.minRooms,null);assert.equal(search.maxRooms,null);assert.equal(isCompatible({...property,ownerId:'another'},search),true);
 const reloaded=createModel(memory).getState();assert.equal(reloaded.properties.find(item=>item.id===property.id).commercialType,data.commercialType);assert.deepEqual(reloaded.searches.find(item=>item.id===search.id).commercialTypes,[data.commercialType,'Egyéb']);
 const home=m.saveEntity('property',{...data,type:'Lakás',floor:0,buildingFloors:3,rooms:2,wholeRooms:2,halfRooms:0},property.id);assert.equal(home.commercialType,'');assert.equal(home.rooms,2);
});

test('expired requests can be resent in a fresh charged round with immutable replay and one refund per original round',()=>{
 const t=refundFixture(),key='cfca6d4c-e23f-4d4a-9b1d-0616ec9a7111',before=t.m.getListingContext('search',t.item.publicListingKey);
 assert.equal(before.item.myDecisionId,t.decision.id);assert.equal(before.item.myDecisionAt,REFUND_START);
 assert.throws(()=>t.m.changeDecision(before.item,'resend',{requestId:key}),error=>error.status===409);
 t.setClock(REFUND_DEADLINE);const expired=t.m.getListingContext('search',t.item.publicListingKey),refunded=t.m.getState().credits;
 const result=t.m.changeDecision(expired.item,'resend',{requestId:key});
 assert.equal(result.charged,2);assert.equal(result.credits,refunded-2);assert.equal(result.sourceDecisionId,t.decision.id);assert.notEqual(result.decisionId,t.decision.id);assert.equal(result.myDecisionId,result.decisionId);assert.equal(result.myDecision,'liked');assert.equal(result.decidedAt,REFUND_DEADLINE);
 assert.deepEqual(t.m.changeDecision(expired.item,'resend',{requestId:key}),{...result,recorded:false,charged:0});
 assert.deepEqual(t.reload().changeDecision(expired.item,'resend',{requestId:key}),{...result,recorded:false,charged:0},'A new tab replays the same acknowledged action without a fresh charge');
 assert.equal(refunds(t.m).length,1);const state=t.m.getState(),old=state.decisions.find(row=>row.id===t.decision.id),current=state.decisions.find(row=>row.id===result.decisionId);
 assert.equal(old.createdAt,REFUND_START);assert.equal(old.retiredAt,REFUND_DEADLINE);assert.equal(current.createdAt,REFUND_DEADLINE);assert.equal(current.retiredAt??null,null);assert.equal(t.m.outgoingRequests().items.filter(row=>row.id===t.item.id).length,1);
 assert.equal(t.m.getListingContext('search',t.item.publicListingKey).item.myDecisionId,result.decisionId);
 const raw=JSON.parse(t.storage.getItem(STORAGE_KEY));assert.doesNotMatch(JSON.stringify(raw.decisionChangeReceipts),/email|phone|addressDetails/,'Stable action audit does not copy contact or private entity data');
 const receiverMemory=store(),search=raw.searches.find(row=>row.id===t.item.pair.searchId),receiverState={...raw,userId:search.ownerId,active:{kind:'search',id:search.id}};receiverMemory.setItem(STORAGE_KEY,JSON.stringify(receiverState));const receiver=createModel(receiverMemory,()=>REFUND_DEADLINE),oldNotice=raw.notifications.find(row=>row.kind==='incoming_like'&&row.decisionId===t.decision.id),newNotice=raw.notifications.find(row=>row.kind==='incoming_like'&&row.decisionId===result.decisionId);assert.ok(oldNotice);assert.ok(newNotice);assert.equal(receiver.getNotificationContext(oldNotice.id).available,false,'A retired request notification cannot silently open its replacement');assert.equal(receiver.getNotificationContext(newNotice.id).available,true);
 assert.throws(()=>t.m.changeDecision(expired.item,'release',{requestId:key}),error=>error.status===409);
 t.setClock('2026-11-29T12:00:00.000Z');assert.equal(refunds(t.reload()).length,2,'Each unanswered paid round has its own exactly-once refund');
});

test('accepting a current rejection uses ordinary seller, private buyer and agent buyer costs',()=>{
 for(const [kind,accountType,cost]of [['search','private',0],['search','agent',1],['property','private',2]]){
  const memory=store(),at='2026-11-01T12:00:00.000Z';let m=createModel(memory,()=>at);m.buyDemoCredits(10);if(kind==='property')m.activate(kind,'own-p1');
  const raw=JSON.parse(memory.getItem(STORAGE_KEY));raw.users.find(row=>row.id===raw.userId).accountType=accountType;memory.setItem(STORAGE_KEY,JSON.stringify(raw));m=createModel(memory,()=>at);
  const incoming=m.feed().find(row=>row.likedYou);assert.ok(incoming);m.decide(incoming,false);const context=m.getListingContext(incoming.kind,incoming.publicListingKey),balance=m.getState().credits;
  assert.equal(context.item.myDecision,'passed');assert.equal(context.item.oppositeDecisionLiked,true);assert.equal(m.incomingLikes().items.find(row=>row.id===incoming.id).status,'rejected');
  const receipt=m.changeDecision(context.item,'accept',{requestId:'cfca6d4c-e23f-4d4a-9b1d-0616ec9a7112'});assert.equal(receipt.charged,cost);assert.equal(receipt.credits,balance-cost);assert.equal(receipt.matchCreated,true);assert.ok(receipt.match.partner.email);assert.equal(m.recommendations({reviewRejected:true}).items.some(row=>row.id===incoming.id),false);
  assert.throws(()=>m.changeDecision(context.item,'accept',{requestId:'cfca6d4c-e23f-4d4a-9b1d-0616ec9a7113'}),error=>error.status===409);
 }
});

test('a rejected recipient can release after expiry and later accept the original positive consent',()=>{
 const memory=store();let at='2026-11-01T12:00:00.000Z';const m=createModel(memory,()=>at),incoming=m.feed().find(row=>row.likedYou),first=m.decide(incoming,false),context=m.getListingContext(incoming.kind,incoming.publicListingKey),key='cfca6d4c-e23f-4d4a-9b1d-0616ec9a7114';
 assert.throws(()=>m.changeDecision(context.item,'release',{requestId:key}),error=>error.status===409);
 at='2026-11-16T12:00:00.000Z';assert.throws(()=>m.changeDecision(context.item,'accept',{requestId:key}),error=>error.status===409);
 const receipt=m.changeDecision(context.item,'release',{requestId:key});assert.equal(receipt.myDecision,null);assert.equal(receipt.decisionId,null);assert.equal(receipt.charged,0);assert.equal(receipt.myDecisionAt,null);
 assert.deepEqual(m.changeDecision(context.item,'release',{requestId:key}),{...receipt,recorded:false});assert.equal(m.getState().decisions.find(row=>row.id===first.decisionId).retiredAt,at);
 const released=m.getListingContext(incoming.kind,incoming.publicListingKey);assert.equal(released.myDecision,null);assert.equal(released.canDecide,true);assert.equal(released.item.oppositeDecisionLiked,true);assert.equal(released.item.incomingDecisionId,incoming.incomingDecisionId);
 assert.equal(m.decide(released.item,true,{listingKey:incoming.publicListingKey}).matchCreated,true,'Late ordinary interest can still use the original sender consent');
});

test('a current opposite rejection blocks resend until explicitly released and its retired reply does not poison the new round refund',()=>{
 const t=refundFixture(),raw=JSON.parse(t.storage.getItem(STORAGE_KEY)),search=raw.searches.find(row=>row.id===t.item.pair.searchId);
 raw.decisions.push({id:'rejected-original-round',actorKind:'search',actorId:search.id,...t.item.pair,liked:false,charged:0,createdAt:'2026-11-02T12:00:00.000Z'});
 t.storage.setItem(STORAGE_KEY,JSON.stringify(raw));t.setClock('2026-11-16T12:00:00.000Z');let sender=t.reload(),context=sender.getListingContext('search',t.item.publicListingKey);
 assert.equal(context.item.oppositeDecisionLiked,false);assert.throws(()=>sender.changeDecision(context.item,'resend',{requestId:'cfca6d4c-e23f-4d4a-9b1d-0616ec9a7115'}),error=>error.status===409);assert.equal(refunds(sender).length,0,'A timely rejection answered the original round');
 let state=JSON.parse(t.storage.getItem(STORAGE_KEY));state.userId=search.ownerId;state.active={kind:'search',id:search.id};t.storage.setItem(STORAGE_KEY,JSON.stringify(state));const receiver=t.reload(),incoming=receiver.getListingContext('property',context.active.publicListingKey);
 receiver.changeDecision(incoming.item,'release',{requestId:'cfca6d4c-e23f-4d4a-9b1d-0616ec9a7116'});
 state=JSON.parse(t.storage.getItem(STORAGE_KEY));state.userId=raw.userId;state.active=raw.active;t.storage.setItem(STORAGE_KEY,JSON.stringify(state));t.setClock('2026-11-16T12:00:00.001Z');sender=t.reload();context=sender.getListingContext('search',t.item.publicListingKey);const resend=sender.changeDecision(context.item,'resend',{requestId:'cfca6d4c-e23f-4d4a-9b1d-0616ec9a7117'});assert.equal(resend.charged,2);
 t.setClock('2026-11-30T12:00:00.001Z');const later=t.reload();assert.equal(refunds(later).length,1);assert.equal(refunds(later)[0].decisionId,resend.decisionId);
});

test('rejected discovery reuses hard gates and current metadata while released decisions return to ordinary recommendations',()=>{
 const memory=store(),m=createModel(memory,()=>REFUND_START),item=m.feed().find(row=>!row.likedYou);m.decide(item,false);
 let page=m.recommendations({reviewRejected:true});assert.equal(page.reviewRejected,true);assert.equal(page.hasJudged,true);assert.equal(page.hasRejected,true);assert.equal(page.items.length,1);assert.equal(page.items[0].myDecision,'passed');assert.ok(page.items[0].myDecisionId);assert.equal(m.feed().some(row=>row.id===item.id),false);
 const old=page.items[0];m.changeDecision(old,'release',{requestId:'cfca6d4c-e23f-4d4a-9b1d-0616ec9a7118'});assert.equal(m.feed().some(row=>row.id===item.id),true);assert.equal(m.recommendations({reviewRejected:true}).hasRejected,false);
 m.decide(item,false);const raw=JSON.parse(memory.getItem(STORAGE_KEY));raw.properties.find(row=>row.id===item.id).archived=true;memory.setItem(STORAGE_KEY,JSON.stringify(raw));page=createModel(memory,()=>REFUND_START).recommendations({reviewRejected:true});assert.equal(page.hasRejected,true);assert.equal(page.items.length,0,'Archived rejected profiles do not become review candidates');
});

test('discovery alerts can be enabled from owned profiles with existing results and notify only on later eligible changes',()=>{
 const memory=store();let m=createModel(memory,()=>REFUND_START);assert.ok(m.feed().length);assert.deepEqual(m.setDiscoveryAlerts('search','own-s1',true),{kind:'search',id:'own-s1',enabled:true});assert.equal(m.notifications().items.filter(row=>row.kind==='discovery_available').length,0,'Enabling alerts never notifies about existing inventory');m.setDiscoveryAlerts('search','own-s1',false);
 let count=0;while(m.feed().length){m.decide(m.feed()[0],false);assert.ok(++count<100);}
 assert.deepEqual(m.setDiscoveryAlerts('search','own-s1',true),{kind:'search',id:'own-s1',enabled:true});assert.deepEqual(m.setDiscoveryAlerts('search','own-s1',true),{kind:'search',id:'own-s1',enabled:true});
 assert.equal(m.getState().searches.find(row=>row.id==='own-s1').discoveryAlertsEnabled,true);assert.deepEqual(m.getDiscoveryAlerts().items,[{kind:'search',id:'own-s1',enabled:true}]);
 let raw=JSON.parse(memory.getItem(STORAGE_KEY)),template=raw.properties.find(row=>row.id==='p1');raw.userId=template.ownerId;raw.active={kind:'property',id:template.id};memory.setItem(STORAGE_KEY,JSON.stringify(raw));m=createModel(memory,()=>REFUND_START);
 const created=m.saveEntity('property',{...template,title:'Új ajánlat üres kereséshez',street:template.addressDetails.street,streetId:template.addressDetails.streetId,houseNumber:template.addressDetails.houseNumber,postalCode:template.addressDetails.postalCode});
 m.saveEntity('property',{price:created.price+1},created.id);raw=JSON.parse(memory.getItem(STORAGE_KEY));let notifications=raw.notifications.filter(row=>row.kind==='discovery_available');assert.equal(notifications.length,1);assert.deepEqual(notifications[0].target,{page:'discover',entityKind:'search',entityId:'own-s1',propertyId:null,searchRequestId:'own-s1',matchId:null});assert.doesNotMatch(JSON.stringify(notifications),/email|phone|street|addressDetails|mapLatitude/);
 raw.userId='me';raw.active={kind:'search',id:'own-s1'};memory.setItem(STORAGE_KEY,JSON.stringify(raw));m=createModel(memory,()=>REFUND_START);const context=m.getNotificationContext(notifications[0].id);assert.equal(context.available,true);assert.equal(context.canActivate,true);assert.equal(context.item,null);
 m.setDiscoveryAlerts('search','own-s1',false);assert.ok(m.feed().length);assert.deepEqual(m.setDiscoveryAlerts('search','own-s1',true),{kind:'search',id:'own-s1',enabled:true});m.setDiscoveryAlerts('search','own-s1',false);
 m.decide(m.feed()[0],false);m.setDiscoveryAlerts('search','own-s1',true);assert.equal(m.getDiscoveryAlerts('search','own-s1').enabled,true);assert.equal(m.getDiscoveryAlerts('search','own-s2').enabled,false);
 assert.equal(m.getState().properties.some(row=>Object.hasOwn(row,'email')),false);assert.equal(JSON.parse(memory.getItem(STORAGE_KEY)).notifications.filter(row=>row.kind==='discovery_available').length,1,'Reads and toggles do not emit candidate alerts');
});

test('rejected discovery pages are bounded and transition from ranked exact to partial candidates without a growing exclusion list',()=>{
 const memory=store();createModel(memory,()=>REFUND_START).buyDemoCredits(1);const raw=JSON.parse(memory.getItem(STORAGE_KEY)),source=raw.properties.find(row=>row.id==='p1');raw.matches=[];raw.decisions=[];
 for(let index=0;index<67;index++){const id='review-exact-'+String(index).padStart(3,'0');raw.properties.push({...source,id});raw.decisions.push({id:'rejected-'+index,actorKind:'search',actorId:'own-s1',propertyId:id,searchId:'own-s1',liked:false,charged:0,createdAt:REFUND_START});}
 raw.properties.push({...source,id:'review-partial',price:100});raw.decisions.push({id:'rejected-partial',actorKind:'search',actorId:'own-s1',propertyId:'review-partial',searchId:'own-s1',liked:false,charged:0,createdAt:REFUND_START});
 memory.setItem(STORAGE_KEY,JSON.stringify(raw));const m=createModel(memory,()=>REFUND_START),first=m.recommendations({reviewRejected:true});assert.equal(first.items.length,50);assert.equal(first.stage,'exact');assert.ok(first.nextCursor);assert.ok(first.nextCursor.length<1500);
 const second=m.recommendations({reviewRejected:true,cursor:first.nextCursor});assert.equal(second.items.length,17);assert.equal(second.stage,'exact');assert.ok(second.nextCursor);const third=m.recommendations({reviewRejected:true,cursor:second.nextCursor});assert.equal(third.stage,'approximate');assert.equal(third.items.length,1);assert.equal(third.items[0].id,'review-partial');assert.equal(third.nextCursor,null);assert.equal(new Set([...first.items,...second.items,...third.items].map(row=>row.id)).size,68);
 assert.throws(()=>m.recommendations({reviewRejected:true,cursor:'invalid'}),/kurzor/);m.activate('search','own-s2');assert.throws(()=>m.recommendations({reviewRejected:true,cursor:first.nextCursor}),/kurzor/);
});

test('decision change replay reports current credits without changing the immutable action audit or creating another debit',()=>{
 const t=refundFixture(),requestId='cfca6d4c-e23f-4d4a-9b1d-0616ec9a7119';t.setClock(REFUND_DEADLINE);
 const expired=t.m.getListingContext('search',t.item.publicListingKey),first=t.m.changeDecision(expired.item,'resend',{requestId}),audit=JSON.parse(t.storage.getItem(STORAGE_KEY)).decisionChangeReceipts.find(row=>row.requestId===requestId);
 t.m.buyDemoCredits(3);const before=t.m.getState(),replay=t.reload().changeDecision(expired.item,'resend',{requestId}),after=t.reload().getState();
 assert.equal(replay.recorded,false);assert.equal(replay.charged,0);assert.equal(replay.credits,before.credits);assert.equal(replay.credits,first.credits+3);
 for(const field of ['sourceDecisionId','decisionId','myDecisionId','myDecision','myDecisionAt','decidedAt','action'])assert.equal(replay[field],first[field],field);
 assert.equal(after.credits,before.credits);assert.deepEqual(after.ledger,before.ledger);assert.deepEqual(JSON.parse(t.storage.getItem(STORAGE_KEY)).decisionChangeReceipts.find(row=>row.requestId===requestId),audit,'The original action receipt retains its first charge, balance and audit identity');
});


test('reconsidering a rejected recommendation sends one paid request atomically and preserves the old judgment',()=>{
 const memory=store();let at=REFUND_START,m=createModel(memory,()=>at);m.activate('property','own-p1');
 const candidate=m.feed().find(row=>!row.likedYou);assert.ok(candidate);const negative=m.decide(candidate,false),context=m.getListingContext(candidate.kind,candidate.publicListingKey),source=context.item,key='cfca6d4c-e23f-4d4a-9b1d-0616ec9a7121';
 const original=m.getState().decisions.find(row=>row.id===negative.decisionId);assert.ok(original);at='2026-12-01T12:00:00.000Z';const before=m.getState().credits;
 const result=m.changeDecision(source,'reconsider',{requestId:key});assert.equal(result.myDecision,'liked');assert.equal(result.charged,2);assert.equal(result.match,null);assert.equal(result.credits,before-2);assert.notEqual(result.decisionId,negative.decisionId);
 const after=m.getState(),retired=after.decisions.find(row=>row.id===negative.decisionId),positive=after.decisions.find(row=>row.id===result.decisionId);
 assert.equal(retired.liked,false);assert.equal(retired.createdAt,original.createdAt);assert.equal(retired.retiredAt,at);assert.equal(positive.createdAt,at);assert.equal(positive.liked,true);
 assert.equal(m.recommendations({reviewRejected:true}).items.some(row=>row.id===candidate.id),false);assert.ok(m.outgoingRequests().items.some(row=>row.id===candidate.id));
 const rows=after.ledger.length,replay=m.changeDecision(source,'reconsider',{requestId:key});assert.equal(replay.recorded,false);assert.equal(replay.charged,0);assert.equal(replay.credits,before-2);assert.equal(m.getState().ledger.length,rows);
 assert.throws(()=>m.changeDecision(m.getListingContext(candidate.kind,candidate.publicListingKey).item,'reconsider',{requestId:'cfca6d4c-e23f-4d4a-9b1d-0616ec9a7122'}),error=>error.status===409,'An existing positive cannot use reconsider to send again');
});

test('reconsidering a rejection can use the original incoming consent after its request deadline',()=>{
 const memory=store();let at=REFUND_START;const m=createModel(memory,()=>at),candidate=m.feed().find(row=>row.likedYou);assert.ok(candidate);
 m.decide(candidate,false);const item=m.getListingContext(candidate.kind,candidate.publicListingKey).item,oldCount=m.matches().length;at='2026-12-01T12:00:00.000Z';
 const receipt=m.changeDecision(item,'reconsider',{requestId:'cfca6d4c-e23f-4d4a-9b1d-0616ec9a7123'});
 assert.equal(receipt.myDecision,'liked');assert.equal(receipt.matchCreated,true);assert.ok(receipt.match);assert.equal(m.matches().length,oldCount+1);
});

test('demo photo-only attachment preserves the current listing attributes and never purchases places',()=>{
 const memory=store(),m=createModel(memory),base=m.getState().properties[0],current=m.saveEntity('property',{...base,title:'A közben átírt aktuális cím',price:base.price+1},base.id),before=m.getState(),images=['https://photos.example.test/first.webp','https://photos.example.test/second.webp'];
 const result=m.attachPropertyPhotos(base.id,{images,title:'Régi cím',price:1,photoPurchaseCredits:100});assert.deepEqual(result.images,images);assert.equal(result.title,current.title);assert.equal(result.price,current.price);assert.equal(result.ownerId,current.ownerId);assert.equal(m.getState().credits,before.credits);assert.deepEqual(m.getState().ledger,before.ledger);assert.deepEqual(m.getState().active,before.active);
});
test('demo photo-only attachment rejects foreign profiles and unpaid capacity without changing data',()=>{
 const memory=store(),m=createModel(memory),base=m.getState().properties[0],before=memory.getItem(STORAGE_KEY);assert.throws(()=>m.attachPropertyPhotos('foreign-or-missing',{images:[]}),/nem szerkeszthető/);assert.throws(()=>m.attachPropertyPhotos(base.id,{images:Array.from({length:11},(_,i)=>'https://photos.example.test/'+i)}),/aktiváld/);assert.equal(memory.getItem(STORAGE_KEY),before);assert.throws(()=>m.attachPropertyPhotos(base.id,{images:['invalid']}),/érvényes fényképet/);
});

function listingPauseFixture(kind='search'){
 const memory=store();let at='2026-12-29T12:00:00.000Z';const clock=()=>at,initial=createModel(memory,clock);initial.reset();
 const raw=JSON.parse(memory.getItem(STORAGE_KEY)),id=kind==='search'?'own-s1':'own-p1',otherKind=kind==='search'?'property':'search',collection=otherKind==='property'?'properties':'searches',template=raw[collection].find(row=>row.id===(otherKind==='property'?'p1':'s1'));
 raw.active={kind,id};raw.decisions=[];raw.matches=[];raw.notifications=[];raw.discoveryAlerts=[];raw[collection]=raw[collection].filter(row=>row.ownerId===raw.userId);
 const pair=foreign=>kind==='search'?{propertyId:foreign.id,searchId:id}:{propertyId:id,searchId:foreign.id};
 const add=(suffix,ownerId)=>{const entity={...structuredClone(template),id:'pause-'+suffix,ownerId};raw[collection].push(entity);return entity;};
 const incoming=add('incoming','u1'),outgoing=add('outgoing','u3'),expired=add('expired','u4'),rejected=add('rejected','u5'),matched=add('matched','u2'),fresh=add('fresh','u6');
 const decision=(entity,actorKind,liked,createdAt=at,suffix=entity.id)=>({id:suffix+'-'+actorKind,actorKind,actorId:actorKind===kind?id:entity.id,...pair(entity),liked,charged:liked&&actorKind==='property'?2:0,createdAt});
 raw.decisions.push(decision(incoming,otherKind,true),decision(outgoing,kind,true),decision(expired,otherKind,true,'2026-12-14T12:00:00.000Z'),decision(rejected,otherKind,true),decision(rejected,kind,false),decision(matched,otherKind,true),decision(matched,kind,true));
 raw.matches.push({id:'pause-match',...pair(matched),createdAt:at,messages:[{id:'pause-message',senderId:matched.ownerId,text:'A korábbi beszélgetés megmarad.',createdAt:at,readAt:null}]});
 memory.setItem(STORAGE_KEY,JSON.stringify(raw));
 return {memory,kind,id,otherKind,incoming,outgoing,expired,rejected,matched,fresh,pair,clock,setClock:value=>at=value,reload:()=>createModel(memory,clock),as(ownerId,profileKind,profileId){const next=JSON.parse(memory.getItem(STORAGE_KEY));next.userId=ownerId;next.active={kind:profileKind,id:profileId};memory.setItem(STORAGE_KEY,JSON.stringify(next));return createModel(memory,clock);}};
}
for(const kind of ['property','search']){
 test(`demo ${kind} pause rejects only current pending incoming requests and preserves history, credits and matches`,()=>{
  const t=listingPauseFixture(kind),m=t.reload(),before=m.getState(),match=m.matches().find(row=>row.id==='pause-match');
  assert.deepEqual(m.getListingPauseInfo(kind,t.id),{kind,id:t.id,paused:false,pendingIncomingCount:1});
  const receipt=m.setListingPaused(kind,t.id,true);assert.equal(receipt.paused,true);assert.equal(receipt.pendingIncomingCount,0);assert.equal(receipt.rejectedIncomingCount,1);assert.equal(receipt.entity.paused,true);
  assert.equal(m.getState().credits,before.credits);assert.deepEqual(m.getState().ledger,before.ledger);assert.deepEqual(m.matches().find(row=>row.id==='pause-match'),{...match,[kind==='property'?'property':'search']:{...match[kind==='property'?'property':'search'],paused:true}});
  assert.equal(m.getListingContext(t.otherKind,match[kind==='property'?'search':'property'].publicListingKey).matchId,'pause-match');
  const raw=JSON.parse(t.memory.getItem(STORAGE_KEY));assert.equal(raw.decisions.length,8);const automatic=raw.decisions.find(row=>row.actorKind===kind&&row[kind==='search'?'propertyId':'searchId']===t.incoming.id);assert.equal(automatic.liked,false);assert.equal(automatic.charged,0);assert.equal(automatic.createdAt,t.clock());assert.equal(m.incomingLikes().items.find(row=>row.id===t.incoming.id).status,'rejected');assert.equal(m.incomingLikes().items.find(row=>row.id===t.expired.id).status,'expired');
  assert.equal(m.setListingPaused(kind,t.id,true).rejectedIncomingCount,0);assert.equal(JSON.parse(t.memory.getItem(STORAGE_KEY)).decisions.length,8);
  const restored=t.reload();assert.equal(restored.getListingPauseInfo(kind,t.id).paused,true);assert.deepEqual(restored.feed(),[]);assert.equal(restored.getListingContext(t.otherKind,restored.incomingLikes().items[0].publicListingKey).canDecide,false);
  restored.setListingPaused(kind,t.id,false);assert.equal(restored.getListingPauseInfo(kind,t.id).paused,false);assert.equal(restored.incomingLikes().items.find(row=>row.id===t.incoming.id).status,'rejected','Resuming never undoes the automatic rejection');assert.ok(restored.feed().some(row=>row.id===t.fresh.id));
 });
 test(`demo ${kind} pause keeps outgoing requests inactive and blocks contact until resume without restarting expiry`,()=>{
  const t=listingPauseFixture(kind),sender=t.reload(),outgoing=sender.outgoingRequests().items.find(row=>row.id===t.outgoing.id),before=sender.getState();assert.ok(outgoing);
  sender.setListingPaused(kind,t.id,true);let receiver=t.as(t.outgoing.ownerId,t.otherKind,t.outgoing.id),incoming=receiver.incomingLikes().items.find(row=>row.id===t.id);assert.equal(incoming.status,'inactive');assert.equal(incoming.expiresAt,outgoing.expiresAt);assert.equal(receiver.getState().pendingIncomingLikeCount,1);assert.equal(receiver.getState().profileActivity.find(row=>row.kind===t.otherKind&&row.id===t.outgoing.id).unseenIncomingLikeCount,0);
  const context=receiver.getListingContext(kind,incoming.publicListingKey);assert.equal(context.canDecide,false);assert.equal(context.unavailableReason,'paused');assert.throws(()=>receiver.decide(incoming,true,{listingKey:incoming.publicListingKey}),error=>error.status===409&&error.code==='LISTING_PAUSED');assert.equal(receiver.markIncomingLikesSeen(t.otherKind,t.outgoing.id,[incoming.incomingDecisionId]).items.length,0);
  let original=t.as('me',kind,t.id);original.setListingPaused(kind,t.id,false);assert.equal(original.getState().credits,before.credits);receiver=t.as(t.outgoing.ownerId,t.otherKind,t.outgoing.id);incoming=receiver.incomingLikes().items.find(row=>row.id===t.id);assert.equal(incoming.status,'pending');assert.equal(incoming.expiresAt,outgoing.expiresAt);assert.equal(receiver.getListingContext(kind,incoming.publicListingKey).canDecide,true);const accepted=receiver.decide(incoming,true,{listingKey:incoming.publicListingKey});assert.ok(accepted.matchId);
  original=t.as('me',kind,t.id);assert.equal(original.getState().credits,before.credits-accepted.charged);assert.equal(original.outgoingRequests().items.some(row=>row.id===t.outgoing.id),false);
 });
}
test('demo pause rejects foreign and archived writes and does not allow ordinary saves to change paused state',()=>{
 const t=listingPauseFixture('search'),m=t.reload(),saved=t.memory.getItem(STORAGE_KEY);assert.throws(()=>m.getListingPauseInfo('property',t.incoming.id),error=>error.status===404);assert.throws(()=>m.setListingPaused('property',t.incoming.id,true),error=>error.status===404);assert.equal(t.memory.getItem(STORAGE_KEY),saved);
 m.setListingPaused('search',t.id,true);const entity=m.getState().searches.find(row=>row.id===t.id);assert.equal(m.saveEntity('search',{...entity,paused:false},t.id).paused,true);assert.equal(m.saveEntity('search',{...entity,title:'Új keresés szüneteltetés nélkül',paused:true}).paused,false);
 m.deleteEntity('search',t.id);assert.throws(()=>m.setListingPaused('search',t.id,false),error=>error.status===404);
});
test('demo deletion auto-rejects valid pending incoming requests without changing the existing wallet',()=>{
 for(const kind of ['property','search']){const t=listingPauseFixture(kind),m=t.reload(),before=m.getState();m.deleteEntity(kind,t.id);const raw=JSON.parse(t.memory.getItem(STORAGE_KEY)),rejection=raw.decisions.find(row=>row.actorKind===kind&&row[kind==='search'?'propertyId':'searchId']===t.incoming.id);assert.equal(rejection.liked,false);assert.equal(rejection.charged,0);assert.equal(raw.decisions.length,8);assert.equal(m.getState().credits,before.credits);assert.deepEqual(m.getState().ledger,before.ledger);assert.equal(m.matches().find(row=>row.id==='pause-match').messages[0].id,'pause-message');}
});

test('demo paused outgoing requests keep their deadline, receive no expiry warning and become ordinary expired history',()=>{
 const t=listingPauseFixture('property'),sender=t.reload(),original=sender.outgoingRequests().items.find(row=>row.id===t.outgoing.id);sender.setListingPaused(t.kind,t.id,true);
 let receiver=t.as(t.outgoing.ownerId,t.otherKind,t.outgoing.id);t.setClock('2027-01-12T00:00:00.000Z');receiver=t.reload();receiver.getState();let raw=JSON.parse(t.memory.getItem(STORAGE_KEY));assert.equal(raw.notifications.some(row=>row.kind==='incoming_expiring'&&row.decisionId===original.outgoingDecisionId),false);
 t.setClock('2027-01-12T12:00:00.000Z');receiver=t.reload();const expired=receiver.incomingLikes().items.find(row=>row.id===t.id);assert.equal(expired.status,'expired');assert.equal(expired.expiresAt,original.expiresAt);assert.equal(expired.paused,true);assert.throws(()=>receiver.decide(expired,true,{listingKey:expired.publicListingKey}),error=>error.status===409&&error.code==='LISTING_PAUSED');
 const resumed=t.as('me',t.kind,t.id);resumed.setListingPaused(t.kind,t.id,false);const after=resumed.outgoingRequests().items.find(row=>row.id===t.outgoing.id);assert.equal(after.status,'expired');assert.equal(after.sentAt,original.sentAt);assert.equal(after.expiresAt,original.expiresAt);
});
test('demo incoming pagination places inactive senders after expired and rejected history without counting them as unseen',()=>{
 const t=listingPauseFixture('search'),raw=JSON.parse(t.memory.getItem(STORAGE_KEY)),template=raw.properties.find(row=>row.id===t.incoming.id);template.paused=true;
 for(const [suffix,paused]of [['active',false],['inactive-two',true]]){const property={...structuredClone(template),id:'pause-'+suffix,ownerId:suffix==='active'?'u6':'u1',paused};raw.properties.push(property);raw.decisions.push({id:'extra-'+suffix,actorKind:'property',actorId:property.id,...t.pair(property),liked:true,charged:0,createdAt:t.clock()});}
 t.memory.setItem(STORAGE_KEY,JSON.stringify(raw));const m=t.reload(),rows=[];let cursor;
 do{const page=m.incomingLikes({limit:1,...(cursor?{cursor}:{})});rows.push(...page.items);cursor=page.nextCursor;}while(cursor);
 assert.deepEqual(rows.map(row=>row.status),['pending','expired','rejected','inactive','inactive']);assert.equal(m.getState().profileActivity.find(row=>row.id===t.id).unseenIncomingLikeCount,1);assert.equal(m.getListingPauseInfo(t.kind,t.id).pendingIncomingCount,3,'Suspending the recipient also rejects still-valid requests from paused senders');
});
test('demo paused request changes cannot reopen contact and stale pause writes preserve later changes',()=>{
 const t=listingPauseFixture('search'),stale=t.reload(),writer=t.reload();writer.setListingPaused(t.kind,t.id,true);const raw=JSON.parse(t.memory.getItem(STORAGE_KEY)),rejection=raw.decisions.find(row=>row.actorKind===t.kind&&row.propertyId===t.incoming.id);assert.ok(rejection);
 const paused=t.reload(),context=paused.getListingContext(t.otherKind,paused.incomingLikes().items.find(row=>row.id===t.incoming.id).publicListingKey),before=t.memory.getItem(STORAGE_KEY);assert.throws(()=>paused.changeDecision(context.item,'reconsider',{requestId:'2b09fcf3-37d1-49dc-b615-815734a1b860'}),error=>error.status===409&&error.code==='LISTING_PAUSED');assert.equal(t.memory.getItem(STORAGE_KEY),before);
 const copy=writer.getState().searches.find(row=>row.id===t.id);writer.saveEntity('search',{...copy,title:'Egy másik lapon javított keresés'},t.id);const resumed=stale.setListingPaused(t.kind,t.id,false);assert.equal(resumed.entity.title,'Egy másik lapon javított keresés');assert.equal(resumed.entity.paused,false);
});
