/** Focused routing and async-lifecycle checks for the full public listing view. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import {listingHref,parsePublicListingRoute,createListingNavigationState,listingNavigationReturn,createPublicRouteLocation,publicListingMarkup,listingDecisionMarkup,publicListingLoading,publicListingError,listingProfileOptionsMarkup,publicAuthorMarkup,accountTypeIconMarkup,listingScopedConnection,listingOtherConnectionMarkup} from '../dist/public-listings.js';
import {normalizeAccountType} from '../dist/accounts.js';
import {hasRoomParameters} from '../dist/commercial-attributes.js';
import * as interestHelpers from '../dist/interest.js';
import * as listingEntryHelpers from '../dist/listing-entry.js';
import {matchScoreClass,matchScoreMarkup} from '../dist/matching-presentation.js';
import {originFromListing} from '../dist/onboarding.js';

const source=await fs.readFile(new URL('../dist/app.js',import.meta.url),'utf8');
const verificationSessionSource=['emailVerificationPending','hasVerifiedSession'].map(name=>{
 const definition=source.match(new RegExp(`^const ${name}=.*$`,'m'))?.[0];
 assert.ok(definition,`The listing harness retains the real ${name} session guard`);return definition;
}).join('\n')+'\n';
// Map loading renders the same wordmark as the complete app. Keep the actual
// brand, escaping and icon helpers together instead of replacing that markup.
const brandSourceStart=source.indexOf('const paths = '),brandSourceEnd=source.indexOf('const photo=',brandSourceStart);
assert.ok(brandSourceStart>=0&&brandSourceEnd>brandSourceStart,'The shared brand helpers have a bounded source slice');
const brandSource=source.slice(brandSourceStart,brandSourceEnd);
const interestSource=source.slice(source.indexOf('async function submitInterestDecision('),source.indexOf('let toastTimer,'));
// Person dialogs share the real request-return guards even outside a request.
const incomingBadgeSource=source.slice(source.indexOf('function incomingInterestAvailable('),source.indexOf('function discoveryHeroTop('));
const incomingStateSource=source.slice(source.indexOf('function incomingDeadline('),source.indexOf('function incomingExpiryMarkup('));
const requestWindowSource=source.match(/^const REQUEST_WINDOW_MS=.*$/m)?.[0];
assert.ok(requestWindowSource&&incomingStateSource.includes('function incomingIsInactive('),'Request-state guards retain their real deadline and inactivity helpers');
const progressSource=source.slice(source.indexOf('let activeProfileProgress='),source.indexOf('function cancelWorkspaceRead('));
const listingSource=source.slice(source.indexOf('let currentPublicListing='),source.indexOf('function toggleAccountTypeHelp('));
const messagesRouteSource=source.slice(source.indexOf('function parseMessagesRoute('),source.indexOf('let chatComposerContext='));
const decisionScopeSource=source.slice(source.indexOf('function currentDecisionScope('),source.indexOf('function boundedReceipt('));
const entrySource=source.slice(source.indexOf('let listingEntryGate='),source.indexOf('function startSearchCopy('));
const activeAdoptionSource=source.slice(source.indexOf('function adoptAcknowledgedActiveProfile('),source.indexOf('function hasWorkingWorkspaceForm('));
const conversationRetirementSource=source.slice(source.indexOf('function retireActiveConversations('),source.indexOf('function mergeProfileActivityRead('));
const personPopupSource=source.slice(source.indexOf('function matchContactMethodsMarkup('),source.indexOf('function celebrate('));
const key='property-'+'a'.repeat(64),route='#listing/property/'+key;
const detail={kind:'property',key,sourceKey:key,title:'A kiválasztott ingatlan',listing:{type:'Lakás',location:'Debrecen',price:70,area:60,rooms:2,images:[]}};
const pair={kind:'property',id:'target-property',pair:{propertyId:'target-property',searchId:'active-search'},isExact:true};
const context={available:true,active:{kind:'search',id:'active-search',title:'Az aktív keresésem',locations:['Debrecen'],maxPrice:90},item:pair,canDecide:true,compatible:true,isExact:true,compatibilityScore:100,credits:10,likeCost:2,myDecision:null,hasUnseenExact:false,requiresApproximateConsent:false};
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function harness(overrides={}){
 const elements=new Map(),app={innerHTML:''},inserted=[],buttons=[{disabled:false},{disabled:false}],calls={render:[],decisions:[],toasts:[],confirmations:[],push:[],replace:[],back:0,expired:[],credits:0,scroll:0,activations:[],profiles:[],editors:[],modals:[],retiredConversations:0,repaints:0,activityPagingCancellations:0};let modal=null;
 const entryValues=new Map(),entryStorage={getItem:key=>entryValues.get(key)??null,setItem:(key,value)=>entryValues.set(key,value),removeItem:key=>entryValues.delete(key)};
 const assignHistoryUrl=url=>{const target=new URL(url,'https://listing.test'+ctx.location.pathname+ctx.location.search+ctx.location.hash);Object.assign(ctx.location,{pathname:target.pathname,search:target.search,hash:target.hash});};
 const ctx=vm.createContext({console,Promise,AbortController,Date,setTimeout:()=>0,clearTimeout:()=>{},location:{pathname:'/',search:'',hash:route},titles:Object.fromEntries(['discover','incoming','matches','messages','notifications','properties','searches','insights','credits','settings'].map(name=>[name,name])),isPublicLanding:()=>false,session:'session-a',busy:false,renderVersion:0,state:{user:{id:'viewer'},active:{kind:'search',id:'active-search'},credits:10},modalCleanup:null,incoming:[],incomingPage:null,workspaceCacheModel:null,workspaceCacheSession:null,imageIndex:0,page:'discover',tab:'recommended',feedbackPrompt:null,deferredFeedbackPrompt:null,matches:[],recommendationGeneration:0,profileCounterVersions:new Map(),notificationReadVersion:0,notificationViewVersion:0,currentNotificationIncoming:()=>null,recommendationScopeFor:()=>'',
  hasRoomParameters,listingHref,parsePublicListingRoute,createListingNavigationState,listingNavigationReturn,publicListingMarkup,listingDecisionMarkup,publicListingLoading,publicListingError,listingProfileOptionsMarkup,publicAuthorMarkup,accountTypeIconMarkup,normalizeAccountType,listingScopedConnection,listingOtherConnectionMarkup,publicPageMetadata:metadata=>{ctx.document.title=metadata.title;},...interestHelpers,...listingEntryHelpers,matchScoreClass,matchScoreMarkup,originFromListing,
  sessionStorage:entryStorage,loadListingEntryIntent:()=>listingEntryHelpers.loadListingEntryIntent(entryStorage),saveListingEntryIntent:intent=>listingEntryHelpers.saveListingEntryIntent(intent,entryStorage),clearListingEntryIntent:id=>listingEntryHelpers.clearListingEntryIntent(id,entryStorage),pauseEntryDraftAuth:value=>listingEntryHelpers.pauseEntryDraftAuth(value,entryStorage),entryDraftAuthPaused:()=>listingEntryHelpers.entryDraftAuthPaused(entryStorage),getModel:()=>ctx.model,hosted:true,authMessage:'',initError:null,authMode:'login',authPage:()=>{calls.authPages=(calls.authPages||0)+1;},openEmailCodePage:()=>{calls.emailCodePages=(calls.emailCodePages||0)+1;ctx.location.hash='#verify-email';},cleanupPublicEditor:()=>{},startOnboarding:(...args)=>{calls.onboarding??=[];calls.onboarding.push(args);},getListingEntry:async()=>({kind:'search',active:{profile:context.active,score:100,isExact:true,compatible:true,isActive:true,matchDetails:[]},alternatives:[],total:1,connection:null,unavailableReason:null}),
  document:{title:'',activeElement:{},contains:()=>false,addEventListener(){},createElement(){const node={hidden:true,innerHTML:'',className:'',attributes:{},setAttribute(name,value){this.attributes[name]=String(value);},getAttribute(name){return this.attributes[name]??null;},contains(target){return target===this;},focus(){ctx.document.activeElement=this;}};node.classList={add:name=>{node.className=[...new Set([...node.className.split(' ').filter(Boolean),name])].join(' ');},remove:name=>{node.className=node.className.split(' ').filter(value=>value!==name).join(' ');}};return node;},body:{style:{overflow:''},appendChild:element=>elements.set(element.id,element)},getElementById(id){if(elements.has(id))return elements.get(id);if(id==='active-profile-progress-status'&&elements.get('active-profile-progress')?.innerHTML.includes(id)){const status={textContent:''};elements.set(id,status);return status;}if(id==='person-info-content'&&modal?.innerHTML.includes('id="person-info-content"'))return {get innerHTML(){return modal.innerHTML;},set innerHTML(value){modal.innerHTML='<div id="person-info-content">'+value+'</div>';}};if(id==='app')return app;if(id==='public-listing'&&app.innerHTML.includes('id="public-listing"'))return {insertAdjacentHTML:(_position,value)=>inserted.push(value)};return null;},querySelector:selector=>selector==='.modal'?modal:null,querySelectorAll:()=>buttons},
  workspaceCacheCurrent:()=>!!ctx.state?.user?.id,observeHeaderCreditBalance:()=>{},paintHeaderCreditFeedback:()=>{},model:{getState:async()=>({active:{kind:'search',id:'active-search'}}),decide:async(item,liked,options)=>{calls.decisions.push({item,liked,options});return {}; }},
  onboardingSessionKey:()=>ctx.session,sameActive:(a,b)=>a?.id===b?.id&&a?.kind===b?.kind,fetchPublicListing:async()=>detail,getListingContext:async()=>context,getListingProfiles:async(...args)=>{calls.profiles.push(args);return {kind:'search',items:[{profile:context.active,score:100,isExact:true,compatible:true,isActive:true},{profile:{...context.active,id:'second-search',title:'Másik keresésem'},score:73,isExact:false,compatible:true,isActive:false}],total:2,offset:0,limit:50,hasMore:false};},getListingMap:async()=>({kind:'property',available:true,locationIds:['city:Debrecen'],externalUrl:null}),
  showDiscoveryInterestFeedback:item=>calls.confirmations.push(item),toast:(...args)=>calls.toasts.push(args),expireSession:async message=>{calls.expired.push(message);ctx.model=null;},openModal:html=>{ctx.modalCleanup?.();ctx.modalCleanup=null;ctx.notificationViewVersion++;const classes=new Set();modal={innerHTML:html,querySelector:()=>null,querySelectorAll:()=>[],setAttribute(name,value){this[name]=value;},classList:{add:name=>classes.add(name),toggle:(name,on)=>on?classes.add(name):classes.delete(name),contains:name=>classes.has(name)}};calls.modals.push(modal);},closeModal:()=>{if(modal)ctx.notificationViewVersion++;ctx.modalCleanup?.();ctx.modalCleanup=null;modal=null;},openEditor:(...args)=>calls.editors.push(args),openMessagesList:async()=>{ctx.page='messages';ctx.location.hash='#messages';},openConversation:async id=>{ctx.chatId=id;ctx.page='messages';ctx.location.hash='#messages/chat/'+encodeURIComponent(id);await ctx.render({reuse:true,preserve:true,resolveMatchId:id});},ensureWorkspaceSession:()=>true,adoptAcknowledgedActiveProfile:(kind,id)=>{ctx.state={...ctx.state,active:{kind,id}};},resetRecommendations:()=>{},retireActiveConversations:()=>{calls.retiredConversations++;},decoratePublicMatchSeen:()=>{},matchSeenAttributes:()=>'',markRenderedMatchesSeen:()=>{},markDiscoveryStale:()=>{},normalizeFeedbackPrompt:()=>null,openFeedbackPrompt:()=>{},openCreditsNeeded:()=>{calls.credits++;},celebrate:()=>{},render:async options=>{calls.render.push(options);},changePage:async page=>{ctx.page=page;},getLocation:()=>null,entityLocations:item=>(item?.locationIds||item?.locations||[]).map(id=>({id,kind:String(id).startsWith('street:')?'street':'city'})),num:value=>String(value??0),rangeLabel:(min,max,unit)=>[min,max].filter(value=>value!==null&&value!==undefined).join('–')+' '+unit,roomLabel:item=>String(item.rooms??item.wholeRooms??0)+' szoba',locationLabel:item=>item.city||item.location||item.locations?.join(', ')||'',photo:item=>item.images?.[0]||'/assets/living.jpg',
  run:async fn=>{const owner=ctx.model,session=ctx.session,origin=ctx.location.hash,release=()=>ctx.model===owner&&ctx.session===session;release.sameView=()=>release()&&ctx.location.hash===origin;release.closeModal=()=>{if(release())ctx.closeModal();};return fn(release);},
  // Scope guards are real product helpers. Queue and counter patching are
  // collaborators here; full frontend tests exercise their actual behavior.
  cancelActivityPaging:()=>{calls.activityPagingCancellations++;},matchesPageState:null,
  applyDecisionReceipt:(receipt,scope)=>{if(!ctx.currentDecisionScope(scope))return false;if(Number.isFinite(receipt.credits))ctx.state.credits=receipt.credits;return true;},consumeDiscoveryPair:()=>{},repaintCachedDiscovery:async()=>{calls.repaints++;},acceptFeedbackPrompt:prompt=>{ctx.feedbackPrompt=prompt;},
  history:{state:createListingNavigationState('/#discover','property',key,{page:'discover'}),pushState(state,_title,url){this.state=state;calls.push.push({state,url});assignHistoryUrl(url);},replaceState(state,_title,url){this.state=state;calls.replace.push({state,url});assignHistoryUrl(url);},back(){calls.back++;}},window:{scrollTo:()=>{},location:{assign:url=>{calls.assigned=url;}}},...overrides});
 if(ctx.model)ctx.model.activate=async(kind,id)=>{calls.activations.push({kind,id});};
 // Some legacy routing fixtures intentionally omit owned collections. Resolve
 // an available active entity from the current state without inventing one.
 ctx.activeEntity=()=>(ctx.state?.active?.kind==='property'?ctx.state?.properties:ctx.state?.searches)?.find(entity=>entity.id===ctx.state?.active?.id);
 ctx.routeLocation=createPublicRouteLocation(ctx.location,ctx.history);
 vm.runInContext(verificationSessionSource+brandSource+interestSource+progressSource+requestWindowSource+'\n'+incomingStateSource+listingSource+incomingBadgeSource+messagesRouteSource+decisionScopeSource+entrySource+personPopupSource+`;globalThis.listingTest={patchPublicIncomingInterest,publicListingPage,openListingDetails,pushListingNavigation,listingReturnNavigation,listingReturnPage,backFromListing,openListingMap,listingMapPage,decidePublicListing,confirmPublicDecisionProfile,get decisionChoice(){return publicDecisionChoice;},cancelPublicListingRequest,drawPublicListing,openListingProfiles,loadListingProfiles,selectListingProfile,openListingNewProfile,openListingEntry,loadListingEntry,selectEntryProfile,startListingEntryLogin,resumeListingEntryAfterAuth,entryNewProfile,entryScore,get entry(){return listingEntryGate;},get picker(){return listingProfilePicker;},loadPublicListingConnection,openPublicListingContact,openPublicListingChat,openOwnerInfo,loadOwnerPopup,openOwnerPopupChat,get ownerPopup(){return ownerPopupContext;},get view(){return publicListingView;},set view(value){publicListingView=value;}};`,ctx);
 return {ctx,api:ctx.listingTest,calls,app,buttons,inserted,setView(value={}){ctx.listingTest.view={route,detail,context,model:ctx.model,session:ctx.session,includeApproximate:false,...value};}};
}

test('public source entry offers both roles without reads, draft creation or activation and keeps login intent public',async()=>{
 for(const sourceKind of ['property','search']){
  const sourceKey=sourceKind+'-'+'e'.repeat(64),targetKind=sourceKind==='property'?'search':'property';let reads=0;
  const h=harness({model:null,state:null,getListingEntry:async()=>{reads++;}});
  await h.api.openListingEntry(targetKind,sourceKey,{source:{...detail,kind:sourceKind,sourceKey}});
  assert.match(h.calls.modals.at(-1).innerHTML,/listing-entry-login/);assert.match(h.calls.modals.at(-1).innerHTML,/listing-entry-new/);assert.equal(reads,0);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.onboarding?.length||0,0);
  h.api.startListingEntryLogin();assert.equal(h.ctx.location.hash,'#login');assert.equal(h.calls.authPages,1);
  const intent=h.ctx.loadListingEntryIntent();assert.deepEqual(Object.keys(intent).sort(),['createdAt','id','key','mode','sourceKind','targetKind']);assert.equal(intent.key,sourceKey);assert.equal(intent.sourceKind,sourceKind);assert.equal(intent.targetKind,targetKind);assert.equal(h.ctx.entryDraftAuthPaused(),true);
  assert.equal(h.api.entry,null,'Login closes the old gate rather than keeping an actionable stale modal');
  await h.api.openListingEntry(targetKind,sourceKey,{source:{...detail,kind:sourceKind,sourceKey}});h.api.entryNewProfile();
  assert.equal(h.calls.onboarding.length,1);assert.equal(h.calls.onboarding[0][0],targetKind);assert.equal(h.calls.onboarding[0][1],sourceKey);assert.equal(h.calls.onboarding[0][3].skipEntry,true);assert.equal(h.ctx.loadListingEntryIntent(),null);assert.equal(h.ctx.entryDraftAuthPaused(),false);
 }
});

test('pending verification keeps full public listings anonymous without private context, state or connection reads',async()=>{
 let publicReads=0,privateReads=0;
 const rejectPrivate=async()=>{privateReads++;throw new Error('Pending accounts cannot read private listing data');};
 const owner={verificationRequired:true,getState:rejectPrivate,getListingConnection:rejectPrivate};
 const h=harness({model:owner,fetchPublicListing:async()=>{publicReads++;return detail;},getListingContext:rejectPrivate});
 const previousState=h.ctx.state;
 assert.equal(await h.api.publicListingPage(),true);await settleConnection();
 assert.equal(publicReads,1);assert.equal(privateReads,0);assert.equal(h.ctx.model,owner);assert.equal(h.ctx.state,previousState);
 assert.equal(h.api.view.context,null);assert.equal(h.api.view.contextError,false);assert.equal(h.api.view.connection,null);
 assert.match(h.app.innerHTML,/A kiválasztott ingatlan/);assert.match(h.app.innerHTML,/landing-login/);
 assert.doesNotMatch(h.app.innerHTML,/public-listing-context|public-listing-decision|public-listing-connection-context|header-credits|Ez a saját ingatlanod|Az aktív profil adatai most nem tölthetők be/);
 assert.deepEqual(h.inserted,[]);assert.equal(h.calls.expired.length,0);assert.equal(h.calls.emailCodePages||0,0);
 await h.api.openPublicListingContact();await h.api.loadOwnerPopup(h.api.ownerPopup);
 assert.match(h.calls.modals.at(-1).innerHTML,/elérhetőségei jelenleg rejtve vannak/);
 assert.doesNotMatch(h.calls.modals.at(-1).innerHTML,/adatainak betöltése|nem sikerült betölteni|owner-popup-retry|mailto:|tel:/);
 assert.equal(privateReads,0);assert.equal(h.calls.expired.length,0);
});

test('pending verification does not automatically resume a saved listing entry intent',async()=>{
 for(const destination of ['#login',route]){
  let reads=0;
  const rejectRead=async()=>{reads++;throw new Error('Automatic entry must wait for verification');};
  const h=harness({model:{verificationRequired:true,getState:rejectRead,getListingConnection:rejectRead},fetchPublicListing:rejectRead,getListingContext:rejectRead,getListingEntry:rejectRead,getListingProfiles:rejectRead});
  const intent=h.ctx.createListingEntryIntent('property',key,'search');h.ctx.saveListingEntryIntent(intent);h.ctx.pauseEntryDraftAuth(true);h.ctx.location.hash=destination;
  assert.equal(await h.api.resumeListingEntryAfterAuth(intent.id),false);assert.equal(reads,0);
  assert.equal(h.ctx.location.hash,destination);assert.equal(h.ctx.loadListingEntryIntent().id,intent.id);assert.equal(h.ctx.entryDraftAuthPaused(),true);
  assert.equal(h.api.entry,null);assert.equal(h.calls.modals.length,0);assert.equal(h.calls.emailCodePages||0,0);assert.equal(h.calls.push.length,0);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.onboarding?.length||0,0);
 }
});

test('explicit listing entry from a pending account opens code verification before any protected reads or changes',async()=>{
 for(const sourceKind of ['property','search']){
  const sourceKey=sourceKind+'-'+'e'.repeat(64),targetKind=sourceKind==='property'?'search':'property';let reads=0;
  const rejectRead=async()=>{reads++;throw new Error('Explicit entry must verify first');};
  const h=harness({model:{verificationRequired:true,getState:rejectRead,getListingConnection:rejectRead},getListingEntry:rejectRead,getListingProfiles:rejectRead,getListingContext:rejectRead});
  assert.equal(await h.api.openListingEntry(targetKind,sourceKey,{source:{...detail,kind:sourceKind,sourceKey}}),false);
  assert.equal(h.calls.emailCodePages,1);assert.equal(h.ctx.location.hash,'#verify-email');assert.equal(reads,0);
  assert.equal(h.api.entry,null);assert.equal(h.calls.modals.length,0);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.onboarding?.length||0,0);assert.equal(h.ctx.loadListingEntryIntent(),null);
 }
});

test('entry summaries finishing after another gate opens cannot replace the new source or modal',async()=>{
 const pending=deferred(),h=harness({getListingEntry:async(_kind,sourceKey)=>sourceKey===key?pending.promise:{kind:'search',active:null,alternatives:[],total:0,connection:null}});
 const old=h.api.openListingEntry('search',key,{source:detail});await Promise.resolve();const oldGate=h.api.entry;
 const nextKey='property-'+'f'.repeat(64);await h.api.openListingEntry('search',nextKey,{source:{...detail,sourceKey:nextKey}});const nextGate=h.api.entry,html=h.calls.modals.at(-1).innerHTML;
 pending.resolve({kind:'search',active:null,alternatives:[],total:99,connection:{connected:true,matchId:'stale-match'}});await old;
 assert.notEqual(nextGate,oldGate);assert.equal(h.api.entry,nextGate);assert.equal(h.api.entry.key,nextKey);assert.equal(h.calls.modals.at(-1).innerHTML,html);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
});

test('a late entry authorization error after navigation cannot expire the current session',async()=>{
 const pending=deferred(),h=harness({getListingEntry:async()=>pending.promise});const loading=h.api.openListingEntry('search',key,{source:detail});await Promise.resolve();
 h.ctx.location.hash='#messages';pending.reject(Object.assign(new Error('Old session read'),{status:401}));await loading;
 assert.equal(h.calls.expired.length,0);assert.equal(h.calls.activations.length,0);assert.equal(h.ctx.location.hash,'#messages');
});

test('entry criteria inspection is read-only and existing-profile selection activates only the explicit owned choice',async()=>{
 const target={...context.active,id:'better-search',title:'Jobban illő keresésem'},row={profile:target,score:89,compatible:true,isExact:false,isActive:false,matchDetails:[{key:'rooms',label:'Szobaszám',expected:'Legalább 3 szoba',actual:'2 szoba',matches:false}]};
 const h=harness({getListingEntry:async()=>({kind:'search',active:null,alternatives:[row],total:1,connection:null})});h.ctx.location.hash='#landing';h.ctx.history.state=null;
 h.ctx.model.getState=async()=>({user:{id:'viewer'},active:{kind:'search',id:'active-search'},properties:[],searches:[target]});h.ctx.activateProfile=async(kind,id)=>{h.calls.activations.push({kind,id});};
 await h.api.openListingEntry('search',key,{source:detail});const gate=h.api.entry;h.api.entryScore('search',target.id);
 assert.equal(gate.comparison,row);assert.match(h.calls.modals.at(-1).innerHTML,/2 szoba/);assert.match(h.calls.modals.at(-1).innerHTML,/89% egyezés a keresési feltételeiddel/);assert.doesNotMatch(h.calls.modals.at(-1).innerHTML,/Jobban illő keresésem|<a\b/);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
 await h.api.selectEntryProfile('search','unlisted-profile');assert.equal(h.calls.activations.length,0,'A raw unpainted ID is never an authorized selection');
 await h.api.selectEntryProfile('search',target.id);assert.deepEqual(h.calls.activations,[{kind:'search',id:target.id}]);assert.equal(h.ctx.routeLocation.hash,route);assert.equal(h.ctx.state.active.id,target.id);assert.equal(h.api.entry,null);assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.onboarding?.length||0,0);assert.equal(h.calls.retiredConversations,1);
});

test('entry selection from landing cannot be redirected by a remembered Messages workspace page',async()=>{
 for(const sourceKind of ['property','search']){
  const ownKind=sourceKind==='property'?'search':'property',sourceKey=sourceKind+'-'+'e'.repeat(64),profile={kind:ownKind,id:'better-owned-profile',title:'Jobban illő saját profil',type:'Lakás'},row={profile,score:95,compatible:true,isExact:false,isActive:false,matchDetails:[]};
  const h=harness({page:'messages',getListingEntry:async()=>({kind:ownKind,active:null,alternatives:[row],total:1,connection:null})});
  h.ctx.location.hash='#landing';h.ctx.history.state=null;h.ctx.drawWorkspace=()=>{h.calls.draws=(h.calls.draws||0)+1;};
  Object.assign(h.ctx,{retireChatComposer:()=>{h.calls.retiredConversations++;},cancelWorkspaceRead:()=>{},closeStaleConnectionScore:()=>{},updateWorkspaceActiveProfile:()=>{},updateActiveProfileNav:()=>{}});
  vm.runInContext(activeAdoptionSource+conversationRetirementSource,h.ctx);
  h.ctx.model.getState=async()=>({user:{id:'viewer'},active:{kind:ownKind,id:'old-owned-profile'},properties:ownKind==='property'?[profile]:[],searches:ownKind==='search'?[profile]:[]});
  h.ctx.activateProfile=async(kind,id)=>{h.calls.activations.push({kind,id});};
  await h.api.openListingEntry(ownKind,sourceKey,{source:{...detail,kind:sourceKind,key:sourceKey,sourceKey}});await h.api.selectEntryProfile(ownKind,profile.id);
  assert.deepEqual(h.calls.activations,[{kind:ownKind,id:profile.id}]);assert.deepEqual(h.calls.replace,[],'Retiring an old conversation must not rewrite a non-message route');
  assert.equal(h.calls.draws||0,0,'The remembered workspace page must not replace the landing page with Messages');
  assert.deepEqual(h.calls.push.map(value=>value.url),[listingHref(sourceKind,sourceKey)]);assert.equal(h.ctx.routeLocation.hash,'#listing/'+sourceKind+'/'+sourceKey);
  assert.equal(h.ctx.history.state.otthonraListingNavigation.from,'/#landing');assert.equal(h.api.entry,null);assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.onboarding?.length||0,0);
 }
});

test('retiring an active conversation still returns an actual chat route to its Messages list',()=>{
 const h=harness({page:'messages'});h.ctx.location.hash='#messages/chat/old-match';h.ctx.retireChatComposer=()=>{};h.ctx.drawWorkspace=()=>{h.calls.draws=(h.calls.draws||0)+1;};
 h.ctx.matchesPageState={hasMore:true,nextCursor:'old-profile-page'};
 vm.runInContext(conversationRetirementSource+'retireActiveConversations();',h.ctx);
 assert.equal(h.ctx.routeLocation.hash,'#messages');assert.equal(h.calls.replace.length,1);assert.equal(h.calls.draws,1);
 assert.equal(h.calls.activityPagingCancellations,1);assert.equal(h.ctx.matchesPageState,null,'An old profile’s page cursor cannot survive conversation retirement');
});

test('entry login return requires the matching intent, current public destination and unchanged session',async()=>{
 const h=harness(),intent=h.ctx.createListingEntryIntent('property',key,'search');h.ctx.saveListingEntryIntent(intent);h.ctx.pauseEntryDraftAuth(true);
 h.ctx.location.hash='#messages';assert.equal(await h.api.resumeListingEntryAfterAuth(intent.id),false);assert.equal(h.calls.render.length,0);assert.equal(h.ctx.loadListingEntryIntent().id,intent.id);
 h.ctx.location.hash='#login';assert.equal(await h.api.resumeListingEntryAfterAuth('a-different-intent'),false);assert.equal(h.ctx.location.hash,'#login');
 const pending=deferred();h.ctx.fetchPublicListing=async()=>pending.promise;
 const resume=h.api.resumeListingEntryAfterAuth(intent.id);await Promise.resolve();h.ctx.session='new-session';pending.resolve(detail);await resume;
 assert.equal(h.api.entry,null);assert.equal(h.ctx.loadListingEntryIntent().id,intent.id);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.onboarding?.length||0,0);
});

function preflightHarness(activeKind='search'){
 const sourceKind=activeKind==='search'?'property':'search',sourceKey=sourceKind+'-'+'d'.repeat(64),active={kind:activeKind,id:'current-owned',title:'A jelenlegi saját profil'},better={kind:activeKind,id:'best-owned',title:'Egy másik, jobban illő saját profil'},other={kind:activeKind,id:'second-owned',title:'Még egy saját profil'};
 const h=harness();h.ctx.location.hash='#listing/'+sourceKind+'/'+sourceKey;h.ctx.history.state=null;
 h.ctx.state={user:{id:'viewer'},active:{kind:activeKind,id:active.id},credits:20,properties:activeKind==='property'?[active,better,other]:[],searches:activeKind==='search'?[active,better,other]:[]};
 const entry={kind:activeKind,active:{profile:active,score:66,compatible:true,isActive:true},alternatives:[{profile:other,score:77,compatible:true,isActive:false},{profile:better,score:94,compatible:true,isActive:false}],total:3};
 h.ctx.getListingEntry=async(kind,key,options)=>{h.calls.entryReads??=[];h.calls.entryReads.push({kind,key,options});return entry;};
 const activeContext=()=>({...context,active:{...h.ctx.state.active,title:active.title},compatibilityScore:h.ctx.state.active.id===better.id?94:66,credits:h.ctx.state.credits,item:{...pair,kind:sourceKind,id:'viewed-foreign',pair:{propertyId:activeKind==='property'?h.ctx.state.active.id:'viewed-foreign',searchId:activeKind==='search'?h.ctx.state.active.id:'viewed-foreign'}},isExact:false});
 const target={...detail,kind:sourceKind,key:sourceKey,sourceKey};h.setView({route:h.ctx.location.hash,detail:target,context:activeContext()});
 h.ctx.fetchPublicListing=async()=>target;h.ctx.getListingContext=async()=>activeContext();h.ctx.model.getState=async()=>h.ctx.state;
 return {...h,active,better,entry,sourceKind,sourceKey};
}
test('paused own or foreign listings block direct decisions before profile lookup and become actionable only after resuming',async()=>{
 for(const activeKind of ['search','property'])for(const pausedSide of ['active','foreign']){
  const h=preflightHarness(activeKind),view=h.api.view;
  if(pausedSide==='active')h.active.paused=true;else view.detail={...view.detail,listing:{...view.detail.listing,paused:true}};
  // Keep the loaded canDecide flag true to exercise the local pause fence
  // against a stale previously actionable listing context.
  assert.equal(view.context.canDecide,true);assert.equal(h.ctx.activeEntity(),h.active);
  await h.api.decidePublicListing(true);await h.api.decidePublicListing(false);
  assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.entryReads?.length||0,0);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.modals.length,0);assert.equal(h.api.decisionChoice,null);
  h.active.paused=false;view.detail={...view.detail,listing:{...view.detail.listing,paused:false}};h.entry.alternatives=[];
  await h.api.decidePublicListing(true);assert.equal(h.calls.decisions.length,1);assert.equal(h.calls.decisions[0].options.listingKey,h.sourceKey);
 }
});
test('a backend pause conflict refreshes the exact viewed listing once without replaying the rejected decision',async()=>{
 for(const activeKind of ['search','property']){
  const h=preflightHarness(activeKind),original=h.api.view,pausedDetail={...original.detail,listing:{...original.detail.listing,paused:true}},pausedContext={...original.context,canDecide:false,unavailableReason:'paused',item:{...original.context.item,paused:true}};
  h.entry.alternatives=[];let detailReads=0,contextReads=0;
  h.ctx.model.decide=async(item,liked,options)=>{h.calls.decisions.push({item,liked,options});throw Object.assign(new Error('Ez a hirdetés jelenleg szünetel.'),{status:409,code:'LISTING_PAUSED'});};
  h.ctx.fetchPublicListing=async()=>{detailReads++;return pausedDetail;};h.ctx.getListingContext=async()=>{contextReads++;return pausedContext;};
  await h.api.decidePublicListing(true);
  assert.equal(h.calls.decisions.length,1);assert.equal(detailReads,1);assert.equal(contextReads,1);assert.equal(h.api.view.detail.listing.paused,true);assert.equal(h.api.view.context.canDecide,false);assert.equal(h.api.view.context.unavailableReason,'paused');assert.match(h.app.innerHTML,/Ez a hirdetés jelenleg szünetel/);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.replace.length,0);assert.equal(h.calls.toasts.length,1);assert.equal(h.calls.toasts[0][1],true);
  await h.api.decidePublicListing(true);assert.equal(h.calls.decisions.length,1,'The refreshed paused view cannot resubmit the write');assert.equal(detailReads,1);
 }
});
test('detail interest offers only the current and strongest better profile and requires an explicit choice',async()=>{
 for(const activeKind of ['search','property']){
  const h=preflightHarness(activeKind);await h.api.decidePublicListing(true);
  assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.entryReads.length,1);assert.equal(h.calls.entryReads[0].options.forDecision,true);
  const modal=h.calls.modals.at(-1);assert.match(modal.innerHTML,/public-listing-better-profile-title/);assert.match(modal.innerHTML,/A jelenlegi/);assert.match(modal.innerHTML,/class="match-score-value">66%<\/span><small class="match-score-label">egyezés/);assert.match(modal.innerHTML,/class="match-score-value">94%<\/span><small class="match-score-label">egyezés/);assert.doesNotMatch(modal.innerHTML,/class="match-score-value">77%<\/span><small class="match-score-label">egyezés/);
  assert.match(modal.innerHTML,activeKind==='search'?/Melyik keresésedről/:/Melyik ingatlanodról/);
  await h.api.confirmPublicDecisionProfile(activeKind,'unoffered-profile');assert.equal(h.calls.decisions.length,0);
  await h.api.confirmPublicDecisionProfile(activeKind,h.active.id);assert.equal(h.calls.decisions.length,1);assert.equal(h.calls.entryReads.length,1);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions[0].options.listingKey,h.sourceKey);
  assert.equal(h.calls.decisions[0].item.pair[activeKind==='search'?'searchId':'propertyId'],h.active.id);
  await h.api.confirmPublicDecisionProfile(activeKind,h.active.id);assert.equal(h.calls.decisions.length,1,'A dismissed or confirmed modal cannot replay the write');
 }
});
test('selecting the better profile activates it then sends against the reloaded exact viewed pair',async()=>{
 for(const activeKind of ['search','property']){
  const h=preflightHarness(activeKind);await h.api.decidePublicListing(true);await h.api.confirmPublicDecisionProfile(activeKind,h.better.id);
  assert.deepEqual(h.calls.activations,[{kind:activeKind,id:h.better.id}]);assert.equal(h.ctx.state.active.id,h.better.id);assert.equal(h.calls.entryReads.length,1);assert.equal(h.calls.decisions.length,1);assert.equal(h.calls.decisions[0].options.listingKey,h.sourceKey);
  assert.equal(h.calls.decisions[0].item.pair[activeKind==='search'?'searchId':'propertyId'],h.better.id);assert.equal(h.api.decisionChoice,null);
 }
});
test('closing the better-profile offer restores actions without activating or sending',async()=>{
 const h=preflightHarness();await h.api.decidePublicListing(true);assert.ok(h.api.decisionChoice);h.ctx.closeModal();
 assert.equal(h.api.decisionChoice,null);assert.ok(h.buttons.every(button=>!button.disabled));assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
});
test('stale better-profile reads cannot prompt or submit after a route, session, profile or modal change',async()=>{
 for(const change of ['route','session','profile','modal']){
  const h=preflightHarness(),pending=deferred();h.ctx.getListingEntry=async()=>pending.promise;
  const sending=h.api.decidePublicListing(true);await Promise.resolve();
  if(change==='route')h.ctx.location.hash='#messages';else if(change==='session')h.ctx.session='new-session';else if(change==='profile')h.ctx.state.active={kind:'search',id:'another-owned'};else h.ctx.openModal('A newer dialog');
  pending.resolve(h.entry);await sending;assert.equal(h.api.decisionChoice,null);assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.activations.length,0);if(change==='modal')assert.equal(h.calls.modals.at(-1).innerHTML,'A newer dialog');
 }
});
test('a same-view modal interruption restores contact actions after a cancelled better-profile lookup',async()=>{
 const h=preflightHarness(),pending=deferred();h.ctx.getListingEntry=async()=>pending.promise;
 const sending=h.api.decidePublicListing(true);await Promise.resolve();assert.ok(h.buttons.every(button=>button.disabled),'Only the pending lookup temporarily disables detail actions');
 h.ctx.openModal('A newer unrelated dialog');pending.resolve(h.entry);await sending;
 assert.equal(h.api.decisionChoice,null);assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.modals.at(-1).innerHTML,'A newer unrelated dialog');
 assert.ok(h.buttons.every(button=>!button.disabled),'A cancelled preflight leaves the same listing actionable after the unrelated dialog closes');
 h.ctx.closeModal();h.ctx.getListingEntry=async()=>({...h.entry,alternatives:[]});await h.api.decidePublicListing(true);assert.equal(h.calls.decisions.length,1,'The user can retry the original contact action');
});
test('opening then closing another modal fences the old preflight even when modal identity returns to empty',async()=>{
 for(const outcome of ['success','unauthorized']){
  const h=preflightHarness(),pending=deferred();h.ctx.getListingEntry=async()=>pending.promise;
  const sending=h.api.decidePublicListing(true);await Promise.resolve();
  h.ctx.openModal('A temporary unrelated dialog');h.ctx.closeModal();
  if(outcome==='success')pending.resolve(h.entry);else pending.reject(Object.assign(new Error('Old authorization read'),{status:401}));
  await sending;assert.equal(h.api.decisionChoice,null);assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.expired.length,0);assert.equal(h.calls.modals.length,1,'The retired lookup cannot reopen a profile offer after another workflow finished');assert.ok(h.buttons.every(button=>!button.disabled));
 }
});
test('a rejected alternate activation or lost listing context cannot submit an interest',async()=>{
 for(const stage of ['activation','context']){
  const h=preflightHarness();await h.api.decidePublicListing(true);
  if(stage==='activation')h.ctx.model.activate=async()=>{throw new Error('Activation failed');};else h.ctx.getListingContext=async()=>{throw new Error('Context failed');};
  await assert.rejects(h.api.confirmPublicDecisionProfile('search',h.better.id),/Activation failed|új profil adatai/);assert.equal(h.calls.decisions.length,0);assert.equal(h.api.decisionChoice,null);
 }
});

test('a full listing uses its own pair and returns a discovery decision to discovery without consulting feed[0]',async()=>{
 const h=harness();h.setView();h.ctx.feed=[{pair:{propertyId:'wrong-first-property',searchId:'wrong-search'}}];
 await h.api.decidePublicListing(true);
 assert.equal(h.calls.decisions.length,1);assert.equal(h.calls.decisions[0].item,pair);assert.equal(h.calls.decisions[0].liked,true);assert.equal(Object.hasOwn(h.calls.decisions[0].options,'allowApproximate'),false);assert.equal(h.calls.decisions[0].options.resolveMatch,false);assert.equal(h.calls.decisions[0].options.listingKey,key);
 assert.equal(h.ctx.location.hash,'#discover');assert.equal(h.ctx.location.pathname,'/');assert.equal(h.calls.replace[0].url,'/#discover');assert.equal(h.ctx.page,'discover');assert.equal(h.ctx.tab,'recommended');assert.equal(h.api.view,null);assert.equal(h.calls.repaints,1);
 assert.deepEqual(h.calls.confirmations,[pair]);assert.deepEqual(h.calls.toasts,[]);assert.equal(h.calls.scroll,0,'Returning to discovery does not scroll to the replacement header');
});

test('a mutual discovery interest uses its match dialog without a duplicate sent toast',async()=>{
 const h=harness();h.setView();h.ctx.model.decide=async()=>({match:{id:'matched-pair'}});
 await h.api.decidePublicListing(true);assert.deepEqual(h.calls.toasts,[]);assert.deepEqual(h.calls.confirmations,[]);
});
test('a new mutual interest on a directly opened listing offers authorized contact methods immediately',async()=>{
 const h=harness(),celebrations=[];h.ctx.history.state=null;h.setView();h.ctx.celebrate=(...args)=>celebrations.push(args);
 h.ctx.model.decide=async()=>({matchId:'existing-match'});h.ctx.model.getListingConnection=async()=>connectedReceipt();
 await h.api.decidePublicListing(true);assert.equal(celebrations.length,1);assert.equal(celebrations[0][0].partner.email,'anna@example.test');assert.equal(celebrations[0][1].publicListing,true);assert.equal(h.ctx.location.hash,route);assert.equal(h.calls.activations.length,0);
});
test('late direct-listing match contacts do not replace a newly opened dialog',async()=>{
 const h=harness(),pending=deferred(),celebrations=[];h.ctx.history.state=null;h.setView();h.ctx.celebrate=(...args)=>celebrations.push(args);
 h.ctx.model.decide=async()=>({matchId:'existing-match'});h.ctx.model.getListingConnection=async()=>pending.promise;
 const decision=h.api.decidePublicListing(true);await settleConnection();h.ctx.openModal('A newly opened dialog');pending.resolve(connectedReceipt());await decision;assert.equal(celebrations.length,0);assert.equal(h.calls.decisions.length,0,'The decision stub is never replayed');
});
test('confirmed ownership is independent of an active-profile change during detail loading',async()=>{
 const h=harness({getListingContext:async()=>({...context,unavailableReason:'own_listing',active:{kind:'property',id:'previous-active'}})});
 await h.api.publicListingPage();assert.match(h.app.innerHTML,/Ez a saját ingatlanod/);assert.doesNotMatch(h.app.innerHTML,/Melyik keresésedhez|public-listing-context|public-listing-invitation|Az aktív profil adatai most nem tölthetők be/);
});

test('a directly viewed partial listing is actionable even when unseen exact recommendations remain',async()=>{
 for(const hasUnseenExact of [false,true]){
  const h=harness(),partial={...context,isExact:false,item:{...pair,isExact:false},requiresApproximateConsent:true,hasUnseenExact};
  h.setView({context:partial});await h.api.decidePublicListing(false);
  assert.equal(h.calls.decisions.length,1,'Public details do not require the discovery partial-results opt-in');
  assert.equal(h.calls.decisions[0].item,partial.item);assert.equal(h.calls.decisions[0].options.listingKey,key,'The server validates the viewed listing against this exact pair');
  assert.equal(h.ctx.location.hash,'#discover');
 }
});

test('already handled listings, stale sessions and insufficient credits never submit another paid decision',async()=>{
 const h=harness();
 for(const changed of [{context:{...context,myDecision:'liked'}},{context:{...context,canDecide:false}},{contextError:true},{session:'old-session'},{route:'#listing/property/other'}]){h.setView(changed);await h.api.decidePublicListing(true);}
 assert.equal(h.calls.decisions.length,0);
 h.setView({context:{...context,credits:1}});await h.api.decidePublicListing(true);assert.equal(h.calls.credits,1);assert.equal(h.calls.decisions.length,0);
 await h.api.decidePublicListing(false);assert.equal(h.calls.decisions.length,1);assert.equal(h.calls.decisions[0].liked,false);
});

test('a decision completing after a route change does not pull the user back from another page',async()=>{
 const response=deferred(),h=harness();h.setView();h.ctx.model.decide=async(...args)=>{h.calls.decisions.push(args);return response.promise;};
 const pending=h.api.decidePublicListing(true);await settleConnection();assert.equal(h.calls.decisions.length,1);h.ctx.location.hash='#credits';response.resolve({});await pending;
 assert.equal(h.calls.decisions.length,1);assert.equal(h.ctx.location.hash,'#credits');assert.equal(h.calls.replace.length,0);assert.equal(h.calls.render.length,0);
});

test('stale listing loads cannot replace a newer route or authenticated account',async()=>{
 const load=deferred(),h=harness({fetchPublicListing:()=>load.promise});
 const pending=h.api.publicListingPage();h.ctx.location.hash='#landing';load.resolve(detail);assert.equal(await pending,false);assert.doesNotMatch(h.app.innerHTML,/A kiválasztott ingatlan/);
 const next=deferred();h.ctx.fetchPublicListing=()=>next.promise;h.ctx.location.hash=route;
 const other=h.api.publicListingPage();h.ctx.session='session-b';next.resolve(detail);assert.equal(await other,false);assert.doesNotMatch(h.app.innerHTML,/A kiválasztott ingatlan/);
});

test('same-route in-flight loads are scoped to the account session',async()=>{
 const old=deferred(),fresh=deferred();let loads=0;
 const h=harness({fetchPublicListing:()=>++loads===1?old.promise:fresh.promise});
 const first=h.api.publicListingPage();h.ctx.session='session-b';
 const second=h.api.publicListingPage();assert.equal(loads,2,'A new session must load its own context instead of reusing the old promise');
 fresh.resolve({...detail,title:'Az új fiók nézete'});assert.equal(await second,true);old.resolve(detail);assert.equal(await first,false);assert.match(h.app.innerHTML,/Az új fiók nézete/);
});

test('a concurrent active-profile change leaves public content visible but refuses an obsolete decision context',async()=>{
 const h=harness();h.ctx.model.getState=async()=>({active:{kind:'search',id:'new-active-search'}});
 assert.equal(await h.api.publicListingPage(),true);assert.equal(h.api.view.context,null);assert.equal(h.api.view.contextError,true);assert.ok(h.inserted.some(value=>value.includes('Újrapróbálom')));assert.match(h.app.innerHTML,/A kiválasztott ingatlan/);
 await h.api.decidePublicListing(true);assert.equal(h.calls.decisions.length,0);
});

test('expiry from either authenticated listing read ends the session instead of leaving actionable stale context',async()=>{
 for(const where of ['context','state']){
  const h=harness(),error=Object.assign(new Error('A munkamenet lejárt.'),{status:401});
  if(where==='context')h.ctx.getListingContext=async()=>{throw error;};else h.ctx.model.getState=async()=>{throw error;};
  assert.equal(await h.api.publicListingPage(),false);assert.equal(h.calls.expired.length,1);assert.equal(h.ctx.model,null);assert.doesNotMatch(h.app.innerHTML,/public-listing-decision/);
 }
});

test('a completed listing write from an older account session cannot navigate the newly selected account',async()=>{
 const response=deferred(),h=harness();h.setView();h.ctx.model.decide=async()=>response.promise;
 const pending=h.api.decidePublicListing(true);h.ctx.session='new-account-session';response.resolve({});await pending;
 assert.equal(h.calls.replace.length,0);assert.equal(h.calls.render.length,0);assert.equal(h.ctx.location.hash,route);
});

test('listing navigation records its origin and an explicit back action uses browser history',async()=>{
 const h=harness();h.ctx.location.hash='#incoming';h.api.openListingDetails({...pair,publicListingKey:key},'incoming');
 assert.equal(h.ctx.location.pathname,'/ingatlan/'+key);assert.equal(h.ctx.location.hash,'');assert.equal(h.ctx.routeLocation.hash,route);assert.equal(h.calls.push.length,1);assert.equal(h.calls.push[0].state.otthonraListingNavigation.from,'/#incoming');assert.equal(h.calls.push[0].state.otthonraListingNavigation.page,'incoming');
 await h.api.backFromListing();assert.equal(h.calls.back,1);assert.equal(h.calls.render.length,1);
 h.ctx.history.state=null;const before=h.ctx.location.hash;await h.api.backFromListing();assert.equal(h.ctx.location.hash,before);assert.equal(h.calls.back,1,'A direct entry has no invented destination');
});
test('every internal listing entry records its own page instead of assuming discovery',async()=>{
 for(const origin of ['#discover','#incoming','#matches','#messages','#properties','#searches','#notifications','#credits','#settings','#insights','#landing','#campaign/seller','#map-search']){
  const h=harness();h.ctx.location.hash=origin;h.api.openListingDetails({...pair,publicListingKey:key});
  const saved=h.calls.push[0]?.state.otthonraListingNavigation;assert.equal(saved?.from,'/'+origin,origin);assert.equal(saved.to,'/ingatlan/'+key);
  assert.equal(h.api.listingReturnPage(),['#landing','#campaign/seller','#map-search'].includes(origin)?null:origin.slice(1));
  await h.api.backFromListing();assert.equal(h.calls.back,1);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
 }
});
test('opening a listing from a conversation and Back preserves that exact chat origin',async()=>{
 const h=harness(),origin='#messages/chat/existing-match';h.ctx.location.hash=origin;h.ctx.page='messages';h.ctx.chatId='existing-match';
 h.ctx.history.back=()=>{h.calls.back++;h.ctx.location.hash=new URL(h.ctx.history.state.otthonraListingNavigation.from,'https://listing.test').hash;};
 h.api.openListingDetails({...pair,publicListingKey:key});
 const saved=h.calls.push[0]?.state.otthonraListingNavigation;
 assert.equal(saved.from,'/'+origin);assert.equal(saved.page,'messages');assert.equal(h.api.listingReturnPage(),'messages');assert.equal(h.ctx.location.pathname,'/ingatlan/'+key);assert.equal(h.ctx.location.hash,'');assert.equal(h.ctx.routeLocation.hash,route);
 await h.api.backFromListing();assert.equal(h.calls.back,1);assert.equal(h.ctx.location.hash,origin);assert.equal(h.ctx.chatId,'existing-match');assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
});
test('a same-listing click does not overwrite existing provenance or add another history entry',()=>{
 const h=harness(),before=JSON.stringify(h.ctx.history.state);assert.equal(h.api.pushListingNavigation('property',key),false);assert.equal(h.calls.push.length,0);assert.equal(JSON.stringify(h.ctx.history.state),before);
});
test('loading and failed detail reads retain their actual origin without remounting a fabricated start page',async()=>{
 const load=deferred(),h=harness({fetchPublicListing:()=>load.promise});h.ctx.location.hash='#messages';h.api.openListingDetails({...pair,publicListingKey:key});
 const pending=h.api.publicListingPage();assert.match(h.app.innerHTML,/data-action="public-listing-back">Vissza<\/button>/);load.reject(Object.assign(new Error('Unavailable'),{status:404}));assert.equal(await pending,false);
 assert.match(h.app.innerHTML,/public-listing-error/);assert.match(h.app.innerHTML,/data-action="public-listing-back">Vissza<\/button>/);assert.doesNotMatch(h.app.innerHTML,/Vissza a kezdőoldalra/);await h.api.backFromListing();assert.equal(h.calls.back,1);
});

test('map navigation keeps the listing return origin and exact-address external links are opened directly',async()=>{
 const h=harness();h.setView({map:{available:true,locationIds:['city:Debrecen'],externalUrl:null}});
 await h.api.openListingMap('property',key);assert.equal(h.ctx.location.hash,'#map-view/property/'+key);assert.equal(h.calls.push[0].state.otthonraMapReturn,route);assert.equal(Object.hasOwn(h.calls.push[0].state,'otthonraListingReturn'),false,'The map entry never fabricates a listing origin');
 h.ctx.location.hash=route;h.setView({map:{available:true,locationIds:[],externalUrl:'https://www.google.com/maps/search/?api=1&query=Debrecen'}});
 await h.api.openListingMap('property',key);assert.match(h.calls.assigned,/google\.com\/maps/);assert.equal(h.calls.push.length,1);
});

test('an old-session map lookup cannot navigate or emit an error in a new session',async()=>{
 const lookup=deferred(),h=harness({getListingMap:()=>lookup.promise});
 const pending=h.api.openListingMap('property',key);h.ctx.session='session-b';lookup.reject(new Error('Old session request failed'));await pending;
 assert.equal(h.calls.toasts.length,0);assert.equal(h.calls.push.length,0);assert.equal(h.calls.assigned,undefined);
});

test('profile options are read-only until an offered opposite-kind profile is selected',async()=>{
 const h=harness();h.setView();await h.api.openListingProfiles();
 assert.equal(h.calls.profiles.length,1);assert.deepEqual(h.calls.profiles[0].slice(0,2),['property',key]);
 assert.equal(h.calls.profiles[0][2].offset,0);assert.equal(h.calls.profiles[0][2].limit,50);assert.ok(h.calls.profiles[0][2].signal instanceof AbortSignal);
 assert.match(h.api.picker.modal.innerHTML,/Másik keresésem/);assert.match(h.api.picker.modal.innerHTML,/73%/);assert.match(h.api.picker.modal.innerHTML,/100%/);
 await h.api.selectListingProfile('property','second-search');await h.api.selectListingProfile('search','not-offered');assert.equal(h.calls.activations.length,0);
 const picker=h.api.picker;h.ctx.closeModal();assert.equal(picker.controller.signal.aborted,true);assert.equal(h.calls.activations.length,0);assert.equal(h.api.picker,null);
 h.setView();await h.api.openListingProfiles();h.ctx.model.getState=async()=>({user:{id:'viewer'},active:{kind:'search',id:'second-search'}});h.ctx.getListingContext=async()=>({...context,active:{...context.active,id:'second-search',title:'Másik keresésem'},compatibilityScore:73,isExact:false});
 await h.api.selectListingProfile('search','second-search');
 assert.deepEqual(h.calls.activations,[{kind:'search',id:'second-search'}]);assert.equal(h.ctx.location.hash,route);assert.equal(h.api.view.context.active.id,'second-search');assert.equal(h.api.view.context.compatibilityScore,73);assert.equal(h.calls.decisions.length,0);assert.equal(h.api.picker,null);
});

test('profile pagination preserves earlier rows and never changes the active selection',async()=>{
 const h=harness();h.setView();let count=0;
 h.ctx.getListingProfiles=async(_kind,_key,options)=>{h.calls.profiles.push(options);return ++count===1?{kind:'search',items:[{profile:context.active,score:100,isExact:true,compatible:true,isActive:true}],total:51,offset:0,limit:50,hasMore:true}:{kind:'search',items:[{profile:{...context.active,id:'last-search',title:'Utolsó keresésem'},score:0,compatible:false,isExact:false,isActive:false}],total:51,offset:50,limit:50,hasMore:false};};
 await h.api.openListingProfiles();await h.api.loadListingProfiles(h.api.picker,true);
 assert.deepEqual(h.calls.profiles.map(value=>value.offset),[0,50]);assert.equal(h.api.picker.page.items.length,2);assert.match(h.api.picker.modal.innerHTML,/Utolsó keresésem/);assert.match(h.api.picker.modal.innerHTML,/0%/);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
});

test('profile reads completed after closing or leaving the page cannot reopen a stale picker',async()=>{
 for(const leave of ['close','route','session']){
  const reply=deferred(),h=harness({getListingProfiles:()=>reply.promise});h.setView();const pending=h.api.openListingProfiles(),picker=h.api.picker;
  if(leave==='close')h.ctx.closeModal();if(leave==='route')h.ctx.location.hash='#credits';if(leave==='session')h.ctx.session='next-session';
  const before=picker.modal.innerHTML;reply.resolve({kind:'search',items:[{profile:{...context.active,title:'STALE PROFILE'},score:100,compatible:true}],total:1,offset:0,limit:50,hasMore:false});await pending;
  assert.equal(picker.modal.innerHTML,before);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.modals.length,1);
 }
});

test('profile activation completed after navigation or a session change cannot redraw the old detail',async()=>{
 for(const leave of ['route','session']){
  const h=harness(),write=deferred();h.ctx.state.active={...context.active};h.setView();await h.api.openListingProfiles();h.ctx.model.activate=()=>write.promise;
  const modal=h.api.picker.modal,pending=h.api.selectListingProfile('search','second-search');assert.equal(h.ctx.document.getElementById('active-profile-progress').hidden,false);assert.equal(h.api.picker.modal,modal,'Switching progress does not replace the profile chooser');if(leave==='route')h.ctx.location.hash='#credits';else h.ctx.session='new-session';write.resolve();await pending;
  assert.equal(h.calls.render.length,0);assert.equal(h.app.innerHTML,'');assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.push.length,0);assert.equal(h.ctx.document.getElementById('active-profile-progress').hidden,leave==='session');
 }
});

test('creating a relevant profile starts the shared standalone wizard without automatic activation',()=>{
 for(const sourceKind of ['property','search']){
  const expected=sourceKind==='property'?'search':'property',h=harness();h.ctx.state.active={...context.active};h.setView({detail:{...detail,kind:sourceKind}});const active=h.ctx.state.active;
  h.api.openListingNewProfile(sourceKind);assert.equal(h.calls.onboarding?.length||0,0);assert.equal(h.calls.editors.length,0);
  h.api.openListingNewProfile(expected);assert.equal(h.calls.onboarding.length,1);assert.deepEqual(h.calls.onboarding[0],[expected],'Creation uses the common blank wizard without a source-specific save callback');
  assert.equal(h.calls.editors.length,0,'The listing must not open a separate modal editor');assert.equal(h.ctx.state.active,active);assert.equal(h.calls.activations.length,0,'Creation leaves activation to the ordinary explicit confirmation action');assert.equal(h.ctx.document.getElementById('active-profile-progress'),null);
  assert.equal(h.calls.render.length,0);assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.push.length,0);
 }
});

test('a stale detail never starts a new-profile wizard or activates a profile in another route or account',()=>{
 for(const leave of ['route','session']){
  const h=harness();h.setView();if(leave==='route')h.ctx.location.hash='#landing';else h.ctx.session='new-session';const destination=h.ctx.location.hash;
  h.api.openListingNewProfile('search');assert.equal(h.calls.onboarding?.length||0,0);assert.equal(h.calls.editors.length,0);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.render.length,0);assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.push.length,0);assert.equal(h.ctx.location.hash,destination);
 }
});

test('own listings, forbidden agent pairs and signed-out viewers never open a protected profile picker',async()=>{
 const h=harness();for(const unavailableReason of ['own_listing','agent_pair_forbidden']){h.setView({context:{...context,unavailableReason}});await h.api.openListingProfiles();h.api.openListingNewProfile('search');}
 h.ctx.state=null;h.setView();await h.api.openListingProfiles();assert.equal(h.calls.profiles.length,0);assert.equal(h.calls.editors.length,0);assert.equal(h.calls.modals.length,0);
});

const connectedReceipt=()=>({connected:true,matchId:'existing-match',contact:{id:'partner',name:'Kapcsolat Anna',email:'anna@example.test',phone:'+36 30 555 0191',accountType:'private'},property:{id:'target-property',title:detail.title,publicListingKey:key},searchRequest:{id:'owned-search',title:'A kapcsolódó keresésem',publicListingKey:'search-'+'b'.repeat(64)}});
const settleConnection=()=>new Promise(resolve=>setImmediate(resolve));

test('a refreshed expired or answered request removes its old detail tab without another lookup or decision',()=>{
 for(const state of ['expired','answered']){
  const item={...pair,likedYou:true,incomingDecisionId:'request-one'},pending={...context,item},h=harness();h.setView({context:pending});let markup=listingDecisionMarkup(pending,{kind:'property'});const original=markup,dock={get outerHTML(){return markup;},set outerHTML(value){markup=value;},querySelector:selector=>selector==='.decision-incoming-request'&&markup.includes('class="decision-incoming-request"')?{}:null},query=h.ctx.document.querySelector;h.ctx.document.querySelector=selector=>selector==='.public-listing-decision-dock'?dock:query(selector);
  assert.match(markup,/decision-incoming-request/);h.api.patchPublicIncomingInterest(h.api.view);assert.equal(markup,original,'Unchanged current metadata keeps the mounted request presentation');
  h.api.view.context={...pending,...(state==='answered'?{myDecision:'passed'}:{}),item:{...item,...(state==='expired'?{isExpired:true}:{myDecision:'passed'})}};h.api.patchPublicIncomingInterest(h.api.view);assert.doesNotMatch(markup,/decision-incoming-request|Elfogadom, vegyük fel|Köszönöm, nem,/);if(state==='answered'){assert.match(markup,/aria-label="Nem az igazi"[^>]*aria-pressed="false"[^>]* disabled/);assert.match(markup,/class="decision-pass-caption is-disabled"/);assert.doesNotMatch(markup,/is-selected|aria-pressed="true"|lássuk a következőt/);}else assert.match(markup,/Nem az igazi,<br>\s*lássuk a következőt!/);assert.deepEqual(h.calls.decisions,[]);assert.equal(h.calls.credits,0);assert.deepEqual(h.calls.profiles,[]);
 }
});
test('late request updates preserve origin-specific pass captions instead of inventing a next recommendation',()=>{
 for(const returnPage of [null,'discover','incoming','outgoing','matches','messages']){
  const item={...pair,likedYou:true,incomingDecisionId:'request-one',ownerFirstName:'Anna'},pending={...context,item},h=harness();
  h.ctx.history.state=returnPage?createListingNavigationState('/#'+returnPage,'property',key,{page:returnPage}):null;h.setView({context:pending});
  let markup=listingDecisionMarkup(pending,{kind:'property',returnPage});const dock={get outerHTML(){return markup;},set outerHTML(value){markup=value;},querySelector:selector=>selector==='.decision-incoming-request'&&markup.includes('class="decision-incoming-request"')?{}:null},query=h.ctx.document.querySelector;h.ctx.document.querySelector=selector=>selector==='.public-listing-decision-dock'?dock:query(selector);
  h.api.view.context={...pending,item:{...item,isExpired:true}};h.api.patchPublicIncomingInterest(h.api.view);
  const caption=markup.match(/class="decision-pass-caption"[^>]*><span class="decision-caption-text">([\s\S]*?)<\/span>/)?.[1];
  assert.equal(caption,returnPage==='discover'?'Nem az igazi,<br>\nlássuk a következőt!':'Nem az igazi',returnPage??'direct');assert.deepEqual(h.calls.decisions,[]);
 }
});
test('a late authorized connection keeps a cross-profile exclusion blocked without extra own-profile copy',async()=>{
 const blocked={...context,canDecide:false,unavailableReason:'already_connected'},pending=deferred(),author={outerHTML:''},dock={outerHTML:'',querySelector:()=>null},notice={innerHTML:''},stateOptions=[],h=harness({getListingContext:async()=>blocked});
 const original=h.ctx.document.getElementById;h.ctx.document.getElementById=id=>id==='public-listing-author'?author:id==='public-listing-connection-context'?notice:original(id);
 const query=h.ctx.document.querySelector;h.ctx.document.querySelector=selector=>selector==='.public-listing-decision-dock'?(dock.outerHTML?dock:null):selector==='.public-listing-page>.landing-footer'?{insertAdjacentHTML(position,markup){assert.equal(position,'beforebegin');dock.outerHTML=markup;}}:query(selector);
 h.ctx.model.getListingConnection=async()=>pending.promise;h.ctx.model.getState=async options=>{stateOptions.push(options);return {user:{id:'viewer'},active:{kind:'search',id:'active-search'}};};
 assert.equal(await h.api.publicListingPage(),true);const painted=h.app.innerHTML;
 assert.doesNotMatch(painted,/data-action="public-listing-decision"/);assert.match(painted,/public-listing-contact-info/);assert.doesNotMatch(painted,/anna@example.test/);
 assert.equal(stateOptions[0].includeLedger,false);assert.equal(stateOptions[0].includeDecisions,false);
 pending.resolve(connectedReceipt());await settleConnection();
 assert.equal(h.app.innerHTML,painted,'Optional contact enhancement never remounts the listing or active-profile controls');
 assert.match(author.outerHTML,/public-listing-contact-info/);assert.doesNotMatch(author.outerHTML,/anna@example.test|555 0191|Kapcsolat Anna/);
 assert.match(dock.outerHTML,/public-listing-mutual-dock/);assert.doesNotMatch(dock.outerHTML,/data-action="public-listing-decision"/);assert.match(dock.outerHTML,/data-action="public-listing-open-chat" data-id="existing-match"/);assert.equal(notice.innerHTML,'','The authorized contact enhancement does not repeat the other owned profile.');
 assert.equal(h.api.view.connection.matchId,'existing-match');assert.equal(h.api.view.context.matchId,undefined);assert.equal(h.api.view.context.active.id,'active-search');assert.equal(h.api.view.context.canDecide,false);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
 await h.api.decidePublicListing(true);assert.equal(h.calls.decisions.length,0,'A forged stale decision control cannot resubmit a blocked relationship');
});
test('contact action reuses an in-flight authorized lookup and fences navigation before revealing contacts',async()=>{
 for(const navigate of ['none','route','modal']){
  const h=harness(),pending=deferred();let reads=0;
  h.ctx.model.getListingConnection=async()=>{reads++;return pending.promise;};h.setView({context:{...context,matchId:'existing-match'}});
  const first=h.api.loadPublicListingConnection(h.api.view),opening=h.api.openPublicListingContact();assert.equal(reads,1,'The person popup shares the exact listing connection lookup already in flight');
  assert.match(h.calls.modals.at(-1).innerHTML,/A felhasználó adatainak betöltése/);
  if(navigate==='route')h.ctx.location.hash='#landing';if(navigate==='modal')h.ctx.openModal('A newly opened dialog');pending.resolve(connectedReceipt());await Promise.all([first,opening]);
  const popup=h.calls.modals.at(-1).innerHTML;if(navigate==='none'){assert.match(popup,/anna@example.test/);assert.match(popup,/owner-popup-open-chat/);}else assert.doesNotMatch(popup,/anna@example.test|tel:|mailto:/);
  if(navigate==='modal')assert.equal(popup,'A newly opened dialog');assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
 }
});
test('a disconnected optional lookup leaves existing decision controls untouched',async()=>{
 const h=harness(),dock={outerHTML:'Unchanged decision controls',querySelector:()=>null},query=h.ctx.document.querySelector;
 h.ctx.document.querySelector=selector=>selector==='.public-listing-decision-dock'?dock:query(selector);h.ctx.model.getListingConnection=async()=>({connected:false});
 await h.api.publicListingPage();await settleConnection();assert.equal(dock.outerHTML,'Unchanged decision controls');assert.equal(h.api.view.connection,null);
});
test('unmatched advertisers show only public identity and privacy copy without repeating the completed connection read',async()=>{
 for(const unavailableReason of [null,'opposite_profile_required','agent_pair_forbidden','no_active_profile','own_listing']){
  const h=harness(),contacts=[];let reads=0;
  h.setView({detail:{...detail,ownerFirstName:'Anna',ownerAccountType:'agent'},context:{...context,unavailableReason}});h.ctx.openContact=(...args)=>contacts.push(args);
  h.ctx.model.getListingConnection=async()=>{reads++;return {connected:false,contact:{email:'PRIVATE-UNMATCHED',phone:'PRIVATE-PHONE'}};};
  await h.api.loadPublicListingConnection(h.api.view);await h.api.openPublicListingContact();h.ctx.closeModal();await h.api.openPublicListingContact();
  assert.equal(reads,unavailableReason==='own_listing'?0:1);assert.equal(contacts.length,0);assert.equal(h.calls.toasts.length,0,'A legitimate unmatched response is not a failed contact request');
  for(const modal of h.calls.modals){assert.match(modal.innerHTML,/Anna/);assert.match(modal.innerHTML,/Ingatlanközvetítő/);assert.match(modal.innerHTML,/elérhetőségei jelenleg rejtve vannak/);assert.doesNotMatch(modal.innerHTML,/PRIVATE-|mailto:|tel:|public-listing-open-chat/);}
  assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
 }
});
test('anonymous advertiser dialogs use only sanitized public identity and never request private contacts',async()=>{
 const h=harness({model:null,fetchPublicListing:async()=>({...detail,ownerFirstName:'Anna',ownerAccountType:'private',listing:{...detail.listing,email:'PRIVATE-EMAIL',phone:'PRIVATE-PHONE'}})});
 await h.api.publicListingPage();await h.api.openPublicListingContact();const modal=h.calls.modals.at(-1);
 assert.ok(modal);assert.match(modal.innerHTML,/Anna/);assert.match(modal.innerHTML,/Magánszemély/);assert.match(modal.innerHTML,/elérhetőségei jelenleg rejtve vannak/);assert.doesNotMatch(modal.innerHTML,/PRIVATE-|mailto:|tel:|public-listing-open-chat/);assert.equal(h.calls.expired.length,0);assert.equal(h.calls.render.length,0);
});
test('a current unauthorized person lookup expires the session without revealing contact data',async()=>{
 const h=harness();h.setView();h.ctx.model.getListingConnection=async()=>{throw Object.assign(new Error('Current session expired'),{status:401});};
 await h.api.openPublicListingContact();assert.deepEqual(h.calls.expired,['Current session expired']);assert.equal(h.ctx.model,null);assert.doesNotMatch(h.calls.modals.at(-1).innerHTML,/anna@example.test|tel:|mailto:/);assert.equal(h.calls.toasts.length,0);
});

test('a failed person lookup remains retryable in the same popup without exposing stale contact data',async()=>{
 const h=harness();h.setView({context:{...context,matchId:'existing-match'}});
 h.ctx.model.getListingConnection=async()=>{throw new Error('Temporary outage');};await h.api.openPublicListingContact();const modal=h.calls.modals.at(-1);assert.match(modal.innerHTML,/owner-popup-retry/);assert.doesNotMatch(modal.innerHTML,/anna@example.test|tel:|mailto:/);assert.equal(h.calls.toasts.length,0);
 h.ctx.model.getListingConnection=async()=>connectedReceipt();await h.api.loadOwnerPopup(h.api.ownerPopup);assert.equal(h.calls.modals.at(-1),modal);assert.match(modal.innerHTML,/anna@example.test/);assert.match(modal.innerHTML,/data-action="owner-popup-open-chat" data-id="existing-match"/);assert.doesNotMatch(modal.innerHTML,/A kapcsolódó keresésem|Kapcsolódó keresés/);
});

test('public card person actions use only exact authorized listing lookups and never match by a shared name',async()=>{
 const h=harness(),lookups=[];
 h.ctx.matches=[{id:'unrelated-match',partner:{name:'Anna',email:'OTHER-PERSON-PRIVATE'},property:{publicListingKey:'property-'+'f'.repeat(64)}}];
 h.ctx.model.getState=async()=>{throw new Error('Opening a person must not load account data');};
 h.ctx.model.getListingConnection=async(kind,listingKey,options)=>{lookups.push({kind,key:listingKey,signal:options.signal});return {connected:false,contact:{email:'UNAUTHORIZED-PRIVATE'}};};
 await h.api.openOwnerInfo({dataset:{ownerKind:'property',ownerKey:key,ownerName:'Anna',ownerAccountType:'agent'}});
 assert.equal(lookups.length,1);assert.equal(lookups[0].kind,'property');assert.equal(lookups[0].key,key);assert.ok(lookups[0].signal instanceof AbortSignal);
 const popup=h.calls.modals.at(-1).innerHTML;assert.match(popup,/Anna/);assert.match(popup,/Ingatlanközvetítő/);assert.match(popup,/elérhetőségei jelenleg rejtve vannak/);assert.doesNotMatch(popup,/PRIVATE|mailto:|tel:/);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
});

test('cached matched names reuse their exact authorized match without a request or profile activation',async()=>{
 const h=harness(),receipt=connectedReceipt();h.ctx.matches=[{id:receipt.matchId,partner:receipt.contact,property:receipt.property,search:receipt.searchRequest}];
 h.ctx.model.getListingConnection=async()=>{throw new Error('A cached exact match needs no connection lookup');};
 await h.api.openOwnerInfo({dataset:{ownerMatchId:receipt.matchId,ownerName:'Anna',ownerAccountType:'private'}});
 const popup=h.calls.modals.at(-1).innerHTML;assert.match(popup,/Kapcsolat Anna/);assert.match(popup,/anna@example.test/);assert.match(popup,/Magánszemély/);assert.match(popup,/owner-popup-open-chat/);assert.doesNotMatch(popup,/A kapcsolódó keresésem|Kapcsolódó keresés/);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
});

test('a loaded detail person popup keeps its authoritative connection instead of an older cached same-listing match',async()=>{
 const h=harness(),receipt=connectedReceipt();
 h.ctx.matches=[{id:'older-cached-match',partner:{...receipt.contact,email:'OLDER-PRIVATE-CONTACT'},property:receipt.property,search:{...receipt.searchRequest,id:'older-own-search'}}];
 h.setView({connection:receipt,connectionChecked:true});h.ctx.model.getListingConnection=async()=>{throw new Error('The detail already supplies its authoritative connection');};
 await h.api.openOwnerInfo({dataset:{ownerKind:'property',ownerKey:key,ownerName:'Anna',ownerAccountType:'private'}});
 const popup=h.calls.modals.at(-1).innerHTML;assert.equal(h.api.ownerPopup.match.id,receipt.matchId);assert.match(popup,/anna@example.test/);assert.match(popup,/data-action="owner-popup-open-chat" data-id="existing-match"/);assert.doesNotMatch(popup,/older-cached-match|OLDER-PRIVATE-CONTACT/);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
});

test('a completed disconnected detail never borrows contacts from an older same-listing cache',async()=>{
 const h=harness(),receipt=connectedReceipt();h.ctx.matches=[{id:receipt.matchId,partner:receipt.contact,property:receipt.property,search:receipt.searchRequest}];
 h.setView({connection:null,connectionChecked:true});h.ctx.model.getListingConnection=async()=>{throw new Error('An authoritative disconnected result needs no repeated lookup');};
 await h.api.openOwnerInfo({dataset:{ownerKind:'property',ownerKey:key,ownerName:'Anna',ownerAccountType:'private'}});
 const popup=h.calls.modals.at(-1).innerHTML;assert.equal(h.api.ownerPopup.match,null);assert.match(popup,/elérhetőségei jelenleg rejtve vannak/);assert.doesNotMatch(popup,/anna@example.test|tel:|mailto:|owner-popup-open-chat/);assert.equal(h.calls.activations.length,0);
});

test('an in-flight detail lookup settles before an older same-listing cache can reveal person contacts',async()=>{
 for(const connected of [false,true]){
  const h=harness(),pending=deferred(),receipt=connectedReceipt();let reads=0;
  h.ctx.matches=[{id:'older-cached-match',partner:{...receipt.contact,email:'OLDER-PRIVATE-CONTACT'},property:receipt.property,search:receipt.searchRequest}];h.setView();
  h.ctx.model.getListingConnection=async()=>{reads++;return pending.promise;};const lookup=h.api.loadPublicListingConnection(h.api.view),opening=h.api.openOwnerInfo({dataset:{ownerKind:'property',ownerKey:key,ownerName:'Anna',ownerAccountType:'private'}});
  assert.equal(reads,1);const modal=h.calls.modals.at(-1);assert.match(modal.innerHTML,/A felhasználó adatainak betöltése/);assert.doesNotMatch(modal.innerHTML,/OLDER-PRIVATE-CONTACT|anna@example.test|owner-popup-open-chat/);
  pending.resolve(connected?receipt:{connected:false});await Promise.all([lookup,opening]);assert.equal(reads,1);assert.doesNotMatch(modal.innerHTML,/OLDER-PRIVATE-CONTACT/);
  if(connected){assert.equal(h.api.ownerPopup.match.id,receipt.matchId);assert.match(modal.innerHTML,/anna@example.test/);}else{assert.equal(h.api.ownerPopup.match,null);assert.match(modal.innerHTML,/elérhetőségei jelenleg rejtve vannak/);assert.doesNotMatch(modal.innerHTML,/tel:|mailto:|owner-popup-open-chat/);}assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);
 }
});

test('late card person lookups cannot reveal contacts or expire a changed route, session, profile or dialog',async()=>{
 for(const change of ['route','session','profile','modal','close'])for(const rejected of [false,true]){
  const pending=deferred(),h=harness();let signal;
  h.ctx.model.getListingConnection=async(_kind,_key,options)=>{signal=options.signal;return pending.promise;};
  const opening=h.api.openOwnerInfo({dataset:{ownerKind:'property',ownerKey:key,ownerName:'Anna',ownerAccountType:'private'}}),initial=h.calls.modals.at(-1);
  if(change==='route')h.ctx.location.hash='#landing';else if(change==='session')h.ctx.session='new-session';else if(change==='profile')h.ctx.state.active={kind:'search',id:'other-search'};else if(change==='modal')h.ctx.openModal('A newer dialog');else h.ctx.closeModal();
  if(rejected)pending.reject(Object.assign(new Error('Old authorization failure'),{status:401}));else pending.resolve(connectedReceipt());await opening;
  assert.doesNotMatch(initial.innerHTML,/anna@example.test|tel:|mailto:/);assert.equal(h.calls.expired.length,0);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.decisions.length,0);assert.equal(h.calls.toasts.length,0);
  if(change==='modal'){assert.equal(h.calls.modals.at(-1).innerHTML,'A newer dialog');assert.equal(signal.aborted,true);}if(change==='close')assert.equal(signal.aborted,true);
 }
});

test('existing connection contacts work independently of active kind but never for a signed-out viewer',async()=>{
 const h=harness({getListingContext:async()=>({available:false,active:{kind:'property',id:'own-property'},unavailableReason:'opposite_profile_required'})});
 h.ctx.model.getState=async()=>({user:{id:'viewer'},active:{kind:'property',id:'own-property'}});h.ctx.model.getListingConnection=async()=>connectedReceipt();
 await h.api.publicListingPage();await settleConnection();await h.api.openPublicListingContact();
 assert.match(h.calls.modals.at(-1).innerHTML,/anna@example.test/);assert.match(h.calls.modals.at(-1).innerHTML,/owner-popup-open-chat/);assert.doesNotMatch(h.calls.modals.at(-1).innerHTML,/A kapcsolódó keresésem|Kapcsolódó keresés/);assert.equal(h.api.ownerPopup.match.id,'existing-match');assert.equal(h.api.ownerPopup.kind,'property');assert.equal(h.calls.activations.length,0);
 const guest=harness({model:null});await guest.api.publicListingPage();assert.equal(guest.api.view.connection,null);assert.match(guest.app.innerHTML,/public-listing-contact-info/);await guest.api.openPublicListingContact();assert.match(guest.calls.modals.at(-1).innerHTML,/elérhetőségei jelenleg rejtve vannak/);
});

test('route, session and cancellation fence late optional contacts and unauthorized failures',async()=>{
 for(const changed of ['route','session','cancel']){
  const pending=deferred(),author={outerHTML:''},h=harness();const original=h.ctx.document.getElementById;
  h.ctx.document.getElementById=id=>id==='public-listing-author'?author:original(id);h.ctx.model.getListingConnection=async()=>pending.promise;
  await h.api.publicListingPage();if(changed==='route')h.ctx.location.hash='#landing';else if(changed==='session')h.ctx.session='another-session';else h.api.cancelPublicListingRequest();
  pending.resolve(connectedReceipt());await settleConnection();assert.equal(author.outerHTML,'');assert.equal(h.api.view.connection,null);
 }
 const pending=deferred(),h=harness();h.ctx.model.getListingConnection=async()=>pending.promise;await h.api.publicListingPage();h.ctx.session='another-session';pending.reject(Object.assign(new Error('Expired old session'),{status:401}));await settleConnection();assert.equal(h.calls.expired.length,0);
});

function prepareContactChat(h,{active={kind:'search',id:'owned-search'},archived=false,pendingState=null}={}){
 const receipt=connectedReceipt(),reads=[],stateOptions=[];
 const snapshot={user:{id:'viewer'},active,properties:[{id:'own-property',ownerId:'viewer',archived:false}],searches:[{...receipt.searchRequest,ownerId:'viewer',archived}]};
 h.ctx.model.getState=async options=>{stateOptions.push(options);return pendingState?pendingState.promise:snapshot;};
 h.ctx.model.markRead=async id=>reads.push(id);h.setView({connection:receipt});
 return {reads,stateOptions,snapshot};
}

test('contact chat navigation loads exactly the authorized conversation with its already active owned profile',async()=>{
 const h=harness(),{reads,stateOptions}=prepareContactChat(h);
 await h.api.openPublicListingChat('another-match');assert.equal(reads.length,0);assert.equal(stateOptions.length,0,'An unrelated match id cannot start a protected read');
 await h.api.openPublicListingChat('existing-match');assert.deepEqual(reads,[],'Navigation cannot acknowledge a conversation before its history is painted');assert.equal(h.ctx.location.hash,'#messages/chat/existing-match');assert.equal(h.ctx.page,'messages');assert.equal(h.ctx.chatId,'existing-match');assert.equal(h.calls.render.at(-1).resolveMatchId,'existing-match');assert.equal(h.calls.activations.length,0);assert.equal(h.calls.retiredConversations,0);
 assert.equal(stateOptions[0].includeLedger,false);assert.equal(stateOptions[0].includeDecisions,false,'Conversation entry verifies ownership without loading account history');
});

test('cross-profile contact chat entry selects only the exact existing owned profile before loading its inbox',async()=>{
 for(const active of [{kind:'property',id:'own-property'},{kind:'search',id:'other-owned-search'}]){
 const h=harness(),{reads}=prepareContactChat(h,{active}),order=[];
 h.ctx.model.activate=async(kind,id)=>{order.push('activate');h.calls.activations.push({kind,id});};h.ctx.model.markRead=async id=>{order.push('read');reads.push(id);};
 await h.api.openPublicListingChat('existing-match');
 assert.equal(h.ctx.document.getElementById('active-profile-progress').hidden,false);assert.deepEqual(h.calls.activations,[{kind:'search',id:'owned-search'}]);assert.deepEqual(order,['activate']);assert.equal(h.calls.retiredConversations,1);assert.equal(h.ctx.state.active.kind,'search');assert.equal(h.ctx.state.active.id,'owned-search');assert.deepEqual(reads,[],'The rendered chat owns its later message acknowledgement');assert.equal(h.ctx.chatId,'existing-match');assert.equal(h.ctx.location.hash,'#messages/chat/existing-match');assert.equal(h.calls.render.at(-1).resolveMatchId,'existing-match');assert.equal(h.calls.decisions.length,0,'Selecting a previous conversation cannot send a new interest');
 }
});

test('an archived or missing conversation profile never reactivates a listing or opens another active inbox',async()=>{
 for(const missing of [false,true]){
  const h=harness(),{reads,snapshot}=prepareContactChat(h,{active:{kind:'property',id:'own-property'},archived:true});if(missing)snapshot.searches=[];
  await assert.rejects(h.api.openPublicListingChat('existing-match'),/A beszélgetéshez tartozó saját profil már nem választható ki/);
  assert.equal(h.calls.activations.length,0);assert.equal(h.calls.retiredConversations,0);assert.equal(reads.length,0);assert.equal(h.calls.render.length,0);assert.equal(h.ctx.location.hash,route);assert.equal(snapshot.active.kind,'property');assert.equal(snapshot.active.id,'own-property');
 }
});

test('route and session changes fence contact chat ownership reads, activation and message acknowledgements',async()=>{
 for(const changed of ['route','session']){
  const pending=deferred(),h=harness(),{reads,snapshot}=prepareContactChat(h,{active:{kind:'property',id:'own-property'},pendingState:pending});
  const opening=h.api.openPublicListingChat('existing-match');if(changed==='route')h.ctx.location.hash='#landing';else h.ctx.session='new-session';pending.resolve(snapshot);await opening;
  assert.equal(h.calls.activations.length,0);assert.equal(reads.length,0);assert.equal(h.calls.render.length,0);assert.equal(h.ctx.location.hash,changed==='route'?'#landing':route);
 }
 const pendingActivation=deferred(),activating=harness();prepareContactChat(activating,{active:{kind:'property',id:'own-property'}});let acknowledgements=0;
 activating.ctx.model.activate=async()=>pendingActivation.promise;activating.ctx.model.markRead=async()=>{acknowledgements++;};
 const switching=activating.api.openPublicListingChat('existing-match');await settleConnection();activating.ctx.session='new-session';pendingActivation.resolve();await switching;assert.equal(acknowledgements,0);assert.equal(activating.calls.render.length,0);assert.equal(activating.calls.retiredConversations,0);assert.equal(activating.ctx.location.hash,route);
 const late=harness(),{reads}=prepareContactChat(late);await late.api.openPublicListingChat('existing-match');assert.equal(reads.length,0,'The contact navigation function never acknowledges messages');assert.equal(late.calls.render.length,1);
});

test('a new dialog fences chat ownership reads and activation without discarding the new dialog',async()=>{
 for(const phase of ['state','activation']){
  const h=harness(),pending=deferred(),{snapshot}=prepareContactChat(h,{active:{kind:'property',id:'own-property'},pendingState:phase==='state'?pending:null});
  if(phase==='activation')h.ctx.model.activate=()=>pending.promise;
  const opening=h.api.openPublicListingChat('existing-match');await settleConnection();h.ctx.openModal('A newly opened dialog');pending.resolve(snapshot);await opening;
  assert.equal(h.calls.render.length,0);assert.equal(h.ctx.location.hash,route);assert.equal(h.calls.modals.at(-1).innerHTML,'A newly opened dialog');assert.equal(h.calls.retiredConversations,0);
 }
});
test('contact chat entry rejects a profile id belonging to another account before any activation',async()=>{
 const h=harness(),{snapshot}=prepareContactChat(h);snapshot.searches[0].ownerId='another-account';
 await assert.rejects(h.api.openPublicListingChat('existing-match'),/saját profil már nem választható ki/);assert.equal(h.calls.activations.length,0);assert.equal(h.calls.render.length,0);assert.equal(h.ctx.location.hash,route);
});

test('detail rendering defers the map descriptor and a map handoff never fetches it twice',async()=>{
 let reads=0;const h=harness({getListingMap:async()=>{reads++;return {kind:'property',available:true,locationIds:['city:Debrecen'],externalUrl:null};}});
 assert.equal(await h.api.publicListingPage(),true);assert.equal(reads,0,'A normal detail read does not need map coordinates or outlines');assert.match(h.app.innerHTML,/data-action="public-listing-map"/);
 await h.api.openListingMap('property',key);assert.equal(reads,1);await h.api.listingMapPage();assert.equal(reads,1,'The exact click response is handed to the map view once');assert.match(h.app.innerHTML,/listing-location-page/);
 const direct=harness({getListingMap:async()=>{reads++;return {kind:'property',available:false,locationIds:[],externalUrl:null};}});direct.ctx.location.hash='#map-view/property/'+key;const loading=direct.api.listingMapPage();assert.match(direct.app.innerHTML,/<a class="brand site-brand" href="#landing" data-action="landing"><span class="brand-mark"><svg/,'Loading uses the real shared wordmark and its house artwork');assert.match(direct.app.innerHTML,/<span class="brand-name">lakáspiac<span class="brand-dot">\.com<\/span><\/span>/);await loading;assert.equal(reads,2,'A fresh direct or reloaded map route performs its own descriptor read');
});
test('duplicate map clicks share the same in-flight descriptor and retire their old modal context',async()=>{
 const pending=deferred();let reads=0;const h=harness({getListingMap:()=>{reads++;return pending.promise;}});h.ctx.location.hash='#discover';
 const first=h.api.openListingMap('property',key),second=h.api.openListingMap('property',key);assert.equal(reads,1);pending.resolve({kind:'property',available:true,locationIds:['city:Debrecen'],externalUrl:null});await Promise.all([first,second]);assert.equal(h.calls.push.length,1);
 const late=deferred(),other=harness({getListingMap:()=>late.promise});other.ctx.location.hash='#discover';const opening=other.api.openListingMap('property',key);other.ctx.openModal('A later dialog');late.resolve({kind:'property',available:true,locationIds:['city:Debrecen']});await opening;assert.equal(other.calls.push.length,0);assert.equal(other.calls.modals.at(-1).innerHTML,'A later dialog');
});

test('lazy map availability follows public canonical search places, not display-only location strings',async()=>{
 let reads=0;const searchKey='search-'+'b'.repeat(64),searchDetail={kind:'search',key:searchKey,sourceKey:searchKey,title:'Városrészi keresés',listing:{locations:['Debrecen, Vénkert']},prefill:{locations:[{id:'city:Debrecen',kind:'city'}]}};
 const h=harness({fetchPublicListing:async()=>searchDetail,getListingMap:async()=>{reads++;return {available:true,locationIds:['city:Debrecen']};}});h.ctx.location.hash='#listing/search/'+searchKey;await h.api.publicListingPage();assert.match(h.app.innerHTML,/data-action="public-listing-map"/);assert.equal(reads,0);
 const street=harness({fetchPublicListing:async()=>({...searchDetail,prefill:{locations:[{id:'street:known',kind:'street'}]}}),getListingMap:async()=>{reads++;return {};}});street.ctx.location.hash='#listing/search/'+searchKey;await street.api.publicListingPage();assert.doesNotMatch(street.app.innerHTML,/data-action="public-listing-map"/);assert.equal(reads,0,'Street-only public searches never request a map descriptor just to hide a link');
});

test('commercial detail decisions can switch the owned profile without adding room facts to the progress summary',async()=>{
 for(const kind of ['property','search']){
  const h=preflightHarness(kind);for(const profile of [h.active,h.better])Object.assign(profile,{type:'Üzlethelyiség',area:55,minArea:55,maxArea:80,rooms:999,minRooms:999,maxRooms:999});
  await h.api.decidePublicListing(true);await h.api.confirmPublicDecisionProfile(kind,h.better.id);
  assert.deepEqual(h.calls.activations,[{kind,id:h.better.id}]);assert.equal(h.calls.decisions.length,1);assert.equal(h.calls.decisions[0].item.pair[kind==='property'?'propertyId':'searchId'],h.better.id);
  const progress=h.ctx.document.getElementById('active-profile-progress');assert.ok(progress);assert.match(progress.innerHTML,/Üzlethelyiség/);assert.doesNotMatch(progress.innerHTML,/szoba|999/);
 }
});
