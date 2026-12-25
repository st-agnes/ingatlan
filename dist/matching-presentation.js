// The discovery card and signed-in listing details show the same perspective:
// fulfilled criteria are brief; differences describe only the opposite profile.
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const statusIcon=matches=>`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${matches?'<path d="m5 12 4 4L19 6"/>':'<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7h.01"/>'}</svg>`;

/** One palette for compatibility percentages; focus/specificity is a separate metric. */
export function matchScoreClass(value){
 if(value===null||value===undefined||value===''||!Number.isFinite(Number(value)))return '';
 const score=Math.max(0,Math.min(100,Number(value)));
 return 'match-score match-score-'+(score===100?'green':score>=90?'blue':score>=80?'purple':score>=70?'yellow':score>=50?'orange':'red');
}

/** Shared badge content: the percentage and its caption always occupy separate lines. */
export function matchScoreMarkup(value){
 if(value===null||value===undefined||value===''||!Number.isFinite(Number(value)))return '';
 const score=Math.max(0,Math.min(100,Math.round(Number(value))));
 return `<span class="match-score-value">${score}%</span><small class="match-score-label">egyezés</small>`;
}

export function matchScoreTitle(value,ownKind='search'){
 const score=value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))?Math.max(0,Math.min(100,Math.round(Number(value)))):null;
 if(ownKind==='property')return score===null?'Az ingatlanod egyezése ezzel a kereséssel':score===100?'Az ingatlanod 100%-ban megfelel ennek a keresésnek.':`Az ingatlanod ${score}%-ban felel meg ennek a keresésnek`;
 return score===null?'Egyezés a keresési feltételeiddel':`${score}% egyezés a keresési feltételeiddel`;
}

export function matchComparisonMarkup(item,{otherIsSearch=false}={}){
 const unavailable=()=>item?.compatible===false||item?.eligible===false||(item?.score!==null&&item?.score!==undefined&&item?.score!==''&&Number(item.score)===0)?'<p class="detail-copy match-comparison-empty">Ehhez az egyezéshez nincsenek megjeleníthető feltételek.</p>':'';
 let details=Array.isArray(item?.matchDetails)?item.matchDetails.filter(detail=>detail&&detail.key!=='sharedGarden'&&(!['type','location'].includes(detail.key)||detail.matches===false)&&typeof detail.label==='string'&&typeof detail.expected==='string'&&typeof detail.actual==='string'&&typeof detail.matches==='boolean'):[];
 const floorKeys=new Set(['floor','excludeTopFloor','excludeGroundFloorAndBelow','atticPreference']);
 const floors=details.filter(detail=>floorKeys.has(detail.key));
 if(floors.length){let shown=false;const floor={key:'floor',label:'Emelet',expected:'',actual:'',matches:floors.every(detail=>detail.matches)};details=details.flatMap(detail=>{if(!floorKeys.has(detail.key))return [detail];if(shown)return [];shown=true;return [floor];});}
 if(Array.isArray(item?.matchDetails)&&item.matchDetails.length){
  const passedLabels={price:'Árban megfelelő',rooms:'Megfelelő szobaszám',area:'Megfelelő alapterület',condition:'Megfelelő állapot',floor:'Megfelelő emelet',elevator:'Van lift',balcony:'Van erkély',building:'Megfelelő falazat',heatingType:'Megfelelő fűtés',constructionAge:'Megfelelő építési kor',ceilingHeight:'Megfelelő belmagasság',view:'Megfelelő kilátás'};
  const group=(matches,title)=>{const rows=details.filter(detail=>detail.matches===matches);return rows.length?`<section class="match-group ${matches?'match-passed':'match-different'}"><h4>${title}</h4><ul>${rows.map(detail=>`<li class="match-criterion ${matches?'criterion-passed':'criterion-different'}" data-criterion="${esc(detail.key)}"><span class="criterion-status" aria-label="${matches?'Megfelel':'Eltér'}">${statusIcon(matches)}</span><div>${matches?`<strong>${esc(detail.key==='area'&&detail.label==='Telekterület'?'Megfelelő telekterület':passedLabels[detail.key]||'Megfelelő '+detail.label.toLocaleLowerCase('hu'))}</strong>`:detail.key==='floor'?'<strong>Nem megfelelő emelet</strong>':`<strong>${esc(detail.label)}</strong><span class="${otherIsSearch?'criterion-expected':'criterion-actual'}">${esc(otherIsSearch?detail.expected:detail.actual)}</span>`}</div></li>`).join('')}</ul></section>`:'';};
  return details.length?`<div class="feature-tags match-comparison" aria-label="Egyezés a kereséssel">${group(false,otherIsSearch?'Nem teljesülő feltételek':'Az elképzeléseidtől eltérő paraméterek')}${group(true,'Teljesülő feltételek')}</div>`:unavailable();
 }
 let labels=(Array.isArray(item?.reasons)?item.reasons:[]).filter(label=>typeof label==='string'&&!/helyszín|elhelyezkedés|ingatlantípus/iu.test(label));
 const floorReasons=labels.filter(label=>/emelet|földszint|szuterén|zárószint|tetőtér/iu.test(label));
 if(floorReasons.length){let shown=false;const label=floorReasons.some(value=>/eltérő|nem megfelelő/iu.test(value))?'Nem megfelelő emelet':'Megfelelő emelet';labels=labels.flatMap(value=>{if(!floorReasons.includes(value))return [value];if(shown)return [];shown=true;return [label];});}
 return labels.length?`<div class="feature-tags ${item?.isExact===false?'partial-tags':''}">${labels.map(label=>`<span class="tag">${statusIcon(item?.isExact!==false)}${esc(label)}</span>`).join('')}</div>`:unavailable();
}
