import test from 'node:test';
import assert from 'node:assert/strict';
import {LISTING_ENTRY_STORAGE_KEY,LISTING_ENTRY_DRAFT_PAUSE_KEY,createListingEntryIntent,listingEntryIntent,loadListingEntryIntent,saveListingEntryIntent,clearListingEntryIntent,pauseEntryDraftAuth,entryDraftAuthPaused,listingEntryMarkup,listingEntryCardMarkup,listingEntryComparisonMarkup} from '../dist/listing-entry.js';

const memory=()=>{const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};};
const key='property-'+'a'.repeat(64),at=Date.now();
const row=(id,score=70,extra={})=>({profile:{kind:'search',id,title:'Világos otthont keresek',locations:['Debrecen'],maxPrice:70,minArea:50,minRooms:2},score,compatible:true,isExact:false,...extra});

test('entry return intents preserve only a typed public source and expire without accepting arbitrary navigation',()=>{
 const storage=memory(),intent=createListingEntryIntent('property',key,'search',at);assert.ok(intent);
 const saved=saveListingEntryIntent({...intent,ownerId:'PRIVATE-ID',token:'PRIVATE-TOKEN',data:{maxPrice:999}},storage);
 assert.deepEqual(loadListingEntryIntent(storage),saved);assert.doesNotMatch(storage.getItem(LISTING_ENTRY_STORAGE_KEY),/PRIVATE|999|ownerId|token|data/);
 for(const change of [{sourceKind:'search'},{targetKind:'property'},{key:'https://evil.example'},{mode:'register'},{createdAt:at+120000},{createdAt:at-25*60*60*1000},{id:'../elsewhere'}])assert.equal(listingEntryIntent({...intent,...change},at),null);
 assert.equal(clearListingEntryIntent('other-tab-intent',storage),false);assert.deepEqual(loadListingEntryIntent(storage),saved);assert.equal(clearListingEntryIntent(intent.id,storage),true);assert.equal(loadListingEntryIntent(storage),null);
 storage.setItem(LISTING_ENTRY_STORAGE_KEY,'{"bad":');assert.equal(loadListingEntryIntent(storage),null);
});
test('an entry login can pause unrelated draft autosave without rewriting that draft or storing authentication data',()=>{
 const storage=memory();storage.setItem('otthonra.onboarding.v1','UNCHANGED-DRAFT');pauseEntryDraftAuth(true,storage,at);
 assert.equal(entryDraftAuthPaused(storage,at+1000),true);assert.equal(storage.getItem('otthonra.onboarding.v1'),'UNCHANGED-DRAFT');assert.equal(storage.getItem(LISTING_ENTRY_DRAFT_PAUSE_KEY),String(at));
 assert.equal(entryDraftAuthPaused(storage,at+25*60*60*1000),false);pauseEntryDraftAuth(false,storage);assert.equal(entryDraftAuthPaused(storage,at),false);
});
test('anonymous entry offers the exact two choices for either source type without profile or credit actions',()=>{
 const property=listingEntryMarkup({sourceKind:'property'}),search=listingEntryMarkup({sourceKind:'search'});
 assert.match(property,/Már regisztráltam a keresésemet a lakáspiac\.com-on/);assert.match(property,/Regisztrálom a keresésemet/);
 assert.match(search,/Az ingatlanom már szerepel a lakáspiac\.com-on\./);assert.match(search,/Regisztrálom az ingatlanomat/);
 for(const value of [property,search]){assert.equal((value.match(/data-action="listing-entry-login"/g)||[]).length,1);assert.equal((value.match(/data-action="listing-entry-new"/g)||[]).length,1);assert.doesNotMatch(value,/listing-entry-select|data-id=|credit|kredit/);}
});
test('profile selection and score comparison are separate non-nested buttons, with an explicit active label',()=>{
 const markup=listingEntryCardMarkup(row('own-profile',87,{isActive:true}));
 assert.match(markup,/class="listing-entry-card is-active"/);assert.match(markup,/Aktív profil/);assert.match(markup,/data-action="listing-entry-select" data-kind="search" data-id="own-profile"/);assert.match(markup,/data-action="listing-entry-score" data-kind="search" data-id="own-profile"/);assert.match(markup,/87%/);
 assert.equal((markup.match(/<button /g)||[]).length,2);assert.ok(markup.indexOf('</button>')<markup.indexOf('data-action="listing-entry-score"'),'Score opens criteria without selecting the card');
 const unsafe=listingEntryCardMarkup({...row('safe'),profile:{...row('safe').profile,title:'<script>PRIVATE</script>',kind:'property',image:'javascript:alert(1)'}});assert.doesNotMatch(unsafe,/<script>|src="javascript/);
});
test('connected entry offers only viewing, and the full picker search threshold uses the total owned count',()=>{
 const connected=listingEntryMarkup({sourceKind:'search',signedIn:true,summary:{connection:{connected:true},total:10}});assert.match(connected,/Már felvettétek a kapcsolatot/);assert.match(connected,/Megtekintés/);assert.doesNotMatch(connected,/listing-entry-new|listing-entry-select|listing-entry-more/);
 for(const total of [1,2,10,11]){
  const summary={active:row('active',70,{isActive:true}),alternatives:[row('better',90)],total};
  const initial=listingEntryMarkup({sourceKind:'property',signedIn:true,summary});
  assert.equal(initial.includes('listing-entry-more-card'),total>2,'More is unnecessary when every relevant profile is already visible');
  if(total>2){assert.match(initial,/data-action="listing-entry-more"[^>]*>Továbbiak/);assert.ok(initial.indexOf('listing-entry-more-card')<initial.indexOf('class="listing-entry-actions"'),'More belongs to the profile-card row, before the separate new-profile action');}
  const all=listingEntryMarkup({sourceKind:'property',signedIn:true,summary,all:true,items:[row('better')],query:'szűkített'});assert.equal(all.includes('id="listing-entry-query"'),total>10);
 }
});
test('entry More follows actual hidden profiles or an explicit server continuation',()=>{
 const active=row('active',70,{isActive:true}),other=row('other',90);
 for(const summary of [{active,total:1},{active,alternatives:[other],total:2},{active,alternatives:[other,row('third',95)],total:3}])assert.doesNotMatch(listingEntryMarkup({sourceKind:'property',signedIn:true,summary}),/listing-entry-more-card/);
 for(const summary of [{active,total:2},{active,alternatives:[other],total:3},{active,alternatives:[other],total:2,hasMore:true},{active,alternatives:[active],total:2}])assert.match(listingEntryMarkup({sourceKind:'property',signedIn:true,summary}),/listing-entry-more-card/);
});
test('entry score explanations reuse the same perspective-sensitive fulfilled and unfulfilled criteria',()=>{
 const details=[{key:'area',label:'Alapterület',expected:'Legalább 60 m²',actual:'50 m²',matches:false},{key:'rooms',label:'Szobaszám',expected:'2 szoba',actual:'2 szoba',matches:true}];
 const seller=listingEntryComparisonMarkup({...row('own'),matchDetails:details},'search'),buyer=listingEntryComparisonMarkup({...row('own'),matchDetails:details},'property');
 assert.match(seller,/Nem teljesülő feltételek/);assert.match(seller,/Legalább 60 m²/);assert.match(buyer,/Az elképzeléseidtől eltérő paraméterek/);assert.match(buyer,/50 m²/);
 assert.match(seller,/<h2 id="listing-entry-comparison-title" class="match-score match-score-yellow">Az ingatlanod 70%-ban felel meg ennek a keresésnek<\/h2>/);assert.match(buyer,/<h2 id="listing-entry-comparison-title" class="match-score match-score-yellow">70% egyezés a keresési feltételeiddel<\/h2>/);
 for(const markup of [seller,buyer])assert.doesNotMatch(markup,/Világos otthont keresek|<a\b|listing-entry-comparison-score/,'Criteria explanations omit the advertisement title and duplicate score');
 assert.match(seller,/Megfelelő szobaszám/);assert.doesNotMatch(seller,/data-action="listing-entry-select"/);
});

test('entry cards and their comparison headings carry the same compatibility color at every threshold',()=>{
 for(const [score,color] of [[100,'green'],[99,'blue'],[90,'blue'],[89,'purple'],[80,'purple'],[79,'yellow'],[70,'yellow'],[69,'orange'],[50,'orange'],[49,'red'],[0,'red']]){
  const card=listingEntryCardMarkup(row('own-profile',score)),comparison=listingEntryComparisonMarkup(row('own-profile',score),'property');
  assert.ok(card.includes('class="listing-entry-score match-score match-score-'+color+'"'));
  assert.ok(comparison.includes('id="listing-entry-comparison-title" class="match-score match-score-'+color+'"'));
 }
});
