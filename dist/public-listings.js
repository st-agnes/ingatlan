import {hasRoomParameters,commercialDetailEntries} from './commercial-attributes.js';
import {isLandProperty,landDetailEntries} from './land-attributes.js';
import {publicTitle} from './public-profile.js';
import {publicUserFirstName} from './user-names.js';
import {normalizeAccountType} from './accounts.js';
import {FLOOR_OPTIONS,roomLabel,constructionYearLabel,normalizeConstructionYear} from './attributes.js';
import {interestIconMarkup,decisionDockMarkup,decisionCreditMarkup,connectionQuickActionsMarkup,connectionActionIconMarkup,INTEREST_SENT_MESSAGE} from './interest.js';
import {matchComparisonMarkup,matchScoreClass,matchScoreMarkup} from './matching-presentation.js';
import {safePropertyPhotoUrls,propertyPhotoThumbnail,renderPropertyPhotoCollage} from './property-photo-gallery.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const present=value=>value!==null&&value!==undefined&&value!=='';
const num=value=>new Intl.NumberFormat('hu-HU',{maximumFractionDigits:1}).format(Number(value)||0);
const symbol=(name)=>name==='contact'?interestIconMarkup():`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${({info:'M12 11v6M12 7h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',person:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-3a8 8 0 0 1 16 0v3',agent:'M4 21V4h10v17M14 10h6v11M2 21h20M7 8h1M10 8h1M7 12h1M10 12h1M8 21v-4h3v4',arrow:'M4 12h16m-6-6 6 6-6 6',home:'m3 10 9-7 9 7v11h-6v-7H9v7H3Z',contact:'M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-3 2V11.5a10 10 0 1 1 20 0ZM6 10h10M6 14h7',search:'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'})[name]||''}"/></svg>`;
const range=(min,max,unit)=>present(min)&&present(max)?`${num(min)}–${num(max)} ${unit}`:present(min)?`Legalább ${num(min)} ${unit}`:present(max)?`Legfeljebb ${num(max)} ${unit}`:'Nincs megkötés';
const list=value=>Array.isArray(value)?value.filter(present).join(', '):value;
const places=item=>Array.isArray(item.locations)?item.locations.map(value=>typeof value==='string'?value:value?.label).filter(Boolean).join(', '):typeof item.location==='string'?item.location:item.location?.label||[item.city,item.district].filter(Boolean).join(', ');

export function listingHref(kind,key){
 if(!['property','search'].includes(kind)||typeof key!=='string'||!/^[a-z0-9-]{1,100}$/i.test(key))return '';
 return `/${kind==='property'?'ingatlan':'kereses'}/${encodeURIComponent(key)}`;
}
export function parsePublicListingRoute(hash=''){
 const value=String(hash),legacy=value.match(/^#?listing\/(property|search)\/([a-z0-9-]{1,100})$/i),path=value.match(/^\/(ingatlan|kereses)\/([a-z0-9-]{1,100})\/?$/i);
 if(legacy)return {kind:legacy[1].toLowerCase(),key:legacy[2]};
 return path?{kind:path[1].toLowerCase()==='ingatlan'?'property':'search',key:path[2]}:null;
}
const navigationBase='https://listing-navigation.invalid';
const workspacePages=new Set(['discover','incoming','matches','messages','notifications','properties','searches','insights','credits','settings']);
function internalNavigationUrl(value){
 if(typeof value!=='string'||value.length>8192||!value.startsWith('/')||value.startsWith('//')||/[\\\u0000-\u001f]/.test(value))return null;
 try{const url=new URL(value,navigationBase);return url.origin===navigationBase?url:null;}catch{return null;}
}
/** Record only a same-tab listing push, bound to its destination. Reload and Forward keep it. */
export function createListingNavigationState(from,kind,key,{page=null}={}){
 const target=listingHref(kind,key),origin=internalNavigationUrl(from);if(!target||!origin)return null;
 const previous=parsePublicListingRoute(origin.hash)||parsePublicListingRoute(origin.pathname);
 if(previous&&listingHref(previous.kind,previous.key)===target)return null;
 const sourcePage=origin.pathname==='/'&&workspacePages.has(page)&&(!origin.hash||origin.hash==='#'+page||page==='messages'&&/^#messages\/chat\/[^/]+$/.test(origin.hash))?page:null;
 return {otthonraListingNavigation:{from:origin.pathname+origin.search+origin.hash,to:target,page:sourcePage}};
}
export function listingNavigationReturn(state,currentRoute){
 const route=parsePublicListingRoute(currentRoute),record=state?.otthonraListingNavigation;if(!route||!record)return null;
 const normalized=createListingNavigationState(record.from,route.kind,route.key,{page:record.page});
 return normalized&&record.to===normalized.otthonraListingNavigation.to?normalized.otthonraListingNavigation:null;
}
// Keep the established in-app route identifiers without exposing fragments on
// the new public URLs. Native hash navigation from a public path returns to the
// application root, while the previous clean listing remains in browser history.
export function createPublicRouteLocation(location,history,notify=()=>{}){
 const campaign=path=>/^\/eladoknak\/?$/.test(path)?'seller':/^\/otthonkeresoknek\/?$/.test(path)?'buyer':null;
 return {
  get hash(){
   if(location.hash)return location.hash;
   const listing=parsePublicListingRoute(location.pathname||'');
   if(listing)return `#listing/${listing.kind}/${listing.key}`;
   const audience=campaign(location.pathname||'');return audience?`#campaign/${audience}`:'';
  },
  set hash(value){
   const hash=value?(String(value).startsWith('#')?String(value):'#'+value):'';
   if(typeof location.pathname==='string'&&location.pathname!=='/'){
    history.pushState(null,'','/'+(location.search||'')+hash);notify();
   }else location.hash=hash;
  },
  normalize(){
   if(typeof location.pathname==='string'&&location.pathname!=='/'&&location.hash){
    history.replaceState(history.state,'','/'+(location.search||'')+location.hash);
   }
  }
 };
}
export function accountTypeIconMarkup(item){
 const agent=normalizeAccountType(item?.ownerAccountType)==='agent',label=agent?'Ingatlanközvetítő':'Magánszemély';
 return `<span class="advertiser-info account-type-tag"><button type="button" class="account-type-icon account-badge ${agent?'agent-badge':'private-badge'}" data-action="account-type-info" data-account-help aria-label="${label}" aria-expanded="false">${symbol(agent?'agent':'person')}</button><span class="advertiser-tooltip" popover="manual" hidden data-account-help-panel role="tooltip">${label}</span></span>`;
}
export function publicAuthorMarkup(item,{className='',id='',contactAvailable=false,clickable=true,kind='',matchId='',displayName}={}){
 const name=publicUserFirstName({firstName:item?.ownerFirstName}),label=name||'Hirdető';
 const source=item?.publicListingKey||item?.sourceKey||item?.key||'',profileKind=['property','search'].includes(kind)?kind:['property','search'].includes(item?.kind)?item.kind:String(source).startsWith('property-')?'property':String(source).startsWith('search-')?'search':'';
 const key=listingHref(profileKind,source)?source:'';
 const data=` data-owner-kind="${esc(profileKind)}" data-owner-key="${esc(key)}" data-owner-name="${esc(label)}" data-owner-account-type="${esc(normalizeAccountType(item?.ownerAccountType))}"${matchId?` data-owner-match-id="${esc(matchId)}"`:''}`;
 const author=clickable?`<button type="button" class="owner-first-name public-author-name" data-action="public-listing-contact-info"${data} aria-haspopup="dialog" aria-label="${esc(label)} ${contactAvailable?'elérhetőségei és beszélgetés':'adatai'}">${esc(displayName??label)}${symbol('arrow')}</button>`:`<span class="owner-first-name">${esc(label)}</span>`;
 return `<span${id?` id="${esc(id)}"`:''} class="public-listing-author ${esc(className)}">${accountTypeIconMarkup(item)}${author}</span>`;
}
export function safeListingImages(item){
 return safePropertyPhotoUrls(item?.images);
}
export function visibleListingAddress(item){
 if(item?.hideStreet!==false)return '';
 const street=String(item.street||'').trim();
 if(!street)return '';
 return item.hideHouseNumber===false?[street,String(item.houseNumber||'').trim()].filter(Boolean).join(' '):street;
}
function cardLink(item,kind){const href=listingHref(kind,item.sourceKey||item.key);return href?`<a class="landing-card-open" href="${esc(href)}" tabindex="-1" aria-hidden="true" aria-label="${esc(publicTitle(item.title,kind==='property'?'Eladó ingatlan':'Keresés'))} megtekintése"></a>`:'';}
function teaserTitle(item,kind){
 const title=publicTitle(item.title,kind==='property'?'Eladó ingatlan':'Otthont keresek'),href=listingHref(kind,item.sourceKey||item.key);
 return `<h3 class="landing-ad-title">${href?`<a class="landing-title-link" href="${esc(href)}">${esc(title)}</a>`:esc(title)}</h3>`;
}
export function publicSearchCard(item){
 return `<article class="landing-search-card compact-listing-card">${cardLink(item,'search')}<div class="landing-card-top"><span class="landing-search-icon">${symbol('search')}</span><span class="landing-type">${esc(item.type)}</span></div>${publicAuthorMarkup(item,{className:'listing-card-owner',kind:'search'})}${teaserTitle(item,'search')}<p class="landing-card-location" title="${esc(places(item))}">${symbol('pin')}<span>${esc(places(item))}</span></p><div class="landing-budget"><small>Árkeret</small><strong>${esc(range(item.minPrice,item.maxPrice,'M Ft'))}</strong></div><div class="landing-search-specs"><span>${esc(range(item.minArea,item.maxArea,'m²'))}</span>${!hasRoomParameters(item)?'':`<span>${esc(range(item.minRooms,item.maxRooms,'szoba'))}</span>`}</div></article>`;
}
export function publicPropertyCard(item,index=0){
 const actualImage=safePropertyPhotoUrls([item.image])[0]||safeListingImages(item)[0],image=propertyPhotoThumbnail(actualImage)||`/assets/${['living.jpg','kitchen.jpg','terrace.jpg','bedroom.jpg'][index%4]}`;
 return `<article class="landing-property-card compact-listing-card">${cardLink(item,'property')}${publicAuthorMarkup(item,{className:'listing-card-owner',kind:'property'})}<div class="landing-property-image"><img src="${esc(image)}" alt="${esc(publicTitle(item.title,'Eladó ingatlan'))}" loading="lazy">${actualImage?'':'<span>Illusztráció</span>'}</div><div class="landing-property-body"><span class="landing-type">${esc(item.type)}</span>${teaserTitle(item,'property')}<p class="landing-card-location" title="${esc(places(item))}">${symbol('pin')}<span>${esc(places(item))}</span></p><strong class="landing-property-price">${num(item.price)} <small>M Ft</small></strong><p class="landing-property-specs">${num(item.area)} m²${!hasRoomParameters(item)?'':` · ${esc(roomLabel(item))}`}${item.type==='Ház'&&item.lotArea?` · ${num(item.lotArea)} m² telek`:''}</p></div></article>`;
}
function publicHeader({signedIn=false,returnPage=null,canGoBack=false,headerCredits=null}={}){
 const known=signedIn&&headerCredits!=null&&Number.isFinite(Number(headerCredits))&&Number(headerCredits)>=0;
 const balance=known?`<button id="workspace-credit-balance" class="workspace-credit-balance" type="button" data-page="credits" aria-label="${num(headerCredits)} kredit – egyenleg"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM15 8.5h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9M12 6v2.5M12 16.5V19"/></svg><span><span id="workspace-credit-amount">${num(headerCredits)}</span> <span class="credits-word">kredit</span></span></button>`:'';

 return `<header class="landing-header public-listing-header"><a class="brand site-brand" href="#landing"><span class="brand-mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/></svg></span><span class="brand-name">lakáspiac<span class="brand-dot">.com</span></span></a><nav aria-label="Navigáció">${canGoBack?'<button type="button" class="btn btn-outline" data-action="public-listing-back">Vissza</button>':''}${signedIn?(returnPage==='discover'?'':'<a class="btn btn-dark" href="#discover">Felfedezés</a>'):`<button type="button" class="btn btn-dark landing-login" data-action="auth-mode" data-mode="login">Bejelentkezés ${symbol('arrow')}</button>`}${balance}</nav></header>`;
}
function publicActions(detail){
 const property=detail.kind==='property',source=esc(detail.sourceKey||detail.key);
 return `<div class="public-listing-actions"><button class="btn btn-orange landing-card-cta" data-action="onboarding-start" data-kind="${property?'search':'property'}" data-source="${source}">${property?'Ilyen otthont keresek':'Ilyen ingatlanom van'} ${symbol('arrow')}</button>${property?'':`<button class="btn btn-outline" data-action="onboarding-copy-search" data-source="${source}">Én is ilyet keresek ${symbol('search')}</button>`}</div>`;
}
function profileSummary(active){
 const searching=active.kind==='search';
 return [places(active),searching?range(active.minPrice,active.maxPrice,'M Ft'):present(active.price)?`${num(active.price)} M Ft`:null,searching&&present(active.minArea)?`Legalább ${num(active.minArea)} m²`:null,searching&&hasRoomParameters(active)&&present(active.minRooms)?`Legalább ${num(active.minRooms)} szoba`:null].filter(Boolean).join(' · ');
}
function profileManagementMarkup(kind){
 return `<div class="public-listing-profile-tools"><button type="button" class="btn btn-outline" data-action="public-listing-profiles">Profil váltása</button><button type="button" class="public-listing-new-profile" data-action="public-listing-new-profile" data-kind="${esc(kind)}">+ ${kind==='search'?'Új keresés':'Új eladó ingatlan'}</button></div>`;
}
function listingProfilePromptMarkup(context,kind){
 if(!context||!['no_active_profile','opposite_profile_required'].includes(context.unavailableReason))return '';
 const profileKind=kind==='property'?'search':'property';
 return `<section id="public-listing-profile" class="public-listing-context public-listing-profile-prompt" aria-label="Profil kiválasztása"><h2>${profileKind==='search'?'Melyik keresésedhez nézed ezt az ingatlant?':'Melyik ingatlanoddal érdeklődnél?'}</h2>${profileManagementMarkup(profileKind)}</section>`;
}
export function listingContextMarkup(context,{kind}={}){
 const active=context?.active;
 if(context?.unavailableReason==='own_listing'||!active||!['property','search'].includes(kind)||active.kind!==(kind==='property'?'search':'property')||!context.item)return '';
 const ownHref=listingHref(active.kind,active.publicListingKey),searching=active.kind==='search',score=present(context.compatibilityScore)&&Number.isFinite(Number(context.compatibilityScore))?Math.max(0,Math.min(100,Math.round(Number(context.compatibilityScore)))):null,summary=profileSummary(active),comparison={...context.item,score:score??context.item.score,compatible:context.compatible??context.item.compatible};
 return `<section id="public-listing-profile" class="public-listing-context" aria-label="Aktív profilod és az ajánlat egyezése"><div class="public-listing-active-profile"><div class="public-listing-context-summary"><div><small>${searching?'Aktív keresésed':'Aktív ingatlanod'}</small><h2>${ownHref?`<a class="own-profile-link" href="${esc(ownHref)}" data-action="own-profile" data-kind="${esc(active.kind)}" data-id="${esc(active.id)}">${esc(active.title||active.type||'Aktív profil')}</a>`:esc(active.title||active.type||'Aktív profil')}</h2>${summary?`<p>${esc(summary)}</p>`:''}</div></div>${profileManagementMarkup(active.kind)}</div><section class="public-listing-relevance" aria-label="Az aktív profil relevanciája"><div class="public-listing-relevance-header"><h3>${searching?'Relevancia ehhez az ingatlanhoz':'Relevancia ehhez a kereséshez'}</h3>${score==null?'':`<button type="button" class="public-listing-match-score ${matchScoreClass(score)}" data-action="public-listing-score" aria-haspopup="dialog" aria-label="${score}% egyezés – feltételek megtekintése">${matchScoreMarkup(score)}</button>`}</div>${matchComparisonMarkup(comparison,{otherIsSearch:!searching})}</section></section>`;
}
function relevantListingActive(context,kind){
 const active=context?.active;
 return ['property','search'].includes(kind)&&active?.kind===(kind==='property'?'search':'property')&&typeof active.id==='string'&&active.id?active:null;
}
function existingListingConnection(context,connection){return connection?.connected===true?connection:context?.existingConnection?.connected===true?context.existingConnection:null;}
// An established connection prevents reconnecting the fixed listing through
// another profile. Historical exact pairs still retain their own chat/read state.
export function listingScopedConnection(context,{kind,connection}={}){
 if(!['property','search'].includes(kind)||context?.unavailableReason==='own_listing')return null;
 const raw=existingListingConnection(context,connection),active=relevantListingActive(context,kind);
 if(!active||!context.matchId)return raw;
 if(!raw)return null;
 const field=active.kind==='property'?'property':'searchRequest';
 if(raw.matchId===context.matchId&&(!raw[field]?.id||raw[field].id===active.id))return raw;
 const scoped={...raw,matchId:context.matchId,[field]:{id:active.id,title:active.title||active.type||(active.kind==='search'?'Aktív keresésed':'Aktív ingatlanod'),publicListingKey:active.publicListingKey},unread:0};
 delete scoped.seenAt;
 return scoped;
}
export function listingOtherConnectionMarkup(){
 // The established relationship still authorizes contact choices, without
 // explaining which of the viewer's own profiles originally connected.
 return '';
}
export function requestDecisionPanelMarkup(context,{className='',reviewRejected=false,cost,at=Date.now()}={}) {
 const item=context?.item||context||{},mine=Object.hasOwn(context||{},'myDecision')?context.myDecision:item.myDecision;
 if(context?.unavailableReason==='own_listing'||context?.matchId||item.matchId||context?.existingConnection?.connected||!['liked','passed'].includes(mine))return '';
 const ownId=context?.myDecisionId??item.myDecisionId,ownAt=context?.myDecisionAt??item.myDecisionAt??(mine==='liked'?item.sentAt??item.likedAt:null),
   otherLiked=context?.oppositeDecisionLiked??item.oppositeDecisionLiked,otherAt=context?.oppositeDecisionAt??item.oppositeDecisionAt,
   now=typeof at==='number'?at:Date.parse(at),ownTime=Date.parse(ownAt||''),incomingTime=Date.parse((otherAt??item.likedAt)||''),
   days=Number.isFinite(ownTime)&&Number.isFinite(now)?Math.max(0,Math.floor((now-ownTime)/86400000)):null,
   deadline=Number.isFinite(ownTime)?ownTime+14*86400000:null,expired=deadline!==null&&Number.isFinite(now)&&now>=deadline,
   validIncoming=otherLiked===true&&Number.isFinite(incomingTime)&&Number.isFinite(now)&&now<incomingTime+14*86400000,
   date=time=>Number.isFinite(time)?new Intl.DateTimeFormat('hu-HU',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time)):'ismeretlen időpont',
   timeMarkup=time=>Number.isFinite(time)?`<time datetime="${esc(new Date(time).toISOString())}">${esc(date(time))}</time>`:'ismeretlen időpont',
   kind=item.kind||(context?.active?.kind==='property'?'search':'property'),price=Math.max(0,Number(cost??context?.likeCost)||0);
 if(mine==='passed'){
   const name=publicUserFirstName({firstName:item.ownerFirstName})||'A hirdető',
     message=validIncoming?`${name} kapcsolatfelvételi kérelmét ${days===null?'korábban':days===0?'ma':days+' napja'} elutasítottad.`:`Ez ${kind==='search'?'a keresés':'az ingatlan'} nem tetszett neked.`;
   return decisionDockMarkup({className:['request-reconsider-panel',validIncoming?'request-reconsider-live':'request-reconsider-expired',className].filter(Boolean).join(' '),
     reconsider:true,cost:price,passAction:'review-rejected-next',likeAction:'decision-change',
     likeData:ownId?{change:'reconsider',kind,id:item.id,'decision-id':ownId}:{},passDisabled:!reviewRejected,likeDisabled:!ownId,
     passLabel:reviewRejected?'Lássuk a\nkövetkezőt!':validIncoming?'Elutasítottad':'Nem az igazi',
     likeLabel:validIncoming?'Mégis elfogadom,\nvegyük fel a kapcsolatot!':'Vegyük fel\na kapcsolatot!',
     message,messageClass:'request-reconsider-note',label:'Korábbi elutasítás módosítása'});
 }
 if(!ownId)return '';
 let message='',status='',state='pending',action=null;
 if(otherLiked===false){
   state='rejected';message=`Kapcsolatfelvételi kérelmet küldtél: <strong>${timeMarkup(ownTime)}</strong>`;
   status=`Elutasítva: ${timeMarkup(Date.parse(otherAt||''))}`;
 }else if(expired){
   state='expired';message=`Kapcsolatfelvételi kérelem elküldve: <strong>${timeMarkup(ownTime)}</strong>`;
   status=`Lejárt: ${timeMarkup(deadline)}`;if(otherLiked==null)action='resend';
 }else message=days===null?'Kapcsolatfelvételi kérelem elküldve.':`Kapcsolatfelvételi kérelem elküldve <strong>${days===0?'ma':days+' napja'}</strong>`;
 const button=action?`<button type="button" class="btn btn-orange request-decision-change" data-action="decision-change" data-change="resend" data-kind="${esc(kind)}" data-id="${esc(item.id)}" data-decision-id="${esc(ownId)}">Újraküldés${decisionCreditMarkup(price)}</button>`:'';
 return `<div class="decision-dock request-status-panel request-decision-panel is-${state}${className?' '+esc(className):''}" role="group" aria-label="Kapcsolatfelvételi kérelem" data-decision="liked"><div class="request-decision-summary"><p class="decision-dock-message request-decision-message" role="status">${message}</p>${status?`<span class="request-decision-status">${status}</span>`:''}</div>${button?`<div class="request-decision-actions">${button}</div>`:''}</div>`;
}
export function listingDecisionMarkup(context,{kind,connection,returnPage=null}={}){
 if(!['property','search'].includes(kind)||context?.unavailableReason==='own_listing')return '';
 const scoped=listingScopedConnection(context,{kind,connection}),matchId=context?.matchId||scoped?.matchId;
 if(matchId)return connectionQuickActionsMarkup({id:matchId,partner:scoped?.contact||{},unread:scoped?.unread},{chatAction:'public-listing-open-chat',className:'public-listing-decision-dock public-listing-decisions public-listing-mutual-dock'});
 const active=context?.active;
 if(context?.item?.paused||active?.paused||context?.unavailableReason==='paused')return '';
 if(context?.unavailableReason==='own_listing'||!active||active.kind!==(kind==='property'?'search':'property')||!context.item)return '';
 const chosen=Object.hasOwn(context,'myDecision')?context.myDecision:context.item.myDecision||(context.matchId?'liked':null);
 const requestPanel=requestDecisionPanelMarkup(context,{className:'public-listing-decision-dock public-listing-decisions'});
 if(requestPanel)return requestPanel;
 if(!chosen&&(!context.compatible||!context.canDecide))return '';
 const cost=Math.max(0,Number(context.likeCost)||0);
 const message=context.matchId?'Már kapcsolatban vagytok.':chosen==='liked'?INTEREST_SENT_MESSAGE:chosen==='passed'?'Ezt az ajánlatot már elutasítottad.':'';
 return decisionDockMarkup({className:'public-listing-decision-dock public-listing-decisions',passAction:'public-listing-decision',likeAction:'public-listing-decision',passData:{liked:'false'},likeData:{liked:'true'},passClass:'public-listing-pass',likeClass:'public-listing-contact',decision:chosen,cost,advanceAfterPass:returnPage==='discover',disabled:!!chosen,likeDisabled:!!chosen,message,messageClass:chosen?'public-listing-decision-state':'public-listing-context-note',incomingRequest:!chosen&&context.item.likedYou&&context.item.incomingDecisionId&&!context.item.myDecision&&!context.item.matchId&&!context.item.isExpired?{action:'incoming-request-info',senderName:publicUserFirstName({firstName:context.item.ownerFirstName})||'Hirdető',data:{'request-context':'listing',kind,id:context.item.id}}:null});
}
export function listingProfileOptionsMarkup(page,{loading=false,error='',switchingId=null,q=''}={}){
 const kind=page?.kind==='property'?'property':'search',items=(Array.isArray(page?.items)?page.items:[]).filter(item=>item?.profile?.kind===kind&&typeof item.profile.id==='string'&&item.profile.id),busy=!!switchingId;
 const query=String(q||'').slice(0,120),showFilter=Number(page?.unfilteredTotal??page?.total)>10;
 const emptyReason=page?.unavailableReason==='own_listing'?'Ez a saját hirdetésed.':page?.unavailableReason==='agent_pair_forbidden'?'Ingatlanközvetítők között nem kezdeményezhető érdeklődés.':null;
 const row=item=>{const profile=item.profile,score=Number.isFinite(Number(item.score))?Math.max(0,Math.min(100,Math.round(Number(item.score)))):0,summary=profileSummary(profile),selected=item.isActive===true;
  return `<button type="button" class="listing-profile-option${selected?' is-active':''}" data-action="public-listing-select-profile" data-kind="${kind}" data-id="${esc(profile.id)}" aria-pressed="${selected}"${busy?' disabled':''}><span class="listing-profile-option-copy"><strong>${esc(profile.title||profile.type||'Profil')}</strong>${summary?`<small>${esc(summary)}</small>`:''}${selected?'<span class="listing-profile-current">Aktív</span>':''}</span><span class="listing-profile-option-score ${matchScoreClass(score)}">${matchScoreMarkup(score)}</span></button>`;
 };
 return `<h2 id="listing-profile-options-title">${kind==='search'?'Keresés kiválasztása':'Ingatlan kiválasztása'}</h2>${!emptyReason&&showFilter?`<div class="owned-profile-filter is-sticky"><label for="listing-profile-query">Keresés cím szerint</label><input id="listing-profile-query" data-listing-profile-query type="search" value="${esc(query)}" placeholder="Profil címe…" maxlength="120" autocomplete="off"${busy?' disabled':''}></div>`:''}${emptyReason?`<p class="modal-description">${emptyReason}</p>`:`<div class="listing-profile-options">${items.map(row).join('')}</div>${!items.length&&!loading&&!error?`<p class="modal-description">${query?'Nincs a címnek megfelelő profil.':`Még nincs ${kind==='search'?'keresésed':'eladó ingatlanod'}.`}</p>`:''}<button type="button" class="btn btn-outline listing-profile-create" data-action="public-listing-new-profile" data-kind="${kind}"${busy?' disabled':''}>+ ${kind==='search'?'Új keresés':'Új eladó ingatlan'}</button>`}${error?`<p class="listing-profile-options-status is-error" role="alert">${esc(error)}</p><button type="button" class="btn btn-outline" data-action="public-listing-profiles-retry"${loading||busy?' disabled':''}>Újrapróbálom</button>`:''}${loading?'<p class="listing-profile-options-status" role="status">Profilok és egyezések betöltése…</p>':busy?'<p class="listing-profile-options-status" role="status">Profilváltás…</p>':''}<div class="modal-actions listing-profile-options-actions"><button type="button" class="btn btn-outline" data-action="close"${busy?' disabled':''}>Bezárás</button>${page?.hasMore&&!emptyReason?`<button type="button" class="btn btn-dark" data-action="public-listing-profiles-more"${loading||busy?' disabled':''}>További profilok</button>`:''}</div>`;
}

function fact(label,value){return present(value)?`<div class="public-listing-fact"><dt>${esc(label)}</dt><dd>${esc(Array.isArray(value)?list(value):value)}</dd></div>`:'';}
function yesNo(value){return value===true?'Van':value===false?'Nincs':null;}
function floor(value,upper=false){return !present(value)?null:upper?'9 vagy afölötti':Number(value)===0.5?'Magasföldszint':Number(value)===0?'Földszint':Number(value)===-1?'Szuterén':`${num(value)}. emelet`;}
function searchFloors(values,attic=false){return Array.isArray(values)&&values.length?values.map(value=>{const label=FLOOR_OPTIONS.find(option=>option.value===Number(value))?.label;return label&&!/^\d+$/.test(label)?label:floor(value);}).join(', ')+(attic?' vagy tetőtér':''):null;}
function propertyFacts(item){
 if(isLandProperty(item))return fact('Ingatlan típusa',item.type)+commercialDetailEntries(item).map(([label,value])=>fact(label,value)).join('')+fact('Városrész',item.neighborhood)+fact('Telek mérete',present(item.area)?`${num(item.area)} m²`:null)+landDetailEntries(item).map(([label,value])=>fact(label,value)).join('');
 return fact('Ingatlan típusa',item.type)+commercialDetailEntries(item).map(([label,value])=>fact(label,value)).join('')+fact('Városrész',item.neighborhood)+fact('Alapterület',present(item.area)?`${num(item.area)} m²`:null)+fact('Szobák',hasRoomParameters(item)&&(present(item.rooms)||present(item.wholeRooms)||present(item.halfRooms))?roomLabel(item):null)+fact('Telekméret',item.type==='Ház'&&present(item.lotArea)?`${num(item.lotArea)} m²`:null)+fact('Állapot',item.condition)+fact('Emelet',floor(item.floor,item.floorIsUpperRange))+fact('Az épület emeleteinek száma',present(item.buildingFloors)?Number(item.buildingFloors)===0?'Földszintes':`${num(item.buildingFloors)}`:null)+fact('Tetőtéri ingatlan',item.isAttic===true?'Igen':item.isAttic===false?'Nem':null)+fact('Építés éve',normalizeConstructionYear(item).constructionYear==null?null:constructionYearLabel(item))+fact('Kilátás',item.view)+fact('Falazat',item.building)+fact('Belmagasság',item.ceilingHeight)+fact('Fűtés típusa',item.heatingType)+fact('Erkély',yesNo(item.balcony))+fact('Lift',item.type==='Ház'?null:yesNo(item.elevator))+fact('Légkondi',yesNo(item.airConditioning))+fact('Saját kert',yesNo(item.privateGarden))+fact('Szigetelés',yesNo(item.insulated))+fact('Napelem',yesNo(item.solarPanels))+fact('Energetikai tanúsítvány',item.energyRating?`${item.energyRating}${item.energyRatingScheme==='2023'?'':' (korábbi besorolás)'}`:null)+fact('Parkolóhely',item.parkingTypes?.length?item.parkingTypes:item.parkingType);
}
function searchFacts(item){
 if(isLandProperty(item))return fact('Ingatlan típusa',item.type)+commercialDetailEntries(item,{search:true}).map(([label,value])=>fact(label,value)).join('')+fact('Árkeret',range(item.minPrice,item.maxPrice,'M Ft'))+fact('Telek mérete',range(item.minArea,item.maxArea,'m²'))+landDetailEntries(item,{search:true}).map(([label,value])=>fact(label,value)).join('')+fact('Finanszírozás',item.financing);
 return fact('Ingatlan típusa',item.type)+commercialDetailEntries(item,{search:true}).map(([label,value])=>fact(label,value)).join('')+fact('Árkeret',range(item.minPrice,item.maxPrice,'M Ft'))+fact('Alapterület',range(item.minArea,item.maxArea,'m²'))+fact('Szobaszám',hasRoomParameters(item)?range(item.minRooms,item.maxRooms,'szoba'):null)+fact('Állapot',item.conditions?.length?item.conditions:null)+fact('Emelet',searchFloors(item.floors,item.atticPreference==='only'))+fact('További emeletfeltételek',[item.higherFloorWithElevator?'Magasabb emelet is lehet, ha van lift':null,item.excludeGroundFloorAndBelow?'Földszint és az alatta lévő szintek kizárva':null,item.excludeTopFloor?'Zárószint kizárva':null].filter(Boolean).join(', '))+fact('Tetőtér',item.atticPreference==='only'&&!item.floors?.length?'Csak tetőtéri ingatlan':item.atticPreference==='exclude'?'Tetőtéri ingatlan kizárva':null)+fact('Lift',item.elevator?'Szükséges':null)+fact('Építés éve',item.constructionAges?.length?item.constructionAges:null)+fact('Kilátás',item.views?.length?item.views:null)+fact('Falazat',item.buildings?.length?item.buildings:null)+fact('Belmagasság',item.ceilingHeight)+fact('Fűtés típusa',item.heatingTypes?.length?item.heatingTypes:null)+fact('Minimum energetikai besorolás',item.minEnergyRating?`Legalább ${item.minEnergyRating}`:null)+fact('Erkély',item.balcony?'Legyen erkély':null)+fact('Légkondi',item.airConditioning?'Legyen légkondi':null)+fact('Saját kert',item.privateGarden?'Legyen saját kert':null)+fact('Költözés',item.moveIn)+fact('Finanszírozás',item.financing);
}
export function publicListingMarkup(detail,{context=null,connection=null,signedIn=false,returnPage=null,canGoBack=!!returnPage,mapAvailable=false,includeApproximate=false,headerCredits=null}={}){
 const property=detail.kind==='property',item={...detail.listing,paused:detail.listing?.paused===true||context?.item?.paused===true||context?.ownProfile?.paused===true,title:detail.title||detail.listing?.title,ownerFirstName:detail.ownerFirstName||detail.listing?.ownerFirstName,ownerAccountType:detail.ownerAccountType||detail.listing?.ownerAccountType},title=publicTitle(item.title,property?'Eladó ingatlan':'Keresés'),images=safeListingImages(item),address=property?visibleListingAddress(item):'';
 const locationText=`${symbol('pin')}<span>${esc(places(item))}${address?`<span class="public-listing-address">${esc(address)}</span>`:''}</span>`;
 const locationMarkup=mapAvailable?`<button type="button" class="public-listing-place public-listing-map-link" data-action="public-listing-map" data-kind="${detail.kind}" data-key="${esc(detail.key)}" aria-label="${esc(places(item))} megtekintése a térképen">${locationText}<span class="public-listing-map-label">Térképen ${symbol('arrow')}</span></button>`:`<p class="public-listing-place">${locationText}</p>`;
 const ownListing=signedIn&&context?.unavailableReason==='own_listing',awaitingContext=signedIn&&!context;
 const effectiveConnection=existingListingConnection(context,connection);
 const chooseProperty=signedIn&&!ownListing&&!!context&&!property&&context.active?.kind!=='property';
 const activeMarkup=signedIn&&!ownListing?(listingContextMarkup(context,{kind:detail.kind})||listingProfilePromptMarkup(context,detail.kind)):'';
 const hideCreationActions=ownListing||awaitingContext;
 const detailActions=hideCreationActions||activeMarkup&&!item.paused&&!chooseProperty?'':publicActions(detail),bottomActions=hideCreationActions?'':item.paused||chooseProperty?publicActions(detail):activeMarkup?(property?'':`<button type="button" class="btn btn-outline" data-action="onboarding-copy-search" data-source="${esc(detail.sourceKey||detail.key)}">Én is ilyet keresek ${symbol('search')}</button>`):publicActions(detail);
 const reportMarkup=signedIn&&!ownListing&&context?`<div class="public-listing-report-tools"><button type="button" class="report-button" data-action="public-listing-report" data-kind="${esc(detail.kind)}" data-key="${esc(detail.key)}">${symbol('info')}Hirdetés jelentése</button></div>`:'';
 const bottomTools=bottomActions?`<section class="public-listing-invitation" aria-label="Hasonló profil létrehozása">${bottomActions}</section>`:'';
 const ownProfile=context?.ownProfile,ownActivity=context?.ownProfileActivity,ownId=ownProfile?.kind===detail.kind&&typeof ownProfile.id==='string'?ownProfile.id:'',unread=ownActivity?.kind===detail.kind&&ownActivity.id===ownId?Math.max(0,Math.floor(Number(ownActivity.unreadMessageCount)||0)):0,ownIsActive=typeof context?.ownProfileActive==='boolean'?context.ownProfileActive:!context?.active?.id||context.active.kind===detail.kind&&context.active.id===ownId;
 const ownAction=(action,label,art)=>`<button type="button" class="connection-quick-action" data-action="public-listing-own-${action}" data-kind="${esc(detail.kind)}" data-id="${esc(ownId)}"${ownId?'':' disabled'}>${art}<span>${label}</span>${action==='messages'&&unread?`<span class="connection-unread-badge profile-activity-badge ${ownIsActive?'is-active':'is-inactive'} is-new" aria-label="${num(unread)} olvasatlan üzenet">${num(unread)} új</span>`:''}</button>`;
 const ownNotice=ownListing?`<aside class="public-listing-own-notice"><div class="public-listing-own-message" role="status">${symbol('info')}<span>Ez a saját ${property?'ingatlanod':'keresésed'}.</span></div><div class="connection-quick-actions public-listing-own-actions" aria-label="Saját profil műveletei">${ownAction('messages','Üzenetek',connectionActionIconMarkup('chat'))}${ownAction('stats',property?'Statisztikák és visszajelzések':'Statisztikák','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h17M7 16v-5M12 16V4M17 16V8"/></svg>')}${ownAction('edit','Szerkesztés','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m16 3 5 5-12 12-6 1 1-6ZM13 6l5 5"/></svg>')}</div></aside>`:'';
 const decisions=signedIn&&!ownListing?listingDecisionMarkup(item.paused?{...context,item:{...context?.item,paused:true}}:context,{kind:detail.kind,connection:effectiveConnection,returnPage}):'';
 const gallery=property?`<section class="public-listing-gallery" aria-label="Az ingatlan képei">${images.length?renderPropertyPhotoCollage(images,{title,context:'public-listing'}):'<figure class="public-listing-placeholder"><img src="/assets/living.jpg" alt="Ingatlanillusztráció"><figcaption>Illusztráció · A hirdető még nem töltött fel képet.</figcaption></figure>'}</section>`:'';
 return `<div class="landing public-listing-page">${publicHeader({signedIn,returnPage,canGoBack,headerCredits})}<main id="public-listing" class="public-listing-main${item.paused?' is-paused':''}"><header class="public-listing-heading"><span class="public-listing-kind">${symbol(property?'home':'search')}${property?'Eladó ingatlan':'Keresés'} · ${esc(item.type||'Ingatlan')}</span>${publicAuthorMarkup({...item,publicListingKey:detail.key},{id:"public-listing-author",kind:detail.kind,clickable:true,contactAvailable:signedIn&&!ownListing&&effectiveConnection?.connected===true})}${item.paused?'<p class="public-listing-paused-label" role="status">Ez a hirdetés jelenleg szünetel.</p>':''}<h1>${esc(title)}</h1>${locationMarkup}${property?`<p class="public-listing-price">${new Intl.NumberFormat('hu-HU').format(Math.round((Number(item.price)||0)*1000000))} <small>Ft</small></p>`:`<p class="public-listing-price">${esc(range(item.minPrice,item.maxPrice,'M Ft'))}</p>`}${detailActions}</header>${gallery}<section class="public-listing-specification"><h2>${property?'Az ingatlan részletei':'A keresés részletei'}</h2><dl class="public-listing-facts">${property?propertyFacts(item):searchFacts(item)}</dl></section>${item.description?`<section class="public-listing-description"><h2>${property?'Az ingatlanról':'Amit még fontos tudnod'}</h2><p>${esc(item.description)}</p></section>`:''}${bottomTools}${ownNotice||activeMarkup}${signedIn&&!ownListing?`<div id="public-listing-connection-context">${listingOtherConnectionMarkup(context,{kind:detail.kind,connection:effectiveConnection})}</div>`:''}${reportMarkup}</main>${decisions}<footer class="landing-footer"><a href="#landing">lakáspiac.com</a><a href="/sources.html" target="_blank" rel="noopener">Források</a></footer></div>`;
}
export function publicListingLoading(navigation={}){return `<div class="landing public-listing-page">${publicHeader(navigation)}<main class="public-listing-main"><p role="status">Betöltjük a hirdetést…</p></main></div>`;}
export function publicListingError(notFound=false,navigation={}){return `<div class="landing public-listing-page">${publicHeader(navigation)}<main class="public-listing-main public-listing-error" role="status"><h1>${notFound?'Ez a hirdetés már nem elérhető.':'A hirdetést most nem sikerült betölteni.'}</h1><p>${notFound?'Lehet, hogy a hirdető már megtalálta, amit keresett. Nézz körül a többi ajánlat között.':'Próbáld újra egy kicsit később.'}</p>${notFound?'':'<button class="btn btn-dark" data-action="public-listing-retry">Újrapróbálom</button>'}</main></div>`;}
