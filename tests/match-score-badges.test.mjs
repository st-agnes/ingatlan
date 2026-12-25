import assert from 'node:assert/strict';
import test from 'node:test';
import {matchScoreMarkup,matchScoreClass,matchScoreTitle,matchComparisonMarkup} from '../dist/matching-presentation.js';
import {listingContextMarkup,listingProfileOptionsMarkup} from '../dist/public-listings.js';
import {listingEntryCardMarkup,listingEntryComparisonMarkup} from '../dist/listing-entry.js';

const sourceKey='property-'+'a'.repeat(64);
const context={active:{kind:'search',id:'mine',title:'Keresésem',type:'Lakás'},item:{score:90,kind:'property',matchDetails:[]},compatibilityScore:90,compatible:true};

test('all compatibility ranges share percentage-over-caption markup without an information icon',()=>{
 for(const [score,color]of [[100,'green'],[90,'blue'],[80,'purple'],[70,'yellow'],[50,'orange'],[0,'red']]){
  const content=matchScoreMarkup(score);
  assert.equal(content,`<span class="match-score-value">${score}%</span><small class="match-score-label">egyezés</small>`);
  assert.equal(matchScoreClass(score),'match-score match-score-'+color);
  assert.doesNotMatch(content,/ⓘ|<svg|class="info|aria-hidden/);
 }
 for(const value of [null,undefined,'',NaN,Infinity,'<img onerror=alert(1)>'])assert.equal(matchScoreMarkup(value),'');
 assert.match(matchScoreMarkup(-2),/>0%</);assert.match(matchScoreMarkup(1000),/>100%</);
});

test('public detail, owned-profile choices and entry choices reuse the same score content',()=>{
 const content=matchScoreMarkup(90);
 const detail=listingContextMarkup(context,{kind:'property'});
 assert.ok(detail.includes(content));
 assert.match(detail,/<button[^>]+class="public-listing-match-score match-score match-score-blue"[^>]+data-action="public-listing-score"[^>]+aria-haspopup="dialog"/);
 const choices=listingProfileOptionsMarkup({kind:'search',items:[{profile:{kind:'search',id:'mine',title:'Keresésem'},score:90}]});
 assert.ok(choices.includes(content));
 const entry=listingEntryCardMarkup({profile:{kind:'search',id:'mine',title:'Keresésem'},score:90});
 assert.ok(entry.includes(content));assert.doesNotMatch(entry,/ⓘ/);
});

test('entry comparison headings remain neutral while score badges retain their palette',()=>{
 const markup=listingEntryComparisonMarkup({score:80,matchDetails:[]},'property');
 assert.match(markup,/<h2 id="listing-entry-comparison-title">80% egyezés a keresési feltételeiddel<\/h2>/);
 assert.doesNotMatch(markup,/<h2[^>]+match-score/);
});

test('a complete seller match uses natural complete-match wording across shared comparisons',()=>{
 assert.equal(matchScoreTitle(100,'property'),'Az ingatlanod 100%-ban megfelel ennek a keresésnek.');
 assert.equal(matchScoreTitle(73,'property'),'Az ingatlanod 73%-ban felel meg ennek a keresésnek');
 assert.equal(matchScoreTitle(100,'search'),'100% egyezés a keresési feltételeiddel');
 assert.equal(matchScoreTitle(null,'property'),'Az ingatlanod egyezése ezzel a kereséssel');
 const complete=listingEntryComparisonMarkup({score:100,matchDetails:[]},'search');
 assert.match(complete,/<h2 id="listing-entry-comparison-title">Az ingatlanod 100%-ban megfelel ennek a keresésnek\.<\/h2>/);
});


test('land relevance uses plot area without changing the housing area label',()=>{
 for(const [label,expected] of [['Telekterület','Megfelelő telekterület'],['Alapterület','Megfelelő alapterület']]){
  const markup=matchComparisonMarkup({matchDetails:[{key:'area',label,expected:'500 m²',actual:'600 m²',matches:true}]});
  assert.ok(markup.includes(expected));
 }
});
