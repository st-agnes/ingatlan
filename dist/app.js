import {parseEmailRoute,emailActionMarkup,emailSettingsMarkup,emailVerificationMarkup,EMAIL_NOTIFICATION_OPTIONS,normalizeEmailSettings} from './email-account.js';
import {parseEmailNotificationRoute,createEmailNotificationIntent,loadEmailNotificationIntent,saveEmailNotificationIntent,clearEmailNotificationIntent} from './email-notification-entry.js';
import {landingCarouselMarkup,mountLandingCarousel} from './landing-carousel.js';
import {attachPropertyPhotoEditor,prepareStoredPropertyPhotoTerms,prepareStoredPropertyPhotos,commitStoredPropertyPhotos} from './property-photo-editor.js';
import {inspectPropertyPhotoDraft} from './property-photo-drafts.js';
import {renderPropertyPhotoCollage,safePropertyPhotoUrls,propertyPhotoThumbnail,openPropertyPhotoGallery} from './property-photo-gallery.js';
import {photoCapacityCost} from './property-photo-policy.js';
import {createPhotoUploadProgress} from './photo-upload-progress.js';
import {COMMERCIAL_TYPE_OPTIONS,isCommercialProperty,hasRoomParameters,normalizePropertyCommercial,normalizeSearchCommercial,commercialDetailEntries} from './commercial-attributes.js';
import {CREDIT_PACKAGES,formatCreditPrice} from './credit-pricing.js';
import {campaignPage,campaignMetadata,campaignBenefits,campaignBenefitIcon} from './campaign-pages.js';
import {listingHref,parsePublicListingRoute,createPublicRouteLocation,createListingNavigationState,listingNavigationReturn,accountTypeIconMarkup,publicAuthorMarkup,publicSearchCard,publicPropertyCard,publicListingMarkup,listingDecisionMarkup,requestDecisionPanelMarkup,listingScopedConnection,listingOtherConnectionMarkup,listingProfileOptionsMarkup,publicListingLoading,publicListingError} from './public-listings.js';
import {matchComparisonMarkup,matchScoreTitle,matchScoreClass,matchScoreMarkup} from './matching-presentation.js';
import {FEEDBACK_OPTIONS,FEEDBACK_PACKAGE_SIZES} from './feedback.js';
import {ACCOUNT_TYPE_OPTIONS, REPORT_REASON_OPTIONS, getReportReasons, normalizeAccountType, likeCost} from './accounts.js';
import { searchLocations, getLocation, resolveLegacyLocations, MAX_SEARCH_LOCATIONS, toggleMapLocation } from './locations.js';
import { getModel, connectApi, disconnectApi, hostedMode, deploymentEnvironment, fetchLanding, fetchLandingBatch, fetchPublicListing, getListingContext, getListingProfiles, getListingEntry, getListingMap, detectLandingRegion, findPublicLocations, findPublicStreets, validatePublicPropertyAddress, requestAccountEmailAction, API_CONFIG_KEY, AUTH_ATTEMPT_KEY } from './api.js';
import { DRAFT_STORAGE_KEY, createDraft, updateDraft, loadDraft, saveDraft, clearDraft, prepareDraftForAuth, bindDraft, prepareDraftSave, prepareLegacyDraftCreation, acknowledgeDraftCreation, acknowledgeDraftPhotoPayment, prepareDraftPhotos, prefillFromTeaser, suggestEntityTitle, originFromListing, originFromSearchCopy, prefillFromSearchClone, originFromLocations, originBlank, sameDraftOrigin, isEmptySearchDraft } from './onboarding.js';
import { CONDITION_OPTIONS, BUILDING_OPTIONS, CONSTRUCTION_AGE_OPTIONS, CONSTRUCTION_YEAR_MIN, constructionYearNow, constructionYearLabel, normalizeConstructionYear, FINANCING_OPTIONS, VIEW_OPTIONS, CEILING_HEIGHT_OPTIONS, FLOOR_OPTIONS, HEATING_OPTIONS, PARKING_OPTIONS, normalizeCondition, normalizeBuilding, normalizePropertyRooms, roomLabel } from './attributes.js';
import { attributeCardIllustration, buildingHelp } from './attribute-card-art.js';
import {LAND_TYPE_OPTIONS,LAND_POSITION_OPTIONS,LAND_ZONE_OPTIONS,LAND_UTILITY_OPTIONS,LAND_PROPERTY_FIELDS,LAND_SEARCH_FIELDS,isLandProperty,normalizePropertyLand,normalizeSearchLand,landDetailEntries} from './land-attributes.js';
import { containsContactDetails, descriptionContactMessage } from './contact-policy.js';
import {ENERGY_SLIDER_OPTIONS,ENERGY_EMPTY_BACKGROUND,energySliderIndex} from './energy-rating.js';
import {interestIconMarkup,decisionDockMarkup,mutualContactMarkup,connectionQuickActionsMarkup,INTEREST_LABEL,PASS_LABEL,INTEREST_SENT_MESSAGE} from './interest.js';
import {normalizeUserNames,publicUserFirstName} from './user-names.js';
import {normalizeHungarianPhone} from './phone-number.js';
import {regions as canonicalRegions} from './regions-data.js';
import {listingEntryMarkup,listingEntryComparisonMarkup,createListingEntryIntent,loadListingEntryIntent,saveListingEntryIntent,clearListingEntryIntent,pauseEntryDraftAuth,entryDraftAuthPaused} from './listing-entry.js';
import {ACTIVITY_COUNT_FIELDS,activityCounts,summarizeProfileActivity,selectActivityBadge,profileActivityBadge,selectNotificationBadge,activityBadgeText,activityBadgeClasses} from './activity-presentation.js';

const routeLocation=createPublicRouteLocation(location,history,()=>window.dispatchEvent?.(new Event('hashchange')));

const initialRobots=document.querySelector('meta[name="robots"]')?.getAttribute('content')||'noindex, nofollow';
let configuredPublicOrigin=null;
try{const canonical=document.querySelector('link[rel="canonical"]')?.getAttribute('href');if(canonical)configuredPublicOrigin=new URL(canonical).origin;}catch{}
function publicPageMetadata({title,description,path}){
 if(title)document.title=title;
 for(const [selector,value] of [['meta[name="description"]',description],['meta[property="og:title"]',title],['meta[property="og:description"]',description],['meta[name="twitter:title"]',title],['meta[name="twitter:description"]',description]]){
  if(value)document.querySelector(selector)?.setAttribute('content',value);
 }
 document.querySelector('meta[name="robots"]')?.setAttribute('content',initialRobots);
 if(configuredPublicOrigin&&path){
  const url=new URL(path,configuredPublicOrigin).href;
  document.querySelector('link[rel="canonical"]')?.setAttribute('href',url);
  document.querySelector('meta[property="og:url"]')?.setAttribute('content',url);
 }
}

const paths = {
 pause:'M7 4h3v16H7ZM14 4h3v16h-3Z',
 home:'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
 user:'M20 21v-2a7 7 0 0 0-14 0v2M17 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
 compass:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM16 8l-2.5 5.5L8 16l2.5-5.5Z',
 heart:'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z',
 chat:'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6A8.4 8.4 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8v.5Z',
 map:'m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16M15 5v16',
 search:'M21 21l-4.4-4.4M19 10.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0Z',
 coins:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM15 8.5h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9M12 6v2.5M12 16.5V19',
 settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3l-.6 2.1L6.5 6 4.4 5.5 2.5 9l1.5 1.6v2.8L2.5 15l1.9 3.5 2.1-.5 1.9.9L9 21h6l.6-2.1 1.9-.9 2.1.5 1.9-3.5-1.5-1.6v-2.8L21.5 9l-1.9-3.5-2.1.5-1.9-.9L15 3Z',
 arrow:'M5 12h14M14 7l5 5-5 5', chevron:'M9 5l7 7-7 7',down:'m6 9 6 6 6-6', plus:'M12 5v14M5 12h14',close:'M6 6l12 12M6 18 18 6',check:'m5 12 4 4L19 6',
 pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
 area:'M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M8 8l8 8M8 8h5M8 8v5M16 16h-5M16 16v-5',
 bed:'M3 18v3M21 18v3M3 13V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6M3 13h18v5H3ZM7 9h3v4H7ZM14 9h3v4h-3Z',
 building:'M4 21V5h10v16M14 10h6v11M2 21h20M7 8h1M10 8h1M7 11h1M10 11h1M7 14h1M10 14h1M8 21v-4h3v4M17 13h1M17 16h1',
 leaf:'M20 3C8 2 2 8 5 16c7 6 16 1 15-13ZM4 21l12-12M8 17v-5M11 14h5',
 shield:'M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6ZM8 12l3 3 5-6',
 lock:'M6 10h12v11H6ZM8 10V6a4 4 0 1 1 8 0v4M12 14v3',
 eye:'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
 filter:'M4 7h16M7 12h10M10 17h4M8 5v4M16 10v4M12 15v4',
 image:'M3 3h18v18H3ZM3 16l6-6 4 4 3-3 5 5M17 7h.01',
 bell:'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4',
 info:'M12 11v6M12 7h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
 edit:'m16 3 5 5-12 12-6 1 1-6ZM13 6l5 5',
 send:'m22 2-7 20-4-9-9-4ZM22 2 11 13',
 mail:'M3 5h18v14H3ZM3 5l9 8 9-8',
 phone:'M22 16.9V20a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3 5.2 2 2 0 0 1 5 3h3l2 5-3 2a16 16 0 0 0 7 7l2-3Z',
 menu:'M4 6h16M4 12h16M4 18h16', trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
 inbox:'M3 5h18v14h-5l-2 2h-4l-2-2H3ZM12 3v10m-4-4 4 4 4-4',
 connections:'M8 8h8M8 16h8M4 3h4v6H4ZM16 15h4v6h-4ZM6 9v7h10M18 15V8H8',
 chart:'M3 3v18h18M7 17v-5M12 17V8M17 17V4',
 wallet:'M3 6h17v15H3ZM3 6l15-4v4M15 11h7v6h-7ZM18 14h.01',
 clock:'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
 refresh:'M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15',
 share:'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM8.6 10.5l6.8-4M8.6 13.5l6.8 4',
 sparkle:'m12 3 2.7 6.3L21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7ZM20 2v4M18 4h4',
 balcony:'M3 12h18M4 12v9h16v-9M8 12v9M12 12v9M16 12v9M7 12V3h10v9M12 3v9',
 tools:'m4 20 7-7M14 3a5 5 0 0 0-3 8l-8 8 2 2 8-8a5 5 0 0 0 8-3l-4 2-3-3 2-4Z',
 brick:'M3 4h18v16H3ZM3 9h18M3 15h18M9 4v5M16 4v5M6 9v6M13 9v6M19 9v6M9 15v5M16 15v5',
 calendar:'M4 5h16v16H4ZM4 9h16M8 3v4M16 3v4M8 13h2M14 13h2M8 17h2',
 window:'M4 3h16v18H4ZM12 3v18M4 12h16M4 12l5-5 3 3M12 12l3-3 5 5',
 height:'M8 3v18M5 6l3-3 3 3M5 18l3 3 3-3M15 3h6M15 21h6',
 stairs:'M3 21h5v-5h5v-5h5V6h3M3 3l8 8M3 3h5M3 3v5',
 topFloor:'M3 5h18M5 9v12h14V9M9 9v4M15 9v4M9 17h6',
 groundFloor:'M3 15h18M5 3h14v18H5ZM9 6h2M14 6h1M9 10h2M14 10h1M10 15v6',
 roof:'m2 12 10-9 10 9M5 10v11h14V10M10 21v-6h4v6',
 elevator:'M5 3h14v18H5ZM12 7l-3 3h6ZM12 17l-3-3h6Z',
 flame:'M13 3s1 5-3 8c-3-2-3-4-3-4s-4 4-4 8a9 9 0 0 0 18 0c0-4-3-7-3-7s0 4-3 5c2-6-2-10-2-10Z',
 insulation:'M3 3h5v18H3ZM16 3h5v18h-5ZM10 4l4 3-4 3 4 3-4 3 4 4',
 snowflake:'M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M3 10l4-1-1-4M18 19l-1-4 4-1M3 14l4 1-1 4M18 5l-1 4 4 1',
 garden:'M8 21v-9M8 3l-5 8h3l-3 5h10l-3-5h3ZM17 21V11M17 6a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM2 21h20',
 sun:'M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12ZM12 2v2M12 20v2M2 12h2M20 12h2M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
 parking:'M5 3h14v18H5ZM10 17V7h3a3 3 0 0 1 0 6h-3',
 plot:'m3 7 9-4 9 4-9 4ZM3 7v10l9 4 9-4V7M12 11v10'
};
const icon=(name,cls='')=>name==='contact'?interestIconMarkup(cls):`<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]||paths.home}"/></svg>`;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const siteBrandMarkup=(attributes='href="#landing" data-action="landing"',extraClass='')=>`<a class="brand site-brand${extraClass?' '+extraClass:''}" ${attributes}><span class="brand-mark">${icon('home')}</span><span class="brand-name">lakáspiac<span class="brand-dot">.com</span></span></a>`;
const photo=(entity,index=0)=>propertyPhotoThumbnail(entity?.images?.[index%entity.images.length]||'/assets/living.jpg');
const num=v=>new Intl.NumberFormat('hu-HU',{maximumFractionDigits:1}).format(v||0);
const entityLocations=entity=>{const ids=entity?.locationIds||[entity?.locationId].filter(Boolean);return ids.length?ids.map(getLocation).filter(Boolean):resolveLegacyLocations(entity||{});};
const locationLabel=entity=>entityLocations(entity).map(x=>x.label).join(', ')||entity?.city||'Helyszín nincs megadva';
const locationKindBadge=location=>['neighborhood','street'].includes(location?.kind)?`<small class="location-kind-badge">${location.kind==='street'?'Utca':'Városrész'}</small>`:'';
const locationSummary=entity=>entityLocations(entity).map(location=>`<span class="summary-location">${esc(location.label)}${locationKindBadge(location)}</span>`).join(', ')||esc(locationLabel(entity));
const privateAddress=entity=>{const detail=entity?.addressDetails||{},noPostalAddress=entity?.noPostalAddress===true||detail.noPostalAddress===true;return {street:detail.street??entity?.street??'',streetId:detail.streetId??entity?.streetId??'',houseNumber:detail.houseNumber??entity?.houseNumber??'',postalCode:detail.postalCode??entity?.postalCode??'',noPostalAddress,mapLatitude:noPostalAddress?entity?.mapLatitude??detail.latitude??null:null,mapLongitude:noPostalAddress?entity?.mapLongitude??detail.longitude??null:null};};
const privateAddressLabel=entity=>{const address=privateAddress(entity);return address.noPostalAddress?'Térképen megadott helyszín':address.street&&address.houseNumber?[address.postalCode,`${address.street} ${address.houseNumber}`].filter(Boolean).join(', '):entity?.address||'';};
const rangeLabel=(min,max,unit='')=>{const has=v=>v!==null&&v!==undefined&&v!=='';return has(min)&&has(max)?`${num(min)}–${num(max)} ${unit}`.trim():has(min)?`legalább ${num(min)} ${unit}`.trim():has(max)?`legfeljebb ${num(max)} ${unit}`.trim():'Nincs megkötés';};
const lotLabel=entity=>entity?.type==='Ház'&&entity.lotArea?`${num(entity.lotArea)} m² telek`:'';
const hasAttribute=value=>value!==null&&value!==undefined&&value!=='';
const floorLabel=(value,bucket=false,upperRange=false)=>!hasAttribute(value)?'Nincs megadva':Number(value)===0.5?'Magasföldszint':upperRange?'9 vagy afölötti':bucket?(FLOOR_OPTIONS.find(option=>option.value===(Number(value)>=8?8:Number(value)))?.label||`${num(value)}. emelet`):Number(value)===-1?'Szuterén':Number(value)===0?'Földszint':Number(value)<0?`${num(value)}. szint`:`${num(value)}. emelet`;
const date=v=>new Date(v).toLocaleDateString('hu-HU',{year:'numeric',month:'short',day:'numeric'});
const hosted=hostedMode(),hostedTest=hosted&&deploymentEnvironment()==='test';
let authMode='login',authMessage='';
let insightsData=null,feedbackPrompt=null,impressionObserver=null;
const recordedImpressions=new Set();
const environmentLabel=()=>hostedTest?'Tesztkörnyezet':hosted?'lakáspiac.com':model?.mode==='api'?'Élő API-kapcsolat':'Demó munkatér';
let model,initError;try{model=getModel()}catch(e){initError=e.message}let state,feed=[],matches=[],incoming=[],incomingPage=null,notificationPage=null,recommendationPage=null,recommendationReview=false,recommendationScope='',recommendationGeneration=0,page='discover',tab='recommended',imageIndex=0,chatId=null,busy=false,renderVersion=0;
const titles={discover:'Felfedezés',incoming:'Bejövő kérelmek',outgoing:'Kimenő kérelmek',matches:'Kölcsönös érdeklődés',messages:'Üzenetek',notifications:'Értesítések',properties:'Saját ingatlanok',insights:'Statisztikák és visszajelzések',searches:'Kereséseim',credits:'Pénzügyeim',settings:'Beállítások'};
let outgoing=[],outgoingPage=null,outgoingSort='status',requestMenuExpanded=false,requestMenuRoute=null;
const activeEntity=()=>state?.active?.id?(state.active.kind==='property'?state.properties:state.searches)?.find(x=>x.id===state.active.id):null;
const isSeller=()=>state?.active?.kind==='property';
const currentLikeCost=()=>likeCost(state?.user?.accountType,state?.active?.kind);
let feedbackScenario=null,feedbackScenarioResetting=false;
function feedbackScenarioPanel(){if(!hostedTest||!feedbackScenario?.available||page==='insights'&&state?.active?.kind!=='property')return '';return `<section class="panel feedback-scenario" aria-label="Visszajelzés-próba"><h3>Visszajelzés-próba</h3><p>${feedbackScenario.role==='buyer'?'Az első ingatlannál válaszd a Nem az igazi gombot. Rögtön megjelenik a szokásos visszajelzéskérés.':'A keresői tesztfiókkal adott válasz után itt láthatod az eredményt.'}</p><p>Keresői fiók: <strong>${esc(feedbackScenario.buyerEmail)}</strong><br>Eladói fiók: <strong>${esc(feedbackScenario.sellerEmail)}</strong></p><button class="btn btn-outline" data-action="feedback-scenario-reset">Teszt újraindítása</button></section>`;}
async function resetFeedbackScenario(){
 if(busy||!hostedTest||!feedbackScenario?.available||typeof model.resetFeedbackScenario!=='function')return;
 const scenario=feedbackScenario;
 await run(async release=>{
  feedbackScenarioResetting=true;renderVersion++;clearSellerFeedbackUi();resetRecommendations();feed=[];tab='recommended';closeModal();drawWorkspace();
  try{await model.resetFeedbackScenario();if(!release())return;retireActiveConversations();messageReadReceipts.clear();sentMessageReceipts.clear();matchSeenReceipts.clear();matchSeenAttemptedIds.clear();chatReadAttemptScope='';chatReadAttemptedIds.clear();markDiscoveryStale();if(!release.sameView()){feedbackScenarioResetting=false;await render({preserve:true});return;}page=scenario.role==='seller'?'insights':'discover';routeLocation.hash=page;}
  catch(error){feedbackScenarioResetting=false;release();await render({preserve:true});throw error;}
  feedbackScenarioResetting=false;if(await render({preserve:true})!==false)toast('A visszajelzés-próba újraindult.');
 });
}
const likeLabel=()=>`${INTEREST_LABEL}${currentLikeCost()?` · ${currentLikeCost()} kredit`:''}`;
const likeActionLabel=()=>`${INTEREST_LABEL}${currentLikeCost()?`, ${currentLikeCost()} kredit`:''}`;
function phoneField(name='phone',value='',{id=`f-${name}`,required=true,disabled=false,inlinePrivacy=false}={}){
 const helpId=`${id}-privacy`,copy=inlinePrivacy?'Rejtve marad':'Telefonszámod csak azok számára válik láthatóvá, akikkel Te úgy döntesz, hogy fel akarod venni a kapcsolatot.';
 const help=`<small id="${helpId}" class="phone-privacy-help${inlinePrivacy?' phone-privacy-inline':''}">${icon('lock')}<span${inlinePrivacy?' class="sr-only"':''}>${copy}</span></small>`;
 const markup=field(name,'Telefonszám',value,'tel',`${required?'required ':''}${disabled?'disabled ':''}maxlength="40" autocomplete="tel"${inlinePrivacy?' placeholder="pl. +36 30 123 4567"':''} aria-describedby="${helpId}"`,id);
 return inlinePrivacy?markup.replace(/(<label\b[^>]*>.*?<\/label>)/,`<div class="phone-label-row">$1${help}</div>`):markup.replace(/<\/div>$/,help+'</div>');
}
function privateField(name,label,value='',type='text',extra='',id=`f-${name}`){
 const helpId=`${id}-privacy`,help=`<small id="${helpId}" class="phone-privacy-help phone-privacy-inline">${icon('lock')}<span class="sr-only">Rejtve marad</span></small>`;
 return field(name,label,value,type,`${extra} aria-describedby="${helpId}"`,id).replace(/(<label\b[^>]*>.*?<\/label>)/,`<div class="phone-label-row">$1${help}</div>`);
}
function nameFields(value={}, {registration=false,disabled=false,api=false}={}){
 const names=normalizeUserNames(value),first=api?'registerFirstName':'firstName',last=api?'registerLastName':'lastName',firstId=api?'f-registerName':'f-name',lastId=api?'f-registerLastName':'f-lastName';
 const disabledAttribute=disabled?'disabled ':'';
 return `<div class="form-row registration-name-row">${privateField(last,'Vezetéknév',names.lastName,'text',`${disabledAttribute}maxlength="100" autocomplete="family-name"${registration?' placeholder="pl. Kovács"':''}`,lastId)}${field(first,'Keresztnév',names.firstName,'text',`${disabledAttribute}${disabled?'':'required '}maxlength="100" autocomplete="given-name"${registration?' placeholder="pl. Anna"':''}`,firstId)}</div>`;
}
function registrationPrivacyNotice(){
 return `<p class="registration-privacy-notice">${icon('lock')}<span>Elérhetőségeid rejtve maradnak. Te döntöd el, hogy kivel akarod felvenni a kapcsolatot. Adataidat sem ingatlanirodának, sem egyéb harmadik félnek nem adjuk ki.</span></p>`;
}
// Keep native constraint bubbles and editor feedback in the same informal voice.
// Only messages created here are cleared; address/phone/business errors keep
// their existing owners and validation rules.
const nativeFormValidationMessages=new WeakMap();
function nativeFormValidationMessage(control){
 const validity=control?.validity||{};
 if(validity.customError)return control.validationMessage||'Ellenőrizd a mezőben megadott értéket.';
 if(control?.disabled||control?.willValidate===false||validity.valid===true)return '';
 if(validity.badInput)return 'Adj meg egy megfelelő számértéket.';
 if(validity.valueMissing){
  const required={
   'location-input':'Válassz legalább egy helyszínt a találatok közül.',
   'landing-location-input':'Válassz legalább egy helyszínt a találatok közül.',
   'f-street':'Add meg az utcát, közterületet.','f-houseNumber':'Add meg a házszámot.',
   'f-price':'Add meg az irányárat.','f-area':'Add meg az alapterületet.',
   'f-lotArea':'Add meg a telekméretet.','f-wholeRooms':'Add meg az egész szobák számát.',
   'f-maxPrice':'Add meg a maximum árat.','f-publicMaxPrice':'Add meg a megjelenített maximum árat.',
   'f-minArea':'Add meg a minimum alapterületet.','f-floorOther':'Add meg a pontos emeletet.',
   'f-buildingFloorsOther':'Add meg az épület emeleteinek számát.','f-title':'Add meg a hirdetés címét.',
   'f-name':'Add meg a keresztnevedet.','f-registerName':'Add meg a keresztnevedet.',
   'f-phone':'Add meg a telefonszámodat.','f-registerPhone':'Add meg a telefonszámodat.',
   'chat-message-input':'Írd meg az üzenetedet.'
  };
  return required[control.id]||(control.type==='email'?'Add meg az e-mail-címedet.':control.type==='password'?'Add meg a jelszavadat.':['radio','checkbox'].includes(control.type)||control.tagName==='SELECT'?'Válassz egy lehetőséget.':'Töltsd ki ezt a mezőt.');
 }
 if(validity.typeMismatch)return control.type==='email'?'Adj meg egy érvényes e-mail-címet.':control.type==='url'?'Adj meg egy érvényes webcímet.':'Ellenőrizd a megadott érték formátumát.';
 if(validity.tooShort)return `Legalább ${control.minLength} karaktert adj meg.`;
 if(validity.tooLong)return `Legfeljebb ${control.maxLength} karaktert adj meg.`;
 if(validity.rangeUnderflow)return `Legalább ${control.min} értéket adj meg.`;
 if(validity.rangeOverflow)return `Legfeljebb ${control.max} értéket adj meg.`;
 if(validity.stepMismatch)return 'Adj meg egy megfelelő számértéket.';
 if(validity.patternMismatch)return 'A kért formátumban add meg az értéket.';
 return 'Ellenőrizd a mezőben megadott értéket.';
}
function clearNativeFormValidation(control){
 const message=control&&nativeFormValidationMessages.get(control);
 if(!message)return;
 if(control.validity?.customError&&control.validationMessage===message)control.setCustomValidity('');
 nativeFormValidationMessages.delete(control);
}
function checkInformalValidity(control){clearNativeFormValidation(control);return control?.checkValidity?.()!==false;}
function reportInformalValidity(control){clearNativeFormValidation(control);return control?.reportValidity?.()!==false;}
function clearNativeFormGroupValidation(control){
 clearNativeFormValidation(control);
 if(control?.type==='radio'&&control.name){
  const peers=control.form?.elements||control.closest?.('fieldset')?.querySelectorAll('input[type="radio"]')||document.querySelectorAll('input[type="radio"]');
  for(const peer of Array.from(peers))if(peer.type==='radio'&&peer.name===control.name&&peer.form===control.form)clearNativeFormValidation(peer);
 }
}
function clearNativeFormBeforeSubmit(form){for(const control of Array.from(form?.elements||[]))clearNativeFormValidation(control);}
function editorInlineControlFeedback(control){
 const errorId=control?.id==='location-input'?'location-error':control?.id==='f-description'?'description-contact-warning':null;
 const error=errorId&&control.closest?.('#entity-form')?document.getElementById(errorId):null;
 return error?.textContent?.trim()&&!error.hidden?error:null;
}
document.addEventListener('invalid',event=>{
 const control=event.target;
 if(!['INPUT','SELECT','TEXTAREA'].includes(control?.tagName)||typeof control.setCustomValidity!=='function')return;
 // Application-state location and live description warnings already have a
 // visible presenter. Ordinary controls retain the browser's native bubble.
 if(editorInlineControlFeedback(control))event.preventDefault();
 clearNativeFormValidation(control);
 if(control.validity?.valid||control.validity?.customError)return;
 const message=nativeFormValidationMessage(control);
 if(message){control.setCustomValidity(message);nativeFormValidationMessages.set(control,message);}
},true);
for(const name of ['input','change'])document.addEventListener(name,event=>clearNativeFormGroupValidation(event.target),true);
document.addEventListener('click',event=>{
 const button=event.target?.closest?.('button,input');
 if(button?.form&&['submit','image'].includes(button.type))clearNativeFormBeforeSubmit(button.form);
},true);
document.addEventListener('keydown',event=>{
 if(event.key==='Enter'&&!event.isComposing&&event.target?.tagName!=='TEXTAREA')clearNativeFormBeforeSubmit(event.target?.form);
},true);
function bindPhoneValidation(input){
 if(!input)return;
 const validate=()=>{
  input.setCustomValidity?.('');
  if(input.disabled||!String(input.value||'').trim())return;
  try{normalizeHungarianPhone(input.value);}catch(error){input.setCustomValidity?.(error.message);}
 };
 input.addEventListener('input',validate);input.addEventListener('change',validate);validate();
}
function accountTypeSelect(id='f-accountType'){return `<fieldset id="${id}" class="field account-type-choices"><legend>Milyen minőségben regisztrálsz?${requiredMarker(id,true)}</legend><div class="attribute-image-choices">${ACCOUNT_TYPE_OPTIONS.map((option,index)=>`<label class="attribute-image-card" for="${id}-${option.value}"><input id="${id}-${option.value}" name="accountType" value="${option.value}" type="radio" required ${index===0?'checked':''}><span class="attribute-card-illustration">${attributeCardIllustration('accountType',option.value)}</span><span class="attribute-card-caption">${esc(option.label)}</span></label>`).join('')}</div></fieldset>`;}

function agentBadge(entity){if(entity?.ownerId&&entity.ownerId===state?.user?.id)return '';return accountTypeIconMarkup(entity);}
function ownerInfo(entity,{displayName}={}){if(entity?.ownerId&&entity.ownerId===state?.user?.id)return '';return `<span class="owner-info">${publicAuthorMarkup(entity,{clickable:true,displayName})}</span>`;}
function partnerBadge(partner){return agentBadge({ownerId:partner?.id,ownerAccountType:partner?.accountType});}
function personNameButtonMarkup(partner,{matchId='',className=''}={}){
 const name=partner?.name||'Hirdető';
 return `<button type="button" class="owner-first-name public-author-name ${esc(className)}" data-action="public-listing-contact-info" data-owner-match-id="${esc(matchId)}" data-owner-name="${esc(name)}" data-owner-account-type="${esc(normalizeAccountType(partner?.accountType))}" aria-haspopup="dialog" aria-label="${esc(name)} adatai">${esc(name)}${icon('arrow')}</button>`;
}
function reportControl(entity,kind){if(!entity?.ownerId||!entity?.id||entity.ownerId===state?.user?.id||entity.archived)return '';return `<div class="report-tools"><button type="button" class="report-button" data-action="report-account" data-kind="${esc(kind)}" data-id="${esc(entity.id)}">${icon('info')}Hirdetés jelentése</button></div>`;}
function reportEntity(kind,id){const candidates=[...feed.filter(entity=>entity.kind===kind),...[currentNotificationIncoming()?.item].filter(entity=>entity?.kind===kind),...incoming.filter(entity=>entity.kind===kind),...(kind==='property'?state?.properties||[]:state?.searches||[]),...(state?.decisions||[]).map(decision=>kind==='property'?decision.property:decision.search),...matches.map(match=>kind==='property'?match.property:match.search)];return candidates.find(entity=>entity?.id===id&&entity.ownerId!==state?.user?.id);}
function reportDialogMarkup(kind,target,ownerAccountType){
 const options=getReportReasons(ownerAccountType),publicTarget=typeof target.key==='string';
 return `<h2 id="report-question">Milyen szabálytalanságot tapasztaltál?</h2><fieldset id="f-reportReason" class="report-reasons" aria-labelledby="report-question">${options.map((option,index)=>`<label class="report-reason" for="f-reportReason-${esc(option.value)}"><input id="f-reportReason-${esc(option.value)}" type="radio" name="reportReason" value="${esc(option.value)}" ${index===0?'required':''}><span>${esc(option.label)}</span></label>`).join('')}</fieldset><div class="modal-actions report-actions"><button class="btn btn-outline" data-action="close">Mégse</button><button class="btn btn-orange" data-action="${publicTarget?'confirm-listing-report':'confirm-report'}" data-kind="${esc(kind)}" ${publicTarget?`data-key="${esc(target.key)}"`:`data-id="${esc(target.id)}"`}>Jelentés elküldése</button></div>`;
}
function openReport(kind,id){const entity=reportEntity(kind,id);if(!['property','search'].includes(kind)||!entity||!reportControl(entity,kind))return;openModal(reportDialogMarkup(kind,{id},entity.ownerAccountType));}
let publicReportContext=null;
function currentPublicReport(context=publicReportContext){return !!context&&publicReportContext===context&&currentListingConnectionView(context.view)&&context.model===model&&context.session===onboardingSessionKey()&&document.querySelector('.modal')===context.modal;}
function openPublicListingReport(kind,key){
 const view=publicListingView;
 if(busy||!ensureWorkspaceSession()||!currentListingConnectionView(view)||view.contextError||!view.context||view.context.unavailableReason==='own_listing'||view.detail.kind!==kind||view.detail.key!==key)return;
 const ownerAccountType=view.detail.ownerAccountType||view.detail.listing?.ownerAccountType;
 openModal(reportDialogMarkup(kind,{key},ownerAccountType));
 const context={view,kind,key,ownerAccountType,model,session:onboardingSessionKey(),modal:document.querySelector('.modal')};publicReportContext=context;
 const cleanup=modalCleanup;modalCleanup=()=>{cleanup?.();if(publicReportContext===context)publicReportContext=null;};
}
async function confirmPublicListingReport(){
 const context=publicReportContext;if(busy||!currentPublicReport(context)||!ensureWorkspaceSession())return;
 const options=getReportReasons(context.ownerAccountType),selected=options.map(option=>document.getElementById('f-reportReason-'+option.value)).find(input=>input?.checked),reason=selected?.value;
 if(!options.some(option=>option.value===reason)){const first=document.getElementById('f-reportReason-'+options[0]?.value);reportInformalValidity(first);return;}
 await run(async release=>{
  let receipt;try{receipt=await context.model.reportListing(context.kind,context.key,reason);}catch(error){if(!currentPublicReport(context)&&error.status!==401){release();return;}throw error;}
  if(!release()||!currentPublicReport(context))return;
  release.closeModal();toast(receipt.alreadyReported?'Ezt a szabálytalanságot már jelentetted.':'A jelentésedet elmentettük.');
 });
}
function openCreditsNeeded({cost=currentLikeCost(),credits=state?.credits||0,forPhotos=false}={}){openModal(`<h2>Kreditekre van szükséged.</h2><p class="modal-description">${forPhotos?'A fényképhelyek aktiválásához':'Az érdeklődés elküldéséhez'} ${num(cost)} kredit szükséges, de ${credits===null?'az egyenleged jelenleg nem elegendő':`a jelenlegi egyenleged ${num(credits)} kredit`}. Válassz egy kreditcsomagot a feltöltéshez.</p>${creditPurchaseNoticeMarkup()}${creditPackagesMarkup()}<div class="modal-actions"><button class="btn btn-outline" data-action="close">Mégse</button></div>`,true);document.querySelector('.modal')?.classList.add('credits-needed-dialog');}
async function submitInterestDecision(item,liked,options,release,cost=currentLikeCost()){
 const owner=model,active={...state?.active},userId=state?.user?.id,viewVersion=renderVersion,current=()=>!busy&&renderVersion===viewVersion&&release.sameView()&&sameActive(active,state?.active)&&state?.user?.id===userId;
 try{return await owner.decide(item,liked,options);}catch(error){
  if(!liked||error.status!==402)throw error;
  if(!release()||!current())return null;
  let credits=null;
  try{const latest=await (typeof owner.getProfileSummary==='function'?owner.getProfileSummary():owner.getState({includeLedger:false,includeDecisions:false}));if(!current())return null;if(latest?.active&&!sameActive(active,latest.active)||latest?.user?.id&&latest.user.id!==userId){workspaceNeedsRefresh=true;return null;}if(Number.isFinite(Number(latest?.credits)))credits=Number(latest.credits);}
  catch(balanceError){if(!current())return null;if(balanceError.status===401)throw balanceError;}
  if(!current())return null;
  if(credits!==null){state={...state,credits};if(currentListingConnectionView(publicListingView)&&publicListingView.context)publicListingView.context={...publicListingView.context,credits};updateWorkspaceActiveProfile();}
  openCreditsNeeded({cost,credits});return null;
 }
}

let toastTimer,modalCleanup,onboardingCleanup,landingPickerCleanup,recentSearchCleanup;
let discoveryInterestFeedback=null,recommendationArrivalScope=null;
let discoveryDrag=null,discoveryMotion=null,discoverySuppressedClick=null,discoveryDecisionSequence=0;
let notificationIncomingContext=null,notificationReadVersion=0,notificationViewVersion=0,notificationVisitEpoch=0,notificationMenuVisit=null,notificationPopup=null;const notificationOpens=new Map(),notificationReadReceipts=new Map();
let activeOperation=null,workspaceCacheModel=null,workspaceCacheSession='',workspaceRead=null,workspaceLoading=false,workspaceError='',workspaceNeedsRefresh=false,workspaceDirtyVersion=0,resumeQueued=false,lastWorkspaceResume=0,workspaceWasHidden=false,discoveryReady=true,deferredFeedbackPrompt=null,matchesInitialized=false,matchesScope='';
const paginationFlights=new Map();
let onboardingSaving=false,onboardingSaveAttempt=null,authSubmission=null,onboardingSaveError='',onboardingValidationError=false,onboardingRenderedDraft='',onboardingTransientDraft=null,pendingOnboardingCreated=null,landingSelected=[],landingQuery='';
let onboardingPhotoPayment=null,onboardingAddressError=null;
let ownedEditorContext=null,onboardingEntryContext=null,propertyPointPageContext=null,propertyPointPageSequence=0;
const isPropertyPointMap=()=>routeLocation.hash==='#property-location-map';
function propertyPointOwnerCurrent(context=propertyPointPageContext){return !!context&&!context.disposed&&context===propertyPointPageContext&&context.model===model&&context.session===onboardingSessionKey()&&document.getElementById('entity-form')===context.form;}
function propertyPointEditorRoute(route,form){const context=propertyPointPageContext;return isPropertyPointMap()&&propertyPointOwnerCurrent(context)&&context.ownerRoute===route&&context.draftCurrent()&&(!form||context.form===form);}
function ownedEditorRoute(){const match=routeLocation.hash.match(/^#editor\/(property|search)\/([a-zA-Z0-9_-]{1,200})$/);return match?{kind:match[1],id:match[2]}:null;}
const isOnboarding=()=>routeLocation.hash==='#onboarding'||routeLocation.hash==='#search-draft'||!!ownedEditorRoute()||isPropertyPointMap();
function currentOwnedEditor(context=ownedEditorContext){return !!context&&context===ownedEditorContext&&context.model===model&&context.session===onboardingSessionKey()&&(!context.userId||!state?.user?.id||context.userId===state.user.id)&&(routeLocation.hash===context.route||propertyPointEditorRoute(context.route,context.form));}
function startOwnedEditor(kind,id,options={}){
 if(!['property','search'].includes(kind)||typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,200}$/.test(id)||!model||!ensureWorkspaceSession())return;
 const route=`#editor/${kind}/${id}`,returnRoute=ownedEditorRoute()?ownedEditorContext?.returnRoute:routeLocation.hash,publicReturn=ownedEditorRoute()?ownedEditorContext?.publicReturn:parsePublicListingRoute(location.pathname)?{url:location.pathname+(location.search||'')+(location.hash||''),state:history.state}:null;
 cleanupPublicEditor();closeNotificationsPopup({restoreFocus:false});closeModal(true);
 ownedEditorContext={kind,id,model,session:onboardingSessionKey(),userId:landingSessionState()?.user?.id||model.userId||null,route,returnRoute:returnRoute&&!isOnboarding()?returnRoute:'#'+(kind==='property'?'properties':'searches'),publicReturn,options};
 routeLocation.hash=route;return ownedEditorPage();
}
async function ownedEditorPage(){
 const selected=ownedEditorRoute();if(!selected)return;
 if(!model){authMode='login';routeLocation.hash='login';authPage();return;}
 let context=ownedEditorContext;
 if(!context||context.kind!==selected.kind||context.id!==selected.id||context.model!==model||context.session!==onboardingSessionKey())context=ownedEditorContext={...selected,model,session:onboardingSessionKey(),userId:model.userId||null,route:routeLocation.hash,returnRoute:'#'+(selected.kind==='property'?'properties':'searches'),options:{}};
 if(currentOwnedEditor(context)&&context.form&&document.getElementById('entity-form')===context.form)return;
 if(context.loading)return;context.loading=true;
 cleanupPublicEditor();closeModal(true);
 document.getElementById('app').innerHTML='<main id="onboarding-page" class="onboarding-main"><p role="status">Betöltjük a profilodat…</p></main>';
 try{
  const next=workspaceCacheCurrent()?state:await context.model.getState({includeLedger:false,includeDecisions:false});
  if(!currentOwnedEditor(context))return;
  if(!next?.user?.id||context.userId&&context.userId!==next.user.id)throw new Error('Ez a szerkesztés másik fiókhoz tartozik.');
  const item=(context.kind==='property'?next.properties:next.searches)?.find(item=>item.id===context.id&&!item.archived&&(!item.ownerId||item.ownerId===next.user.id));
  if(!item)throw new Error('Ez a profil már nem szerkeszthető ebben a fiókban.');
  context.userId=next.user.id;state=next;workspaceCacheModel=context.model;workspaceCacheSession=context.session;observeActiveProfile(next,context.model,context.session);
  document.title=`${context.kind==='property'?'Ingatlan':'Keresés'} szerkesztése · lakáspiac.com`;
  openEditor(context.kind,context.id,{...context.options,standalone:true,editorContext:context,item});context.form=document.getElementById('entity-form');
 }catch(error){if(!currentOwnedEditor(context))return;if(error.status===401){await expireSession(error.message);return;}document.getElementById('app').innerHTML=`<main id="onboarding-page" class="onboarding-main"><section class="panel settings-panel"><h1>A profil most nem szerkeszthető.</h1><p role="alert">${esc(error.message||'Próbáld meg újra később.')}</p><button class="btn btn-outline" data-action="editor-cancel">Vissza</button></section></main>`;}finally{context.loading=false;}
}
function onboardingReturnRoute(){const entry=onboardingEntryContext,draft=readEditingOnboardingDraft();return entry&&entry.model===model&&entry.session===onboardingSessionKey()&&entry.draftId===draft?.id?entry.returnRoute:model&&draft?'#'+(draft.kind==='property'?'properties':'searches'):'#landing';}
async function setEditorDestination(destination,publicReturn=null){if(publicReturn?.url?.startsWith('/')&&!publicReturn.url.startsWith('//')){await new Promise(resolve=>{const restored=()=>{window.removeEventListener('popstate',restored);history.replaceState(publicReturn.state??null,'',publicReturn.url);routeLocation.normalize();resolve();};window.addEventListener('popstate',restored);history.back();});return;}const key=String(destination).replace(/^#/,'').split('/')[0];if(Object.hasOwn(titles,key))page=key;routeLocation.hash=destination;}
async function cancelOwnedEditor(){const context=ownedEditorContext,destination=context?.returnRoute||onboardingReturnRoute();cleanupPublicEditor();ownedEditorContext=null;closeModal(true);await setEditorDestination(destination,context?.publicReturn);await render();}

function cleanupPublicEditor(){stopLandingShowcase();onboardingCleanup?.();onboardingCleanup=null;landingPickerCleanup?.();landingPickerCleanup=null;recentSearchCleanup?.();recentSearchCleanup=null;}
function readOnboardingDraft(){try{return loadDraft();}catch{return null;}}
function readEditingOnboardingDraft(){const stored=readOnboardingDraft();if(stored&&stored.id!==onboardingTransientDraft?.id)onboardingTransientDraft=null;return stored||onboardingTransientDraft;}
function saveOnboardingEditorDraft(draft){const previous=readOnboardingDraft(),saved=saveDraft(draft);if(previous?.id&&previous.id!==saved.id&&previous.kind==='property')void commitStoredPropertyPhotos(previous.id).catch(()=>{});onboardingTransientDraft=isEmptySearchDraft(saved)?saved:null;return saved;}
function invalidateReplacedOnboardingWork(draft=readOnboardingDraft()){
 if(onboardingSaveAttempt&&draft?.id!==onboardingSaveAttempt.draftId){onboardingSaveAttempt=null;onboardingSaving=false;}
 if(authSubmission&&draft?.id!==authSubmission.draftId){authSubmission=null;busy=false;}
}

function workspaceCacheCurrent(){return !!state?.user?.id&&workspaceCacheModel===model&&workspaceCacheSession===onboardingSessionKey();}
let activeProfileProgress=null,activeProfileProgressTimer=null,activeProfileObservation=null;
const activeProfileProgressDuration=2200;
function activeProfileScopeCurrent(scope){return !!scope?.model&&scope.model===model&&scope.session===onboardingSessionKey();}
function activeProfileMiniSnapshot(active,scope,snapshot,provided){
 if(!active?.id||!['property','search'].includes(active.kind))return {kind:null,id:null,title:'Nincs aktív profil',location:'',facts:[],image:''};
 const {kind,id}=active,own=item=>item?.id===id&&(!item.ownerId||item.ownerId===scope.userId);
 let entity=null;
 const merge=item=>{if(own(item))entity={...entity,...Object.fromEntries(Object.entries(item).filter(([,value])=>value!==undefined))};};
 if(typeof pendingOnboardingCreated!=='undefined'){
  const created=pendingOnboardingCreated;
  if(created?.model===scope.model&&created.sessionKey===scope.session&&created.ownerId===scope.userId&&created.kind===kind)merge(created.entity);
 }
 const snapshots=[];
 if(typeof landingSessionSnapshot!=='undefined'&&landingSessionSnapshot?.owner===scope.model&&landingSessionSnapshot.session===scope.session)snapshots.push(landingSessionSnapshot.state);
 snapshots.push(state,snapshot);
 for(const source of snapshots){
  if(!source||source.user?.id!==scope.userId)continue;
  if(sameActive(source.active,active))merge(source.active);
  merge((kind==='property'?source.properties:source.searches)?.find(own));
 }
 // Picker summaries omit photos and some facts. Their supplied fields win,
 // while absent fields retain the full owned profile already in this session.
 merge(provided);
 // Store only display primitives. A later refresh/deletion must not change the
 // previous card, and foreign feed/match DTOs must never supply private facts.
 const item=entity||{},has=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value));
 const range=(min,max,unit)=>has(min)||has(max)?rangeLabel(min,max,unit):'';
 const facts=kind==='property'?[item.type,has(item.price)?`${num(item.price)} M Ft`:'',has(item.area)?`${num(item.area)} m²`:'',hasRoomParameters(item)&&(has(item.rooms)||has(item.wholeRooms)||has(item.halfRooms))?roomLabel(item):'']:[item.type,range(item.minPrice,item.maxPrice,'M Ft'),range(item.minArea,item.maxArea,'m²'),(!hasRoomParameters(item)?'':range(item.minRooms,item.maxRooms,'szoba'))];
 const image=kind==='property'?photo(item):'';
 const safeImage=/^(?:https?:\/\/|\/(?!\/)|blob:|data:image\/(?:jpeg|png|webp|gif);base64,)/i.test(image)?image:'/assets/living.jpg';
 return {kind,id,title:String(item.title|| (kind==='property'?'Saját ingatlan':'Saját keresés')),location:entity?locationLabel(item):'',facts:facts.filter(Boolean).map(String),image:kind==='property'?safeImage:''};
}
function activeProfileSwitchCardMarkup(profile,side){
 const kind=profile.kind,label=kind==='property'?'Ingatlan':kind==='search'?'Keresés':'Nincs kiválasztott profil';
 return `<article class="active-profile-switch-card" data-profile-side="${side}" data-profile-kind="${kind||'none'}"${profile.id?` data-profile-id="${esc(profile.id)}"`:''}><div class="active-profile-switch-visual">${kind==='property'?`<img class="active-profile-switch-photo" src="${esc(profile.image)}" alt="">`:''}<span class="active-profile-switch-kind-icon" aria-hidden="true">${icon(kind==='property'?'home':kind==='search'?'search':'compass')}</span><span class="active-profile-switch-kind">${label}</span></div><div class="active-profile-switch-copy"><small class="active-profile-switch-step">${side==='old'?'Előző profil':'Következő profil'}</small><h3 class="active-profile-switch-name">${esc(profile.title)}</h3>${profile.location?`<p class="active-profile-switch-location">${esc(profile.location)}</p>`:''}${profile.facts.length?`<p class="active-profile-switch-facts">${profile.facts.map(esc).join(' · ')}</p>`:''}</div></article>`;
}
function focusActiveProfileProgress(){const root=document.getElementById('active-profile-progress');if(activeProfileProgress&&root&&!root.hidden&&document.activeElement!==root)root.focus({preventScroll:true});}
function activeProfileProgressGuard(event){
 syncActiveProfileProgressSession();
 if(!activeProfileProgress)return false;
 // Explicit logout remains available to session-management callers. All other
 // clicks, including the backdrop, cannot reach the mounted editor/dialog.
 if(['click','pointerdown'].includes(event.type)&&event.target?.closest?.('[data-action="disconnect"]')?.dataset?.action==='disconnect')return false;
 const root=document.getElementById('active-profile-progress');
 if(event.type==='focusin'&&root?.contains(event.target))return false;
 if(event.type==='keydown'){
  const panel=root?.querySelector('.active-profile-progress-dialog');
  if(panel){
   const height=panel.clientHeight||0,limit=Math.max(0,(panel.scrollHeight||0)-height),position=panel.scrollTop||0,step=Math.max(40,height*.85);
   const positions={ArrowUp:position-40,ArrowDown:position+40,PageUp:position-step,PageDown:position+step,Home:0,End:limit,' ':position+(event.shiftKey?-step:step)};
   if(Object.hasOwn(positions,event.key))panel.scrollTop=Math.min(limit,Math.max(0,positions[event.key]));
  }
 }
 if(event.type!=='focusin')event.preventDefault();
 event.stopImmediatePropagation?.();event.stopPropagation?.();
 if(event.type==='keydown'||event.type==='focusin')focusActiveProfileProgress();
 return true;
}
for(const type of ['pointerdown','click','keydown','focusin'])document.addEventListener(type,activeProfileProgressGuard,true);
function clearActiveProfileProgress({resetObservation=false}={}){
 clearTimeout(activeProfileProgressTimer);activeProfileProgressTimer=null;
 const progress=activeProfileProgress;activeProfileProgress=null;
 if(progress)document.body.style.overflow=progress.bodyOverflow;
 const root=document.getElementById('active-profile-progress');if(root){root.hidden=true;root.innerHTML='';root.classList.remove('is-complete');}
 if(resetObservation)activeProfileObservation=null;
 if(!progress||resetObservation)return;
 const original=progress.restoreFocus,node=original?.node;
 const connected=node&&(node.isConnected??(node.id?document.getElementById(node.id)===node:document.contains(node)));
 const fallback=document.querySelector('.modal')||document.getElementById('app');
 const target=connected?node:fallback;
 if(target){if(!connected&&!target.hasAttribute?.('tabindex'))target.setAttribute('tabindex','-1');target.focus?.({preventScroll:true});if(connected&&typeof original.start==='number')node.setSelectionRange?.(original.start,original.end,original.direction);}
 if(typeof scheduleChatRead==='function')scheduleChatRead();
}
function syncActiveProfileProgressSession(){
 if(activeProfileProgress&&!activeProfileScopeCurrent(activeProfileProgress)||activeProfileObservation&&!activeProfileScopeCurrent(activeProfileObservation))clearActiveProfileProgress({resetObservation:true});
}
function showActiveProfileProgress(scope,active,{pending=false,previous,profile}={}){
 syncActiveProfileProgressSession();
 if(!activeProfileScopeCurrent(scope)||!previous?.id)return null;
 // A simultaneous refresh can observe this write. Its request still owns the
 // acknowledgement, so no successful animation or timer begins prematurely.
 if(activeProfileProgress?.pending)return activeProfileProgress;
 clearTimeout(activeProfileProgressTimer);activeProfileProgressTimer=null;
 const focused=document.activeElement,restoreFocus=activeProfileProgress?.restoreFocus||{node:focused,start:focused?.selectionStart,end:focused?.selectionEnd,direction:focused?.selectionDirection};
 const bodyOverflow=activeProfileProgress?.bodyOverflow??(document.body.style.overflow||'');
 const progress={...scope,active:active?{...active}:null,previous,profile,pending,restoreFocus,bodyOverflow};activeProfileProgress=progress;document.body.style.overflow='hidden';
 let root=document.getElementById('active-profile-progress');
 if(!root){root=document.createElement('div');root.id='active-profile-progress';root.className='active-profile-progress';root.hidden=true;root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.setAttribute('aria-labelledby','active-profile-progress-title');root.setAttribute('aria-describedby','active-profile-progress-status');root.setAttribute('tabindex','-1');document.body.appendChild(root);}
 root.classList.remove('is-complete');root.setAttribute('aria-busy',String(pending));
 root.innerHTML=`<div class="active-profile-progress-dialog"><h2 id="active-profile-progress-title">Átváltjuk az aktív profilodat</h2><div class="active-profile-switch-cards">${activeProfileSwitchCardMarkup(previous,'old')}<span class="active-profile-switch-arrow" aria-hidden="true">${icon('arrow')}</span>${activeProfileSwitchCardMarkup(profile,'new')}</div><p id="active-profile-progress-status" role="status" aria-live="polite" aria-atomic="true">Most átváltjuk az aktív profilt…</p></div>`;
 root.hidden=false;focusActiveProfileProgress();return progress;
}
function finishActiveProfileProgress(progress,success){
 if(!progress||activeProfileProgress!==progress)return;
 if(!activeProfileScopeCurrent(progress)){clearActiveProfileProgress({resetObservation:true});return;}
 progress.pending=false;
 if(!success){clearActiveProfileProgress();return;}
 const root=document.getElementById('active-profile-progress');root?.setAttribute('aria-busy','false');
 // CSS starts the complete transition even for an immediate demo receipt.
 root?.classList.add('is-complete');
 const status=document.getElementById('active-profile-progress-status');if(status)status.innerHTML=progress.profile.kind?'<strong>Ezt a profilt aktiváljuk.</strong>':'<strong>Most megszüntetjük az aktív profil kiválasztását.</strong>';
 // Always show the full transition after the server acknowledges the write.
 // This separate timer never delays activation, follow-up reads or navigation.
 activeProfileProgressTimer=setTimeout(()=>{if(activeProfileProgress===progress&&!progress.pending)clearActiveProfileProgress({resetObservation:!activeProfileScopeCurrent(progress)});},activeProfileProgressDuration);
}
function observeActiveProfile(snapshot,owner=model,session=onboardingSessionKey()){
 const scope={model:owner,session,userId:snapshot?.user?.id};
 if(!scope.userId||!activeProfileScopeCurrent(scope))return;
 syncActiveProfileProgressSession();
 const previous=activeProfileObservation,profile=activeProfileMiniSnapshot(snapshot.active,scope,snapshot);
 if(previous&&previous.userId!==scope.userId)clearActiveProfileProgress({resetObservation:true});
 else if(previous&&!sameActive(previous.active,snapshot.active)){
  const progress=showActiveProfileProgress(scope,snapshot.active,{previous:previous.profile,profile});
  if(progress&&!progress.pending)finishActiveProfileProgress(progress,true);
 }
 activeProfileObservation={...scope,active:snapshot.active?{...snapshot.active}:null,profile};
}
async function activateProfile(kind,id,{owner=model,session=onboardingSessionKey(),snapshot,profile:provided}={}){
 syncActiveProfileProgressSession();
 const scope={model:owner,session,userId:snapshot?.user?.id||activeProfileObservation?.userId||state?.user?.id};
 if(!activeProfileScopeCurrent(scope)){const error=new Error('A munkamenet időközben megváltozott.');error.code='API_READ_CANCELLED';throw error;}
 const previous=snapshot?snapshot.active:activeProfileObservation?activeProfileObservation.active:state?.active??owner.active;
 const oldProfile=activeProfileObservation&&sameActive(previous,activeProfileObservation.active)?activeProfileObservation.profile:activeProfileMiniSnapshot(previous,scope,snapshot);
 const profile=activeProfileMiniSnapshot({kind,id},scope,snapshot,provided);
 if(!sameActive(previous,{kind,id}))cancelActivityPaging();
 const progress=sameActive(previous,{kind,id})?null:showActiveProfileProgress(scope,{kind,id},{pending:true,previous:oldProfile,profile});
 try{
  const receipt=await owner.activate(kind,id);
  if(activeProfileScopeCurrent(scope)&&(!activeProfileObservation?.userId||!scope.userId||activeProfileObservation.userId===scope.userId))activeProfileObservation={...scope,active:{kind,id},profile};
  finishActiveProfileProgress(progress,true);return receipt;
 }catch(error){finishActiveProfileProgress(progress,false);throw error;}
}
function cancelWorkspaceRead(){cancelActivityPaging();cancelPostSendHistory(null,{refresh:true});cancelChatRead();cancelMatchSeen();const current=workspaceRead;if(!current)return;workspaceRead=null;current.controller?.abort();workspaceNeedsRefresh=true;workspaceLoading=false;updateWorkspaceStatus();}
function clearPrivateWorkspace(){clearDiscoveryInterestFeedback();decisionChangeRequests.clear();recommendationArrivalScope=null;resetHeaderCreditFeedback();closePropertyPhotoGallery();ownedEditorContext=null;clearActiveProfileProgress({resetObservation:true});matchSeenReceipts.clear();matchSeenAttemptedIds.clear();messageReadReceipts.clear();sentMessageReceipts.clear();chatReadAttemptScope='';chatReadAttemptedIds.clear();closeNotificationsPopup({restoreFocus:false});cancelWorkspaceRead();cancelNotificationOpens();notificationIncomingContext=null;notificationReadVersion=0;notificationVisitEpoch++;notificationMenuVisit=null;notificationReadReceipts.clear();paginationFlights.clear();matchesInitialized=false;matchesScope='';workspaceCacheModel=null;workspaceCacheSession='';state=null;feed=[];matches=[];incoming=[];incomingPage=null;outgoing=[];outgoingPage=null;notificationPage=null;feedbackScenario=null;clearSellerFeedbackUi();resetRecommendations();discoveryReady=false;closeModal(true);}
function ensureWorkspaceSession(){
 syncActiveProfileProgressSession();
 if(!workspaceCacheModel||workspaceCacheModel===model&&workspaceCacheSession===onboardingSessionKey())return true;
 const previous=workspaceCacheModel,previousSession=workspaceCacheSession;clearPrivateWorkspace();
 if(activeOperation&&(activeOperation.model===previous||activeOperation.session===previousSession)){activeOperation=null;busy=false;}
 try{model=getModel();initError=null;}catch(error){model=null;initError=error.message;}
 document.getElementById('app').innerHTML='<main class="auth-main">'+siteBrandMarkup()+'<p role="status">Munkatér betöltése…</p></main>';
 Promise.resolve().then(()=>render({reuse:true}));return false;
}
function workspaceStatusMarkup(){return `<div id="workspace-refresh-status" class="workspace-refresh-status${workspaceError?' is-error':''}" role="status" aria-live="polite" ${workspaceLoading||workspaceError?'':'hidden'}>${workspaceError?`${esc(workspaceError)} <button type="button" data-action="retry">Újrapróbálom</button>`:'Frissítjük az adatokat…'}</div>`;}
function updateWorkspaceStatus(){const status=document.getElementById('workspace-refresh-status');if(!status)return;status.hidden=!workspaceLoading&&!workspaceError;status.classList.toggle('is-error',!!workspaceError);status.innerHTML=workspaceError?`${esc(workspaceError)} <button type="button" data-action="retry">Újrapróbálom</button>`:'Frissítjük az adatokat…';}
function acceptFeedbackPrompt(prompt){
 if(prompt&&document.querySelector('.modal')&&!document.getElementById('feedback-prompt-title')){deferredFeedbackPrompt=prompt;feedbackPrompt=null;discoveryReady=false;return;}
 deferredFeedbackPrompt=null;feedbackPrompt=prompt;
}
function flushDeferredFeedback(){if(!deferredFeedbackPrompt||document.querySelector('.modal')||isOnboarding()||isMapSearch()||isMapView()||isPublicLanding()||isPublicListing()||['#login','#register'].includes(routeLocation.hash)||!model)return;feedbackPrompt=deferredFeedbackPrompt;deferredFeedbackPrompt=null;openFeedbackPrompt();}
function markDiscoveryStale(){recommendationGeneration++;clearRecommendationBuffer();discoveryReady=false;feed=[];recommendationPage=null;impressionObserver?.disconnect();impressionObserver=null;workspaceLoading=true;if(notificationPopup)workspaceNeedsRefresh=true;if(workspaceCacheCurrent()&&page==='discover'&&!isPublicListing()&&!isMapView()&&!isMapSearch()&&!notificationPopup&&!document.querySelector('.modal'))drawWorkspace();}
function adoptAcknowledgedActiveProfile(kind,id){
 if(!state||sameActive(state.active,{kind,id}))return;
 // The activation write has succeeded. Cached navigation and summaries must
 // use that profile even while its follow-up GET is slow or gets cancelled.
 cancelWorkspaceRead();state={...state,active:{kind,id},pendingIncomingLikeCount:0};incoming=[];incomingPage=null;outgoing=[];outgoingPage=null;closeStaleConnectionScore();
 retireActiveConversations();updateWorkspaceActiveProfile();updateActiveProfileNav();
}
function hasWorkingWorkspaceForm(){
 if(notificationPopup||document.querySelector('.modal'))return true;
 const focused=document.activeElement;
 return ['profile-form','chat-form','api-form','email-preferences-form'].some(id=>{const form=document.getElementById(id);return form&&form.dataset.retired!=='true'&&(form.dataset.unsaved==='true'||focused&&form.contains(focused));});
}
function paintCachedWorkspace(){if(isOnboarding()||!workspaceCacheCurrent()||document.querySelector('.modal'))return false;workspaceLoading=true;workspaceError='';drawWorkspace();return true;}
function scheduleWorkspaceRefresh(){
 if(isEmailAccountRoute()||emailVerificationPending()||resumeQueued)return;resumeQueued=true;
 Promise.resolve().then(async()=>{
  resumeQueued=false;if(document.visibilityState==='hidden'||isMapSearch()||isMapView())return;
  if(!ensureWorkspaceSession())return;
  const now=Date.now();if(workspaceRead&&now-workspaceRead.startedAt>5000)cancelWorkspaceRead();if(!workspaceNeedsRefresh&&now-lastWorkspaceResume<1000)return;lastWorkspaceResume=now;
  if(isEmailAccountRoute()||emailVerificationPending()||isOnboarding()||isMapSearch()||isMapView()||isPublicLanding()||isPublicListing()||['#login','#register'].includes(routeLocation.hash)||!model)return;
  if(notificationPopup||document.querySelector('.modal')){workspaceNeedsRefresh=true;return;}
  discoveryReady=false;await render({reuse:true,preserve:true});
 });
}
function toast(message,error=false){const el=document.getElementById('toast');el.textContent=message;el.className='show'+(error?' error':'');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.className='',4200);}
// Decision feedback is independent of the replaced recommendation DOM.
function clearDiscoveryInterestFeedback(){
 const feedback=discoveryInterestFeedback;discoveryInterestFeedback=null;
 if(feedback){clearTimeout(feedback.timer);clearTimeout(feedback.dismissTimer);feedback.cleanup?.();feedback.element.remove();}
}
function syncDiscoveryInterestFeedback(){
 const feedback=discoveryInterestFeedback;if(!feedback)return;
 if(feedback.model!==model||feedback.session!==onboardingSessionKey()||!sameActive(feedback.active,state?.active)||feedback.route!==routeLocation.hash||page!=='discover'||document.visibilityState==='hidden')clearDiscoveryInterestFeedback();
}
document.addEventListener('visibilitychange',()=>{syncDiscoveryInterestFeedback();if(document.visibilityState==='hidden')cancelDiscoveryMotion();});
function showDiscoveryInterestFeedback(candidate,liked=true){
 clearDiscoveryInterestFeedback();
 if(!liked||page!=='discover'||isOnboarding()||isPublicListing()||document.visibilityState==='hidden')return;
 const element=document.createElement('div');element.id='discovery-interest-feedback';element.className='discovery-interest-feedback';
 element.setAttribute('role','status');element.setAttribute('aria-live','polite');element.setAttribute('aria-atomic','true');
 const credit=document.getElementById('workspace-credit-feedback'),creditBounds=credit?.getBoundingClientRect?.();
 const creditBottom=Math.max(creditBounds?.bottom||0,(credit?.offsetTop||0)+(credit?.offsetHeight||0));
 if(creditBottom>0)element.style.setProperty('--discovery-feedback-top',Math.ceil(creditBottom+6)+'px');
 element.innerHTML=`${icon('check')}<p>Elküldtük a kapcsolatfelvételi kérelmedet <strong>${esc(incomingRequestName(candidate))}</strong> számára. Most rajta a sor, hogy reagáljon.</p>`;
 document.body.appendChild(element);
 const feedback={element,model,session:onboardingSessionKey(),route:routeLocation.hash,active:{...state.active},timer:null,dismissTimer:null};discoveryInterestFeedback=feedback;
 attachDiscoveryFeedbackDismiss(feedback);
 feedback.timer=setTimeout(()=>{if(discoveryInterestFeedback===feedback)clearDiscoveryInterestFeedback();},5000);
}
function dismissDiscoveryInterestFeedback(feedback,direction){
 if(discoveryInterestFeedback!==feedback||feedback.dismissing)return;
 feedback.dismissing=true;clearTimeout(feedback.timer);feedback.cleanup?.();
 if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){clearDiscoveryInterestFeedback();return;}
 const width=feedback.element.getBoundingClientRect?.().width||440,distance=Math.max(window.innerWidth||0,width)+32;
 feedback.element.style.setProperty('--discovery-feedback-dismiss-start',Number(direction||0)+'px');
 feedback.element.style.setProperty('--discovery-feedback-dismiss',Math.sign(direction||1)*distance+'px');
 feedback.element.classList.add('is-dismissed');
 feedback.dismissTimer=setTimeout(()=>{if(discoveryInterestFeedback===feedback)clearDiscoveryInterestFeedback();},180);
}
function attachDiscoveryFeedbackDismiss(feedback){
 const element=feedback.element;let gesture=null;
 const reset=()=>{
  const pointer=gesture?.id;gesture=null;element.classList.remove('is-swipe-dragging');element.style.removeProperty?.('--discovery-feedback-drag');
  if(pointer!==undefined&&element.hasPointerCapture?.(pointer))element.releasePointerCapture(pointer);
 };
 feedback.cleanup=reset;
 element.addEventListener('pointerdown',event=>{
  if(discoveryInterestFeedback!==feedback||feedback.dismissing||event.isPrimary===false||!['touch','pen'].includes(event.pointerType)||event.button>0)return;
  gesture={id:event.pointerId,x:event.clientX,y:event.clientY,horizontal:false};element.setPointerCapture?.(event.pointerId);
 });
 element.addEventListener('pointermove',event=>{
  if(discoveryInterestFeedback!==feedback||!gesture||event.pointerId!==gesture.id)return;
  const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y;
  if(!gesture.horizontal){if(Math.abs(dy)>10&&Math.abs(dy)>Math.abs(dx)){reset();return;}if(Math.abs(dx)<8||Math.abs(dx)<Math.abs(dy)*1.3)return;gesture.horizontal=true;}
  if(event.cancelable)event.preventDefault();
  element.classList.add('is-swipe-dragging');element.style.setProperty('--discovery-feedback-drag',dx+'px');
 });
 element.addEventListener('pointerup',event=>{
  if(discoveryInterestFeedback!==feedback||!gesture||event.pointerId!==gesture.id)return;
  const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y,dismiss=Math.abs(dx)>=36&&Math.abs(dx)>Math.abs(dy)*1.3;
  reset();if(dismiss)dismissDiscoveryInterestFeedback(feedback,dx);
 });
 element.addEventListener('pointercancel',event=>{if(gesture?.id===event.pointerId)reset();});
 element.addEventListener('lostpointercapture',event=>{if(gesture?.id===event.pointerId)reset();});
}
function animateNextRecommendation(){
 const arrival=recommendationArrivalScope;if(!arrival)return;
 if(arrival.model!==model||arrival.session!==onboardingSessionKey()||arrival.scope!==recommendationScope||page!=='discover'||routeLocation.hash!==arrival.route){recommendationArrivalScope=null;return;}
 const candidate=document.getElementById('candidate');if(!candidate)return;
 recommendationArrivalScope=null;candidate.classList.add('discovery-card-arriving');
 candidate.addEventListener('animationend',event=>{if(event.target===candidate&&event.animationName==='discovery-card-arrival')candidate.classList.remove('discovery-card-arriving');},{once:true});
}

function stopRecommendationArrival(card){
 card?.classList.remove('discovery-card-arriving');
}
function resetDiscoveryDrag({preserve=false}={}){
 const drag=discoveryDrag;discoveryDrag=null;if(!drag)return;
 drag.card.classList.remove('discovery-card-dragging');
 if(!preserve){drag.card.style.transform='';drag.card.style.opacity='';}
 if(drag.card.hasPointerCapture?.(drag.id))drag.card.releasePointerCapture(drag.id);
}
function cancelDiscoveryMotion(){
 resetDiscoveryDrag();const motion=discoveryMotion;discoveryMotion=null;
 if(motion){motion.animation.cancel();motion.card.classList.remove('discovery-card-departing');}
}
function startDiscoveryExit(liked){
 const card=document.getElementById('candidate');if(!card)return null;
 stopRecommendationArrival(card);
 if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches||typeof card.animate!=='function')return null;
 const direction=liked?1:-1,distance=Math.max(window.innerWidth||0,card.getBoundingClientRect().width)+80;
 const animation=card.animate([
  {transform:card.style.transform||'translateX(0) rotate(0deg)',opacity:card.style.opacity||1},
  {transform:`translateX(${direction*distance}px) rotate(${direction*12}deg)`,opacity:0}
 ],{duration:200,easing:'cubic-bezier(.3,.05,.7,.4)',fill:'forwards'});
 const motion={card,animation,finished:animation.finished.catch(()=>{})};
 discoveryMotion=motion;card.classList.add('discovery-card-departing');return motion;
}
function discoveryGestureCurrent(drag){
 return !!drag&&document.getElementById('candidate')===drag.card&&feed[0]===drag.scope.candidate&&currentDecisionScope(drag.scope,{criteria:true,view:true})&&page==='discover'&&tab==='recommended';
}
function discoveryGestureReady(){
 return !isEmailAccountRoute()&&!emailVerificationPending()&&page==='discover'&&tab==='recommended'&&!isOnboarding()&&!isPublicListing()&&!isMapSearch()&&!isMapView()&&!busy&&discoveryReady&&model&&!activeEntity()?.paused&&!feedbackPrompt&&!deferredFeedbackPrompt&&!notificationPopup&&!document.querySelector('.modal,.property-photo-lightbox[open]')&&document.visibilityState!=='hidden';
}

async function run(fn,{readOnly=false}={}){
 if(emailVerificationPending()){openEmailCodePage();return;}
 if(!ensureWorkspaceSession())return;
 if(readOnly){const owner=model,session=onboardingSessionKey(),route=routeLocation.hash,current=()=>model===owner&&onboardingSessionKey()===session;try{return await fn(current);}catch(e){if(e.code==='EMAIL_VERIFICATION_REQUIRED'&&pendingEmailReceiptCurrent(owner,route)){showEmailVerificationRequired();return;}if(!current()||e.code==='API_READ_CANCELLED')return;if(hosted&&e.status===401)await expireSession(e.message);else if(e.code==='EMAIL_VERIFICATION_REQUIRED')showEmailVerificationRequired();else toast(e.message||'A művelet nem sikerült.',true);}return;}
 if(busy)return;
 const operation={model,session:onboardingSessionKey(),route:routeLocation.hash,modal:document.querySelector('.modal')};activeOperation=operation;busy=true;
 const current=()=>model===operation.model&&onboardingSessionKey()===operation.session;
 const release=(adoptSession=false)=>{if(activeOperation===operation){activeOperation=null;busy=false;}return adoptSession||current();};
 release.sameView=()=>current()&&routeLocation.hash===operation.route&&(!document.querySelector('.modal')||document.querySelector('.modal')===operation.modal);
 release.closeModal=(force=false)=>{if(current()&&document.querySelector('.modal')===operation.modal)closeModal(force);};
 try{return await fn(release);}catch(e){if(e.code==='EMAIL_VERIFICATION_REQUIRED'&&pendingEmailReceiptCurrent(operation.model,operation.route)){showEmailVerificationRequired();return;}if(!current()||e.code==='API_READ_CANCELLED')return;if(hosted&&e.status===401)await expireSession(e.message);else if(e.code==='EMAIL_VERIFICATION_REQUIRED')showEmailVerificationRequired();else toast(e.message||'A művelet nem sikerült.',true);}finally{if(activeOperation===operation){activeOperation=null;busy=false;}}
}
async function expireSession(message){clearDiscoveryInterestFeedback();recommendationArrivalScope=null;resetHeaderCreditFeedback();clearActiveProfileProgress({resetObservation:true});feedbackScenario=null;clearSellerFeedbackUi();resetRecommendations();closeModal(true);model=disconnectApi();initError=null;state=null;feed=[];matches=[];incoming=[];incomingPage=null;outgoing=[];outgoingPage=null;notificationPage=null;authMode='login';routeLocation.hash='login';authMessage=message||'A munkameneted lejárt. Jelentkezz be újra.';await render();}
const publicRegionStorageKey='otthonra.landing.region';
let currentPublicListing=null,publicListingRequest=null,publicListingRoute='',publicListingView=null,listingMapRequest=null,listingMapController=null,listingMapRenderedRoute='',listingMapHandoff=null,listingMapLookup=null;
let listingProfilePicker=null,listingConnectionRequest=null,publicDecisionCheck=null,publicDecisionChoice=null;
function cancelPublicListingRequest(){publicDecisionCheck?.controller.abort();publicDecisionCheck=null;publicListingRequest?.controller?.abort();listingConnectionRequest?.controller?.abort();listingConnectionRequest=null;if(publicListingView)publicListingView.connection=null;publicListingRequest=null;publicListingRoute='';}
const listingReturnNavigation=()=>listingNavigationReturn(history.state,routeLocation.hash);
const listingReturnPage=()=>listingReturnNavigation()?.page||null;
const listingHeaderNavigation=()=>({signedIn:hasVerifiedSession(),returnPage:listingReturnPage(),canGoBack:!!listingReturnNavigation(),headerCredits:hasVerifiedSession()&&workspaceCacheCurrent()?state.credits:null});
function pushListingNavigation(kind,key,extra={}){
 const href=listingHref(kind,key);if(!href)return false;
 const current=parsePublicListingRoute(routeLocation.hash);if(current&&listingHref(current.kind,current.key)===href)return false;
 const from=typeof location.pathname==='string'?location.pathname+(location.search||'')+(location.hash||''):routeLocation.hash.startsWith('/')?routeLocation.hash:'/'+routeLocation.hash;
 const sourcePage=parseMessagesRoute(routeLocation.hash)?'messages':titles[routeLocation.hash.slice(1)]?routeLocation.hash.slice(1):!routeLocation.hash&&!isPublicLanding()?page:null;
 const navigation=createListingNavigationState(from,kind,key,{page:sourcePage});if(!navigation)return false;
 history.pushState({...extra,...navigation},'',href);return true;
}
const isMapView=()=>/^#map-view\/(property|search)\/[a-z0-9-]{1,100}$/i.test(routeLocation.hash);
function cancelListingMap(){listingMapRequest?.controller?.abort();listingMapRequest=null;listingMapController?.destroy();listingMapController=null;listingMapRenderedRoute='';if(listingMapHandoff&&(listingMapHandoff.route!==routeLocation.hash||listingMapHandoff.owner!==model||listingMapHandoff.session!==onboardingSessionKey()))listingMapHandoff=null;if(listingMapLookup&&(listingMapLookup.route!==routeLocation.hash||listingMapLookup.owner!==model||listingMapLookup.session!==onboardingSessionKey())){listingMapLookup.controller.abort();listingMapLookup=null;}}
function publicListingMapAvailable(detail){if(detail.kind==='property')return true;const places=detail.prefill?.locations;return Array.isArray(places)?places.some(place=>['city','district','neighborhood','area'].includes(place?.kind||getLocation(place?.id)?.kind)):entityLocations(detail.listing||{}).some(place=>place.kind!=='street');}
function drawPublicListing(){
 const view=publicListingView;if(!view||view.route!==routeLocation.hash)return;
 if(workspaceCacheCurrent())observeHeaderCreditBalance(state);
 const own=ownPublicListingProfile(view),context=own?{...view.context,ownProfile:{kind:view.detail.kind,id:own.id,paused:own.paused===true},ownProfileActive:sameActive(state.active,{kind:view.detail.kind,id:own.id}),ownProfileActivity:state.profileActivity?.find(row=>row.kind===view.detail.kind&&row.id===own.id)||{kind:view.detail.kind,id:own.id,unreadMessageCount:0}}:view.context;
 document.getElementById('app').innerHTML=publicListingMarkup(view.detail,{context:view.contextError?null:context,connection:view.connection,...listingHeaderNavigation(),mapAvailable:publicListingMapAvailable(view.detail),includeApproximate:view.includeApproximate});
 paintHeaderCreditFeedback();patchPublicIncomingInterest(view);
 decoratePublicMatchSeen(view);
 if(view.contextError)document.getElementById('public-listing')?.insertAdjacentHTML('afterbegin','<div class="notice" role="status">Az aktív profil adatai most nem tölthetők be. <button class="btn btn-outline" data-action="public-listing-retry">Újrapróbálom</button></div>');
}
function currentListingConnectionView(view){return !!view&&view===publicListingView&&view.route===routeLocation.hash&&view.model===model&&view.session===onboardingSessionKey();}
function publicListingContactConnection(view){
 if(!currentListingConnectionView(view)||view.context?.unavailableReason==='own_listing')return null;
 return listingScopedConnection(view.context,{kind:view.detail.kind,connection:view.connection})||view.connection;
}
function publicListingConnectionForMatch(view,id){
 if(!currentListingConnectionView(view)||view.context?.unavailableReason==='own_listing')return null;
 const scoped=listingScopedConnection(view.context,{kind:view.detail.kind,connection:view.connection});
 return [scoped,view.connection].find(connection=>connection?.connected===true&&connection.matchId===id)||null;
}
function patchPublicListingConnectionContext(view){
 if(!currentListingConnectionView(view))return;
 const slot=document.getElementById('public-listing-connection-context');
 if(slot)slot.innerHTML=listingOtherConnectionMarkup(view.context,{kind:view.detail.kind,connection:view.connection});
}
function ownPublicListingProfile(view,kind=view?.detail?.kind,id){
 if(!currentListingConnectionView(view)||view.contextError||view.context?.unavailableReason!=='own_listing'||!workspaceCacheCurrent()||!['property','search'].includes(kind)||view.detail.kind!==kind)return null;
 const keys=[view.detail.sourceKey,view.detail.key].filter(Boolean);
 return (kind==='property'?state.properties:state.searches)?.find(item=>item.ownerId===state.user.id&&!item.archived&&(!id||item.id===id)&&keys.includes(item.publicListingKey))||null;
}
async function openProfileStatistics(kind,id,{listingView=null}={}){
 if(busy||!ensureWorkspaceSession()||!workspaceCacheCurrent()||!['property','search'].includes(kind)||typeof id!=='string'||!id)return false;
 const owned=()=>model===owner&&onboardingSessionKey()===session&&state?.user?.id===userId&&(kind==='property'?state.properties:state.searches)?.some(item=>item.id===id&&item.ownerId===userId&&!item.archived)&&(!listingView||ownPublicListingProfile(listingView,kind,id));
 const owner=model,session=onboardingSessionKey(),userId=state.user.id;
 if(!owned())return false;
 await run(async release=>{
  if(!owned())return;
  if(!sameActive(state.active,{kind,id})){
   await activateProfile(kind,id,{owner,session,snapshot:state});
   if(!release()||!release.sameView()||!owned())return;
   adoptAcknowledgedActiveProfile(kind,id);markDiscoveryStale();
  }
  if(!release()||!release.sameView()||!owned())return;
  await changePage('insights');
 });
}
async function openOwnPublicListingAction(action,kind,id){
 const view=publicListingView;
 if(busy||!ensureWorkspaceSession()||typeof id!=='string'||!id||!ownPublicListingProfile(view,kind,id)||!['messages','edit','stats'].includes(action))return;
 if(action==='stats')return openProfileStatistics(kind,id,{listingView:view});
 await run(async release=>{
  if(!ownPublicListingProfile(view,kind,id))return;
  if(action==='edit'){openEditor(kind,id);return;}
  if(!sameActive(state.active,{kind,id})){
   await activateProfile(kind,id,{owner:view.model,session:view.session,snapshot:state});
   if(!release()||!release.sameView()||!ownPublicListingProfile(view,kind,id))return;
   adoptAcknowledgedActiveProfile(kind,id);markDiscoveryStale();
  }
  if(!release()||!release.sameView()||!ownPublicListingProfile(view,kind,id))return;
  if(action==='messages'){await openMessagesList();return;}
 });
}
async function loadPublicListingConnection(view){
 if(!currentListingConnectionView(view)||!view.model||view.model.verificationRequired||view.context?.unavailableReason==='own_listing'||typeof view.model.getListingConnection!=='function')return;
 if(listingConnectionRequest?.view===view)return listingConnectionRequest.promise;
 if(view.connectionChecked&&!view.connectionError)return;
 const controller=typeof AbortController==='function'?new AbortController():null,request={view,controller,promise:null};listingConnectionRequest=request;
 request.promise=(async()=>{
 try{
  const connection=await view.model.getListingConnection(view.detail.kind,view.detail.key,controller?{signal:controller.signal}:{});
  if(listingConnectionRequest!==request||!currentListingConnectionView(view)||controller?.signal.aborted)return;
  view.connection=connection?.connected===true?connection:null;view.connectionChecked=true;view.connectionError=false;
  patchPublicListingConnectionContext(view);
  const author=document.getElementById('public-listing-author');
  if(author){const item={...view.detail.listing,publicListingKey:view.detail.key,ownerFirstName:view.detail.ownerFirstName||view.detail.listing?.ownerFirstName,ownerAccountType:view.detail.ownerAccountType||view.detail.listing?.ownerAccountType};author.outerHTML=publicAuthorMarkup(item,{id:'public-listing-author',kind:view.detail.kind,clickable:true,contactAvailable:!!view.connection});}
  if(view.connection){
   const dock=document.querySelector('.public-listing-decision-dock'),markup=listingDecisionMarkup(view.context,{kind:view.detail.kind,connection:view.connection,returnPage:listingReturnPage()});
   if(dock)dock.outerHTML=markup;
   else if(markup)document.querySelector('.public-listing-page>.landing-footer')?.insertAdjacentHTML('beforebegin',markup);
   patchPublicIncomingInterest(view);
 decoratePublicMatchSeen(view);
  }
 }catch(error){
  if(listingConnectionRequest!==request||!currentListingConnectionView(view)||controller?.signal.aborted||error.code==='API_READ_CANCELLED')return;
  if(error.status===401)await expireSession(error.message);
  else{view.connection=null;view.connectionError=true;}
  // Optional contact availability must not block viewing or judging the ad.
 }finally{if(listingConnectionRequest===request)listingConnectionRequest=null;}
 })();return request.promise;
}
async function openPublicListingContact(){
 return openOwnerInfo(document.getElementById('public-listing-author')?.querySelector('[data-action="public-listing-contact-info"]'));
}
async function openPublicListingChat(id){
 const view=publicListingView,originModal=document.querySelector('.modal');
 if(busy||!currentListingConnectionView(view)||!ensureWorkspaceSession()||!id||!publicListingConnectionForMatch(view,id)&&id!==view.context?.matchId)return;
 if(!view.connection?.connected)await loadPublicListingConnection(view);
 if(!currentListingConnectionView(view)||document.querySelector('.modal')!==originModal)return;
 const connection=publicListingConnectionForMatch(view,id);if(!connection)return;
 const kind=view.detail.kind==='property'?'search':'property',profile=kind==='property'?connection.property:connection.searchRequest;
 await run(async release=>{
  // Contact lookup remains account-wide, but entering the inbox explicitly
  // selects this conversation's existing owned profile first.
  const latest=await view.model.getState({includeLedger:false,includeDecisions:false});
  if(!currentListingConnectionView(view)||document.querySelector('.modal')!==originModal)return;
  observeActiveProfile(latest,view.model,view.session);
  const own=(kind==='property'?latest.properties:latest.searches)?.find(item=>item.id===profile?.id&&item.ownerId===latest.user?.id&&!item.archived);
  if(!own)throw new Error('A beszélgetéshez tartozó saját profil már nem választható ki.');
  state=latest;workspaceCacheModel=view.model;workspaceCacheSession=view.session;
  if(!sameActive(latest.active,{kind,id:own.id})){
   await activateProfile(kind,own.id,{owner:view.model,session:view.session,snapshot:latest});if(!currentListingConnectionView(view)||document.querySelector('.modal')!==originModal)return;
   adoptAcknowledgedActiveProfile(kind,own.id);
   retireActiveConversations();markDiscoveryStale();
  }
  if(!release()||!currentListingConnectionView(view)||document.querySelector('.modal')!==originModal)return;
  closeModal();await openConversation(id);
 });
}
async function publicListingPage({refresh=false}={}){
 const parsed=parsePublicListingRoute(routeLocation.hash);if(!parsed)return false;
 const route=routeLocation.hash,owner=model,session=onboardingSessionKey(),signedIn=hasVerifiedSession();
 if(!refresh&&publicListingRequest?.route===route&&publicListingRequest.owner===owner&&publicListingRequest.session===session)return publicListingRequest.promise;
 if(!refresh&&publicListingRoute===route&&publicListingView?.model===owner&&publicListingView?.session===session&&currentPublicListing&&document.getElementById('public-listing'))return true;
 const previous=publicListingView;
 cancelPublicListingRequest();currentPublicListing=null;
 const controller=typeof AbortController==='function'?new AbortController():null;
 const request={route,controller,owner,session,promise:null};publicListingRequest=request;
 document.title='Hirdetés · lakáspiac.com';document.getElementById('app').innerHTML=publicListingLoading(listingHeaderNavigation());
 const current=()=>publicListingRequest===request&&routeLocation.hash===route&&model===owner&&onboardingSessionKey()===session;
 request.promise=(async()=>{try{
  const options=controller?{signal:controller.signal}:{};
  const results=await Promise.allSettled([fetchPublicListing(parsed.kind,parsed.key,options),signedIn?getListingContext(parsed.kind,parsed.key,options):null,signedIn?owner.getState({...options,includeLedger:false,includeDecisions:false}):null]);
  if(!current())return false;
  if(results[0].status==='rejected')throw results[0].reason;
  const detail=results[0].value;let context=results[1].status==='fulfilled'?results[1].value:null;
  const activeChanged=context?.unavailableReason!=='own_listing'&&!!context?.active&&results[2].status==='fulfilled'&&!sameActive(context.active,results[2].value?.active);if(activeChanged)context=null;
  if(results[2].status==='fulfilled'&&results[2].value){observeActiveProfile(results[2].value,owner,session);state=results[2].value;workspaceCacheModel=owner;workspaceCacheSession=session;}
  if(context?.active&&results[2].status==='fulfilled'){const own=(context.active.kind==='property'?state?.properties:state?.searches)?.find(item=>item.id===context.active.id&&!item.archived);if(own)context={...context,active:{...context.active,publicListingKey:own.publicListingKey}};}
  const unauthorized=results.slice(1).find(result=>result.status==='rejected'&&result.reason?.status===401);if(unauthorized){await expireSession(unauthorized.reason.message);return false;}
  currentPublicListing=detail;publicListingRoute=route;
  const contextError=signedIn&&(activeChanged||results[1].status==='rejected'||results[2].status==='rejected'),connection=!contextError&&context?.existingConnection?.connected===true?context.existingConnection:null;
  // The authenticated context can name a different owned profile's existing
  // relationship. In that case the viewed listing's optional lookup would be
  // both redundant and, for the inverse exclusion, the wrong pair to ask for.
  publicListingView={route,detail,context,map:null,connection,connectionChecked:!!connection,model:owner,session,contextError,includeApproximate:previous?.route===route&&previous?.session===session&&previous?.context?.active?.id===context?.active?.id&&previous?.context?.active?.kind===context?.active?.kind&&previous.includeApproximate===true};
  publicPageMetadata({title:`${detail.title||detail.listing?.title||'Hirdetés'} · lakáspiac.com`,description:String(detail.listing?.description||[detail.listing?.type,detail.listing?.location,detail.kind==='search'?'Otthont keres':'Eladó ingatlan'].filter(Boolean).join(' · ')).replace(/\s+/g,' ').slice(0,170),path:listingHref(detail.kind,detail.sourceKey||detail.key)});
  drawPublicListing();void loadPublicListingConnection(publicListingView);return true;
 }catch(error){if(!current()||error.code==='API_READ_CANCELLED'||controller?.signal?.aborted)return false;document.getElementById('app').innerHTML=publicListingError(error.status===404,listingHeaderNavigation());return false;}
 finally{if(publicListingRequest===request)publicListingRequest=null;}})();return request.promise;
}
function ownedProfileTitleMarkup(kind,item){
 const title=esc(item?.title||'Aktív profil'),href=listingHref(kind,item?.publicListingKey);
 return href?`<a class="own-profile-link" href="${esc(href)}" data-action="own-profile" data-kind="${esc(kind)}" data-id="${esc(item.id)}">${title}</a>`:title;
}
function openOwnedProfile(kind,id){
 if(busy||!ensureWorkspaceSession()||!['property','search'].includes(kind))return;
 const snapshot=isPublicLanding()?landingSessionState():state,item=(kind==='property'?snapshot?.properties:snapshot?.searches)?.find(entity=>entity.id===id&&!entity.archived),href=item?listingHref(kind,item.publicListingKey):'';
 if(!href){toast('A profil részletei most nem érhetők el. Frissítsd az oldalt.',true);return;}
 closeModal(true);if(!pushListingNavigation(kind,item.publicListingKey,{otthonraOwnProfile:true}))return;void render({reuse:true});window.scrollTo?.({top:0,behavior:'instant'});
}
function openListingDetails(item,returnPage=page){
 const href=listingHref(item?.kind,item?.publicListingKey);if(!href){toast('A hirdetés részletei most nem érhetők el. Frissítsd az ajánlatokat.',true);return;}
 closeModal(true);if(!pushListingNavigation(item.kind,item.publicListingKey))return;render({reuse:true});window.scrollTo?.({top:0,behavior:'instant'});
}
async function backFromListing(){
 if(listingReturnNavigation())history.back();
}
async function openListingMap(kind,key){
 if(!listingHref(kind,key))return;
 const route=routeLocation.hash,owner=model,session=onboardingSessionKey(),originModal=document.querySelector('.modal');
 try{
  let descriptor=publicListingView?.route===route&&publicListingView.detail.kind===kind&&publicListingView.detail.key===key?publicListingView.map:null;
  if(!descriptor){
   let lookup=listingMapLookup;
   if(!lookup||lookup.route!==route||lookup.owner!==owner||lookup.session!==session||lookup.kind!==kind||lookup.key!==key){
    lookup?.controller.abort();lookup={route,owner,session,kind,key,controller:new AbortController(),promise:null};listingMapLookup=lookup;
    lookup.promise=getListingMap(kind,key,{signal:lookup.controller.signal}).finally(()=>{if(listingMapLookup===lookup)listingMapLookup=null;});
   }
   descriptor=await lookup.promise;
  }
  if(routeLocation.hash!==route||model!==owner||onboardingSessionKey()!==session||document.querySelector('.modal')!==originModal)return;
  if(!descriptor?.available){toast('Ehhez a hirdetéshez most nem érhető el térképes helyszín.',true);return;}
  if(descriptor.externalUrl){window.location.assign(descriptor.externalUrl);return;}
  const target=`#map-view/${kind}/${key}`;listingMapHandoff={route:target,owner,session,descriptor};
  history.pushState({otthonraMapReturn:route},'',target);await render();
 }catch(error){if(error.code!=='API_READ_CANCELLED'&&error.name!=='AbortError'&&routeLocation.hash===route&&model===owner&&onboardingSessionKey()===session&&document.querySelector('.modal')===originModal)toast(error.message||'A térkép most nem tölthető be.',true);}
}
async function listingMapPage(){
 if(!isMapView())return false;
 if(listingMapRequest?.route===routeLocation.hash&&listingMapRequest.owner===model&&listingMapRequest.session===onboardingSessionKey())return listingMapRequest.promise;
 if(listingMapRenderedRoute===routeLocation.hash&&document.getElementById('listing-location-map'))return true;
 const route=routeLocation.hash,handoff=listingMapHandoff?.route===route&&listingMapHandoff.owner===model&&listingMapHandoff.session===onboardingSessionKey()?listingMapHandoff.descriptor:null;listingMapHandoff=null;
 cancelListingMap();const parsed=parsePublicListingRoute(route.replace('#map-view/','#listing/')),controller=new AbortController(),request={route,owner:model,session:onboardingSessionKey(),controller,promise:null};listingMapRequest=request;
 document.title='Helyszínek a térképen · lakáspiac.com';document.getElementById('app').innerHTML='<main class="auth-main">'+siteBrandMarkup()+'<p role="status">Térkép betöltése…</p></main>';
 const current=()=>listingMapRequest===request&&routeLocation.hash===route&&model===request.owner&&onboardingSessionKey()===request.session;
 request.promise=(async()=>{try{
  const descriptor=handoff||await getListingMap(parsed.kind,parsed.key,{signal:controller.signal});if(!current())return false;
  const names=descriptor.locationIds.map(getLocation).filter(Boolean);
  document.getElementById('app').innerHTML=`<main class="listing-location-page"><header><h1>Helyszínek a térképen</h1><button type="button" class="btn btn-outline" data-action="listing-map-back">${icon('arrow')}Vissza</button></header>${descriptor.available?descriptor.externalUrl?`<a class="btn btn-dark" href="${esc(descriptor.externalUrl)}">Megnyitás a Google Térképen</a>`:`<div class="listing-location-layout"><aside><ul>${names.map(place=>`<li>${esc(place.label)}</li>`).join('')}</ul></aside><div id="listing-location-map" class="location-map-container" aria-label="A hirdetéshez tartozó helyszínek"></div></div>`:'<p>Ehhez a hirdetéshez most nem érhető el térképes helyszín.</p>'}</main>`;
  const container=document.getElementById('listing-location-map');if(!container)return true;
  const {createLocationMap}=await import('./location-map.js');if(!current()||document.getElementById(container.id)!==container)return false;
  listingMapController=createLocationMap(container,{selectedIds:descriptor.locationIds,getLocation,readOnly:true});listingMapRenderedRoute=route;return true;
 }catch(error){if(current()&&!controller.signal.aborted)document.getElementById('app').innerHTML='<main class="auth-main"><h1>A térkép most nem tölthető be.</h1><button class="btn btn-outline" data-action="listing-map-retry">Újrapróbálom</button><button class="btn btn-outline" data-action="listing-map-back">Vissza</button></main>';return false;}finally{if(listingMapRequest===request)listingMapRequest=null;}})();return request.promise;
}
async function resolvePublicDecisionMatch(result,scope,view){
 const id=result.matchId||result.match?.id;if(!id)return null;
 const known=result.match||matches.find(item=>item.id===id);if(known)return known;
 // Older API receipts still resolve one authorized listing connection, never
 // all account conversations and their message histories.
 view.connectionChecked=false;await loadPublicListingConnection(view);
 if(!currentDecisionScope(scope)||!currentListingConnectionView(view)||view.connection?.matchId!==id)return null;
 const connection=view.connection;return {id,partner:connection.contact,property:connection.property,search:connection.searchRequest,counterpartKind:view.detail.kind,messages:[],messagesIncluded:false,unread:connection.unread||0,...(Object.hasOwn(connection,'seenAt')?{seenAt:connection.seenAt}:{})};
}
function patchPublicDecision(view,context,result,liked,match){
 if(!currentListingConnectionView(view))return;
 const choice=Object.hasOwn(result,'myDecision')?result.myDecision:liked?'liked':'passed',decisionId=result.myDecisionId||result.decisionId||null,decidedAt=result.myDecisionAt||result.decidedAt||context.myDecisionAt,unavailableReason=choice===null&&context.unavailableReason==='already_passed'?null:context.unavailableReason;
 view.context={...context,unavailableReason,myDecision:choice,myDecisionId:choice?decisionId:null,myDecisionAt:choice?decidedAt:null,item:{...context.item,myDecision:choice,myDecisionId:choice?decisionId:null,myDecisionAt:choice?decidedAt:null},canDecide:context.available!==false&&context.compatible===true&&!choice&&!unavailableReason&&!result.matchId&&!match&&!context.existingConnection?.connected,credits:state.credits,matchId:result.matchId||match?.id||null};
 if(match?.partner){view.connection={connected:true,matchId:match.id,contact:match.partner,property:match.property,searchRequest:match.search,unread:match.unread||0,...(Object.hasOwn(match,'seenAt')?{seenAt:match.seenAt}:{})};view.connectionChecked=true;view.connectionError=false;}
 patchPublicListingConnectionContext(view);
 const dock=document.querySelector('.public-listing-decision-dock');if(dock)dock.outerHTML=listingDecisionMarkup(view.context,{kind:view.detail.kind,connection:view.connection,returnPage:listingReturnPage()});
 const author=document.getElementById('public-listing-author');if(author&&view.connection?.connected)author.outerHTML=publicAuthorMarkup({...view.detail.listing,publicListingKey:view.detail.key,ownerFirstName:view.detail.ownerFirstName||view.detail.listing?.ownerFirstName,ownerAccountType:view.detail.ownerAccountType||view.detail.listing?.ownerAccountType},{id:'public-listing-author',kind:view.detail.kind,clickable:true,contactAvailable:true});
 patchPublicIncomingInterest(view);
 decoratePublicMatchSeen(view);
}
function publicDecisionChoiceCurrent(choice=publicDecisionChoice){
 return !!choice&&choice===publicDecisionChoice&&choice.model===model&&choice.session===onboardingSessionKey()&&choice.userId===state?.user?.id&&choice.route===routeLocation.hash&&document.querySelector('.modal')===choice.modal&&sameActive(choice.processing?choice.selected:choice.active,state?.active);
}
function publicDecisionChoiceMarkup(choice){
 const searching=choice.active.kind==='search',question=searching?'Egy másik keresésedhez jobban illik ez az ingatlan. Melyik keresésedről szeretnéd, hogy értesüljön a másik fél?':'Egy másik ingatlanod jobban illik ehhez a kereséshez. Melyik ingatlanodról szeretnéd, hogy értesüljön a másik fél?';
 return `<h2 id="public-listing-better-profile-title">${question}</h2><div class="modal-actions">${[choice.current,choice.better].map((row,index)=>{const title=String(row.profile.title||'Saját profil'),short=title.length>90?title.slice(0,87)+'…':title;return `<button type="button" class="btn ${index?'btn-dark':'btn-outline'}" data-action="public-listing-interest-profile" data-kind="${esc(row.profile.kind)}" data-id="${esc(row.profile.id)}" data-current="${index===0}" title="${esc(title)}"><strong>${index?esc(short):'A jelenlegi'}</strong> <span class="better-profile-score ${matchScoreClass(row.score)}">${matchScoreMarkup(row.score)}</span></button>`;}).join('')}</div>`;
}
async function offerBetterPublicDecisionProfile(view,context,scope,originModal){
 const kind=context.active?.kind,owned=(kind==='property'?state?.properties:state?.searches)||[];
 if(context.compatibilityScore>=100||owned.filter(profile=>!profile.archived).length<=1)return false;
 const check={controller:new AbortController(),view,scope,viewVersion:notificationViewVersion};publicDecisionCheck=check;
 const current=()=>publicDecisionCheck===check&&!check.controller.signal.aborted&&check.viewVersion===notificationViewVersion&&currentListingConnectionView(view)&&currentDecisionScope(scope,{criteria:true,view:true})&&document.querySelector('.modal')===originModal;
 try{
  const summary=await getListingEntry(view.detail.kind,view.detail.key,{forDecision:true,signal:check.controller.signal});if(!current())return true;
  if(summary?.connection?.connected||summary?.unavailableReason||!sameActive(summary?.active?.profile,context.active)){
   await publicListingPage({refresh:true});return true;
  }
  const active=summary.active,better=(summary.alternatives||[]).filter(row=>row.compatible&&!row.alreadyConnected&&row.profile?.kind===kind&&row.profile.id!==active.profile.id&&row.score>active.score&&owned.some(profile=>profile.id===row.profile.id&&!profile.archived)).sort((a,b)=>b.score-a.score||String(a.profile.id).localeCompare(String(b.profile.id)))[0];
  if(!better)return false;
  const choice={view,model:view.model,session:view.session,userId:scope.userId,route:view.route,active:{...context.active},current:active,better,modal:null,processing:false,selected:null};
  openModal(publicDecisionChoiceMarkup(choice));choice.modal=document.querySelector('.modal');publicDecisionChoice=choice;
  choice.modal?.classList.add('public-listing-better-profile-dialog');choice.modal?.setAttribute('aria-labelledby','public-listing-better-profile-title');
  const cleanup=modalCleanup;modalCleanup=()=>{cleanup?.();if(publicDecisionChoice===choice)publicDecisionChoice=null;if(currentListingConnectionView(view)&&view.context?.canDecide&&!view.context.myDecision)document.querySelectorAll('[data-action="public-listing-decision"]').forEach(button=>button.disabled=false);};
  return true;
 }catch(error){if(!current()||check.controller.signal.aborted||error.code==='API_READ_CANCELLED')return true;throw error;}
 finally{if(publicDecisionCheck===check)publicDecisionCheck=null;}
}
async function confirmPublicDecisionProfile(kind,id){
 const choice=publicDecisionChoice;if(busy||!ensureWorkspaceSession()||!publicDecisionChoiceCurrent(choice)||choice.processing)return;
 const row=[choice.current,choice.better].find(option=>option.profile.kind===kind&&option.profile.id===id);if(!row)return;
 choice.processing=true;choice.selected={kind,id};choice.modal.querySelectorAll('button').forEach(button=>button.disabled=true);
 if(sameActive(choice.active,choice.selected)){
  const view=choice.view;closeModal(true);await decidePublicListing(true,{confirmed:{view,active:choice.selected}});return;
 }
 // Activation is an explicit choice. Do not send until this exact listing's
 // context has been reloaded for the acknowledged owned profile.
 await run(async release=>{
  try{
   await activateProfile(kind,id,{owner:choice.model,session:choice.session,profile:row.profile});
   if(model!==choice.model||onboardingSessionKey()!==choice.session||state?.user?.id!==choice.userId||routeLocation.hash!==choice.route||document.querySelector('.modal')!==choice.modal||publicDecisionChoice!==choice)return;
   adoptAcknowledgedActiveProfile(kind,id);resetRecommendations();markDiscoveryStale();incoming=[];incomingPage=null;outgoing=[];outgoingPage=null;retireActiveConversations();
   await publicListingPage({refresh:true});
   if(!publicDecisionChoiceCurrent(choice))return;
   const view=publicListingView;if(view.contextError||!sameActive(view.context?.active,choice.selected))throw new Error('Az új profil adatai most nem tölthetők be. Próbáld újra.');
   closeModal(true);if(!release())return;await decidePublicListing(true,{confirmed:{view,active:choice.selected}});
  }catch(error){if(publicDecisionChoice===choice&&document.querySelector('.modal')===choice.modal){choice.processing=false;choice.active={...state.active};choice.selected=null;closeModal(true);}throw error;}
 });
}
const decisionChangeRequests=new Map();
function decisionChangeRequestId(item,action,{create=true}={}){
 const key=JSON.stringify([onboardingSessionKey(),state?.user?.id,state?.active?.kind,state?.active?.id,item.myDecisionId,action]);
 if(!create&&!decisionChangeRequests.has(key))return null;
 if(!decisionChangeRequests.has(key)){const id=globalThis.crypto?.randomUUID?.()||'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const n=Math.floor(Math.random()*16);return(c==='x'?n:(n&3|8)).toString(16);});decisionChangeRequests.set(key,id);while(decisionChangeRequests.size>100)decisionChangeRequests.delete(decisionChangeRequests.keys().next().value);}
 return decisionChangeRequests.get(key);
}
async function skipRejectedRecommendation(){
 if(busy||isPublicListing()||!ensureWorkspaceSession())return;
 if(!discoveryReady||page!=='discover'||feed[0]?.myDecision!=='passed')return;
 const item=feed[0],scope=captureDecisionScope(item),presentation=++discoveryDecisionSequence,motion=startDiscoveryExit(false);
 if(motion)await motion.finished;
 if(!currentDecisionScope(scope,{criteria:true,view:true})||presentation!==discoveryDecisionSequence||feed[0]!==item)return;
 if(discoveryMotion===motion)cancelDiscoveryMotion();
 consumeDiscoveryPair(item);imageIndex=0;await repaintCachedDiscovery({animate:true});
}
async function reconcileDecisionChangeReplay(scope,item,view,context,result){
 if(typeof scope.model.getListingContext!=='function')throw new Error('Frissítsd az adatlapot a kérelem aktuális állapotához.');
 const key=item.publicListingKey||view?.detail?.key;if(!key)throw new Error('Frissítsd az adatlapot a kérelem aktuális állapotához.');
 const latest=await scope.model.getListingContext(item.kind,key);
 if(!currentDecisionScope(scope,{criteria:true,view:true})||view&&(!currentListingConnectionView(view)||view.context!==context))return;
 if(!latest||!sameActive(latest.active,scope.active)||decisionPairKey(latest.item)!==decisionPairKey(item)){workspaceNeedsRefresh=true;throw new Error('A profil vagy a hirdetés időközben megváltozott. Frissítsd az oldalt.');}
 const choice=Object.hasOwn(latest,'myDecision')?latest.myDecision:latest.item.myDecision??null;
 const fresh={...latest.item,myDecision:choice,myDecisionId:latest.myDecisionId??latest.item.myDecisionId??null,myDecisionAt:latest.myDecisionAt??latest.item.myDecisionAt??null};
 const blocked=latest.matchId||latest.existingConnection?.connected||['already_connected','own_listing','agent_pair_forbidden'].includes(latest.unavailableReason);
 const consumed=choice==='liked'||blocked||latest.compatible!==true||Number(latest.compatibilityScore??fresh.score??0)<20;
 if(consumed)consumeDiscoveryPair(item);
 else{feed=feed.map(row=>decisionPairKey(row)===decisionPairKey(item)?fresh:row);if(recommendationPage)recommendationPage={...recommendationPage,items:feed};}
 if(view){
  const receipt={...result,myDecision:choice,myDecisionId:fresh.myDecisionId,decisionId:fresh.myDecisionId,myDecisionAt:fresh.myDecisionAt,decidedAt:fresh.myDecisionAt,matchId:latest.matchId??null};
  view.connection=latest.existingConnection?.connected?latest.existingConnection:null;
  patchPublicDecision(view,{...latest,item:fresh},receipt,choice==='liked',null);
 }else if(consumed)await repaintCachedDiscovery({animate:true});
 else drawWorkspace();
}
async function changeRequestDecision(kind,id,action,{gesture=null,expectedSourceId=null}={}){
 if(busy||!ensureWorkspaceSession()||!['resend','accept','release','reconsider'].includes(action)||typeof model?.changeDecision!=='function')return;
 const view=isPublicListing()?publicListingView:null,context=view?.context,item=view?{...context?.item,...(context?.myDecisionId?{myDecisionId:context.myDecisionId,myDecision:context.myDecision,myDecisionAt:context.myDecisionAt}:{})}:feed[0];
 if(activeEntity()?.paused||view?.detail?.listing?.paused||item?.paused||incomingIsInactive(item)||!item||item.kind!==kind||item.id!==id||!item.myDecisionId||expectedSourceId&&expectedSourceId!==item.myDecisionId||view&&!currentListingConnectionView(view)||!view&&(page!=='discover'||!discoveryReady)||gesture&&!discoveryGestureCurrent(gesture))return;
 const existingRequestId=decisionChangeRequestId(item,action,{create:false}),cost=action==='release'?0:currentLikeCost();if(!existingRequestId&&cost>Number(state.credits)){resetDiscoveryDrag();openCreditsNeeded({cost,credits:state.credits});return;}
 const scope={...captureDecisionScope(item),decisionLiked:action==='release'?undefined:true},requestId=existingRequestId||decisionChangeRequestId(item,action),originModal=document.querySelector('.modal'),presentation=++discoveryDecisionSequence;
 let motion=null;
 try{await run(async release=>{
  if(!view&&['accept','reconsider'].includes(action))motion=startDiscoveryExit(true);
  let result;
  try{result=await scope.model.changeDecision(item,action,{requestId});}
  catch(error){if(error.code==='LISTING_PAUSED'&&release()&&currentDecisionScope(scope,{view:true})){if(view)await publicListingPage({refresh:true});else await render({preserve:true});toast(error.message,true);return;}if(error.status===402&&release()&&currentDecisionScope(scope,{view:true})){openCreditsNeeded({cost,credits:state.credits});return;}throw error;}
  if(motion)await motion.finished;
  if(!result||!release()||!applyDecisionReceipt(result,scope))return;
  if(result.recorded===false){await reconcileDecisionChangeReplay(scope,item,view,context,result);return;}
  const myDecision=Object.hasOwn(result,'myDecision')?result.myDecision:action==='release'?null:'liked';
  const patched={...item,myDecision,myDecisionId:myDecision===null?null:result.myDecisionId||result.decisionId||null,myDecisionAt:myDecision===null?null:result.myDecisionAt||result.decidedAt||null};
  if(!currentDecisionScope(scope,{criteria:true,view:true})||view&&view.context!==context)return;
  if(action==='release'){
   feed=feed.map(row=>decisionPairKey(row)===decisionPairKey(item)?patched:row);if(recommendationPage)recommendationPage={...recommendationPage,items:feed};
   if(view)patchPublicDecision(view,context,{...result,myDecision:null,myDecisionId:null},false,null);
   else drawWorkspace();
   return;
  }
  consumeDiscoveryPair(item);imageIndex=0;const match=await resolveDecisionMatch(result,scope);
  if(!currentDecisionScope(scope,{view:true})||presentation!==discoveryDecisionSequence)return;
  if(view){
   const next={...context,...patched,active:context.active,item:patched};
   if(listingReturnPage()==='discover'&&document.querySelector('.modal')===originModal){cancelPublicListingRequest();publicListingView=null;history.replaceState(null,'','/'+(location.search||'')+'#discover');page='discover';tab='recommended';await repaintCachedDiscovery({animate:true});if(match)celebrate(match);else showDiscoveryInterestFeedback(item);}
   else{patchPublicDecision(view,next,result,true,match);if(match&&document.querySelector('.modal')===originModal)celebrate({...match,counterpartKind:view.detail.kind},{publicListing:true});}
  }else{
   cancelWorkspaceRead();workspaceLoading=false;workspaceError='';if(originModal&&document.querySelector('.modal')===originModal)closeModal(true);
   await repaintCachedDiscovery({animate:true});if(!currentDecisionScope(scope,{view:true}))return;if(match)celebrate(match);else showDiscoveryInterestFeedback(item);
  }
 });}finally{if(motion&&discoveryMotion===motion)cancelDiscoveryMotion();if(gesture){gesture.card.style.transform='';gesture.card.style.opacity='';}}
}
async function decidePublicListing(liked,{confirmed=null}={}){
 const view=publicListingView,context=view?.context;
 if(busy||activeEntity()?.paused||view?.detail?.listing?.paused||!ensureWorkspaceSession()||!model||view?.route!==routeLocation.hash||view.model!==model||view.session!==onboardingSessionKey()||view.contextError||!context?.canDecide||context.myDecision||context.matchId||!sameActive(context.active,state?.active))return;
 const scope={...captureDecisionScope(context.item),decisionLiked:liked},origin=routeLocation.hash,returnPage=listingReturnPage(),originModal=document.querySelector('.modal'),originVersion=notificationViewVersion;
 if(confirmed&&(confirmed.view!==view||!sameActive(confirmed.active,context.active)||!currentDecisionScope(scope,{view:true})))return;
 await run(async release=>{
  document.querySelectorAll('[data-action="public-listing-decision"]').forEach(button=>button.disabled=true);
  try{
   if(liked&&!confirmed&&await offerBetterPublicDecisionProfile(view,context,scope,originModal))return;
   if(!currentListingConnectionView(view)||!currentDecisionScope(scope,{criteria:true,view:true})||document.querySelector('.modal')!==originModal||notificationViewVersion!==originVersion)return;
   if(liked&&context.credits<context.likeCost){document.querySelectorAll('[data-action="public-listing-decision"]').forEach(button=>button.disabled=false);openCreditsNeeded({cost:context.likeCost,credits:context.credits});return;}
   const result=await submitInterestDecision(context.item,liked,{listingKey:view.detail.key,resolveMatch:false},release,context.likeCost);
   if(!result){if(currentListingConnectionView(view))document.querySelectorAll('[data-action="public-listing-decision"]').forEach(button=>button.disabled=false);return;}
   if(!release())return;const match=await resolvePublicDecisionMatch(result,scope,view);if(!applyDecisionReceipt({...result,...(match?{match}:{})},scope))return;imageIndex=0;consumeDiscoveryPair(context.item);
   const prompt=normalizeFeedbackPrompt(result.feedbackPrompt);
   if(!currentDecisionScope(scope,{view:true}))return;
   if(returnPage==='discover'&&document.querySelector('.modal')===originModal){
    cancelPublicListingRequest();publicListingView=null;history.replaceState(null,'','/'+(location.search||'')+'#discover');page='discover';tab='recommended';if(prompt)acceptFeedbackPrompt(prompt);await repaintCachedDiscovery({animate:true});
    if(!feedbackPrompt&&!deferredFeedbackPrompt&&match)celebrate(match);
   }else{
    // A replay can describe an older opposite decision; only that rare case
    // needs a fresh pair context instead of guessing its saved choice.
    if(result.recorded===false&&typeof scope.model.getListingContext==='function'){
     const latest=await scope.model.getListingContext(view.detail.kind,view.detail.key);if(!currentListingConnectionView(view))return;view.context=latest;
     patchPublicDecision(view,latest,result,latest.myDecision==='liked',match);
    }else patchPublicDecision(view,context,result,liked,match);
    if(document.querySelector('.modal')===originModal){if(prompt){deferredFeedbackPrompt=null;feedbackPrompt=prompt;openFeedbackPrompt();}else if(match)celebrate({...match,counterpartKind:view.detail.kind},{publicListing:true});}
   }
   if(liked&&!match&&routeLocation.hash===(returnPage==='discover'?'#discover':origin)){if(returnPage==='discover'&&!feedbackPrompt&&!deferredFeedbackPrompt)showDiscoveryInterestFeedback(context.item);else if(returnPage!=='discover')toast(INTEREST_SENT_MESSAGE);}
  }catch(error){if(error.code==='LISTING_PAUSED'&&release()&&currentListingConnectionView(view)){await publicListingPage({refresh:true});toast(error.message,true);return;}throw error;}finally{if(currentListingConnectionView(view)&&view.context?.canDecide&&!view.context.myDecision)document.querySelectorAll('[data-action="public-listing-decision"]').forEach(button=>button.disabled=false);}
 });
}
function currentListingProfileView(view=publicListingView){
 return !!view&&view===publicListingView&&view.route===routeLocation.hash&&view.model===model&&view.session===onboardingSessionKey()&&!view.contextError&&!!state?.user?.id&&!['own_listing','agent_pair_forbidden'].includes(view.context?.unavailableReason);
}
function currentListingProfilePicker(picker=listingProfilePicker){
 return !!picker&&picker===listingProfilePicker&&currentListingProfileView(picker.view)&&document.querySelector('.modal')===picker.modal;
}
function paintListingProfilePicker(picker){
 if(!currentListingProfilePicker(picker))return;
 const previous=picker.modal.querySelector?.('[data-listing-profile-query]'),focused=previous&&document.activeElement===previous,selection=focused?[previous.selectionStart,previous.selectionEnd]:null;
 picker.modal.innerHTML=`<button class="modal-close" data-action="close" aria-label="Bezárás">${icon('close')}</button>${listingProfileOptionsMarkup(picker.page,{loading:picker.loading,error:picker.error,switchingId:picker.switchingId,q:picker.queryText})}`;
 const input=picker.modal.querySelector?.('[data-listing-profile-query]');input?.addEventListener('input',()=>searchListingProfiles(picker,input.value));
 if(focused&&input){input.focus({preventScroll:true});if(selection?.every(value=>typeof value==='number'))input.setSelectionRange?.(...selection);}
}
function searchListingProfiles(picker,value){
 if(!currentListingProfilePicker(picker)||picker.switchingId)return;
 picker.queryText=String(value||'').slice(0,120);const query=picker.queryText.trim();if(query===picker.query)return;
 picker.query=query;clearTimeout(picker.queryTimer);picker.requestController?.abort();picker.requestVersion++;picker.loading=true;picker.error='';
 picker.page={...picker.page,items:[],total:0,offset:0,hasMore:false};paintListingProfilePicker(picker);
 picker.queryTimer=setTimeout(()=>{if(!currentListingProfilePicker(picker))return;picker.loading=false;void loadListingProfiles(picker,false);},180);
}
async function openListingProfiles(){
 if(busy||feedbackPrompt||!ensureWorkspaceSession()||!currentListingProfileView())return;
 const view=publicListingView,kind=view.detail.kind==='property'?'search':'property';
 openModal(listingProfileOptionsMarkup({kind,items:[],total:0,offset:0,limit:50,hasMore:false},{loading:true}),true);
 const picker={view,modal:document.querySelector('.modal'),controller:new AbortController(),requestController:null,requestVersion:0,query:'',queryText:'',queryTimer:null,page:{kind,items:[],total:0,offset:0,limit:50,hasMore:false},loading:false,error:'',switchingId:null};
 picker.modal?.classList?.add('profile-picker-dialog');listingProfilePicker=picker;
 const cleanup=modalCleanup;modalCleanup=()=>{cleanup?.();clearTimeout(picker.queryTimer);picker.controller.abort();picker.requestController?.abort();if(listingProfilePicker===picker)listingProfilePicker=null;};
 await loadListingProfiles(picker,false);
}
async function loadListingProfiles(picker=listingProfilePicker,more=false){
 if(!currentListingProfilePicker(picker)||picker.loading||picker.switchingId)return;
 clearTimeout(picker.queryTimer);picker.requestController?.abort();
 const offset=more?picker.page.offset+picker.page.limit:0,query=picker.query,version=++picker.requestVersion,controller=new AbortController();picker.requestController=controller;
 picker.loading=true;picker.error='';paintListingProfilePicker(picker);
 try{
  const next=await getListingProfiles(picker.view.detail.kind,picker.view.detail.key,{offset,limit:50,q:query,signal:controller.signal});
  if(!currentListingProfilePicker(picker)||picker.requestVersion!==version||picker.query!==query||controller.signal.aborted)return;
  const previous=more?picker.page.items:[],seen=new Set(previous.map(row=>row.profile.id));
  picker.page={...next,items:[...previous,...next.items.filter(row=>!seen.has(row.profile.id))]};
 }catch(error){
  if(!currentListingProfilePicker(picker)||picker.requestVersion!==version||error.code==='API_READ_CANCELLED'||controller.signal.aborted||picker.controller.signal.aborted)return;
  if(error.status===401){await expireSession(error.message);return;}
  picker.error=error.message||'A profilokat most nem sikerült betölteni.';
 }finally{if(picker.requestVersion===version){picker.loading=false;paintListingProfilePicker(picker);}}
}
async function selectListingProfile(kind,id){
 const picker=listingProfilePicker;if(busy||!currentListingProfilePicker(picker)||picker.switchingId)return;
 const row=picker.page.items.find(row=>row.profile.kind===kind&&row.profile.id===id);if(!row)return;
 picker.switchingId=id;paintListingProfilePicker(picker);
 await run(async release=>{
  try{
   await activateProfile(kind,id,{owner:picker.view.model,session:picker.view.session,profile:row.profile});if(!release())return;
   resetRecommendations();markDiscoveryStale();incoming=[];incomingPage=null;outgoing=[];outgoingPage=null;
   if(routeLocation.hash!==picker.view.route)return;
   release.closeModal(true);await publicListingPage({refresh:true});
  }catch(error){if(currentListingProfilePicker(picker)){picker.switchingId=null;paintListingProfilePicker(picker);}throw error;}
 });
}
function openListingNewProfile(kind){
 if(busy||feedbackPrompt||!ensureWorkspaceSession()||!currentListingProfileView())return;
 const expected=publicListingView.detail.kind==='property'?'search':'property';if(kind!==expected)return;
 closeModal(true);startOnboarding(kind);
}

function closeAccountTypeHelp(wrapper){
 const panel=wrapper?.querySelector('[data-account-help-panel]');
 try{panel?.hidePopover?.();}catch{}
 if(panel)panel.hidden=true;
 wrapper?.classList.remove('is-open');wrapper?.classList.remove('help-visible');
 wrapper?.querySelector('[data-account-help]')?.setAttribute('aria-expanded','false');
}
function positionAccountTypeHelp(wrapper){
 const panel=wrapper?.querySelector('[data-account-help-panel]'),button=wrapper?.querySelector('[data-account-help]');
 if(!panel||!button?.getBoundingClientRect)return;
 const anchor=button.getBoundingClientRect(),width=document.documentElement?.clientWidth||window.innerWidth,height=window.innerHeight;
 if(!width||!height)return;
 const bounds=panel.getBoundingClientRect(),gap=8,left=Math.max(gap,Math.min(anchor.left,width-bounds.width-gap));
 const top=anchor.bottom+6+bounds.height<=height-gap?anchor.bottom+6:Math.max(gap,anchor.top-bounds.height-6);
 panel.style.left=left+'px';panel.style.top=top+'px';
}
function showAccountTypeHelp(button){
 const wrapper=button?.closest('.advertiser-info'),panel=wrapper?.querySelector('[data-account-help-panel]');if(!panel)return;
 if(!panel.dataset.helpClickBound){panel.addEventListener('click',event=>event.stopPropagation());panel.dataset.helpClickBound='true';}
 for(const other of document.querySelectorAll('.advertiser-info.help-visible'))if(other!==wrapper)closeAccountTypeHelp(other);
 wrapper.classList.add('help-visible');wrapper.classList.add('is-open');
 button.setAttribute('aria-expanded','true');panel.hidden=false;
 try{panel.showPopover?.();}catch{}
 positionAccountTypeHelp(wrapper);
}
function toggleAccountTypeHelp(button){
 const wrapper=button.closest('.advertiser-info');if(!wrapper)return;
 if(wrapper.classList.contains('is-open'))closeAccountTypeHelp(wrapper);else showAccountTypeHelp(button);
}
let listingEntryGate=null,listingEntryAuthResume=null;
function currentListingEntry(gate=listingEntryGate){
 return !!gate&&listingEntryGate===gate&&gate.model===model&&gate.session===onboardingSessionKey()&&gate.route===routeLocation.hash&&document.querySelector('.modal')===gate.modal;
}
function paintListingEntry(gate=listingEntryGate){
 if(!currentListingEntry(gate))return;
 const input=gate.modal.querySelector('#listing-entry-query'),focused=input===document.activeElement,selection=focused?[input.selectionStart,input.selectionEnd]:null;
 gate.modal.classList.toggle('is-all',gate.all);gate.modal.classList.toggle('is-comparison',!!gate.comparison);
 gate.modal.innerHTML=`<button class="modal-close" data-action="close" aria-label="Bezárás">${icon('close')}</button>${gate.comparison?listingEntryComparisonMarkup(gate.comparison,gate.sourceKind):listingEntryMarkup({sourceKind:gate.sourceKind,signedIn:!!gate.model,summary:{...gate.summary,hasMore:gate.page?.hasMore},all:gate.all,items:gate.page?.items||[],query:gate.queryText,loading:gate.loading,error:gate.error,busy:gate.busy||!!gate.model&&!gate.summary})}`;
 const next=gate.modal.querySelector('#listing-entry-query');next?.addEventListener('input',()=>{
  if(!currentListingEntry(gate)||gate.busy)return;gate.queryText=next.value.slice(0,120);const query=gate.queryText.trim();if(query===gate.query)return;
  gate.query=query;clearTimeout(gate.queryTimer);gate.controller?.abort();gate.requestVersion++;gate.loading=true;gate.error='';gate.page={items:[],offset:0,limit:50,hasMore:false};paintListingEntry(gate);
  gate.queryTimer=setTimeout(()=>{if(currentListingEntry(gate)){gate.loading=false;void loadListingEntry(gate);}},180);
 });
 if(focused&&next){next.focus({preventScroll:true});if(selection?.every(value=>typeof value==='number'))next.setSelectionRange?.(...selection);}
}
function entrySource(sourceKind,key){
 return currentPublicListing?.kind===sourceKind&&currentPublicListing.sourceKey===key?currentPublicListing:landingTeaserSource(sourceKind,key);
}
async function openListingEntry(targetKind,key,{source=null}={}){
 const sourceKind=targetKind==='property'?'search':targetKind==='search'?'property':null;
 if(!sourceKind||!originFromListing(sourceKind,key))return false;
 const selected=source||entrySource(sourceKind,key);if(!selected){toast('Ez a hirdetés már nem érhető el. Frissítsd az oldalt.',true);return false;}
 if(emailVerificationPending()){openEmailCodePage();return false;}
 // This chooser overlays the current public page. Its carousel and location
 // picker stay mounted; only a chosen navigation destination cleans them up.
 openModal(listingEntryMarkup({sourceKind,signedIn:!!model,loading:!!model}),true);
 const gate={sourceKind,key,targetKind,source:selected,model,session:onboardingSessionKey(),route:routeLocation.hash,modal:document.querySelector('.modal'),summary:null,page:null,all:false,comparison:null,query:'',queryText:'',queryTimer:null,requestVersion:0,controller:null,loading:false,error:'',busy:false};
 listingEntryGate=gate;gate.modal.classList.add('listing-entry-dialog');gate.modal.setAttribute('aria-labelledby','listing-entry-title');
 const cleanup=modalCleanup;modalCleanup=()=>{cleanup?.();gate.controller?.abort();clearTimeout(gate.queryTimer);if(listingEntryGate===gate)listingEntryGate=null;};
 if(model)await loadListingEntry(gate);return currentListingEntry(gate);
}
async function loadListingEntry(gate=listingEntryGate,{more=false}={}){
 if(!currentListingEntry(gate)||!gate.model||gate.loading||gate.busy)return;
 gate.controller?.abort();const controller=new AbortController(),version=++gate.requestVersion,query=gate.query;gate.controller=controller;gate.loading=true;gate.error='';paintListingEntry(gate);
 try{
  if(!gate.all)gate.summary=await getListingEntry(gate.sourceKind,gate.key,{signal:controller.signal});
  else{
   const offset=more?gate.page.offset+gate.page.limit:0,next=await getListingProfiles(gate.sourceKind,gate.key,{rank:true,offset,limit:50,q:query,signal:controller.signal});
   if(!currentListingEntry(gate)||version!==gate.requestVersion||query!==gate.query||controller.signal.aborted)return;
   const previous=more?gate.page.items:[],seen=new Set(previous.map(row=>row.profile.id));gate.page={...next,items:[...previous,...next.items.filter(row=>!seen.has(row.profile.id))]};
  }
 }catch(error){
  if(!currentListingEntry(gate)||version!==gate.requestVersion||controller.signal.aborted||error.code==='API_READ_CANCELLED')return;
  if(error.status===401){await expireSession(error.message);return;}gate.error=error.message||'A profilokat most nem sikerült betölteni.';
 }finally{if(currentListingEntry(gate)&&version===gate.requestVersion){gate.loading=false;paintListingEntry(gate);}}
}
async function entryTarget(gate){
 if(!currentListingEntry(gate))return;
 const {sourceKind,key}=gate,same=parsePublicListingRoute(routeLocation.hash);closeModal(true);
 if(same?.kind===sourceKind&&same.key===key)await publicListingPage({refresh:true});
 else if(pushListingNavigation(sourceKind,key))await render({reuse:true});
 window.scrollTo?.({top:0,behavior:'instant'});
}
async function selectEntryProfile(kind,id){
 const gate=listingEntryGate;if(busy||!currentListingEntry(gate)||gate.busy||!gate.model)return;
 const rows=gate.all?gate.page?.items||[]:[gate.summary?.active,...(gate.summary?.alternatives||[])].filter(Boolean),row=rows.find(item=>item.profile.kind===kind&&item.profile.id===id);if(!row)return;
 gate.busy=true;paintListingEntry(gate);
 await run(async release=>{
  try{
   const latest=await gate.model.getState({includeLedger:false,includeDecisions:false});if(!release()||!currentListingEntry(gate))return;
   const own=(kind==='property'?latest.properties:latest.searches)?.find(item=>item.id===id&&!item.archived);if(!own)throw new Error('Ez a profil már nem választható ki.');
   state=latest;workspaceCacheModel=gate.model;workspaceCacheSession=gate.session;
   if(!sameActive(latest.active,{kind,id})){
    await activateProfile(kind,id,{owner:gate.model,session:gate.session,snapshot:latest,profile:row.profile});if(!release()||!currentListingEntry(gate))return;
    adoptAcknowledgedActiveProfile(kind,id);resetRecommendations();markDiscoveryStale();incoming=[];incomingPage=null;outgoing=[];outgoingPage=null;retireActiveConversations();
   }
   if(release()&&currentListingEntry(gate))await entryTarget(gate);
  }catch(error){if(!currentListingEntry(gate))return;gate.busy=false;gate.error=error.message||'A profil most nem választható ki.';paintListingEntry(gate);throw error;}
 });
}
function entryNewProfile(){
 const gate=listingEntryGate;if(!currentListingEntry(gate)||gate.busy||gate.model&&!gate.summary||gate.summary?.connection?.connected)return;
 clearListingEntryIntent();pauseEntryDraftAuth(false);startOnboarding(gate.targetKind,gate.key,[],{skipEntry:true,source:gate.source});
}
function entryScore(kind,id){
 const gate=listingEntryGate;if(!currentListingEntry(gate)||gate.busy)return;
 const rows=gate.all?gate.page?.items||[]:[gate.summary?.active,...(gate.summary?.alternatives||[])].filter(Boolean),row=rows.find(item=>item.profile.kind===kind&&item.profile.id===id);if(!row)return;
 gate.comparison=row;paintListingEntry(gate);gate.modal.setAttribute('aria-labelledby','listing-entry-comparison-title');
}
function startListingEntryLogin(){
 const gate=listingEntryGate;if(!currentListingEntry(gate)||gate.model)return;
 try{const intent=saveListingEntryIntent(createListingEntryIntent(gate.sourceKind,gate.key,gate.targetKind));if(!pauseEntryDraftAuth(true)){clearListingEntryIntent(intent.id);throw new Error('A folytatáshoz engedélyezd a böngésző helyi tárolását.');}}catch(error){toast(error.message,true);return;}
 closeModal(true);authMessage='';initError=null;authMode='login';routeLocation.hash='login';authPage();
}
async function resumeListingEntryAfterAuth(expectedId){
 const intent=loadListingEntryIntent();if(!intent||expectedId&&intent.id!==expectedId)return false;
 const target=parsePublicListingRoute(routeLocation.hash),allowed=['#login','#register'].includes(routeLocation.hash)||target?.kind===intent.sourceKind&&target.key===intent.key;
 if(!allowed)return false;
 const owner=getModel();if(!owner||owner.verificationRequired||hosted&&!onboardingSessionKey())return false;
 if(listingEntryAuthResume?.id===intent.id)return true;
 const resume={id:intent.id,model:owner,session:onboardingSessionKey()};listingEntryAuthResume=resume;model=owner;
 const current=()=>listingEntryAuthResume===resume&&loadListingEntryIntent()?.id===intent.id&&model===owner&&onboardingSessionKey()===resume.session;
 try{
  if(!target){closeModal(true);if(!pushListingNavigation(intent.sourceKind,intent.key))return false;}
  await publicListingPage({refresh:true});if(!current()||!currentPublicListing||!parsePublicListingRoute(routeLocation.hash)||currentPublicListing.sourceKey!==intent.key)return false;
  clearListingEntryIntent(intent.id);await openListingEntry(intent.targetKind,intent.key,{source:currentPublicListing});return true;
 }finally{if(listingEntryAuthResume===resume)listingEntryAuthResume=null;}
}
document.addEventListener('click',async event=>{
 const target=event.target.closest?.('[data-action]'),action=target?.dataset.action;if(!action?.startsWith('listing-entry-'))return;
 event.preventDefault();event.stopImmediatePropagation();const gate=listingEntryGate;if(!currentListingEntry(gate))return;
 if(action==='listing-entry-login')startListingEntryLogin();else if(action==='listing-entry-new')entryNewProfile();
 else if(action==='listing-entry-select')await selectEntryProfile(target.dataset.kind,target.dataset.id);
 else if(action==='listing-entry-score')entryScore(target.dataset.kind,target.dataset.id);
 else if(action==='listing-entry-score-back'){gate.comparison=null;gate.modal.setAttribute('aria-labelledby','listing-entry-title');paintListingEntry(gate);}
 else if(action==='listing-entry-view')await entryTarget(gate);
 else if(action==='listing-entry-retry')await loadListingEntry(gate);
 else if(action==='listing-entry-more'){if(gate.loading)return;const more=gate.all;if(!more){gate.all=true;gate.page={items:[],offset:0,limit:50,hasMore:false};}await loadListingEntry(gate,{more});}
},true);
function startSearchCopy(sourceKey){
 clearListingEntryIntent();pauseEntryDraftAuth(false);
 const source=currentPublicListing?.kind==='search'&&currentPublicListing.sourceKey===sourceKey?currentPublicListing:null;
 if(!source){toast('A keresést már nem lehet megnyitni. Frissítsd az oldalt.',true);return;}
 const origin=originFromSearchCopy(sourceKey),existing=readOnboardingDraft();
 if(existing&&existing.phase!=='saved'&&sameDraftOrigin(existing,'search',origin)){resumeOnboardingDraft(existing.id);return;}
 const data=prefillFromSearchClone(source);data.title=suggestEntityTitle('search',data);
 const locations=(data.locationIds||[]).map(getLocation).filter(Boolean),draft=createDraft('search',data,{origin,editor:{locations,titleGenerated:true}});
 if(existing)clearDraft(existing.id);saveDraft(draft);invalidateReplacedOnboardingWork(draft);cleanupPublicEditor();closeModal(true);
 onboardingSaveError='';onboardingValidationError=false;routeLocation.hash='onboarding';onboardingPage();
}
let landingRegions=canonicalRegions,landingData=null,landingError='',landingLoading=false,landingStarted=false,landingRequest=0,landingManualGeneration=0,landingRegion='',landingReadController=null;
function cancelLandingReadIfAway(){if(!isPublicLanding())stopLandingShowcase();if(landingReadController&&!isPublicLanding()&&!isSellerCampaign()){landingReadController.abort();landingReadController=null;landingRequest++;landingLoading=false;landingStarted=false;landingData=null;}}
const isPublicListing=()=>!!parsePublicListingRoute(routeLocation.hash);
const isSellerCampaign=()=>routeLocation.hash==='#campaign/seller';
const isBuyerCampaign=()=>routeLocation.hash==='#campaign/buyer';
const isMapSearch=()=>routeLocation.hash==='#map-search';
const isPublicLanding=()=>!routeLocation.hash.startsWith('#campaign/')&&!isMapSearch()&&!isMapView()&&!isPublicListing()&&!isOnboarding()&&(routeLocation.hash==='#landing'||emailVerificationPending()&&!routeLocation.hash||(hosted&&!model&&!['#login','#register'].includes(routeLocation.hash)));
function rememberLandingRegion(id){try{if(id)globalThis.localStorage?.setItem(publicRegionStorageKey,id);else globalThis.localStorage?.removeItem(publicRegionStorageKey);}catch{}}
function landingAuth(mode){return `data-action="auth-mode" data-mode="${mode}"`;}
let landingSessionRead=null,landingSessionSnapshot=null,landingSessionError='',landingObservedSession=onboardingSessionKey();
const landingSessionSlotMarkup=new WeakMap();
function cancelLandingSessionRead(){const pending=landingSessionRead;landingSessionRead=null;pending?.controller.abort();}
function landingSessionState(){
 if(!hasVerifiedSession())return null;
 if(workspaceCacheCurrent())return state;
 const snapshot=landingSessionSnapshot;
 if(snapshot?.owner===model&&snapshot.session===onboardingSessionKey())return snapshot.state;
 return workspaceCacheCurrent()?state:null;
}
function landingSessionNavMarkup(){return hasVerifiedSession()?headerCreditBalanceMarkup(landingSessionState())+landingAvatarMarkup():`<button class="btn btn-orange landing-login" ${landingAuth('login')}>Bejelentkezés ${icon('arrow')}</button>`;}
function landingAvatarMarkup({href='#discover'}={}){
 if(!hasVerifiedSession())return '';
 const user=landingSessionState()?.user,label=user?.avatar||initials(user?.name||[user?.lastName,user?.firstName].filter(Boolean).join(' '));
 return `<a id="landing-discover" class="avatar landing-session-avatar" href="${esc(href)}" data-page="discover" aria-label="Felfedezés megnyitása" title="Felfedezés megnyitása">${user?esc(label):icon('user')}</a>`;
}
function landingFinalActionMarkup(){return hasVerifiedSession()?`<a class="btn btn-orange" href="#discover" data-page="discover">Tovább a felfedezéshez ${icon('arrow')}</a>`:`<button class="btn btn-orange" ${landingAuth('login')}>Bejelentkezés ${icon('arrow')}</button>`;}
function landingFooterSessionMarkup(){return hasVerifiedSession()?'<a href="#discover" data-page="discover">Felfedezés</a>':`<button ${landingAuth('login')}>Már van fiókom · Bejelentkezés</button>`;}
function paintLandingSession(){
 if(!isPublicLanding())return;
 for(const [id,markup]of [['landing-session-nav',landingSessionNavMarkup()],['landing-final-action',landingFinalActionMarkup()],['landing-footer-session',landingFooterSessionMarkup()]]){const slot=document.getElementById(id);if(slot&&landingSessionSlotMarkup.get(slot)!==markup){slot.innerHTML=markup;landingSessionSlotMarkup.set(slot,markup);}} paintHeaderCreditFeedback();
}
async function refreshLandingSession(){
 if(!isPublicLanding()){cancelLandingSessionRead();return;}
 const session=onboardingSessionKey();
 if(session!==landingObservedSession||!model&&session){
  const previous=model;cancelLandingSessionRead();landingSessionSnapshot=null;landingSessionError='';clearPrivateWorkspace();
  if(activeOperation?.model===previous){activeOperation=null;busy=false;}
  try{model=getModel();initError=null;}catch(error){model=null;initError=error.message;}
  landingObservedSession=session;bindLandingShowcase();
 }
 if(landingSessionSnapshot?.owner!==model||landingSessionSnapshot?.session!==session)landingSessionSnapshot=null;
 paintLandingSession();
 if(!hasVerifiedSession()){cancelLandingSessionRead();return;}
 if(landingSessionRead?.owner===model&&landingSessionRead.session===session)return landingSessionRead.promise;
 cancelLandingSessionRead();
 const pending={owner:model,session,route:routeLocation.hash,controller:new AbortController()};landingSessionRead=pending;landingSessionError='';
 const current=()=>landingSessionRead===pending&&model===pending.owner&&onboardingSessionKey()===session&&routeLocation.hash===pending.route&&isPublicLanding();
 pending.promise=(async()=>{
  try{
   const next=await pending.owner.getState({signal:pending.controller.signal,includeLedger:false,includeDecisions:false});if(!current())return;
   observeActiveProfile(next,pending.owner,session);landingSessionSnapshot={owner:pending.owner,session,state:next};if(workspaceCacheCurrent()&&state.user.id===next.user.id)state.credits=next.credits;observeHeaderCreditBalance(next);paintLandingSession();paintHeaderCreditFeedback();
  }catch(error){
   if(!current()||error.code==='API_READ_CANCELLED'||error.name==='AbortError')return;
   if(hosted&&error.status===401){clearPrivateWorkspace();if(activeOperation?.model===pending.owner){activeOperation=null;busy=false;}model=disconnectApi();initError=null;landingObservedSession=onboardingSessionKey();landingSessionSnapshot=null;bindLandingShowcase();}
   else landingSessionError=error.message||'Az aktív profil nem tölthető be.';
   paintLandingSession();
  }finally{if(landingSessionRead===pending)landingSessionRead=null;}
 })();return pending.promise;
}
// Refresh only these small slots: a resumed session must not replace an in-use
// location input, its query, or its selected places while the API wakes up.
window.addEventListener('storage',event=>{if((!event.key||event.key===API_CONFIG_KEY)&&isPublicLanding())return refreshLandingSession();});
window.addEventListener('focus',()=>{if(isPublicLanding())return refreshLandingSession();});
window.addEventListener('pageshow',()=>{if(isPublicLanding())return refreshLandingSession();});
window.addEventListener('hashchange',()=>{cancelLandingSessionRead();landingSessionSnapshot=null;});
function publicBadge(type){const agent=normalizeAccountType(type)==='agent';return `<span class="account-badge ${agent?'agent-badge':'private-badge'}">${icon(agent?'building':'home')}${agent?'Ingatlanközvetítő':'Magánszemély'}</span>`;}
function landingSearchHeadline(item){const verbs={'Lakás':'lakást keres','Ház':'házat keres','Telek':'telket keres','Nyaraló':'nyaralót keres','Iroda':'irodát keres','Üzlethelyiség':'üzlethelyiséget keres','Garázs':'garázst keres'},phrase=verbs[item.type]||'ingatlant keres',name=String(item.ownerFirstName||'').trim();return name?`<span class="owner-first-name">${esc(name)}</span> ${esc(phrase)}`:esc(phrase[0].toLocaleUpperCase('hu')+phrase.slice(1));}
function landingSearchCard(item){return publicSearchCard(item);}
function landingPropertyCard(item,index){return publicPropertyCard(item,index);}
function recentSearchMarkup(){
 const draft=readOnboardingDraft();
 if(!draft||draft.kind!=='search'||draft.phase==='saved')return '';
 const title=String(draft.data.title||suggestEntityTitle('search',draft.data)),places=locationLabel(draft.data);
 return `<section id="landing-recent-search" class="landing-recent-search" aria-labelledby="landing-recent-search-title"><h2 id="landing-recent-search-title">Legutóbbi keresésed</h2><button id="landing-recent-search-resume" type="button" data-action="onboarding-resume-draft" data-id="${esc(draft.id)}" aria-label="${esc('Legutóbbi keresésed folytatása: '+title+'. Helyszínek: '+places)}">${icon('search')}<span class="landing-recent-search-copy"><strong>${esc(title)}</strong><small id="landing-recent-search-places" class="landing-recent-search-places" title="${esc(places)}" aria-hidden="true"><span id="landing-recent-search-place-names" class="landing-recent-search-place-names">${esc(places)}</span><span id="landing-recent-search-place-more" class="landing-recent-search-place-more" hidden></span></small></span><span class="landing-recent-search-continue">Folytatom ${icon('arrow')}</span></button></section>`;
}
function bindRecentSearchSummary(){
 recentSearchCleanup?.();recentSearchCleanup=null;
 const draft=readOnboardingDraft(),summary=document.getElementById('landing-recent-search-places'),names=document.getElementById('landing-recent-search-place-names'),more=document.getElementById('landing-recent-search-place-more');
 if(!isPublicLanding()||!draft||draft.kind!=='search'||!summary||!names||!more)return;
 const labels=entityLocations(draft.data).map(item=>item.label);if(!labels.length)labels.push(locationLabel(draft.data));
 let disposed=false;
 const measure=()=>{
  if(disposed||!isPublicLanding()||document.getElementById(summary.id)!==summary||!(summary.clientWidth>0))return;
  names.textContent=labels.join(', ');more.hidden=true;more.textContent='';
  if(labels.length<=1||names.scrollWidth<=names.clientWidth+1)return;
  more.hidden=false;
  // Fit whole place names against the actual row, including its hidden-place
  // count. A bounded binary search avoids a layout read for every selection.
  let low=0,high=labels.length-1,visible=0;
  while(low<=high){
   const count=Math.floor((low+high)/2);names.textContent=labels.slice(0,count).join(', ');more.textContent=`+ ${labels.length-count} helyszín`;
   if(count===0||names.scrollWidth<=names.clientWidth+1){visible=count;low=count+1;}else high=count-1;
  }
  names.textContent=labels.slice(0,visible).join(', ');more.textContent=`+ ${labels.length-visible} helyszín`;
 };
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null;observer?.observe(summary);window.addEventListener('resize',measure);
 document.fonts?.ready?.then(measure);measure();
 recentSearchCleanup=()=>{disposed=true;observer?.disconnect();window.removeEventListener('resize',measure);};
}
function refreshRecentSearch(){
 if(!isPublicLanding())return;
 const slot=document.getElementById('landing-recent-search-slot');if(slot){slot.innerHTML=recentSearchMarkup();bindRecentSearchSummary();}
}
const locationSourcesLink='<a href="/THIRD-PARTY-NOTICES.txt" target="_blank" rel="noopener noreferrer">Források</a>';
// Every selection stays individually removable inside the shared, wrapping field.
function createLocationSelection(chips,{compact=true}={}){
 if(compact)chips.classList.add('location-field-chips');
 const field=compact?chips.closest('.multi-location-field'):null,query=field?.querySelector('input[role="combobox"]');
 const focusQuery=event=>{if(event.target===field)query?.focus();};
 field?.addEventListener('click',focusQuery);
 return {
  draw(locations){
   const items=locations.map(item=>`<span class="location-chip"><span class="location-chip-label">${esc(item.label)}${locationKindBadge(item)}</span><button type="button" data-remove-location="${esc(item.id)}" aria-label="${esc(item.label)} eltávolítása">${icon('close')}</button></span>`).join('');
   chips.innerHTML=items&&compact?`<div id="${esc(chips.id)}-list" class="location-selection-list" role="group" aria-label="Kiválasztott helyszínek módosítása">${items}</div>`:items;
  },
  destroy(){field?.removeEventListener('click',focusQuery);},
  refresh(){},
  close(){},
  focusAfterRemove(input){input.focus();}
 };
}
function mountSearchLocationMap(container,{selectedIds=[],onSelect,readOnly=false}){
 if(!container)return {setSelection(){},destroy(){}};
 let disposed=false,controller=null,ids=[...selectedIds],focusId='',loadVersion=0;
 const current=()=>!disposed&&document.getElementById(container.id)===container;
 const load=()=>{
  const version=++loadVersion;
  import('./location-map.js').then(({createLocationMap})=>{
   if(!current()||version!==loadVersion)return;
   const created=createLocationMap(container,{selectedIds:[...ids],getLocation,readOnly,onSelect:(id,options)=>current()?onSelect?.(id,options):false});
   if(!current()||version!==loadVersion){created?.destroy();return;}
   controller=created;controller.setSelection([...ids],focusId?{focusId}:{});
  }).catch(()=>{
   if(!current()||version!==loadVersion)return;
   container.innerHTML=`<p role="status">A térkép most nem tölthető be. A fenti keresőmezőt továbbra is használhatod.</p><button type="button" id="${esc(container.id)}-retry" class="btn btn-outline">Újrapróbálom</button>`;
   document.getElementById(`${container.id}-retry`)?.addEventListener('click',load);
  });
 };
 load();
 return {setSelection(nextIds,options={}){if(!current())return;ids=[...nextIds];if(options.focusId)focusId=options.focusId;else if(focusId&&!ids.includes(focusId))focusId='';controller?.setSelection([...ids],options);},fitSelection(){controller?.fitSelection();},destroy(){disposed=true;loadVersion++;controller?.destroy();controller=null;}};
}
function landingPickerMarkup({mapPage=false}={}){
 return `<form id="landing-search-form" class="landing-location-search location-search-controls"><div id="landing-location-picker" class="location-picker"><label class="sr-only" for="landing-location-input">Hol keresel?</label><div class="landing-search-row"><div class="location-input-wrap multi-location-field"><div id="landing-location-chips" class="location-chips location-field-chips" aria-label="Kiválasztott helyszínek"></div><input id="landing-location-input" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="landing-location-options" autocomplete="off" placeholder="Hol keresel?" aria-required="true" aria-describedby="landing-location-error"><div id="landing-location-options" class="location-suggestions" role="listbox" aria-label="Keresési helyszínek" hidden></div></div><button type="submit" class="btn btn-dark">${icon('search')}Keresés</button>${mapPage?'':`<button id="landing-open-map" type="button" class="btn btn-outline" data-action="landing-map">${icon('map')}<span>Térkép</span></button>`}</div><small id="landing-location-error" class="location-error" role="alert"></small></div></form>`;
}
function drawMapSearchPage(){
 cleanupPublicEditor();
 document.title='Térképes keresés · lakáspiac.com';
 document.getElementById('app').innerHTML=`<div class="landing landing-map-page"><header class="landing-map-header">${siteBrandMarkup()}<button id="map-search-back" type="button" class="btn btn-outline" data-action="landing">← Vissza a főoldalra</button></header><main id="map-search-page" class="landing-map-main" aria-label="Térképes helyszínválasztás"><div class="location-search-layout landing-location-layout landing-map-search-layout">${landingPickerMarkup({mapPage:true})}<div id="landing-location-map" class="search-location-map location-map-mount" aria-label="Keresési helyszínek térképe"><p role="status">A térkép betöltése…</p></div></div></main><footer class="landing-map-footer">${locationSourcesLink}</footer></div>`;
 paintHeaderCreditFeedback();bindLandingPicker();
}
function paintSellerCampaignShowcase(){
 if(!isSellerCampaign())return;
 const select=document.getElementById('seller-campaign-region'),results=document.getElementById('seller-campaign-results');
 if(!select||!results)return;
 const options='<option value="">Egész Magyarország</option>'+landingRegions.map(region=>`<option value="${esc(region.id)}">${esc(String(region.label||'').replace(/\s+vármegye$/iu,''))}</option>`).join('');
 if(select.innerHTML!==options)select.innerHTML=options;
 select.value=landingRegion;
 results.setAttribute('aria-busy',String(landingLoading));
 results.innerHTML=landingError?`<div class="landing-empty" role="status"><h3>A válogatás most nem elérhető.</h3><p>${esc(landingError)}</p><button class="btn btn-outline" data-action="landing-retry">Újrapróbálom</button></div>`
  :landingLoading||!landingData?'<p class="landing-loading" role="status">Összegyűjtjük a kereséseket…</p>'
  :landingData.searches?.length?`<div class="landing-search-grid campaign-search-grid">${landingData.searches.slice(0,8).map(landingSearchCard).join('')}</div>`
  :`<div class="landing-empty"><h3>${landingRegion?'Ebben a vármegyében még nincs keresés.':'Még nincs nyilvános keresés.'}</h3>${landingRegion?'<p>Válassz másik vármegyét, vagy nézd meg az országos válogatást.</p><button class="btn btn-outline" data-action="landing-national">Országos válogatás</button>':''}</div>`;
}
function bindSellerCampaign(){
 document.getElementById('seller-campaign-region')?.addEventListener('change',event=>{
  const id=event.currentTarget.value;if(id&&!landingRegions.some(region=>region.id===id))return;
  landingManualGeneration++;rememberLandingRegion(id);void loadLanding(id);
 });
 paintSellerCampaignShowcase();
 void landingPage();
}
function bindBuyerCampaign(){
 const search=document.getElementById('buyer-campaign-search');if(!search)return;
 search.innerHTML=landingPickerMarkup();
 bindLandingPicker();
}
// Only the two preloaded teaser strips rotate; typing, selection and drafts stay mounted.
let landingShowcaseCleanup=null;
const landingCarouselControllers=new Map(),landingCarouselPaging=new WeakMap();
function stopLandingShowcase(){landingShowcaseCleanup?.();landingShowcaseCleanup=null;landingCarouselControllers.clear();}
function landingTeaserSource(kind,key){return landingCarouselControllers.get(kind)?.findItem(key)||(kind==='property'?landingData?.properties:landingData?.searches)?.find(item=>item.sourceKey===key||item.key===key)||null;}
function bindLandingShowcase(){
 stopLandingShowcase();
 const root=document.getElementById('landing-showcase');if(!root||!landingData||landingLoading||landingError)return;
 const source=landingData,owner=model,session=onboardingSessionKey(),route=routeLocation.hash;
 let disposed=false;
 const current=()=>!disposed&&isPublicLanding()&&routeLocation.hash===route&&model===owner&&onboardingSessionKey()===session&&landingData===source&&document.getElementById(root.id)===root;
 let paging=landingCarouselPaging.get(source);if(!paging){
  // The initial public sample is complete below its sixteen-source cap.
  const mayContinue=items=>new Set((items||[]).map(item=>item.sourceKey||item.key)).size>=16;
  paging={search:null,property:null,more:{search:mayContinue(source.searches),property:mayContinue(source.properties)}};landingCarouselPaging.set(source,paging);
 }
 const controllers=[];
 for(const [kind,collection,renderItem]of [['search','searches',landingSearchCard],['property','properties',landingPropertyCard]]){
  const slot=document.getElementById('landing-'+kind+'-cards');if(!slot||!source[collection]?.length)continue;
  const controller=mountLandingCarousel(slot,{kind,items:source[collection],renderItem,hasMore:paging.more[kind],isCurrent:current,canAutoAdvance:()=>!document.querySelector('.modal'),
   loadNextBatch:async(signal,{restart=false}={})=>{
    const cancelled=()=>Object.assign(new Error('A hirdetések betöltése megszakadt.'),{name:'AbortError'});
    if(!current()||signal?.aborted||document.visibilityState==='hidden')throw cancelled();
    const input={kind,region:source.region?.id||'',cursor:restart?null:paging[kind],limit:24,signal};let page;
    try{page=await fetchLandingBatch(input);}catch(error){
     if(error.status!==400||!input.cursor||!current()||signal?.aborted)throw error;
     page=await fetchLandingBatch({...input,cursor:null});
    }
    if(!current()||signal?.aborted)throw cancelled();paging[kind]=page.nextCursor;paging.more[kind]=page.hasMore;
    return {items:page.items,hasMore:page.hasMore};
   },onBufferChange:items=>{if(current())source[collection]=items.slice(-60);}});
  if(controller){controllers.push(controller);landingCarouselControllers.set(kind,controller);}
 }
 landingShowcaseCleanup=()=>{disposed=true;for(const controller of controllers)controller.destroy();};
}
function drawLanding(){
 if(isSellerCampaign()){paintSellerCampaignShowcase();return;}
 if(!isPublicLanding())return;
 stopLandingShowcase();
 const mountedLandingInput=document.getElementById('landing-location-input');if(mountedLandingInput)landingQuery=mountedLandingInput.value;
 landingPickerCleanup?.();landingPickerCleanup=null;
 document.title='lakáspiac.com · Itt a vevők is láthatók';
 const regions=landingRegions,region=regions.find(item=>item.id===landingRegion),searches=landingLoading?[]:landingData?.searches||[],properties=landingLoading?[]:landingData?.properties||[];
 const searchContent=landingError?`<div class="landing-empty" role="status"><h3>A válogatás most nem elérhető.</h3><p>${esc(landingError)}</p><button class="btn btn-outline" data-action="landing-retry">Újrapróbálom</button></div>`:!landingData||landingLoading?'<p class="landing-loading" role="status">Összegyűjtjük a kereséseket…</p>':searches.length?`<div id="landing-search-cards" class="landing-carousel-host">${landingCarouselMarkup('search',searches,landingSearchCard)}</div>`:`<div class="landing-empty"><span class="landing-search-icon">${icon('search')}</span><h3>${region?'Ebben a régióban még nincs keresés.':'Még nincs nyilvános keresés.'}</h3><p>${region?'Nézz körül az országos válogatásban.':'Mondd el elsőként, milyen otthont keresel.'}</p>${region?'<button class="btn btn-outline" data-action="landing-national">Országos válogatás</button>':`<button class="btn btn-outline" data-action="onboarding-start" data-kind="search">Létrehozom a keresésemet</button>`}</div>`;
 const propertyContent=landingLoading||!landingData?'<p class="landing-loading" role="status">Összegyűjtjük az otthonokat…</p>':properties.length?`<div id="landing-property-cards" class="landing-carousel-host">${landingCarouselMarkup('property',properties,landingPropertyCard)}</div>`:`<div class="landing-empty"><span class="landing-search-icon">${icon('home')}</span><h3>${region?'Ebben a régióban még nincs eladó ingatlan.':'Még nincs nyilvános eladó ingatlan.'}</h3>${region?'<button class="btn btn-outline" data-action="landing-national">Országos válogatás</button>':`<button class="btn btn-outline" data-action="onboarding-start" data-kind="property">Meghirdetem az ingatlanomat</button>`}</div>`;
 document.getElementById('app').innerHTML=`<div class="landing landing-home">
 <header class="landing-header">${siteBrandMarkup()}<nav id="landing-session-nav" aria-label="Kezdőoldali navigáció">${landingSessionNavMarkup()}</nav></header>
 <main class="landing-main"><h1 class="sr-only">lakáspiac.com</h1>
 <div id="landing-showcase" class="landing-showcase landing-compact-showcase" data-region="${esc(landingRegion)}"><section class="landing-properties landing-ad-row" aria-label="Eladó ingatlanok"><h2 id="landing-property-carousel-heading" class="landing-carousel-heading eyebrow">Eladó ingatlanok</h2>${landingError?'':propertyContent}<div class="landing-property-footer"><button class="btn btn-orange landing-post-button" data-action="onboarding-start" data-kind="property">Hirdetésfeladás</button></div></section>
 <section class="landing-search-focus" aria-label="Ingatlankeresés"><div class="landing-location-layout landing-text-search">${landingPickerMarkup()}</div><div id="landing-recent-search-slot">${recentSearchMarkup()}</div></section>
 <section class="landing-demands landing-ad-row" aria-label="Keresések, leendő vevőid"><h2 id="landing-search-carousel-heading" class="landing-carousel-heading eyebrow"><span class="landing-desktop-only">Jelenleg ingatlant keresnek</span><span class="landing-mobile-only">Ingatlant keresnek</span></h2><div id="landing-results" aria-busy="${landingLoading}">${searchContent}</div><div class="landing-demand-footer"><button class="btn btn-dark landing-find-buyers-button" data-action="onboarding-start" data-kind="property">Kik keresnek olyan ingatlant, mint az enyém?</button><button class="btn btn-orange landing-post-button" data-action="onboarding-start" data-kind="search">Keresői hirdetés feladása</button></div></section></div>
 <section class="landing-seller-intro" aria-label="Eladóknak"><p>Unod a passzív várakozást és a kéretlen telefonokat? <em>Érd el a vevőidet egy kattintással!</em> <span class="landing-hero-actions"><button class="btn btn-orange" data-intent="sell" data-action="onboarding-start" data-kind="property" data-discovery-when-signed-in="true">Megtalálom a vevőmet ${icon('arrow')}</button></span></p></section>
 <section class="landing-benefits" aria-labelledby="landing-benefits-title"><div class="eyebrow">A piac mindkét oldala látható</div><h2 id="landing-benefits-title">Mit ad neked a lakáspiac.com?</h2><div class="landing-benefit-groups">${[['seller','Eladóként'],['buyer','Keresőként']].map(([audience,label])=>`<article><h3>${label}</h3><ul>${campaignBenefits(audience).map(({icon:name,title,copy})=>`<li><span class="landing-benefit-icon">${campaignBenefitIcon(name)}</span><div class="landing-benefit-copy"><strong>${esc(title)}</strong><p>${esc(copy)}</p></div></li>`).join('')}</ul></article>`).join('')}</div></section>
 <section class="landing-how" aria-labelledby="landing-how-title"><div><h2 id="landing-how-title">Hogyan működik?</h2></div><ol><li><span>01</span><div><h3>Mondd el, mit kínálsz vagy keresel.</h3><p>Hozz létre egy ingatlant vagy egy keresést.</p></div></li><li><span>02</span><div><h3>Nézd meg, ki kínál olyat, amit keresel, vagy ki keres olyat, amit kínálsz.</h3><p>A találatokat a te igényeidre szabva rangsoroljuk.</p></div></li><li><span>03</span><div><h3>Jelezd, ha egy ajánlat érdekel.</h3><p>Kölcsönös érdeklődésnél már közvetlenül egyeztethettek.</p></div></li></ol></section>
 <section class="landing-final"><div><div class="eyebrow">A következő lépés a tiéd</div><h2>Tedd láthatóvá, mit kínálsz<br>vagy keresel.</h2><p>Találj rá a megfelelő emberekre, és döntsetek kölcsönösen a kapcsolatfelvételről.</p></div><div id="landing-final-action">${landingFinalActionMarkup()}</div></section></main>
 <footer class="landing-footer"><span class="footer-brand">lakáspiac<b>.com</b></span><p>Ahol a jó üzlet rád talál.</p><a class="landing-privacy" href="https://www.geojs.io/privacy/" target="_blank" rel="noopener noreferrer">Adatkezelés · GeoJS</a><span id="landing-footer-session">${landingFooterSessionMarkup()}</span>${locationSourcesLink}${!hosted?'<a href="#discover" data-page="discover">Demó munkatér</a>':''}</footer></div>`;
 paintHeaderCreditFeedback();bindLandingPicker();bindLandingShowcase();
 bindRecentSearchSummary();
 paintLandingSession();
}
async function loadLanding(region=''){
 const request=++landingRequest;landingReadController?.abort();const controller=new AbortController();landingReadController=controller;
 landingRegion=region;landingLoading=true;landingError='';drawLanding();
 try{const data=await fetchLanding({...(region?{region}:{}),signal:controller.signal});if(request!==landingRequest||controller.signal.aborted)return;landingData=data;landingRegions=data.regions||canonicalRegions;landingRegion=data.region?.id||'';}
 catch(error){if(request!==landingRequest||controller.signal.aborted||error.code==='API_READ_CANCELLED'||error.name==='AbortError')return;landingData=null;landingError=error.message||'Kérjük, próbáld meg újra egy kicsit később.';}
 finally{if(request===landingRequest){landingReadController=null;landingLoading=false;drawLanding();}}
}
async function landingPage(){
 drawLanding();void refreshLandingSession();if(landingStarted)return;landingStarted=true;
 let remembered='';try{remembered=globalThis.localStorage?.getItem(publicRegionStorageKey)||'';}catch{}
 if(canonicalRegions.some(region=>region.id===remembered)){landingManualGeneration++;await loadLanding(remembered);return;}
 if(remembered)rememberLandingRegion('');const generation=landingManualGeneration;
 await loadLanding();if(!landingData||generation!==landingManualGeneration||!isPublicLanding()&&!isSellerCampaign())return;
 detectLandingRegion(landingRegions).then(id=>{if(id&&generation===landingManualGeneration&&(isPublicLanding()||isSellerCampaign()))loadLanding(id);}).catch(()=>{});
}

function bindLandingPicker(){
 landingPickerCleanup?.();landingPickerCleanup=null;
 const picker=document.getElementById('landing-location-picker'),input=document.getElementById('landing-location-input'),list=document.getElementById('landing-location-options'),chips=document.getElementById('landing-location-chips'),form=document.getElementById('landing-search-form'),error=document.getElementById('landing-location-error');
 if(!picker||!form)return;input.value=landingQuery;
 let locationMap;
 const selection=createLocationSelection(chips);
 const draw=(focusId='')=>{selection.draw(landingSelected);locationMap?.setSelection(landingSelected.map(item=>item.id),focusId?{focusId}:{});};
 const choose=(item,{fromMap=false,ancestorIds=[]}={})=>{
  if(fromMap){
   const ids=toggleMapLocation(landingSelected.map(chosen=>chosen.id),item.id,{ancestorIds});
   if(!ids){error.textContent=`Legfeljebb ${MAX_SEARCH_LOCATIONS} helyszínt választhatsz.`;return false;}
   landingSelected=ids.map(getLocation);input.value='';landingQuery='';error.textContent='';autocomplete.close();draw();if(document.activeElement===input)input.blur?.();return true;
  }
  if(landingSelected.some(chosen=>chosen.id===item.id))return false;
  if(landingSelected.length>=MAX_SEARCH_LOCATIONS){error.textContent=`Legfeljebb ${MAX_SEARCH_LOCATIONS} helyszínt választhatsz.`;return false;}
  landingSelected=[...landingSelected,item];input.value='';landingQuery='';error.textContent='';autocomplete.close();draw(item.id);input.focus();return true;
 };
 const autocomplete=editorAutocomplete({input,list,container:picker,prefix:'landing-location',asynchronous:true,lookup:(query,options)=>findPublicLocations(query,12,{kind:'search',...options}),filter:item=>!landingSelected.some(chosen=>chosen.id===item.id),closeAll:()=>{const open=autocomplete.isOpen();autocomplete.close();return open;},emptyMessage:'Nincs ilyen találat. Próbálj másik helyszínt.',onChoose:item=>{
  choose(item);
 },onInput:()=>{landingQuery=input.value;error.textContent='';}});
 locationMap=mountSearchLocationMap(document.getElementById('landing-location-map'),{selectedIds:landingSelected.map(item=>item.id),onSelect:(id,options)=>{const item=getLocation(id);return ['city','district','neighborhood'].includes(item?.kind)?choose(item,{fromMap:true,ancestorIds:options?.ancestorIds}):false;}});
 const dismiss=event=>{if(!picker.contains(event.target))autocomplete.close();if(!chips.contains(event.target))selection.close();};
 document.addEventListener('pointerdown',dismiss,true);document.addEventListener('focusin',dismiss);
 landingPickerCleanup=()=>{landingQuery=input.value;selection.destroy();locationMap.destroy();autocomplete.dispose();document.removeEventListener('pointerdown',dismiss,true);document.removeEventListener('focusin',dismiss);};
 chips.addEventListener('click',event=>{const target=event.target.closest('[data-remove-location]');if(!target)return;landingSelected=landingSelected.filter(item=>item.id!==target.dataset.removeLocation);draw();selection.focusAfterRemove(input);});
 form.addEventListener('submit',event=>{
  event.preventDefault();
  if(!landingSelected.length||input.value.trim()){error.textContent=input.value.trim()?'Válassz a javasolt helyszínek közül, vagy töröld a beírt szöveget.':'Válassz legalább egy helyszínt a találatok közül.';input.focus();return;}
  const locations=[...landingSelected];
  landingSelected=[];landingQuery='';input.value='';error.textContent='';autocomplete.close();draw();
  startOnboarding('search',null,locations);
 });
 draw(isMapSearch()?landingSelected.at(-1)?.id||'':'');
}
function resumeOnboardingDraft(expectedId,{locationStart=false,returnRoute='#landing'}={}){
 clearListingEntryIntent();pauseEntryDraftAuth(false);
 cleanupPublicEditor();
 let draft=readOnboardingDraft();invalidateReplacedOnboardingWork(draft);
 if(!draft||expectedId&&draft.id!==expectedId){refreshRecentSearch();return;}
 onboardingEntryContext={draftId:draft.id,model,session:onboardingSessionKey(),returnRoute};
 closeModal(true);onboardingSaveError='';onboardingValidationError=false;
 if(draft.phase==='saved'){clearDraft(draft.id);refreshRecentSearch();return;}
 if(draft.phase==='awaiting-auth'){
  authMode='register';routeLocation.hash='register';authPage();return;
 }
 if(locationStart&&draft.phase==='editing')draft=saveOnboardingEditorDraft(updateDraft(draft,{step:1,editor:{completedSteps:[...new Set([0,...draft.editor.completedSteps])]}}));
 // A previous save with an uncertain outcome must retain its frozen request and receipt.
 if(document.getElementById('onboarding-page'))document.getElementById('app').innerHTML='';
 routeLocation.hash='onboarding';onboardingPage();
}
function startOnboarding(kind,sourceKey,locations=[],{skipEntry=false,source:providedSource=null,returnRoute='#landing'}={}){
 if(sourceKey&&!skipEntry){void openListingEntry(kind,sourceKey);return;}
 clearListingEntryIntent();pauseEntryDraftAuth(false);
 const retained=providedSource&&(providedSource.sourceKey===sourceKey||providedSource.key===sourceKey)?providedSource:null;
 const source=sourceKey?(retained||(isPublicListing()&&currentPublicListing?.sourceKey===sourceKey&&currentPublicListing.kind===(kind==='search'?'property':'search')?currentPublicListing:null)||landingTeaserSource(kind==='search'?'property':'search',sourceKey)):null;
 if(sourceKey&&!source){toast('Ez a hirdetés már nem látható a válogatásban. Válassz egy másikat.',true);return;}
 cleanupPublicEditor();
 const origin=source?originFromListing(kind==='search'?'property':'search',source.sourceKey):locations.length?originFromLocations(locations):originBlank(kind);
 const existing=readOnboardingDraft();
 if(existing&&existing.phase!=='saved'&&sameDraftOrigin(existing,kind,origin)){resumeOnboardingDraft(existing.id,{locationStart:locations.length>0,returnRoute});return;}
 const data=source?prefillFromTeaser(kind,source):kind==='search'?{locationIds:locations.map(item=>item.id)}:{};
 data.title=suggestEntityTitle(kind,data);
 let draft=createDraft(kind,data,{origin,editor:{locations,titleGenerated:true}});
 if(kind==='search'&&locations.length)draft=updateDraft(draft,{step:1,editor:{completedSteps:[0]}});
 if(existing)clearDraft(existing.id);
 onboardingEntryContext={draftId:draft.id,model,session:onboardingSessionKey(),returnRoute};
 saveOnboardingEditorDraft(draft);invalidateReplacedOnboardingWork(draft);onboardingSaveError='';onboardingValidationError=false;closeModal(true);
 if(document.getElementById('onboarding-page'))document.getElementById('app').innerHTML='';
 routeLocation.hash='onboarding';onboardingPage();
}
function onboardingPage(){
 if(ownedEditorRoute())return ownedEditorPage();
 if(document.getElementById('entity-form')&&document.getElementById('onboarding-page'))return;
 cleanupPublicEditor();closeModal(true);
 let draft=readEditingOnboardingDraft();
 if(!draft){draft=saveOnboardingEditorDraft(createDraft('search',{title:suggestEntityTitle('search',{})},{origin:originBlank('search'),editor:{titleGenerated:true}}));}
 // Only an already submitted creation has a fixed authenticated owner.
 if(model&&['saving','awaiting-photo-payment','uploading-photos'].includes(draft.phase)){const ownerId=landingSessionState()?.user?.id||model.userId;if(ownerId&&draft.ownerId!==ownerId){authMode='login';authMessage='A hirdetés mentését másik fiókkal indítottad el. A mentés ellenőrzéséhez jelentkezz be abba a fiókba.';routeLocation.hash='login';authPage();return;}}
 if(draft.phase==='awaiting-photo-payment'){if(model)return completeOnboardingDraft();authMode='login';routeLocation.hash='login';authPage();return;}
 if(['saving','uploading-photos'].includes(draft.phase)){onboardingSavePage(draft,landingSessionState()?.user,onboardingSaveError||(draft.phase==='uploading-photos'?'A hirdetésed már elkészült, a képek mentését még be kell fejezni.':'A mentés eredményét még nem erősítettük meg. A megadott adatok megmaradtak; próbáld újra a mentést.'));return;}
 if(draft.phase==='awaiting-auth'){if(model){onboardingSavePage(draft,landingSessionState()?.user);return completeOnboardingDraft();}authMode='register';routeLocation.hash='register';authPage();return;}
 if(draft.phase!=='editing')draft=saveOnboardingEditorDraft(updateDraft(draft,{phase:'editing'}));
 document.title=`${draft.kind==='search'?'Keresés':'Eladó ingatlan'} · lakáspiac.com`;
 openEditor(draft.kind,undefined,{draft});document.getElementById('app').setAttribute('data-onboarding-draft',draft.id);
}
function onboardingAuthNotice(draft){
 if(!draft||draft.phase==='editing')return '';
 return `<div class="onboarding-auth-summary"><strong>${esc(draft.data.title||'A piszkozatod elkészült.')}</strong><p>${draft.kind==='search'?'A regisztráció vagy bejelentkezés után mutatjuk a keresésednek megfelelő ingatlanokat.':'A regisztráció vagy bejelentkezés után mutatjuk, kik keresnek olyan ingatlant, mint a tiéd.'}</p><button type="button" class="landing-text-link" data-action="onboarding-edit">Vissza az adatokhoz</button></div>`;
}
function onboardingSavePage(draft,user,error='',allowEdit=false){
 cleanupPublicEditor();closeModal(true);document.title='Piszkozat mentése · lakáspiac.com';
 const photosPending=draft.phase==='uploading-photos';
 document.getElementById('app').innerHTML=`<main class="auth-main">${siteBrandMarkup()}<section id="onboarding-save-panel" class="panel settings-panel onboarding-save-panel" data-onboarding-draft="${esc(draft.id)}"><h1>${error?(photosPending?'A fényképek mentése nem sikerült.':'A piszkozat mentése nem sikerült.'):(photosPending?'Elmentjük a fényképeidet…':'Elmentjük a piszkozatodat…')}</h1><p class="detail-copy">${esc(draft.data.title)}</p><p>${esc(user?.email||'')}</p>${error?`<p id="onboarding-save-error" class="error-box" role="alert">${esc(error)}</p><p>${photosPending?'A hirdetésedet már elmentettük. A képek mentését újra megpróbálhatod.':'A megadott adatok megmaradtak. Újra megpróbálhatod a mentést.'}</p><button class="btn btn-dark" data-action="onboarding-save-retry">Mentés újra</button>${allowEdit?'<button class="btn btn-outline" data-action="onboarding-edit">Adatok szerkesztése</button>':''}`:'<p role="status">Mentés folyamatban…</p>'}</section></main>`;
}
function mayResumeOnboarding(){return !emailNotificationAuthHandoffPending()&&!emailVerificationPending()&&!emailAuthReturn&&['#login','#register','#onboarding'].includes(routeLocation.hash);}
function clearOnboardingPhotoPayment(){
 const current=onboardingPhotoPayment;if(!current)return;
 onboardingPhotoPayment=null;clearTimeout(current.timer);current.controller?.abort();
}
function currentOnboardingPhotoPayment(context=onboardingPhotoPayment){
 const draft=readOnboardingDraft();
 return !!context&&onboardingPhotoPayment===context&&context.model===model&&context.session===onboardingSessionKey()&&context.route===routeLocation.hash&&document.getElementById('onboarding-payment-panel')===context.panel&&draft?.id===context.draftId&&draft.phase==='awaiting-photo-payment'&&draft.photoPurchaseId===context.purchaseId;
}
function scheduleOnboardingPhotoPayment(context){
 clearTimeout(context.timer);
 if(!currentOnboardingPhotoPayment(context)||context.attempts>=30)return;
 context.timer=setTimeout(async()=>{
  if(!currentOnboardingPhotoPayment(context)||context.running)return;
  if(document.visibilityState==='hidden'){scheduleOnboardingPhotoPayment(context);return;}
  context.attempts++;
  try{
   const draft=readOnboardingDraft(),receipt=await context.model.getPhotoPurchase(draft.savedEntityId,draft.photoPurchaseId,{signal:context.controller.signal});
   if(!currentOnboardingPhotoPayment(context))return;
   if(receipt.purchase.status==='active'){
    saveDraft(acknowledgeDraftPhotoPayment(draft,receipt));clearOnboardingPhotoPayment();await completeOnboardingDraft();return;
   }
   context.receipt=receipt;
  }catch(error){if(!currentOnboardingPhotoPayment(context))return;}
  scheduleOnboardingPhotoPayment(context);
 },3000);
}
function showOnboardingPhotoPayment(draft,receipt,error=''){
 clearOnboardingPhotoPayment();document.activeElement?.blur?.();cleanupPublicEditor();closeModal(true);
 const context={draftId:draft.id,purchaseId:draft.photoPurchaseId,model,session:onboardingSessionKey(),route:routeLocation.hash,receipt,running:false,attempts:0,timer:null,controller:new AbortController(),panel:null};
 onboardingPhotoPayment=context;
 const purchase=receipt.purchase,canCredits=purchase.creditPaymentAllowed&&receipt.credits>=purchase.creditsRequired&&purchase.paymentMethod!=='card';
 const amount=new Intl.NumberFormat('hu-HU',{style:'currency',currency:String(purchase.currency||'huf').toUpperCase(),maximumFractionDigits:0}).format(purchase.amountMinor/100);
 document.getElementById('app').innerHTML=`<main class="auth-main">${siteBrandMarkup()}<section class="panel settings-panel onboarding-save-panel" id="onboarding-payment-panel"><h1 id="onboarding-payment-title" tabindex="-1">Fényképek</h1><p class="detail-copy">${esc(draft.data.title)}</p><p><strong>${esc(purchase.quantity)} kép · ${esc(amount)}</strong></p><p id="onboarding-payment-error" class="auth-error" role="alert">${esc(error)}</p><div class="modal-actions">${canCredits?`<button class="btn btn-dark" data-action="onboarding-pay-credits">Fizetés kreditekkel</button>`:''}<button class="btn btn-orange" data-action="onboarding-pay-card">Bankkártyás fizetés</button><button class="btn btn-outline" data-action="onboarding-save-retry">Újrapróbálom</button></div></section></main>`;
 context.panel=document.getElementById('onboarding-payment-panel');document.getElementById('onboarding-payment-title')?.focus?.({preventScroll:true});
 if(purchase.paymentMethod==='card')scheduleOnboardingPhotoPayment(context);
}
async function payOnboardingPhotoPlaces(method){
 const context=onboardingPhotoPayment;if(!currentOnboardingPhotoPayment(context)||context.running||onboardingSaving)return;
 context.running=true;clearTimeout(context.timer);const draft=readOnboardingDraft(),buttons=[...context.panel.querySelectorAll('button')];buttons.forEach(button=>button.disabled=true);
 try{
  if(method==='credits'){
   const receipt=await context.model.payPhotoPurchaseCredits(draft.savedEntityId,draft.photoPurchaseId,{requestId:draft.paymentRequestId,signal:context.controller.signal});
   if(!currentOnboardingPhotoPayment(context))return;
   saveDraft(acknowledgeDraftPhotoPayment(draft,receipt));clearOnboardingPhotoPayment();await completeOnboardingDraft();
  }else{
   const checkout=await context.model.checkoutPhotoPurchase(draft.savedEntityId,draft.photoPurchaseId,{requestId:draft.paymentRequestId,signal:context.controller.signal});
   if(!currentOnboardingPhotoPayment(context))return;
   if(checkout.paid){clearOnboardingPhotoPayment();await completeOnboardingDraft();return;}
   context.receipt={...context.receipt,purchase:{...context.receipt.purchase,paymentMethod:'card'}};
   window.location.assign(checkout.checkoutUrl);
  }
 }catch(error){
  if(!currentOnboardingPhotoPayment(context))return;
  const box=document.getElementById('onboarding-payment-error');if(box)box.textContent=error.message||'A fizetés most nem sikerült. Próbáld újra.';
 }finally{
  if(currentOnboardingPhotoPayment(context)){context.running=false;buttons.forEach(button=>button.disabled=false);if(context.receipt.purchase.paymentMethod==='card')scheduleOnboardingPhotoPayment(context);}
 }
}
function onboardingSessionKey(){try{return globalThis.localStorage?.getItem(API_CONFIG_KEY)||'';}catch{return '';}}
async function completeOnboardingDraft({editorScope=null}={}){
 if(emailVerificationPending()){openEmailCodePage();return true;}
 if(entryDraftAuthPaused())return false;
 if(onboardingPhotoPayment&&!onboardingPhotoPayment.running)clearOnboardingPhotoPayment();
 const draft=readOnboardingDraft();invalidateReplacedOnboardingWork(draft);
 if(onboardingSaving||!model||!draft||!(editorScope?draft.phase==='editing'&&editorScope.current():['awaiting-auth','saving','awaiting-photo-payment','uploading-photos'].includes(draft.phase)))return false;
 onboardingSaving=true;
 const attempt={draftId:draft.id};onboardingSaveAttempt=attempt;
 const currentAttempt=()=>onboardingSaveAttempt===attempt&&readOnboardingDraft()?.id===draft.id;
 const sessionModel=model,sessionKey=onboardingSessionKey(),directForm=editorScope?.form;
 const photoProgress=createPhotoUploadProgress(()=>currentAttempt()&&model===sessionModel&&onboardingSessionKey()===sessionKey&&routeLocation.hash===route);
 const directButtons=directForm?['editor-save','editor-save-top'].map(id=>document.getElementById(id)).filter(Boolean):[],directLabels=directButtons.map(button=>button.innerHTML);
 if(directForm){directForm.inert=true;directForm.setAttribute('aria-busy','true');directButtons.forEach(button=>{button.disabled=true;button.textContent='Mentés…';});const status=document.getElementById('editor-save-status');if(status){status.hidden=false;status.classList.remove('is-error');status.textContent='Mentés folyamatban…';}}
 const sameAuthenticatedSession=()=>model===sessionModel&&onboardingSessionKey()===sessionKey;
 const sameSession=()=>currentAttempt()&&sameAuthenticatedSession();
 const route=routeLocation.hash,viewVersion=renderVersion,appRoot=document.getElementById('app'),authForm=document.getElementById('hosted-auth-form'),initialPanel=document.getElementById('onboarding-save-panel'),initialNode=appRoot.firstElementChild||appRoot.firstChild,initiallyEmpty=appRoot.innerHTML==='';let savePanel=null;
 const resumeClearedDraft=async()=>{
  // A sibling may remove the shared draft after the same keyed save succeeds.
  // That removal invalidates draft ownership, not this authenticated receipt.
  if(readOnboardingDraft()||!sameAuthenticatedSession()||routeLocation.hash!==route||renderVersion!==viewVersion)return false;
  const sameView=savePanel?document.getElementById('onboarding-save-panel')===savePanel:authForm?document.getElementById('hosted-auth-form')===authForm:initialPanel?document.getElementById('onboarding-save-panel')===initialPanel:initialNode?(appRoot.firstElementChild||appRoot.firstChild)===initialNode:initiallyEmpty&&appRoot.innerHTML==='';
  if(!sameView)return false;
  onboardingSaveError='';onboardingValidationError=false;page=draft.kind==='search'?'searches':'properties';routeLocation.hash=page;await render();return true;
 };
 const preserveChangedDraft=()=>{if(!currentAttempt())return true;const current=readOnboardingDraft();onboardingSaveError='A piszkozat időközben másik lapon megváltozott. A legutóbb mentett adatokat megtartottuk.';if(current?.phase==='editing'){routeLocation.hash='onboarding';onboardingPage();}else{authMessage=onboardingSaveError;authPage();}return true;};
 const resumeChangedSession=()=>{if(!currentAttempt())return;try{model=getModel();}catch{model=null;}authMode='login';authMessage='A munkamenet időközben megváltozott. A piszkozat megmaradt; jelentkezz be újra a folytatáshoz.';authPage();};
 try{
  const next=await sessionModel.getState({includeLedger:false,includeDecisions:false});
  if(!sameSession()){if(!editorScope&&!await resumeClearedDraft())resumeChangedSession();return true;}
  if(routeLocation.hash!==route||editorScope&&(!editorScope.current()||editorScope.userId&&editorScope.userId!==next.user?.id))return true;
  observeActiveProfile(next,sessionModel,sessionKey);
  const latest=readOnboardingDraft();if(!latest){await resumeClearedDraft();return true;}if(JSON.stringify(latest)!==JSON.stringify(draft))return preserveChangedDraft();
  let bound;
  try{bound=bindDraft(latest,next.user,{allowOwnerChange:['editing','awaiting-auth'].includes(latest.phase)});}catch{bound=null;}
  if(!bound){onboardingSaveError='A hirdetés mentését másik fiókkal indítottad el. A mentés ellenőrzéséhez jelentkezz be abba a fiókba.';authMode='login';authMessage=onboardingSaveError;authPage();return true;}
  let working=latest,saved=null,photoReceipt=null,photoTerms;
  if(working.kind==='property'&&['editing','awaiting-auth'].includes(working.phase)){
   const source=working.completedData||working.data;
   // Read only local selection/consent. No image upload precedes creation.
   photoTerms=await prepareStoredPropertyPhotoTerms(working.id,{images:source.images||[],photoCapacity:source.photoCapacity??10,basePhotoCapacity:10,ownerKey:next.user.id,allowOwnerChange:true,isCurrent:()=>sameSession()&&routeLocation.hash===route});
   if(!sameSession()||routeLocation.hash!==route)return true;
  }
  const legacyCreation=working.kind==='property'&&working.phase==='saving'&&!working.creationData;
  if(legacyCreation){
   const existing=await sessionModel.findPropertyCreation(working.creationRequestId);
   if(!sameSession()||routeLocation.hash!==route)return true;
   const current=readOnboardingDraft();if(!current||JSON.stringify(current)!==JSON.stringify(working))return preserveChangedDraft();
   if(existing){
    if(existing.archived)throw new Error('Ezt a hirdetést már törölted.');
    saved=existing;working=saveDraft(acknowledgeDraftCreation(current,existing.id,{property:existing,purchaseId:existing.pendingPhotoPurchaseIds?.[0]||null}));
   }else{
    const count=Math.max(10,Math.min(110,(working.completedData.images||[]).length));
    working=saveDraft(prepareLegacyDraftCreation(current,{photoTerms:{photoCapacity:count,photoPurchaseCredits:count-10}}));
   }
  }
  const creationBaseline=working;
  if(!['awaiting-photo-payment','uploading-photos'].includes(working.phase)){
   // Claim the creation under the verified account, atomically across tabs.
   // The lock protects only the local checkpoint, never a network operation.
   const claim=()=>{
    if(!sameSession()||routeLocation.hash!==route)return null;
    const current=readOnboardingDraft();if(!current||JSON.stringify(current)!==JSON.stringify(creationBaseline))return null;
    // Replaying an immutable receipt must not invalidate a sibling's matching
    // save by touching its timestamp while that same POST is in flight.
    if(current.phase==='saving')return current;
    const owned=bindDraft(current,next.user,{allowOwnerChange:['editing','awaiting-auth'].includes(current.phase)});
    return saveDraft(prepareDraftSave(editorScope?prepareDraftForAuth(owned):owned,next.user,{photoTerms}));
   };
   const locks=globalThis.navigator?.locks;
   working=locks?.request?await locks.request('otthonra.onboarding.create.'+draft.id,claim):claim();
   if(!working){if(!sameSession())resumeChangedSession();else preserveChangedDraft();return true;}
   photoProgress.saving();onboardingSavePage(working,next.user);
   savePanel=document.getElementById('onboarding-save-panel');
   try{saved=await sessionModel.saveEntity(working.kind,working.creationData||working.completedData,undefined,{creationRequestId:working.creationRequestId,replayingCreation:creationBaseline.phase==='saving',enforceAddressValidation:true,isCurrent:()=>sameSession()&&routeLocation.hash===route&&JSON.stringify(readOnboardingDraft())===JSON.stringify(working),onAddressValidation:async evidence=>{
     const retain=()=>{if(!sameSession()||routeLocation.hash!==route||JSON.stringify(readOnboardingDraft())!==JSON.stringify(working))return;const refreshed={...working};for(const field of ['data','completedData','creationData'])if(refreshed[field])refreshed[field]={...refreshed[field],...evidence};working=saveDraft(refreshed);};
     const locks=globalThis.navigator?.locks;if(locks?.request)await locks.request('otthonra.onboarding.create.'+draft.id,retain);else retain();
    }});}
   catch(error){
    if(routeLocation.hash!==route){if(sameSession())onboardingSaveError=error.message||'Próbáld újra.';return true;}
    if(!sameSession()){resumeChangedSession();return true;}
    if(error.status===401){onboardingSaveError='';await expireSession(error.message);return true;}
    const current=readOnboardingDraft();if(!current||JSON.stringify(current)!==JSON.stringify(working))return preserveChangedDraft();
    if(legacyCreation&&error.status===409)saved=await sessionModel.findPropertyCreation(working.creationRequestId);
    if(!saved&&(error.addressValidation||['PROPERTY_ADDRESS_INVALID','PROPERTY_ADDRESS_RECHECK'].includes(error.code))&&working.kind==='property'){
     const data={...(working.completedData||working.data),addressValidation:null,addressValidationExpiresAt:null};
     saveDraft(updateDraft(current,{phase:'editing',data,step:1,editor:{completedSteps:[0]}}));
     onboardingAddressError={draftId:working.id,message:error.message||'Ellenőrizd újra a pontos címet.'};onboardingSaveError='';photoProgress.clear();routeLocation.hash='onboarding';onboardingPage();return true;
    }
    if(!saved){onboardingSaveError=error.message||'Próbáld újra.';onboardingValidationError=error.status===400;onboardingSavePage(working,next.user,onboardingSaveError,onboardingValidationError);return true;}
   }
   if(!sameSession()){if(!await resumeClearedDraft())resumeChangedSession();return true;}
   const current=readOnboardingDraft();if(!current){await resumeClearedDraft();return true;}
   if(JSON.stringify(current)!==JSON.stringify(working))return preserveChangedDraft();
   if(saved?.archived)throw new Error('Ezt a hirdetést már törölted.');
   // Persist the actual property ID before uploading even its first photo.
   if(working.kind==='property'&&sessionModel.mode!=='api'&&saved?.photoSlots==null)saved={...saved,ownerId:next.user.id,photoCapacity:10,photoSlots:[]};
   if(working.kind==='property')working=saveDraft(acknowledgeDraftCreation(current,saved.id,{purchaseId:saved.pendingPhotoPurchaseIds?.[0]||null,property:saved}));
  }
  if(working.kind==='property'&&routeLocation.hash!==route)return true;
  if(working.kind==='property'){
   for(let remaining=0;working.phase==='awaiting-photo-payment'&&remaining<100;remaining++){
    const receipt=await sessionModel.getPhotoPurchase(working.savedEntityId,working.photoPurchaseId);
    if(!sameSession()||routeLocation.hash!==route)return true;
    if(receipt.purchase.status!=='active'){
     photoProgress.clear();showOnboardingPhotoPayment(working,receipt);return true;
    }
    const current=readOnboardingDraft();if(!current||JSON.stringify(current)!==JSON.stringify(working))return preserveChangedDraft();
    working=saveDraft(acknowledgeDraftPhotoPayment(current,receipt));saved=receipt.property;
   }
   if(working.phase==='awaiting-photo-payment')throw new Error('Próbáld újra a fizetés ellenőrzését.');
   if(!working.activePhotoSlots){
    const existing=saved||next.properties?.find(property=>property.id===working.savedEntityId);
    if(!existing)throw new Error('A hirdetés adatai most nem tölthetők be. Próbáld újra.');
    working=saveDraft(acknowledgeDraftCreation(working,working.savedEntityId,{property:existing}));
   }
   if(!working.photoData){
    const source=working.completedData;
    const purchasedCapacity=working.activePhotoCapacity;
    photoReceipt=await prepareStoredPropertyPhotos(working.photoScopeId||working.id,{images:source.images||[],photoCapacity:purchasedCapacity,basePhotoCapacity:purchasedCapacity,photoSlots:working.activePhotoSlots,propertyId:working.savedEntityId,ownerKey:next.user.id,allowOwnerChange:true,
     cancelUpload:(assetId,options)=>sessionModel.cancelPropertyPhotoUpload(assetId,options),
     upload:(bundle,options)=>sessionModel.uploadPropertyPhoto?sessionModel.uploadPropertyPhoto(bundle,options):Promise.reject(new Error('A fájlfeltöltéshez nyisd meg a bejelentkezett API-tesztoldalt.')),
     isCurrent:()=>sameSession()&&routeLocation.hash===route,onProgress:value=>photoProgress.update(value)});
    if(!sameSession()||routeLocation.hash!==route)return true;
    const current=readOnboardingDraft();if(!current||JSON.stringify(current)!==JSON.stringify(working))return preserveChangedDraft();
    working=saveDraft(prepareDraftPhotos(current,{...photoReceipt,photoPurchaseCredits:0}));
   }
   // A lost update acknowledgement retries the same attachment on the same
   // property, without repeating creation, uploads or paid-image purchases.
   if(working.photoData.images.length||working.photoData.photoCapacity>10){
    photoProgress.saving();onboardingSavePage(working,next.user);
    savePanel=document.getElementById('onboarding-save-panel');
    saved=await sessionModel.attachPropertyPhotos(working.savedEntityId,{images:working.photoData.images});
   }
   saved=saved||{...working.completedData,...working.photoData,id:working.savedEntityId,ownerId:next.user.id};
  }
  if(!sameSession()){if(!await resumeClearedDraft())resumeChangedSession();return true;}
  const current=readOnboardingDraft();if(!current){await resumeClearedDraft();return true;}
  if(JSON.stringify(current)!==JSON.stringify(working)||current.ownerId!==next.user.id)return preserveChangedDraft();
  const saving=working;
  clearDraft(saving.id);if(saving.kind==='property')await commitStoredPropertyPhotos(saving.photoScopeId||saving.id,{ownerKey:next.user.id,...(Number.isInteger(photoReceipt?.revision)?{revision:photoReceipt.revision}:{})}).catch(()=>{});onboardingSaveError='';onboardingValidationError=false;
  if(routeLocation.hash!==route)return true;
  clearOnboardingPhotoPayment();
  if(!saving.editingExisting)pendingOnboardingCreated={kind:saving.kind,entity:saved,ownerId:next.user.id,model:sessionModel,sessionKey};
  if(editorScope&&(routeLocation.hash!==route||document.getElementById('onboarding-save-panel')!==savePanel))return true;
  page=saving.kind==='search'?'searches':'properties';routeLocation.hash=page;
  await render();
  return true;
 }catch(error){
  if(routeLocation.hash!==route){if(sameSession())onboardingSaveError=error.message||'Próbáld újra.';return true;}
  if(editorScope&&readOnboardingDraft()?.phase==='editing'){
   if(!sameAuthenticatedSession()||!editorScope.current())return true;
   if(error.status===401){const latest=readOnboardingDraft();if(latest?.id===draft.id)saveDraft(prepareDraftForAuth(latest));await expireSession(error.message);return true;}
   const status=document.getElementById('editor-save-status');if(status){status.hidden=false;status.classList.add('is-error');status.setAttribute('role','alert');status.textContent=`A mentés nem sikerült. ${error.message||'Próbáld újra.'}`;}if(error.status===402)openCreditsNeeded({cost:error.photoCredits??1,forPhotos:true});return true;
  }
  if(!sameSession()){if(!editorScope)resumeChangedSession();return true;}if(error.status===401){onboardingSaveError='';await expireSession(error.message);return true;}const latest=readOnboardingDraft();if(!latest||latest.id!==draft.id)return preserveChangedDraft();onboardingSaveError=error.message||'A mentés most nem sikerült.';onboardingSavePage(readOnboardingDraft()||draft,landingSessionState()?.user,onboardingSaveError);if(error.status===402)openCreditsNeeded({cost:error.photoCredits??1,forPhotos:true});return true;
 }finally{photoProgress.clear();if(onboardingSaveAttempt===attempt){onboardingSaveAttempt=null;onboardingSaving=false;}if(directForm&&document.getElementById('entity-form')===directForm){directForm.inert=false;directForm.removeAttribute('aria-busy');directButtons.forEach((button,index)=>{button.disabled=false;button.innerHTML=directLabels[index];});}}
}
function showOnboardingCreated(){
 const pending=pendingOnboardingCreated;if(!pending)return;
 if(model!==pending.model||onboardingSessionKey()!==pending.sessionKey||state?.user?.id!==pending.ownerId){pendingOnboardingCreated=null;return;}
 const destination=pending.kind==='search'?'searches':'properties';
 if(feedbackPrompt||page!==destination||routeLocation.hash!=='#'+destination)return;
 pendingOnboardingCreated=null;
 if(pending.kind==='search'){toast('A keresésedet elmentettük.');openSearchCreated(pending.entity);}else openPropertyCreated(pending.entity);
}
function openPropertyCreated(property){openModal(`<div class="eyebrow">Sikeres mentés</div><h2>Elkészült az ingatlanhirdetésed.</h2><p class="modal-description">Elmentettük a(z) <strong>${esc(property.title)}</strong> hirdetésedet. Fedezd fel az érdeklődő keresőket! A gombbal ezt az ingatlant aktiválod.</p><div class="modal-actions search-created-actions"><button class="btn btn-outline" data-action="close">Később</button><button class="btn btn-orange" data-action="discover-property" data-id="${esc(property.id)}">${icon('compass')}Keresők felfedezése</button></div>`);}
async function resumeOnboardingSession(event){
 if(ownedEditorRoute()||entryDraftAuthPaused()||!mayResumeOnboarding())return;
 const draft=readOnboardingDraft();invalidateReplacedOnboardingWork(draft);
 if(!draft){const pending=onboardingPhotoPayment;if(pending&&pending.model===model&&pending.session===onboardingSessionKey()&&pending.route===routeLocation.hash&&document.getElementById('onboarding-payment-panel')===pending.panel){clearOnboardingPhotoPayment();page='properties';routeLocation.hash='properties';await render();}return;}
 if(draft.phase==='editing'){if(!ownedEditorRoute()&&isOnboarding()&&onboardingRenderedDraft&&onboardingRenderedDraft!==JSON.stringify(draft)){cleanupPublicEditor();document.getElementById('app').innerHTML='';onboardingPage();}return;}
 if(onboardingSaving)return;
 if(event?.type==='storage'&&event.key&&![API_CONFIG_KEY,DRAFT_STORAGE_KEY].includes(event.key))return;
 try{const current=getModel();if(!current)return;model=current;if(onboardingSaveError&&event?.type!=='storage')return;await completeOnboardingDraft();}catch(error){authMessage=error.message||'A munkamenet nem tölthető be.';}
}

const authDraftBaselines=new WeakMap();
const emailCodeGuardKey='otthonra.email-code-draft.v1';
let emailCodeView=null;
const emailVerificationPending=()=>model?.verificationRequired===true;
const hasVerifiedSession=()=>!!model&&!emailVerificationPending();
const isPublicVerificationRoute=()=>isPublicLanding()||['#login','#register'].includes(routeLocation.hash)||isOnboarding()&&!ownedEditorRoute()||isMapSearch()||isMapView()||isPublicListing()||/^#campaign\/(seller|buyer)$/.test(routeLocation.hash);
function pendingEmailReceiptCurrent(owner,route){if(model!==owner||!owner?.verificationRequired||routeLocation.hash!==route)return false;try{const config=JSON.parse(onboardingSessionKey()||'null');return !!owner.token&&config?.token===owner.token&&config?.baseUrl===owner.baseUrl;}catch{return false;}}
function emailAuthNonce(){try{return globalThis.localStorage?.getItem(AUTH_ATTEMPT_KEY)||'';}catch{return '';}}
function clearEmailCodeGuard(){for(const storage of [globalThis.sessionStorage,globalThis.localStorage])try{storage?.removeItem(emailCodeGuardKey);}catch{}}
async function emailDraftPhotoSnapshot(draft){return JSON.stringify(draft?.kind==='property'?await inspectPropertyPhotoDraft(draft.photoScopeId||draft.id):null);}
async function rememberEmailCodeGuard(owner,draft,entryId=null){
 // This shared handoff is created only after authentication. It contains no
 // email, credential or link token; local photos stay in IndexedDB.
 const session=onboardingSessionKey(),authNonce=emailAuthNonce();let photos=null;
 try{photos=await emailDraftPhotoSnapshot(draft);}catch{}
 if(model!==owner||session!==onboardingSessionKey()||authNonce!==emailAuthNonce())return null;
 const entry=loadListingEntryIntent(),notification=loadEmailNotificationIntent();
 const value={version:2,id:globalThis.crypto?.randomUUID?.()||'handoff-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),accountId:owner.pendingUser?.id||owner.userId,baseUrl:owner.baseUrl,authNonce,draft:JSON.stringify(draft||null),photos,entryId:entryId||null,entry:entryId&&entry?.id===entryId?entry:null,notification,paused:entryDraftAuthPaused(),expiresAt:Date.now()+30*60000,claimed:null};
 for(const storage of [globalThis.sessionStorage,globalThis.localStorage])try{storage?.setItem(emailCodeGuardKey,JSON.stringify(value));}catch{}
 return value;
}
function validEmailCodeGuard(value,owner,{nonce=true}={}){
 return !!value&&[1,2].includes(value.version)&&typeof value.accountId==='string'&&value.accountId===(owner.pendingUser?.id||owner.userId)&&typeof value.draft==='string'&&value.draft.length<=500000&&Number.isFinite(value.expiresAt)&&value.expiresAt>Date.now()&&value.expiresAt<=Date.now()+30*60000&&(!value.entryId||typeof value.entryId==='string')&&(value.version===1||typeof value.id==='string'&&typeof value.authNonce==='string'&&value.baseUrl===owner.baseUrl&&(!nonce||value.authNonce===emailAuthNonce())&&!value.claimed);
}
function readEmailCodeGuard(owner){
 // Version 1 remains tab-local for existing code-entry sessions. Only the
 // authenticated, generation-bound version 2 may cross a tab boundary.
 for(const storage of [globalThis.localStorage,globalThis.sessionStorage])try{const value=JSON.parse(storage?.getItem(emailCodeGuardKey)||'null');if((storage!==globalThis.localStorage||value?.version===2)&&validEmailCodeGuard(value,owner))return value;}catch{}
 return null;
}
async function claimEmailCodeContinuation(view,accountId,baseline,photos,verifiedSession){
 const guard=view.guard;if(!guard){view.continuationClaimed=true;return baseline==='null';}
 const unchanged=guard.accountId===accountId&&guard.draft===baseline&&(guard.version===1?JSON.parse(guard.draft)?.kind!=='property':guard.photos!==null&&guard.photos===photos);
 if(guard.version===1){view.continuationClaimed=true;try{globalThis.sessionStorage?.removeItem(emailCodeGuardKey);}catch{}return unchanged;}
 const claim=async()=>{
  if(!emailCodeCurrent(view,{session:false})||onboardingSessionKey()!==verifiedSession||emailAuthNonce()!==view.authNonce)return false;
  try{
   const currentDraft=JSON.stringify(readOnboardingDraft()||null),currentPhotos=await emailDraftPhotoSnapshot(readOnboardingDraft());
   if(!emailCodeCurrent(view,{session:false})||onboardingSessionKey()!==verifiedSession||emailAuthNonce()!==view.authNonce)return false;
   const current=JSON.parse(globalThis.localStorage?.getItem(emailCodeGuardKey)||'null');
   if(!validEmailCodeGuard(current,{userId:accountId,baseUrl:view.model.baseUrl})||current.id!==guard.id||current.authNonce!==view.authNonce)return false;
   const claimed={...current,claimed:guard.id+'-confirmed'};globalThis.localStorage.setItem(emailCodeGuardKey,JSON.stringify(claimed));
   if(JSON.parse(globalThis.localStorage.getItem(emailCodeGuardKey)||'null')?.claimed!==claimed.claimed)return false;
   view.continuationClaimed=true;
   try{globalThis.sessionStorage?.removeItem(emailCodeGuardKey);}catch{}
   // Transfer only this account's captured public return intent. The receiving
   // tab never consumes an unrelated local draft as a notification side effect.
   if(current.notification)saveEmailNotificationIntent(current.notification);
   if(current.entry&&current.entry.id===current.entryId){saveListingEntryIntent(current.entry);pauseEntryDraftAuth(current.paused===true);}
   return unchanged&&currentDraft===baseline&&currentPhotos===photos;
  }catch{return false;}
 };
 // Shared localStorage is not an atomic claim. Without an available browser
 // lock, keep the verified session and local draft for explicit reopening.
 try{const locks=globalThis.navigator?.locks;if(typeof locks?.request!=='function')return false;return await locks.request('otthonra.email-confirmation.'+guard.id,claim);}catch{return false;}
}
function emailCodeCurrent(view,{session=true}={}){return emailCodeView===view&&model===view.model&&routeLocation.hash==='#verify-email'&&(!session||onboardingSessionKey()===view.session&&emailAuthNonce()===view.authNonce)&&document.getElementById('email-code-page')===view.panel&&document.querySelector('.modal')===view.modal;}
function retireSiblingEmailConfirmation(){
 const view=emailCodeView;if(!view||view.session===onboardingSessionKey()&&view.authNonce===emailAuthNonce())return false;
 view.token=null;emailCodeView=null;emailAuthReturn=true;
 try{globalThis.sessionStorage?.removeItem(emailCodeGuardKey);}catch{}
 clearEmailNotificationIntent();clearListingEntryIntent();pauseEntryDraftAuth(false);
 try{model=getModel();initError=null;}catch(error){model=null;initError=error.message;}
 return true;
}
function openEmailCodePage(route=null){if(workspaceCacheModel||state)clearPrivateWorkspace();history.replaceState(null,'','/'+(location.search||'')+'#verify-email');showEmailCodePage(route);}
function showEmailCodePage(route=null){
 emailAuthReturn=true;const session=onboardingSessionKey();
 if(!emailCodeView||emailCodeView.model!==model||emailCodeView.session!==session){emailCodeView={model,session,authNonce:emailAuthNonce(),guard:readEmailCodeGuard(model||{}),token:route?.token||null,invalidLink:route?.invalid===true,verified:!!model&&!emailVerificationPending(),panel:null,modal:document.querySelector('.modal'),pending:false,wasAway:false,clipboardPending:false};}
 const view=emailCodeView;if(route?.token){view.token=route.token;view.invalidLink=false;view.panel=null;}else if(route?.invalid){view.invalidLink=true;view.panel=null;}
 if(view.panel&&document.getElementById('email-code-page')===view.panel)return;
 document.title='Email-cím megerősítése · lakáspiac.com';document.querySelector('meta[name="robots"]')?.setAttribute('content','noindex, nofollow');document.getElementById('app').innerHTML=`<main class="auth-main" id="email-code-page">${siteBrandMarkup()}${emailVerificationMarkup({verified:view.verified===true,pending:emailVerificationPending(),email:model?.pendingUser?.email||'',deliveryAvailable:model?.deliveryAvailable===true,link:!!view.token,invalidLink:view.invalidLink,canConfirm:model?.mode==='api'})}</main>`;view.panel=document.getElementById('email-code-page');
 if(!view.token&&!view.invalidLink&&model?.mode==='api'&&(!model.pendingUser?.email||model.deliveryAvailable!==true)&&!view.statusRead&&typeof model.getEmailVerificationStatus==='function'){
  view.statusRead=true;void model.getEmailVerificationStatus().then(status=>{if(!emailCodeCurrent(view))return;const previous=document.getElementById('email-verification-code')?.value||'';model.deliveryAvailable=status.deliveryAvailable;if(model.verificationRequired&&status.verificationRequired)model.pendingUser={id:model.pendingUser?.id||model.userId,email:status.email};view.verified=status.emailVerified;view.panel=null;showEmailCodePage();const input=document.getElementById('email-verification-code');if(input)input.value=previous;}).catch(error=>{if(emailCodeCurrent(view)){const box=document.getElementById('email-code-error');if(box)box.textContent=error.message||'A megerősítés állapota most nem tölthető be.';}});
 }
 const form=document.getElementById(view.token?'email-verification-link-form':'email-verification-form');if(!form)return;decorateRequiredFields(form);
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(!emailCodeCurrent(view)||view.pending||!view.token&&!emailVerificationPending())return;if(form.reportValidity?.()===false)return;
  const code=view.token?'':String(new FormData(form).get('code')||'').trim(),input=document.getElementById('email-verification-code'),errorBox=document.getElementById('email-code-error'),button=form.querySelector('button[type="submit"]');
  if(!view.token&&!/^[0-9]{6}$/.test(code)){input?.setCustomValidity?.('Add meg a hatjegyű megerősítő kódot.');input?.reportValidity?.();return;}input?.setCustomValidity?.('');if(errorBox)errorBox.textContent='';view.pending=true;if(button)button.disabled=true;
  const baseline=JSON.stringify(readOnboardingDraft()||null),accountId=model.pendingUser?.id||model.userId;
  try{
   let photos=null;try{photos=await emailDraftPhotoSnapshot(readOnboardingDraft());}catch{}
   if(!emailCodeCurrent(view))return;
   const receipt=await(view.token?view.model.verifyEmailLink(view.token):view.model.verifyEmailCode(code));if(!emailCodeCurrent(view,{session:false})||receipt?.verified!==true||receipt.model!==view.model)return;
   if(accountId&&receipt.user?.id!==accountId)throw new Error('A munkamenet időközben megváltozott. Jelentkezz be újra.');
   const verifiedSession=onboardingSessionKey();view.session=verifiedSession;view.verified=true;let finalPhotos=null;try{finalPhotos=await emailDraftPhotoSnapshot(readOnboardingDraft());}catch{}
   if(!emailCodeCurrent(view,{session:false})||onboardingSessionKey()!==verifiedSession||emailAuthNonce()!==view.authNonce)return;
   const guard=view.guard,claimed=await claimEmailCodeContinuation(view,receipt.user.id,baseline,finalPhotos,verifiedSession),unchanged=JSON.stringify(readOnboardingDraft()||null)===baseline&&photos===finalPhotos&&claimed;
   if(!emailCodeCurrent(view)||onboardingSessionKey()!==verifiedSession)return;
   if(!view.continuationClaimed){clearEmailNotificationIntent();clearListingEntryIntent();pauseEntryDraftAuth(false);}
   view.token=null;emailAuthReturn=false;emailCodeView=null;
   if(emailNotificationAuthHandoffPending())busy=false;
   if(await resumeEmailNotificationAfterAuth())return;
   if(guard?.entryId){history.replaceState(null,'','/'+(location.search||'')+'#login');if(await resumeListingEntryAfterAuth(guard.entryId))return;}
   if(!unchanged){emailAuthReturn=true;authMessage='Az email-címedet megerősítetted. A piszkozat megmaradt; a mentéshez nyisd meg újra.';routeLocation.hash='login';authMode='login';authPage();return;}
   if(await completeOnboardingDraft())return;page='discover';routeLocation.hash='discover';await render();
  }catch(error){if(!emailCodeCurrent(view,{session:false}))return;if(errorBox){errorBox.textContent=error.message||'A megerősítés nem sikerült. Próbáld újra.';errorBox.focus?.({preventScroll:true});}}
  finally{view.pending=false;if(button)button.disabled=false;}
 });
 document.getElementById('email-verification-code')?.addEventListener('input',event=>event.currentTarget.setCustomValidity?.(''));
}
async function pasteEmailCode(){
 const view=emailCodeView,input=document.getElementById('email-verification-code'),status=document.getElementById('email-code-status');if(!view||!input||!emailCodeCurrent(view))return;const before=input.value;
 try{if(typeof navigator?.clipboard?.readText!=='function')throw new Error('clipboard');const value=String(await navigator.clipboard.readText()).replace(/\s/g,'');if(!emailCodeCurrent(view)||input!==document.getElementById('email-verification-code')||input.value!==before)return;if(!/^[0-9]{6}$/.test(value))throw new Error('code');input.value=value;input.setCustomValidity?.('');input.focus?.();if(status)status.textContent='';}
 catch{if(emailCodeCurrent(view)&&status)status.textContent='Illeszd be a hatjegyű kódot a mezőbe a szokásos beillesztéssel.';}
}
function emailClipboardReturnReady(view,input){return emailCodeCurrent(view)&&!view.pending&&!view.token&&emailVerificationPending()&&document.visibilityState==='visible'&&document.hasFocus?.()===true&&input===document.getElementById('email-verification-code')&&input.value==='';}
async function fillEmailCodeOnReturn(){
 const view=emailCodeView,input=document.getElementById('email-verification-code');
 if(!view?.wasAway||view.clipboardPending||!input||!emailClipboardReturnReady(view,input))return;
 // Querying permission never asks the user. Browsers without this capability
 // retain the explicit Beillesztés button and native one-time-code support.
 view.wasAway=false;view.clipboardPending=true;
 try{
  if(typeof navigator?.permissions?.query!=='function'||typeof navigator?.clipboard?.readText!=='function')return;
  const permission=await navigator.permissions.query({name:'clipboard-read'});
  if(permission?.state!=='granted'||!emailClipboardReturnReady(view,input))return;
  const code=String(await navigator.clipboard.readText()).replace(/\s/g,'');
  if(emailClipboardReturnReady(view,input)&&/^[0-9]{6}$/.test(code)){input.value=code;input.setCustomValidity?.('');}
 }catch{}finally{view.clipboardPending=false;}
}
async function resendEmailCode(target){
 const view=emailCodeView,status=document.getElementById('email-code-status'),errorBox=document.getElementById('email-code-error');if(!view||!emailCodeCurrent(view)||target.disabled)return;target.disabled=true;
 try{const receipt=await view.model.resendEmailVerification();if(!emailCodeCurrent(view))return;if(status)status.textContent=receipt.deliveryAvailable?'Elküldtük az új megerősítő kódot.':'A levélküldés ebben a környezetben még nincs bekapcsolva.';}
 catch(error){if(emailCodeCurrent(view)&&errorBox)errorBox.textContent=error.message||'Az új kód kérése nem sikerült.';}
 finally{if(emailCodeCurrent(view))target.disabled=false;}
}

let emailActionView=null,emailAuthReturn=false,emailSettingsCache=null;
const isEmailAccountRoute=()=>!!parseEmailRoute(routeLocation.hash);
function retireEmailAction(){emailActionView?.controller?.abort();emailActionView=null;}
function emailActionCurrent(view){return emailActionView===view&&routeLocation.hash===view.route&&model===view.model&&onboardingSessionKey()===view.session&&document.getElementById('email-action-panel-root')===view.panel&&document.querySelector('.modal')===view.modal;}
function showEmailAccountPage(route,{force=false}={}){
 const hash=routeLocation.hash,session=onboardingSessionKey();emailAuthReturn=true;
 if(!emailActionView||emailActionView.route!==hash||emailActionView.model!==model||emailActionView.session!==session){retireEmailAction();emailActionView={...route,route:hash,model,session,status:'',error:'',email:'',controller:null,pending:false,panel:null,modal:document.querySelector('.modal')};}
 const view=emailActionView;if(!force&&view.panel&&document.getElementById('email-action-panel-root')===view.panel)return;
 document.title='Fiók · lakáspiac.com';document.querySelector('meta[name="robots"]')?.setAttribute('content','noindex, nofollow');
 if(!hosted&&model?.mode!=='api')view.status='unavailable';
 document.getElementById('app').innerHTML=`<main class="auth-main" id="email-action-panel-root">${siteBrandMarkup()}${emailActionMarkup(view)}</main>`;view.panel=document.getElementById('email-action-panel-root');
 const form=document.getElementById('email-action-form');if(!form)return;decorateRequiredFields(form);
 document.getElementById('email-action-address')?.addEventListener('input',event=>{view.email=event.currentTarget.value;});
 const repeat=document.getElementById('email-action-repeat'),password=document.getElementById('email-action-password');
 const validateRepeat=()=>repeat?.setCustomValidity?.(repeat.value&&repeat.value!==password?.value?'A két jelszó nem egyezik.':'');
 repeat?.addEventListener('input',validateRepeat);password?.addEventListener('input',validateRepeat);
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(!emailActionCurrent(view)||view.pending)return;validateRepeat();if(form.reportValidity?.()===false)return;
  const data=Object.fromEntries(new FormData(form)),errorBox=document.getElementById('email-action-error'),button=form.querySelector('button[type="submit"]');
  if(view.mode==='reset-password'&&String(data.password||'')!==String(data.repeatPassword||'')){repeat?.setCustomValidity?.('A két jelszó nem egyezik.');repeat?.reportValidity?.();return;}
  view.email=String(data.email||view.email||'');view.error='';if(errorBox)errorBox.textContent='';view.pending=true;if(button)button.disabled=true;
  const controller=typeof AbortController==='function'?new AbortController():null;view.controller=controller;
  const body=view.mode==='forgot-password'?{email:view.email}:view.mode==='reset-password'?{token:view.token,password:String(data.password||'')}:{token:view.token};
  try{
   const receipt=await requestAccountEmailAction(view.mode,body,controller?{signal:controller.signal}:{});if(!emailActionCurrent(view))return;
   view.status=view.mode==='forgot-password'?(receipt.deliveryAvailable?'sent':'unavailable'):'success';view.token=null;
   if(routeLocation.hash.includes('?')){view.route='#'+view.mode;history.replaceState(null,'','/'+(location.search||'')+view.route);}
   showEmailAccountPage({mode:view.mode,token:null},{force:true});
  }catch(error){if(!emailActionCurrent(view)||controller?.signal.aborted||error.name==='AbortError'||error.code==='API_READ_CANCELLED')return;view.error=error.message||'A művelet nem sikerült. Próbáld újra.';if(errorBox){errorBox.textContent=view.error;errorBox.focus?.({preventScroll:true});}}
  finally{view.pending=false;if(button)button.disabled=false;}
 });
}
function currentEmailSettings(cache=emailSettingsCache){return !!cache&&cache===emailSettingsCache&&model===cache.model&&onboardingSessionKey()===cache.session&&state?.user?.id===cache.userId&&state.user.email===cache.email;}
function ownerEmailSettingsMarkup(){
 if(model?.mode!=='api')return '<section class="panel settings-panel" id="email-settings-panel"><h3>Emailes értesítések</h3><p>A levélküldés demó módban nem érhető el.</p></section>';
 const cache=currentEmailSettings()?emailSettingsCache:null;
 return emailSettingsMarkup({settings:cache?.settings?{...cache.settings,preferences:cache.draft||cache.settings.preferences}:null,error:cache?.error||'',loading:cache?.loading});
}
function bindEmailSettings(){
 if(page!=='settings'||isEmailAccountRoute()||!document.getElementById('email-settings-panel')||model?.mode!=='api')return;
 if(!currentEmailSettings()){emailSettingsCache?.controller?.abort();emailSettingsCache={model,session:onboardingSessionKey(),userId:state.user.id,email:state.user.email,settings:null,draft:null,revision:0,loading:false,error:'',controller:null};}
 const cache=emailSettingsCache,form=document.getElementById('email-preferences-form');
 if(form&&!form.dataset.emailBound){form.dataset.emailBound='true';const dirty=()=>{cache.draft=Object.fromEntries(EMAIL_NOTIFICATION_OPTIONS.map(({key})=>[key,!!form.querySelector(`[data-email-preference="${key}"]`)?.checked]));cache.revision++;form.dataset.unsaved='true';workspaceDirtyVersion++;};form.addEventListener('change',dirty);form.addEventListener('input',dirty);form.addEventListener('submit',event=>saveEmailPreferences(event,cache));}
 if(!cache.settings&&!cache.error&&!cache.loading)void loadOwnerEmailSettings();
}
async function loadOwnerEmailSettings({retry=false}={}){
 if(!currentEmailSettings()||page!=='settings'||emailSettingsCache.loading)return;
 const cache=emailSettingsCache;if(cache.settings&&!retry)return;cache.loading=true;cache.error='';const flight={};cache.flight=flight;const controller=typeof AbortController==='function'?new AbortController():null;cache.controller=controller;
 const panel=document.getElementById('email-settings-panel'),route=routeLocation.hash;
 try{const settings=normalizeEmailSettings(await cache.model.getEmailSettings(controller?{signal:controller.signal}:{}));if(!currentEmailSettings(cache)||page!=='settings'||routeLocation.hash!==route||document.getElementById('email-settings-panel')!==panel)return;cache.settings=settings;if(!cache.draft)cache.draft={...settings.preferences};}
 catch(error){if(error.code==='EMAIL_VERIFICATION_REQUIRED'&&pendingEmailReceiptCurrent(cache.model,route)){showEmailVerificationRequired();return;}if(!currentEmailSettings(cache)||page!=='settings'||routeLocation.hash!==route||controller?.signal.aborted||error.code==='API_READ_CANCELLED')return;if(error.code==='EMAIL_VERIFICATION_REQUIRED'){showEmailVerificationRequired();return;}if(hosted&&error.status===401){await expireSession(error.message);return;}cache.error=error.message||'Az emailbeállítások most nem tölthetők be.';}
 finally{if(cache.flight!==flight)return;cache.loading=false;if(currentEmailSettings(cache)&&page==='settings'&&routeLocation.hash===route&&document.getElementById('email-settings-panel')===panel){document.getElementById('email-settings-container').innerHTML=ownerEmailSettingsMarkup();bindEmailSettings();}}
}
async function saveEmailPreferences(event,cache){
 event.preventDefault();const form=event.currentTarget;if(!currentEmailSettings(cache)||page!=='settings'||document.getElementById('email-preferences-form')!==form||form.dataset.saving==='true')return;
 const preferences=Object.fromEntries(EMAIL_NOTIFICATION_OPTIONS.map(({key})=>[key,!!form.querySelector(`[data-email-preference="${key}"]`)?.checked])),revision=cache.revision,route=routeLocation.hash,button=form.querySelector('button[type="submit"]'),errorBox=document.getElementById('email-settings-error'),status=document.getElementById('email-settings-status');cache.draft={...preferences};form.dataset.saving='true';if(button)button.disabled=true;if(errorBox)errorBox.textContent='';
 const current=()=>currentEmailSettings(cache)&&page==='settings'&&routeLocation.hash===route&&document.getElementById('email-preferences-form')===form;
 try{const receipt=normalizeEmailSettings(await cache.model.updateEmailSettings(preferences));if(!current())return;cache.settings=receipt;if(cache.revision===revision){cache.draft={...receipt.preferences};form.dataset.unsaved='';}if(status)status.textContent='Elmentettük az emailértesítéseid beállításait.';}
 catch(error){if(error.code==='EMAIL_VERIFICATION_REQUIRED'&&pendingEmailReceiptCurrent(cache.model,route)){showEmailVerificationRequired();return;}if(!current())return;if(error.code==='EMAIL_VERIFICATION_REQUIRED'){showEmailVerificationRequired();return;}if(hosted&&error.status===401){await expireSession(error.message);return;}if(errorBox)errorBox.textContent=error.message||'A beállítások mentése nem sikerült.';}
 finally{form.dataset.saving='';if(button)button.disabled=false;}
}
function showEmailVerificationRequired(){
 if(emailVerificationPending()){clearPrivateWorkspace();openEmailCodePage();return;}
 openModal('<h2>Erősítsd meg az email-címedet.</h2><p>A kapcsolatfelvételhez előbb erősítsd meg az email-címedet a kapott kóddal.</p><p id="email-verification-status" class="detail-copy" role="status"></p><div class="modal-actions"><a class="btn btn-dark" href="#verify-email">Email-cím megerősítése</a><button class="btn btn-outline" data-page="settings">Emailbeállítások</button><button class="btn btn-outline" data-action="close">Később</button></div>');
}
async function resendOwnerEmailVerification(target){
 const owner=model,session=onboardingSessionKey(),route=routeLocation.hash,modal=document.querySelector('.modal'),form=document.getElementById('email-preferences-form'),cache=emailSettingsCache;
 const current=()=>model===owner&&session===onboardingSessionKey()&&routeLocation.hash===route&&document.querySelector('.modal')===modal&&(!form||document.getElementById('email-preferences-form')===form);
 const status=document.getElementById(modal?'email-verification-status':'email-settings-status'),errorBox=document.getElementById('email-settings-error');if(target.disabled)return;target.disabled=true;
 try{if(owner?.mode!=='api'||typeof owner.resendEmailVerification!=='function')throw new Error('A levélküldés demó módban nem érhető el.');const receipt=await owner.resendEmailVerification();if(!current())return;if(status)status.textContent=receipt.deliveryAvailable?'Elküldtük a megerősítő levelet.':'A levélküldés ebben a környezetben még nincs bekapcsolva.';if(cache&&currentEmailSettings(cache)&&receipt.deliveryAvailable===false&&cache.settings)cache.settings.deliveryAvailable=false;}
 catch(error){if(!current())return;if(errorBox)errorBox.textContent=error.message||'A levélküldés nem sikerült.';else if(status)status.textContent=error.message||'A levélküldés nem sikerült.';}
 finally{if(current())target.disabled=false;}
}

function authPage(){cancelLandingReadIfAway();
 cleanupPublicEditor();
 let draft=entryDraftAuthPaused()||emailNotificationAuthHandoffPending()?null:readOnboardingDraft();const registering=authMode==='register';
 document.title=`${registering?'Regisztráció':'Bejelentkezés'} · lakáspiac.com`;
 document.getElementById('app').innerHTML=`<main class="auth-main">${siteBrandMarkup()}<button class="auth-back" data-action="landing">← Vissza a kezdőoldalra</button><div class="notice" style="margin:24px 0">${icon('shield')}<strong>${esc(environmentLabel())}</strong>${hostedTest?' · Kipróbálásra szánt környezet.':''}</div><form class="panel settings-panel" id="hosted-auth-form">${onboardingAuthNotice(draft)}<h1 style="font-size:25px;margin-bottom:12px">${registering?'Hozd létre a fiókodat.':'Jelentkezz be a lakáspiac.com-ra.'}</h1>${registering?'':'<p class="detail-copy">Folytasd ott, ahol abbahagytad: a mentett kereséseid és ingatlanjaid várnak.</p>'}${registering?nameFields({}, {registration:true}):''}${registering?privateField('email','E-mail-cím','','email','required autocomplete="username" placeholder="pl. pelda@example.com"'):field('email','E-mail-cím','','email','required autocomplete="username" placeholder="pl. pelda@example.com"')}${field('password','Jelszó','','password','required minlength="6" maxlength="128" placeholder="Legalább 6 karakter" autocomplete="'+(registering?'new-password':'current-password')+'"')}${registering?phoneField('phone','',{inlinePrivacy:true})+registrationPrivacyNotice()+accountTypeSelect():''}${!registering&&hosted?'<p class="detail-copy"><a class="listing-title-link" href="#forgot-password">Elfelejtetted a jelszavad?</a></p>':''}<p id="auth-error" class="auth-error" role="alert" tabindex="-1">${esc(authMessage||initError||'')}</p><button class="btn btn-dark btn-full" type="submit">${registering?'Fiók létrehozása':'Bejelentkezés'}</button><button class="btn ${registering?'btn-outline':'btn-orange'} btn-full" style="margin-top:12px" type="button" data-action="auth-mode" data-mode="${registering?'login':'register'}">${registering?'Már van fiókom':'Új fiókot hozok létre'}</button></form>${registering?'<p class="auth-required-legend"><span class="required-marker" aria-hidden="true">*</span>: kötelezően kitöltendő mező</p>':''}</main>`;
 decorateRequiredFields(document.getElementById('hosted-auth-form'));bindPhoneValidation(document.getElementById('f-phone'));
 const authForm=document.getElementById('hosted-auth-form');authDraftBaselines.set(authForm,draft);
 authForm.addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;
  const form=e.currentTarget,data=Object.fromEntries(new FormData(form)),button=form.querySelector?.('button[type="submit"]'),errorBox=document.getElementById('auth-error');
  draft=authDraftBaselines.get(form);
  const submission={form,draftId:draft?.id,entryId:loadListingEntryIntent()?.id};authSubmission=submission;
  if(button)button.disabled=true;if(errorBox)errorBox.textContent='';busy=true;
  try{
   if(registering&&!String(data.phone||'').trim())throw new Error('Add meg a telefonszámodat.');
   // Authentication does not modify or claim the local draft.
   const registration=registering?{...normalizeUserNames(data,{strict:true}),phone:normalizeHungarianPhone(data.phone),accountType:normalizeAccountType(data.accountType||'private',{strict:true})}:undefined;
   if(draft&&['awaiting-auth','saving','awaiting-photo-payment','uploading-photos'].includes(draft.phase)){
    const latest=readOnboardingDraft();
    if(!latest||JSON.stringify(latest)!==JSON.stringify(draft))throw new Error('A piszkozat időközben másik lapon megváltozott. Nyisd meg újra a regisztrációt.');
   }
   const connected=await connectApi(location.origin,data.email,data.password,registration);
   if(authSubmission!==submission||document.getElementById('hosted-auth-form')!==form||!['#login','#register'].includes(routeLocation.hash))return;
   model=connected;authMessage='';initError=null;
   if(emailVerificationPending()){await rememberEmailCodeGuard(model,draft,submission.entryId);if(authSubmission!==submission||document.getElementById('hosted-auth-form')!==form||!['#login','#register'].includes(routeLocation.hash))return;emailAuthReturn=true;openEmailCodePage();return;}
   clearEmailCodeGuard();emailAuthReturn=false;
   if(emailNotificationAuthHandoffPending())busy=false;
   if(await resumeEmailNotificationAfterAuth())return;
   if(submission.entryId&&await resumeListingEntryAfterAuth(submission.entryId))return;
   // A sibling tab may replace the draft while authentication is in flight.
   // Never silently submit that different draft with this form's credentials.
   const authenticatedDraft=entryDraftAuthPaused()?null:readOnboardingDraft();
   if(JSON.stringify(authenticatedDraft)!==JSON.stringify(draft))throw new Error('A piszkozat időközben másik lapon megváltozott. Nyisd meg újra a menteni kívánt piszkozatot.');
   if(await completeOnboardingDraft())return;
   page='discover';tab='recommended';imageIndex=0;routeLocation.hash='discover';await render();
  }catch(error){
   if(authSubmission===submission&&error.code!=='AUTH_ATTEMPT_SUPERSEDED'){
    if(document.getElementById('hosted-auth-form')===form&&errorBox){errorBox.textContent=error.message||'A bejelentkezés nem sikerült.';errorBox.focus?.({preventScroll:true});errorBox.scrollIntoView?.({block:'nearest'});}
   }
  }finally{if(authSubmission===submission){authSubmission=null;busy=false;}if(button)button.disabled=false;}
 });
}

function normalizeFeedbackPrompt(value){return value&&Object.hasOwn(value,'feedbackPrompt')?value.feedbackPrompt:value||null;}
function clearSellerFeedbackUi(){feedbackPrompt=null;deferredFeedbackPrompt=null;insightsData=null;impressionObserver?.disconnect();impressionObserver=null;recordedImpressions.clear();}
function feedbackPackageStatus(item){return item?.status==='completed'?'Teljesült':item?.status==='expired'?'Lezárult':'Aktív';}
function statisticsTitle(profile=state?.active){return profile?.kind==='property'?'Statisztikák és visszajelzések':'Statisztikák';}
function activeInsightsProfile(snapshot=state){
 const active=snapshot?.active;if(!['property','search'].includes(active?.kind)||!active.id)return null;
 const entity=(active.kind==='property'?snapshot.properties:snapshot.searches)?.find(item=>item.id===active.id&&item.ownerId===snapshot.user?.id&&!item.archived);
 return entity?{kind:active.kind,id:active.id,entity}:null;
}
function checkedInsightsData(value,profile){
 const key=profile.kind==='property'?'propertyId':'searchRequestId',otherKey=profile.kind==='property'?'searchRequestId':'propertyId';
 if(!value||typeof value!=='object'||value[key]&&value[key]!==profile.id||value[otherKey])throw new Error('Az aktív profil statisztikái nem olvashatók.');
 return {...value,[key]:profile.id};
}
function readProfileInsights(owner,profile,options={}){
 const read=profile?.kind==='property'?owner.getPropertyInsights:owner.getSearchInsights;
 return profile&&typeof read==='function'?read.call(owner,profile.id,options):Promise.resolve(null);
}
function insightStatsMarkup(stats,kind){
 const property=kind==='property',stat=(label,value,unit,copy)=>`<article class="panel insight-stat"><p>${label}</p><strong>${num(value)}<small>${unit}</small></strong>${copy?`<span>${copy}</span>`:''}</article>`;
 const matchRate=Number(stats.uniqueViewers)>0?stat('Párosítási arány',stats.matchRate||0,'%',`${num(stats.matchedViewers||0)} megtekintővel kölcsönös az érdeklődés.`):'<article class="panel insight-stat"><p>Párosítási arány</p><strong>–</strong><span>Még nincs mért megtekintés.</span></article>';
 return `<div class="insight-stats">${stat('Látták',stats.uniqueViewers||0,' ember',property?'Egy kereső egyszer számít.':'Egy eladó egyszer számít.')}${stat('Kedvelték',(property?stats.buyerLikes:stats.sellerLikes)||0,property?' kereső':' eladó',property?'Az ingatlan iránt érdeklődők.':'Ezek az eladók érdeklődtek a keresésed iránt.')}${stat(property?'Kedvelt keresések':'Kedvelt ingatlanok',(property?stats.sellerLikes:stats.buyerLikes)||0,property?' keresés':' ingatlan',property?'Ennyi kereséshez ajánlottad.':'Ennyi ingatlannál jelezted az érdeklődésedet.')}${matchRate}</div>`;
}
function propertyInsightsPage(){
 const profile=activeInsightsProfile(),property=profile?.entity;
 if(!profile)return empty('Válassz aktív ingatlant vagy keresést.','Az éppen aktív profilod statisztikáit itt követheted.','chart','Profil kiválasztása','activate');
 const identity=profile.kind==='property'?'propertyId':'searchRequestId',heading=`<div class="insights-toolbar"><div class="insights-property-heading"><div><h2>${esc(property.title)}</h2><p>${esc(locationLabel(property))}</p></div><span class="tag">${icon('lock')}Csak neked látható</span></div><button class="btn btn-outline" data-action="insights-refresh">${icon('clock')}Frissítés</button></div>`;
 if(!insightsData||insightsData[identity]!==profile.id)return `<section class="panel insights-empty">${heading}<p role="status">${workspaceLoading?'Statisztikák betöltése…':'Az aktív profil statisztikái még nem érhetők el.'}</p></section>`;
 const stats=insightsData.stats||{},feedback=insightsData.feedback||{total:0,items:[],reasonCounts:[]},current=insightsData.activePackage,packages=insightsData.packages||[];
 if(profile.kind==='search')return `<section class="search-insights" data-search-id="${esc(profile.id)}">${heading}${insightStatsMarkup(stats,'search')}</section>`;
 const reasonCounts=new Map((feedback.reasonCounts||[]).map(item=>[item.reason,item]));
 return `<section class="property-insights" data-property-id="${esc(property.id)}">${heading}${insightStatsMarkup(stats,'property')}<section class="panel feedback-package-panel"><div class="feedback-panel-heading"><div><div class="eyebrow">Visszajelzés kérése</div><h2>Tudd meg, miért lépnek tovább.</h2></div>${current?`<span class="tag">${esc(feedbackPackageStatus(current))}</span>`:''}</div>${current?`<p>Ez a csomag <strong>${num(current.size)} visszajelzést</strong> tartalmaz, ${date(current.expiresAt)} napjáig.</p><div class="feedback-progress" aria-label="${num(current.receivedCount)} beérkezett visszajelzés a ${num(current.size)} darabos csomagból"><span style="width:${Math.min(100,Math.max(0,Number(current.receivedCount||0)/Number(current.size||1)*100))}%"></span></div><div class="feedback-package-counts"><strong>${num(current.receivedCount)} / ${num(current.size)} beérkezett</strong><span>${num(current.remaining)} még hiányzik</span></div>${Number(current.remaining)>0?'':`<p class="notice">A csomagban foglalt összes visszajelzés megérkezett. Új csomagot a jelenlegi időszak lejárata után indíthatsz.</p>`}<p class="feedback-package-note">A lejáratkor hiányzó visszajelzések után automatikusan kreditet írunk jóvá.</p>`:`<p>Kérj rövid, név nélküli visszajelzést azoktól, akik elutasítják az ingatlanodat.</p>${property.archived?'<p class="notice">Törölt ingatlanhoz nem indítható új csomag.</p>':`<button class="btn btn-orange" data-action="feedback-packages" data-id="${esc(property.id)}">${icon('chat')}Visszajelzés kérése</button>`}`}<p class="feedback-package-note">A „Nem szeretnék válaszolni” választ nem számítjuk visszajelzésnek.</p></section><section class="panel feedback-results"><div class="feedback-panel-heading"><h2>Beérkezett visszajelzések</h2><span class="feedback-total">${num(feedback.total)} db</span></div><p class="detail-copy">A visszajelzések név nélkül érkeznek. A válaszadók személyes adatait nem mutatjuk meg.</p>${Number(feedback.total)>0?`<div class="feedback-reason-summary">${FEEDBACK_OPTIONS.filter(option=>option.value!=='decline').map(option=>{const count=Number(reasonCounts.get(option.value)?.count||0);return `<div class="feedback-reason-row"><div><span>${esc(option.label)}</span><strong>${num(count)}</strong></div><div class="feedback-reason-bar"><span style="width:${Math.min(100,count/Number(feedback.total)*100)}%"></span></div></div>`;}).join('')}</div><ol class="feedback-history">${(feedback.items||[]).map(item=>`<li><span>${esc(FEEDBACK_OPTIONS.find(option=>option.value===item.reason)?.label||item.label||'Egyéb')}</span><time datetime="${esc(item.createdAt)}">${date(item.createdAt)}</time></li>`).join('')}</ol>${feedback.hasMore?'<button class="btn btn-outline" data-action="feedback-more">Korábbi visszajelzések</button>':''}`:'<div class="feedback-no-responses"><p>Még nem érkezett visszajelzés ehhez az ingatlanhoz.</p></div>'}</section>${packages.length?`<section class="panel feedback-package-history"><h2>Csomagok</h2><ul>${packages.map(item=>`<li><div><strong>${num(item.size)} visszajelzés · ${esc(feedbackPackageStatus(item))}</strong><p>${date(item.createdAt)} – ${date(item.expiresAt)} · ${num(item.receivedCount)} válasz</p></div>${item.refundedAt&&Number(item.refundedCredits)>0?`<span class="tag">${icon('wallet')}+${num(item.refundedCredits)} kredit visszatérítve</span>`:''}</li>`).join('')}</ul></section>`:''}</section>`;
}
function openFeedbackPackages(id){const property=state.properties.find(item=>item.id===id);if(!property||property.archived)return;openModal(`<div class="eyebrow">Visszajelzés-csomag</div><h2>Válassz csomagot az ingatlanodhoz.</h2><p class="modal-description">${esc(property.title)}</p><p>A csomag két hétig aktív. A lejáratkor hiányzó válaszok után kreditet írunk jóvá.</p><div class="feedback-plans">${FEEDBACK_PACKAGE_SIZES.map(size=>`<button class="feedback-plan" data-action="feedback-plan" data-id="${esc(id)}" data-size="${size}"><strong>${size} visszajelzés</strong><span>${size} kredit</span><small>2 hét</small></button>`).join('')}</div><p class="detail-copy">Egyenleged: ${num(state.credits)} kredit. A válasz elutasítása nem fogyasztja a csomagot.</p><div class="modal-actions"><button class="btn btn-outline" data-action="close">Mégse</button></div>`);}
function openFeedbackPurchase(id,size){const property=state.properties.find(item=>item.id===id);if(!property||property.archived||!FEEDBACK_PACKAGE_SIZES.includes(size))return;const request=globalThis.crypto?.randomUUID?.()||'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const v=Math.floor(Math.random()*16);return(c==='x'?v:(v&3|8)).toString(16);});openModal(`<div class="eyebrow">Visszajelzés kérése</div><h2>${size} visszajelzés · ${size} kredit</h2><p class="modal-description">${esc(property.title)}</p><p>A csomag indításakor ${size} kreditet vonunk le. A visszajelzés-kérés azonnal bekapcsol, és két hétig tart. A hiányzó válaszok után lejáratkor kreditet írunk jóvá.</p>${state.credits<size?`<p class="notice">Ehhez még ${num(size-state.credits)} kreditre van szükséged.</p><div class="modal-actions"><button class="btn btn-outline" data-action="close">Mégse</button><button class="btn btn-dark" data-page="credits">Kreditek feltöltése</button></div>`:`<div class="modal-actions"><button class="btn btn-outline" data-action="close">Mégse</button><button class="btn btn-orange" data-action="feedback-buy" data-id="${esc(id)}" data-size="${size}" data-request="${esc(request)}">Csomag indítása · ${size} kredit</button></div>`}`);}
async function refreshPropertyInsights(id=state?.active?.id){
 const profile=activeInsightsProfile();
 if(!ensureWorkspaceSession()||!workspaceCacheCurrent()||page!=='insights'||!profile||profile.id!==id)return false;
 const owner=model,session=onboardingSessionKey(),userId=state.user.id,route=routeLocation.hash,version=++renderVersion;
 retireWorkspaceWriteRead();const controller=typeof AbortController==='function'?new AbortController():null,request={version,model:owner,session,page,tab,route,controller,startedAt:Date.now(),promise:null};workspaceRead=request;
 const current=()=>workspaceRead===request&&renderVersion===version&&model===owner&&onboardingSessionKey()===session&&state?.user?.id===userId&&page==='insights'&&routeLocation.hash===route&&sameActive(profile,state.active)&&!!activeInsightsProfile();
 workspaceLoading=true;workspaceError='';updateWorkspaceStatus();
 request.promise=(async()=>{try{
  const result=await readProfileInsights(owner,profile,controller?{signal:controller.signal}:{});if(!current())return false;
  insightsData=checkedInsightsData(result,profile);workspaceLoading=false;workspaceError='';drawWorkspace();return true;
 }catch(error){if(!current()||error.code==='API_READ_CANCELLED')return false;if(hosted&&error.status===401){await expireSession(error.message);return false;}workspaceLoading=false;workspaceError='A statisztikák frissítése nem sikerült. Próbáld újra.';updateWorkspaceStatus();return false;}finally{if(workspaceRead===request){workspaceRead=null;workspaceLoading=false;updateWorkspaceStatus();}}})();return request.promise;
}
async function purchaseFeedback(id,size,request){if(busy)return;await run(async release=>{
 const scope=captureWorkspaceWrite(),receipt=await scope.model.buyFeedbackPackage(id,size,request);if(!release()||!currentWorkspaceWrite(scope))return;
 retireWorkspaceWriteRead();applyFinancialReceipt(receipt,scope);if(receipt.package)state.ledgerLoaded=false;release.closeModal();
 if(!release.sameView()||!sameActive(scope.active,state.active)||state.active?.kind!=='property'||state.active.id!==id)return;
 page='insights';const route='/'+(location.search||'')+'#insights';if(routeLocation.hash!=='#insights')history.pushState(null,'',route);
 const pkg=receipt.package;
 if(insightsData?.propertyId===id&&pkg?.id&&['active','completed'].includes(pkg.status)){
  insightsData={...insightsData,activePackage:pkg,packages:[pkg,...(insightsData.packages||[]).filter(item=>item.id!==pkg.id)].sort((left,right)=>Date.parse(right.createdAt)-Date.parse(left.createdAt)).slice(0,20)};paintWorkspaceWrite(scope,release,{redraw:false});drawWorkspace();
 }else if(await refreshPropertyInsights(id)===false)return;
 toast('A visszajelzés-kérést bekapcsoltuk.');
 });}
async function loadMorePropertyFeedback(){
 const profile=activeInsightsProfile();if(page!=='insights'||profile?.kind!=='property'||insightsData?.propertyId!==profile.id||!insightsData.feedback?.hasMore)return;
 const previous=paginationFlights.get('feedback');if(previous&&sameActive(previous.profile,profile))return;previous?.controller?.abort();
 const controller=typeof AbortController==='function'?new AbortController():null,flight={profile,controller},owner=model,session=onboardingSessionKey(),userId=state.user.id,route=routeLocation.hash;
 paginationFlights.set('feedback',flight);
 const expectedVersion=renderVersion,current=insightsData.feedback,offset=current.offset+current.limit;
 try{await run(async currentSession=>{const result=await owner.getPropertyInsights(profile.id,{offset,limit:current.limit,...(controller?{signal:controller.signal}:{})});if(!currentSession()||controller?.signal.aborted||paginationFlights.get('feedback')!==flight||model!==owner||onboardingSessionKey()!==session||state?.user?.id!==userId||page!=='insights'||routeLocation.hash!==route||!sameActive(profile,state.active)||expectedVersion!==renderVersion||insightsData?.feedback!==current)return;const checked=checkedInsightsData(result,profile),seen=new Set(current.items.map(item=>item.id));insightsData={...checked,feedback:{...checked.feedback,items:[...current.items,...(checked.feedback?.items||[]).filter(item=>!seen.has(item.id))]}};drawWorkspace();},{readOnly:true});}finally{if(paginationFlights.get('feedback')===flight)paginationFlights.delete('feedback');}
}
function openFeedbackPrompt(){
 const prompt=feedbackPrompt;if(!prompt)return;modalCleanup?.();modalCleanup=null;
 const choices=Array.isArray(prompt.options)&&prompt.options.length?prompt.options:FEEDBACK_OPTIONS;
 document.getElementById('modal-root').innerHTML=`<div class="modal-backdrop feedback-backdrop" id="modal-backdrop"><section class="modal feedback-survey" role="dialog" aria-modal="true" aria-labelledby="feedback-prompt-title" aria-describedby="feedback-prompt-question"><h2 id="feedback-prompt-title">${esc(prompt.title||'Segíts az eladónak egy visszajelzéssel')}</h2><p id="feedback-prompt-question">Miért nem tetszett az ingatlan?</p><div class="feedback-answer-buttons">${choices.map(option=>`<button class="feedback-answer ${option.value==='decline'?'feedback-decline':''}" data-action="feedback-answer" data-reason="${esc(option.value)}">${esc(option.label)}</button>`).join('')}</div><p class="feedback-survey-note">Egy kattintás elég. A válaszod név nélkül jut el az eladóhoz.</p></section></div>`;
 setTimeout(()=>document.querySelector('.feedback-answer')?.focus(),30);
}
async function answerFeedbackPrompt(reason){if(busy||!feedbackPrompt)return;const id=feedbackPrompt.id;await run(async release=>{try{await model.answerFeedback(id,reason);}catch(error){if(error.status===409&&typeof model.pendingFeedback==='function'){const pending=normalizeFeedbackPrompt(await model.pendingFeedback());if(pending?.id===id)throw error;}else if(error.status!==410)throw error;}if(!release())return;if(feedbackPrompt?.id!==id){if(deferredFeedbackPrompt?.id===id)deferredFeedbackPrompt=null;return;}feedbackPrompt=null;closeModal(true);await repaintCachedDiscovery({animate:true});});}
function observeCandidateImpression(){
 impressionObserver?.disconnect();impressionObserver=null;
 const candidate=feed[0],active=state?.active?{...state.active}:null,kind=active?.kind==='property'?'search':'property';if(feedbackPrompt||page!=='discover'||tab!=='recommended'||!['property','search'].includes(active?.kind)||candidate?.kind!==kind||typeof model.recordImpression!=='function')return;
 const card=document.getElementById('candidate');if(!card)return;const propertyId=candidate.pair?.propertyId||(kind==='property'?candidate.id:active.id),searchId=candidate.pair?.searchId||(kind==='search'?candidate.id:active.id),targetId=kind==='property'?propertyId:searchId,userId=state.user.id,key=`${userId}:${kind}:${targetId}`,version=renderVersion,currentModel=model,session=onboardingSessionKey();
 if(!propertyId||!searchId||(active.kind==='property'?propertyId:searchId)!==active.id)return;
 const current=()=>model===currentModel&&onboardingSessionKey()===session&&version===renderVersion&&sameActive(active,state?.active);
 const record=()=>{if(!discoveryReady||deferredFeedbackPrompt||feedbackPrompt||!current()||state?.user?.id!==userId||page!=='discover'||tab!=='recommended'||feed[0]?.id!==candidate.id||recordedImpressions.has(key))return;recordedImpressions.add(key);Promise.resolve().then(()=>{if(!current()){recordedImpressions.delete(key);return;}return currentModel.recordImpression(propertyId,searchId);}).catch(error=>{recordedImpressions.delete(key);if(error.status===401&&hosted&&current())expireSession(error.message).catch(()=>{});});};
 if(typeof globalThis.IntersectionObserver==='function'){const observer=new IntersectionObserver(entries=>{if(version!==renderVersion){observer.disconnect();return;}if(entries.some(entry=>entry.isIntersecting&&entry.intersectionRatio>=.25)){observer.disconnect();record();}},{threshold:.25});impressionObserver=observer;observer.observe(card.querySelector?.(kind==='property'?'.property-image':'.discovery-search-cover')||card);}
 else record();
}

// A fetched page is not a view. Observe only its actually painted foreign
// listings, just as discovery does, and reuse the per-person deduplication.
let additionalImpressionVersion=0;
function observeAdditionalListingImpressions(){
 if(!isPublicListing()&&page==='discover'&&tab==='recommended')return;
 impressionObserver?.disconnect();impressionObserver=null;const generation=++additionalImpressionVersion;
 if(typeof globalThis.IntersectionObserver!=='function'||typeof model?.recordImpression!=='function'||!state?.user?.id||!state.active?.id||feedbackPrompt||document.hidden||notificationPopup)return;
 const owner=model,session=onboardingSessionKey(),userId=state.user.id,active={...state.active},route=routeLocation.hash,modal=document.querySelector('.modal'),root=modal||document.getElementById('app'),targets=[];
 if(!root)return;
 const add=(element,propertyId,searchId)=>{if(element&&propertyId&&searchId&&(active.kind==='property'?propertyId:searchId)===active.id)targets.push({element,propertyId,searchId,key:`${userId}:${active.kind==='property'?'search':'property'}:${active.kind==='property'?searchId:propertyId}`});};
 if(!modal&&isPublicListing()){
  const view=publicListingView,context=view?.context,pair=context?.item?.pair;
  if(currentListingConnectionView(view)&&!view.contextError&&context?.available!==false&&context?.item&&context.compatible&&sameActive(context.active,active)){const listing=document.getElementById('public-listing');add(listing?.querySelector('.public-listing-heading')||listing,pair?.propertyId,pair?.searchId);}
 }else {
  const scope=modal?root:document,notification=currentNotificationIncoming()?.item;
  const incomingById=new Map([...feed,...incoming,notification].filter(item=>item?.incomingDecisionId).map(item=>[item.incomingDecisionId,item])),matchesById=new Map(activeProfileMatches().map(item=>[item.id,item]));
  for(const element of scope.querySelectorAll('[data-incoming-decision-id]')){const item=incomingById.get(element.dataset.incomingDecisionId);if(item&&!item.archived&&item.compatible!==false)add(element,item.pair?.propertyId,item.pair?.searchId);}
  for(const element of scope.querySelectorAll('[data-seen-match-id]')){const match=matchesById.get(element.dataset.seenMatchId);if(match&&!matchCounterpart(match).entity?.archived)add(element,match.property?.id,match.search?.id);}
 }
 if(!targets.length)return;
 const targetsByElement=new Map(targets.map(target=>[target.element,target]));
 const current=()=>generation===additionalImpressionVersion&&model===owner&&onboardingSessionKey()===session&&state?.user?.id===userId&&sameActive(state.active,active)&&routeLocation.hash===route&&document.querySelector('.modal')===modal&&!notificationPopup&&!document.hidden;
 const observer=new IntersectionObserver(entries=>{
  if(!current()){observer.disconnect();return;}
  for(const entry of entries){
   if(!entry.isIntersecting||entry.intersectionRatio<.25)continue;
   const target=targetsByElement.get(entry.target)||(!entry.target&&targets.length===1?targets[0]:null);if(!target||!document.contains(target.element)||target.element.offsetParent===null||recordedImpressions.has(target.key))continue;
   recordedImpressions.add(target.key);while(recordedImpressions.size>1000)recordedImpressions.delete(recordedImpressions.values().next().value);
   observer.unobserve?.(target.element);
   Promise.resolve().then(()=>{if(!current()){recordedImpressions.delete(target.key);return;}return owner.recordImpression(target.propertyId,target.searchId);}).catch(error=>{recordedImpressions.delete(target.key);if(error.status===401&&hosted&&current())expireSession(error.message).catch(()=>{});});
  }
 },{threshold:.25});
 impressionObserver=observer;for(const target of targets)if(!recordedImpressions.has(target.key))observer.observe(target.element);
}

function sameActive(a,b){return (!a?.id&&!b?.id)||(a?.kind===b?.kind&&a?.id===b?.id);}
function resetRecommendations({preserveReview=false}={}){if(!preserveReview)recommendationReview=false;cancelDiscoveryMotion();discoveryDecisionSequence++;clearDiscoveryInterestFeedback();recommendationArrivalScope=null;recommendationPage=null;recommendationScope='';recommendationGeneration++;clearRecommendationBuffer();clearDecisionReceiptJournal();}
function recommendationScopeFor(next){const active=next?.active,entity=(active?.kind==='property'?next?.properties:next?.searches)?.find(item=>item.id===active?.id);const ignored=new Set(['createdAt','searchSpecificity','valueForMoney','location','locations','title','description','images','discoveryAlertsEnabled']);return JSON.stringify([next?.user?.id,active?.kind,active?.id,recommendationReview,Object.keys(entity||{}).filter(key=>!ignored.has(key)).sort().map(key=>[key,entity[key]])]);}
// A recommendation batch belongs only to its authenticated active criteria.
// Local decisions consume that batch; only a full batch's low-water mark needs
// another feed read. Short batches already describe the end/partial boundary.
let recommendationRefill=null,recommendationBatchComplete=false,recommendationDeferredExact=null,recommendationNeedsPaint=false;
const recommendationConsumed=new Set();
let recommendationConnectionModel=null,recommendationConnectionScope='';
const recommendationConnectedOwners=new Set();
let decisionReceiptScope='',decisionReceiptModel=null,decisionReceiptRevision=0,decisionCounterRead=null;const decisionReceiptPairs=new Set(),decisionReceiptMatches=new Set(),profileCounterVersions=new Map();
function clearDecisionReceiptJournal(){decisionReceiptRevision++;decisionReceiptModel=null;decisionReceiptScope='';decisionReceiptPairs.clear();decisionReceiptMatches.clear();}
function cancelRecommendationRefill(){const pending=recommendationRefill;recommendationRefill=null;pending?.controller?.abort();}
function clearRecommendationBuffer(){cancelRecommendationRefill();decisionCounterRead?.controller?.abort();decisionCounterRead=null;recommendationConsumed.clear();recommendationConnectionModel=null;recommendationConnectionScope='';recommendationConnectedOwners.clear();recommendationBatchComplete=false;recommendationDeferredExact=null;recommendationNeedsPaint=false;}
function decisionPairKey(item){const pair=item?.pair;return pair?.propertyId&&pair?.searchId?JSON.stringify([String(pair.propertyId),String(pair.searchId)]):null;}
function currentDecisionScope(scope,{criteria=false,view=false}={}){
 return !!scope&&scope.model===model&&scope.session===onboardingSessionKey()&&scope.userId===state?.user?.id&&sameActive(scope.active,state?.active)&&(!criteria||scope.generation===recommendationGeneration&&scope.scope===recommendationScopeFor(state))&&(!view||scope.route===routeLocation.hash&&scope.page===page);
}
function profileCounterVersion(profile,pageId){return profileCounterVersions.get(JSON.stringify([state?.user?.id,profile?.kind,profile?.id,pageId]))||0;}
function captureDecisionScope(candidate){return {model,session:onboardingSessionKey(),userId:state?.user?.id,active:state?.active?{...state.active}:null,candidate,scope:recommendationScopeFor(state),generation:recommendationGeneration,route:routeLocation.hash,page,activitySnapshot:state?.profileActivity,userSnapshot:state?.user,counterVersions:Object.fromEntries(['incoming','matches','messages'].map(key=>[key,profileCounterVersion(state?.active,key)])),notificationReads:notificationReadVersion,credits:state?.credits};}
function boundedReceipt(set,key){if(!key)return false;const first=!set.has(key);set.add(key);while(set.size>500)set.delete(set.values().next().value);return first;}
function connectedRecommendationScope(scope){return JSON.stringify([scope.session,scope.userId,scope.active?.kind,scope.active?.id,scope.scope]);}
function currentRecommendationConnections(){
 return recommendationConnectedOwners.size&&recommendationConnectionModel===model&&recommendationConnectionScope===connectedRecommendationScope({session:onboardingSessionKey(),userId:state?.user?.id,active:state?.active,scope:recommendationScopeFor(state)})?recommendationConnectedOwners:null;
}
function connectedRecommendationCandidate(item,owners=currentRecommendationConnections()){
 if(!owners)return false;
 const active=state?.active,pair=item?.pair;
 // For this fixed owned profile, both exclusion axes reduce to the owner of
 // the opposite profile. Keep this journal local to the same active criteria.
 return !!pair&&(active?.kind==='property'?pair.propertyId===active.id:pair.searchId===active?.id)&&owners.has(item?.ownerId);
}
function filterConnectedIncomingPage(response){
 const owners=currentRecommendationConnections();if(!owners||!Array.isArray(response?.items))return response;
 const items=response.items.filter(item=>!connectedRecommendationCandidate(item,owners));
 const total=Math.max(items.length,Number(response?.total??state?.pendingIncomingLikeCount)||0);
 return {...response,items,total,hasMore:Object.hasOwn(response,'nextCursor')?!!response.nextCursor:items.length<total};
}
function pruneConnectedRecommendations(){
 const owners=currentRecommendationConnections();feed=feed.filter(item=>!connectedRecommendationCandidate(item,owners));
 if(recommendationDeferredExact)recommendationDeferredExact.items=recommendationDeferredExact.items.filter(item=>!connectedRecommendationCandidate(item,owners));
 if(recommendationPage)recommendationPage={...recommendationPage,items:feed,stage:feed.length?(feed[0].isExact===false?'approximate':'exact'):recommendationPage.stage,requiresApproximateConsent:false};
 if(incomingPage){incomingPage=filterConnectedIncomingPage({...incomingPage,items:incoming});incoming=incomingPage.items;}
 else incoming=incoming.filter(item=>!connectedRecommendationCandidate(item,owners));
}
function recordDecisionConnection(result,scope){
 if(result.matchCreated!==true||!currentDecisionScope(scope,{criteria:true}))return;
 const pair=scope.candidate?.pair,inline=result.match,otherKind=scope.active.kind==='property'?'search':'property';
 const validated=inline?.id&&activeProfileMatchRows([inline]).length&&inline.property?.id===pair?.propertyId&&inline.search?.id===pair?.searchId;
 const ownerId=validated?inline[otherKind]?.ownerId||scope.candidate?.ownerId:scope.candidate?.ownerId;
 if(!pair||!ownerId){
  // Old receipts without a counterpart owner cannot safely keep a ranked
  // batch. Re-read only the feed on return; never reload the whole workspace.
  cancelRecommendationRefill();recommendationPage=null;feed=[];recommendationDeferredExact=null;return;
 }
 const journal=connectedRecommendationScope(scope);
 if(recommendationConnectionModel!==model||recommendationConnectionScope!==journal){recommendationConnectionModel=model;recommendationConnectionScope=journal;recommendationConnectedOwners.clear();}
 boundedReceipt(recommendationConnectedOwners,ownerId);pruneConnectedRecommendations();
}
function applyDecisionNotificationSummary(summary,scope){
 if(!summary)return false;
 const stable=scope.notificationReads===notificationReadVersion&&scope.userSnapshot===state?.user;
 if(stable)state.unreadNotificationCount=summary.unreadCount;
 Object.assign(state,mergeNotificationBadge(state,summary.newCount,summary.visitedAt));
 refreshNotificationUI({list:false});return !stable;
}
function reconcileDecisionCounters(scope){
 if(!currentDecisionScope(scope)||typeof scope.model.getProfileSummary!=='function')return;
 decisionCounterRead?.controller?.abort();
 const controller=typeof AbortController==='function'?new AbortController():null,request={scope:captureDecisionScope(scope.candidate),revision:decisionReceiptRevision,controller};decisionCounterRead=request;
 const current=()=>decisionCounterRead===request&&!controller?.signal.aborted&&request.revision===decisionReceiptRevision&&currentDecisionScope(request.scope);
 Promise.resolve().then(()=>current()?scope.model.getProfileSummary(controller?{signal:controller.signal}:{}):null).then(summary=>{
  if(!summary||!current()||summary.user?.id!==state.user.id)return;
  if(!sameActive(summary.active,state.active)){workspaceNeedsRefresh=true;void render({preserve:true});return;}
  if(request.scope.userSnapshot===state.user&&request.scope.credits===state.credits&&Number.isFinite(Number(summary.credits)))state.credits=Number(summary.credits);
  const row=summary.profileActivity?.find(item=>sameActive(item,state.active));
  if(request.scope.activitySnapshot===state.profileActivity&&row)for(const pageId of ['incoming','matches','messages'])if(request.scope.counterVersions[pageId]===profileCounterVersion(state.active,pageId)){
   const field=profileActivityField[pageId],valid=value=>Number.isInteger(value)&&value>=0,extras=Object.fromEntries((profileActivityExtraFields[pageId]||[]).filter(key=>valid(row[key])).map(key=>[key,row[key]]));
   if(valid(row[field])||Object.keys(extras).length){const value=valid(row[field])?row[field]:profileActivityCounts(pageId,state.active);updateProfileActivityCount(state.active,pageId,value,extras);if(pageId==='incoming')state.pendingIncomingLikeCount=value;}
  }
  applyDecisionNotificationSummary({unreadCount:summary.unreadNotificationCount,newCount:summary.newNotificationCount,visitedAt:summary.notificationLastVisitAt},request.scope);
  updateWorkspaceActiveProfile();updateActiveProfileNav();
 }).catch(error=>{if(!current()||error.code==='API_READ_CANCELLED')return;if(hosted&&error.status===401)void expireSession(error.message);else workspaceNeedsRefresh=true;}).finally(()=>{if(decisionCounterRead===request)decisionCounterRead=null;});
}
function financialReceiptNeedsSummary(scope){return !!scope&&(Object.hasOwn(scope,'userSnapshot')&&scope.userSnapshot!==state?.user||Object.hasOwn(scope,'credits')&&scope.credits!==state?.credits);}
function applyFinancialReceipt(result,scope,{reconcile=true,accountWide=false}={}){
 // A wallet charge remains account-wide if its owned editor closes or the active profile changes while the request completes.
 const currentScope=accountWide&&scope?{...scope,active:state?.active}:scope;
 const raw=result?.credits,credits=Number(raw);if(!currentDecisionScope(currentScope)||raw===null||raw===undefined||typeof raw==='boolean'||typeof raw==='string'&&!raw.trim()||!Number.isFinite(credits)||credits<0)return false;
 decisionReceiptRevision++;const uncertain=financialReceiptNeedsSummary(scope);
 if(!uncertain){state.credits=credits;observeHeaderCreditBalance(state);paintHeaderCreditBalance();}else if(reconcile)reconcileDecisionCounters(currentScope);
 return true;
}
function applyDecisionReceipt(result,scope){
 if(!result||!currentDecisionScope(scope))return false;
 decisionReceiptRevision++;
 const journal=JSON.stringify([scope.session,scope.userId]);if(decisionReceiptModel!==model||decisionReceiptScope!==journal){decisionReceiptModel=model;decisionReceiptScope=journal;decisionReceiptPairs.clear();decisionReceiptMatches.clear();}
 const pair=decisionPairKey(scope.candidate),first=boundedReceipt(decisionReceiptPairs,JSON.stringify([scope.active?.kind,scope.active?.id,pair,result.decisionId||result.myDecisionId||result.sourceDecisionId||null]));
 const financialUncertain=result.credits!==undefined&&financialReceiptNeedsSummary(scope);applyFinancialReceipt(result,scope,{reconcile:false});
 const recorded=result.recorded!==false&&first,activity=result.activity;let reconcile=financialUncertain;
 if(recommendationPage&&sameActive(scope.active,state.active)){recommendationPage={...recommendationPage,hasJudged:true,...(typeof result.hasRejected==='boolean'?{hasRejected:result.hasRejected}:scope.decisionLiked===false?{hasRejected:true}:{})};}
 const inline=result.match,ownedInline=inline?.id&&activeProfileMatchRows([inline]).length,knownInline=ownedInline&&(matches.some(item=>item.id===inline.id)||decisionReceiptMatches.has(inline.id));
 const newInline=ownedInline&&!knownInline&&recorded&&result.matchCreated===true,ownCounts=state.profileActivity?.find(row=>sameActive(row,scope.active));
 for(const [field,pageId]of [['pendingIncomingLikeCount','incoming'],['unseenMatchCount','matches']]){
  const valid=value=>Number.isInteger(value)&&value>=0,source=activity&&sameActive(activity,scope.active)?activity:{},provided=valid(source[field]),extras=Object.fromEntries((profileActivityExtraFields[pageId]||[]).filter(key=>valid(source[key])).map(key=>[key,source[key]]));
  const answered=pageId==='incoming'&&recorded&&scope.candidate?.likedYou&&!scope.candidate.myDecision&&!scope.candidate.matchId;
  const fallback=pageId==='matches'?newInline:answered;
  if(!provided&&!Object.keys(extras).length&&!fallback)continue;
  if(scope.activitySnapshot!==state.profileActivity||scope.counterVersions[pageId]!==profileCounterVersion(scope.active,pageId)){if(provided||Object.keys(extras).length)reconcile=true;continue;}
  const value=provided?source[field]:Math.max(0,profileActivityCounts(pageId,scope.active)+(fallback?(pageId==='incoming'?-1:1):0));
  if(pageId==='matches'&&newInline&&!Object.hasOwn(extras,'totalMatchCount')&&valid(ownCounts?.totalMatchCount))extras.totalMatchCount=ownCounts.totalMatchCount+1;
  if(pageId==='incoming'&&answered&&!Object.hasOwn(extras,'unseenIncomingLikeCount')&&scope.candidate.incomingSeenAt===null&&valid(ownCounts?.unseenIncomingLikeCount))extras.unseenIncomingLikeCount=Math.max(0,ownCounts.unseenIncomingLikeCount-1);
  updateProfileActivityCount(scope.active,pageId,value,extras);if(pageId==='incoming')state.pendingIncomingLikeCount=value;
 }
 if(ownedInline){
  const existing=matches.find(item=>item.id===inline.id),partial=inline.messagesIncluded===false;
  const merged={...existing,...inline,...(partial&&existing?{messages:existing.messages||[],messagesIncluded:existing.messagesIncluded!==false,unread:existing.unread}:{}),...(existing?.seenAt?{seenAt:existing.seenAt}:{})};
  matches=[merged,...matches.filter(item=>item.id!==inline.id)];boundedReceipt(decisionReceiptMatches,inline.id);
 }
 recordDecisionConnection(result,scope);
 if(result.notificationSummary)reconcile=applyDecisionNotificationSummary(result.notificationSummary,scope)||reconcile;
 if(reconcile)reconcileDecisionCounters(scope);
 updateWorkspaceActiveProfile();updateActiveProfileNav();return true;
}
function consumeDiscoveryPair(item){
 const key=decisionPairKey(item);if(!key)return false;
 const active=state?.active,pair=item.pair;if(!active?.id||(active.kind==='property'?pair.propertyId:pair.searchId)!==active.id)return false;
 const fresh=boundedReceipt(recommendationConsumed,key);feed=feed.filter(candidate=>decisionPairKey(candidate)!==key);
 if(recommendationDeferredExact)recommendationDeferredExact.items=recommendationDeferredExact.items.filter(candidate=>decisionPairKey(candidate)!==key);
 if(recommendationPage)recommendationPage={...recommendationPage,items:feed,stage:feed.length?(feed[0].isExact===false?'approximate':'exact'):recommendationPage.stage,requiresApproximateConsent:false};return fresh;
}
function adoptRecommendationPage(recommended,{append=false}={}){
 if(recommended?.stage==='paused'){
  const active=recommended.active||state?.active;if(sameActive(active,state?.active)){const field=active.kind==='property'?'properties':'searches';state={...state,[field]:(state[field]||[]).map(item=>item.id===active.id?{...item,paused:true}:item)};}
  feed=[];recommendationPage={...recommended,items:[],stage:'paused'};discoveryReady=false;return;
 }
 const raw=Array.isArray(recommended?.items)?recommended.items:[],seen=new Set(),owners=currentRecommendationConnections(),items=raw.filter(item=>{const key=decisionPairKey(item);if(!key||recommendationConsumed.has(key)||connectedRecommendationCandidate(item,owners)||seen.has(key))return false;seen.add(key);return true;}),exact=items.filter(item=>item.isExact!==false),wasPartial=recommendationPage?.stage==='approximate';
 recommendationBatchComplete=raw.length>=50;
 if(append&&wasPartial&&(exact.length||recommended?.stage==='exact')&&feed.length){recommendationDeferredExact={...recommended,items:exact};return;}
 const eligible=exact.length?exact:items,preserve=append&&feed.length&&(!wasPartial||!exact.length);
 if(preserve){const queued=new Set(feed.map(decisionPairKey));feed=[...feed,...eligible.filter(item=>!queued.has(decisionPairKey(item)))];}
 else feed=eligible;
 recommendationPage={...recommended,items:feed,stage:feed.length?(feed[0].isExact===false?'approximate':'exact'):recommended?.stage==='exact'?'exact':'empty',requiresApproximateConsent:false};
 discoveryReady=!deferredFeedbackPrompt;
}
function useDeferredExactRecommendations(){
 if(!recommendationDeferredExact)return false;
 const recommended=recommendationDeferredExact;recommendationDeferredExact=null;feed=[];adoptRecommendationPage(recommended);return true;
}
async function refillRecommendations({force=false,continuation=false}={}){
 if(!workspaceCacheCurrent()||!state?.active?.id||activeEntity()?.paused||page!=='discover'||tab!=='recommended'||isPublicListing()||isMapView()||isMapSearch())return false;
 if(recommendationRefill)return recommendationRefill.promise;
 if(recommendationReview&&!force&&(feed.length>0||recommendationPage&&!recommendationPage.nextCursor))return false;
 if(!force&&(feed.length>10||(!recommendationBatchComplete&&(feed.length>0||recommendationPage?.stage!=='exact'))||feedbackPrompt||deferredFeedbackPrompt))return false;
 const scope=captureDecisionScope(),controller=typeof AbortController==='function'?new AbortController():null,request={...scope,controller,promise:null};let consumedExactSnapshot=false;recommendationRefill=request;
 const current=()=>recommendationRefill===request&&!controller?.signal.aborted&&currentDecisionScope(scope,{criteria:true,view:true})&&tab==='recommended';
 if(!feed.length){discoveryReady=false;workspaceLoading=true;updateWorkspaceStatus();}
 request.promise=(async()=>{
  try{
   const options={...(controller?{signal:controller.signal}:{}),reviewRejected:recommendationReview,...(recommendationReview&&!force&&recommendationPage?.nextCursor?{cursor:recommendationPage.nextCursor}:{})};
   const prepared=model.mode!=='api'&&typeof model.prepareRecommendations==='function'?model.prepareRecommendations(options):null;if(prepared?.then)await prepared;if(!current())return false;
   const recommended=await (model.recommendations?model.recommendations(options):Promise.resolve(model.feed(options)).then(items=>({items,stage:items.length?'exact':'empty'})));
   if(!current()||Object.hasOwn(recommended||{},'active')&&!sameActive(recommended.active,state.active))return false;
   adoptRecommendationPage(recommended,{append:!force});consumedExactSnapshot=!feed.length&&recommended?.stage==='exact'&&recommended.items?.length>0;workspaceLoading=false;workspaceError='';
   if(!feed.length||document.getElementById('candidate')===null){recommendationNeedsPaint=true;flushRecommendationPaint();}
   else updateWorkspaceStatus();
   return true;
  }catch(error){
   if(!current()||error.code==='API_READ_CANCELLED')return false;
   if(error.code==='EMAIL_VERIFICATION_REQUIRED'){showEmailVerificationRequired();return false;}
   if(hosted&&error.status===401){await expireSession(error.message);return false;}
   workspaceLoading=false;workspaceError=feed.length?'':'Az ajánlatok betöltése nem sikerült. Próbáld újra.';discoveryReady=feed.length>0;updateWorkspaceStatus();return false;
  }finally{if(recommendationRefill===request){recommendationRefill=null;if(!continuation&&consumedExactSnapshot&&currentDecisionScope(scope,{criteria:true,view:true}))void refillRecommendations({continuation:true});}}
 })();return request.promise;
}
function flushRecommendationPaint(){if(!recommendationNeedsPaint||!workspaceCacheCurrent()||page!=='discover'||tab!=='recommended'||isOnboarding()||isPublicListing()||isMapView()||isMapSearch()||document.querySelector('.modal')||notificationPopup||feedbackPrompt||deferredFeedbackPrompt)return false;recommendationNeedsPaint=false;drawWorkspace();return true;}
async function repaintCachedDiscovery({refill=true,animate=false}={}){
 if(!workspaceCacheCurrent()||page!=='discover'||tab!=='recommended'||isOnboarding()||isPublicListing()||isMapView()||isMapSearch())return false;
 const scope=recommendationScopeFor(state);if(recommendationScope!==scope){resetRecommendations({preserveReview:true});recommendationScope=scope;feed=[];}
 if(!feedbackPrompt&&!deferredFeedbackPrompt&&!feed.length)useDeferredExactRecommendations();
 if(animate)recommendationArrivalScope={model,session:onboardingSessionKey(),scope:recommendationScope,route:routeLocation.hash};
 const paused=activeEntity()?.paused===true,missingPage=!recommendationPage,needsPage=!paused&&(missingPage||!feed.length&&(recommendationReview?!!recommendationPage?.nextCursor:recommendationBatchComplete||recommendationPage?.stage==='exact'));discoveryReady=!deferredFeedbackPrompt&&!needsPage;workspaceLoading=needsPage;
 if(!document.querySelector('.modal')&&!notificationPopup){recommendationNeedsPaint=false;drawWorkspace();}else recommendationNeedsPaint=true;
 if(refill&&!activeEntity()?.paused&&!feedbackPrompt&&!deferredFeedbackPrompt){if(missingPage)await refillRecommendations({force:true});else void refillRecommendations();}return true;
}
async function resolveDecisionMatch(result,scope){
 if(!result||!currentDecisionScope(scope))return null;
 if(result.match)return result.match;
 const id=result.matchId;if(!id)return null;
 const cached=matches.find(match=>match.id===id);if(cached)return cached;
 const rows=await scope.model.matches({activeOnly:true,messageMode:'none',matchId:id});if(!currentDecisionScope(scope))return null;
 const found=activeProfileMatchRows(rows).find(match=>match.id===id);if(found)matches=[found,...matches.filter(match=>match.id!==id)];return found||null;
}
function specialization(entity){const value=Number(entity?.searchSpecificity);if(!Number.isFinite(value))return '';const score=Math.max(0,Math.min(100,value));return `<button class="specialization focus-info" type="button" data-action="focus-info" data-type="${esc(entity?.type)}" aria-haspopup="dialog" aria-label="${num(score)}%-ban fókuszált keresés – Mit jelent a fókuszált keresés?"><span class="focus-score-value">${num(score)}%</span><small class="focus-score-label">fókuszált keresés</small></button>`;}
function openFocusInfo(type){const ranges=!hasRoomParameters(type)?'ár- és mérettartomány':'ár-, méret- és szobatartomány';openModal(`<h2>Mit jelent a fókuszált keresés?</h2><p class="detail-copy">A százalék azt mutatja, mennyire szűkítette a kereső a megadott igényeit. A pontosabb helyszín, a szűkebb ${ranges}, valamint a több kiválasztott feltétel magasabb értéket eredményez.</p><p class="detail-copy"><strong>Minél magasabb értéket kapsz, annál nagyobb lehet az előnyöd más ingatlanokkal szemben, amennyiben a tied megfelel a keresési kritériumok zömének.</strong></p><div class="modal-actions"><button class="btn btn-dark" data-action="close">Értem</button></div>`);}
function discoveryMatchScore(item){const value=Number(item.score??100),score=Number.isFinite(value)?Math.max(0,Math.min(100,value)):0;return `<button type="button" class="score discovery-match-score ${matchScoreClass(score)}" data-action="connection-score" data-kind="${item.kind==='search'?'search':'property'}" data-id="${esc(item.id)}" aria-haspopup="dialog" aria-label="${esc(matchScoreTitle(score,state?.active?.kind))} – feltételek megtekintése">${matchScoreMarkup(score)}</button>`;}
function incomingInterestAvailable(item){return !!(!item?.paused&&!activeEntity()?.paused&&item?.likedYou&&item.incomingDecisionId&&!item.myDecision&&!item.matchId&&!item.isExpired);}

function patchPublicIncomingInterest(view){
 // The detail request now belongs to its decision dock, not the page header.
 document.getElementById('public-listing-incoming-interest-region')?.remove();
 if(!currentListingConnectionView(view))return;
 const dock=document.querySelector('.public-listing-decision-dock'),context=view.context;
 if(!dock?.querySelector('.decision-incoming-request'))return;
 const currentActive=sameActive(context?.active,state?.active);
 const pending=!view.contextError&&currentActive&&context?.compatible&&context?.canDecide&&!context.myDecision&&!context.matchId&&!view.connection?.connected&&incomingInterestAvailable(context.item);
 if(!pending)dock.outerHTML=view.contextError||!currentActive?'':listingDecisionMarkup(context,{kind:view.detail.kind,connection:view.connection,returnPage:listingReturnPage()});
}
let incomingRequestPopup=null;
function incomingRequestScopeCurrent(popup){return !!popup&&popup.model===model&&popup.session===onboardingSessionKey()&&popup.userId===state?.user?.id&&popup.route===routeLocation.hash&&sameActive(popup.active,state?.active);}
function currentIncomingRequestPopup(popup=incomingRequestPopup){
 return incomingRequestScopeCurrent(popup)&&popup===incomingRequestPopup&&document.querySelector('.modal')===popup.modal;
}
function incomingRequestSourceCurrent(popup){
 const item=popup?.view?currentListingConnectionView(popup.view)&&popup.view.context?.item:page==='discover'&&discoveryReady?feed[0]:null;
 const source=popup?.source||popup?.item;
 return !!item&&!!source&&item.kind===source.kind&&item.id===source.id&&item.incomingDecisionId===source.incomingDecisionId&&incomingInterestAvailable(item);
}
function requestTimestamp(value,{time=false}={}){
 if(typeof value!=='string'||!Number.isFinite(Date.parse(value)))return '';
 return new Intl.DateTimeFormat('hu-HU',{year:'numeric',month:'long',day:'numeric',...(time?{hour:'2-digit',minute:'2-digit'}:{})}).format(new Date(value));
}
function incomingRequestTimes(item,now=Date.now()){
 const sentAt=requestTimestamp(item?.likedAt),deadline=incomingDeadline(item);
 const expiresAt=deadline===null?'':requestTimestamp(new Date(deadline).toISOString(),{time:deadline>now&&deadline-now<=86400000});
 return {sentAt,expiresAt};
}
function incomingRequestName(item){return publicUserFirstName({firstName:item?.ownerFirstName})||'Hirdető';}
function incomingRequestContent(popup){
 const item=popup.item,now=Date.now(),times=incomingRequestTimes(item,now),view=popup.view,name=incomingRequestName(item),seller=popup.active.kind==='property';
 const canDecide=!popup.loading&&!popup.error&&times.sentAt&&times.expiresAt&&incomingInterestAvailable(item)&&item.compatible!==false&&(!view||view.context?.canDecide);
 const sender=`<span id="incoming-request-sender" class="incoming-request-person">${ownerInfo(item,{displayName:name})}</span>`;
 return `<section id="incoming-request-dialog" class="incoming-request-details" ${incomingSeenAttributes(item)}><div class="incoming-request-heading"><h2 id="incoming-request-title">Kapcsolatfelvételi kérelem</h2>${incomingExpiryMarkup(item,now)}</div><section class="incoming-request-summary"><p class="incoming-request-intro">${sender}${seller?' érdeklődik az ingatlanod iránt, és szeretne veled kapcsolatba lépni.':' jelezte, hogy ez az ingatlan számodra érdekes lehet, és szeretne veled kapcsolatba lépni.'}</p><p class="incoming-request-date"><small>Küldés ideje:</small> <span id="incoming-request-sent-at" class="incoming-request-time">${esc(times.sentAt||'Az időpont betöltése…')}</span></p><p class="incoming-request-date"><small>Lejárat:</small> <span id="incoming-request-expires-at" class="incoming-request-time">${esc(times.expiresAt||'Az időpont betöltése…')}</span></p></section>${popup.loading?'<p class="detail-copy" role="status">A kérelem részleteinek betöltése…</p>':popup.error?`<p class="detail-copy" role="alert">${esc(popup.error)}</p><button class="btn btn-outline" type="button" data-action="incoming-request-retry">Újrapróbálom</button>`:!canDecide?'<p class="detail-copy" role="status">Ez a kérelem jelenleg nem válaszolható meg.</p>':''}<p class="incoming-request-question">Elfogadod ${esc(name)} kapcsolatfelvételi kérelmét?</p>${decisionDockMarkup({className:'incoming-request-decisions',passAction:'incoming-request-pass',likeAction:'incoming-request-accept',passLabel:'Köszönöm, nem',likeLabel:'Elfogadom',cost:view?.context?.likeCost??currentLikeCost(),disabled:!canDecide,label:'Válasz a kapcsolatfelvételi kérelemre'})}</section>`;
}
// Only a user-dismissed person dialog returns here. Navigation, replacement,
// account/profile changes and stale request sources never restore an old popup.
function incomingRequestOwnerReturn(target){
 const notification=currentNotificationIncoming();
 if(notification&&notification.modal===document.querySelector('.modal')&&target?.closest?.('.notification-incoming-content'))return {...notification,notificationCard:true};
 const popup=incomingRequestPopup;
 return target?.closest?.('#incoming-request-sender')&&currentIncomingRequestPopup(popup)&&incomingRequestSourceCurrent(popup)?popup:null;
}
function resumeIncomingRequestInfo(popup,version){
 Promise.resolve().then(()=>{
  if(notificationViewVersion!==version||document.querySelector('.modal')||!incomingRequestScopeCurrent(popup))return;
  if(popup.notificationCard){openNotificationIncomingDetails(popup);return;}
  if(!incomingRequestSourceCurrent(popup))return;
  void openIncomingRequestInfo({dataset:{requestContext:popup.view?'listing':'discover',kind:popup.item.kind,id:popup.item.id}});
 });
}
function paintIncomingRequestInfo(popup){
 if(!currentIncomingRequestPopup(popup))return;
 const content=document.getElementById('incoming-request-dialog');if(content)content.outerHTML=incomingRequestContent(popup);
 if(!popup.loading&&!popup.error)markRenderedIncomingSeen();
}
async function loadIncomingRequestInfo(popup=incomingRequestPopup){
 if(!currentIncomingRequestPopup(popup)||popup.loading||typeof popup.model.getListingContext!=='function'||!listingHref(popup.item.kind,popup.item.publicListingKey))return;
 popup.controller?.abort();popup.controller=new AbortController();const controller=popup.controller;popup.loading=true;popup.error='';paintIncomingRequestInfo(popup);
 try{
  const context=await popup.model.getListingContext(popup.item.kind,popup.item.publicListingKey,{signal:controller.signal});
  if(!currentIncomingRequestPopup(popup)||controller.signal.aborted)return;
  if(!incomingRequestSourceCurrent(popup)){closeModal();return;}
  if(!sameActive(context?.active,popup.active)){workspaceNeedsRefresh=true;closeModal();return;}
  if(context.item?.id!==popup.item.id||context.item?.kind!==popup.item.kind||context.item?.incomingDecisionId!==popup.item.incomingDecisionId)throw new Error('request-unavailable');
  if(popup.view){popup.view.context=context;popup.item=context.item;patchPublicIncomingInterest(popup.view);}
  else{
   const pending=incomingInterestAvailable(popup.item);Object.assign(popup.item,context.item);
   if(pending&&!incomingInterestAvailable(popup.item)){
    const dock=document.querySelector('.discovery-decision-dock');if(dock)dock.outerHTML=discoveryDecisionDock(popup.item);
   }
  }
  const times=incomingRequestTimes(popup.item);if(!times.sentAt||!times.expiresAt)throw new Error('request-timestamps-unavailable');
 }catch(error){
  if(!currentIncomingRequestPopup(popup)||controller.signal.aborted||error.code==='API_READ_CANCELLED')return;
  if(hosted&&error.status===401){await expireSession(error.message);return;}
  popup.error='A kérelem részleteit most nem sikerült betölteni.';
 }finally{if(currentIncomingRequestPopup(popup)&&popup.controller===controller){popup.loading=false;paintIncomingRequestInfo(popup);}}
}
async function openIncomingRequestInfo(opener){
 if(busy||feedbackPrompt||!ensureWorkspaceSession()||!state?.active?.id)return;
 const detail=opener?.dataset.requestContext==='listing',view=detail?publicListingView:null;
 if(detail&&(!currentListingConnectionView(view)||view.contextError||!sameActive(view.context?.active,state.active)))return;
 const item=detail?view.context?.item:page==='discover'&&discoveryReady?feed[0]:null;
 if(!incomingInterestAvailable(item)||item.kind!==opener.dataset.kind||item.id!==opener.dataset.id)return;
 const source=Object.freeze({kind:item.kind,id:item.id,incomingDecisionId:item.incomingDecisionId});
 const popup={model,session:onboardingSessionKey(),userId:state.user.id,route:routeLocation.hash,active:{...state.active},view,item,source,modal:null,loading:false,error:'',controller:null};
 openModal(incomingRequestContent(popup));popup.modal=document.querySelector('.modal');incomingRequestPopup=popup;
 popup.modal?.classList.add('incoming-request-dialog');popup.modal?.setAttribute('aria-labelledby','incoming-request-title');popup.modal?.removeAttribute('aria-label');
 const cleanup=modalCleanup;modalCleanup=()=>{cleanup?.();popup.controller?.abort();if(incomingRequestPopup===popup)incomingRequestPopup=null;};
 const times=incomingRequestTimes(item);if(!times.sentAt||!times.expiresAt)await loadIncomingRequestInfo(popup);else markRenderedIncomingSeen();
}
async function decideIncomingRequest(liked){
 const popup=incomingRequestPopup;if(!currentIncomingRequestPopup(popup)||popup.loading||popup.error||busy)return;
 if(!incomingRequestSourceCurrent(popup)){closeModal();return;}
 const times=incomingRequestTimes(popup.item);if(!times.sentAt||!times.expiresAt||!incomingInterestAvailable(popup.item))return;
 popup.modal.querySelectorAll('[data-action="incoming-request-pass"],[data-action="incoming-request-accept"]').forEach(button=>button.disabled=true);
 try{
  if(popup.view){
   if(!currentListingConnectionView(popup.view)||popup.view.context?.item?.id!==popup.item.id)return;
   // Accepting this request confirms its captured active profile; a better
   // profile suggestion would answer a different pair instead of this request.
   await decidePublicListing(liked,{confirmed:liked?{view:popup.view,active:popup.active}:null});
   if(currentIncomingRequestPopup(popup)&&popup.view.context?.myDecision)closeModal();
  }else if(page==='discover'&&feed[0]?.id===popup.item.id&&feed[0]?.kind===popup.item.kind)await decide(liked);
 }finally{if(currentIncomingRequestPopup(popup)){if(incomingRequestSourceCurrent(popup))paintIncomingRequestInfo(popup);else closeModal();}}
}
function discoveryHeroTop(item,{focus=false}={}){return `<div class="discovery-hero-top"><div class="discovery-metrics">${discoveryMatchScore(item)}</div><div class="discovery-owner">${ownerInfo(item)}</div>${focus?`<div class="discovery-hero-focus">${specialization(item)}</div>`:''}</div>`;}
function openMatchInfo(kind){const item=feed[0];if(item?.kind===kind)return openConnectionScore(kind,item.id);}
function matchingTags(item){return matchComparisonMarkup(item,{otherIsSearch:item.kind==='search'||(!item.kind&&isSeller())});}
let connectionScorePopup=null;
function currentConnectionScorePopup(popup=connectionScorePopup){
 return !!popup&&popup===connectionScorePopup&&popup.model===model&&popup.session===onboardingSessionKey()&&popup.userId===state?.user?.id&&popup.route===routeLocation.hash&&popup.page===page&&sameActive(popup.active,state?.active)&&document.querySelector('.modal')===popup.modal;
}
function closeStaleConnectionScore(){const popup=connectionScorePopup;if(popup&&!currentConnectionScorePopup(popup)&&document.querySelector('.modal')===popup.modal)closeModal(true);const request=incomingRequestPopup;if(request&&!currentIncomingRequestPopup(request)&&document.querySelector('.modal')===request.modal)closeModal(true);}
function connectionScoreContent(item,{loading=false,error=''}={}){
 return loading?'<p class="detail-copy" role="status">Egyezési feltételek betöltése…</p>':error?`<p class="detail-copy" role="alert">${esc(error)}</p><button class="btn btn-outline" type="button" data-action="connection-score-retry">Újrapróbálom</button>`:matchingTags(item)||'<p class="detail-copy">Ehhez az egyezéshez nincsenek megjeleníthető feltételek.</p>';
}
function paintConnectionScore(popup){if(currentConnectionScorePopup(popup)){const title=document.getElementById('connection-score-title');if(title){title.textContent=matchScoreTitle(popup.item?.score,popup.active.kind);title.className='';}const content=document.getElementById('connection-score-content');if(content)content.innerHTML=connectionScoreContent(popup.item,{loading:popup.loading,error:popup.error});}}
async function loadConnectionScore(popup=connectionScorePopup){
 if(!currentConnectionScorePopup(popup)||!popup.matchId||popup.loading)return;
 popup.controller?.abort();popup.controller=new AbortController();const controller=popup.controller;popup.loading=true;popup.error='';paintConnectionScore(popup);
 try{
  const context=await popup.model.getListingContext(popup.kind,popup.key,{signal:controller.signal});
  if(!currentConnectionScorePopup(popup)||controller.signal.aborted)return;
  if(!sameActive(context?.active,popup.active)){workspaceNeedsRefresh=true;closeModal();return;}
  if(context?.matchId!==popup.matchId||context.item?.kind!==popup.kind||context.item?.id!==popup.id)throw new Error('connection-score-unavailable');
  popup.item=context.item;
 }catch(error){
  if(!currentConnectionScorePopup(popup)||controller.signal.aborted||error.code==='API_READ_CANCELLED')return;
  if(hosted&&error.status===401){await expireSession(error.message);return;}
  popup.error='Az egyezési feltételeket most nem sikerült betölteni.';
 }finally{if(currentConnectionScorePopup(popup)&&popup.controller===controller){popup.loading=false;paintConnectionScore(popup);}}
}
async function openConnectionScore(kind,id,matchId,opener){
 if(busy||feedbackPrompt||!ensureWorkspaceSession()||(!isPublicListing()&&!['discover','incoming','outgoing','matches'].includes(page))||!state?.active?.id)return;
 let item,match=null;
 if(isPublicListing()){
  const view=publicListingView;
  if(!currentListingConnectionView(view)||view.contextError||!sameActive(view.context?.active,state.active))return;
  item=view.context?.item;if(!item||item.kind!==kind||item.id!==id)return;
 }else if(page==='matches'){
  match=activeProfileMatches().find(row=>row.id===matchId);if(!match)return;
  const counterpart=matchCounterpart(match);if(counterpart.kind!==kind||counterpart.entity?.id!==id)return;
  item={...counterpart.entity,kind,score:match.score??match.compatibilityScore,isExact:match.isExact};
  if(!listingHref(kind,item.publicListingKey)||typeof model.getListingContext!=='function')return;
 }else if(page==='discover'){
  if(matchId||tab!=='recommended'||!discoveryReady)return;item=feed[0];if(item?.kind!==kind||item.id!==id)return;
 }else{if(matchId)return;item=(page==='outgoing'?outgoing:incoming).find(row=>row.kind===kind&&row.id===id);if(!item)return;}
 const title=esc(matchScoreTitle(item.score,state.active.kind));
 openModal(`<h2 id="connection-score-title" tabindex="-1">${title}</h2><div id="connection-score-content">${connectionScoreContent(item,{loading:!!match})}</div><div class="modal-actions"><button class="btn btn-dark" type="button" data-action="close">Bezárás</button></div>`,true);
 const popup={model,session:onboardingSessionKey(),userId:state.user.id,route:routeLocation.hash,page,active:{...state.active},modal:document.querySelector('.modal'),kind,id,key:item.publicListingKey,matchId:match?.id||null,item,loading:false,error:'',controller:null};
 connectionScorePopup=popup;popup.modal?.classList.add('connection-score-dialog');popup.modal?.setAttribute('aria-labelledby','connection-score-title');popup.modal?.removeAttribute('aria-label');
 const cleanup=modalCleanup;modalCleanup=()=>{cleanup?.();popup.controller?.abort();if(connectionScorePopup===popup)connectionScorePopup=null;Promise.resolve().then(()=>{if(!document.querySelector('.modal')&&model===popup.model&&onboardingSessionKey()===popup.session&&routeLocation.hash===popup.route&&sameActive(state?.active,popup.active)&&document.contains(opener))opener.focus?.();});};
 document.getElementById('connection-score-title')?.focus();
 if(match)await loadConnectionScore(popup);
}
function recommendationContent(){
 if(activeEntity()?.paused){const property=state.active.kind==='property';return `<section class="empty-state discovery-empty-state discovery-paused-state"><h2>${property?'Az ingatlanod jelenleg szünetel. Ahhoz, hogy újra felfedezhesd a hozzá illő ingatlan-keresőket, aktiváld vissza a hirdetésedet.':'A keresésed jelenleg szünetel. Ahhoz, hogy újra felfedezhesd a hozzá illő ingatlanokat, aktiváld vissza a hirdetésedet.'}</h2><div class="discovery-empty-actions"><button type="button" class="discovery-alert-button listing-resume-button" data-action="listing-resume" data-kind="${esc(state.active.kind)}" data-id="${esc(state.active.id)}">${icon('refresh')}<span>Visszaaktiválás</span></button></div></section>`;}
 if(feedbackPrompt||deferredFeedbackPrompt)return '<div class="feedback-waiting" role="status">Válaszolj a visszajelzés-kérésre, és folytathatod a felfedezést.</div>';
 if(feed.length)return candidateCard(feed[0]);
 if(!discoveryReady&&workspaceLoading)return '<p class="workspace-candidates-loading" role="status">Ajánlatok frissítése…</p>';
 const property=state?.active?.kind==='property',judged=recommendationPage?.hasJudged===true||recommendationConsumed.size>0;
 const title=judged?(property?'Egyelőre minden potenciális érdeklődőt végignéztél az ingatlanodra':'Egyelőre minden, a keresésed alapján szóba jöhető ingatlant végignéztél'):(property?'Még nincs olyan, aki a te ingatlanodhoz hasonlót keres.':'Még nincs a keresésed alapján szóba jöhető ingatlan.');
 const enabled=activeEntity()?.discoveryAlertsEnabled===true,label=property?'Értesítést kérek, ha új potenciális érdeklődők jelennek meg':'Értesítést kérek, ha számomra megfelelő ingatlanok jelennek meg';
 return `<section class="empty-state discovery-empty-state"><h2>${esc(title)}</h2><div class="discovery-empty-actions"><button type="button" class="discovery-share-button" data-action="discovery-share" data-kind="${esc(state?.active?.kind)}" data-id="${esc(state?.active?.id)}">${icon('share')}<span>${property?'Megosztom az ingatlanomat, hogy több érdeklődőt vonzzak be':'Megosztom a keresésemet, hogy több érdeklődőt vonzzak be'}</span></button><button type="button" class="discovery-alert-button${enabled?' is-enabled':''}" data-action="discovery-alert-toggle" data-kind="${esc(state?.active?.kind)}" data-id="${esc(state?.active?.id)}" data-enabled="${enabled?'false':'true'}" aria-pressed="${enabled}">${icon(enabled?'check':'bell')}<span>${enabled?'Értesítünk, ha új ajánlások érkeznek':esc(label)}</span></button>${recommendationPage?.hasRejected&&!recommendationReview?`<button class="discovery-review-button" type="button" data-action="review-rejected">${icon('refresh')}<span>Újra megnézem az elutasított hirdetéseket</span></button>`:''}</div></section>`;
}
function discoveryShareDetails(kind,id){
 if(!ensureWorkspaceSession()||!workspaceCacheCurrent()||page!=='discover'||!sameActive(state?.active,{kind,id}))return null;
 const entity=activeEntity(),href=listingHref(kind,entity?.publicListingKey);
 if(!entity||entity.archived||!href)return null;
 return {title:entity.title||(kind==='property'?'Eladó ingatlan':'Keresés'),url:new URL(href,location.origin).href};
}
async function shareDiscoveryListing(kind,id){
 if(busy)return;
 const data=discoveryShareDetails(kind,id);if(!data)return;
 const owner=model,session=onboardingSessionKey(),route=routeLocation.hash,userId=state.user.id,modal=document.querySelector('.modal'),viewVersion=notificationViewVersion;
 const current=()=>model===owner&&session===onboardingSessionKey()&&routeLocation.hash===route&&state?.user?.id===userId&&sameActive(state.active,{kind,id})&&document.querySelector('.modal')===modal&&notificationViewVersion===viewVersion;
 try{
  if(typeof globalThis.navigator?.share==='function'){await globalThis.navigator.share(data);return;}
  if(typeof globalThis.navigator?.clipboard?.writeText==='function'){
   await globalThis.navigator.clipboard.writeText(data.url);if(current())toast('A hirdetés linkjét a vágólapra másoltuk.');return;
  }
 }catch(error){if(error?.name==='AbortError'||!current())return;}
 if(!current())return;
 openModal(`<h2>Hirdetés megosztása</h2><label for="listing-share-url">Másold ki a hirdetés linkjét:</label><input id="listing-share-url" type="url" readonly value="${esc(data.url)}"><div class="modal-actions"><button type="button" class="btn btn-dark" data-action="close">Bezárás</button></div>`);
 const input=document.getElementById('listing-share-url');input?.focus();input?.select?.();
}
async function startRejectedReview(){
 if(busy||!ensureWorkspaceSession()||!activeEntity()||page!=='discover'||!recommendationPage?.hasRejected)return;
 resetRecommendations();recommendationReview=true;recommendationScope=recommendationScopeFor(state);feed=[];discoveryReady=false;
 await repaintCachedDiscovery();
}
async function toggleDiscoveryAlerts(kind,id,enabled){
 if(busy||!ensureWorkspaceSession()||!['property','search'].includes(kind))return;
 const rows=kind==='property'?state?.properties:state?.searches,entity=rows?.find(row=>row.id===id&&!row.archived);if(!entity||typeof model.setDiscoveryAlerts!=='function')return;
 const scope=captureWorkspaceWrite();
 await run(async release=>{
  const result=await scope.model.setDiscoveryAlerts(kind,id,enabled);
  if(!release()||model!==scope.model||onboardingSessionKey()!==scope.session||state?.user?.id!==scope.userId)return;
  const current=(kind==='property'?state.properties:state.searches).find(row=>row.id===id);if(!current)return;
  current.discoveryAlertsEnabled=result?.enabled===true;
  if(routeLocation.hash===scope.route&&page===scope.page)drawWorkspace();
 });
}
function discoveryAlertSettingsMarkup(kind,entity){
 const enabled=entity.discoveryAlertsEnabled===true,label=enabled?'Ajánlásértesítések kikapcsolása':'Ajánlásértesítések bekapcsolása';
 return `<button type="button" class="discovery-alert-settings owned-profile-alert ${enabled?'is-enabled':'is-disabled'}" data-action="discovery-alert-toggle" data-kind="${kind}" data-id="${esc(entity.id)}" data-enabled="${enabled?'false':'true'}" aria-pressed="${enabled}" aria-label="${label}" title="${label}"><span class="owned-profile-alert-icon" aria-hidden="true">${icon('bell')}</span></button>`;
}

// A confirmed balance is account-wide. Keep its brief feedback outside the
// rendered header so a successful action can repaint without losing it.
let headerCreditObservation=null,headerCreditChange=null,headerCreditTimer=null,headerCreditSequence=0;
const headerCreditDuration=2800;
function resetHeaderCreditFeedback(){
 if(headerCreditTimer!==null)clearTimeout(headerCreditTimer);headerCreditTimer=null;headerCreditObservation=null;headerCreditChange=null;
 document.getElementById('workspace-credit-feedback')?.remove();
}
function headerCreditScopeCurrent(scope){return !!scope&&scope.model===model&&scope.session===onboardingSessionKey()&&scope.userId===(state?.user?.id||landingSessionState()?.user?.id);}
function observeHeaderCreditBalance(snapshot=state){
 const raw=snapshot?.credits,value=Number(raw),userId=snapshot?.user?.id;
 if(!model||!userId||raw==null||typeof raw==='boolean'||!Number.isFinite(value)||value<0)return;
 const scope={model,session:onboardingSessionKey(),userId},previous=headerCreditObservation;
 if(!previous||previous.model!==scope.model||previous.session!==scope.session||previous.userId!==userId){
  resetHeaderCreditFeedback();headerCreditObservation={...scope,value};return;
 }
 if(previous.value===value)return;
 const delta=value-previous.value;headerCreditObservation={...scope,value};
 const at=Date.now();headerCreditChange={...scope,id:++headerCreditSequence,delta,before:previous.value,after:value,at,until:at+headerCreditDuration};
 if(headerCreditTimer!==null)clearTimeout(headerCreditTimer);
 const change=headerCreditChange;
 headerCreditTimer=setTimeout(()=>{if(headerCreditChange===change){headerCreditChange=null;headerCreditTimer=null;paintHeaderCreditFeedback();}},headerCreditDuration);
}
function headerCreditBalanceMarkup(snapshot=state){
 const value=Number(snapshot?.credits);if(!model||!snapshot?.user?.id||snapshot.credits==null||!Number.isFinite(value)||value<0)return '';
 return `<button id="workspace-credit-balance" class="workspace-credit-balance" type="button" data-page="credits" aria-label="${num(value)} kredit – egyenleg">${icon('coins')}<span><span id="workspace-credit-amount">${num(value)}</span> <span class="credits-word">kredit</span></span></button>`;
}
function paintHeaderCreditFeedback({promote=false}={}){
 const change=headerCreditChange,active=change&&headerCreditScopeCurrent(change)&&Date.now()<change.until;
 let feedback=document.getElementById('workspace-credit-feedback');
 if(!active){feedback?.remove();return;}
 if(feedback?.dataset.creditChange!==String(change.id)){
  feedback?.remove();feedback=document.createElement('aside');feedback.id='workspace-credit-feedback';feedback.className=`workspace-credit-feedback ${change.delta<0?'is-credit-debit':'is-credit-addition'}`;
  feedback.dataset.creditChange=String(change.id);feedback.dataset.before=String(change.before);feedback.dataset.after=String(change.after);feedback.dataset.delta=String(change.delta);
  feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');feedback.setAttribute('aria-atomic','true');feedback.setAttribute('popover','manual');
  feedback.setAttribute('aria-label',`${num(Math.abs(change.delta))} kredit ${change.delta<0?'levonva':'jóváírva'}. Korábbi egyenleg: ${num(change.before)} kredit. Új egyenleg: ${num(change.after)} kredit.`);
  feedback.style?.setProperty?.('--credit-change-elapsed',`-${Math.max(0,Date.now()-change.at)}ms`);
  feedback.innerHTML=`<div class="credit-feedback-title">${icon('coins')}<strong>${num(Math.abs(change.delta))} kredit ${change.delta<0?'levonva':'jóváírva'}</strong></div><div class="credit-feedback-balances"><span class="credit-feedback-before"><small>Korábban</small><b>${num(change.before)}</b></span><span class="credit-feedback-arrow" aria-hidden="true">${icon('arrow')}</span><span class="credit-feedback-after"><small>Új egyenleg</small><b>${num(change.after)} <small>kredit</small></b></span></div>`;
  // This account-scoped receipt must survive app/header repainting, automatic
  // recommendation scrolling, and the blurred backdrop of a successful match.
  document.body.appendChild(feedback);promote=true;
 }
 // A manual popover is nonmodal and never takes focus. Its top layer also keeps
 // this short receipt above a native gallery dialog; older browsers use z-index.
 if(promote){feedback.style?.setProperty?.('--credit-change-elapsed',`-${Math.max(0,Date.now()-change.at)}ms`);try{feedback.hidePopover?.();}catch{}try{feedback.showPopover?.();}catch{}}
}
function paintHeaderCreditBalance(){
 const snapshot=workspaceCacheCurrent()?state:landingSessionState(),control=document.getElementById('workspace-credit-balance');
 if(control&&snapshot?.user?.id){const amount=document.getElementById('workspace-credit-amount');if(amount)amount.textContent=num(snapshot.credits);control.setAttribute('aria-label',`${num(snapshot.credits)} kredit – egyenleg`);}
 paintHeaderCreditFeedback();
}
function workspaceHasOwnedProfiles(){return [...(state?.properties||[]),...(state?.searches||[])].some(entity=>!entity.archived);}
document.addEventListener('error',event=>{const image=event.target;if(image?.matches?.('img[data-workspace-profile-photo]'))image.hidden=true;},true);
function workspaceProfilePhoto(active,kind){
 // Match the gallery's main photo and order, including approved demo images
 // and its existing filtering of invalid legacy URLs.
 return kind==='property'?safePropertyPhotoUrls(active?.images)[0]||'':'';
}
function workspaceProfileIconMarkup(active,kind){
 const image=workspaceProfilePhoto(active,kind);
 return icon(kind==='property'?'home':'search')+(image?`<img class="workspace-profile-thumbnail" src="${esc(propertyPhotoThumbnail(image))}" alt="" decoding="async" data-workspace-profile-photo>`:'');
}
function workspaceActiveProfileMarkup(active=activeEntity()){
 const kind=active?state.active.kind:null,label=kind==='property'?'Aktív ingatlanod':kind==='search'?'Aktív keresésed':'Aktív profil',hasProfiles=workspaceHasOwnedProfiles();
 return `<section id="workspace-active-profile" class="workspace-active-profile${active?'':' is-empty'}" aria-label="Aktív profilod"${active?` data-active-kind="${esc(kind)}" data-active-id="${esc(active.id)}"`:''}><span id="workspace-profile-icon" class="workspace-profile-icon" data-profile-photo-key="${esc([kind,active?.id,workspaceProfilePhoto(active,kind)].join('|'))}" aria-hidden="true">${workspaceProfileIconMarkup(active,kind)}</span><button id="workspace-profile-summary" class="workspace-profile-copy workspace-profile-summary" type="button" data-action="active-criteria-summary" aria-haspopup="dialog" aria-labelledby="workspace-profile-label workspace-profile-title"${active?'':' disabled'}><small id="workspace-profile-label" class="strip-label">${label}</small><span id="workspace-profile-title" class="workspace-profile-title strip-title" title="${esc(active?.title||'Nincs aktív profilod')}">${esc(active?.title||'Nincs aktív profilod')}</span></button><button id="workspace-profile-switch" class="workspace-profile-switch" type="button" data-action="${hasProfiles?'activate':'new-profile'}" aria-haspopup="dialog" aria-label="${hasProfiles?active?'Aktív profil váltása':'Aktív profil kiválasztása':'Új profil'}" aria-describedby="workspace-profile-title"><span id="workspace-profile-switch-label"${hasProfiles?' hidden':''}>Új profil</span><span id="workspace-profile-switch-icon" aria-hidden="true">${icon(hasProfiles?'down':'plus')}</span></button></section>`;
}
function updateWorkspaceActiveProfile(){
 observeHeaderCreditBalance(state);paintHeaderCreditBalance();
 const frame=document.getElementById('workspace-active-profile');if(!frame)return;
 const active=activeEntity(),kind=active?state.active.kind:null,hasProfiles=workspaceHasOwnedProfiles();
 const text=(id,value)=>{const node=document.getElementById(id);if(node&&node.textContent!==value)node.textContent=value;};
 frame.classList.toggle('is-empty',!active);
 if(active){frame.dataset.activeKind=kind;frame.dataset.activeId=active.id;}
 else{delete frame.dataset.activeKind;delete frame.dataset.activeId;frame.removeAttribute('data-active-kind');frame.removeAttribute('data-active-id');}
 text('workspace-profile-label',kind==='property'?'Aktív ingatlanod':kind==='search'?'Aktív keresésed':'Aktív profil');
 const summaryControl=document.getElementById('workspace-profile-summary');if(summaryControl)summaryControl.disabled=!active;
 const title=active?.title||'Nincs aktív profilod';text('workspace-profile-title',title);document.getElementById('workspace-profile-title')?.setAttribute('title',title);
 const symbol=document.getElementById('workspace-profile-icon'),photoKey=[kind,active?.id,workspaceProfilePhoto(active,kind)].join('|');if(symbol&&symbol.dataset.profilePhotoKey!==photoKey){symbol.innerHTML=workspaceProfileIconMarkup(active,kind);symbol.dataset.profilePhotoKey=photoKey;}
 const switchLabel=document.getElementById('workspace-profile-switch-label');if(switchLabel)switchLabel.hidden=hasProfiles;const switchControl=document.getElementById('workspace-profile-switch');switchControl?.setAttribute('aria-label',hasProfiles?active?'Aktív profil váltása':'Aktív profil kiválasztása':'Új profil');switchControl?.setAttribute('data-action',hasProfiles?'activate':'new-profile');const switchIcon=document.getElementById('workspace-profile-switch-icon'),switchMarkup=icon(hasProfiles?'down':'plus');if(switchIcon&&switchIcon.innerHTML!==switchMarkup)switchIcon.innerHTML=switchMarkup;
 text('workspace-credit-amount',num(state.credits));document.getElementById('workspace-credit-balance')?.setAttribute('aria-label',`${num(state.credits)} kredit – egyenleg`);
}
function drawWorkspace(){if(notificationPopup||isOnboarding()){workspaceNeedsRefresh=true;return;}cancelDiscoveryMotion();observeHeaderCreditBalance(state);syncActivityCardVisit();const active=activeEntity();document.title=`${page==='insights'?statisticsTitle():titles[page]} · lakáspiac.com`;document.getElementById('app').innerHTML=`${sidebar()}<main class="main"><header class="topbar"><button class="icon-button mobile-menu" data-action="menu" aria-label="Menü megnyitása">${icon('menu')}</button><div class="breadcrumb">${icon('home')}${icon('chevron')}<strong>${page==='insights'?statisticsTitle():titles[page]}</strong></div>${workspaceActiveProfileMarkup(active)}<div class="topbar-right"><span class="workspace">${esc(environmentLabel())}</span>${headerCreditBalanceMarkup(state)}<button id="notifications-top-button" class="icon-button notification" data-action="notifications-popup" aria-haspopup="dialog" aria-expanded="false" aria-controls="notification-popup-panel" aria-label="Értesítések${state.newNotificationCount?`, ${num(state.newNotificationCount)} új`:``}">${icon('bell')}<span id="notifications-top-count" class="notification-count profile-activity-badge is-notification is-new" ${state.newNotificationCount?'':'hidden'}>${state.newNotificationCount?num(state.newNotificationCount)+' új':''}</span></button><button class="avatar topbar-avatar" data-page="settings" aria-label="Profilbeállítások">${esc(state.user.avatar||initials(state.user.name))}</button></div></header><div class="content">${['discover','messages'].includes(page)?'':heading()}${['incoming','matches'].includes(page)?activityProfileOverviewMarkup(page):''}${workspaceStatusMarkup()}${['discover','insights','settings'].includes(page)?feedbackScenarioPanel():''}${feedbackScenarioResetting?'<div class="feedback-scenario-resetting" role="status">A visszajelzés-próba újraindul…</div>':page==='discover'?explore(active):page==='properties'||page==='searches'?entitiesPage():page==='incoming'?incomingLikesPage():page==='outgoing'?outgoingRequestsPage():page==='matches'?matchesPage():page==='messages'?messagesPage():page==='credits'?creditsPage():page==='notifications'?notificationsPage():page==='insights'?propertyInsightsPage():settingsPage()}<footer class="page-footer"><span>${icon('shield')}Biztonságos találkozások. Valódi lehetőségek.</span><span class="footer-brand">lakáspiac<b>.com</b></span></footer></div></main><div id="notification-popup-root"></div>`;paintHeaderCreditFeedback();bindLocal();animateNextRecommendation();observeCandidateImpression();scheduleChatRead();markRenderedMatchesSeen();if(feedbackPrompt)openFeedbackPrompt();else showOnboardingCreated();}
let emailNotificationResume=null;
function emailNotificationAuthHandoffPending(){return !!loadEmailNotificationIntent();}
function emailNotificationHandoffRoute(){return ['#login','#register','#verify-email','#notifications'].includes(routeLocation.hash);}
function emailNotificationEntryUnavailable(){
 document.getElementById('app').innerHTML=`<main class="auth-main">${siteBrandMarkup()}<section class="panel"><h1>Az értesítés nem nyitható meg.</h1><p>A hivatkozás hibás vagy már nem érvényes.</p><a class="btn btn-dark" href="/#landing">Kezdőoldal</a></section></main>`;
}
async function openEmailNotificationEntry(parsed){
 if(parsed.invalid){clearEmailNotificationIntent();emailNotificationEntryUnavailable();return true;}
 let intent=loadEmailNotificationIntent();
 try{if(intent?.notificationId!==parsed.notificationId||intent?.action!==parsed.action||intent?.view!==parsed.view){cancelNotificationOpens();notificationViewVersion++;intent=saveEmailNotificationIntent(createEmailNotificationIntent(parsed.notificationId,Date.now(),{...(parsed.action?{action:parsed.action}:{}),...(parsed.view?{view:parsed.view}:{})}));}}
 catch{emailNotificationEntryUnavailable();return true;}
 history.replaceState(null,'','/'+(location.search||'')+'#notifications');
 if(!model){authMode='login';authMessage='';history.replaceState(null,'','/'+(location.search||'')+'#login');authPage();return true;}
 return await resumeEmailNotificationAfterAuth();
}
async function resumeEmailNotificationAfterAuth(){
 const intent=loadEmailNotificationIntent();if(!intent||!emailNotificationHandoffRoute()||!model)return false;
 if(emailVerificationPending()){emailAuthReturn=true;openEmailCodePage();return true;}
 if(emailNotificationResume?.nonce===intent.nonce&&emailNotificationResume.model===model&&emailNotificationResume.session===onboardingSessionKey())return true;
 if(emailNotificationResume){cancelNotificationOpens();notificationViewVersion++;}
 const context={nonce:intent.nonce,model,session:onboardingSessionKey()};emailNotificationResume=context;
 const current=()=>emailNotificationResume===context&&model===context.model&&onboardingSessionKey()===context.session
  &&loadEmailNotificationIntent()?.nonce===intent.nonce&&routeLocation.hash==='#notifications';
 try{
  history.replaceState(null,'','/'+(location.search||'')+'#notifications');page='notifications';closeModal(true);
  await render({reuse:true,preserve:true});
  if(!current())return true;
  if(!state?.user?.id||state.user.id!==context.model.userId){clearEmailNotificationIntent(intent.nonce);notificationUnavailable();return true;}
  if(workspaceError)return true;
  await openNotification(intent.notificationId,{emailEntry:true,action:intent.action,view:intent.view});
  if(model===context.model&&onboardingSessionKey()===context.session&&!['#login','#register','#verify-email'].includes(routeLocation.hash))clearEmailNotificationIntent(intent.nonce);
  return true;
 }catch(error){
  if(current()){clearEmailNotificationIntent(intent.nonce);if(hosted&&error.status===401)await expireSession(error.message);else notificationUnavailable();}
  return true;
 }finally{if(emailNotificationResume===context){emailNotificationResume=null;if(!emailNotificationHandoffRoute()&&!parseEmailRoute(routeLocation.hash))clearEmailNotificationIntent(intent.nonce);}}
}
async function render(options={}){
 retireSiblingEmailConfirmation();
 const notificationEntry=parseEmailNotificationRoute(routeLocation.hash);
 if(notificationEntry)return await openEmailNotificationEntry(notificationEntry);
 if(!emailNotificationResume&&emailNotificationAuthHandoffPending()){
  if(model&&emailNotificationHandoffRoute())return await resumeEmailNotificationAfterAuth();
  if(!emailNotificationHandoffRoute()&&!parseEmailRoute(routeLocation.hash))clearEmailNotificationIntent();
 }
 if(emailSettingsCache?.loading&&(page!=='settings'||routeLocation.hash!=='#settings')){emailSettingsCache.controller?.abort();emailSettingsCache.flight=null;emailSettingsCache.loading=false;}
 const emailSession=emailCodeView?.session??emailActionView?.session;
 if(emailSession!==undefined&&emailSession!==onboardingSessionKey()){retireEmailAction();emailCodeView=null;try{model=getModel();}catch{model=null;}}
 const emailRoute=parseEmailRoute(routeLocation.hash);
 if(emailRoute?.mode==='verify-email'||emailVerificationPending()&&!isPublicVerificationRoute()&&!emailRoute){renderVersion++;cancelWorkspaceRead();cancelPublicListingRequest();cancelListingMap();cancelNotificationOpens();cleanupPublicEditor();closeModal(true);retireEmailAction();openEmailCodePage(emailRoute);return true;}
 if(!isEmailAccountRoute()){if(emailCodeView)emailCodeView.token=null;emailCodeView=null;}
 if(emailRoute){renderVersion++;cancelWorkspaceRead();cancelPublicListingRequest();cancelListingMap();cancelNotificationOpens();impressionObserver?.disconnect();cleanupPublicEditor();closeModal(true);showEmailAccountPage(emailRoute);return true;}
 retireEmailAction();

 if(onboardingPhotoPayment&&!currentOnboardingPhotoPayment(onboardingPhotoPayment))clearOnboardingPhotoPayment();
 syncDiscoveryInterestFeedback();
 if(page==='discover')tab='recommended';
 closeStalePropertyPhotoGallery();
 syncActiveProfileProgressSession();syncActivityCardVisit();
 cancelLandingReadIfAway();
 routeLocation.normalize();
 syncMessagesRoute();
 syncRequestMenuRoute();
 closeStaleConnectionScore();
 if(notificationPopup&&(notificationPopup.route!==routeLocation.hash||notificationPopup.model!==model||notificationPopup.session!==onboardingSessionKey()))closeNotificationsPopup({restoreFocus:false});
 syncNotificationMenuVisit();
 if(!isPublicListing()&&!isPublicLanding()&&!routeLocation.hash.startsWith('#campaign/'))document.querySelector('meta[name="robots"]')?.setAttribute('content','noindex, nofollow');
 if(isPropertyPointMap()||propertyPointPageContext){if(await renderPropertyPointRoute())return true;}
 const campaign=routeLocation.hash.match(/^#campaign\/(seller|buyer)$/)?.[1];
 if(campaign){renderVersion++;cancelWorkspaceRead();cancelPublicListingRequest();cancelListingMap();cancelNotificationOpens();impressionObserver?.disconnect();cleanupPublicEditor();closeModal(true);publicPageMetadata(campaignMetadata(campaign));document.getElementById('app').innerHTML=campaignPage(campaign);if(hasVerifiedSession()){const login=document.querySelector('.campaign-header a[href="/#login"]');if(login)login.outerHTML=headerCreditBalanceMarkup(landingSessionState())+landingAvatarMarkup({href:'/#discover'});paintHeaderCreditFeedback();}if(campaign==='seller')bindSellerCampaign();else bindBuyerCampaign();return true;}
 if(isMapView()){renderVersion++;cancelPublicListingRequest();cancelNotificationOpens();cancelWorkspaceRead();impressionObserver?.disconnect();impressionObserver=null;if(feedbackPrompt){deferredFeedbackPrompt=feedbackPrompt;feedbackPrompt=null;}cleanupPublicEditor();closeModal(true);await listingMapPage();return true;}
 cancelListingMap();
 if(isMapSearch()){renderVersion++;cancelPublicListingRequest();cancelNotificationOpens();cancelWorkspaceRead();impressionObserver?.disconnect();impressionObserver=null;if(feedbackPrompt){deferredFeedbackPrompt=feedbackPrompt;feedbackPrompt=null;}if(document.getElementById('map-search-page'))return true;cleanupPublicEditor();closeModal(true);drawMapSearchPage();return true;}
 if(isPublicListing()){if(feedbackPrompt){deferredFeedbackPrompt=feedbackPrompt;feedbackPrompt=null;}cancelWorkspaceRead();impressionObserver?.disconnect();cleanupPublicEditor();closeModal(true);await publicListingPage();if(!listingEntryAuthResume)void resumeListingEntryAfterAuth();return true;}
 cancelPublicListingRequest();
 invalidateReplacedOnboardingWork();
 if(page!=='notifications'||isMapSearch()||isMapView()||isPublicLanding()||isOnboarding()||['#login','#register'].includes(routeLocation.hash))cancelNotificationOpens();
 if(!ensureWorkspaceSession())return false;
 const session=onboardingSessionKey(),currentModel=model,targetPage=page,targetTab=tab,route=routeLocation.hash;
 if(options.reuse&&workspaceRead&&workspaceRead.model===model&&workspaceRead.session===session&&workspaceRead.page===page&&workspaceRead.tab===tab&&workspaceRead.route===route)return workspaceRead.promise;
 const version=++renderVersion;cancelWorkspaceRead();cancelRecommendationRefill();impressionObserver?.disconnect();impressionObserver=null;
 if(isOnboarding()){await onboardingPage();return true;}
 cleanupPublicEditor();
 const draft=readOnboardingDraft();
 if(!onboardingSaving&&!onboardingSaveError&&mayResumeOnboarding()&&model&&draft&&['awaiting-auth','saving','awaiting-photo-payment','uploading-photos'].includes(draft.phase)&&await completeOnboardingDraft())return true;
 if(isPublicLanding()){publicPageMetadata({title:'lakáspiac.com — Találj rá az igazira',description:'Találjon egymásra az otthon és az elképzelés. Kölcsönös érdeklődésen alapuló ingatlanpárosítás.',path:'/'});feedbackScenario=null;await landingPage();return true;}
 if((hosted&&!model)||['#login','#register'].includes(routeLocation.hash)){authMode=routeLocation.hash==='#register'?'register':'login';authPage();return true;}
 const controller=typeof globalThis.AbortController==='function'?new AbortController():null;
 const context={version,model:currentModel,session,page:targetPage,tab:targetTab,route,controller,startedAt:Date.now(),promise:null};workspaceRead=context;
 const current=()=>workspaceRead===context&&version===renderVersion&&model===currentModel&&onboardingSessionKey()===session&&page===targetPage&&tab===targetTab&&routeLocation.hash===route;
 const dirtyAtStart=workspaceDirtyVersion,notificationReadsAtStart=notificationReadVersion,profileVersionsAtStart=new Map(profileCounterVersions),retainedComposer=validChatComposer()?chatComposerContext:null;
 workspaceLoading=true;workspaceError='';workspaceNeedsRefresh=false;updateWorkspaceStatus();
 if(!workspaceCacheCurrent())document.getElementById('app').innerHTML='<main class="auth-main">'+siteBrandMarkup()+'<p role="status">Munkatér betöltése…</p></main>';
 const task=(async()=>{
  try{
   if(initError)throw new Error(initError);
   const readOptions=controller?{signal:controller.signal}:{};
   const chatRoute=targetPage==='messages'?parseMessagesRoute(route):null;let exactMatchId=!options.resolveAllMatches&&targetPage!=='matches'?(chatRoute?.id||(typeof options.resolveMatchId==='string'?options.resolveMatchId:null)):null;
   let messageMode=targetPage==='messages'?(options.resolveAllMatches||!exactMatchId?'latest':'full'):'none';
   const needsMatches=!!options.resolveAllMatches||!chatRoute?.invalid&&(['matches','messages'].includes(targetPage)||!!options.resolveMatchId);
   const matchReadOptions={...readOptions,activeOnly:true,messageMode,...(exactMatchId?{matchId:exactMatchId}:{})};
   const pagedMatchView=targetPage==='matches'&&!options.resolveAllMatches&&typeof currentModel.matchesPage==='function';
   const readMatches=()=>pagedMatchView?currentModel.matchesPage({...readOptions,limit:50}):currentModel.matches(matchReadOptions);
   // Scoped conversations can run beside owned-profile reads once this account
   // is verified. After an activation, wait for the new active-profile snapshot.
   // The first read still verifies the viewer before mapping private budgets.
   const parallelMatches=needsMatches&&workspaceCacheCurrent()&&currentModel.userId===state?.user?.id&&(!currentModel.active||sameActive(currentModel.active,state.active));
   const [nextState,earlyMatches,earlyNotifications]=await Promise.all([
    currentModel.getState({...readOptions,includeLedger:targetPage==='credits',includeDecisions:false}),
    parallelMatches?readMatches():null,
    targetPage==='notifications'?currentModel.notifications(readOptions):null
   ]);if(!current())return false;
   observeActiveProfile(nextState,currentModel,session);
   const nextMatchesScope=JSON.stringify([nextState.user?.id,nextState.active?.kind,nextState.active?.id]),refreshMatches=needsMatches,activeChanged=!!state&&!sameActive(state.active,nextState.active);
   if(activeChanged&&targetPage==='messages'){retireChatComposer();exactMatchId=null;messageMode='latest';delete matchReadOptions.matchId;matchReadOptions.messageMode=messageMode;}
   const scope=recommendationScopeFor(nextState);if(scope!==recommendationScope){resetRecommendations();recommendationScope=scope;feed=[];incoming=[];incomingPage=null;outgoing=[];outgoingPage=null;discoveryReady=false;}
   const insightsProfile=targetPage==='insights'?activeInsightsProfile(nextState):null;
   const needsDiscovery=targetPage==='discover'&&targetTab==='recommended'&&!(nextState.active?.kind==='property'?nextState.properties:nextState.searches)?.find(item=>item.id===nextState.active?.id)?.paused,needsScenario=hostedTest&&['discover','insights','settings'].includes(targetPage)&&(targetPage!=='insights'||nextState.active?.kind==='property');
   // Only the browser demo has a geometry preparation hook. Hosted API scores
   // remain authoritative and never depend on public display-map data.
   const readDiscovery=read=>{const prepared=currentModel.mode!=='api'&&typeof currentModel.prepareRecommendations==='function'?currentModel.prepareRecommendations({...readOptions,reviewRejected:recommendationReview}):null;return prepared?.then?prepared.then(()=>current()?read():null):read();};
   const data=await Promise.all([
    needsDiscovery?readDiscovery(()=>currentModel.recommendations?currentModel.recommendations({...readOptions,reviewRejected:recommendationReview}):Promise.resolve(currentModel.feed({...readOptions,reviewRejected:recommendationReview})).then(items=>({items,stage:items.length?'exact':'empty'}))):null,
    refreshMatches?(parallelMatches&&!activeChanged?earlyMatches:readMatches()):null,targetPage==='incoming'?readDiscovery(()=>currentModel.incomingLikes(readOptions)):null,
    targetPage==='outgoing'?readDiscovery(()=>currentModel.outgoingRequests({...readOptions,sort:outgoingSort})):null,earlyNotifications,
    needsDiscovery&&typeof currentModel.pendingFeedback==='function'?currentModel.pendingFeedback(readOptions):undefined,
    insightsProfile?readProfileInsights(currentModel,insightsProfile,readOptions):null,
    needsScenario&&typeof currentModel.getFeedbackScenario==='function'?currentModel.getFeedbackScenario(readOptions):undefined
   ]);
   if(!current())return false;
   const [recommended,nextMatches,nextIncoming,nextOutgoing,nextNotifications,pending,nextInsights,nextScenario]=data;
   if(recommended&&Object.hasOwn(recommended,'active')&&!sameActive(recommended.active,nextState.active))return false;
   // A refresh started before a read acknowledgement must not bring back its unread badge.
   if(notificationReadVersion!==notificationReadsAtStart&&state)nextState.unreadNotificationCount=state.unreadNotificationCount;
   else if(targetPage==='notifications'&&nextNotifications?.unreadCount!=null)nextState.unreadNotificationCount=Math.max(0,Number(nextNotifications.unreadCount)||0);
   if(targetPage==='notifications'&&nextNotifications?.newCount!=null)Object.assign(nextState,mergeNotificationBadge(nextState,nextNotifications.newCount,nextNotifications.visitedAt));
   if(state?.user?.id===nextState.user?.id)Object.assign(nextState,mergeNotificationBadge(state,nextState.newNotificationCount,nextState.notificationLastVisitAt));
   if(pagedMatchView&&(!Array.isArray(nextMatches?.items)||nextState.active?.id&&!sameActive(nextMatches.active,nextState.active)))return false;
   mergeProfileActivityRead(nextState,profileVersionsAtStart);
   state=nextState;workspaceCacheModel=currentModel;workspaceCacheSession=session;observeHeaderCreditBalance(state);closeStaleConnectionScore();
   if(refreshMatches){matches=mergeActiveMatchRead(pagedMatchView?nextMatches.items:nextMatches,nextState,{exactMatchId,messageMode,preserveUnread:profileCounterVersion(nextState.active,'messages')!==(profileVersionsAtStart.get(JSON.stringify([nextState.user?.id,nextState.active?.kind,nextState.active?.id,'messages']))||0)});matchesInitialized=!exactMatchId;matchesScope=nextMatchesScope;matchesPageState=pagedMatchView?{...nextMatches,items:matches}:null;}
   else if(nextMatchesScope!==matchesScope){matches=[];matchesPageState=null;matchesInitialized=false;matchesScope='';}
   if(activeChanged&&targetPage==='messages'){retireChatComposer();chatId=null;history.replaceState(null,'','/'+(location.search||'')+'#messages');}
   if(targetPage==='incoming'){incomingPage=filterConnectedIncomingPage(nextIncoming);incoming=incomingPage&&sameActive(incomingPage.active,state.active)?incomingPage.items:[];}
   if(targetPage==='outgoing'){outgoingPage=nextOutgoing&&Array.isArray(nextOutgoing.items)?nextOutgoing:null;outgoing=outgoingPage&&sameActive(outgoingPage.active,state.active)?outgoingPage.items:[];}
   if(targetPage==='notifications')notificationPage=mergeNotificationReads(nextNotifications);
   if(needsDiscovery){
    acceptFeedbackPrompt(normalizeFeedbackPrompt(pending));
    adoptRecommendationPage(recommended);
   }
   if(targetPage==='insights')insightsData=insightsProfile?checkedInsightsData(nextInsights,insightsProfile):null;
   if(needsScenario)feedbackScenario=nextScenario?.available?nextScenario:null;
   workspaceLoading=false;workspaceError='';workspaceNeedsRefresh=false;
   if(options.preserve&&!(targetPage==='messages'&&activeChanged)&&(workspaceDirtyVersion!==dirtyAtStart||hasWorkingWorkspaceForm()||retainedComposer&&validChatComposer(retainedComposer))){updateWorkspaceActiveProfile();updateActiveProfileNav();updateWorkspaceStatus();if(retainedComposer&&validChatComposer(retainedComposer)&&!document.querySelector('.modal')&&!notificationPopup)updateRenderedChatHistory(retainedComposer);else scheduleChatRead();markRenderedMatchesSeen();mountActivityPaging();if(feedbackPrompt)openFeedbackPrompt();return true;}
   drawWorkspace();if(targetPage==='notifications')recordNotificationMenuVisit(nextNotifications);return true;
  }catch(error){
   if(error.code==='EMAIL_VERIFICATION_REQUIRED'&&pendingEmailReceiptCurrent(currentModel,route)){showEmailVerificationRequired();return false;}
   if(!current()||error.code==='API_READ_CANCELLED')return false;
   if(error.code==='EMAIL_VERIFICATION_REQUIRED'){showEmailVerificationRequired();return false;}
   if(hosted&&error.status===401){await expireSession(error.message);return false;}
   workspaceLoading=false;workspaceError='A frissítés nem sikerült. A meglévő adatok megmaradtak.';workspaceNeedsRefresh=true;
   if(workspaceCacheCurrent()){updateWorkspaceStatus();return false;}
   document.getElementById('app').innerHTML=`<main style="max-width:700px;margin:15vh auto;padding:25px">${siteBrandMarkup()}${hosted?`<div class="notice">${esc(environmentLabel())}</div>`:''}<div class="error-box" style="margin-top:25px"><h2>Nem érhető el a munkatér</h2><p>${esc(error.message)}</p>${hosted?'<button class="btn btn-dark" data-action="retry" style="margin:20px 10px 0 0">Újrapróbálom</button>':''}<button class="btn btn-outline" data-action="disconnect" style="margin-top:20px">${hosted?'Kijelentkezés':'Kezdőoldal'}</button></div></main>`;return false;
  }finally{if(workspaceRead===context){workspaceRead=null;workspaceLoading=false;updateWorkspaceStatus();}}
 })();context.promise=task;return task;
}
function initials(name){return name?.split(' ').map(x=>x[0]).slice(0,2).join('')||'NA'}
const profileActivityField={incoming:'pendingIncomingLikeCount',messages:'unreadMessageCount',matches:'unseenMatchCount'};
const profileActivityExtraFields={incoming:['unseenIncomingLikeCount'],messages:['conversationCount'],matches:['totalMatchCount']};
function profileActivityRows(){
 const active=state?.active,visible=activeProfileMatches(),fallback={pendingIncomingLikeCount:Math.max(0,Number(state?.pendingIncomingLikeCount)||0),unreadMessageCount:visible.reduce((sum,row)=>sum+(Number(row.unread)||0),0),unseenMatchCount:visible.filter(row=>!row.seenAt).length,totalMatchCount:visible.length,conversationCount:visible.filter(row=>latestMessage(row)).length};
 const rows=Array.isArray(state?.profileActivity)?state.profileActivity:active?.id?[{...active,...fallback}]:[];
 return rows.map(row=>sameActive(row,active)?{...fallback,...row}:row);
}
function profileActivityCounts(pageId,profile=state?.active){
 const row=profileActivityRows().find(row=>row.kind===profile?.kind&&row.id===profile?.id);
 return Math.max(0,Math.floor(Number(row?.[profileActivityField[pageId]])||0));
}
function profileActivityTotal(pageId,{inactiveOnly=false}={}){
 return profileActivityRows().filter(row=>!inactiveOnly||!sameActive(row,state?.active)).reduce((sum,row)=>sum+Math.max(0,Math.floor(Number(row[profileActivityField[pageId]])||0)),0);
}
function updateProfileActivityCount(profile,pageId,value,extras={}){
 const key=JSON.stringify([state?.user?.id,profile?.kind,profile?.id,pageId]);profileCounterVersions.set(key,profileCounterVersion(profile,pageId)+1);while(profileCounterVersions.size>1000)profileCounterVersions.delete(profileCounterVersions.keys().next().value);
 const row=state?.profileActivity?.find(row=>sameActive(row,profile));if(row){row[profileActivityField[pageId]]=Math.max(0,Math.floor(Number(value)||0));for(const field of profileActivityExtraFields[pageId]||[])if(Number.isInteger(extras[field])&&extras[field]>=0)row[field]=extras[field];}
}
function navBadgeDetails(p,count){
 const tracked=!!ACTIVITY_COUNT_FIELDS[p],badge=p==='notifications'?selectNotificationBadge(state):tracked?selectActivityBadge(profileActivityRows(),state?.active,p):{count:Math.max(0,Math.floor(Number(count)||0)),isNew:false,isInactive:false};
 const total=badge.count,scope=badge.isInactive?'más profiljaidhoz':'az aktív profilodhoz';
 const unit=p==='notifications'?(badge.isNew?'új értesítés':'olvasatlan értesítés'):p==='incoming'?(badge.isNew?'új kérelem':'megválaszolatlan kérelem'):p==='matches'?(badge.isNew?'új párosítás':'párosítás'):badge.isNew?'új üzenet':'beszélgetés';
 const name=p==='notifications'?'Értesítések':p==='incoming'?'Kapcsolatfelvételi kérelmek':p==='matches'?'Kölcsönös érdeklődés':p==='messages'?'Üzenetek':'';
 return {...badge,total,label:name+(total?`, ${num(total)} ${unit}${p==='notifications'?'':' '+scope}`:'')};
}
function patchActivityBadge(node,badge,{notification=false}={}){
 if(!node)return;node.hidden=!badge.count;node.textContent=activityBadgeText(badge);node.classList.add('profile-activity-badge');
 const classes=new Set(activityBadgeClasses(badge,{notification}).split(' '));
 for(const name of ['is-active','is-inactive','is-notification','is-new','is-total','is-zero-new'])node.classList.toggle(name,classes.has(name));
}
function updateActiveProfileNav(){
 for(const p of ['incoming','matches','messages']){const badge=navBadgeDetails(p);patchActivityBadge(document.getElementById(p+'-nav-count'),badge);document.getElementById(p+'-nav-button')?.setAttribute('aria-label',badge.label);}
 if(typeof updateMessageProfilePicker==='function')updateMessageProfilePicker();
}
function navButton(p,name,i,count){
 const badge=navBadgeDetails(p,count),tracked=['notifications','incoming','matches','messages'].includes(p);
 return `<button class="nav-button ${page===p?'active':''}" data-page="${p}" ${tracked?`id="${p}-nav-button" aria-label="${esc(badge.label)}"`:''}>${icon(i)}${name}${tracked?`<span id="${p}-nav-count" class="nav-count ${activityBadgeClasses(badge,{notification:p==='notifications'})}" ${badge.count?'':'hidden'}>${activityBadgeText(badge)}</span>`:badge.total?`<span class="nav-count">${num(badge.total)}</span>`:''}</button>`;
}
function requestNavigationMarkup(){
 const expanded=requestMenuExpanded;
 const parent=navButton('incoming','Kapcsolatfelvételi kérelmek','inbox')
  .replace('data-page="incoming"',`data-page="incoming" aria-expanded="${expanded}" aria-controls="connection-request-subnav"`)
  .replace('class="nav-button ',`class="nav-button ${page==='outgoing'?'active ':''}`);
 return `<div class="connection-request-parent">${parent}<div id="connection-request-subnav" class="connection-request-subnav"${expanded?'':' hidden'}><button type="button" class="nav-button${page==='incoming'?' active':''}" id="incoming-subnav-button" data-page="incoming"${page==='incoming'?' aria-current="page"':''}>Bejövő</button><button type="button" class="nav-button${page==='outgoing'?' active':''}" id="outgoing-subnav-button" data-page="outgoing"${page==='outgoing'?' aria-current="page"':''}>Kimenő</button></div></div>`;
}
function setRequestMenuExpanded(expanded){
 requestMenuExpanded=!!expanded;
 document.getElementById('incoming-nav-button')?.setAttribute('aria-expanded',String(requestMenuExpanded));
 const subnav=document.getElementById('connection-request-subnav');if(subnav)subnav.hidden=!requestMenuExpanded;
}
function syncRequestMenuRoute(){
 // Keep an explicit dismissal through refreshes, but reveal request routes on navigation.
 const route=routeLocation.hash;if(route===requestMenuRoute)return;requestMenuRoute=route;
 setRequestMenuExpanded(['#incoming','#outgoing'].includes(route));
}
function dismissWorkspaceMenus(target){
 if(feedbackPrompt||target.closest?.('[data-action="menu"]'))return;
 const sidebar=document.getElementById('sidebar');if(sidebar&&!sidebar.contains(target))sidebar.classList.remove('open');
 if(requestMenuExpanded&&!target.closest?.('.connection-request-parent'))setRequestMenuExpanded(false);
}
function sidebar(){return `<aside class="sidebar" id="sidebar">${siteBrandMarkup('href="#discover" data-page="discover"','workspace-brand')}<div class="brand-caption">Ahol a jó üzlet rád talál.</div><nav aria-label="Fő navigáció">${navButton('discover','Felfedezés','compass')}${requestNavigationMarkup()}${navButton('matches','Kölcsönös érdeklődés','connections')}${navButton('messages','Üzenetek','chat')}${navButton('notifications','Értesítések','bell',state.newNotificationCount)}${navButton('insights',statisticsTitle(),'chart')}<div class="nav-label">SAJÁT TÉR</div>${navButton('properties','Saját ingatlanok','building')}${navButton('searches','Kereséseim','search')}${navButton('credits','Pénzügyeim','wallet')}<div class="nav-label">FIÓK</div>${navButton('settings','Beállítások','settings')}</nav><div class="sidebar-bottom"><div class="tip"><span class="tip-art">${icon('leaf')}</span><h3>Egy lépéssel<br>közelebb az otthonhoz.</h3><p>A megfelelő találkozás mindent megváltoztathat.</p><button data-action="help">Hogyan működik? ${icon('arrow')}</button></div><button class="profile-button" data-page="settings"><span class="avatar photo">${esc(state.user.avatar||initials(state.user.name))}</span><span><strong>${esc(state.user.name)}</strong></span>${icon('down')}</button></div></aside>`}
function heading(){const texts={insights:['Ismerd meg az ingatlanod fogadtatását.','Megjelenések, érdeklődések és név nélküli visszajelzések, ingatlanonként.'],notifications:['A fontos visszajelzések egy helyen.','Kedvelések, párosítások, üzenetek és visszajelzések minden profilodhoz.'],incoming:['Kapcsolatfelvételi kérelmek',''],outgoing:['Akiknek kapcsolatfelvételi kérelmet küldtél.',''],discover:['Új ajánlatok. A te igényeidre.','A már elbírált hirdetéseket nem mutatjuk újra ehhez a kereséshez.'],matches:['Akikkel kölcsönös az érdeklődés',''],messages:['Beszéljétek meg a következő lépést.','A jó otthonhoz egy jó beszélgetés is közelebb visz.'],properties:['Minden otthon egy új lehetőség.','Kezeld ingatlanjaidat, és találd meg a hozzájuk illő vevőket.'],searches:['Mondd el, mire vágysz.','Az otthonkeresés a te elképzeléseiddel kezdődik.'],credits:['A megfelelő figyelem érték.','Ajánld az ingatlanodat azoknak, akik éppen ilyet keresnek.'],settings:['A te személyes tered.','Profiladatok, adatvédelem és kapcsolat a szerverrel.']};let [title,desc]=texts[page];if(page==='insights'){title=statisticsTitle();desc=isSeller()?'Az aktív ingatlanod megjelenései, érdeklődései és visszajelzései.':'Az aktív keresésed megjelenései, érdeklődései és párosításai.';}if(page==='incoming'&&activeEntity())title=isSeller()?'Akiknek tetszik az ingatlanod':'Akiknek lehet számodra megfelelő ingatlanuk';if(page==='discover'&&isSeller()){title='Találd meg, kit érdekel az ingatlanod.';desc='Konkrét keresések, célzott ajánlatok és valódi visszajelzések.'}return `<section class="page-heading${['properties','searches'].includes(page)?' owned-profiles-heading':''}"><div>${page==='discover'?'<div class="eyebrow">Egy új történet kezdete</div>':''}<h1>${title}</h1>${desc?`<p>${desc}</p>`:''}</div>${page==='outgoing'?outgoingSortMarkup():''}${['discover','properties','searches'].includes(page)?`<button class="btn btn-dark" data-action="new" ${page==='properties'?'data-kind="property"':page==='searches'?'data-kind="search"':''}>${icon('plus')}${page==='properties'?'Új ingatlan':page==='searches'?'Új keresés':'Új létrehozása'}</button>`:''}</section>`}
function explore(active){if(!active)return workspaceHasOwnedProfiles()?empty('Válassz aktív profilt.','Aktiválj egy ingatlant vagy keresést az ajánlásokhoz.','home','Profil kiválasztása','activate'):`<section class="panel discovery-profile-chooser" aria-label="Új profil létrehozása">${newEntityChooserMarkup()}</section>`;return `<div class="explore-grid discovery-full-width"><section class="discovery-main">${recommendationContent()}</section></div>`}
function listingLocationMarkup(item){
 const text=esc(locationLabel(item))+(item.kind==='property'&&item.neighborhood?' · '+esc(item.neighborhood):'');
 const mapAvailable=item.kind==='property'||entityLocations(item).some(place=>place.kind!=='street');
 return mapAvailable&&item.publicListingKey?`<button type="button" class="location listing-location-link" data-action="public-listing-map" data-kind="${esc(item.kind)}" data-key="${esc(item.publicListingKey)}" aria-label="${esc(locationLabel(item))} megtekintése a térképen">${icon('pin')}<span class="listing-location-name">${text}</span><span class="listing-location-map-label">${icon('map')}Térképen</span></button>`:`<div class="location">${icon('pin')}${text}</div>`;
}
function listingTitleMarkup(item){
 const href=listingHref(item.kind||'property',item.publicListingKey),title=esc(item.title);
 return href?`<a class="listing-title-link" href="${esc(href)}" data-action="details">${title}</a>`:title;
}
function propertyMarkup(item,detail=false){const gallery=detail?'detail':'candidate',images=item.images?.length?item.images:['/assets/living.jpg'];return `<div class="property-image discovery-property-collage">${item.images?.length?renderPropertyPhotoCollage(images,{title:item.title,context:gallery}):'<img class="discovery-property-placeholder" src="/assets/living.jpg" alt="Ingatlanillusztráció">'}${discoveryHeroTop(item)}</div><div class="property-body"><div class="property-title-row discovery-title-row"><h2>${listingTitleMarkup(item)}</h2><div class="price">${num(item.price)} <small>M Ft</small></div></div>${listingLocationMarkup(item)}<div class="property-features"><span>${icon('area')}${num(item.area)} m²</span>${!hasRoomParameters(item)?'':`<span>${icon('bed')}${roomLabel(item)}</span>`}${lotLabel(item)?`<span>${icon('area')}${lotLabel(item)}</span>`:''}${!isLandProperty(item)&&item.type!=='Ház'&&hasAttribute(item.floor)?`<span>${icon('building')}${esc(floorLabel(item.floor,false,item.floorIsUpperRange))}</span>`:''}${!isLandProperty(item)&&item.type!=='Ház'&&item.balcony?`<span>${icon('balcony')}Erkély</span>`:''}</div><p class="property-description">${[item.type,isCommercialProperty(item)?item.commercialType:'',isLandProperty(item)?item.landType:normalizeCondition(item.condition),`${num(item.price*1000000/item.area)} Ft/m²`].filter(Boolean).map(esc).join(' · ')}</p>${item.description?`<p class="seller-description">${esc(item.description)}</p>`:''}${matchingTags(item)}</div>`}
let propertyPhotoGalleryClose=null,propertyPhotoGalleryScope=null;
function closePropertyPhotoGallery(){const close=propertyPhotoGalleryClose;propertyPhotoGalleryClose=null;propertyPhotoGalleryScope=null;close?.();}
function closeStalePropertyPhotoGallery(){const scope=propertyPhotoGalleryScope;if(scope&&(scope.route!==routeLocation.hash||scope.session!==onboardingSessionKey()||scope.model!==model||scope.context==='candidate'&&scope.entityId!==feed[0]?.id))closePropertyPhotoGallery();}
function openListingPhotoGallery(context,index,opener){
 const item=context==='public-listing'?publicListingView?.detail?.listing:context==='detail'||context==='notification'?currentNotificationIncoming()?.item:feed[0];
 if(!item||!Array.isArray(item.images)||!item.images.length)return;
 closePropertyPhotoGallery();const scope={route:routeLocation.hash,session:onboardingSessionKey(),model,context,entityId:item.id};propertyPhotoGalleryScope=scope;propertyPhotoGalleryClose=openPropertyPhotoGallery({images:item.images,index,title:item.title||publicListingView?.detail?.title||'Az ingatlan',opener,onClose:()=>{if(propertyPhotoGalleryScope===scope){propertyPhotoGalleryClose=null;propertyPhotoGalleryScope=null;}}});
 paintHeaderCreditFeedback({promote:true});
}
function changePropertyPhoto(value,{relative=false,detail=false}={}){
 if(!ensureWorkspaceSession()||!Number.isFinite(value))return;
 const item=detail?currentNotificationIncoming()?.item:feed[0],gallery=detail?'detail':'candidate',image=document.getElementById(gallery+'-photo-image');
 if(!image||item?.kind!=='property'||!detail&&(!discoveryReady||page!=='discover'||tab!=='recommended'||feedbackPrompt||deferredFeedbackPrompt))return;
 const count=Math.max(1,item.images?.length||0),previous=Number(image.dataset.photoIndex)||0,index=((relative?previous+value:value)%count+count)%count;
 image.dataset.photoIndex=index;image.setAttribute('src',photo(item,index));if(!detail)imageIndex=index;
 for(let position=0;position<count;position++)document.getElementById(gallery+'-photo-dot-'+position)?.classList.toggle('active',position===index);
 const label=document.getElementById(gallery+'-photo-count');if(label)label.innerHTML=icon('image')+(index+1)+' / '+count;
}
function discoveryDecisionDock(item){if(item?.myDecision==='passed')return `<div class="discovery-rejected-controls">${requestDecisionPanelMarkup(item,{className:'discovery-decision-dock',reviewRejected:true,cost:currentLikeCost()})}</div>`;return decisionDockMarkup({className:'discovery-decision-dock',disabled:!discoveryReady,cost:currentLikeCost(),advanceAfterPass:true,incomingRequest:incomingInterestAvailable(item)?{action:'incoming-request-info',senderName:incomingRequestName(item),data:{'request-context':'discover',kind:item.kind,id:item.id}}:null});}
function candidateCard(item){return `<article class="property-card discovery-${item.kind==='property'?'property':'search'}-card" id="candidate">${item.kind==='property'?propertyMarkup(item):`<div class="seller-cover discovery-search-cover">${discoveryHeroTop(item,{focus:true})}<div class="discovery-search-heading"><h2>${listingTitleMarkup(item)}</h2><div class="price">${esc(rangeLabel(item.minPrice,item.maxPrice,'M Ft'))}</div></div></div><div class="property-body">${listingLocationMarkup(item)}<div class="property-features"><span>${icon('area')}${rangeLabel(item.minArea,item.maxArea,'m²')}</span>${!hasRoomParameters(item)?'':`<span>${icon('bed')}${rangeLabel(item.minRooms,item.maxRooms,'szoba')}</span>`}<span>${icon('wallet')}${esc(item.financing||'Rugalmas finanszírozás')}</span></div><p class="seller-description">${esc(item.description)}</p>${matchingTags(item)}</div>`}</article>${reportControl(item,item.kind)}${discoveryDecisionDock(item)}<div class="keyboard-hint"><kbd>←</kbd> ${PASS_LABEL} <span>·</span><kbd>→</kbd> ${INTEREST_LABEL} <span>Használhatod a billentyűzetet is</span></div>`}
function aside(active){return `<aside class="aside"><div class="section-label">${isSeller()?'AZ AKTÍV INGATLANOD':'A TE ELKÉPZELÉSEID'}<button data-action="edit-active">Szerkesztés</button></div><div class="search-summary"><div class="summary-top"><span class="entity-icon">${icon(isSeller()?'home':'heart')}</span><div><h3>${active?ownedProfileTitleMarkup(state.active.kind,active):'Nincs aktív profil'}</h3>${agentBadge(active)}<p>${isSeller()?'Eladói profil':'Vásárlói profil'}</p></div></div>${active?`${summaryRow('pin','Elhelyezkedés',`${esc(locationLabel(active))}`)}${summaryRow(isSeller()?'wallet':'lock',isSeller()?'Irányár':'Privát árkeret',isSeller()?`${num(active.price)} millió Ft`:`${rangeLabel(active.minPrice,active.maxPrice,'millió Ft')}`)}${!isSeller()?summaryRow('eye','Publikus maximum ár',`${num(active.publicMaxPrice??active.maxPrice)} millió Ft`):''}${summaryRow('area','Alapterület',isSeller()?`${num(active.area)} m²`:`${rangeLabel(active.minArea,active.maxArea,'m²')}`)}${!hasRoomParameters(active)?'':summaryRow('bed','Szobák száma',isSeller()?`${roomLabel(active)}`:`${rangeLabel(active.minRooms,active.maxRooms,'szoba')}`)}${lotLabel(active)?summaryRow('plot','Telekméret',`${num(active.lotArea)} m²`):''}${sidebarAttributeDetails(active,isSeller())}`:''}<div class="summary-edit"><button data-action="edit-active">${icon('filter')}Feltételek módosítása</button></div></div><div class="explain-card"><div class="explain-art"><span class="round">${icon('home')}</span><span class="round heart">${icon('heart')}</span><span class="round">${icon('search')}</span></div><h3>${isSeller()?'Lásd, kit érdekel<br>az ingatlanod.':'A te igényeid.<br>A te döntésed.'}</h3><p>${isSeller()?'Ajánld az ingatlanodat konkrét keresőknek, és kövesd az érdeklődést. A piaci igények láthatók, az elérhetőségeid a párosításig rejtve maradnak.':'Mondd el pontosan, mit keresel. A már elbírált hirdetéseket nem látod újra ugyanahhoz a kereséshez; kapcsolat csak kölcsönös érdeklődés után nyílik.'}</p><button data-action="help">Ismerd meg az Otthonrát ${icon('arrow')}</button></div><div class="privacy-note">${icon('lock')}Az elérhetőségeid csak kölcsönös érdeklődés után láthatók.</div><div class="recent-matches"><div class="section-label">LEGUTÓBBI TALÁLKOZÁSOK<button data-page="matches">Mind ${icon('arrow').replace('<svg ','<svg style="height:10px;width:10px;vertical-align:middle" ')}</button></div><div class="match-avatars">${matches.slice(0,3).map(m=>`<button class="avatar match-avatar" data-action="contact" data-id="${esc(m.id)}" aria-label="${esc(m.partner.name)}">${esc(m.partner.avatar||initials(m.partner.name))}</button>`).join('')}<p>${matches.length?`${matches.length} lehetőség egy<br>új kezdetre`:'A következő találat<br>rád vár.'}</p></div></div></aside>`}
function summaryRow(i,label,value){return `<div class="summary-row" data-summary-icon="${esc(i)}">${icon(i)}<div><p>${label}</p><strong class="districts">${value}</strong></div></div>`}
function sidebarAttributeDetails(item,property){
 const row=(name,label,value)=>hasAttribute(value)?summaryRow(name,label,esc(value)):'';
 const balcony=item.type==='Lakás'?row('balcony','Erkély',property?(item.balcony===true?'Van':item.balcony===false?'Nincs':''):item.balcony?'Szükséges':''):'';
 const elevator=item.type!=='Ház'?row('elevator','Lift',property?(item.elevator===true?'Van':item.elevator===false?'Nincs':''):item.elevator?'Szükséges':''):'';
 return row('home','Ingatlan típusa',item.type)+attributeDetails(item,property)+balcony+elevator+(!property?row('clock','Költözés',item.moveIn)+row('coins','Finanszírozás',item.financing):'');
}
function empty(title,text,i='heart',button,action){return `<div class="empty-state">${icon(i)}<h2>${title}</h2><p>${text}</p>${button?`<button class="btn btn-outline" data-action="${action}">${button}</button>`:''}</div>`}
function incomingItem(kind,id){return incoming.find(item=>item.kind===kind&&item.id===id)||([currentNotificationIncoming()?.item].filter(Boolean).find(item=>item.kind===kind&&item.id===id));}
function incomingActions(item,{modal=false}={}){if(incomingIsInactive(item))return '<div class="incoming-actions incoming-inactive-status"><p>A hirdetés idő közben szüneteltetve lett.</p></div>';if(incomingIsRejected(item)||incomingIsExpired(item))return `<div class="incoming-actions">${decisionDockMarkup({className:'incoming-decision-dock',passAction:'incoming-pass',likeAction:'incoming-like',data:{kind:item.kind,id:item.id},disabled:true,likeDisabled:true,cost:currentLikeCost()})}</div>`;const chosen=item.myDecision||(item.matchId?'liked':null);if(!chosen&&item.compatible===false)return '<p class="incoming-status">Jelenleg nem felel meg az aktív feltételeknek (helyszín vagy ingatlantípus).</p>';if(!chosen&&item.isExact===false&&!item.publicListingKey)return '<p class="incoming-status">Az ajánlat adatai most nem teljesek. Frissítsd az érdeklődők listáját.</p>';const cost=currentLikeCost(),message=item.matchId?'Már kapcsolatban vagytok.':chosen==='passed'?'Ezt az érdeklődést korábban elutasítottad.':chosen==='liked'?'Az érdeklődésedet már visszajelezted.':'';return `<div class="incoming-actions">${decisionDockMarkup({className:'incoming-decision-dock'+(modal?' notification-decision-dock':''),passAction:'incoming-pass',likeAction:'incoming-like',data:{kind:item.kind,id:item.id},decision:chosen,cost,disabled:!!chosen,likeDisabled:!!chosen,message,messageClass:'incoming-status'})}${item.matchId?`<button class="btn btn-dark" data-action="open-chat" data-id="${esc(item.matchId)}">${icon('chat')}Beszélgetés megnyitása</button>`:''}</div>`;}
function connectionOwnerMarkup(item,match=null){
 if(!match)return ownerInfo(item);
 const name=match.partner?.name||item.ownerFirstName||'Hirdető';
 return `<span class="owner-info"><span class="public-listing-author">${partnerBadge(match.partner)}${personNameButtonMarkup({...match.partner,name},{matchId:match.id})}</span></span>`;
}
function connectionScoreMarkup(item,match=null,{disabled=false}={}){
 const value=match?(match.score??match.compatibilityScore):item.score;
 if(value===null||value===undefined||value===''||!Number.isFinite(Number(value)))return '';
 const score=Math.max(0,Math.min(100,Math.round(Number(value)))),partial=(match||item).isExact===false,label=`${matchScoreTitle(score,state?.active?.kind)}${partial?' · Részleges egyezés':''}`;
 return `<button type="button" class="tag incoming-match-score ${matchScoreClass(score)}${partial?' partial-match':''}" data-action="connection-score" data-kind="${esc(item.kind)}" data-id="${esc(item.id)}"${match?` data-match-id="${esc(match.id)}"`:''} aria-label="${esc(label)}" aria-haspopup="dialog"${disabled?' disabled aria-disabled="true"':''}>${matchScoreMarkup(score)}</button>`;
}
function connectionCardMarkup(item,{match=null,notification=false}={}){
 const kind=item.kind,href=listingHref(kind,item.publicListingKey),search=kind==='search',rejected=!match&&incomingIsRejected(item),expired=!match&&(rejected||incomingIsExpired(item)||incomingIsInactive(item)),isNew=activityCardIsNew(item,match);
 const title=match&&!search?matchedListingLink(match):href?`<a class="${match?'matched-listing-link':'listing-title-link incoming-title-link'}${search?' connection-search-title-link':''}" href="${esc(href)}"${match?'':` data-action="incoming-details" data-kind="${esc(kind)}" data-id="${esc(item.id)}"`}>${esc(item.title)}${icon('arrow')}</a>`:esc(item.title);
 const attributes=match?`id="rendered-match-${esc(match.id)}" ${matchSeenAttributes(match)} data-action="matched-details" data-id="${esc(match.id)}" data-match-id="${esc(match.id)}"`:`${incomingSeenAttributes(item)} data-id="${esc(item.id)}" data-kind="${esc(kind)}"${expired?'':' data-action="incoming-details"'}`;
 const facts=kind==='property'?`${num(item.price)} M Ft · ${num(item.area)} m²${!hasRoomParameters(item)?'':` · ${roomLabel(item)}`}`:[rangeLabel(item.minPrice,item.maxPrice,'M Ft'),rangeLabel(item.minArea,item.maxArea,'m²'),(!hasRoomParameters(item)?'':rangeLabel(item.minRooms,item.maxRooms,'szoba'))].filter(Boolean).join(' · ');
 const badges=`<div class="connection-card-badges">${isNew?'<span class="activity-new-label">Új</span>':'<span></span>'}${match?'':incomingExpiryMarkup(item)}</div>`;
 return `<article class="entity-card incoming-card connection-card${match?' match-card matched-listing-card':''}${expired?' is-expired':''}${rejected?' is-rejected':''}${!match&&incomingIsInactive(item)?' is-inactive-listing':''}" ${attributes}>${badges}${href&&!expired?`<a class="incoming-card-link sr-only" href="${esc(href)}" tabindex="-1" aria-hidden="true">${esc(item.title)}</a>`:''}${search?`<div class="entity-search-cover"><h3 class="connection-search-title${match?' matched-listing-title':''}">${title}</h3></div>`:`<div class="entity-card-image"><img src="${esc(photo(item))}" alt="${esc(item.title)}"></div>`}<div class="entity-card-content"><div class="connection-card-top">${expired?`<span class="expired-owner">${connectionOwnerMarkup(item)}</span>`:connectionOwnerMarkup(item,match)}${connectionScoreMarkup(item,match,{disabled:expired})}</div>${search?'':`<h3${match?' class="matched-listing-title"':''}>${title}</h3>`}<p>${esc(locationLabel(item))} · ${facts}</p>${match?connectionQuickActionsMarkup(match):incomingActions(item,{modal:notification})}</div></article>`;
}
let matchesPageState=null,activityPagingCleanup=null,activityCardVisit='',activityExpiryTimer=null;
const activityNewCards={incoming:new Set(),matches:new Set()},activityPagingErrors=new Map();
const REQUEST_WINDOW_MS=14*86400000;
function syncActivityCardVisit(){
 const next=JSON.stringify([onboardingSessionKey(),state?.user?.id,state?.active?.kind,state?.active?.id,routeLocation.hash,page]);
 if(next===activityCardVisit)return;activityCardVisit=next;activityNewCards.incoming.clear();activityNewCards.matches.clear();activityPagingErrors.clear();
}
function activityCardIsNew(item,match=null){
 syncActivityCardVisit();const category=match?'matches':'incoming',id=match?.id||item?.incomingDecisionId;if(!id)return false;
 const seen=match?match.seenAt||matchSeenReceipts.get(id):item.incomingSeenAt||incomingSeenReceipts.get(id);
 if(!seen&&(match?Object.hasOwn(match,'seenAt'):true))activityNewCards[category].add(id);
 return activityNewCards[category].has(id);
}
function incomingDeadline(item){const explicit=Date.parse(item?.expiresAt||'');if(Number.isFinite(explicit))return explicit;const created=Date.parse(item?.likedAt||'');return Number.isFinite(created)?created+REQUEST_WINDOW_MS:null;}
function incomingIsInactive(item){return !incomingIsRejected(item)&&!incomingIsExpired(item)&&(item?.status==='inactive'||item?.paused===true);}
function incomingIsRejected(item){return item?.status==='rejected'||item?.myDecision==='passed';}
function incomingIsExpired(item,now=Date.now()){const deadline=incomingDeadline(item);return item?.isExpired===true||deadline!==null&&now>=deadline;}
function incomingExpiryMarkup(item,now=Date.now()){
 if(incomingIsRejected(item))return `<span class="incoming-expiry-label">Elutasítva${item.rejectedAt||item.myDecisionAt?`: <time>${esc(new Date(item.rejectedAt||item.myDecisionAt).toLocaleDateString('hu-HU'))}</time>`:''}</span>`;
 const deadline=incomingDeadline(item);if(deadline===null)return '';const remaining=deadline-now,expired=incomingIsExpired(item,now),urgent=!expired&&remaining<=86400000;
 const label=expired?`Lejárt: <time datetime="${esc(new Date(deadline).toISOString())}">${esc(new Date(deadline).toLocaleDateString('hu-HU',{year:'numeric',month:'short',day:'numeric'}))}</time>`:remaining<=86400000?'1 napon belül lejár':`${num(Math.ceil(remaining/86400000))} nap múlva lejár`;
 return `<span class="incoming-expiry-label${urgent?' is-urgent':''}" data-expires-at="${esc(new Date(deadline).toISOString())}"${expired?' data-expired="true"':''}>${label}</span>`;
}
function activityPageMeta(category){return category==='incoming'?incomingPage:category==='outgoing'?outgoingPage:matchesPageState;}
function activityScrollMarkup(category){const meta=activityPageMeta(category);return `<div id="${category}-scroll-sentinel" class="activity-scroll-sentinel" data-activity-page="${category}" role="status" aria-live="polite"${meta?.hasMore?'':' hidden'}></div>`;}
function incomingLikesPage(){
 if(!activeEntity())return empty('Válassz aktív profilt.','Aktiválj egy ingatlant vagy keresést, hogy lásd az érdeklődőket.','inbox','Profil kiválasztása','activate');
 const valid=incoming.filter(item=>!incomingIsRejected(item)&&!incomingIsExpired(item)&&!incomingIsInactive(item)),inactive=incoming.filter(incomingIsInactive),expired=incoming.filter(item=>!incomingIsRejected(item)&&incomingIsExpired(item)),rejected=incoming.filter(incomingIsRejected);
 return incoming.length||incomingPage?.hasMore?`<section id="incoming-feed" class="activity-card-feed"><div id="incoming-valid-grid" class="incoming-grid connection-grid"${valid.length?'':' hidden'}>${valid.map(item=>connectionCardMarkup(item)).join('')}</div><section class="incoming-expired-section incoming-history-section"${expired.length?'':' hidden'}><h2>Lejárt kérelmek</h2><div id="incoming-expired-grid" class="incoming-grid connection-grid">${expired.map(item=>connectionCardMarkup(item)).join('')}</div></section><section class="incoming-rejected-section incoming-history-section"${rejected.length?'':' hidden'}><h2>Elutasított kérelmek</h2><div id="incoming-rejected-grid" class="incoming-grid connection-grid">${rejected.map(item=>connectionCardMarkup(item)).join('')}</div></section><section class="incoming-inactive-section incoming-history-section"${inactive.length?'':' hidden'}><h2>Inaktív hirdetések</h2><div id="incoming-inactive-grid" class="incoming-grid connection-grid">${inactive.map(item=>connectionCardMarkup(item)).join('')}</div></section>${activityScrollMarkup('incoming')}</section>`:empty(isSeller()?'Még nincs beérkező érdeklődés':'Még nincs beérkező ingatlan',isSeller()?'Ha valakinek megtetszik az ingatlanod, itt fog megjelenni.':'Ha valakinek van számodra olyan ingatlana, ami a keresésed alapján érdekes lehet, itt fog megjelenni.','inbox','Felfedezés','recommended');
}
function cancelActivityPaging(){
 activityPagingCleanup?.();activityPagingCleanup=null;
 if(activityExpiryTimer!==null&&typeof clearInterval==='function')clearInterval(activityExpiryTimer);activityExpiryTimer=null;
 for(const category of ['incoming','outgoing','matches']){const flight=paginationFlights.get(category);if(flight){if(category==='outgoing'&&outgoingPage?.loading){outgoingPage={...outgoingPage,loading:false,error:true};workspaceNeedsRefresh=true;}flight.controller?.abort();paginationFlights.delete(category);}}
}
function paintActivityPaging(category){
 const node=document.getElementById(category+'-scroll-sentinel'),meta=activityPageMeta(category);if(!node)return;
 node.hidden=!meta?.hasMore;const loading=paginationFlights.has(category),error=activityPagingErrors.has(category);node.setAttribute('aria-busy',String(loading));
 node.innerHTML=error?`<span>A további ${category==='matches'?'párosításokat':'kérelmeket'} most nem sikerült betölteni.</span><button type="button" class="btn btn-outline" data-action="activity-page-retry" data-activity-page="${category}">Újrapróbálom</button>`:loading?`További ${category==='matches'?'párosítások':'kérelmek'} betöltése…`:'';
}
function queueActivitySeen(category){if(category==='outgoing')return;const flight=category==='incoming'?incomingSeenFlight:matchSeenFlight;if(flight){flight.rescan=true;return;}if(category==='incoming')markRenderedIncomingSeen();else markRenderedMatchesSeen();}
function appendActivityCards(category,added){
 if(category==='incoming'){
  const valid=document.getElementById('incoming-valid-grid'),expired=document.getElementById('incoming-expired-grid'),rejected=document.getElementById('incoming-rejected-grid'),inactive=document.getElementById('incoming-inactive-grid');
  if(typeof valid?.insertAdjacentHTML!=='function'||typeof expired?.insertAdjacentHTML!=='function'||typeof rejected?.insertAdjacentHTML!=='function'||typeof inactive?.insertAdjacentHTML!=='function'){drawWorkspace();return;}
  for(const item of added)(incomingIsRejected(item)?rejected:incomingIsExpired(item)?expired:incomingIsInactive(item)?inactive:valid).insertAdjacentHTML('beforeend',connectionCardMarkup(item));
  valid.hidden=!incoming.some(item=>!incomingIsRejected(item)&&!incomingIsExpired(item)&&!incomingIsInactive(item));const inactiveSection=document.querySelector('.incoming-inactive-section');if(inactiveSection)inactiveSection.hidden=!incoming.some(incomingIsInactive);const section=document.querySelector('.incoming-expired-section');if(section)section.hidden=!incoming.some(item=>!incomingIsRejected(item)&&incomingIsExpired(item));const rejectedSection=document.querySelector('.incoming-rejected-section');if(rejectedSection)rejectedSection.hidden=!incoming.some(incomingIsRejected);
 }else if(category==='outgoing'){
  if(!appendOutgoingCards(added)){drawWorkspace();return;}
 }else{
  const grid=document.getElementById('matches-grid');if(typeof grid?.insertAdjacentHTML!=='function'){drawWorkspace();return;}
  for(const match of added){const {kind,entity}=matchCounterpart(match);if(entity)grid.insertAdjacentHTML('beforeend',connectionCardMarkup({...entity,kind},{match}));}
 }
 queueActivitySeen(category);updateActiveProfileNav();paintActivityPaging(category);
}
function checkActivityPaging(category){
 const node=document.getElementById(category+'-scroll-sentinel');if(!node||node.hidden||page!==category||activityPagingErrors.has(category)||paginationFlights.has(category)||document.hidden||document.visibilityState==='hidden'||notificationPopup||document.querySelector('.modal')||activeProfileProgress)return;
 const box=node.getBoundingClientRect?.();if(box&&box.top<=(globalThis.innerHeight||0)+200&&box.bottom>=0)void loadActivityPage(category);
}
function updateIncomingExpiryCards(){
 if(page!=='incoming'||document.hidden)return;
 const cards=new Map([...document.querySelectorAll('.incoming-card')].map(card=>[card.dataset.kind+':'+card.dataset.id,card]));let moved=false;for(const item of incoming){const node=cards.get(item.kind+':'+item.id);if(!node)continue;
  const badge=node.querySelector('.incoming-expiry-label'),markup=incomingExpiryMarkup(item);if(badge&&markup){const holder=document.createElement('span');holder.innerHTML=markup;const replacement=holder.firstElementChild;if(replacement)badge.replaceWith(replacement);}
  if(incomingIsExpired(item)&&!node.classList.contains('is-expired'))moved=true;
 }
 if(moved&&!busy&&!document.querySelector('.modal')&&!notificationPopup)drawWorkspace();
}
function mountActivityPaging(){
 cancelActivityPaging();if(!['incoming','outgoing','matches'].includes(page))return;
 const category=page,node=document.getElementById(category+'-scroll-sentinel');let observer=null,frame=null;
 const schedule=()=>{if(frame===null&&typeof requestAnimationFrame==='function')frame=requestAnimationFrame(()=>{frame=null;checkActivityPaging(category);});};
 if(node&&typeof IntersectionObserver==='function'){observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))schedule();},{rootMargin:'200px 0px',threshold:0});observer.observe(node);}
 window.addEventListener('scroll',schedule,{passive:true});window.addEventListener('resize',schedule);document.addEventListener('visibilitychange',schedule);document.addEventListener('click',schedule);document.addEventListener('keyup',schedule);
 if(category==='incoming'&&typeof setInterval==='function')activityExpiryTimer=setInterval(updateIncomingExpiryCards,60000);
 activityPagingCleanup=()=>{observer?.disconnect();window.removeEventListener('scroll',schedule);window.removeEventListener('resize',schedule);document.removeEventListener('visibilitychange',schedule);document.removeEventListener('click',schedule);document.removeEventListener('keyup',schedule);if(frame!==null&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);};
 paintActivityPaging(category);schedule();
}
function openMatchedDetails(id){const match=activeProfileMatches().find(item=>item.id===id);if(!match)return;const {kind,entity}=matchCounterpart(match);if(entity)openListingDetails({...entity,kind},'matches');}
function openIncomingDetails(kind,id){
 const item=incomingItem(kind,id);if(item)openListingDetails(item,'incoming');
}
function openNotificationIncomingDetails(notificationContext){
 const context={...notificationContext,route:notificationContext.route||routeLocation.hash},item=context.item;
 if(!item||!incomingRequestScopeCurrent(context))return;
 openModal(`<section class="notification-incoming-content"><h2 id="notification-incoming-title">Beérkező kapcsolatfelvételi kérelem</h2>${connectionCardMarkup(item,{notification:true})}</section>`);
 const modal=document.querySelector('.modal');modal?.classList.add('notification-incoming-dialog');modal?.setAttribute('aria-labelledby','notification-incoming-title');modal?.removeAttribute('aria-label');
 const selectedContext={...context,item,modal};notificationIncomingContext=selectedContext;
 modal?.setAttribute('data-notification-context',selectedContext.notificationId);
 const previousCleanup=modalCleanup;modalCleanup=()=>{previousCleanup?.();if(notificationIncomingContext===selectedContext)notificationIncomingContext=null;};
 markRenderedIncomingSeen();
}
async function decideIncoming(kind,id,liked,{expectedIncomingDecisionId=null}={}){
 if(busy||activeEntity()?.paused||!ensureWorkspaceSession())return;const item=incomingItem(kind,id);if(!item||item.myDecision||item.compatible===false||item.matchId||incomingIsExpired(item)||incomingIsInactive(item))return;
 const listingKey=listingHref(item.kind,item.publicListingKey)?item.publicListingKey:null;
 if(liked&&state.credits<currentLikeCost()){openCreditsNeeded();return;}
 const scope=captureDecisionScope(item),originModal=document.querySelector('.modal');
 await run(async release=>{
  let result;try{result=await submitInterestDecision(item,liked,{...(listingKey?{listingKey}:{}),...(expectedIncomingDecisionId?{expectedIncomingDecisionId}:{}),resolveMatch:false},release);}catch(error){if(expectedIncomingDecisionId&&error.code==='INCOMING_REQUEST_UNAVAILABLE'&&release()&&currentDecisionScope(scope,{view:true})){notificationUnavailable();return;}if(error.code==='LISTING_PAUSED'&&release()&&currentDecisionScope(scope,{view:true})){release.closeModal();await render({preserve:true});toast(error.message,true);return;}throw error;}
  if(!result||!release()||!applyDecisionReceipt(result,scope))return;
  consumeDiscoveryPair(item);
  const key=decisionPairKey(item),before=incoming.length;
  if(liked)incoming=incoming.filter(candidate=>decisionPairKey(candidate)!==key);
  else{const rejectedAt=result.myDecisionAt||result.decidedAt||new Date().toISOString();incoming=incoming.map(candidate=>decisionPairKey(candidate)===key?{...candidate,status:'rejected',myDecision:'passed',myDecisionId:result.myDecisionId||result.decisionId||null,myDecisionAt:rejectedAt,rejectedAt}:candidate);}
  if(incomingPage)incomingPage={...incomingPage,items:incoming,total:Math.max(0,Number(incomingPage.total||0)-(before-incoming.length)),hasMore:incoming.length<Math.max(0,Number(incomingPage.total||0)-(before-incoming.length))};
  const prompt=normalizeFeedbackPrompt(result.feedbackPrompt);if(prompt)acceptFeedbackPrompt(prompt);
  if(document.querySelector('.modal')===originModal)closeModal();
  if(!currentDecisionScope(scope,{view:true})||document.querySelector('.modal')&&document.querySelector('.modal')!==originModal)return;
  if(page==='incoming'&&!notificationPopup)drawWorkspace();else refreshNotificationUI();
  const match=await resolveDecisionMatch(result,scope);
  if(!currentDecisionScope(scope,{view:true})||document.querySelector('.modal')||feedbackPrompt||deferredFeedbackPrompt)return;
  if(match)celebrate(match);else if(liked&&!result.matchId&&!result.matchCreated)toast(INTEREST_SENT_MESSAGE);else if(!liked)toast('A döntésedet elmentettük.');
 });
}
async function loadActivityPage(category){
 if(!['incoming','outgoing','matches'].includes(category)||page!==category||!ensureWorkspaceSession()||paginationFlights.has(category))return;
 const meta=activityPageMeta(category);if(!meta?.hasMore||Object.hasOwn(meta,'nextCursor')&&!meta.nextCursor)return;
 const scope={model,session:onboardingSessionKey(),userId:state?.user?.id,active:{...state.active},route:routeLocation.hash,version:renderVersion,visit:activityCardVisit},controller=new AbortController(),flight={controller};
 paginationFlights.set(category,flight);activityPagingErrors.delete(category);paintActivityPaging(category);
 const current=()=>paginationFlights.get(category)===flight&&!controller.signal.aborted&&model===scope.model&&onboardingSessionKey()===scope.session&&state?.user?.id===scope.userId&&sameActive(scope.active,state.active)&&page===category&&routeLocation.hash===scope.route&&renderVersion===scope.version&&activityCardVisit===scope.visit;
 try{
  const options={limit:Math.min(50,Math.max(1,Number(meta.limit)||50)),signal:controller.signal,...(category==='outgoing'?{sort:outgoingSort}:{}),...(meta.nextCursor?{cursor:meta.nextCursor}:{offset:category==='incoming'?incoming.length:category==='outgoing'?outgoing.length:activeProfileMatches().length})};
  const response=await(category==='incoming'?scope.model.incomingLikes(options):category==='outgoing'?scope.model.outgoingRequests(options):scope.model.matchesPage(options));if(!current())return;
  if(!response||!sameActive(response.active,scope.active)||!Array.isArray(response.items))throw new Error('invalid-activity-page');
  if(response.hasMore&&response.nextCursor&&response.nextCursor===meta.nextCursor)throw new Error('repeated-activity-cursor');
  let added;
  if(category==='incoming'){
   const known=new Set(incoming.map(item=>item.incomingDecisionId||decisionPairKey(item)));
   added=response.items.filter(item=>{const key=item.incomingDecisionId||decisionPairKey(item);if(known.has(key))return false;known.add(key);return true;});
   incomingPage=filterConnectedIncomingPage({...response,items:[...incoming,...added]});incoming=incomingPage.items;const kept=new Set(incoming.map(item=>item.incomingDecisionId||decisionPairKey(item)));added=added.filter(item=>kept.has(item.incomingDecisionId||decisionPairKey(item)));
  }else if(category==='outgoing'){
   const known=new Set(outgoing.map(item=>item.outgoingDecisionId||decisionPairKey(item)));
   added=response.items.filter(item=>{const key=item.outgoingDecisionId||decisionPairKey(item);if(known.has(key))return false;known.add(key);return true;});
   outgoing=[...outgoing,...added];outgoingPage={...response,items:outgoing};
  }else{
   const known=new Set(activeProfileMatches().map(item=>item.id)),addedIds=new Set(),selected=[];for(const item of response.items)if(!known.has(item.id)&&!addedIds.has(item.id)){addedIds.add(item.id);selected.push(item);}
   matches=mergeActiveMatchRead([...activeProfileMatches(),...selected],state,{messageMode:'none'});matchesPageState={...response,items:matches};added=matches.filter(item=>addedIds.has(item.id));
  }
  if(!added.length&&response.hasMore&&!response.nextCursor)throw new Error('empty-activity-page');appendActivityCards(category,added);
 }catch(error){if(!current()||error.code==='API_READ_CANCELLED')return;if(hosted&&error.status===401){await expireSession(error.message);return;}activityPagingErrors.set(category,true);paintActivityPaging(category);
 }finally{if(paginationFlights.get(category)===flight){paginationFlights.delete(category);paintActivityPaging(category);globalThis.requestAnimationFrame?.(()=>{if(!activityPagingErrors.has(category)&&page===category&&routeLocation.hash===scope.route&&sameActive(state?.active,scope.active))checkActivityPaging(category);});}}
}
function loadMoreIncoming(){return loadActivityPage('incoming');}
function loadMoreMatches(){return loadActivityPage('matches');}
function outgoingStatus(item){return ['pending','rejected','expired'].includes(item.status)?item.status:item.replyDecision==='passed'?'rejected':incomingIsExpired(item)?'expired':'pending';}
function outgoingSortMarkup(){return `<label class="outgoing-sort" for="outgoing-sort"><select id="outgoing-sort" aria-label="Rendezés"${activeEntity()?'':' disabled'}><option value="status"${outgoingSort==='status'?' selected':''}>Állapot szerint</option><option value="date"${outgoingSort==='date'?' selected':''}>Dátum szerint</option></select></label>`;}
function outgoingMonth(item){const at=new Date(item.sentAt||item.likedAt||'');return Number.isFinite(at.getTime())?`${at.getFullYear()}-${String(at.getMonth()+1).padStart(2,'0')}`:'unknown';}
function outgoingMonthTitle(month){return month==='unknown'?'Ismeretlen dátum':new Date(Number(month.slice(0,4)),Number(month.slice(5))-1,1).toLocaleDateString('hu-HU',{year:'numeric',month:'long'});}
function outgoingSectionMarkup(key,items=[]){
 const month=outgoingSort==='date',label=month?outgoingMonthTitle(key):key==='rejected'?'Elutasított kérelmek':'Lejárt kérelmek';
 return `<section id="outgoing-section-${esc(key)}" class="outgoing-group-section${month?' outgoing-month-section':' incoming-expired-section'}"${items.length?'':' hidden'}><h2>${esc(label)}</h2><div id="outgoing-group-${esc(key)}" class="incoming-grid connection-grid">${items.map(outgoingCardMarkup).join('')}</div></section>`;
}
function outgoingGroupsMarkup(){
 if(outgoingSort==='date'){
  const months=new Map();for(const item of outgoing){const key=outgoingMonth(item);if(!months.has(key))months.set(key,[]);months.get(key).push(item);}
  return [...months].map(([key,items])=>outgoingSectionMarkup(key,items)).join('');
 }
 const pending=outgoing.filter(item=>outgoingStatus(item)==='pending');
 return `<div id="outgoing-grid" class="incoming-grid connection-grid"${pending.length?'':' hidden'}>${pending.map(outgoingCardMarkup).join('')}</div>${outgoingSectionMarkup('rejected',outgoing.filter(item=>outgoingStatus(item)==='rejected'))}${outgoingSectionMarkup('expired',outgoing.filter(item=>outgoingStatus(item)==='expired'))}`;
}
function appendOutgoingCards(added){
 const groups=document.getElementById('outgoing-groups');if(typeof groups?.insertAdjacentHTML!=='function')return false;
 for(const item of added){
  const key=outgoingSort==='date'?outgoingMonth(item):outgoingStatus(item),id=key==='pending'&&outgoingSort==='status'?'outgoing-grid':'outgoing-group-'+key;
  let grid=document.getElementById(id);if(!grid&&outgoingSort==='date'){groups.insertAdjacentHTML('beforeend',outgoingSectionMarkup(key));grid=document.getElementById(id);}
  if(typeof grid?.insertAdjacentHTML!=='function')return false;grid.insertAdjacentHTML('beforeend',outgoingCardMarkup(item));grid.hidden=false;
  const section=document.getElementById('outgoing-section-'+key);if(section)section.hidden=false;
 }
 return true;
}
async function changeOutgoingSort(sort,{retry=false}={}){
 if(page!=='outgoing'||!ensureWorkspaceSession()||!['status','date'].includes(sort)||!retry&&sort===outgoingSort)return;
 cancelWorkspaceRead();outgoingSort=sort;outgoing=[];outgoingPage={active:{...state.active},items:[],total:0,hasMore:false,loading:true};
 const scope={model,session:onboardingSessionKey(),userId:state?.user?.id,active:{...state.active},route:routeLocation.hash,version:++renderVersion,sort},controller=new AbortController(),flight={controller};
 drawWorkspace();paginationFlights.set('outgoing',flight);
 const current=()=>paginationFlights.get('outgoing')===flight&&!controller.signal.aborted&&model===scope.model&&onboardingSessionKey()===scope.session&&state?.user?.id===scope.userId&&sameActive(scope.active,state.active)&&page==='outgoing'&&routeLocation.hash===scope.route&&renderVersion===scope.version&&outgoingSort===scope.sort;
 try{
  const response=await scope.model.outgoingRequests({sort,limit:50,signal:controller.signal});if(!current())return;
  if(!response||!sameActive(response.active,scope.active)||!Array.isArray(response.items)||response.sort!=null&&response.sort!==sort)throw new Error('invalid-outgoing-page');
  outgoing=response.items;outgoingPage={...response,items:outgoing};paginationFlights.delete('outgoing');drawWorkspace();
 }catch(error){
  if(!current()||error.code==='API_READ_CANCELLED')return;if(hosted&&error.status===401){await expireSession(error.message);return;}
  outgoingPage={active:scope.active,items:[],total:0,hasMore:false,error:true};paginationFlights.delete('outgoing');drawWorkspace();
 }finally{if(paginationFlights.get('outgoing')===flight)paginationFlights.delete('outgoing');}
}
function outgoingCardMarkup(item){
 const kind=item.kind,search=kind==='search',href=listingHref(kind,item.publicListingKey),status=outgoingStatus(item),expired=status==='expired',rejected=status==='rejected';
 const title=href?`<a class="listing-title-link incoming-title-link${search?' connection-search-title-link':''}" href="${esc(href)}" data-action="outgoing-details" data-kind="${esc(kind)}" data-id="${esc(item.id)}">${esc(item.title)}${icon('arrow')}</a>`:esc(item.title);
 const facts=search?[rangeLabel(item.minPrice,item.maxPrice,'M Ft'),rangeLabel(item.minArea,item.maxArea,'m²'),(!hasRoomParameters(item)?'':rangeLabel(item.minRooms,item.maxRooms,'szoba'))].filter(Boolean).join(' · '):`${num(item.price)} M Ft · ${num(item.area)} m²${!hasRoomParameters(item)?'':` · ${roomLabel(item)}`}`;
 const timestamp=item.sentAt||item.likedAt,instant=Date.parse(timestamp||''),sent=Number.isFinite(instant)?new Date(instant).toLocaleString('hu-HU',{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'Ismeretlen időpont';
 const refundedCredits=item.refundedAt?Math.max(0,Number(item.refundedCredits??item.charged)||0):0,seen=Date.parse(item.recipientSeenAt||''),rejectedAt=Date.parse(item.rejectedAt||''),seenDays=Number.isFinite(seen)?Math.max(0,Math.floor((Date.now()-seen)/86400000)):null;
 const response=rejected?`<span class="outgoing-response-label is-rejected">Elutasítva${Number.isFinite(rejectedAt)?` <time datetime="${esc(new Date(rejectedAt).toISOString())}">${esc(new Date(rejectedAt).toLocaleDateString('hu-HU'))}</time>`:''}</span>`:seenDays!==null?`<span class="outgoing-response-label is-seen">${icon('check')}${seenDays===0?'Ma látta':`Látta ${num(seenDays)} napja`}</span>`:'<span></span>';
 const expiry=rejected?'':incomingExpiryMarkup(item);
 return `<article class="entity-card incoming-card connection-card outgoing-card${expired?' is-expired':''}${rejected?' is-rejected':''}" data-id="${esc(item.id)}" data-kind="${esc(kind)}"${href?' data-action="outgoing-details"':''}><div class="connection-card-badges">${response}${expiry}</div>${search?`<div class="entity-search-cover"><h3 class="connection-search-title">${title}</h3></div>`:`<div class="entity-card-image"><img src="${esc(photo(item))}" alt="${esc(item.title)}"></div>`}<div class="entity-card-content"><div class="connection-card-top">${connectionOwnerMarkup(item)}${connectionScoreMarkup(item)}</div>${search?'':`<h3>${title}</h3>`}<p>${esc(locationLabel(item))} · ${facts}</p>${refundedCredits?`<p class="refund-label">+${num(refundedCredits)} kredit visszatérítve</p>`:''}<div class="outgoing-sent-footer"><p class="outgoing-sent-date"><span class="outgoing-sent-label">${icon('send')}Elküldve</span>${Number.isFinite(instant)?`<time datetime="${esc(new Date(instant).toISOString())}">${esc(sent)}</time>`:esc(sent)}</p></div></div></article>`;
}
function outgoingRequestsPage(){
 if(!activeEntity())return empty('Válassz aktív profilt.','Aktiválj egy ingatlant vagy keresést, hogy lásd az elküldött kérelmeket.','send','Profil kiválasztása','activate');
 if(outgoingPage?.loading)return '<p class="outgoing-loading" role="status">Kérelmek rendezése…</p>';
 if(outgoingPage?.error)return '<div class="notice" role="alert">A kérelmek rendezése most nem sikerült.<button class="btn btn-outline" type="button" data-action="outgoing-sort-retry">Újrapróbálom</button></div>';
 return outgoing.length||outgoingPage?.hasMore?`<section id="outgoing-feed" class="activity-card-feed"><div id="outgoing-groups">${outgoingGroupsMarkup()}</div>${activityScrollMarkup('outgoing')}</section>`:empty('Még nincs elküldött kérelmed.','Ha valamelyik ajánlat érdekel, a kapcsolatfelvételi kérelmed itt fog megjelenni.','send','Felfedezés','recommended');
}
function openOutgoingDetails(kind,id){const item=outgoing.find(candidate=>candidate.kind===kind&&candidate.id===id);if(item)openListingDetails(item,'outgoing');}

function listingPauseControl(kind,entity){return `<button class="btn btn-outline listing-pause-button" type="button" data-action="${entity.paused?'listing-resume':'listing-pause'}" data-kind="${kind}" data-id="${esc(entity.id)}">${icon(entity.paused?'refresh':'pause')} ${entity.paused?'Visszaaktiválás':'Szüneteltetés'}</button>`;}
function entitiesPage(){const property=page==='properties',kind=property?'property':'search',items=(property?state.properties:state.searches).filter(e=>!e.archived);return items.length?`<section class="owned-profiles" data-owned-profile-scope>${ownedProfileFilterMarkup(items.length,'owned-entities-filter')}<div class="entity-grid">${items.map(e=>{const active=state.active.kind===kind&&state.active.id===e.id,actions=`${listingPauseControl(kind,e)}<button class="btn btn-outline btn-full property-insights-button" data-action="property-insights" data-kind="${kind}" data-id="${esc(e.id)}">${icon('chart')}${statisticsTitle({kind})}</button><div class="entity-actions"><button class="btn ${active?'btn-soft':'btn-dark'}" data-action="activate-one" data-kind="${kind}" data-id="${e.id}">${icon('compass')}Felfedezés</button><button class="btn btn-outline" data-action="edit" data-kind="${kind}" data-id="${e.id}">${icon('edit')}Szerkesztés</button><button class="icon-button" data-action="delete" data-kind="${kind}" data-id="${e.id}" aria-label="Profil törlése" title="Profil törlése">${icon('trash')}</button></div>`;if(!property)return `<article class="entity-card owned-search-card${active?' is-active':''}${e.paused?' is-paused':''}" data-owned-profile-title="${esc(e.title||'')}" data-owned-profile-id="${esc(e.id)}"><div class="entity-search-cover seller-cover owned-search-cover">${discoveryAlertSettingsMarkup(kind,e)}${e.paused?'<span class="owned-listing-paused-label">Szünetel</span>':''}${active?`<span class="owned-search-active">${icon('check')}Aktív keresés</span>`:''}<div class="discovery-search-heading"><h3>${ownedProfileTitleMarkup(kind,e)}</h3><div class="price">${esc(rangeLabel(e.minPrice,e.maxPrice,'M Ft'))}</div></div></div><div class="entity-card-content"><div class="location">${icon('pin')}${esc(locationLabel(e))}</div><div class="property-features owned-search-facts"><span>${icon('home')}${esc(e.type)}</span><span>${icon('area')}${esc(rangeLabel(e.minArea,e.maxArea,'m²'))}</span>${!hasRoomParameters(e)?'':`<span>${icon('bed')}${esc(rangeLabel(e.minRooms,e.maxRooms,'szoba'))}</span>`}</div>${e.description?`<p class="seller-description">${esc(e.description)}</p>`:''}<footer class="owned-profile-actions">${actions}</footer></div></article>`;return `<article class="entity-card${e.paused?' is-paused':''}" data-owned-profile-title="${esc(e.title||'')}">${property?`<div class="entity-card-image"><img src="${esc(photo(e))}" alt="${esc(e.title)}">${discoveryAlertSettingsMarkup(kind,e)}${e.paused?'<span class="owned-listing-paused-label">Szünetel</span>':''}${active?'<span class="score">● Aktív ingatlan</span>':''}${Number(e.expiredPhotoCount)>0?`<button type="button" class="expired-property-photos" data-action="expired-photos" data-kind="property" data-id="${esc(e.id)}">Lejárt képek</button>`:''}</div>`:`<div class="entity-search-cover">${icon('search')}<span>${active?'● AKTÍV KERESÉS':'KERESÉS'}</span></div>`}<div class="entity-card-content"><div class="location">${icon('pin')}${esc(locationLabel(e))}</div>${agentBadge(e)}${property?'':specialization(e)}<h3>${ownedProfileTitleMarkup(kind,e)}</h3><p>${property?`${num(e.area)} m²${!hasRoomParameters(e)?'':` · ${roomLabel(e)}`} · ${num(e.price)} M Ft${lotLabel(e)?` · ${lotLabel(e)}`:''}`:`${rangeLabel(e.minPrice,e.maxPrice,'M Ft')} · ${rangeLabel(e.minArea,e.maxArea,'m²')}${!hasRoomParameters(e)?'':` · ${rangeLabel(e.minRooms,e.maxRooms,'szoba')}`}`}</p><footer class="owned-profile-actions">${actions}</footer></div></article>`}).join('')}</div><p class="detail-copy owned-profile-no-results" data-owned-profile-no-results hidden>Nincs a címnek megfelelő profil.</p></section>`:empty(property?'Az ingatlanod története itt kezdődik.':'Milyen otthont keresel?','Hozd létre az első profilodat, majd aktiváld az ajánlásokhoz.',property?'home':'search','Új létrehozása','new')}
function matchCounterpart(match){
 const kind=['property','search'].includes(match?.counterpartKind)?match.counterpartKind:match?.property?.ownerId===state?.user?.id?'search':'property';
 return {kind,entity:match?.[kind]||null};
}
function matchOwnProfile(match){const kind=matchCounterpart(match).kind==='property'?'search':'property';return {kind,entity:match?.[kind]||null};}
function matchSeenAttributes(match){
 const {kind,entity}=matchOwnProfile(match),owned=entity&&((kind==='property'?state?.properties:state?.searches)||[]).some(row=>row.id===entity.id&&row.ownerId===state?.user?.id);
 return `data-seen-match-id="${esc(match.id)}" data-seen-state="${Object.hasOwn(match,'seenAt')?(match.seenAt?'seen':'unseen'):'unknown'}"${owned?` data-seen-profile-kind="${kind}" data-seen-profile-id="${esc(entity.id)}"`:''}`;
}
function decoratePublicMatchSeen(view){
 if(!currentListingConnectionView(view))return;
 const root=document.getElementById('public-listing');if(!root)return;
 delete root.dataset.incomingDecisionId;delete root.dataset.incomingSeenState;
 const incomingItem=view.context?.item;if(incomingItem?.incomingDecisionId){root.dataset.incomingDecisionId=incomingItem.incomingDecisionId;root.dataset.incomingSeenState=incomingItem.incomingSeenAt||incomingSeenReceipts.has(incomingItem.incomingDecisionId)?'seen':'unseen';}
 for(const field of ['seenMatchId','seenState','seenProfileKind','seenProfileId'])delete root.dataset[field];
 const kind=view.detail.kind==='property'?'search':'property',scoped=listingScopedConnection(view.context,{kind:view.detail.kind,connection:view.connection});
 const displayed=[[document.querySelector('.public-listing-mutual-dock'),scoped],[document.querySelector('#public-listing-connection-context .public-listing-other-connection'),view.connection]];
 for(const [element,connection]of displayed){
  if(!element||!connection?.connected)continue;
  const entity=kind==='property'?connection.property:connection.searchRequest;
  element.dataset.seenMatchId=connection.matchId;element.dataset.seenState=Object.hasOwn(connection,'seenAt')?(connection.seenAt?'seen':'unseen'):'unknown';
  if(entity&&((kind==='property'?state?.properties:state?.searches)||[]).some(row=>row.id===entity.id&&row.ownerId===state?.user?.id)){element.dataset.seenProfileKind=kind;element.dataset.seenProfileId=entity.id;}
 }
 markRenderedMatchesSeen();
}

function activeProfileMatchRows(rows,snapshot=state){
 const active=snapshot?.active;if(!active?.id||!['property','search'].includes(active.kind))return [];
 return (rows||[]).filter(match=>match?.[active.kind]?.id===active.id&&match[active.kind].ownerId===snapshot.user.id);
}
function activeProfileMatches(){return activeProfileMatchRows(matches);}
function retireActiveConversations(){
 cancelActivityPaging();matchesPageState=null;retireChatComposer();matches=[];matchesInitialized=false;matchesScope='';chatId=null;
 if(page==='messages'&&parseMessagesRoute(routeLocation.hash)){history.replaceState(null,'','/'+(location.search||'')+'#messages');workspaceLoading=true;drawWorkspace();}
}
function mergeProfileActivityRead(next,snapshot){
 if(next?.user?.id!==state?.user?.id||!Array.isArray(next.profileActivity)||!Array.isArray(state?.profileActivity))return;
 for(const row of next.profileActivity){const existing=state.profileActivity.find(item=>sameActive(item,row));if(!existing)continue;
  for(const [pageId,field]of Object.entries(profileActivityField)){const key=JSON.stringify([next.user.id,row.kind,row.id,pageId]);if((snapshot.get(key)||0)!==profileCounterVersion(row,pageId))for(const value of [field,...(profileActivityExtraFields[pageId]||[])]){if(Object.hasOwn(existing,value))row[value]=existing[value];else delete row[value];}}
 }
 const active=next.profileActivity.find(item=>sameActive(item,next.active));if(active)next.pendingIncomingLikeCount=active.pendingIncomingLikeCount;
}
function mergeActiveMatchRead(rows,snapshot,{exactMatchId=null,messageMode='full',preserveUnread=false}={}){
 const previous=activeProfileMatchRows(matches,snapshot),selected=activeProfileMatchRows(rows,snapshot).filter(row=>!exactMatchId||row.id===exactMatchId),byId=new Map(previous.map(row=>[row.id,row]));
 const merged=selected.map(value=>{const row=messageMode==='full'?value:{...value,messages:[],messagesIncluded:false,...(messageMode==='latest'?{lastMessage:latestMessage(value)}:{})},old=byId.get(row.id),partial=row.messagesIncluded===false;
  if(!old||!partial)return row;
  const latest=[old.lastMessage,row.lastMessage,latestMessage(old)].filter(Boolean).sort(compareMessages).at(-1)||null;
  return {...old,...row,messages:old.messages||[],messagesIncluded:old.messagesIncluded!==false,lastMessage:messageMode==='none'?old.lastMessage||latest:latest,...(preserveUnread?{unread:old.unread}:{})};
 });
 const keep=validChatComposer()?chatComposerContext.matchId:parseMessagesRoute()?.id||null;
 const result=exactMatchId?[...previous.filter(row=>row.id!==exactMatchId),...merged]:merged;
 return mergeMatchSeen(mergeMessageReads(result.map(row=>row.id===keep?row:{...row,lastMessage:latestMessage(row),messages:[],messagesIncluded:false})));
}
function matchedListingLink(match,{className='matched-listing-link',label=false,own=false}={}){
 const {kind,entity}=own?matchOwnProfile(match):matchCounterpart(match);if(!entity)return '';
 const href=listingHref(kind,entity.publicListingKey),title=esc(entity.title||'Kapcsolódó hirdetés');
 return `${label?`<small>${own?(kind==='property'?'Saját ingatlanod':'Saját keresésed'):(kind==='property'?'Kapcsolódó ingatlan':'Kapcsolódó keresés')}</small>`:''}${href?`<a class="${className}" href="${esc(href)}" title="${title}">${icon(kind==='property'?'home':'search')}<span>${title}</span>${icon('arrow')}</a>`:`<span class="${className} is-unavailable">${title}</span>`}`;
}
function conversationContactActions(match){
 const partner=match?.partner||{};let phone='';try{phone=normalizeHungarianPhone(partner.phone);}catch{}
 const email=typeof partner.email==='string'?partner.email.trim():'',emailValid=email.length<=254&&/^[^\s\u0000-\u001f\u007f-\u009f@<>(),;:"\\?%&#]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(email);
 return `<span class="conversation-contact-actions" aria-label="Elérhetőségek">${phone?`<a class="icon-button" data-action="connection-contact" href="tel:${esc(phone)}" aria-label="${esc(partner.name||'Partner')} hívása">${icon('phone')}</a>`:''}${emailValid?`<a class="icon-button" data-action="connection-contact" href="mailto:${esc(encodeURIComponent(email).replace(/%40/g,'@'))}" aria-label="Email küldése: ${esc(partner.name||'partner')}">${icon('mail')}</a>`:''}</span>`;
}
function conversationPartnerMarkup(match,{contacts=false,unread=false}={}){
 return `<div class="conversation-person-label">${partnerBadge(match.partner)}${personNameButtonMarkup(match.partner,{matchId:match.id,className:'conversation-partner-name'})}${unread?`<span class="conversation-unread" id="conversation-unread-${esc(match.id)}" ${match.unread?'':'hidden'}>${Math.max(0,Number(match.unread)||0)}</span>`:''}${contacts?conversationContactActions(match):''}</div>`;
}
function matchProfilePairMarkup(match,{compact=false,partner=false,contacts=false,unread=false,chat=false}={}){
 const {kind,entity}=matchCounterpart(match);if(!entity)return '';
 const title=chat?`<a class="conversation-listing-link" href="#messages/chat/${esc(encodeURIComponent(match.id))}" data-action="open-chat" data-id="${esc(match.id)}"><span>${esc(entity.title||'Beszélgetés')}</span>${icon('arrow')}</a>`:matchedListingLink(match,{className:'conversation-listing-link'});
 return `<div class="conversation-profile-pair is-single ${compact?'is-compact':''}" aria-label="Kapcsolódó hirdetés"><article class="conversation-profile is-partner conversation-listing-card" data-profile-side="counterpart"><span class="conversation-listing-cover ${kind==='search'?'is-search':''}" role="img" aria-label="${kind==='property'?'Ingatlan':'Keresés'}">${kind==='property'?`<img src="${esc(photo(entity))}" alt="" loading="lazy">`:icon('search')}</span><div class="conversation-listing-copy">${title}${partner?conversationPartnerMarkup(match,{contacts,unread}):''}<p class="conversation-listing-location">${esc(locationLabel(entity))}</p><p class="conversation-listing-facts">${esc(matchListingFacts(entity,kind))}</p></div></article></div>`;
}
function matchListingFacts(item,kind){
 if(!item)return '';
 return kind==='property'?[item.type,`${num(item.price)} M Ft`,`${num(item.area)} m²`,hasRoomParameters(item)?roomLabel(item):item.commercialType||item.landType,lotLabel(item)].filter(Boolean).join(' · '):[item.type,rangeLabel(item.minPrice,item.maxPrice,'M Ft'),rangeLabel(item.minArea,item.maxArea,'m²'),(!hasRoomParameters(item)?'':rangeLabel(item.minRooms,item.maxRooms,'szoba'))].filter(Boolean).join(' · ');
}
function matchesPage(){
 const active=activeEntity(),visible=activeProfileMatches();
 if(!active)return empty('Válassz aktív profilt.','Aktiválj egy ingatlant vagy keresést, hogy lásd a párosításait.','contact','Profil kiválasztása','activate');
 const cards=visible.map(match=>{const {kind,entity}=matchCounterpart(match);return entity?connectionCardMarkup({...entity,kind},{match}):'';}).join('');
 return cards||matchesPageState?.hasMore?`<section id="matches-feed" class="activity-card-feed"><div id="matches-grid" class="incoming-grid connection-grid matched-listings-grid">${cards}</div>${activityScrollMarkup('matches')}</section>`:empty(isSeller()?'Még nincs olyan ingatlankereső, akivel kölcsönös az érdeklődés az aktuális ingatlanodat illetően.':'Még nincs olyan ingatlantulajdonos, akivel kölcsönös az érdeklődés az aktuális keresésedet illetően.','','contact','Felfedezés','recommended');
}
let incomingSeenFlight=null,incomingSeenScope='',incomingSeenJournal='';const incomingSeenReceipts=new Map(),incomingSeenAttempted=new Set();
function cancelIncomingSeen(){const flight=incomingSeenFlight;if(!flight)return;incomingSeenFlight=null;flight.controller?.abort();if(flight.frame&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(flight.frame);}
function incomingSeenAttributes(item){
 if(incomingIsInactive(item))return '';
 const id=item?.incomingDecisionId;if(typeof id!=='string'||!id)return '';
 return `data-incoming-decision-id="${esc(id)}" data-incoming-seen-state="${item.incomingSeenAt||incomingSeenReceipts.has(id)?'seen':'unseen'}"`;
}
function applyIncomingSeenReceipt(receipt,snapshot,flight,version,activitySnapshot){
 if(!receipt||!sameActive(receipt.activity,flight.active))return;
 let changed=0;
 for(const row of receipt.items||[]){
  if(!snapshot.has(row.id)||typeof row.seenAt!=='string'||incomingSeenReceipts.has(row.id))continue;
  incomingSeenReceipts.set(row.id,row.seenAt);while(incomingSeenReceipts.size>1000)incomingSeenReceipts.delete(incomingSeenReceipts.keys().next().value);changed++;
  for(const item of incoming)if(item.incomingDecisionId===row.id)item.incomingSeenAt ||= row.seenAt;
  const notification=currentNotificationIncoming()?.item;if(notification?.incomingDecisionId===row.id)notification.incomingSeenAt ||= row.seenAt;
 }
 if(!changed)return;
 for(const element of document.querySelectorAll('[data-incoming-decision-id]'))if(incomingSeenReceipts.has(element.dataset.incomingDecisionId))element.dataset.incomingSeenState='seen';
 const stable=version===profileCounterVersion(flight.active,'incoming')&&activitySnapshot===state.profileActivity;
 const row=profileActivityRows().find(item=>sameActive(item,flight.active)),fresh=receipt.activity.unseenIncomingLikeCount;
 updateProfileActivityCount(flight.active,'incoming',profileActivityCounts('incoming',flight.active),{unseenIncomingLikeCount:stable&&Number.isInteger(fresh)?fresh:activityCounts(row,'incoming').fresh});
 if(!stable){const item=snapshot.values().next().value;if(item)reconcileDecisionCounters(captureDecisionScope(item));}
 updateActiveProfileNav();
}
function markRenderedIncomingSeen(){
 cancelIncomingSeen();
 if(!state?.user?.id||!state.active?.id||typeof model?.markIncomingLikesSeen!=='function'||typeof requestAnimationFrame!=='function'||document.visibilityState==='hidden'||document.hidden||notificationPopup)return;
 const journal=JSON.stringify([onboardingSessionKey(),state.user.id]),scope=JSON.stringify([journal,state.active.kind,state.active.id,routeLocation.hash,!!document.querySelector('.modal')]);
 if(incomingSeenJournal!==journal){incomingSeenReceipts.clear();incomingSeenAttempted.clear();incomingSeenJournal=journal;}
 if(incomingSeenScope!==journal+'|'+scope)incomingSeenAttempted.clear();incomingSeenScope=journal+'|'+scope;
 const modal=document.querySelector('.modal'),root=modal||document.getElementById('app');if(!root)return;
 const elements=[...root.querySelectorAll('[data-incoming-decision-id]')].filter(element=>element.offsetParent!==null&&element.dataset.incomingSeenState!=='seen'&&!incomingSeenReceipts.has(element.dataset.incomingDecisionId)&&!incomingSeenAttempted.has(element.dataset.incomingDecisionId));
 const items=[...feed,...incoming,currentNotificationIncoming()?.item,publicListingView?.context?.item].filter(Boolean),snapshot=new Map(elements.map(element=>[element.dataset.incomingDecisionId,items.find(item=>item.incomingDecisionId===element.dataset.incomingDecisionId)]).filter(([,item])=>item));
 const ids=[...snapshot.keys()];if(!ids.length)return;
 const flight={model,session:onboardingSessionKey(),userId:state.user.id,active:{...state.active},route:routeLocation.hash,root,modal,frame:null,controller:typeof AbortController==='function'?new AbortController():null};incomingSeenFlight=flight;
 const current=()=>incomingSeenFlight===flight&&!flight.controller?.signal.aborted&&model===flight.model&&onboardingSessionKey()===flight.session&&state?.user?.id===flight.userId&&sameActive(state.active,flight.active)&&routeLocation.hash===flight.route&&document.visibilityState!=='hidden'&&!document.hidden&&!notificationPopup&&document.querySelector('.modal')===modal&&(modal?document.querySelector('.modal')===root:document.getElementById('app')===root)&&elements.every(element=>document.contains(element)&&element.offsetParent!==null);
 const acknowledge=async()=>{try{for(let offset=0;offset<ids.length;offset+=500){if(!current())return;const batch=ids.slice(offset,offset+500),version=profileCounterVersion(flight.active,'incoming'),activitySnapshot=state.profileActivity;for(const id of batch)incomingSeenAttempted.add(id);const receipt=await flight.model.markIncomingLikesSeen(flight.active.kind,flight.active.id,batch,flight.controller?{signal:flight.controller.signal}:{});if(!current())return;applyIncomingSeenReceipt(receipt,new Map(batch.map(id=>[id,snapshot.get(id)])),flight,version,activitySnapshot);}}catch(error){if(current()&&error.code!=='API_READ_CANCELLED'){if(hosted&&error.status===401)await expireSession(error.message);else toast('A kérelmek megtekintését most nem sikerült menteni.',true);}}finally{if(incomingSeenFlight===flight){const rescan=flight.rescan&&current();incomingSeenFlight=null;if(rescan)globalThis.requestAnimationFrame?.(()=>markRenderedIncomingSeen());}}};
 flight.frame=requestAnimationFrame(()=>{if(!current())return;flight.frame=requestAnimationFrame(()=>{if(current())void acknowledge();});});
}
let matchSeenFlight=null,matchSeenAttemptScope='';const matchSeenReceipts=new Map(),matchSeenAttemptedIds=new Set();
function cancelMatchSeen(){
 cancelIncomingSeen();
 const flight=matchSeenFlight;if(!flight)return;matchSeenFlight=null;flight.controller?.abort();
 if(flight.frame&&typeof globalThis.cancelAnimationFrame==='function')cancelAnimationFrame(flight.frame);
}
function mergeMatchSeen(rows){return (rows||[]).map(match=>matchSeenReceipts.has(match.id)&&!match.seenAt?{...match,seenAt:matchSeenReceipts.get(match.id)}:match);}
function reconcileActiveProfileActivity(rawRows=[]){
 // Only explicit local receipts can correct an older read snapshot. Summary
 // counts otherwise come from /me, without loading conversations for badges.
 if(!Array.isArray(state?.profileActivity))return;
 const visible=activeProfileMatches(),raw=activeProfileMatchRows(rawRows),unread=visible.reduce((sum,row)=>sum+Math.max(0,Number(row.unread)||0),0),rawUnread=raw.reduce((sum,row)=>sum+Math.max(0,Number(row.unread)||0),0);
 const staleReads=Math.max(0,rawUnread-unread),staleSeen=raw.filter(row=>!row.seenAt&&matchSeenReceipts.has(row.id)).length;
 if(staleReads)updateProfileActivityCount(state.active,'messages',Math.max(unread,profileActivityCounts('messages')-staleReads));
 if(staleSeen)updateProfileActivityCount(state.active,'matches',Math.max(visible.filter(row=>!row.seenAt).length,profileActivityCounts('matches')-staleSeen));
}
function applyMatchSeenReceipt(items,snapshot){
 const changed=new Map();
 for(const item of items||[]){
  if(!snapshot.has(item.id)||matchSeenReceipts.has(item.id)||typeof item.seenAt!=='string')continue;
  const match=matches.find(row=>row.id===item.id),entry=snapshot.get(item.id),profile=entry?.profile,wasUnseen=entry?.unseen===true&&!match?.seenAt;
  matchSeenReceipts.set(item.id,item.seenAt);if(match)match.seenAt ||= item.seenAt;
  if(wasUnseen&&profile){const key=profile.kind+':'+profile.id,entry=changed.get(key)||{profile,count:0};entry.count++;changed.set(key,entry);}
 }
 for(const {profile,count} of changed.values())updateProfileActivityCount(profile,'matches',profileActivityCounts('matches',profile)-count);
 updateActiveProfileNav();
}
function markRenderedMatchesSeen(){
 cancelMatchSeen();markRenderedIncomingSeen();observeAdditionalListingImpressions();
 if(!state?.user?.id||typeof model?.markMatchesSeen!=='function'||typeof globalThis.requestAnimationFrame!=='function'||document.visibilityState==='hidden'||document.hidden||notificationPopup)return;
 const modal=document.querySelector('.modal'),root=modal||document.getElementById('app'),scope=JSON.stringify([onboardingSessionKey(),state.user.id,state.active?.kind,state.active?.id,routeLocation.hash,!!modal]);
 if(scope!==matchSeenAttemptScope){matchSeenAttemptScope=scope;matchSeenAttemptedIds.clear();}
 const elements=[...(modal?root:document).querySelectorAll('[data-seen-match-id]')].filter(element=>element.offsetParent!==null&&element.dataset.seenState!=='seen'&&!matchSeenReceipts.has(element.dataset.seenMatchId)&&!matchSeenAttemptedIds.has(element.dataset.seenMatchId)&&!matches.find(match=>match.id===element.dataset.seenMatchId)?.seenAt);
 const snapshot=new Map(elements.map(element=>[element.dataset.seenMatchId,{unseen:element.dataset.seenState==='unseen',profile:['property','search'].includes(element.dataset.seenProfileKind)&&element.dataset.seenProfileId?{kind:element.dataset.seenProfileKind,id:element.dataset.seenProfileId}:null}])),ids=[...snapshot.keys()].filter(Boolean);if(!ids.length)return;
 const flight={model,session:onboardingSessionKey(),userId:state.user.id,active:{...state.active},route:routeLocation.hash,root,modal,controller:typeof globalThis.AbortController==='function'?new AbortController():null,frame:null};matchSeenFlight=flight;
 const current=()=>matchSeenFlight===flight&&!flight.controller?.signal.aborted&&model===flight.model&&onboardingSessionKey()===flight.session&&state?.user?.id===flight.userId&&sameActive(state.active,flight.active)&&routeLocation.hash===flight.route&&document.visibilityState!=='hidden'&&!document.hidden&&!notificationPopup&&document.querySelector('.modal')===modal&&(modal?document.querySelector('.modal')===root:document.getElementById('app')===root)&&elements.every(element=>document.contains(element)&&(!element.id||document.getElementById(element.id)===element)&&element.offsetParent!==null);
 const acknowledge=async()=>{
  try{
   for(let offset=0;offset<ids.length;offset+=500){
    if(!current())return;const batch=ids.slice(offset,offset+500);for(const id of batch)matchSeenAttemptedIds.add(id);
    const receipt=await flight.model.markMatchesSeen(batch,flight.controller?{signal:flight.controller.signal}:{});
    if(!current())return;applyMatchSeenReceipt(receipt?.items,new Map(batch.map(id=>[id,snapshot.get(id)])));
   }
  }catch(error){if(current()&&error.code!=='API_READ_CANCELLED'){if(hosted&&error.status===401)await expireSession(error.message);else toast('A párosítások megtekintését most nem sikerült menteni.',true);}}
  finally{if(matchSeenFlight===flight){const rescan=flight.rescan&&current();matchSeenFlight=null;if(rescan)globalThis.requestAnimationFrame?.(()=>markRenderedMatchesSeen());}}
 };
 flight.frame=requestAnimationFrame(()=>{if(!current())return;flight.frame=requestAnimationFrame(()=>{if(current())void acknowledge();});});
}
let chatReadFlight=null,chatReadAttemptScope='';const messageReadReceipts=new Map(),chatReadAttemptedIds=new Set(),sentMessageReceipts=new Map();
function cancelChatRead(){
 const flight=chatReadFlight;if(!flight)return;chatReadFlight=null;flight.controller?.abort();
 if(flight.frame&&typeof globalThis.cancelAnimationFrame==='function')cancelAnimationFrame(flight.frame);
}
// Only protect acknowledged sends against a read that was already in flight.
// A later fresh read goes to the same primary database and needs no write cache.
function mergeSentMessageReceipts(match){
 const messages=[...(match.messages||[])],ids=new Set(messages.map(message=>message.id));
 for(const [key,receipt]of sentMessageReceipts){
  if(receipt.read!==workspaceRead||receipt.model!==model||receipt.session!==onboardingSessionKey()||receipt.userId!==state?.user?.id){sentMessageReceipts.delete(key);continue;}
  if(receipt.matchId!==match.id)continue;
  if(ids.has(receipt.message.id))sentMessageReceipts.delete(key);
  else{messages.push(receipt.message);ids.add(receipt.message.id);}
 }
 return messages;
}
function acceptSentMessage(composer,message){
 if(composer.model!==model||composer.session!==onboardingSessionKey()||composer.userId!==state?.user?.id)return false;
 if(!message||typeof message.id!=='string'||!message.id||message.senderId!==composer.userId||typeof message.text!=='string'||!Number.isFinite(Date.parse(message.createdAt))||message.matchId&&message.matchId!==composer.matchId)throw new Error('Az elküldött üzenet visszaigazolása nem olvasható. Nyisd meg újra a beszélgetést.');
 const match=matches.find(item=>item.id===composer.matchId&&item[composer.active.kind]?.id===composer.active.id&&item[composer.active.kind]?.ownerId===composer.userId),knownSend=composer.sentMessages?.has(message.id)||sentMessageReceipts.has(composer.matchId+':'+message.id);
 const startsConversation=!!match&&!knownSend&&match.messagesIncluded!==false&&!(match.messages||[]).length&&!match.lastMessage;
 composer.sendRevision=(composer.sendRevision||0)+1;cancelPostSendHistory(composer);if(validChatComposer(composer)){composer.sentMessages??=new Map();composer.sentMessages.set(message.id,message);}
 for(const [key,receipt]of sentMessageReceipts)if(receipt.read!==workspaceRead)sentMessageReceipts.delete(key);
 if(workspaceRead)sentMessageReceipts.set(composer.matchId+':'+message.id,{model,session:composer.session,userId:composer.userId,matchId:composer.matchId,read:workspaceRead,message});
 if(match){if(!(match.messages||[]).some(item=>item.id===message.id))match.messages=[...(match.messages||[]),message];if(!match.lastMessage||compareMessages(message,match.lastMessage)>0)match.lastMessage=message;}
 if(startsConversation){const row=state.profileActivity?.find(item=>sameActive(item,composer.active));if(Number.isInteger(row?.conversationCount)&&row.conversationCount>=0){updateProfileActivityCount(composer.active,'messages',profileActivityCounts('messages',composer.active),{conversationCount:row.conversationCount+1});updateActiveProfileNav();}}
 return true;
}
function mergeMessageReads(rows){
 return (rows||[]).map(match=>{
  let acknowledged=0;const messages=mergeSentMessageReceipts(match).map(message=>{const at=messageReadReceipts.get(`${match.id}:${message.id}`);if(!at||message.senderId===state?.user?.id||message.readAt)return message;acknowledged++;return {...message,readAt:at};});
  const unread=messages.filter(message=>message.senderId!==state?.user?.id&&!message.readAt).length;
  return {...match,messages,unread:acknowledged?Math.max(unread,Math.max(0,Number(match.unread)||0)-acknowledged):match.unread};
 });
}
function scheduleChatRead(){
 cancelChatRead();
 const list=document.getElementById('chat-messages'),form=document.getElementById('chat-form'),match=activeProfileMatches().find(item=>item.id===chatId);
 if(page!=='messages'||parseMessagesRoute()?.id!==chatId||activeProfileProgress||!list||!form||list.dataset.matchId!==chatId||!match||typeof globalThis.requestAnimationFrame!=='function'||document.visibilityState==='hidden'||document.hidden||notificationPopup||document.querySelector('.modal'))return;
 const attemptScope=JSON.stringify([onboardingSessionKey(),state.user.id,state.active?.kind,state.active?.id,chatId,routeLocation.hash]);
 if(chatReadAttemptScope!==attemptScope){chatReadAttemptScope=attemptScope;chatReadAttemptedIds.clear();}
 const displayed=new Set([...list.querySelectorAll('[data-message-id]')].map(element=>element.dataset.messageId));
 const messageIds=[...new Set((match.messages||[]).filter(message=>message.senderId!==state.user.id&&!message.readAt&&!chatReadAttemptedIds.has(message.id)&&displayed.has(message.id)).map(message=>message.id))];
 if(!messageIds.length)return;
 const flight={model,session:onboardingSessionKey(),userId:state.user.id,active:{...state.active},route:routeLocation.hash,matchId:chatId,list,form,controller:typeof globalThis.AbortController==='function'?new AbortController():null,frame:null};chatReadFlight=flight;
 const current=()=>chatReadFlight===flight&&!flight.controller?.signal.aborted&&model===flight.model&&onboardingSessionKey()===flight.session&&state?.user?.id===flight.userId&&sameActive(state.active,flight.active)&&routeLocation.hash===flight.route&&page==='messages'&&chatId===flight.matchId&&document.getElementById('chat-messages')===list&&document.getElementById('chat-form')===form&&document.visibilityState!=='hidden'&&!document.hidden&&!activeProfileProgress&&!notificationPopup&&!document.querySelector('.modal')&&activeProfileMatches().some(item=>item.id===flight.matchId);
 const acknowledge=async()=>{
  try{
   for(let offset=0;offset<messageIds.length;offset+=500){
    if(!current())return;const batch=messageIds.slice(offset,offset+500);
    for(const id of batch)chatReadAttemptedIds.add(id);
    const receipt=await flight.model.markRead(flight.matchId,batch,flight.controller?{signal:flight.controller.signal}:{});
    if(!current()||receipt?.matchId!==flight.matchId)return;
    const currentMatch=matches.find(item=>item.id===flight.matchId);if(!currentMatch)return;
    const ids=new Set(batch),at=new Date().toISOString(),beforeUnread=Math.max(0,Number(currentMatch.unread)||0);
    currentMatch.messages=(currentMatch.messages||[]).map(message=>{if(!ids.has(message.id)||message.senderId===flight.userId||message.readAt)return message;messageReadReceipts.set(`${flight.matchId}:${message.id}`,at);return {...message,readAt:at};});
    // A reply may describe an older server snapshot. Preserve every unread
    // local arrival, including messages a retained composer has not painted.
    currentMatch.unread=Math.max(Math.max(0,Number(receipt.unread)||0),currentMatch.messages.filter(message=>message.senderId!==flight.userId&&!message.readAt).length);
    updateProfileActivityCount(flight.active,'messages',Math.max(currentMatch.unread,profileActivityCounts('messages',flight.active)+currentMatch.unread-beforeUnread));
    const marker=document.getElementById('conversation-unread-'+flight.matchId);if(marker){marker.hidden=currentMatch.unread===0;marker.textContent=String(currentMatch.unread);marker.setAttribute('aria-label',currentMatch.unread+' olvasatlan üzenet');}
    updateActiveProfileNav();
   }
  }catch(error){if(current()&&error.code!=='API_READ_CANCELLED'){if(hosted&&error.status===401)await expireSession(error.message);else toast('Az üzenetek olvasottságát most nem sikerült menteni.',true);}}
  finally{if(chatReadFlight===flight)chatReadFlight=null;}
 };
 // A second frame confirms that this exact history survived a visible paint.
 flight.frame=requestAnimationFrame(()=>{if(!current())return;flight.frame=requestAnimationFrame(()=>{if(current())void acknowledge();});});
}
function liveOwnedProfiles(){const seen=new Set();return [['search',state?.searches||[]],['property',state?.properties||[]]].flatMap(([kind,items])=>items.filter(profile=>{const key=JSON.stringify([kind,profile.id]);if(profile.archived||seen.has(key))return false;seen.add(key);return true;}).map(profile=>({kind,profile})));}
function ownedProfileTitleQuery(value){return String(value||'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('hu-HU');}
function ownedProfileFilterMarkup(count,id,{sticky=false,label='Keresés cím szerint',placeholder='Profil címe…'}={}){
 return count>10?`<div class="owned-profile-filter ${sticky?'is-sticky':''}"><label for="${esc(id)}">${esc(label)}</label><input id="${esc(id)}" type="search" data-owned-profile-filter placeholder="${esc(placeholder)}" maxlength="120" autocomplete="off"></div>`:'';
}
function bindOwnedProfileFilters(root=document){
 for(const input of root?.querySelectorAll?.('[data-owned-profile-filter]')||[]){
  if(input.dataset.filterBound)return;input.dataset.filterBound='true';
  input.addEventListener('input',()=>{
   const scope=input.closest('[data-owned-profile-scope]');if(!scope)return;
   const query=ownedProfileTitleQuery(input.value);let count=0;
   for(const row of scope.querySelectorAll('[data-owned-profile-title]')){const shown=ownedProfileTitleQuery(row.dataset.ownedProfileTitle).includes(query);row.hidden=!shown;if(row.tagName==='OPTION')row.disabled=!shown;if(shown)count++;}
   for(const group of scope.querySelectorAll('[data-owned-profile-group]'))group.hidden=![...group.querySelectorAll('[data-owned-profile-title]')].some(row=>!row.hidden);
   const empty=scope.querySelector('[data-owned-profile-no-results]');if(empty)empty.hidden=count>0;
  });
 }
}
function messageProfiles(category='messages'){
 const activity=profileActivityRows();
 return liveOwnedProfiles().map((row,index)=>{const entry=activity.find(item=>sameActive(item,{kind:row.kind,id:row.profile.id}))||{kind:row.kind,id:row.profile.id},counts=activityCounts(entry,category);return {...row,index,category,activity:entry,unread:counts.fresh,fresh:counts.fresh,total:counts.total};}).sort((a,b)=>Number(sameActive(state.active,{kind:b.kind,id:b.profile.id}))-Number(sameActive(state.active,{kind:a.kind,id:a.profile.id}))||b.fresh-a.fresh||b.total-a.total||a.index-b.index);
}
function activityItemLabel(category,isNew){return category==='messages'?(isNew?'új üzenet':'beszélgetés'):category==='incoming'?(isNew?'új kérelem':'megválaszolatlan kérelem'):(isNew?'új párosítás':'párosítás');}
function messageProfileCardMarkup(row,category=row.category||'messages'){
 const active=sameActive(state.active,{kind:row.kind,id:row.profile.id}),badge=profileActivityBadge(row.activity||{kind:row.kind,id:row.profile.id,...(category==='messages'?{unreadMessageCount:row.unread,conversationCount:row.total}:{})},state.active,category);
 return `<button type="button" class="message-profile-card ${active?'is-active':''}" data-action="activate-one" data-activation-page="${esc(category)}" data-kind="${row.kind}" data-id="${esc(row.profile.id)}" data-owned-profile-title="${esc(row.profile.title||'')}" aria-pressed="${active}"><span class="message-profile-icon" role="img" aria-label="${row.kind==='property'?'Ingatlan':'Keresés'}">${workspaceProfileIconMarkup(row.profile,row.kind)}</span><span class="message-profile-title">${esc(row.profile.title||'Profil')}</span>${active?'<span class="message-profile-state">Aktív profil</span>':''}<span class="${activityBadgeClasses(badge)}" aria-label="${num(badge.count)} ${activityItemLabel(category,badge.isNew)}"${badge.count?'':' hidden'}>${activityBadgeText(badge)}</span></button>`;
}
function activityProfileSummaryCountsMarkup(counts,isInactive){
 return `<span class="activity-profile-counts"><span class="${activityBadgeClasses({count:counts.fresh,isNew:true,isInactive})}">${num(counts.fresh)} új</span><span class="${activityBadgeClasses({count:counts.total,isNew:false,isInactive})}">${num(counts.total)} összesen</span></span>`;
}
function activityProfileOverviewCards(rows,category){
 const own=rows.find(row=>sameActive(state?.active,{kind:row.kind,id:row.profile.id})),summary=summarizeProfileActivity(rows.map(row=>row.activity),own?state.active:null,category);
 return `<article class="activity-profile-summary ${own?'is-active':'is-unselected'}" data-profile-summary="own"${own?' aria-current="true"':''}><span class="activity-profile-summary-label">${own?(own.kind==='property'?'Ez az ingatlanod':'Ez a keresésed'):'Nincs aktív hirdetésed'}</span><span class="activity-profile-summary-body">${own?'':'<span class="activity-profile-summary-placeholder">Válassz egy hirdetést a folytatáshoz.</span>'}${activityProfileSummaryCountsMarkup(summary.own,false)}</span></article><button type="button" class="activity-profile-summary activity-profile-others" data-profile-summary="others" data-action="message-profiles" data-activity-page="${esc(category)}"><span class="activity-profile-summary-label">Többi hirdetésed</span><span class="activity-profile-summary-body">${activityProfileSummaryCountsMarkup(summary.others,true)}</span></button>`;
}
function activityProfilePickerTitle(category){return category==='messages'?'Hirdetéseid beszélgetései':category==='incoming'?'Hirdetéseid kapcsolatfelvételi kérelmei':'Hirdetéseid párosításai';}
function activityProfileOverviewMarkup(category){
 const rows=messageProfiles(category),label=activityProfilePickerTitle(category);
 return rows.length>1?`<section class="activity-profile-picker" aria-label="${label}"><div id="activity-profile-overview" class="activity-profile-overview" data-activity-page="${esc(category)}" data-total-profiles="${rows.length}">${activityProfileOverviewCards(rows,category)}</div></section>`:'';
}
let chatComposerViewportCleanup=null;
function mountChatComposerViewport(){
 chatComposerViewportCleanup?.();chatComposerViewportCleanup=null;
 const form=document.getElementById('chat-form'),panel=form?.closest?.('.messages-chat-view');
 if(!form||!panel||typeof panel.getBoundingClientRect!=='function')return;
 const owner=model,session=onboardingSessionKey(),active={...state?.active},route=routeLocation.hash,viewport=globalThis.visualViewport;
 let frame=null;
 const current=()=>model===owner&&session===onboardingSessionKey()&&sameActive(active,state?.active)&&page==='messages'&&routeLocation.hash===route&&document.getElementById('chat-form')===form&&form.dataset.retired!=='true';
 const measure=()=>{
  frame=null;if(!current())return;
  const bounds=panel.getBoundingClientRect(),width=Math.max(0,bounds.width-2);if(!width)return;
  const viewportBottom=viewport?viewport.offsetTop+viewport.height:globalThis.innerHeight,bottom=Math.max(0,(globalThis.innerHeight||viewportBottom)-viewportBottom);
  form.style.setProperty('--chat-composer-left',`${Math.max(0,bounds.left+1)}px`);form.style.setProperty('--chat-composer-width',`${width}px`);form.style.setProperty('--chat-composer-bottom',`${bottom}px`);
  const height=form.getBoundingClientRect().height;if(height){
   panel.style.setProperty('--chat-composer-height',`${height}px`);
   const list=document.getElementById('chat-messages');if(typeof list?.getBoundingClientRect==='function')panel.style.setProperty('--chat-history-available',`${Math.max(60,viewportBottom-height-list.getBoundingClientRect().top)}px`);
  }
 };
 const schedule=()=>{if(frame!==null||!current())return;frame=typeof requestAnimationFrame==='function'?requestAnimationFrame(measure):setTimeout(measure,0);};
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null;observer?.observe(panel);observer?.observe(form);
 window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,{passive:true});viewport?.addEventListener('resize',schedule);viewport?.addEventListener('scroll',schedule);measure();
 chatComposerViewportCleanup=()=>{observer?.disconnect();window.removeEventListener?.('resize',schedule);window.removeEventListener?.('scroll',schedule);viewport?.removeEventListener('resize',schedule);viewport?.removeEventListener('scroll',schedule);if(frame!==null){if(typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);else clearTimeout(frame);}frame=null;};
}
function updateMessageProfilePicker(){
 const row=document.getElementById('activity-profile-overview');if(row){const category=row.dataset.activityPage||'messages',rows=messageProfiles(category);if(row.parentElement)row.parentElement.hidden=rows.length<=1;const focused=row.contains?.(document.activeElement)?document.activeElement:null;row.dataset.totalProfiles=String(rows.length);row.innerHTML=activityProfileOverviewCards(rows,category);if(focused)row.querySelector('[data-action="message-profiles"]')?.focus?.({preventScroll:true});}
 for(const card of document.querySelectorAll('.activation-profile-picker .activate-option')){const badges=card.querySelector('.activation-profile-badges');if(badges)badges.outerHTML=activationProfileBadgesMarkup(card.dataset.kind,card.dataset.id);}
 const popup=document.querySelector('.message-profile-popup');if(popup){const category=popup.dataset.activityPage||'messages',rows=profileActivityRows();for(const card of popup.querySelectorAll('.message-profile-card')){const profile={kind:card.dataset.kind,id:card.dataset.id},entry=rows.find(item=>sameActive(item,profile))||profile,badge=profileActivityBadge(entry,state.active,category);const node=card.querySelector('.profile-activity-badge');patchActivityBadge(node,badge);node?.setAttribute('aria-label',`${num(badge.count)} ${activityItemLabel(category,badge.isNew)}`);}}
}
function openMessageProfiles(category=page){
 if(!ACTIVITY_COUNT_FIELDS[category])category='messages';
 const rows=messageProfiles(category),title=activityProfilePickerTitle(category);openModal(`<section class="message-profile-popup" data-activity-page="${esc(category)}" data-owned-profile-scope><h2>${title}</h2>${ownedProfileFilterMarkup(rows.length,'message-profile-filter',{sticky:true})}<div class="message-profile-popup-list">${rows.map(row=>messageProfileCardMarkup(row,category)).join('')}</div><p class="detail-copy owned-profile-no-results" data-owned-profile-no-results hidden>Nincs a címnek megfelelő profil.</p></section>`,true);document.querySelector('.modal')?.classList?.add('profile-picker-dialog');bindOwnedProfileFilters(document.querySelector('.modal'));
}
function parseMessagesRoute(hash=routeLocation.hash){
 if(hash==='#messages')return {id:null};
 if(typeof hash!=='string'||!hash.startsWith('#messages/'))return null;
 const segment=hash.match(/^#messages\/chat\/([^/]{1,600})$/)?.[1];
 try{const id=segment&&decodeURIComponent(segment);return id&&id.length<=200&&!/[\\/\s\u0000-\u001f?#]/.test(id)?{id}:{id:null,invalid:true};}catch{return {id:null,invalid:true};}
}
let chatComposerContext=null,newMessageContext=null,postSendHistoryRead=null;
function validChatComposer(context=chatComposerContext){
 return !!context&&context.model===model&&context.session===onboardingSessionKey()&&context.userId===state?.user?.id&&sameActive(context.active,state.active)&&page==='messages'&&routeLocation.hash===context.route&&parseMessagesRoute()?.id===context.matchId&&chatId===context.matchId&&document.getElementById('chat-form')===context.form&&context.form.dataset.retired!=='true'&&activeProfileMatches().some(match=>match.id===context.matchId);
}
function retireChatComposer(){
 chatComposerViewportCleanup?.();chatComposerViewportCleanup=null;
 cancelChatRead();const context=chatComposerContext;chatComposerContext=null;cancelPostSendHistory(context);context?.sentMessages?.clear();
 if(context?.form){context.form.dataset.retired='true';for(const input of context.form.querySelectorAll('input,button'))input.disabled=true;}
}
function syncMessagesRoute(){
 const route=parseMessagesRoute();
 if(route){page='messages';chatId=route.id;}
 else if(page!=='messages')chatId=null;
 if(chatComposerContext&&!validChatComposer()){
  retireChatComposer();
  if(workspaceCacheCurrent()&&(route||titles[routeLocation.hash.slice(1)])&&!document.querySelector('.modal')&&!notificationPopup)drawWorkspace();
 }
}
async function navigateMessages(id,{replace=false}={}){
 if(feedbackPrompt||!ensureWorkspaceSession())return false;
 const hash=id?'#messages/chat/'+encodeURIComponent(id):'#messages',sameRoute=routeLocation.hash===hash;
 if(id&&parseMessagesRoute(hash)?.id!==id)return false;
 setRequestMenuExpanded(false);
 if(!sameRoute)retireChatComposer();
 notificationViewVersion++;closeModal();closeNotificationsPopup({restoreFocus:false});document.getElementById('sidebar')?.classList.remove('open');page='messages';chatId=id||null;imageIndex=0;
 if(!sameRoute)history[replace?'replaceState':'pushState'](null,'','/'+(location.search||'')+hash);
 if(!sameRoute||!validChatComposer())paintCachedWorkspace();
 window.scrollTo({top:0,behavior:'instant'});
 return await render({reuse:true,preserve:true});
}
async function openMessagesList(options={}){return await navigateMessages(null,options);}
async function openConversation(id,options={}){
 if(typeof id!=='string'||!id||!ensureWorkspaceSession())return false;
 // A new authorized match may be newer than the cached inbox. Resolve its
 // exact route through the destination's existing active-profile GET.
 return await navigateMessages(id,options);
}
function compareMessages(a,b){
 const left=Date.parse(a?.createdAt)||0,right=Date.parse(b?.createdAt)||0;
 if(left!==right)return left-right;
 const leftId=String(a?.id||''),rightId=String(b?.id||'');return leftId<rightId?-1:leftId>rightId?1:0;
}
function latestMessage(match){return [...(match.messages||[]),match.lastMessage].filter(Boolean).reduce((latest,message)=>!latest||compareMessages(message,latest)>0?message:latest,null);}
function conversationRows(){
 return activeProfileMatches().map(match=>({match,last:latestMessage(match)})).filter(row=>row.last).sort((a,b)=>compareMessages(b.last,a.last)||(String(a.match.id)<String(b.match.id)?-1:String(a.match.id)>String(b.match.id)?1:0));
}
function conversationTime(message){
 const at=new Date(message.createdAt);return Number.isFinite(at.getTime())?`<time class="conversation-time" datetime="${esc(message.createdAt)}" title="${esc(at.toLocaleString('hu-HU'))}">${esc(at.toLocaleString('hu-HU',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}))}</time>`:'';
}
function conversationRowMarkup({match,last}){
 const {kind,entity}=matchCounterpart(match),unread=Math.max(0,Number(match.unread)||0);
 return `<article class="conversation-row ${unread?'has-unread':''}" data-conversation-id="${esc(match.id)}"><button type="button" class="conversation" data-action="open-chat" data-id="${esc(match.id)}" aria-label="${esc(entity?.title||'Beszélgetés')} – beszélgetés megnyitása"><span class="sr-only">Beszélgetés megnyitása</span></button><div class="conversation-context">${matchProfilePairMarkup(match,{compact:true,partner:true,contacts:true,chat:true})}</div><div class="conversation-summary"><div class="conversation-message-preview"><span class="conversation-preview">${esc(last.text)}</span></div><div class="conversation-message-meta">${conversationTime(last)}<span class="conversation-unread" id="conversation-unread-${esc(match.id)}" aria-label="${unread} olvasatlan üzenet" ${unread?'':'hidden'}>${unread?num(unread)+' új':''}</span></div></div></article>`;
}
function chatHistoryMarkup(current){
 return `<div class="chat-start"><div class="chat-start-contact-actions">${conversationContactActions(current)}</div><strong>Kölcsönös az érdeklődés!</strong><br>Beszéljétek meg a következő lépést!</div>${[...(current.messages||[])].sort(compareMessages).map(message=>`<div id="chat-message-${esc(message.id)}" data-message-id="${esc(message.id)}" class="bubble ${message.senderId===state.user.id?'mine':''}">${esc(message.text)}<small>${new Date(message.createdAt).toLocaleTimeString('hu-HU',{hour:'2-digit',minute:'2-digit'})}</small></div>`).join('')}`;
}
// A send acknowledgement paints immediately. One optional exact-thread read
// then brings in replies committed while that POST was in flight; it never
// reloads account/profile data or the rest of the inbox.
function cancelPostSendHistory(composer=null,{refresh=false}={}){
 const request=postSendHistoryRead;if(!request||composer&&request.composer!==composer)return;
 postSendHistoryRead=null;request.controller?.abort();if(refresh)workspaceNeedsRefresh=true;
}
function refreshSentConversation(composer){
 if(!validChatComposer(composer))return Promise.resolve(false);
 if(document.visibilityState==='hidden'||document.hidden||notificationPopup||document.querySelector('.modal')){workspaceNeedsRefresh=true;return Promise.resolve(false);}
 const revision=composer.sendRevision||0;
 if(postSendHistoryRead?.composer===composer&&postSendHistoryRead.revision===revision)return postSendHistoryRead.promise;
 cancelPostSendHistory();
 // This newer exact read supersedes an older workspace read of this thread.
 // Retire that transport without cancelling unrelated displayed read receipts.
 if(workspaceRead?.page==='messages'&&workspaceRead.route===composer.route&&workspaceRead.model===composer.model&&workspaceRead.session===composer.session){const older=workspaceRead;workspaceRead=null;older.controller?.abort();workspaceLoading=false;updateWorkspaceStatus();}
 const controller=typeof AbortController==='function'?new AbortController():null,request={composer,revision,controller,counterVersion:profileCounterVersion(composer.active,'messages'),promise:null};postSendHistoryRead=request;
 const current=()=>postSendHistoryRead===request&&!controller?.signal.aborted&&revision===(composer.sendRevision||0)&&validChatComposer(composer)&&document.visibilityState!=='hidden'&&!document.hidden;
 request.promise=(async()=>{try{
  const rows=await composer.model.matches({activeOnly:true,messageMode:'full',matchId:composer.matchId,...(controller?{signal:controller.signal}:{})});if(!current())return false;
  const received=activeProfileMatchRows(rows).find(match=>match.id===composer.matchId),before=activeProfileMatches().find(match=>match.id===composer.matchId);
  if(!received||!before||received.messagesIncluded===false){workspaceNeedsRefresh=true;return false;}
  // Keep the received readAt values intact until local read receipts have
  // subtracted their acknowledged IDs from this snapshot's unread count.
  const messages=[...(received.messages||[])],ids=new Set(messages.map(message=>message.id));
  for(const [id,message]of composer.sentMessages||[]){if(ids.has(id))composer.sentMessages.delete(id);else{messages.push(message);ids.add(id);}}
  const [merged]=mergeMatchSeen(mergeMessageReads([{...received,messages,...(before.seenAt?{seenAt:before.seenAt}:{})}])),beforeUnread=Math.max(0,Number(before.unread)||0);
  if(request.counterVersion!==profileCounterVersion(composer.active,'messages'))merged.unread=Math.max(beforeUnread,Math.max(0,Number(merged.unread)||0));
  merged.lastMessage=latestMessage(merged);matches=matches.map(match=>match.id===composer.matchId?merged:match);
  updateProfileActivityCount(composer.active,'messages',Math.max(Number(merged.unread)||0,profileActivityCounts('messages',composer.active)+(Number(merged.unread)||0)-beforeUnread));
  const marker=document.getElementById('conversation-unread-'+composer.matchId);if(marker){marker.hidden=!merged.unread;marker.textContent=merged.unread?num(merged.unread)+' új':'';marker.setAttribute('aria-label',(merged.unread||0)+' olvasatlan üzenet');}
  updateActiveProfileNav();updateRenderedChatHistory(composer);return true;
 }catch(error){if(!current()||error.code==='API_READ_CANCELLED')return false;if(hosted&&error.status===401){void expireSession(error.message).catch(()=>{});return false;}workspaceNeedsRefresh=true;return false;}finally{if(postSendHistoryRead===request)postSendHistoryRead=null;}})();return request.promise;
}
function updateRenderedChatHistory(context){
 if(!validChatComposer(context))return;
 const current=activeProfileMatches().find(match=>match.id===context.matchId),list=document.getElementById('chat-messages');if(!current||list?.dataset.matchId!==context.matchId)return;
 list.innerHTML=chatHistoryMarkup(current);list.scrollTop=list.scrollHeight;scheduleChatRead();
}
function messagesPage(){
 const route=parseMessagesRoute(),profiles=route?.id||route?.invalid?'':activityProfileOverviewMarkup('messages'),back='<button type="button" class="btn btn-outline messages-back" data-action="messages-back">'+icon('chevron')+'Vissza az üzenetekhez</button>';
 if(route?.id||route?.invalid){
  const current=!route.invalid&&activeProfileMatches().find(match=>match.id===route.id);
  if(!current)return `${profiles}<div class="messages-toolbar messages-chat-toolbar">${back}</div>${workspaceLoading?'<p class="detail-copy" role="status">Beszélgetés betöltése…</p>':empty('Ez a beszélgetés nem érhető el.','Válaszd ki az érintett saját profilt, vagy térj vissza az üzenetekhez.','chat','Vissza az üzenetekhez','messages-back')}`;
  return `<div class="messages-toolbar messages-chat-toolbar">${back}</div><div class="panel messages-layout messages-chat-view"><section class="chat" aria-label="Aktuális beszélgetés"><div class="chat-header"><div class="chat-header-copy">${matchProfilePairMarkup(current,{partner:true,contacts:true,unread:true})}</div></div><div class="chat-messages" id="chat-messages" ${matchSeenAttributes(current)} data-match-id="${esc(current.id)}" role="log" aria-label="Üzenetek">${chatHistoryMarkup(current)}</div><form class="chat-form" id="chat-form" data-match-id="${esc(current.id)}"><input id="chat-message-input" name="message" aria-label="Üzenet szövege" placeholder="Írd meg az első gondolatodat…" maxlength="4000" required autocomplete="off"><button id="chat-send-button" type="submit" aria-label="Üzenet küldése">${icon('send')}</button></form></section></div>`;
 }
 const rows=conversationRows();
 return `<div class="messages-toolbar"><h1>Üzenetek</h1><button type="button" class="btn btn-dark" data-action="new-message">${icon('plus')}Új üzenet</button></div>${profiles}${rows.length?`<section class="panel messages-inbox" aria-label="Beszélgetések">${rows.map(conversationRowMarkup).join('')}</section>`:workspaceLoading?'<p class="detail-copy" role="status">Beszélgetések frissítése…</p>':empty('Még nincs üzenetváltásod.','Indíts beszélgetést egy kölcsönös találattal az Új üzenet gombbal.','chat','Új üzenet','new-message')}`;
}
function newMessageChoices(context,query=''){
 if(!context||context.model!==model||context.session!==onboardingSessionKey()||context.userId!==state?.user?.id||!sameActive(context.active,state.active))return;
 const needle=ownedProfileTitleQuery(query),rows=activeProfileMatches().filter(match=>{const {kind,entity}=matchCounterpart(match);return !needle||ownedProfileTitleQuery([entity?.title,match.partner?.name,locationLabel(entity),kind==='property'?'ingatlan':'keresés'].join(' ')).includes(needle);});
 const results=document.getElementById('new-message-results');if(!results)return;
 results.innerHTML=rows.map(match=>{const {kind,entity}=matchCounterpart(match);return `<article class="new-message-option"><button type="button" class="new-message-choice" data-action="start-chat" data-id="${esc(match.id)}"><span class="conversation-listing-cover" role="img" aria-label="${kind==='property'?'Ingatlan':'Keresés'}">${kind==='property'?`<img src="${esc(photo(entity))}" alt="" loading="lazy">`:icon('search')}</span><span><strong>${esc(entity?.title||'Kapcsolódó hirdetés')}</strong></span>${icon('chevron')}</button><div class="new-message-person">${partnerBadge(match.partner)}${personNameButtonMarkup(match.partner,{matchId:match.id})}</div></article>`;}).join('');
 const empty=document.getElementById('new-message-empty');if(empty){empty.hidden=!!rows.length;empty.textContent=needle?'Nincs a keresésnek megfelelő találat.':'Még nincs kölcsönös találatod ezzel a profillal.';}
}
async function openNewMessage(){
 const context={model,session:onboardingSessionKey(),userId:state?.user?.id,active:state?.active?{...state.active}:null,route:routeLocation.hash,modal:document.querySelector('.modal'),popup:notificationPopup};
 if(!matchesInitialized&&await render({preserve:true,resolveAllMatches:true})===false)return;
 if(document.querySelector('.modal')!==context.modal||notificationPopup!==context.popup||context.model!==model||context.session!==onboardingSessionKey()||context.userId!==state?.user?.id||!sameActive(context.active,state.active)||context.route!==routeLocation.hash)return;
 openModal('<section class="new-message-picker"><h2 id="new-message-heading" tabindex="-1">Új üzenet</h2><label for="new-message-search">Keresés a kölcsönös találatok között</label><input id="new-message-search" type="search" placeholder="Hirdetés címe vagy név…" autocomplete="off"><div id="new-message-results" class="new-message-results"></div><p id="new-message-empty" class="detail-copy" hidden></p></section>',true);
 document.querySelector('.modal')?.classList.add('new-message-dialog');
 document.getElementById('new-message-heading')?.focus({preventScroll:true});
 newMessageContext=context;const previousCleanup=modalCleanup;modalCleanup=()=>{previousCleanup?.();if(newMessageContext===context)newMessageContext=null;};
 newMessageChoices(context);document.getElementById('new-message-search')?.addEventListener('input',event=>newMessageChoices(context,event.currentTarget.value));
}

function creditPurchaseNoticeMarkup(){return hostedTest?`<div class="notice">${icon('info')}A tesztkreditek ingyenesek. A feltöltés a tesztfiókodba kerül; bankkártyás fizetés nem történik.</div>`:`<div class="notice">${icon('info')}${model.mode==='api'?'A bankkártyás fizetést a Stripe biztonságos oldalán fejezheted be. Kreditet csak a sikeres fizetés szerveroldali ellenőrzése után írunk jóvá.':'Ez egy kipróbálható demó. A feltöltés demókrediteket ad; bankkártyás fizetés és pénzlevonás nem történik.'}</div>`;}
function creditPackagesMarkup(){return hostedTest?`<div class="packages">${[20,50,100].map(amount=>`<div class="panel package"><span class="tag">Tesztfeltöltés</span><h3>${amount} <small>kredit</small></h3><p>${amount/2} ingatlanajánlás</p><button class="btn btn-outline" data-action="buy" data-amount="${amount}">Tesztkreditek feltöltése</button></div>`).join('')}</div>`:`<div class="packages">${CREDIT_PACKAGES.map((pack,index)=>({...pack,name:['Első találkozások','Több lehetőség','Nagy tervek'][index],likes:pack.amount/2})).map((p,i)=>`<div class="panel package ${i===1?'popular':''}"><span class="tag">${i===1?'Népszerű választás':p.name}</span><h3>${p.amount} <small>kredit</small></h3><p>${p.likes} személyes ajánlás · ${model.mode==='api'?'ár':'tervezett ár'} ${formatCreditPrice(p.amount)}</p><button class="btn ${i===1?'btn-orange':'btn-outline'}" data-action="buy" data-amount="${p.amount}">${model.mode==='api'?'Kreditet vásárolok':'Demófeltöltés'}</button></div>`).join('')}</div>`;}
function creditsPage(){if(hostedTest)return `<div class="credit-hero"><div><div class="eyebrow">Tesztkörnyezet</div><h2>${num(state.credits)} <small>tesztkredit</small></h2><p>Egy ingatlanajánlás 2 kredit. Ingatlanközvetítőként a keresői kedvelés 1 kredit, magánszemélyként ingyenes.</p></div><span class="coin-icon">${icon('coins')}</span></div>${creditPurchaseNoticeMarkup()}${creditPackagesMarkup()}<div class="panel ledger"><h3>Kreditmozgások</h3>${state.ledgerLoaded===false?'<p class="detail-copy" role="status">Kreditmozgások betöltése…</p>':state.ledger.length?state.ledger.map(l=>`<div class="ledger-row"><span class="entity-icon ${(l.type||l.kind)==='like_refund'?'refund-icon':''}">${icon((l.type||l.kind)==='like_refund'?'wallet':l.amount>0?'plus':'heart')}</span><div><p>${esc(l.description)}</p>${(l.type||l.kind)==='like_refund'?'<span class="refund-label">14 nap után visszatérítve</span>':''}<small>${date(l.createdAt)}</small></div><strong class="${l.amount<0?'negative':''}">${l.amount>0?'+':''}${num(l.amount)} kredit</strong></div>`).join(''):'<p class="detail-copy">Még nincs kreditmozgás.</p>'}</div>`;return `<div class="credit-hero"><div><div class="eyebrow">A rendelkezésedre álló egyenleg</div><h2>${num(state.credits)} <small>kredit</small></h2><p>Egy ingatlanajánlás 2 kredit. Ingatlanközvetítőként a keresői kedvelés 1 kredit, magánszemélyként ingyenes.</p></div><span class="coin-icon">${icon('coins')}</span></div>${creditPurchaseNoticeMarkup()}${creditPackagesMarkup()}<div class="panel ledger"><h3>Kreditmozgások</h3>${state.ledgerLoaded===false?'<p class="detail-copy" role="status">Kreditmozgások betöltése…</p>':state.ledger.length?state.ledger.map(l=>`<div class="ledger-row"><span class="entity-icon ${(l.type||l.kind)==='like_refund'?'refund-icon':''}">${icon((l.type||l.kind)==='like_refund'?'wallet':l.amount>0?'plus':'heart')}</span><div><p>${esc(l.description)}</p>${(l.type||l.kind)==='like_refund'?'<span class="refund-label">14 nap után visszatérítve</span>':''}<small>${date(l.createdAt)}</small></div><strong class="${l.amount<0?'negative':''}">${l.amount>0?'+':''}${num(l.amount)} kredit</strong></div>`).join(''):'<p class="detail-copy">Még nincs kreditmozgás.</p>'}</div>`}
const cleanFieldLabel=label=>String(label).replace(/,\s*opcionális/gi,'').replace(/\s*\(opcionális\)/gi,'');
const requiredMarker=(id,required=false)=>`<span id="required-${id}" class="required-marker" data-required-for="${id}" aria-hidden="true" ${required?'':'hidden'}>*</span>`;
function decorateRequiredFields(root=document){
 for(const label of root.querySelectorAll?.('label[for]')||[]){
  const id=label.getAttribute('for'),control=document.getElementById(id);if(!control)continue;
  const required=!control.disabled&&(control.required||control.getAttribute('aria-required')==='true');
  let target=label,markerId=id;
  if(control.type==='radio'){
   if(!control.required)continue;
   const group=control.closest?.('fieldset,[role="radiogroup"]'),labelId=group?.getAttribute('aria-labelledby')?.trim().split(/\s+/)[0];
   target=group?.querySelector('legend')||(labelId?document.getElementById(labelId):null)||label;markerId=group?.id||id;
  }
  let marker=document.getElementById('required-'+markerId);
  if(!marker&&required){target.innerHTML+=requiredMarker(markerId,true);marker=document.getElementById('required-'+markerId);}if(marker)marker.hidden=!required;
 }
}
function field(name,label,value='',type='text',extra='',id='f-'+name){return `<div class="field"><label for="${id}">${cleanFieldLabel(label)}${requiredMarker(id,/(?:^|\s)required(?:\s|$)/.test(extra))}</label><input id="${id}" type="${type}" name="${name}" value="${esc(value)}" ${extra}></div>`}
function guardNonnegativeInputs(form){
 for(const input of form.querySelectorAll('input[type="number"]')){
  const integer=input.step==='1',characters=integer?/^\d*$/:/^[\d.,]*$/;
  let previous=input.value;
  const remember=()=>{const value=input.value;if(value===''&&!input.validity.badInput){previous='';return;}if(input.validity.badInput||!(integer?/^\d+$/:/^\d*(?:\.\d*)?$/).test(value)||!Number.isFinite(Number(value))||Number(value)<0||(integer&&!Number.isInteger(Number(value))))input.value=previous;else previous=value;};
  input.inputMode=integer?'numeric':'decimal';
  input.addEventListener('keydown',event=>{if(!event.ctrlKey&&!event.metaKey&&!event.altKey&&event.key.length===1&&!characters.test(event.key))event.preventDefault();});
  input.addEventListener('beforeinput',event=>{if(event.data&&!characters.test(event.data))event.preventDefault();});
  input.addEventListener('paste',event=>{const pasted=event.clipboardData?.getData('text');if(pasted==null)return;const valid=integer?/^\d+$/:/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;if(!valid.test(pasted.trim()))event.preventDefault();});
  input.addEventListener('input',remember);input.addEventListener('change',remember);
 }
}

const notificationPresentations={discovery_available:['Új ajánlások érkeztek','bell'],photo_expired:['Lejárt fényképek','clock'],incoming_like:['Új kedvelés','heart'],incoming_expiring:['Hamarosan lejáró kapcsolatfelvételi kérelem','clock'],match_created:['Új párosítás','heart'],message_received:['Új üzenet','chat'],feedback_received:['Új visszajelzés','area'],feedback_completed:['Teljesült a visszajelzés-csomagod','check'],feedback_expired:['Lejárt a visszajelzés-csomagod','clock'],credit_added:['Kreditjóváírás','coins'],like_refund:['Kreditvisszatérítés','wallet'],feedback_refund:['Kreditvisszatérítés','wallet']};
function notificationPresentation(item){const [title,symbol]=notificationPresentations[item.kind]||['Új értesítés','bell'];return {title,symbol};}
function notificationTarget(item){if(item?.target&&['incoming','messages','insights','credits','photos','discover'].includes(item.target.page))return item.target;return ['like_refund','feedback_refund','credit_added'].includes(item?.kind)?{page:'credits'}:null;}
function notificationProfileLabel(item){const target=notificationTarget(item);if(!target?.entityId)return '';const own=(target.entityKind==='property'?state?.properties:target.entityKind==='search'?state?.searches:[])?.find(entity=>entity.id===target.entityId);return own?`${target.entityKind==='property'?'Eladó ingatlan':'Keresés'} · ${own.title}`:'';}
function notificationListContents({summary=true}={}){
 const items=notificationPage?.items||[];
 if(!items.length)return empty('Még nincs értesítésed.','Itt gyűjtjük a profiljaid kedveléseit, párosításait, üzeneteit, visszajelzéseit és a kreditekkel kapcsolatos eseményeket.','bell','Felfedezés','recommended');
 return `${summary&&state.unreadNotificationCount?`<p class="detail-copy notification-summary">${num(state.unreadNotificationCount)} olvasatlan értesítés</p>`:''}${items.map(item=>{
  const presentation=notificationPresentation(item),target=notificationTarget(item),profile=notificationProfileLabel(item),opening=notificationOpens.has(item.id),amount=Number(item.amount)||0,creditAmount=amount>0&&['like_refund','feedback_refund','credit_added'].includes(item.kind);
  return `<article class="panel notification-card ${item.readAt?'':'is-unread'}" data-notification-id="${esc(item.id)}" aria-label="${esc(presentation.title)} · ${item.readAt?'Elolvasva':'Olvasatlan'}"><span class="entity-icon notification-event-icon ${creditAmount?'refund-icon':''}">${icon(presentation.symbol)}</span><div class="notification-copy"><div class="notification-title"><h2>${esc(presentation.title)}</h2>${!item.readAt?'<span class="tag">Új</span>':''}</div><p>${esc(item.text)}</p>${profile?`<p class="notification-profile">${esc(profile)}</p>`:''}<small>${date(item.createdAt)}</small><div class="notification-actions">${target?`<button class="btn btn-outline notification-open" data-action="notification-open" data-id="${esc(item.id)}" ${opening?'disabled aria-busy="true"':''}>${icon('arrow')}${opening?'Megnyitás…':'Megtekintés'}</button>`:''}${!item.readAt?`<button class="notification-read" data-action="notification-read" data-id="${esc(item.id)}">${icon('check')}Elolvasva jelölöm</button>`:'<span class="notification-read-state">Elolvasva</span>'}</div></div>${creditAmount?`<strong class="refund-amount">+${num(amount)} kredit</strong>`:''}</article>`;
 }).join('')}${notificationPage?.hasMore?'<div class="incoming-pagination"><button class="btn btn-outline" data-action="notifications-more">Korábbi értesítések</button></div>':''}`;
}
function notificationsPage(){return `<section id="notifications-list" class="notifications-list" aria-label="Értesítések">${notificationListContents()}</section>`;}
function refreshNotificationUI({list=true}={}){
 const count=Math.max(0,Number(state?.newNotificationCount)||0),badge=document.getElementById('notifications-top-count');
 if(badge){badge.hidden=count===0;badge.textContent=count?num(count)+' új':'';}
 const nav=navBadgeDetails('notifications');patchActivityBadge(document.getElementById('notifications-nav-count'),nav,{notification:true});
 document.getElementById('notifications-nav-button')?.setAttribute('aria-label',nav.label);
 document.getElementById('notifications-top-button')?.setAttribute('aria-label',`Értesítések${count?`, ${num(count)} új`:''}`);
 const contents=document.getElementById('notifications-list');if(list&&page==='notifications'&&contents)contents.innerHTML=notificationListContents();
 const popupList=document.getElementById('notification-popup-list');if(list&&notificationPopup&&!notificationPopup.loading&&popupList)popupList.innerHTML=notificationListContents({summary:false});
}
function syncNotificationMenuVisit(){
 const session=onboardingSessionKey();
 if(page!=='notifications'||routeLocation.hash!=='#notifications'||!model){notificationMenuVisit=null;return;}
 if(notificationMenuVisit?.model!==model||notificationMenuVisit.session!==session)notificationMenuVisit={model,session,recorded:false};
}
function compareNotificationVisits(left,right){
 const a=Date.parse(left||''),b=Date.parse(right||'');
 if(!Number.isFinite(a))return Number.isFinite(b)?-1:0;
 if(!Number.isFinite(b))return 1;
 if(a!==b)return a>b?1:-1;
 // MySQL stores microseconds; Date.parse alone would collapse distinct visits
 // in the same millisecond and could resurrect a just-cleared badge.
 const fraction=value=>(String(value).match(/\.(\d+)/)?.[1]||'').padEnd(7,'0').slice(3,7);
 return fraction(left).localeCompare(fraction(right));
}
function mergeNotificationBadge(previous,newCount,visitedAt){
 const incoming=Math.max(0,Number(newCount)||0),current=Math.max(0,Number(previous?.newNotificationCount)||0),order=compareNotificationVisits(visitedAt,previous?.notificationLastVisitAt);
 // Notifications are retained: at one unchanged visit boundary the count can
 // only grow. Only a newer menu visit can legitimately reduce it.
 return order<0?{newNotificationCount:current,notificationLastVisitAt:previous.notificationLastVisitAt??null}:{newNotificationCount:order===0?Math.max(current,incoming):incoming,notificationLastVisitAt:visitedAt??null};
}
function notificationVisitVisible(visit){return visit?.popup?notificationPopup===visit.popup&&!visit.popup.loading&&document.getElementById('notification-popup-list')!==null:notificationMenuVisit===visit&&page==='notifications'&&routeLocation.hash==='#notifications'&&document.getElementById('notifications-list')!==null;}
function recordNotificationMenuVisit(result,visit=notificationMenuVisit){
 const through=result?.visitThrough;
 if(!visit||visit.recorded||visit.model!==model||visit.session!==onboardingSessionKey()||!notificationVisitVisible(visit)||Number(result?.offset||0)!==0||typeof through!=='string'||!Number.isFinite(Date.parse(through))||typeof model.markNotificationsVisited!=='function')return;
 visit.recorded=true;
 const owner=model,session=visit.session,userId=state?.user?.id,epoch=notificationVisitEpoch;
 const current=()=>model===owner&&onboardingSessionKey()===session&&state?.user?.id===userId&&notificationVisitEpoch===epoch;
 Promise.resolve().then(()=>current()?owner.markNotificationsVisited({through}):null).then(receipt=>{
  if(!current())return;
  const count=Number(receipt?.newCount);if(!Number.isInteger(count)||count<0)return;
  state={...state,...mergeNotificationBadge(state,count,receipt.visitedAt)};
  if(notificationPage)notificationPage={...notificationPage,newCount:state.newNotificationCount,visitedAt:state.notificationLastVisitAt};
  refreshNotificationUI({list:false});
 }).catch(async error=>{
  if(!current())return;
  if(notificationVisitVisible(visit))visit.recorded=false;
  if(hosted&&error.status===401)await expireSession(error.message);
  else if(notificationVisitVisible(visit))toast(error.message||'Az értesítések megnyitását nem sikerült menteni.',true);
 });
}
function applyNotificationReceipt(receipt){
 if(!receipt?.id||!state)return;
 const previous=notificationPage?.items?.find(item=>item.id===receipt.id),becameRead=previous&&!previous.readAt&&!!receipt.readAt;
 const explicit=receipt.unreadCount!=null&&Number.isInteger(Number(receipt.unreadCount))&&Number(receipt.unreadCount)>=0;
 const count=explicit?Number(receipt.unreadCount):Math.max(0,Number(state.unreadNotificationCount||0)-(becameRead?1:0));
 if(receipt.readAt){notificationReadVersion++;notificationReadReceipts.set(receipt.id,receipt);}
 state={...state,unreadNotificationCount:count};
 if(notificationPage)notificationPage={...notificationPage,unreadCount:count,items:notificationPage.items.map(item=>item.id===receipt.id?{...item,...receipt}:item)};
 refreshNotificationUI();
}
function mergeNotificationReads(result){return result?{...result,unreadCount:Math.max(0,Number(state?.unreadNotificationCount)||0),items:(result.items||[]).map(item=>{const receipt=notificationReadReceipts.get(item.id);return receipt?{...item,...receipt}:item;})}:result;}
async function markNotificationSeen(id){
 const item=notificationPage?.items?.find(item=>item.id===id);if(!item||item.readAt)return;
 await run(async release=>{const receipt=await model.markNotificationRead(id);if(!release())return;applyNotificationReceipt(receipt);});
}
function cancelNotificationOpens(){for(const flight of notificationOpens.values())if(flight.stage==='reading')flight.controller?.abort();notificationOpens.clear();}
function notificationUnavailable(){openModal('<div class="eyebrow">Értesítés</div><h2>Az esemény már nem nyitható meg.</h2><p class="modal-description">A hozzá tartozó profil már törölve lett, vagy az esemény már nem érhető el.</p><div class="modal-actions"><button class="btn btn-dark" data-action="close">Rendben</button></div>');}
function currentNotificationIncoming(){const context=notificationIncomingContext;return context&&context.model===model&&context.session===onboardingSessionKey()&&state?.user?.id===context.userId&&(!context.route||context.route===routeLocation.hash)&&sameActive(state.active,context.active)?context:null;}
function openEmailNotificationDecision(context,action){
 const item=context.item;if(!['accept','reject'].includes(action)||!item||!incomingRequestScopeCurrent(context))return;
 if(!incomingInterestAvailable(item)||item.compatible===false||incomingIsExpired(item)||incomingIsInactive(item)){openNotificationIncomingDetails(context);return;}
 const accept=action==='accept',times=incomingRequestTimes(item);
 openModal(`<section class="notification-incoming-content"><h2 id="notification-email-confirm-title">${accept?'Elfogadod':'Elutasítod'} a kapcsolatfelvételi kérelmet?</h2><p>${esc(item.title)}</p>${ownerInfo(item)}${times.expiresAt?`<p class="detail-copy">Lejárat: ${esc(times.expiresAt)}</p>`:''}<p id="notification-email-confirm-status" class="auth-error" role="alert"></p><div class="modal-actions"><button class="btn btn-outline" type="button" data-action="close">Mégse</button><button class="btn ${accept?'btn-orange':'btn-dark'}" type="button" data-action="email-notification-confirm">${accept?'Elfogadom':'Elutasítom'}</button></div></section>`);
 const modal=document.querySelector('.modal'),selected={...context,route:routeLocation.hash,modal,emailAction:action,confirming:false};notificationIncomingContext=selected;
 modal?.setAttribute('aria-labelledby','notification-email-confirm-title');modal?.removeAttribute('aria-label');
 const cleanup=modalCleanup;modalCleanup=()=>{cleanup?.();selected.controller?.abort();if(notificationIncomingContext===selected)notificationIncomingContext=null;};
}
async function confirmEmailNotificationDecision(target){
 const context=currentNotificationIncoming();if(!context||context.confirming||busy||document.querySelector('.modal')!==context.modal||!['accept','reject'].includes(context.emailAction))return;
 const current=()=>currentNotificationIncoming()===context&&document.querySelector('.modal')===context.modal;
 context.confirming=true;target.disabled=true;const controller=new AbortController();context.controller=controller;
 try{
  // The explicit app confirmation always refreshes this exact source. A stale
  // email must never turn an expired/rejected request into a new ordinary like.
  const fresh=await context.model.getNotificationContext(context.notificationId,{signal:controller.signal});if(!current()||controller.signal.aborted)return;
  const item=fresh?.item,owned=fresh?.target;
  if(String(fresh?.notification?.id||'').toLowerCase()!==context.notificationId.toLowerCase()||!fresh.available||!fresh.canActivate||owned?.page!=='incoming'||owned.entityKind!==context.active.kind||owned.entityId!==context.active.id||!item||item.kind!==context.item.kind||item.id!==context.item.id||item.incomingDecisionId!==context.item.incomingDecisionId||!incomingInterestAvailable(item)||item.compatible===false||incomingIsExpired(item)||incomingIsInactive(item)){notificationUnavailable();return;}
  context.item=item;incoming=incoming.map(previous=>previous.kind===item.kind&&previous.id===item.id?item:previous);if(incomingPage)incomingPage={...incomingPage,items:incoming};
  await decideIncoming(item.kind,item.id,context.emailAction==='accept',{expectedIncomingDecisionId:item.incomingDecisionId});
 }catch(error){if(current()&&!controller.signal.aborted){if(hosted&&error.status===401)await expireSession(error.message);else{const status=document.getElementById('notification-email-confirm-status');if(status)status.textContent=error.message||'A kérelem most nem válaszolható meg.';}}}
 finally{context.confirming=false;if(current())target.disabled=false;}
}
async function openNotification(id,{emailEntry=false,action=null,view=null}={}){
 if(emailEntry&&(!parseEmailNotificationRoute('#notifications?notification='+id)?.notificationId||typeof model?.getNotificationContext!=='function'))return;
 const item=notificationPage?.items?.find(item=>item.id===id);if((!item&&!emailEntry)||notificationOpens.has(id)||!ensureWorkspaceSession())return;
 const origin={model,session:onboardingSessionKey(),userId:state?.user?.id,route:routeLocation.hash,modal:document.querySelector('.modal'),viewVersion:notificationViewVersion,popup:notificationPopup};
 const current=()=>model===origin.model&&onboardingSessionKey()===origin.session&&state?.user?.id===origin.userId;
 const sameView=()=>current()&&notificationViewVersion===origin.viewVersion&&(origin.popup?notificationPopup===origin.popup:page==='notifications')&&routeLocation.hash===origin.route&&document.querySelector('.modal')===origin.modal;
 const controller=typeof globalThis.AbortController==='function'?new AbortController():null,flight={controller,stage:'reading'};notificationOpens.set(id,flight);refreshNotificationUI();
 try{
  const context=typeof origin.model.getNotificationContext==='function'?await origin.model.getNotificationContext(id,controller?{signal:controller.signal}:{}):{notification:item,available:!!notificationTarget(item),target:notificationTarget(item),canActivate:false,item:null};
  if(!sameView()||controller?.signal.aborted)return;
  if(emailEntry&&String(context?.notification?.id||'').toLowerCase()!==id.toLowerCase()){notificationUnavailable();return;}
  flight.stage='writing';
  await run(async release=>{
   const receipt=await origin.model.markNotificationRead(id);if(!current()){release();return;}applyNotificationReceipt(receipt);
   if(!sameView()){release();return;}
   const target=context?.target;
   if(!context?.available||!target||target.page==='messages'&&!context.canActivate||action&&target.page!=='incoming'||view==='messages'&&(target.page!=='messages'||!target.matchId)){if(release()&&sameView())notificationUnavailable();return;}
   if(target.page!=='photos'&&context.canActivate&&['property','search'].includes(target.entityKind)&&target.entityId){
    await activateProfile(target.entityKind,target.entityId,{owner:origin.model,session:origin.session});if(!current()){release();return;}markDiscoveryStale();
   }
   if(!sameView()){if(release())await render({reuse:true,preserve:true});return;}
   if(!release())return;
   if(!sameView()){await render({reuse:true,preserve:true});return;}
   flight.stage='navigating';
   if(target.page==='incoming'){
    if(!context.item||!['property','search'].includes(target.entityKind)||!target.entityId){notificationUnavailable();return;}
    tab='recommended';
    if(await changePage('incoming')===false||!current())return;
    if(!sameActive(state.active,{kind:target.entityKind,id:target.entityId})){notificationUnavailable();return;}
    notificationIncomingContext={notificationId:id,item:context.item,model:origin.model,session:origin.session,userId:origin.userId,route:routeLocation.hash,active:{kind:target.entityKind,id:target.entityId}};
    if(action)openEmailNotificationDecision(notificationIncomingContext,action);else openNotificationIncomingDetails(notificationIncomingContext);
   }else if(target.page==='messages'){
    if(['property','search'].includes(target.entityKind)&&target.entityId)adoptAcknowledgedActiveProfile(target.entityKind,target.entityId);
    if(await (target.matchId?openConversation(target.matchId):openMessagesList())===false||!current())return;
    if(target.matchId&&!matches.some(match=>match.id===target.matchId))notificationUnavailable();
   }else if(target.page==='insights'){
    if(['property','search'].includes(target.entityKind)&&target.entityId)adoptAcknowledgedActiveProfile(target.entityKind,target.entityId);
    if(!sameActive(state.active,{kind:target.entityKind,id:target.entityId})){notificationUnavailable();return;}
    if(await changePage('insights')===false||!current())return;
    if(!sameActive(state.active,{kind:target.entityKind,id:target.entityId}))notificationUnavailable();
   }else if(target.page==='discover'){
    if(['property','search'].includes(target.entityKind)&&target.entityId)adoptAcknowledgedActiveProfile(target.entityKind,target.entityId);
    if(!sameActive(state.active,{kind:target.entityKind,id:target.entityId})){notificationUnavailable();return;}
    resetRecommendations();tab='recommended';await changePage('discover');
   }else if(target.page==='photos'){await startOwnedEditor('property',target.entityId,{step:5});}
   else if(target.page==='credits'){await changePage('credits');}
   else notificationUnavailable();
  });
 }catch(error){if(current()&&sameView()&&error.code!=='API_READ_CANCELLED'){if(hosted&&error.status===401)await expireSession(error.message);else if(emailEntry)notificationUnavailable();else toast(error.message||'Az értesítés most nem nyitható meg.',true);}}
 finally{if(notificationOpens.get(id)===flight)notificationOpens.delete(id);if(current())refreshNotificationUI();}
}
function closeNotificationsPopup({restoreFocus=true}={}){
 const popup=notificationPopup;if(!popup)return;
 notificationPopup=null;popup.controller?.abort();popup.paginationController?.abort();if(paginationFlights.get('notifications')?.popup===popup)paginationFlights.delete('notifications');notificationViewVersion++;cancelNotificationOpens();
 const root=document.getElementById('notification-popup-root');if(root===popup.root)root.innerHTML='';
 document.getElementById('notifications-top-button')?.setAttribute('aria-expanded','false');
 if(restoreFocus&&popup.trigger&&document.contains?.(popup.trigger))popup.trigger.focus?.({preventScroll:true});
 Promise.resolve().then(()=>{flushDeferredFeedback();flushRecommendationPaint();if(workspaceNeedsRefresh&&!document.querySelector('.modal'))scheduleWorkspaceRefresh();else if(!document.querySelector('.modal'))markRenderedMatchesSeen();});
}
function notificationPopupCurrent(popup){return notificationPopup===popup&&popup.model===model&&popup.session===onboardingSessionKey()&&popup.userId===state?.user?.id&&popup.route===routeLocation.hash&&document.getElementById('notification-popup-root')===popup.root;}
function positionNotificationPopup(){
 const popup=notificationPopup,button=document.getElementById('notifications-top-button');
 if(!popup||!notificationPopupCurrent(popup)||!button?.getBoundingClientRect)return;
 const anchor=button.getBoundingClientRect(),width=document.documentElement?.clientWidth||window.innerWidth,height=window.innerHeight,gap=12;
 if(!width||!height)return;
 const top=Math.max(gap,Math.min(anchor.bottom+8,height-120)),right=Math.max(gap,Math.min(width-anchor.right,width-Math.min(720,width-2*gap)-gap));
 popup.root.style.setProperty('--notification-popup-top',top+'px');popup.root.style.setProperty('--notification-popup-right',right+'px');
}
function dismissNotificationsPopup(target){
 if(notificationPopup&&!target.closest?.('#notification-popup-panel,#notifications-top-button'))closeNotificationsPopup({restoreFocus:false});
}
function drawNotificationPopup(popup,{error=''}={}){
 if(!notificationPopupCurrent(popup))return;
 const focused=document.activeElement,restoreFocus=popup.root.contains?.(focused),focusedId=focused?.id;
 popup.root.innerHTML=`<div class="notification-popup-backdrop" id="notification-popup-backdrop"><section class="notification-popup-panel" id="notification-popup-panel" role="dialog" aria-label="Értesítések" tabindex="-1">${popup.loading?'<p class="notification-popup-status" role="status">Betöltjük az értesítéseket…</p>':error?`<div class="notice notification-popup-error" role="alert"><p>${esc(error)}</p><button class="btn btn-outline" type="button" data-action="notifications-popup-retry">Újrapróbálom</button></div>`:`<section id="notification-popup-list" class="notifications-list" aria-label="Értesítések">${notificationListContents({summary:false})}</section>`}</section></div>`;
 document.getElementById('notification-popup-backdrop')?.addEventListener('click',event=>{if(event.target.id==='notification-popup-backdrop')closeNotificationsPopup();});
 positionNotificationPopup();if(restoreFocus)(document.getElementById(focusedId)||document.getElementById('notification-popup-panel'))?.focus();
}
async function loadNotificationPopup(popup){
 if(!notificationPopupCurrent(popup))return;
 popup.controller?.abort();const controller=typeof AbortController==='function'?new AbortController():null;popup.controller=controller;popup.loading=true;drawNotificationPopup(popup);
 try{
  const result=await popup.model.notifications(controller?{signal:controller.signal}:{});
  if(!notificationPopupCurrent(popup)||popup.controller!==controller||controller?.signal.aborted)return;
  if(result?.unreadCount!=null)state={...state,unreadNotificationCount:Math.max(0,Number(result.unreadCount)||0)};
  if(result?.newCount!=null)state={...state,...mergeNotificationBadge(state,result.newCount,result.visitedAt)};
  notificationPage=mergeNotificationReads(result);popup.loading=false;drawNotificationPopup(popup);refreshNotificationUI({list:false});
  popup.visit={model:popup.model,session:popup.session,recorded:false,popup};recordNotificationMenuVisit(result,popup.visit);
 }catch(error){
  if(!notificationPopupCurrent(popup)||popup.controller!==controller||controller?.signal.aborted||error.code==='API_READ_CANCELLED')return;
  popup.loading=false;if(hosted&&error.status===401)await expireSession(error.message);else drawNotificationPopup(popup,{error:error.message||'Az értesítések most nem tölthetők be.'});
 }
}
async function openNotificationsPopup(){
 if(notificationPopup){closeNotificationsPopup();return;}
 if(busy||feedbackPrompt||document.querySelector('.modal')||!ensureWorkspaceSession()||!state?.user?.id)return;
 const root=document.getElementById('notification-popup-root');if(!root)return;
 cancelWorkspaceRead();notificationViewVersion++;cancelNotificationOpens();
 const popup={model,session:onboardingSessionKey(),userId:state.user.id,route:routeLocation.hash,root,trigger:document.activeElement,loading:true};notificationPopup=popup;
 document.getElementById('notifications-top-button')?.setAttribute('aria-expanded','true');drawNotificationPopup(popup);document.getElementById('notification-popup-panel')?.focus();
 await loadNotificationPopup(popup);
}
async function loadMoreNotifications(){
 const popup=notificationPopup;
 if((popup?!notificationPopupCurrent(popup)||popup.loading:page!=='notifications')||!notificationPage?.hasMore||paginationFlights.has('notifications'))return;
 const controller=popup&&typeof AbortController==='function'?new AbortController():null,flight={popup,controller};if(popup)popup.paginationController=controller;paginationFlights.set('notifications',flight);
 try{await run(async currentSession=>{const current=notificationPage,userId=state.user.id,next=await model.notifications({offset:current.offset+current.limit,limit:current.limit,...(controller?{signal:controller.signal}:{})});if(!currentSession()||(popup?!notificationPopupCurrent(popup):page!=='notifications'||notificationPopup)||state?.user?.id!==userId||notificationPage!==current)return;const known=new Set(current.items.map(item=>item.id));notificationPage=mergeNotificationReads({...next,items:[...current.items,...next.items.filter(item=>!known.has(item.id))]});if(popup)refreshNotificationUI();else drawWorkspace();},{readOnly:true});}finally{if(paginationFlights.get('notifications')===flight)paginationFlights.delete('notifications');}
}

function adoptOwnedEntityReceipt(kind,saved,scope,requestedId){
 if(!currentWorkspaceWrite(scope)||scope.userSnapshot!==state.user||!['property','search'].includes(kind)||!saved||typeof saved.id!=='string'||!saved.id||saved.ownerId!==scope.userId||saved.archived||requestedId&&saved.id!==requestedId)return false;
 const field=kind==='property'?'properties':'searches',rows=state[field]||[],index=rows.findIndex(item=>item.id===saved.id);
 state={...state,[field]:index<0?[saved,...rows]:rows.map((item,position)=>position===index?saved:item)};
 if(Array.isArray(state.profileActivity)&&!state.profileActivity.some(item=>item.kind===kind&&item.id===saved.id))state.profileActivity=[...state.profileActivity,{kind,id:saved.id,pendingIncomingLikeCount:0,unreadMessageCount:0,unseenMatchCount:0}];
 return true;
}
function captureWorkspaceWrite(){return {model,session:onboardingSessionKey(),userId:state?.user?.id,active:state?.active?{...state.active}:null,userSnapshot:state?.user,credits:state?.credits,route:routeLocation.hash,page,version:renderVersion,notificationReads:notificationReadVersion,notificationVisits:notificationVisitEpoch};}
function currentWorkspaceWrite(scope){return !!scope&&scope.model===model&&scope.session===onboardingSessionKey()&&scope.userId===state?.user?.id&&workspaceCacheCurrent();}
function retireWorkspaceWriteRead(){
 if(!workspaceRead)return false;
 const needed=workspaceNeedsRefresh;cancelWorkspaceRead();workspaceNeedsRefresh=needed;workspaceLoading=false;workspaceError='';updateWorkspaceStatus();return true;
}
function paintWorkspaceWrite(scope,release,{redraw=true}={}){
 if(!currentWorkspaceWrite(scope))return false;
 updateWorkspaceActiveProfile();updateActiveProfileNav();refreshNotificationUI({list:false});
 const avatar=document.querySelector('.topbar-avatar');if(avatar)avatar.textContent=state.user.avatar||initials(state.user.name);
 const owner=document.querySelector('.profile-button strong');if(owner)owner.textContent=state.user.name;
 if(!redraw||!release.sameView()||isPublicListing()||isPublicLanding()||isMapView()||isMapSearch()||isOnboarding()||notificationPopup||document.querySelector('.modal')||validChatComposer()||hasWorkingWorkspaceForm())return false;
 drawWorkspace();return true;
}
function applyOwnProfileReceipt(receipt,scope){
 const user=receipt?.user||receipt;
 if(!currentWorkspaceWrite(scope)||scope.userSnapshot!==state.user||!user||String(user.id)!==scope.userId)return false;
 const names=normalizeUserNames(user,{strict:true}),name=[names.lastName,names.firstName].filter(Boolean).join(' ');
 state={...state,user:{...state.user,...names,name,email:typeof user.email==='string'?user.email:state.user.email,phone:typeof user.phone==='string'?user.phone:state.user.phone,avatar:user.avatar||initials(name)}};
 return true;
}
async function reconcileOwnProfileReceipt(scope){
 if(!currentWorkspaceWrite(scope))return false;
 const expected=state.user,current=()=>currentWorkspaceWrite(scope)&&state.user===expected;
 try{
  const summary=typeof scope.model.getProfileSummary==='function'?await scope.model.getProfileSummary():await scope.model.getState({includeLedger:false,includeDecisions:false});
  return current()&&applyOwnProfileReceipt(summary?.user||summary,{...scope,userSnapshot:expected});
 }catch(error){if(!current())return false;if(error.status===401)throw error;workspaceNeedsRefresh=true;return false;}
}
const creditReceiptNotifications=new Set();let creditReceiptScope='';
function applyCreditReceipt(receipt,scope){
 if(!currentWorkspaceWrite(scope)||!applyFinancialReceipt(receipt,scope))return false;
 const entry=receipt.entry;if(entry&&typeof entry.id==='string'&&Number.isFinite(Number(entry.amount))&&typeof entry.description==='string'&&Number.isFinite(Date.parse(entry.createdAt))&&state.ledgerLoaded!==false&&!state.ledger.some(item=>item.id===entry.id))state.ledger=[{...entry,amount:Number(entry.amount)},...state.ledger];
 const notification=receipt.notification,key=JSON.stringify([scope.session,scope.userId]);if(creditReceiptScope!==key){creditReceiptNotifications.clear();creditReceiptScope=key;}
 if(notification&&typeof notification.id==='string'&&notification.kind==='credit_added'&&Number.isFinite(Date.parse(notification.createdAt))&&!creditReceiptNotifications.has(notification.id)){
  creditReceiptNotifications.add(notification.id);while(creditReceiptNotifications.size>500)creditReceiptNotifications.delete(creditReceiptNotifications.values().next().value);
  const known=notificationPage?.items?.some(item=>item.id===notification.id),read=notification.readAt||notificationReadReceipts.get(notification.id),uncertain=scope.version!==renderVersion||scope.notificationReads!==notificationReadVersion||scope.notificationVisits!==notificationVisitEpoch;
  if(!known){
   if(notificationPage)notificationPage={...notificationPage,items:[{...notification,readAt:read||null},...notificationPage.items],...(Number.isFinite(notificationPage.total)?{total:notificationPage.total+1}:{})};
   if(!uncertain){if(!read)state.unreadNotificationCount=Math.max(0,Number(state.unreadNotificationCount)||0)+1;if(compareNotificationVisits(notification.createdAt,state.notificationLastVisitAt)>0)state.newNotificationCount=Math.max(0,Number(state.newNotificationCount)||0)+1;notificationReadVersion++;}
   else workspaceNeedsRefresh=true;
  }
 }
 return true;
}
let listingPauseConfirmationFlight=null;
function ownedListing(kind,id){return ['property','search'].includes(kind)?(kind==='property'?state?.properties:state?.searches)?.find(item=>item.id===id&&item.ownerId===state?.user?.id&&!item.archived):null;}
async function openListingPauseConfirmation(kind,id,{deleting=false}={}){
 if(busy||listingPauseConfirmationFlight||!ensureWorkspaceSession()||!ownedListing(kind,id))return;
 const scope=captureWorkspaceWrite(),originModal=document.querySelector('.modal'),flight={scope,route:routeLocation.hash,version:renderVersion};listingPauseConfirmationFlight=flight;
 const current=()=>listingPauseConfirmationFlight===flight&&currentWorkspaceWrite(scope)&&routeLocation.hash===flight.route&&renderVersion===flight.version&&document.querySelector('.modal')===originModal&&!!ownedListing(kind,id);
 try{
  const info=await scope.model.getListingPauseInfo(kind,id);if(!current())return;
  const count=Math.max(0,Number(info.pendingIncomingCount)||0);
  if(!deleting&&!count){listingPauseConfirmationFlight=null;await changeListingPaused(kind,id,true);return;}
  const warning=count?`<p class="listing-pause-warning" role="note">A hirdetésedre érkezett <strong>${num(count)}</strong> kapcsolatfelvételi kérelem el lesz utasítva.</p>`:'';
  openModal(deleting?`<h2>Törlöd ezt a profilt?</h2><p class="modal-description">A profil eltűnik a saját listádból és az ajánlásokból. A felületen nem állítható vissza. A korábbi párosítások és beszélgetések megmaradnak.</p>${warning}<div class="modal-actions listing-confirmation-actions"><button class="btn btn-outline" data-action="close">Mégse</button><button class="btn btn-orange" data-action="confirm-delete" data-kind="${kind}" data-id="${esc(id)}">Törlés</button></div>`:`<h2>Megerősítés</h2>${warning}<div class="modal-actions listing-confirmation-actions"><button class="btn btn-orange" data-action="confirm-listing-pause" data-kind="${kind}" data-id="${esc(id)}">Szüneteltetem a hirdetést</button><button class="btn btn-outline" data-action="close">Mégse</button></div>`);
 }catch(error){if(current()){if(hosted&&error.status===401)await expireSession(error.message);else toast(error.message||'A hirdetés állapotát most nem sikerült ellenőrizni.',true);}}
 finally{if(listingPauseConfirmationFlight===flight)listingPauseConfirmationFlight=null;}
}
async function changeListingPaused(kind,id,paused){
 if(busy||!ensureWorkspaceSession()||!ownedListing(kind,id))return;
 await run(async release=>{
  const scope=captureWorkspaceWrite(),receipt=await scope.model.setListingPaused(kind,id,paused);
  if(!release()||!currentWorkspaceWrite(scope))return;
  const field=kind==='property'?'properties':'searches';state={...state,[field]:state[field].map(item=>item.id===id?{...item,...receipt.entity,paused:receipt.paused}:item)};
  release.closeModal();if(sameActive(state.active,{kind,id}))markDiscoveryStale();
  if(await render({preserve:true})===false)return;
 });
}
async function deleteOwnedProfile(kind,id){
 await run(async release=>{
  const scope=captureWorkspaceWrite(),wasActive=sameActive(scope.active,{kind,id}),field=kind==='property'?'properties':'searches',owned=state[field]?.find(item=>item.id===id&&item.ownerId===scope.userId);
  await scope.model.deleteEntity(kind,id);if(!release()||!currentWorkspaceWrite(scope))return;
  const interrupted=retireWorkspaceWriteRead();release.closeModal();
  if(!wasActive&&owned&&scope.userSnapshot===state.user&&sameActive(scope.active,state.active)){
   state={...state,[field]:state[field].filter(item=>item.id!==id),...(Array.isArray(state.profileActivity)?{profileActivity:state.profileActivity.filter(item=>item.kind!==kind||item.id!==id)}:{})};
   if(interrupted&&!release.sameView()){if(await render({preserve:true})===false)return;}else paintWorkspaceWrite(scope,release);
  }else{markDiscoveryStale();if(await render({preserve:true})===false)return;}
  toast('A profilt töröltük.');
 });
}
async function topUpCredits(amount,{test=false}={}){
 await run(async release=>{const scope=captureWorkspaceWrite(),receipt=await scope.model.buyDemoCredits(amount);if(!release()||!currentWorkspaceWrite(scope))return;
  const interrupted=retireWorkspaceWriteRead(),accepted=applyCreditReceipt(receipt,scope);release.closeModal();
  if(!accepted||page==='credits'&&!receipt.entry||interrupted&&!release.sameView()){if(await render({preserve:true})===false)return;}else paintWorkspaceWrite(scope,release);
  toast(test?'A tesztkrediteket jóváírtuk. Fizetés nem történt.':'A demókrediteket jóváírtuk. Fizetés nem történt.');
 });
}
function settingsPage(){if(hosted)return `<div class="settings-grid"><form class="panel settings-panel" id="profile-form"><h3>Személyes adatok</h3><p class="account-type-info">Fióktípus: <strong>${normalizeAccountType(state.user.accountType)==='agent'?'Ingatlanközvetítő':'Magánszemély'}</strong></p><p>A keresztneved megjelenik a hirdetéseidnél.</p>${nameFields(state.user)}${privateField('email','E-mail-cím',state.user.email,'email','required')}${phoneField('phone',state.user.phone,{inlinePrivacy:true})}${registrationPrivacyNotice()}<button class="btn btn-dark" type="submit">Módosítások mentése</button></form><div id="email-settings-container">${ownerEmailSettingsMarkup()}</div><div class="panel settings-panel"><h3>A fiókod</h3><p>${esc(environmentLabel())}</p><button class="btn btn-outline" data-action="disconnect">Kijelentkezés</button><button class="btn btn-outline" style="margin-left:10px" data-action="help">Hogyan működik?</button></div></div>`;return `<div class="settings-grid"><form class="panel settings-panel" id="profile-form"><h3>Személyes adatok</h3><p class="account-type-info">Fióktípus: <strong>${normalizeAccountType(state.user.accountType)==='agent'?'Ingatlanközvetítő':'Magánszemély'}</strong></p>${nameFields(state.user)}${privateField('email','E-mail-cím',state.user.email,'email','required')}${phoneField('phone',state.user.phone,{inlinePrivacy:true})}${registrationPrivacyNotice()}<button class="btn btn-dark" type="submit">Módosítások mentése</button></form><div id="email-settings-container">${ownerEmailSettingsMarkup()}</div><div><form class="panel settings-panel" id="api-form"><h3>${model.mode==='api'?'Élő API-kapcsolat':'Kapcsolódás a saját szerverhez'}</h3><p>${model.mode==='api'?'Az alkalmazás a saját .NET API-dat és MySQL-adatbázisodat használja.':'.NET és MySQL szerverhez kapcsolódva valós fiókkal használhatod az alkalmazást. A demóadatok külön maradnak.'}</p>${model.mode==='api'?`<div class="notice">${icon('shield')}${esc(model.baseUrl)}</div><button class="btn btn-outline" type="button" data-action="disconnect">Kijelentkezés</button>`:`${field('baseUrl','API címe',location.origin||'http://localhost:8080','url','required placeholder="https://api.sajatdomain.hu"')}${privateField('email','E-mail-cím','','email','required autocomplete="username" placeholder="pl. pelda@example.com"','api-email')}${field('password','Jelszó','','password','required minlength="6" maxlength="128" placeholder="Legalább 6 karakter" autocomplete="current-password"')}<div class="checks"><label><input type="checkbox" name="register" id="register-toggle">Új fiók létrehozása</label></div><div class="hidden" id="register-name">${nameFields({}, {registration:true,disabled:true,api:true})}${phoneField('registerPhone','',{required:false,disabled:true,inlinePrivacy:true})}${registrationPrivacyNotice()}${accountTypeSelect('api-accountType')}</div><button class="btn btn-dark" type="submit">Kapcsolódás</button>`}</form><div class="panel settings-panel" style="margin-top:22px"><h3>Adatvédelem, alapból.</h3><p>Az ajánlásokban nem jelenik meg telefonszám vagy e-mail-cím. A kapcsolatfelvétel mindkét fél érdeklődéséhez kötött.</p><button class="btn btn-outline" data-action="help">Hogyan működik?</button>${model.mode==='api'?'':`<button class="btn btn-outline" style="margin-left:5px" data-action="reset">Demó visszaállítása</button>`}</div></div></div>`}
function bindLocal(){bindEmailSettings();document.getElementById('outgoing-sort')?.addEventListener('change',event=>changeOutgoingSort(event.currentTarget.value));mountActivityPaging();mountChatComposerViewport();bindOwnedProfileFilters(document.getElementById('app'));decorateRequiredFields();bindPhoneValidation(document.getElementById('f-phone'));bindPhoneValidation(document.getElementById('f-registerPhone'));for(const id of ['profile-form','chat-form','api-form','email-preferences-form']){const form=document.getElementById(id);if(form){const dirty=()=>{form.dataset.unsaved='true';workspaceDirtyVersion++;};form.addEventListener('input',dirty);form.addEventListener('change',dirty);}}const chatForm=document.getElementById('chat-form'),composer=chatForm?{model,session:onboardingSessionKey(),userId:state.user.id,active:{...state.active},matchId:chatId,route:routeLocation.hash,form:chatForm}:null;if(chatComposerContext?.form!==chatForm)cancelPostSendHistory(chatComposerContext);chatComposerContext=composer;chatForm?.addEventListener('submit',e=>{e.preventDefault();if(!validChatComposer(composer)||!ensureWorkspaceSession())return;const form=e.currentTarget;run(async release=>{if(!validChatComposer(composer))return;const dirtyAtSubmit=workspaceDirtyVersion,text=new FormData(form).get('message');const message=await composer.model.sendMessage(composer.matchId,text);if(!release()||!acceptSentMessage(composer,message)||!validChatComposer(composer))return;const edited=workspaceDirtyVersion!==dirtyAtSubmit;if(!edited){form.dataset.unsaved='';const input=form.querySelector('input');if(input){input.value='';if(document.activeElement===input)input.blur?.();}}updateRenderedChatHistory(composer);void refreshSentConversation(composer);});});document.getElementById('profile-form')?.addEventListener('submit',e=>{e.preventDefault();const form=e.currentTarget;run(async release=>{const dirtyAtSubmit=workspaceDirtyVersion,data=Object.fromEntries(new FormData(form)),scope={...captureWorkspaceWrite(),token:model?.token,baseUrl:model?.baseUrl},receipt=await scope.model.updateProfile(data),savedUser=receipt?.user||receipt;if(savedUser?.emailVerified===false&&savedUser.id===scope.userId&&scope.model.pendingUser?.id===scope.userId&&scope.model.token===scope.token&&scope.model.baseUrl===scope.baseUrl&&document.getElementById('profile-form')===form&&pendingEmailReceiptCurrent(scope.model,scope.route)){release(true);emailSettingsCache?.controller?.abort();emailSettingsCache=null;clearPrivateWorkspace();openEmailCodePage();return;}if(!release()||!currentWorkspaceWrite(scope))return;const interrupted=retireWorkspaceWriteRead();if(!applyOwnProfileReceipt(receipt,scope))await reconcileOwnProfileReceipt(scope);if(!release()||!currentWorkspaceWrite(scope))return;const edited=workspaceDirtyVersion!==dirtyAtSubmit;if(!edited&&document.getElementById('profile-form')===form)form.dataset.unsaved='';if(interrupted&&!release.sameView()){if(await render({preserve:true})===false)return;}else paintWorkspaceWrite(scope,release,{redraw:!edited});toast('A profiladataidat elmentettük.');});});document.getElementById('register-toggle')?.addEventListener('change',e=>{const selected=e.target.checked;document.getElementById('register-name').classList.toggle('hidden',!selected);for(const id of ['f-registerName','f-registerLastName','f-registerPhone']){const input=document.getElementById(id);input.disabled=!selected;input.required=selected&&id!=='f-registerLastName';if(!selected)input.setCustomValidity?.('');}decorateRequiredFields(document.getElementById('api-form'));});document.getElementById('api-form')?.addEventListener('submit',e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget));run(async release=>{model=await connectApi(data.baseUrl,data.email,data.password,data.register?{...normalizeUserNames({firstName:data.registerFirstName,lastName:data.registerLastName},{strict:true}),phone:normalizeHungarianPhone(data.registerPhone),accountType:data.accountType||'private'}:undefined);release(true);if(await render()===false)return;toast('Sikeresen kapcsolódtál a szerverhez.');});});}
function openModal(content,wide=false){closeNotificationsPopup({restoreFocus:false});notificationViewVersion++;cancelNotificationOpens();cancelWorkspaceRead();modalCleanup?.('replace');modalCleanup=null;document.getElementById('modal-root').innerHTML=`<div class="modal-backdrop" id="modal-backdrop"><section class="modal ${wide?'wide':''}" role="dialog" aria-modal="true" aria-label="Részletek"><button class="modal-close" data-action="close" aria-label="Bezárás">${icon('close')}</button>${content}</section></div>`;decorateRequiredFields();const dialog=document.querySelector('.modal');setTimeout(()=>{if(!dialog||document.querySelector('.modal')!==dialog||dialog.contains(document.activeElement))return;const picker=dialog.classList.contains('profile-picker-dialog')||dialog.classList.contains('listing-entry-dialog')||dialog.classList.contains('new-message-dialog'),heading=picker?dialog.querySelector('h2'):null;if(heading){heading.setAttribute('tabindex','-1');heading.focus({preventScroll:true});return;}const visible=element=>!element.disabled&&element.offsetParent!==null,target=document.getElementById('criteria-summary-heading')||[...dialog.querySelectorAll('input,select,textarea')].find(visible)||[...dialog.querySelectorAll('button:not(.modal-close),a')].find(visible);target?.focus();},30);document.getElementById('modal-backdrop').addEventListener('click',e=>{if(e.target.id==='modal-backdrop')closeModal(false,{restoreParent:true});});markRenderedMatchesSeen();}
function closeModal(force=false,{restoreParent=false}={}){if(feedbackPrompt&&!force)return;cancelMatchSeen();closeNotificationsPopup({restoreFocus:false});if(document.querySelector('.modal'))notificationViewVersion++;modalCleanup?.(restoreParent&&!force?'dismiss':'close');modalCleanup=null;document.getElementById('modal-root').innerHTML='';Promise.resolve().then(()=>{flushDeferredFeedback();flushRecommendationPaint();if(workspaceNeedsRefresh&&!document.querySelector('.modal'))scheduleWorkspaceRefresh();else if(!document.querySelector('.modal'))markRenderedMatchesSeen();});}
function openHelp(){openModal(`<div class="eyebrow">Jókor. Jó helyen. Egymásra.</div><h2>Az otthonkeresés most kölcsönös.</h2><p class="modal-description">Két oldal, egy jó találkozás.</p><div class="help-steps"><div class="help-step"><span>1</span><div><h3>Mondd el, mit kínálsz vagy keresel.</h3><p>Tetszőleges számú ingatlant és keresést hozhatsz létre. Válaszd ki, melyikkel szeretnél éppen felfedezni.</p></div></div><div class="help-step"><span>2</span><div><h3>Először a pontos egyezéseket mutatjuk.</h3><p>Ha ezek elfogynak, részleges találatokat is kérhetsz. A „Vegyük fel a kapcsolatot!” gombbal jelezheted az érdeklődésedet, az X elutasítást jelent. Amiről már döntöttél, azt ugyanahhoz a profilhoz nem ajánljuk újra.</p></div></div><div class="help-step"><span>3</span><div><h3>A figyelemnek értéke van.</h3><p>Magánszemélyként keresői oldalon ingyen kedvelhetsz. Ingatlanközvetítőként egy keresői kedvelés 1 kredit, egy eladói ingatlanajánlás pedig mindenkinek 2 kredit.</p></div></div><div class="help-step"><span>4</span><div><h3>Kölcsönös érdeklődés? Kezdődhet a beszélgetés.</h3><p>Csak a párosítás után láthatjátok egymás elérhetőségeit, és küldhettek üzenetet.</p></div></div></div><div class="modal-actions"><button class="btn btn-dark" data-action="close">Kezdődhet a felfedezés ${icon('arrow')}</button></div>`)}
function activationProfileBadgesMarkup(kind,id){
 const profile={kind,id},row=profileActivityRows().find(item=>sameActive(item,profile))||profile;
 const badges=[['messages','üzenet'],['incoming','kapcsolatfelvételi kérelem'],['matches','kölcsönös érdeklődés']].map(([category,label])=>{const badge=profileActivityBadge(row,state?.active,category);return badge.count?`<span class="${activityBadgeClasses(badge)}" data-profile-activity="${category}">${num(badge.count)} ${badge.isNew?'új ':''}${label}</span>`:'';}).join('');
 return `<span class="activation-profile-badges"${badges?'':' hidden'}>${badges}</span>`;
}
function openActivation(){
 const count=liveOwnedProfiles().length;
 openModal(`<section class="activation-profile-picker" data-owned-profile-scope><h2>Melyik történetet folytatod?</h2><div class="activation-profile-create"><button type="button" class="btn btn-outline" data-action="new" data-kind="search">${icon('plus')}Új keresés</button><button type="button" class="btn btn-outline" data-action="new" data-kind="property">${icon('plus')}Új ingatlan</button></div>${ownedProfileFilterMarkup(count,'activation-profile-filter',{sticky:true,label:'Keresés',placeholder:'hirdetés címe'})}${[['search',state.searches,'Kereséseid'],['property',state.properties,'Eladó ingatlanjaid']].map(([kind,items,label])=>`<section data-owned-profile-group><div class="eyebrow" style="margin-top:24px">${label}</div>${items.filter(x=>!x.archived).map(x=>`<button class="activate-option ${sameActive(state?.active,{kind,id:x.id})?'selected':''}" data-action="activate-one" data-activation-page="${esc(page)}" data-kind="${kind}" data-id="${esc(x.id)}" data-owned-profile-title="${esc(x.title||'')}"><span class="entity-icon">${workspaceProfileIconMarkup(x,kind)}</span><div class="activation-profile-content"><strong>${esc(x.title)}</strong>${agentBadge(x)}<p>${kind==='search'?`${rangeLabel(x.minPrice,x.maxPrice,'M Ft')} · ${rangeLabel(x.minArea,x.maxArea,'m²')}`:`${num(x.price)} M Ft · ${num(x.area)} m²`}</p>${activationProfileBadgesMarkup(kind,x.id)}</div>${icon(sameActive(state?.active,{kind,id:x.id})?'check':'chevron')}</button>`).join('')||'<p class="detail-copy">Még nem hoztál létre ilyen profilt.</p>'}</section>`).join('')}<p class="detail-copy owned-profile-no-results" data-owned-profile-no-results hidden>Nincs a címnek megfelelő profil.</p></section>`);document.querySelector('.modal')?.classList?.add('profile-picker-dialog');bindOwnedProfileFilters(document.querySelector('.modal'));
}
function newEntity(kind){if(kind){openEditor(kind);return}openModal(newEntityChooserMarkup());}
function newEntityChooserMarkup(){return `<h2>Mivel induljon a következő fejezet?</h2><p class="modal-description">Egy fiókból kereshetsz és kínálhatsz is.</p><div class="choose-type"><button data-action="new" data-kind="search">${icon('search')}<h3>Otthont keresek</h3><p>Írd le az elképzeléseidet, és fedezd fel a hozzád illő ingatlanokat.</p></button><button data-action="new" data-kind="property">${icon('home')}<h3>Ingatlant kínálok</h3><p>Mutasd meg az ingatlanodat azoknak, akik éppen ilyet keresnek.</p></button></div>`;}
function select(name,label,options,value,{placeholder='',required=false}={}){if(value&&!options.includes(value))options=[...options,value];return `<div class="field"><label for="f-${name}">${cleanFieldLabel(label)}${requiredMarker('f-'+name,required)}</label><select id="f-${name}" name="${name}" ${required?'required':''}>${placeholder?`<option value="" ${!value?'selected':''}>${esc(placeholder)}</option>`:''}${options.map(o=>`<option ${o===value?'selected':''}>${esc(o)}</option>`).join('')}</select></div>`}
function attributeSelect(name,label,options,value='',emptyLabel='Nincs megadva') {
 const entries=options.map(option=>typeof option==='object'?option:{value:option,label:option});
 if(hasAttribute(value)&&!entries.some(option=>String(option.value)===String(value)))entries.push({value,label:name==='floor'?(Number(value)>=9?'9 vagy afölötti':floorLabel(value)):`Meglévő érték: ${value}`,hidden:name==='floor'});
 return `<div class="field"><label for="f-${name}">${esc(label)}</label><select id="f-${name}" name="${name}"><option value="" ${!hasAttribute(value)?'selected':''}>${esc(emptyLabel)}</option>${entries.map(option=>`<option value="${esc(option.value)}" ${option.hidden?'hidden':''} ${String(option.value)===String(value)?'selected':''}>${esc(option.label)}</option>`).join('')}</select></div>`;
}
function attributeChecks(name,label,options,values=[],help='Többet is megjelölhetsz. Üresen hagyva nincs megkötés.') {
 const selected=new Set((Array.isArray(values)?values:[]).map(String));
 return `<fieldset id="${name}-group" class="attribute-group"><legend>${esc(label)}</legend><p id="help-${name}" class="attribute-help">${esc(help)}</p><div class="attribute-choices" aria-describedby="help-${name}">${options.map((option,index)=>{const entry=typeof option==='object'?option:{value:option,label:option};return `<label class="attribute-choice" for="f-${name}-${index}"><input type="checkbox" id="f-${name}-${index}" name="${name}" value="${esc(entry.value)}" ${selected.has(String(entry.value))?'checked':''}><span>${esc(entry.label)}</span></label>`;}).join('')}</div></fieldset>`;
}
const SELLER_FLOOR_LIMIT=8;
const sellerFloorOptions=[{value:-1,label:'Szuterén'},{value:0,label:'Földszint'},{value:0.5,label:'Magasföldszint'},...Array.from({length:SELLER_FLOOR_LIMIT},(_v,index)=>({value:index+1,label:`${index+1}. emelet`}))];
const nullableFormBoolean=value=>value===true||value==='true'?true:value===false||value==='false'?false:null;
function amenityStateMarkup(value){
 return value==='true'?`${icon('check')}Van`:value==='false'?`${icon('close')}Nincs`:'Nincs megadva';
}
function nullableAmenity(name,label,value){
 const selected=value===true||value==='true'?'true':value===false||value==='false'?'false':'';
 return `<fieldset id="${name}-group" class="attribute-group amenity-cycle-group"><legend id="${name}-legend" class="sr-only">${esc(label)}</legend><input id="f-${name}" name="${name}" type="hidden" value="${selected}"><button id="amenity-cycle-${name}" type="button" class="amenity-cycle-card" data-amenity-cycle="${name}" data-state="${selected||'unknown'}" aria-label="${esc(label)}: ${selected==='true'?'Van':selected==='false'?'Nincs':'Nincs megadva'}. Kattints a módosításhoz."><span class="attribute-card-illustration">${attributeCardIllustration(name,'true')}</span><strong class="amenity-card-caption">${esc(label)}</strong><span id="${name}-state" class="amenity-card-state" aria-live="polite">${amenityStateMarkup(selected)}</span></button></fieldset>`;
}
function searchAmenity(name,label,value){
 return `<label class="amenity-toggle-card" for="f-${name}"><input id="f-${name}" name="${name}" type="checkbox" ${value?'checked':''}><span class="attribute-card-illustration">${attributeCardIllustration(name,'true')}</span><strong class="amenity-card-caption">${esc(label)}</strong><span class="amenity-toggle-check" aria-hidden="true">${icon('check')}</span></label>`;
}
function searchBudgetFields(item){
 const hidden=typeof item.hideMaxPrice==='boolean'?item.hideMaxPrice:hasAttribute(item.publicMaxPrice);
 return `<div class="form-row search-budget-row search-bounds-row">${field('minPrice','Minimum (millió Ft)',item.minPrice??'','number','min="0" step="any" placeholder="Nincs minimum"')}<div class="search-budget-maxima"><div class="field budget-field budget-maximum"><div class="budget-label-row"><label for="f-maxPrice">Maximum <span class="budget-label-tail">(millió Ft)${requiredMarker('f-maxPrice',true)}</span><span id="maxPrice-lock" class="private-field-lock" ${hidden?'':'hidden'} title="Rejtett maximum ár">${icon('lock')}<span class="sr-only">Rejtett maximum ár</span></span></label><span class="budget-hide-control"><label class="budget-hide-choice" for="f-hideMaxPrice"><input id="f-hideMaxPrice" name="hideMaxPrice" type="checkbox" ${hidden?'checked':''}>Elrejtés</label><button id="max-price-hide-info" type="button" class="budget-info-button" aria-label="Mit jelent a maximum ár elrejtése?" aria-haspopup="dialog" aria-controls="hidden-budget-help" aria-expanded="false">?</button></span></div><input id="f-maxPrice" name="maxPrice" type="number" value="${esc(item.maxPrice??'')}" required min="0.1" step="any"></div><div id="public-max-price-field" class="field budget-field budget-public" ${hidden?'':'hidden'}><label for="f-publicMaxPrice">Megjelenített maximum <span class="budget-label-tail">(millió Ft)${requiredMarker('f-publicMaxPrice',hidden)}<button id="public-max-price-info" type="button" class="budget-info-button" aria-label="Mire jó a megjelenített maximum ár?" aria-haspopup="dialog" aria-controls="public-budget-help" aria-expanded="false">?</button></span></label><input id="f-publicMaxPrice" name="publicMaxPrice" type="number" value="${esc(item.publicMaxPrice??'')}" min="0.1" step="any" ${hidden?'required':'disabled'}></div></div></div><dialog id="public-budget-help" class="budget-help-dialog" aria-labelledby="public-budget-help-title" aria-describedby="public-budget-help-copy"><button id="public-budget-help-close" type="button" class="modal-close" aria-label="Bezárás">${icon('close')}</button><h2 id="public-budget-help-title">Mire jó a megjelenített maximum ár?</h2><p id="public-budget-help-copy" class="detail-copy">Ha megadsz egy megjelenített maximum árat, akkor a valódi maximumot csak te láthatod - mindenki más a megjelenített maximum áradat fogja látni. Így meg tudod őrizni az alkupozíciódat, amikor egy ingatlan áráról alkudozol az eladóval.</p><div class="modal-actions"><button id="public-budget-help-understood" type="button" class="btn btn-dark">Értem</button></div></dialog><dialog id="hidden-budget-help" class="budget-help-dialog" aria-labelledby="hidden-budget-help-title" aria-describedby="hidden-budget-help-copy"><button id="hidden-budget-help-close" type="button" class="modal-close" aria-label="Bezárás">${icon('close')}</button><h2 id="hidden-budget-help-title">Maximum ár elrejtése</h2><p id="hidden-budget-help-copy" class="detail-copy">Az elrejtést bepipálva mások nem láthatják a maximum áradat, csak te.</p><div class="modal-actions"><button id="hidden-budget-help-understood" type="button" class="btn btn-dark">Értem</button></div></dialog>`;
}
function bindSearchBudgetHelp(form){
 for(const [dialogId,buttonId] of [['public-budget-help','public-max-price-info'],['hidden-budget-help','max-price-hide-info']]){
  const help=form.querySelector('#'+dialogId),info=form.querySelector('#'+buttonId);
  const closed=()=>{info.setAttribute('aria-expanded','false');info.focus();};
  const closeHelp=()=>{if(typeof help.close==='function')help.close();else{help.removeAttribute('open');closed();}};
  info.addEventListener('click',event=>{event.preventDefault();if(typeof help.showModal==='function')help.showModal();else help.setAttribute('open','');info.setAttribute('aria-expanded','true');});
  help.addEventListener('close',closed);
  help.addEventListener('keydown',event=>{event.stopPropagation();if(event.key==='Escape'){event.preventDefault();closeHelp();}});
  for(const suffix of ['close','understood'])form.querySelector('#'+dialogId+'-'+suffix).addEventListener('click',closeHelp);
  help.addEventListener('click',event=>{if(event.target!==help)return;const box=help.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)closeHelp();});
 }
}
function numberedBuildingChoice(name,label,value,{upperRange=false}={}){
 const floor=name==='floor',options=floor?sellerFloorOptions:Array.from({length:SELLER_FLOOR_LIMIT+1},(_v,index)=>({value:index,label:index===0?'Földszintes':`${index} emeletes`}));
 const other=!upperRange&&hasAttribute(value)&&Number(value)>SELLER_FLOOR_LIMIT,selected=upperRange?'legacy-upper':other?'other':value;
 const entries=[...options,{value:'other',label:'Egyéb'}],legacy=upperRange?{value:'legacy-upper',label:'9 vagy afölötti (korábbi adat)'}:hasAttribute(value)&&!other&&!options.some(option=>String(option.value)===String(value))?{value,label:`${floorLabel(value)} (korábbi adat)`}:null;
 const row=(option,index,legacy=false)=>`<button type="button" id="attribute-${name}-${index}" class="${legacy?'building-legacy-choice':'building-floor-row'}" data-building-number="${name}" data-building-number-value="${option.value}" data-attribute-name="${name}" data-attribute-value="${option.value}" aria-pressed="${String(selected)===String(option.value)}" data-filled="${!legacy&&(floor?String(selected)===String(option.value):other||hasAttribute(value)&&Number(value)>=Number(option.value))}">${legacy?'':`<span class="building-floor-windows" aria-hidden="true"><i></i><i></i><i></i><i></i></span>`}<span class="building-floor-caption">${esc(option.label)}</span><span class="building-floor-check" aria-hidden="true">${icon('check')}</span></button>`;
 const ground=`<div class="building-ground-level" aria-hidden="true"><span class="building-ground-line"></span><i class="building-ground-tree tree-left"></i><i class="building-ground-tree tree-right"></i><i class="building-ground-tree tree-far-right"></i></div>`;
 return `<fieldset id="${name}-group" class="attribute-group numbered-building-group" data-numbered-building="${name}" aria-describedby="${name}-validation-error"><legend>${esc(label)}${requiredMarker('f-'+name,true)}</legend><p id="${name}-validation-error" class="location-error editor-field-error" role="alert" tabindex="-1" hidden></p><input id="f-${name}" name="${name}" type="hidden" value="${esc(value??'')}"><div class="building-selector ${floor?'building-selector-floor':'building-selector-height'}"><div class="building-selector-roof" aria-hidden="true"><svg viewBox="0 0 260 32" preserveAspectRatio="none"><path class="building-roof-chimney" d="M190 19V3h18v21"/><path class="building-roof-shape" d="M2 31 130 2 258 31Z"/></svg></div><div class="building-stack">${entries.map((option,index)=>(Number(option.value)===0?ground:'')+row(option,index)).join('')}</div>${floor?'':'<div class="building-basement-space" aria-hidden="true"></div>'}<div class="building-selector-foundation" aria-hidden="true"></div></div>${legacy?row(legacy,entries.length,true):''}<div class="field building-other-field" id="${name}-other-field" ${other?'':'hidden'}><label for="f-${name}Other">${floor?'Pontos emelet':'Emeletek száma'}</label><input id="f-${name}Other" type="number" min="${SELLER_FLOOR_LIMIT+1}" max="200" step="1" inputmode="numeric" value="${other?esc(value):''}" ${other?'':'disabled'}></div></fieldset>`;
}
const CONSTRUCTION_YEAR_EARLY_STEPS=10;
const constructionYearSliderIndex=year=>year==null?0:year===CONSTRUCTION_YEAR_MIN?Math.ceil(CONSTRUCTION_YEAR_EARLY_STEPS/2):year-CONSTRUCTION_YEAR_MIN+CONSTRUCTION_YEAR_EARLY_STEPS;
const constructionYearSliderValue=index=>index===0?null:index<=CONSTRUCTION_YEAR_EARLY_STEPS?CONSTRUCTION_YEAR_MIN:CONSTRUCTION_YEAR_MIN+index-CONSTRUCTION_YEAR_EARLY_STEPS;
function constructionYearSlider(item){
 const yearFields=normalizeConstructionYear(item),year=yearFields.constructionYear,now=constructionYearNow(),index=constructionYearSliderIndex(year),maximum=now-CONSTRUCTION_YEAR_MIN+CONSTRUCTION_YEAR_EARLY_STEPS,label=constructionYearLabel(yearFields),ticks=[];
 for(let tick=CONSTRUCTION_YEAR_MIN;tick<=now;tick+=10)ticks.push(tick);if(ticks.at(-1)!==now)ticks.push(now);
 const tickIndex=year=>year-CONSTRUCTION_YEAR_MIN+CONSTRUCTION_YEAR_EARLY_STEPS;
 return `<fieldset id="constructionYear-group" class="attribute-group construction-year-group"><legend>Építés éve</legend><input id="f-constructionYear" name="constructionYear" type="hidden" value="${year??''}"><output id="constructionYear-value" class="construction-year-current" for="f-constructionYear-slider">${esc(label)}</output><input id="f-constructionYear-slider" class="construction-year-slider" type="range" min="0" max="${maximum}" step="1" value="${index}" aria-label="Építés éve" aria-valuetext="${esc(label)}"><div class="construction-year-scale" aria-hidden="true"><small class="construction-year-unknown">Nincs megadva</small>${ticks.map(tick=>`<span class="${tick===now?'is-current-year':''}" data-year="${tick}" data-index="${tickIndex(tick)}" style="left:${tickIndex(tick)/maximum*100}%"${tick===CONSTRUCTION_YEAR_MIN?' title="1950 vagy az előtti"':''}>${tick}</span>`).join('')}</div><label id="constructionYear-exact-field" class="construction-year-exact" for="f-constructionYearExact" ${year>CONSTRUCTION_YEAR_MIN?'':'hidden'}><input id="f-constructionYearExact" name="constructionYearExact" type="checkbox" ${yearFields.constructionYearExact?'checked':''} ${year>CONSTRUCTION_YEAR_MIN?'':'disabled'}>Pontos évszámot adtam meg</label></fieldset>`;
}
function searchFloorBuilding(item){
 const selected=new Set((item.floors||[]).map(Number)),ground=`<div class="building-ground-level" aria-hidden="true"><span class="building-ground-line"></span><i class="building-ground-tree tree-left"></i><i class="building-ground-tree tree-right"></i><i class="building-ground-tree tree-far-right"></i></div>`;
 const row=(option,index)=>`<label class="building-floor-row" for="f-floors-${index}" data-search-floor-row="${option.value}"><input id="f-floors-${index}" name="floors" type="checkbox" value="${option.value}" ${selected.has(Number(option.value))?'checked':''}><span class="building-floor-windows" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="building-floor-caption">${esc(option.label)}</span><span class="building-floor-check" aria-hidden="true">${icon('check')}</span></label>`;
 return `<fieldset id="floors-group" class="attribute-group search-floor-group"><legend>Mely emelet(ek)en laknál szívesen?</legend><div class="search-floor-layout"><div class="building-selector building-selector-floor search-building-selector"><div class="building-selector-roof" aria-hidden="true"><svg viewBox="0 0 260 32" preserveAspectRatio="none"><path class="building-roof-chimney" d="M190 19V3h18v21"/><path class="building-roof-shape" d="M2 31 130 2 258 31Z"/></svg></div><div class="building-stack">${FLOOR_OPTIONS.map((option,index)=>(Number(option.value)===0?ground:'')+row(option,index)).join('')}</div><div class="building-selector-foundation" aria-hidden="true"></div></div><div class="checks floor-preferences search-floor-preferences"><label><input id="f-atticOnly" type="checkbox" ${item.atticPreference==='only'?'checked':''}>Tetőtér</label><input id="f-atticPreference" name="atticPreference" type="hidden" value="${esc(item.atticPreference||'')}"><label><input id="f-higherFloorWithElevator" name="higherFloorWithElevator" type="checkbox" ${item.higherFloorWithElevator?'checked':''}>Ha van lift, akkor magasabb emelet is lehet</label><label><input id="f-excludeTopFloor" name="excludeTopFloor" type="checkbox" ${item.excludeTopFloor?'checked':''}>Kivéve zárószint</label><label><input id="f-excludeGroundFloorAndBelow" name="excludeGroundFloorAndBelow" type="checkbox" ${item.excludeGroundFloorAndBelow?'checked':''}>Kivéve földszint vagy az alatt</label><label><input id="f-atticExclude" type="checkbox" ${item.atticPreference==='exclude'?'checked':''}>Kivéve tetőtér</label><label><input id="f-elevator" name="elevator" type="checkbox" ${item.elevator?'checked':''}>Lift szükséges</label></div></div></fieldset>`;
}
function energySlider(name,label,item,property=false){
 const value=item[name]||'',scheme=property?item.energyRatingScheme||'':'2023',index=energySliderIndex(value,scheme),choice=ENERGY_SLIDER_OPTIONS[index],legacy=property&&value&&scheme!=='2023';
 const gradient=ENERGY_SLIDER_OPTIONS.map((entry,i)=>`${i===0?'transparent':entry.color} ${i/13*100}%,${i===0?'transparent':entry.color} ${(i+1)/13*100}%`).join(',');
 return `<fieldset id="${name}-group" class="attribute-group energy-rating-group"><legend>${esc(label)}</legend><input id="f-${name}" type="hidden" name="${name}" value="${esc(value)}">${property?`<input id="f-energyRatingScheme" name="energyRatingScheme" type="hidden" value="${esc(scheme)}">`:''}<div class="energy-rating-current"><span id="${name}-color" class="energy-rating-color" style="background:${choice.background}"></span><output id="${name}-value" for="f-${name}-slider">${esc(choice.label)}</output></div><input id="f-${name}-slider" class="energy-rating-slider" type="range" min="0" max="12" step="1" value="${index}" aria-label="${esc(label)}" aria-valuetext="${esc(choice.label)}" style="--energy-track:linear-gradient(to right,${gradient}),${ENERGY_EMPTY_BACKGROUND};--energy-thumb:${choice.background}"><div class="energy-rating-scale" aria-hidden="true">${ENERGY_SLIDER_OPTIONS.map((entry,i)=>`<span class="${i===0?'energy-scale-empty':''}" title="${esc(entry.label)}">${i===0?'–':esc(entry.label)}</span>`).join('')}</div>${legacy?`<p id="${name}-legacy" class="attribute-help">Korábban megadott érték: <strong>${esc(value)}</strong>. A csúszkával megadhatod az aktuális tanúsítvány besorolását. <button type="button" id="f-${name}-clear-legacy" class="legacy-energy-clear">Korábbi érték törlése</button></p>`:''}</fieldset>`;
}
function attributeIllustratedChoices(name,label,options,value,{multiple=false,kind=name,help='',required=false,includeLegacy=true}={}){
 const selected=new Set((multiple?(Array.isArray(value)?value:[]):hasAttribute(value)?[value]:[]).map(String));
 const entries=options.map(option=>typeof option==='object'?option:{value:option,label:option});
 if(includeLegacy)for(const old of selected)if(!entries.some(entry=>String(entry.value)===old))entries.push({value:old,label:`Meglévő érték: ${old}`});
 const helpText=help||(multiple?'Többet is megjelölhetsz. Üresen hagyva nincs megkötés.':'');
 return `<fieldset id="${name}-group" class="attribute-group illustrated-attribute-group" ${required?`aria-required="true" aria-describedby="${name}-validation-error"`:''} data-attribute-kind="${esc(kind)}"><legend>${esc(label)}${requiredMarker('f-'+name,required)}</legend>${required?`<p id="${name}-validation-error" class="location-error editor-field-error" role="alert" tabindex="-1" hidden></p>`:''}${helpText?`<p id="help-${name}" class="attribute-help">${esc(helpText)}</p>`:''}${multiple?'':`<input id="f-${name}" type="hidden" name="${name}" value="${esc(value??'')}">`}<div class="attribute-image-choices">${entries.map((entry,index)=>{
  const selectedValue=selected.has(String(entry.value)),contents=`${entry.code?`<span class="attribute-card-code" aria-label="Övezeti kód: ${esc(entry.code)}">${esc(entry.code)}</span>`:''}<span class="attribute-card-illustration">${attributeCardIllustration(kind,entry.value)}</span><span class="attribute-card-caption">${esc(entry.label)}</span>`;
  const choice=multiple?`<label class="attribute-image-card" for="f-${name}-${index}"><input type="checkbox" id="f-${name}-${index}" name="${name}" value="${esc(entry.value)}" ${selectedValue?'checked':''}>${contents}</label>`:`<button id="attribute-${name}-${index}" type="button" class="attribute-image-card" data-attribute-name="${name}" data-attribute-value="${esc(entry.value)}" aria-pressed="${selectedValue}">${contents}<span class="attribute-card-check" aria-hidden="true">${icon('check')}</span></button>`;
  const info=kind==='building'?`<button type="button" id="building-help-${multiple?'search':'property'}-${index}" class="building-help-toggle" data-building-help-value="${esc(entry.value)}" aria-label="${esc(entry.label)}: ismertető" aria-controls="building-help-panel" aria-expanded="false">${icon('info')}</button>`:'';
  return `<div class="attribute-card-item">${choice}${info}</div>`;
 }).join('')}</div></fieldset>`;
}
const landUtilityFields=[['landElectricity','Villany'],['landWater','Víz'],['landGas','Gáz'],['landSewer','Csatorna']];
function commercialTypeEditor(item,property){return attributeIllustratedChoices(property?'commercialType':'commercialTypes',property?'Milyen típusú az üzlethelyiség?':'Milyen típusú üzlethelyiséget keresel?',COMMERCIAL_TYPE_OPTIONS,property?item.commercialType:item.commercialTypes,{multiple:!property,kind:'commercialType',includeLegacy:false});}
function landTypeEditor(item,property){return attributeIllustratedChoices(property?'landType':'landTypes',property?'Milyen típusú a telek?':'Milyen típusú telket keresel?',LAND_TYPE_OPTIONS,property?item.landType:item.landTypes,{multiple:!property,kind:'landType',includeLegacy:false});}
function landAttributesEditor(item,property){
 const name=property?'maxBuildability':'minBuildability',value=item[name],given=value!==null&&value!==undefined&&value!=='';
 const emptyLabel=property?'Nincs megadva':'Mindegy',label=property?'Maximális beépíthetőség':'Minimum beépíthetőség',caption=given?`${num(Number(value))}%`:emptyLabel;
 const ticks=[-1,0,25,50,75,100].map(index=>`<span class="land-buildability-tick${index===-1?' is-unknown':index===100?' is-end':''}" data-index="${index}" style="left:${(index+1)/101*100}%"><small>${index===-1?emptyLabel:index+'%'}</small></span>`).join('');
 return attributeIllustratedChoices(property?'landPosition':'landPositions','Telek fekvése',LAND_POSITION_OPTIONS,property?item.landPosition:item.landPositions,{multiple:!property,kind:'landPosition',includeLegacy:false})
  +attributeIllustratedChoices(property?'landZone':'landZones','Építési övezet',LAND_ZONE_OPTIONS.map(option=>({...option,code:option.value})),property?item.landZone:item.landZones,{multiple:!property,kind:'landZone',includeLegacy:false})
  +`<fieldset class="attribute-group land-buildability-group"><legend>${label}</legend><input id="f-${name}" name="${name}" type="hidden" value="${given?esc(value):''}"><output id="${name}-value" class="land-buildability-current" for="f-${name}-slider">${caption}</output><div class="land-buildability-control"><input id="f-${name}-slider" class="land-buildability-slider" type="range" min="-1" max="100" step="1" value="${given?esc(value):-1}" aria-label="${label}" aria-valuetext="${caption}"><div class="land-buildability-scale" aria-hidden="true">${ticks}</div></div></fieldset>`
  +field(property?'maxBuildingHeight':'minBuildingHeight',property?'Maximális épületmagasság (m)':'Minimum épületmagasság (m)',item[property?'maxBuildingHeight':'minBuildingHeight']??'','number','min="0" max="9999.99" step="0.01" placeholder="Pl. 6"');
}
function landUtilityStateMarkup(values,emptyLabel){
 if(!values.length)return esc(emptyLabel);
 const label=values.map(value=>LAND_UTILITY_OPTIONS.find(option=>option.value===value)?.label||'').filter(Boolean).join(' vagy ');
 return `${values.length===1?icon(values[0]==='none'?'close':values[0]==='street'?'pin':'check'):''}${esc(label)}`;
}
function landUtilitiesEditor(item,property){
 const cards=landUtilityFields.map(([base,label])=>{
  const name=property?base:base+'Options',values=property?(item[name]?[item[name]]:[]):Array.isArray(item[name])?item[name].filter(Boolean):[],state=values.length>1?'multiple':values[0]||'unknown',emptyLabel=property?'Nincs megadva':'Mindegy';
  const inputs=property?`<input id="f-${name}" name="${name}" type="hidden" value="${esc(values[0]||'')}">`:LAND_UTILITY_OPTIONS.map((option,index)=>`<input id="f-${name}-${index}" name="${name}" type="checkbox" value="${esc(option.value)}" ${option.value?values.includes(option.value)?'checked':'':!values.length?'checked':''} hidden>`).join('');
  return `<fieldset id="${name}-group" class="attribute-group amenity-cycle-group land-utility-group"><legend class="sr-only">${esc(label)}</legend>${inputs}<button id="land-utility-cycle-${name}" type="button" class="amenity-cycle-card land-utility-card" data-land-utility-cycle="${name}" data-state="${state}" aria-label="${esc(label)}: ${esc(values.length?values.map(value=>LAND_UTILITY_OPTIONS.find(option=>option.value===value)?.label||'').join(' vagy '):emptyLabel)}. Kattints a módosításhoz."><span id="${name}-illustration" class="attribute-card-illustration">${attributeCardIllustration(base,values[0]||'')}</span><strong class="amenity-card-caption">${esc(label)}</strong><span id="${name}-state" class="amenity-card-state" aria-live="polite">${landUtilityStateMarkup(values,emptyLabel)}</span></button></fieldset>`;
 }).join('');
 return `<section class="editor-subsection land-utilities-section" aria-labelledby="land-utilities-heading"><h3 id="land-utilities-heading" class="editor-subsection-heading">Közművek</h3><div class="amenity-card-grid land-utilities-grid">${cards}</div></section>`;
}
function mountLandControls(form,onChange){
 for(const name of ['maxBuildability','minBuildability']){
  const slider=form.querySelector(`#f-${name}-slider`),backing=form.querySelector(`#f-${name}`);if(!slider||!backing)continue;
  const sync=()=>{const value=backing.value===''?null:Number(backing.value),caption=value===null?(name==='minBuildability'?'Mindegy':'Nincs megadva'):`${num(value)}%`;slider.value=String(value??-1);slider.setAttribute('aria-valuetext',caption);form.querySelector(`#${name}-value`).textContent=caption;};
  for(const event of ['input','change'])slider.addEventListener(event,()=>{backing.value=Number(slider.value)<0?'':slider.value;sync();backing.dispatchEvent(new Event('change',{bubbles:true}));onChange();});
  backing.addEventListener('change',sync);sync();
 }
 for(const [base,label] of landUtilityFields)for(const property of [true,false]){
  const name=property?base:base+'Options',button=form.querySelector(`#land-utility-cycle-${name}`);if(!button)continue;
  const inputs=[...form.querySelectorAll(`input[name="${name}"]`)],emptyLabel=property?'Nincs megadva':'Mindegy';
  const selected=()=>property?(inputs[0].value?[inputs[0].value]:[]):inputs.filter(input=>input.checked&&input.value).map(input=>input.value);
  const sync=()=>{const values=selected();button.dataset.state=values.length>1?'multiple':values[0]||'unknown';button.setAttribute('aria-label',`${label}: ${values.length?values.map(value=>LAND_UTILITY_OPTIONS.find(option=>option.value===value)?.label||'').join(' vagy '):emptyLabel}. Kattints a módosításhoz.`);form.querySelector(`#${name}-state`).innerHTML=landUtilityStateMarkup(values,emptyLabel);form.querySelector(`#${name}-illustration`).innerHTML=attributeCardIllustration(base,values[0]||'');};
  button.addEventListener('click',event=>{event.preventDefault();if(button.disabled||form.getAttribute('aria-busy')==='true'||document.getElementById('entity-form')!==form)return;const values=selected(),index=values.length>1?-1:LAND_UTILITY_OPTIONS.findIndex(option=>option.value===(values[0]||'')),next=LAND_UTILITY_OPTIONS[(index+1)%LAND_UTILITY_OPTIONS.length].value;if(property)inputs[0].value=next;else for(const input of inputs)input.checked=input.value===next;sync();inputs[0]?.dispatchEvent(new Event('change',{bubbles:true}));onChange();});
  for(const input of inputs)input.addEventListener('change',sync);sync();
 }
}
function collectLandFields(form,property,data){const fd=new FormData(form),raw=Object.fromEntries(fd),values=property?{commercialType:raw.commercialType}:{commercialTypes:fd.getAll('commercialTypes').map(String).filter(Boolean)};for(const name of property?LAND_PROPERTY_FIELDS:LAND_SEARCH_FIELDS)values[name]=!property&&name.endsWith('s')?fd.getAll(name).map(String).filter(Boolean):raw[name];return property?normalizePropertyCommercial(normalizePropertyLand({...data,...values})):normalizeSearchCommercial(normalizeSearchLand({...data,...values}));}
function propertyAttributesEditor(item,comfort=false) {
 if(!comfort)return `${attributeIllustratedChoices('condition','Állapot',CONDITION_OPTIONS,normalizeCondition(item.condition),{required:true})}<fieldset id="property-floor-field" class="attribute-group ${!['Lakás','Üzlethelyiség'].includes(item.type)?'hidden':''}"><legend>Emelet és lift</legend><div class="floor-selector-pair">${numberedBuildingChoice('floor','Kattints arra az emeletre, ahol a lakás található!',item.floor,{upperRange:item.floorIsUpperRange===true})}<input id="f-floorIsUpperRange" name="floorIsUpperRange" type="hidden" value="${item.floorIsUpperRange===true?'true':'false'}">${numberedBuildingChoice('buildingFloors','Válaszd ki, hány emeletes az épület!',item.buildingFloors)}</div><div class="checks floor-preferences"><label><input id="f-elevator" name="elevator" type="checkbox" ${item.elevator?'checked':''}>Van lift</label><label><input id="f-isAttic" name="isAttic" type="checkbox" ${item.isAttic?'checked':''}>Tetőtéri ingatlan</label></div></fieldset>${constructionYearSlider(item)}${attributeIllustratedChoices('view','Kilátás',VIEW_OPTIONS,item.view)}${attributeIllustratedChoices('building','Falazat',BUILDING_OPTIONS,normalizeBuilding(item.building))}${attributeIllustratedChoices('ceilingHeight','Belmagasság',CEILING_HEIGHT_OPTIONS,item.ceilingHeight)}`;
 const parkingValues=Array.isArray(item.parkingTypes)?item.parkingTypes:item.parkingType?[item.parkingType]:[],parkingOptions=[...PARKING_OPTIONS,...parkingValues.filter(value=>!PARKING_OPTIONS.includes(value))];
 return `<h3 class="editor-subsection-heading">Fűtés</h3>${attributeIllustratedChoices('heatingType','Fűtés típusa',HEATING_OPTIONS,item.heatingType,{kind:'heatingType'})}${energySlider('energyRating','Energetikai tanúsítvány',item,true)}<h3 class="editor-subsection-heading">Épület és felszereltség</h3><div class="amenity-card-grid equipment-amenity-grid">${nullableAmenity('insulated','Szigetelés',item.insulated)}${nullableAmenity('solarPanels','Napelem',item.solarPanels)}</div>${attributeChecks('parkingTypes','Parkolóhely típusa',parkingOptions,parkingValues,'Többet is megjelölhetsz.')}`;
}
function searchAttributesEditor(item,comfort=false) {
 if(comfort)return `${attributeIllustratedChoices('heatingTypes','Fűtés típusa',HEATING_OPTIONS,item.heatingTypes,{multiple:true,kind:'heatingType'})}${energySlider('minEnergyRating','Minimum energetikai besorolás',item)}`;
 const floors=searchFloorBuilding(item);
 return `${attributeIllustratedChoices('conditions','Állapot',CONDITION_OPTIONS,item.conditions,{multiple:true,kind:'condition'})}${floors}${attributeChecks('constructionAges','Építés éve',CONSTRUCTION_AGE_OPTIONS,item.constructionAges)}${attributeIllustratedChoices('views','Kilátás',VIEW_OPTIONS,item.views,{multiple:true,kind:'view'})}${attributeIllustratedChoices('buildings','Falazat',BUILDING_OPTIONS,item.buildings,{multiple:true,kind:'building'})}${attributeIllustratedChoices('ceilingHeight','Belmagasság',CEILING_HEIGHT_OPTIONS,item.ceilingHeight)}`;
}
const attributeDetailIcons={
 'Állapot':'tools','Falazat':'brick','Építés éve':'calendar','Kilátás':'window','Belmagasság':'height',
 'Emelet':'stairs','Magasabb emelet lifttel':'stairs','Épület emeleteinek száma':'building','Tetőtéri ingatlan':'roof','Tetőtér':'roof',
 'Legfelső emelet':'topFloor','Földszint és szuterén':'groundFloor','Saját kert':'garden',
 'Fűtés típusa':'flame','Szigetelés az épületen':'insulation','Energetikai tanúsítvány':'leaf',
 'Minimum energetikai besorolás':'leaf','Légkondi':'snowflake','Napelem':'sun','Parkolóhely típusa':'parking'
};
function attributeDetails(item,property) {
 if(isLandProperty(item))return landDetailEntries(item,{search:!property}).map(([label,value])=>summaryRow('plot',label,esc(value))).join('');
 const row=(label,value)=>hasAttribute(value)?summaryRow(attributeDetailIcons[label]||'home',label,esc(value)):'';
 const commercial= commercialDetailEntries(item,{search:!property}).map(([label,value])=>row(label,value)).join('');
 if(property)return commercial+ row('Állapot',normalizeCondition(item.condition))+row('Falazat',normalizeBuilding(item.building))+row('Építés éve',normalizeConstructionYear(item).constructionYear!=null?constructionYearLabel(item):'')+row('Kilátás',item.view)+row('Belmagasság',item.ceilingHeight)+(item.type!=='Ház'?(hasAttribute(item.floor)?row('Emelet',floorLabel(item.floor,false,item.floorIsUpperRange)):'')+row('Épület emeleteinek száma',item.buildingFloors)+row('Tetőtéri ingatlan',item.isAttic===true?'Igen':item.isAttic===false?'Nem':''):'')+(item.type==='Lakás'?row('Saját kert',item.privateGarden===true?'Van':item.privateGarden===false?'Nincs':''):'')+row('Fűtés típusa',item.heatingType)+row('Szigetelés az épületen',item.insulated===true?'Van':item.insulated===false?'Nincs':'')+row('Energetikai tanúsítvány',item.energyRating)+row('Légkondi',item.airConditioning===true?'Van':item.airConditioning===false?'Nincs':'')+row('Napelem',item.solarPanels===true?'Van':item.solarPanels===false?'Nincs':'')+row('Parkolóhely típusa',Array.isArray(item.parkingTypes)?item.parkingTypes.join(', '):item.parkingType);
 return commercial+[['Állapot',item.conditions],['Falazat',item.buildings],['Építés éve',item.constructionAges],['Kilátás',item.views],['Fűtés típusa',item.heatingTypes]].map(([label,values])=>row(label,Array.isArray(values)?values.join(', '):'')).join('')+row('Belmagasság',item.ceilingHeight)+(item.type==='Ház'?'':row('Emelet',Array.isArray(item.floors)?item.floors.map(value=>floorLabel(value,true)).join(', '):'')+row('Magasabb emelet lifttel',item.higherFloorWithElevator?'Megfelelő':'')+row('Legfelső emelet',item.excludeTopFloor?'Kizárva':'')+row('Földszint és szuterén',item.excludeGroundFloorAndBelow?'Kizárva':''))+row('Tetőtér',item.atticPreference==='only'?(item.floors?.length?'Tetőtér is megfelelő':'Csak tetőtér'):item.atticPreference==='exclude'?'Kizárva':'')+row('Minimum energetikai besorolás',item.minEnergyRating)+row('Légkondi',item.airConditioning?'Szükséges':'')+(item.type==='Lakás'?row('Saját kert',item.privateGarden?'Szükséges':''):'');
}
let criteriaSummaryContext=null;
function ownActiveCriteria(current=state){
 const active=current?.active,collection=active?.kind==='property'?current?.properties:active?.kind==='search'?current?.searches:null;
 const entity=collection?.find(item=>item.id===active.id&&item.ownerId===current?.user?.id&&!item.archived);
 return entity?{kind:active.kind,id:entity.id,entity}:null;
}
function criteriaSummaryMarkup(item,kind){
 const property=kind==='property',house=item.type==='Ház',land=isLandProperty(item),landDetails=landDetailEntries(item,{search:!property}),utilityLabels=new Set(landUtilityFields.map(([,label])=>label));
 const format=value=>Number.isFinite(Number(value))?new Intl.NumberFormat('hu-HU',{maximumFractionDigits:6}).format(Number(value)):String(value);
 const row=(key,label,value,html=false)=>!hasAttribute(value)?'':`<div class="criteria-summary-row" data-summary-field="${esc(key)}"><dt>${esc(label)}</dt><dd>${html?value:esc(value)}</dd></div>`;
 const amount=(key,label,value,unit,empty)=>row(key,label,hasAttribute(value)?`${format(value)} ${unit}`.trim():empty);
 const choices=(key,label,values,display=value=>value)=>Array.isArray(values)&&values.length?row(key,label,values.map(value=>display(value)).join(', ')):'';
 const boolean=(key,label,value)=>row(key,label,value===true?'Van':value===false?'Nincs':null);
 const section=(label,content)=>content?`<section class="criteria-summary-section"><h3>${esc(label)}</h3><dl class="criteria-summary-list">${content}</dl></section>`:'';
 const address=privateAddressLabel(item),addressNote=item.hideStreet!==false?' (elrejtve)':item.hideHouseNumber!==false?' (házszám elrejtve)':'';
 const basics=row('type','Ingatlan típusa',item.type)+commercialDetailEntries(item,{search:!property}).map(([label,value])=>row(property?'commercialType':'commercialTypes',label,value)).join('')+row(property?'locationId':'locationIds',property?'Helyszín':'Helyszínek',locationSummary(item),true)+(property?row('address','Pontos cím',address?address+addressNote:null)+row('neighborhood','Városrész',item.neighborhood):'');
 const bounds=land?(property?amount('price','Irányár',item.price,'M Ft','Nincs megadva')+amount('area','Telek mérete',item.area,'m²','Nincs megadva'):[['minPrice','Minimum ár','M Ft'],['maxPrice','Maximum ár (privát)','M Ft'],['publicMaxPrice','Publikus maximum ár','M Ft'],['minArea','Minimum méret','m²'],['maxArea','Maximum méret','m²']].map(([key,label,unit])=>amount(key,label,key==='publicMaxPrice'?item.publicMaxPrice??item.maxPrice:item[key],unit,'Nincs megkötés')).join('')):property?amount('price','Irányár',item.price,'M Ft','Nincs megadva')+amount('area','Alapterület',item.area,'m²','Nincs megadva')+(hasRoomParameters(item)?row('rooms','Szobaszám',roomLabel(item)):'')+(house?amount('lotArea','Telekméret',item.lotArea,'m²','Nincs megadva'):''):
  [['minPrice','Minimum ár','M Ft'],['maxPrice','Maximum ár (privát)','M Ft'],['publicMaxPrice','Publikus maximum ár','M Ft'],['minArea','Minimum alapterület','m²'],['maxArea','Maximum alapterület','m²'],['minRooms','Minimum szobaszám','szoba'],['maxRooms','Maximum szobaszám','szoba']].filter(([key])=>hasRoomParameters(item)||!['minRooms','maxRooms'].includes(key)).map(([key,label,unit])=>amount(key,label,key==='publicMaxPrice'?item.publicMaxPrice??item.maxPrice:item[key],unit,'Nincs megkötés')).join('');
 const features=land?landDetails.filter(([label])=>!utilityLabels.has(label)).map(([label,value])=>row('land:'+label,label,value)).join(''):property?row('condition','Állapot',normalizeCondition(item.condition))+row('building','Falazat',normalizeBuilding(item.building))+row('constructionYear','Építés éve',normalizeConstructionYear(item).constructionYear!=null?constructionYearLabel(item):'')+row('view','Kilátás',item.view)+row('ceilingHeight','Belmagasság',item.ceilingHeight)+(!house?(hasAttribute(item.floor)?row('floor','Emelet',floorLabel(item.floor,false,item.floorIsUpperRange)):'')+row('buildingFloors','Épület emeleteinek száma',item.buildingFloors)+boolean('isAttic','Tetőtéri ingatlan',item.isAttic):''):
  choices('conditions','Állapot',item.conditions,normalizeCondition)+choices('buildings','Falazat',item.buildings,normalizeBuilding)+choices('constructionAges','Építés éve',item.constructionAges)+choices('views','Kilátás',item.views)+row('ceilingHeight','Belmagasság',item.ceilingHeight)+(!house?choices('floors','Emelet',item.floors,value=>floorLabel(value,true))+row('higherFloorWithElevator','Magasabb emelet lifttel',item.higherFloorWithElevator?'Megfelelő':'Nem kérem')+row('excludeTopFloor','Legfelső emelet',item.excludeTopFloor?'Kizárva':'Nem kizárt')+row('excludeGroundFloorAndBelow','Földszint és szuterén',item.excludeGroundFloorAndBelow?'Kizárva':'Nem kizárt'):'');
 const parking=Array.isArray(item.parkingTypes)&&item.parkingTypes.length?item.parkingTypes:hasAttribute(item.parkingType)?[item.parkingType]:[];
 const comforts=land?landDetails.filter(([label])=>utilityLabels.has(label)).map(([label,value])=>row('land:'+label,label,value)).join(''):(property?row('heatingType','Fűtés típusa',item.heatingType)+boolean('insulated','Szigetelés az épületen',item.insulated)+row('energyRating','Energetikai tanúsítvány',item.energyRating)+boolean('airConditioning','Légkondi',item.airConditioning)+boolean('solarPanels','Napelem',item.solarPanels)+choices('parkingTypes','Parkolóhely típusa',parking):choices('heatingTypes','Fűtés típusa',item.heatingTypes)+row('minEnergyRating','Minimum energetikai besorolás',item.minEnergyRating)+row('atticPreference','Tetőtér',item.atticPreference==='only'?(item.floors?.length?'Tetőtér is megfelelő':'Csak tetőtér'):item.atticPreference==='exclude'?'Kizárva':null)+row('airConditioning','Légkondi',item.airConditioning?'Szükséges':'Nem feltétel'))+(item.type==='Lakás'?(property?boolean('privateGarden','Saját kert',item.privateGarden):row('privateGarden','Saját kert',item.privateGarden?'Szükséges':'Nem feltétel')):'')+(!house?(property?boolean('balcony','Erkély',item.balcony)+boolean('elevator','Lift',item.elevator):row('balcony','Erkély',item.balcony?'Szükséges':'Nem feltétel')+row('elevator','Lift',item.elevator?'Szükséges':'Nem feltétel')):'');
 const images=property&&Array.isArray(item.images)?item.images.map((value,index)=>{
  try{const url=new URL(String(value),location.origin);if(['http:','https:'].includes(url.protocol))return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer"><img src="${esc(propertyPhotoThumbnail(url.href)||url.href)}" alt="${index+1}. kép" loading="lazy" decoding="async" referrerpolicy="no-referrer"></a>`;}catch{}
  return `<span>${esc(value)}</span>`;
 }).join(''):'';
 const more=(!property?row('moveIn','Költözés',item.moveIn)+row('financing','Finanszírozás',item.financing):'')+(hasAttribute(item.description)?row('description',property?'Leírás':'További elképzelések',`<span class="criteria-summary-description">${esc(item.description)}</span>`,true):'')+(images?row('images','Képek',`<div class="criteria-summary-images">${images}</div>`,true):'');
 return `<section class="criteria-summary" data-kind="${esc(kind)}" data-id="${esc(item.id)}"><div class="eyebrow">${property?'Aktív ingatlanod':'Aktív keresésed'}</div><h2 id="criteria-summary-heading" tabindex="-1">${property?'Az ingatlan adatai':'Beállított feltételek'}</h2><p class="criteria-summary-title">${ownedProfileTitleMarkup(kind,item)}</p>${section('Alapadatok',basics)}${section('Ár és méret',bounds)}${section('Ingatlanjellemzők',features)}${section(land?'Közművek':'Felszereltség',comforts)}${section(property?'Képek és leírás':'További elképzelések',more)}<div class="modal-actions criteria-summary-actions"><button class="btn btn-outline" type="button" data-action="close">Bezárás</button><button class="btn btn-dark" type="button" data-action="edit-criteria" data-kind="${esc(kind)}" data-id="${esc(item.id)}">${icon('edit')}Szerkesztés</button></div></section>`;
}
function openActiveCriteriaSummary(){
 const active=ownActiveCriteria();if(!active){openActivation();return;}
 const context={model,ownerId:state.user.id,kind:active.kind,id:active.id};
 openModal(criteriaSummaryMarkup(active.entity,active.kind),true);criteriaSummaryContext=context;
 modalCleanup=()=>{if(criteriaSummaryContext===context)criteriaSummaryContext=null;};
}
async function editCriteriaSummary(kind,id){
 const context=criteriaSummaryContext;if(!context||context.kind!==kind||context.id!==id)return;
 await run(async release=>{
  const latest=await context.model.getState({includeLedger:false,includeDecisions:false});
  if(criteriaSummaryContext!==context||model!==context.model||state?.user?.id!==context.ownerId)return;
  const active=ownActiveCriteria(latest);
  if(latest.user?.id!==context.ownerId){closeModal();return;}
  observeActiveProfile(latest,context.model);
  if(!active||active.kind!==kind||active.id!==id){state=latest;closeModal();await render();if(model===context.model&&state?.user?.id===context.ownerId)toast('Az aktív profil időközben megváltozott. Nyisd meg újra a szűrőket.');return;}
  state=latest;openEditor(kind,id);
 },{readOnly:true});
}
// A lookup belongs to its mounted editor, query and scope. Closing or changing
// any of these invalidates pending responses without losing the typed draft.
function editorAutocomplete({input,list,container,prefix,lookup,asynchronous,filter=()=>true,onChoose,onInput=()=>{},closeAll,emptyMessage}){
 let options=[],focused=-1,generation=0,timer,disposed=false,controller=null;
 const close=()=>{generation++;clearTimeout(timer);timer=null;controller?.abort();controller=null;options=[];focused=-1;list.hidden=true;list.removeAttribute('aria-busy');input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');};
 const show=markup=>{list.innerHTML=markup;list.hidden=false;input.setAttribute('aria-expanded','true');input.removeAttribute('aria-activedescendant');};
 const optionMarkup=(location,index)=>`<button id="${prefix}-option-${index}" type="button" tabindex="-1" class="location-option ${index===focused?'is-focused':''}" role="option" aria-selected="${index===focused}" data-location-id="${esc(location.id)}">${icon('pin')}<span class="location-option-label">${esc(location.label)}${locationKindBadge(location)}</span>${icon('plus')}</button>`;
 const draw=()=>{
  close();if(disposed)return;
  const query=input.value,request=++generation;
  const current=()=>!disposed&&request===generation&&input.value===query;
  const accept=results=>{if(!current())return;options=(Array.isArray(results)?results:[]).filter(filter);list.removeAttribute('aria-busy');show(options.length?options.map(optionMarkup).join(''):`<div class="location-empty" role="status">${esc(emptyMessage)}</div>`);};
  const fail=()=>{if(!current())return;options=[];list.removeAttribute('aria-busy');show('<div class="location-empty" role="status">A javaslatok most nem érhetők el. A beírt adatok megmaradtak.</div><button type="button" class="location-retry" data-picker-retry="true">Újrapróbálom</button>');};
  if(!asynchronous){try{accept(lookup(query));}catch{fail();}return;}
  show('<div class="location-empty" role="status">Javaslatok betöltése…</div>');list.setAttribute('aria-busy','true');
  timer=setTimeout(async()=>{
   timer=null;if(!current())return;
   const pending=typeof AbortController==='function'?new AbortController():null;controller=pending;
   try{accept(await lookup(query,pending?{signal:pending.signal}:{}));}
   catch(error){if(error?.code!=='API_READ_CANCELLED'&&!pending?.signal.aborted)fail();}
   finally{if(controller===pending)controller=null;}
  },200);
 };
 const choose=id=>{const option=options.find(location=>location.id===id);if(!option)return;onChoose(option);};
 input.addEventListener('input',()=>{onInput();if(input.value.trim())draw();else close();});
 input.addEventListener('focus',()=>{if(input.value.trim())draw();});
 input.addEventListener('blur',event=>{if(!container.contains(event.relatedTarget))closeAll();});
 input.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&closeAll()){event.preventDefault();event.stopPropagation();return;}
  if(event.key==='Tab'){closeAll();return;}
  if(['ArrowDown','ArrowUp'].includes(event.key)){
   event.preventDefault();if(list.hidden)draw();if(!options.length)return;
   focused=focused<0?(event.key==='ArrowDown'?0:options.length-1):(focused+(event.key==='ArrowDown'?1:-1)+options.length)%options.length;
   list.innerHTML=options.map(optionMarkup).join('');input.setAttribute('aria-activedescendant',`${prefix}-option-${focused}`);document.getElementById(`${prefix}-option-${focused}`)?.scrollIntoView?.({block:'nearest'});
  }else if(event.key==='Enter'&&!list.hidden){event.preventDefault();if(options.length)choose(options[Math.max(0,focused)].id);}
 });
 // Keep the query focused while a mouse or touch selects an option.
 list.addEventListener('pointerdown',event=>{if(event.target.closest('[data-location-id]'))event.preventDefault();});
 list.addEventListener('click',event=>{const target=event.target.closest('[data-location-id],[data-picker-retry]');if(target?.dataset.pickerRetry){draw();input.focus();}else if(target?.dataset.locationId)choose(target.dataset.locationId);});
 return {close,draw,isOpen:()=>!list.hidden,dispose:()=>{disposed=true;close();}};
}
function mountIllustratedAttributes(form,onChange,editor={}){
 const buttons=[...form.querySelectorAll('button')],singles=buttons.filter(button=>button.dataset.attributeName!==undefined&&button.dataset.buildingNumber===undefined),infos=buttons.filter(button=>button.dataset.buildingHelpValue!==undefined);
 const panel=document.getElementById('building-help-panel');let trigger=null,disposed=false;
 const atticPreference=document.getElementById('f-atticPreference'),atticOnly=document.getElementById('f-atticOnly'),atticExclude=document.getElementById('f-atticExclude');
 const syncAttic=()=>{if(atticPreference&&atticOnly&&atticExclude){atticOnly.checked=atticPreference.value==='only';atticExclude.checked=atticPreference.value==='exclude';}};
 if(atticPreference&&atticOnly&&atticExclude){
  for(const [control,value] of [[atticOnly,'only'],[atticExclude,'exclude']])control.addEventListener('change',()=>{atticPreference.value=control.checked?value:'';syncAttic();atticPreference.dispatchEvent(new Event('change',{bubbles:true}));onChange();});
  atticPreference.addEventListener('change',syncAttic);syncAttic();
 }
 const comparable=(name,value)=>String(name==='condition'?normalizeCondition(value):name==='building'?normalizeBuilding(value):value??'');
 const singleNames=[...new Set(singles.map(button=>button.dataset.attributeName))];
 const sync=name=>{const input=document.getElementById(`f-${name}`);if(!input)return;for(const button of singles)if(button.dataset.attributeName===name)button.setAttribute('aria-pressed',String(comparable(name,input.value)===button.dataset.attributeValue));if(name==='financing'){const legacy=document.getElementById('financing-legacy');if(legacy)legacy.hidden=!input.value||FINANCING_OPTIONS.includes(input.value);}};
 for(const name of singleNames){const input=document.getElementById(`f-${name}`);if(input){sync(name);input.addEventListener('change',()=>sync(name));}}
 for(const button of singles)button.addEventListener('click',event=>{event.preventDefault();if(disposed||form.getAttribute('aria-busy')==='true'||document.getElementById('entity-form')!==form)return;const name=button.dataset.attributeName,input=document.getElementById(`f-${name}`);if(input.disabled)return;input.value=comparable(name,input.value)===button.dataset.attributeValue?'':button.dataset.attributeValue;sync(name);input.dispatchEvent(new Event('change',{bubbles:true}));onChange();});
 for(const name of ['floor','buildingFloors']){
  const input=document.getElementById(`f-${name}`),other=document.getElementById(`f-${name}Other`),otherField=document.getElementById(`${name}-other-field`),cards=buttons.filter(button=>button.dataset.buildingNumber===name);if(!input||!other)continue;
  let mode=editor[name+'Mode']==='other'?'other':name==='floor'&&document.getElementById('f-floorIsUpperRange')?.value==='true'?'legacy-upper':input.value!==''&&Number(input.value)>SELLER_FLOOR_LIMIT?'other':input.value;if(editor[name+'Mode']==='other'&&editor[name+'Other']!==undefined)other.value=String(editor[name+'Other']);
  const syncNumber=()=>{document.getElementById(`${name}-group`).dataset.choiceMode=mode;for(const button of cards){const row=button.dataset.buildingNumberValue;button.setAttribute('aria-pressed',String(mode===row));button.dataset.filled=String(name==='buildingFloors'?mode==='other'&&row!=='legacy-upper'||mode!==''&&mode!=='legacy-upper'&&row!=='other'&&Number(row)<=Number(mode):mode===row);}const active=mode==='other';otherField.hidden=!active;other.disabled=!active||input.disabled;other.required=active&&!input.disabled;decorateRequiredFields(form);};
  const notify=()=>{input.dispatchEvent(new Event('change',{bubbles:true}));onChange();};
  for(const button of cards)button.addEventListener('click',event=>{event.preventDefault();if(disposed||input.disabled||form.getAttribute('aria-busy')==='true'||document.getElementById('entity-form')!==form)return;const selected=button.dataset.buildingNumberValue;mode=mode===selected?'':selected;
   input.value=mode==='other'?other.value:mode==='legacy-upper'?'9':mode;
   if(name==='floor')document.getElementById('f-floorIsUpperRange').value=mode==='legacy-upper'?'true':'false';
   syncNumber();notify();if(mode==='other')other.focus();
  });
  for(const eventName of ['input','change'])other.addEventListener(eventName,()=>{if(mode!=='other')return;input.value=other.value;notify();});
  syncNumber();
 }
 for(const card of buttons.filter(button=>button.dataset.amenityCycle!==undefined)){
  const name=card.dataset.amenityCycle,backing=document.getElementById(`f-${name}`);if(!backing)continue;
  const label=document.getElementById(`${name}-legend`).textContent;
  const syncAmenity=()=>{const value=backing.value==='true'?'true':backing.value==='false'?'false':'';card.dataset.state=value||'unknown';document.getElementById(`${name}-state`).innerHTML=amenityStateMarkup(value);card.disabled=backing.disabled;card.setAttribute('aria-label',`${label}: ${value==='true'?'Van':value==='false'?'Nincs':'Nincs megadva'}. Kattints a módosításhoz.`);};
  card.addEventListener('click',event=>{event.preventDefault();if(disposed||backing.disabled||form.getAttribute('aria-busy')==='true'||document.getElementById('entity-form')!==form)return;backing.value=backing.value===''?'true':backing.value==='true'?'false':'';syncAmenity();backing.dispatchEvent(new Event('change',{bubbles:true}));onChange();});
  backing.addEventListener('change',syncAmenity);syncAmenity();
 }
 const year=document.getElementById('f-constructionYear'),yearSlider=document.getElementById('f-constructionYear-slider'),yearExact=document.getElementById('f-constructionYearExact');
 if(year&&yearSlider&&yearExact){
  yearSlider.addEventListener('pointerdown',()=>yearSlider.classList.add('is-pointer-focus'));
  for(const name of ['keydown','blur'])yearSlider.addEventListener(name,()=>yearSlider.classList.remove('is-pointer-focus'));
  const syncYear=()=>{const normalized=normalizeConstructionYear({constructionYear:year.value,constructionYearExact:yearExact.checked});year.value=normalized.constructionYear??'';const currentIndex=Number(yearSlider.value),keepEarlyPosition=normalized.constructionYear===CONSTRUCTION_YEAR_MIN&&currentIndex>=1&&currentIndex<=CONSTRUCTION_YEAR_EARLY_STEPS;yearSlider.value=String(keepEarlyPosition?currentIndex:constructionYearSliderIndex(normalized.constructionYear));yearExact.checked=normalized.constructionYearExact;yearExact.disabled=!(normalized.constructionYear>CONSTRUCTION_YEAR_MIN);document.getElementById('constructionYear-exact-field').hidden=yearExact.disabled;const label=constructionYearLabel(normalized);document.getElementById('constructionYear-value').textContent=label;yearSlider.setAttribute('aria-valuetext',label);};
  const notifyYear=()=>{syncYear();year.dispatchEvent(new Event('change',{bubbles:true}));onChange();};
  for(const name of ['input','change'])yearSlider.addEventListener(name,()=>{year.value=constructionYearSliderValue(Number(yearSlider.value))??'';notifyYear();});
  yearExact.addEventListener('change',notifyYear);year.addEventListener('change',syncYear);syncYear();
 }
 for(const name of ['energyRating','minEnergyRating']){
  const slider=document.getElementById(`f-${name}-slider`),input=document.getElementById(`f-${name}`);if(!slider||!input)continue;
  const change=()=>{const choice=ENERGY_SLIDER_OPTIONS[Math.max(0,Math.min(12,Number(slider.value)||0))];input.value=choice.value;const scheme=document.getElementById('f-energyRatingScheme');if(name==='energyRating'&&scheme)scheme.value=choice.value?'2023':'';document.getElementById(`${name}-value`).textContent=choice.label;document.getElementById(`${name}-color`).style.background=choice.background;slider.style.setProperty('--energy-thumb',choice.background);slider.setAttribute('aria-valuetext',choice.label);const legacy=document.getElementById(`${name}-legacy`);if(legacy)legacy.hidden=true;onChange();};
  slider.addEventListener('input',change);slider.addEventListener('change',change);document.getElementById(`f-${name}-clear-legacy`)?.addEventListener('click',event=>{event.preventDefault();slider.value='0';change();slider.focus();});
 }
 const close=(restoreFocus=false)=>{if(!panel||panel.hidden)return;panel.hidden=true;const previous=trigger;trigger=null;previous?.setAttribute('aria-expanded','false');if(restoreFocus&&previous&&document.getElementById(previous.id)===previous)previous.focus();};
 for(const button of infos)button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation?.();if(disposed)return;if(trigger===button&&!panel.hidden){close();return;}close();trigger=button;document.getElementById('building-help-title').textContent=button.dataset.buildingHelpValue;document.getElementById('building-help-content').textContent=buildingHelp(button.dataset.buildingHelpValue);panel.hidden=false;button.setAttribute('aria-expanded','true');panel.focus();});
 document.getElementById('building-help-close')?.addEventListener('click',event=>{event.preventDefault();close(true);});
 const outside=event=>{if(panel&&!panel.hidden&&!panel.contains(event.target)&&!trigger?.contains(event.target))close();};
 const escape=event=>{if(event.key==='Escape'&&panel&&!panel.hidden){event.preventDefault();event.stopPropagation?.();close(true);}};
 document.addEventListener('pointerdown',outside,true);document.addEventListener('focusin',outside);document.addEventListener('keydown',escape,true);
 return {close,sync:()=>{for(const name of singleNames)sync(name);},destroy(){disposed=true;close();document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',outside);document.removeEventListener('keydown',escape,true);}};
}
function roomStepper(name,label,value,minimum,placeholder){
 value=value==null||value===''?'':Number.isFinite(Number(value))&&Number(value)>0?Math.ceil(Number(value)):value;
 const caption=cleanFieldLabel(label),shown=value==null||value===''?placeholder:`${num(Number(value))} szoba`;
 return `<div class="field"><label id="f-${name}-label" for="f-${name}">${caption}</label><div class="room-stepper room-bound-control" role="group" aria-labelledby="f-${name}-label"><input id="f-${name}" type="hidden" name="${name}" value="${esc(value??'')}"><button id="f-${name}-down" type="button" data-room-field="${name}" data-room-stepper="-1" aria-label="${caption}: csökkentés egy szobával">−</button><output id="f-${name}-value" for="f-${name}" aria-live="polite">${esc(shown)}</output><button id="f-${name}-up" type="button" data-room-field="${name}" data-room-stepper="1" aria-label="${caption}: növelés egy szobával">+</button></div></div>`;
}
function mountCompactEditorNavigation(form){
 const nav=document.getElementById('editor-navigation');
 if(!nav||typeof nav.getBoundingClientRect!=='function'||typeof form.style?.setProperty!=='function')return {destroy(){}};
 const viewport=globalThis.visualViewport;let disposed=false,frame=0;
 const update=()=>{
  if(disposed||document.getElementById('entity-form')!==form)return;
  const width=Number(globalThis.innerWidth||viewport?.width||0),mobile=width>0&&width<=720;
  const keyboard=mobile?Math.max(0,Number(globalThis.innerHeight||0)-Number(viewport?.height||globalThis.innerHeight||0)-Number(viewport?.offsetTop||0)):0;
  nav.style.setProperty('--editor-nav-left',`${Number(viewport?.offsetLeft||0)}px`);
  nav.style.setProperty('--editor-nav-width',`${Number(viewport?.width||width)}px`);
  nav.style.setProperty('--editor-nav-bottom',`${keyboard}px`);
  const height=mobile?Math.ceil(nav.getBoundingClientRect().height):0;
  form.style.setProperty('--editor-nav-clearance',`${mobile?height+keyboard:0}px`);
 };
 const schedule=()=>{if(disposed||frame)return;if(typeof requestAnimationFrame==='function')frame=requestAnimationFrame(()=>{frame=0;update();});else update();};
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null;observer?.observe(nav);
 window.addEventListener('resize',schedule);viewport?.addEventListener('resize',schedule);viewport?.addEventListener('scroll',schedule);document.addEventListener('visibilitychange',schedule);update();
 return {destroy(){disposed=true;if(frame&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);observer?.disconnect();window.removeEventListener?.('resize',schedule);viewport?.removeEventListener('resize',schedule);viewport?.removeEventListener('scroll',schedule);document.removeEventListener('visibilitychange',schedule);form.style.removeProperty?.('--editor-nav-clearance');}};
}
function propertyTypeIllustration(type){
 const windows=(columns,rows,x,y,dx=21,dy=22)=>Array.from({length:columns*rows},(_,index)=>`<rect x="${x+index%columns*dx}" y="${y+Math.floor(index/columns)*dy}" width="10" height="13" rx="2" fill="#fff8df" stroke="#527768" stroke-width="2"/>`).join('');
 const scenes={
  'Lakás':`<rect x="27" y="39" width="54" height="66" rx="3" fill="#d9e7d8"/><path d="M24 39h60" stroke="#456a51" stroke-width="4"/><rect x="77" y="18" width="71" height="87" rx="3" fill="#f4d4bd"/><path d="M74 18h77" stroke="#a96347" stroke-width="4"/>${windows(2,2,38,51)}${windows(3,3,86,30,20,22)}<path d="M107 105V87h13v18" fill="#456a51"/><path d="M20 105h141" stroke="#6e8d72" stroke-width="3" stroke-linecap="round"/>`,
  'Ház':`<path d="M39 57h104v48H39z" fill="#f4ddc6"/><path d="M130 38V20h-14v18" fill="#bf7a5c"/><path d="M27 59 91 15l65 44" fill="#df936d" stroke="#9b6349" stroke-width="4" stroke-linejoin="round"/><rect x="81" y="72" width="23" height="33" rx="2" fill="#527768"/><rect x="49" y="71" width="20" height="21" rx="2" fill="#fff8df" stroke="#527768" stroke-width="3"/><path d="M59 72v19m-9-10h18" stroke="#527768" stroke-width="2"/><rect x="116" y="71" width="16" height="21" rx="2" fill="#fff8df" stroke="#527768" stroke-width="3"/><path d="M24 105h136" stroke="#6e8d72" stroke-width="3" stroke-linecap="round"/>`,
  'Telek':`<path d="m20 73 82-38 61 36-82 42z" fill="#c9deb5" stroke="#6c8b59" stroke-width="3" stroke-linejoin="round"/><path d="m20 73 61 36 82-38M81 109V92" fill="none" stroke="#6c8b59" stroke-width="2" stroke-dasharray="5 5"/><path d="M34 81V59m15 31V68m15 31V77m-30-9 30 18m39 14V78m16 14V70m16 14V62m-32 25 32-16" stroke="#a7835d" stroke-width="3" stroke-linecap="round"/><path d="M98 62V39" stroke="#527768" stroke-width="3"/><path d="M98 17c-13 0-20 10-20 19 0 14 20 31 20 31s20-17 20-31c0-9-7-19-20-19z" fill="#df936d" stroke="#9b6349" stroke-width="3"/><circle cx="98" cy="36" r="6" fill="#fff8df"/>`,
  'Üzlethelyiség':`<rect x="31" y="34" width="120" height="71" rx="3" fill="#e3e9d8"/><rect x="43" y="67" width="59" height="30" rx="2" fill="#d9eaf0" stroke="#527768" stroke-width="3"/><path d="M72 68v28" stroke="#527768" stroke-width="3"/><rect x="113" y="65" width="25" height="40" rx="2" fill="#fff8df" stroke="#527768" stroke-width="3"/><circle cx="131" cy="85" r="2" fill="#527768"/><path d="M33 34h116l10 24H23z" fill="#e8ae88" stroke="#a96347" stroke-width="3" stroke-linejoin="round"/><path d="m55 35-4 23m27-23-1 23m27-23 2 23m23-23 5 23" stroke="#fff8df" stroke-width="12"/><path d="M24 59c6 8 14 8 20 0 6 8 14 8 20 0 6 8 14 8 20 0 6 8 14 8 20 0 6 8 14 8 20 0 6 8 14 8 20 0 5 8 10 8 15 0" fill="#df936d" stroke="#a96347" stroke-width="2"/><path d="M23 105h137" stroke="#6e8d72" stroke-width="3" stroke-linecap="round"/>`
 };
 return `<svg viewBox="0 0 180 128" aria-hidden="true" focusable="false"><ellipse cx="91" cy="67" rx="76" ry="55" fill="#f4f2e7"/>${scenes[type]||scenes['Ház']}</svg>`;
}
function propertyMapAddressMarkup(address){
 return `<div id="property-map-address-mode" class="property-map-address-mode" hidden><input id="f-noPostalAddress" name="noPostalAddress" type="hidden" value="${address.noPostalAddress?'true':'false'}"><input id="f-mapLatitude" name="mapLatitude" type="hidden" value="${esc(address.mapLatitude??'')}"><input id="f-mapLongitude" name="mapLongitude" type="hidden" value="${esc(address.mapLongitude??'')}"><button id="property-no-address" type="button" class="btn btn-outline">${icon('pin')}A teleknek nincs címe</button><div id="property-map-address-details" class="property-map-address-details" hidden><p id="property-map-point-readout"></p><div class="property-map-address-actions"><button id="property-map-point-open" type="button" class="btn btn-outline">${icon('pin')}Helyszín kiválasztása a térképen</button><button id="property-use-postal-address" type="button" class="text-link">Megadom az utca és a házszám adatát</button></div><p id="property-map-point-error" class="editor-field-error" role="alert" tabindex="-1" hidden></p></div></div>`;
}
// Keep the editor mounted while its exact point is chosen on a separate history page.
function hidePropertyPointOwner(context){
 if(context.hidden.length)return;
 for(const node of [document.getElementById('app'),document.getElementById('modal-root')].filter(Boolean)){
  context.hidden.push({node,hidden:node.hidden,inert:node.inert,ariaHidden:node.getAttribute('aria-hidden'),classHidden:node.classList.contains('property-point-editor-hidden')});
  node.hidden=true;node.inert=true;node.setAttribute('aria-hidden','true');node.classList.add('property-point-editor-hidden');
 }
}
function closePropertyPointView(context){
 if(!context)return;context.active=false;context.picker?.dispose();context.picker=null;context.page?.remove();context.page=null;
 for(const previous of context.hidden){const {node}=previous;node.hidden=previous.hidden;node.inert=previous.inert;if(previous.ariaHidden===null)node.removeAttribute('aria-hidden');else node.setAttribute('aria-hidden',previous.ariaHidden);node.classList.toggle('property-point-editor-hidden',previous.classHidden);}context.hidden=[];
}
function disposePropertyPointPage(context){
 if(!context||context.disposed)return;context.disposed=true;for(const event of ['storage','focus','pageshow'])window.removeEventListener(event,context.inspect);closePropertyPointView(context);if(propertyPointPageContext===context)propertyPointPageContext=null;
}
async function renderPropertyPointRoute(){
 const context=propertyPointPageContext;
 if(!isPropertyPointMap()){
  if(!context)return false;
  const preserved=propertyPointOwnerCurrent(context)&&routeLocation.hash===context.ownerRoute&&context.draftCurrent(),owner=preserved&&context.valid();
  if(context.active){closePropertyPointView(context);if(owner){document.title=context.title;const point=context.pendingPoint;context.pendingPoint=null;if(point)context.confirm(point);const restore=()=>{if(propertyPointOwnerCurrent(context)&&routeLocation.hash===context.ownerRoute){window.scrollTo(context.scroll.x,context.scroll.y);context.returnFocus()?.focus?.({preventScroll:true});}};if(typeof requestAnimationFrame==='function')requestAnimationFrame(restore);else restore();}}
  if(!owner){disposePropertyPointPage(context);if(!preserved&&routeLocation.hash===context.ownerRoute){cleanupPublicEditor();document.getElementById('app').innerHTML='';}}return false;
 }
 const marker=history.state?.otthonraPropertyPoint;
 if(!propertyPointOwnerCurrent(context)||!context.valid()||marker?.token!==context.token){
  const back=marker?.returnRoute,returnRoute=typeof back==='string'&&(/^#editor\/(property|search)\/[a-zA-Z0-9_-]{1,200}$/.test(back)||back==='#onboarding')?back:readEditingOnboardingDraft()?.kind==='property'?'#onboarding':model?'#properties':'#landing';
  const preserveOwner=propertyPointOwnerCurrent(context)&&context.draftCurrent(),restoredState={...(history.state||{})};delete restoredState.otthonraPropertyPoint;disposePropertyPointPage(context);if(context&&!preserveOwner){cleanupPublicEditor();document.getElementById('app').innerHTML='';}history.replaceState(Object.keys(restoredState).length?restoredState:null,'',location.pathname+(location.search||'')+returnRoute);return false;
 }
 if(context.active&&document.getElementById('property-point-page')===context.page)return true;
 context.active=true;hidePropertyPointOwner(context);closeNotificationsPopup({restoreFocus:false});document.title='A telek helye a térképen · lakáspiac.com';
 const page=document.createElement('main');page.id='property-point-page';page.className='property-point-page';
 page.innerHTML=`<header class="property-point-page-header">${siteBrandMarkup()}<button id="property-point-cancel" type="button" class="btn btn-outline">Vissza</button></header><section class="property-point-page-content"><h1>Hol található a telek?</h1><p>Jelöld meg a telek pontos helyét a térképen. A jelölőt húzással is módosíthatod.</p><div id="property-point-picker" class="property-point-picker"></div><p id="property-point-picker-error" class="editor-field-error" role="alert" hidden></p><div class="property-point-page-actions"><button id="property-point-confirm" type="button" class="btn btn-dark" ${context.point?'':'disabled'}>Helyszín mentése</button></div></section>`;
 document.body.appendChild(page);context.page=page;window.scrollTo(0,0);
 const live=()=>context.active&&propertyPointOwnerCurrent(context)&&context.valid()&&isPropertyPointMap()&&history.state?.otthonraPropertyPoint?.token===context.token&&document.getElementById('property-point-page')===page;
 const confirm=document.getElementById('property-point-confirm');
 document.getElementById('property-point-cancel').addEventListener('click',()=>{if(live()){context.pendingPoint=null;history.back();}});
 confirm.addEventListener('click',()=>{if(live()&&context.point){context.pendingPoint={...context.point};history.back();}});
 try{const {mountPropertyPointPicker}=await import('./location-map.js');if(!live())return true;context.picker=mountPropertyPointPicker(document.getElementById('property-point-picker'),{location:context.location,point:context.point,onChange:point=>{if(!live())return;context.point=point?{...point}:null;confirm.disabled=!point;},onError:message=>{if(!live())return;const warning=document.getElementById('property-point-picker-error');warning.textContent=message||'A térkép most nem tölthető be. Próbáld újra.';warning.hidden=false;}});}catch{if(live()){const warning=document.getElementById('property-point-picker-error');warning.textContent='A térkép most nem tölthető be. Próbáld újra.';warning.hidden=false;}}
 return true;
}
function mountPropertyAddressPointEditor(form,{getLocations,current,onChange,draftId=null}){
 const flag=form.querySelector('#f-noPostalAddress');if(!flag)return null;
 const draftCurrent=()=>{if(!draftId)return true;const latest=readEditingOnboardingDraft();return latest?.id===draftId&&latest.phase==='editing'&&JSON.stringify(latest)===onboardingRenderedDraft;};
 const lat=form.querySelector('#f-mapLatitude'),lon=form.querySelector('#f-mapLongitude'),modeBox=form.querySelector('#property-map-address-mode'),postal=form.querySelector('#property-postal-address-fields'),details=form.querySelector('#property-map-address-details'),openButton=form.querySelector('#property-map-point-open'),emptyButton=form.querySelector('#property-no-address'),error=form.querySelector('#property-map-point-error');
 let disposed=false;
 const isMap=()=>isLandProperty(form.querySelector('#f-type').value)&&flag.value==='true';
 const getPoint=()=>lat.value!==''&&lon.value!==''&&Number.isFinite(Number(lat.value))&&Number.isFinite(Number(lon.value))?{latitude:Number(lat.value),longitude:Number(lon.value)}:null;
 const clearError=()=>{error.hidden=true;error.textContent='';details.removeAttribute('aria-invalid');};
 const clearPoint=()=>{lat.value=lon.value='';clearError();};
 const sync=()=>{const land=isLandProperty(form.querySelector('#f-type').value);if(!land){flag.value='false';clearPoint();}const mode=isMap();modeBox.hidden=!land;postal.hidden=mode;details.hidden=!mode;emptyButton.hidden=mode;for(const control of postal.querySelectorAll('input,button'))control.disabled=mode||!getLocations().length;for(const id of ['f-street','f-houseNumber'])form.querySelector('#'+id).required=!mode;lat.disabled=lon.disabled=!mode;const point=getPoint();form.querySelector('#property-map-point-readout').textContent=point?'A telek helyét megjelölted a térképen.':'Jelöld meg a telek pontos helyét a térképen.';openButton.innerHTML=icon('pin')+(point?'Jelölő módosítása':'Helyszín kiválasztása a térképen');if(point)clearError();};
 const setPoint=point=>{lat.value=point?String(point.latitude):'';lon.value=point?String(point.longitude):'';sync();};
 const apply=data=>{const mode=isMap(),point=getPoint();Object.assign(data,{noPostalAddress:mode,mapLatitude:mode&&point?point.latitude:null,mapLongitude:mode&&point?point.longitude:null});if(mode)Object.assign(data,{street:'',streetId:null,houseNumber:'',postalCode:'',address:'',hideStreet:true,hideHouseNumber:true});return data;};
 const open=()=>{
  if(disposed||isPropertyPointMap()||!current()||form.getAttribute('aria-busy')==='true'||!getLocations().length||!isLandProperty(form.querySelector('#f-type').value))return;
  form.querySelector('#location-input')?.blur?.();
  disposePropertyPointPage(propertyPointPageContext);
  const context={token:String(++propertyPointPageSequence),form,model,session:onboardingSessionKey(),ownerRoute:routeLocation.hash,location:getLocations()[0],point:getPoint(),pendingPoint:null,active:false,disposed:false,picker:null,page:null,hidden:[],scroll:{x:window.scrollX||0,y:window.scrollY||0},title:document.title,draftCurrent,guestAdoptable:!draftId||!readEditingOnboardingDraft()?.ownerId,
   valid:()=>!disposed&&draftCurrent()&&isLandProperty(form.querySelector('#f-type').value)&&getLocations()[0]?.id===context.location.id,
   confirm:point=>{if(!current()||!context.valid())return;flag.value='true';setPoint(point);onChange();},returnFocus:()=>isMap()?openButton:emptyButton};
  propertyPointPageContext=context;context.inspect=()=>{if(propertyPointPageContext===context&&(!propertyPointOwnerCurrent(context)||!context.valid())){if(isPropertyPointMap())void render();else disposePropertyPointPage(context);}};for(const event of ['storage','focus','pageshow'])window.addEventListener(event,context.inspect);
  const state=history.state&&typeof history.state==='object'?{...history.state}:{};
  history.pushState({...state,otthonraPropertyPoint:{token:context.token,returnRoute:context.ownerRoute}},'',location.pathname+(location.search||'')+'#property-location-map');
  void render();
 };
 emptyButton.addEventListener('click',open);openButton.addEventListener('click',open);
 form.querySelector('#property-use-postal-address').addEventListener('click',()=>{flag.value='false';clearPoint();sync();onChange();form.querySelector('#f-street').focus();});
 const showError=message=>{error.textContent=message;error.hidden=false;details.setAttribute('aria-invalid','true');return error;};
 return {isMap,getPoint,setPoint,clearPoint,sync,apply,showError,openButton,dispose(){disposed=true;if(propertyPointPageContext?.form===form)disposePropertyPointPage(propertyPointPageContext);}};
}

function openEditor(kind,id,options={}){
 if(workspaceCacheCurrent())observeHeaderCreditBalance(state);
 if(!options.draft&&!options.standalone){if(id)return startOwnedEditor(kind,id,options);startOnboarding(kind,null,[],{returnRoute:routeLocation.hash});return;}
 const draft=options.draft,inline=!!draft,standalone=inline||options.standalone===true,editing=!!id,editorScope={model,session:onboardingSessionKey(),userId:landingSessionState()?.user?.id||model?.userId||null,route:routeLocation.hash,context:options.editorContext};
 const editorCurrent=()=>document.getElementById('entity-form')===form&&(routeLocation.hash===editorScope.route||propertyPointEditorRoute(editorScope.route,form))&&model===editorScope.model&&onboardingSessionKey()===editorScope.session&&(!editorScope.context||currentOwnedEditor(editorScope.context));
 const property=kind==='property',item=options.item||draft?.data||(property?state?.properties:state?.searches)?.find(x=>x.id===id)||{},roomCounts=normalizePropertyRooms(item),address=privateAddress(item);
 let selected=entityLocations(item).filter(location=>!property||['city','district'].includes(location.kind)),selectedStreet=address.streetId?{id:address.streetId,streetName:address.street,locationId:item.locationId}:null;
 const locationStep=property?1:0,typeStep=property?0:1;
 const names=property?['Ingatlan típusa','Helyszín','Ár és méret','Ingatlanjellemzők','Felszereltség','Képek és leírás']:['Helyszín','Ingatlan típusa','Ár és méret','Ingatlanjellemzők','Kényelem és felszereltség','További elképzelések'];
 const shortNames=[...(property?['Típus','Helyszín']:['Helyszín','Típus']),'Ár, méret','Jellemzők','Kényelem',property?'Leírás':'Egyéb'];
 const propertyTypes=['Lakás','Ház','Telek','Üzlethelyiség'];
 if(item.type&&!propertyTypes.includes(item.type))propertyTypes.push(String(item.type));
 const locationChips='<div id="location-chips" class="location-chips" aria-label="Kiválasztott helyszínek"></div>';
 const locationInput=`<div class="location-input-wrap${property?'':' multi-location-field'}" ${property?'id="property-location-query"':''}>${property?'':locationChips}<input id="location-input" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="location-options" aria-describedby="${property?'location-help ':''}location-error" aria-required="true" autocomplete="off" placeholder="${property?'pl. Budapest':'Pl. Csapó utca vagy Debrecen'}"><div id="location-options" class="location-suggestions" role="listbox" aria-label="${property?'Települések és budapesti kerületek':'Települések, kerületek, utcák, városrészek és városkörnyékek'}" hidden></div></div>`;
 const locationFields=`<div id="location-picker" class="field location-picker${property?'':' location-search-layout'}">${property?'':'<div class="location-search-controls">'}<label for="location-input">${property?'Település':'Hol keresel otthont?'}${requiredMarker('location-input',true)}</label>${property?locationChips+locationInput:locationInput}${property?'<small id="location-help">Válaszd ki az ingatlan pontos települését vagy budapesti kerületét.</small>':''}<small id="location-error" class="location-error editor-field-error" role="alert" tabindex="-1"></small>${property?'':'</div><div id="search-location-map" class="search-location-map" aria-label="Keresési helyszínek térképe"><p role="status">A térkép betöltése…</p></div>'}</div>`;
 const addressFields=property?`<div id="property-address-fields" ${selected.length?'':'hidden'}>${propertyMapAddressMarkup(address)}<div id="property-postal-address-fields">${id&&(!address.street||!address.houseNumber)?'<p id="address-update-note" class="address-update-note">A mentéshez egészítsd ki a pontos címet utcával és házszámmal.</p>':''}<div class="property-address-grid"><div id="street-picker" class="field location-picker street-picker"><div class="address-label-row"><label for="f-street">Utca, közterület neve${requiredMarker('f-street',true)}</label><label class="address-visibility-choice" for="f-hideStreet"><input id="f-hideStreet" name="hideStreet" type="checkbox" ${item.hideStreet===true?'checked':''}>Elrejtés</label></div><div id="property-street-selected" class="property-street-selected" hidden></div><div id="property-street-query" class="location-input-wrap"><input id="f-street" name="street" type="search" value="${esc(address.street)}" required maxlength="180" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="street-options"><div id="street-options" class="location-suggestions" role="listbox" aria-label="Utcák a kiválasztott településen vagy kerületben" hidden></div></div></div><div class="field property-address-row"><div class="address-label-row"><label for="f-houseNumber">Házszám${requiredMarker('f-houseNumber',true)}</label><label id="house-number-visibility" class="address-visibility-choice" for="f-hideHouseNumber" ${item.hideStreet===true?'hidden':''}><input id="f-hideHouseNumber" name="hideHouseNumber" type="checkbox" ${item.hideStreet===true||item.hideHouseNumber===true?'checked':''}>Elrejtés</label></div><input id="f-houseNumber" name="houseNumber" type="text" value="${esc(address.houseNumber)}" required maxlength="32" autocomplete="address-line2" placeholder="Pl. 12/A"></div></div><input id="f-postalCode" name="postalCode" type="hidden" value="${esc(address.postalCode)}"></div><p id="property-address-status" class="editor-save-status" role="status" aria-live="polite" hidden></p>${id&&item.addressDetails?.geocodedAt&&item.neighborhood?`<div class="derived-neighborhood">Városrész: <strong>${esc(item.neighborhood)}</strong></div>`:''}</div>`:'';
 const basics=`${locationFields}${addressFields}`;
 const typeChoice=`<input id="f-type" name="type" type="hidden" value="${esc(item.type||'')}"><p id="property-type-error" class="property-type-error editor-field-error" role="alert" tabindex="-1" hidden></p><div id="property-type-options" class="property-type-options" role="group" aria-label="Ingatlan típusa" aria-required="true" aria-describedby="property-type-error">${propertyTypes.map((type,index)=>`<button type="button" id="property-type-${index}" class="property-type-card" data-property-type="${esc(type)}" aria-pressed="${item.type===type}"><span class="property-type-illustration">${propertyTypeIllustration(type)}</span><span class="property-type-caption">${esc(type)}</span><span class="property-type-selected" aria-hidden="true">${icon('check')}</span></button>`).join('')}</div><div data-land-fields>${landTypeEditor(item,property)}</div><div data-commercial-fields>${commercialTypeEditor(item,property)}</div>`;
 const titleField=field('title',property?'Hirdetés címe':'Keresés címe (ez fog megjelenni az ingatlan-tulajdonosoknak)',item.title,'text','minlength="3" maxlength="150"');
 const bounds=property?`<section class="editor-subsection" aria-labelledby="editor-price-heading"><h3 id="editor-price-heading" class="editor-subsection-heading">Ár</h3>${field('price','Irányár (millió Ft)',item.price,'number','required min="0.1" step="0.1"')}</section><section class="editor-subsection" aria-labelledby="editor-size-heading"><h3 id="editor-size-heading" class="editor-subsection-heading">Méret</h3>${field('area','Alapterület (m²)',item.area,'number','required min="1" step="0.1"')}<div id="lot-area-field" class="${item.type==='Ház'?'':'hidden'}">${field('lotArea','Telekméret (m²)',item.lotArea??'','number','min="0.1" step="0.1" '+(item.type==='Ház'?'required':'disabled'))}</div><div class="form-row room-counts" data-room-fields>${field('wholeRooms','Egész szobák száma',roomCounts.wholeRooms??'','number','required min="0" max="1000" step="1"')}${field('halfRooms','Fél szobák száma',roomCounts.halfRooms??'','number','min="0" max="1000" step="1"')}</div></section>`:`<section class="editor-subsection" aria-labelledby="editor-price-heading"><h3 id="editor-price-heading" class="editor-subsection-heading">Ár</h3>${searchBudgetFields(item)}</section><section class="editor-subsection" aria-labelledby="editor-size-heading"><h3 id="editor-size-heading" class="editor-subsection-heading">Méret</h3><div class="form-row search-bounds-row">${field('minArea','Minimum (m²)',item.minArea??'','number','required min="0" step="any"')}${field('maxArea','Maximum (m²)',item.maxArea??'','number','min="1" step="any" placeholder="Nincs maximum"')}</div><div class="form-row" data-room-fields>${roomStepper('minRooms','Minimum szobaszám',item.minRooms,1,'Nincs minimum')}${roomStepper('maxRooms','Maximum szobaszám',item.maxRooms,1,'Nincs maximum')}</div><p id="room-bounds-error" class="location-error editor-field-error" role="alert" tabindex="-1" hidden></p></section>`;
 const amenities=`<section class="editor-subsection" aria-labelledby="editor-comfort-heading"><h3 id="editor-comfort-heading" class="editor-subsection-heading">Kényelem</h3><div id="comfort-options" class="amenity-card-grid${property?'':' search-comfort-options'}"><div id="entity-amenities" class="${item.type==='Ház'?'hidden':''}">${property?nullableAmenity('balcony','Erkély',item.balcony):searchAmenity('balcony','Erkély',item.balcony)}</div>${property?nullableAmenity('airConditioning','Légkondi',item.airConditioning):searchAmenity('airConditioning','Légkondi',item.airConditioning)}<div id="entity-gardens" class="${item.type==='Lakás'?'':'hidden'}">${property?nullableAmenity('privateGarden','Saját kert',item.privateGarden):searchAmenity('privateGarden','Saját kert',item.privateGarden)}</div></div></section>`;
 const description=`<div class="field"><label for="f-description">${property?'Leírás':'Mire vágysz még?'}</label><textarea id="f-description" name="description" maxlength="6000" aria-describedby="description-contact-warning" placeholder="Mesélj egy kicsit többet…">${esc(item.description||'')}</textarea><p id="description-contact-warning" class="description-contact-warning editor-field-error" role="alert" tabindex="-1" hidden></p></div>`;
 const finalFields=property?`${titleField}<div class="field property-photo-field"><div id="property-photo-editor" aria-label="Az ingatlan fényképei"><p role="status">Képfeltöltő betöltése…</p></div><textarea name="images" id="property-images" hidden aria-hidden="true">${esc(Array.isArray(item.images)?item.images.join('\n'):item.images||'')}</textarea></div>${description}`:`${titleField}<div data-residential-fields>${attributeIllustratedChoices('moveIn','Mikor költöznél?',['Rugalmas','Azonnal','3 hónapon belül','6 hónapon belül'],item.moveIn??'',{kind:'moveIn'})}</div>${attributeIllustratedChoices('financing','Finanszírozás',FINANCING_OPTIONS,item.financing??'',{kind:'financing',includeLegacy:false})}${item.financing&&!FINANCING_OPTIONS.includes(item.financing)?`<p id="financing-legacy" class="attribute-help">Korábban megadott érték: ${esc(item.financing)}</p>`:''}${description}`;
 const contents=[...(property?[typeChoice,basics]:[basics,typeChoice]),bounds,`<div data-residential-fields>${property?propertyAttributesEditor(item):searchAttributesEditor(item)}</div><div data-land-fields>${landAttributesEditor(item,property)}</div>`,`<div data-residential-fields>${amenities}${property?propertyAttributesEditor(item,true):searchAttributesEditor(item,true)}</div><div data-land-fields>${landUtilitiesEditor(item,property)}</div>`,finalFields];
 const actions=position=>{const suffix=position==='top'?'-top':'';return `<div class="editor-navigation-actions editor-navigation-${position}">${!inline&&position==='bottom'?'<button class="btn btn-outline" type="button" data-action="editor-cancel">Mégse</button>':''}<div class="editor-step-actions"><button id="editor-back${suffix}" class="btn btn-outline" type="button" data-action="editor-back" hidden>Vissza</button><button id="editor-next${suffix}" class="btn btn-dark" type="button" data-action="editor-next">Tovább ${icon('arrow')}</button><button id="editor-save${suffix}" class="btn btn-dark" type="submit" hidden>${icon('check')}${inline?(model||!property?'Létrehozás':'Tovább a regisztrációhoz'):'Mentés'}</button></div></div>`;};
 const editorMarkup=`<form id="entity-form" class="entity-wizard" data-editing="${editing}" novalidate><nav id="editor-navigation" class="editor-navigation" aria-label="Adatfelvétel lépései"><ol class="editor-progress">${names.map((name,index)=>`<li><button type="button" id="editor-step-button-${index}" data-action="editor-step" data-step="${index}" data-state="${index===0?'current':'upcoming'}" data-editor-state="${index===0?'current':'upcoming'}" aria-label="${esc(name)}" title="${esc(name)}" ${index===0?'aria-current="step"':''} aria-controls="editor-step-${index}"><span class="editor-step-number" aria-hidden="true">${index+1}</span><span class="editor-step-label" data-compact-label="${esc(shortNames[index])}">${esc(name)}</span></button></li>`).join('')}</ol></nav><div id="editor-content" class="editor-content"><header id="editor-header" class="editor-header"><div class="editor-heading-copy"><h2>${property?(id?'Gondoljuk tovább.':'Milyen ingatlanod van?'):'Milyen otthonra vágysz?'}</h2></div><div class="editor-header-actions">${actions('top')}</div>${property?'<p class="modal-description editor-intro-note">A pontos adatok segítenek megtalálni a megfelelő érdeklődőket.</p>':'<p class="modal-description editor-match-note">Nyugodtan add meg, hogy pontosan mit keresel. Nem zárunk ki találatokat csak azért, mert nem egyeznek pontosan az elképzeléseiddel.</p>'}</header>${contents.map((content,index)=>`<section id="editor-step-${index}" class="editor-step${index===3?' editor-attribute-sections':''}" data-editor-step="${index}" aria-labelledby="editor-heading-${index}" ${index===0?'':'hidden'}><h3 id="editor-heading-${index}" class="${index===2||index===3||index===4?'editor-topic-anchor':''}" tabindex="-1">${esc(names[index])}${index===typeStep?requiredMarker('f-type',true):''}</h3>${content}</section>`).join('')}<p id="editor-save-status" class="editor-save-status" role="status" aria-live="polite" hidden></p><aside id="building-help-panel" class="building-help-panel" role="dialog" aria-labelledby="building-help-title" tabindex="-1" hidden><div class="building-help-heading"><h4 id="building-help-title"></h4><button id="building-help-close" type="button" class="icon-button" aria-label="Ismertető bezárása">${icon('close')}</button></div><p id="building-help-content"></p></aside>${actions('bottom')}</div></form>`;
 if(standalone){document.getElementById('app').innerHTML=`<header class="landing-header onboarding-page-header">${siteBrandMarkup()}${model?`<nav aria-label="Fiók">${headerCreditBalanceMarkup(workspaceCacheCurrent()?state:landingSessionState())}${landingAvatarMarkup()}</nav>`:''}</header><main id="onboarding-page" class="onboarding-main"><div class="onboarding-topline">${inline?`${model?`<button type="button" data-action="editor-cancel">← Vissza</button>`:'<a href="#landing" data-action="landing">← Kezdőoldal</a>'}<button type="button" data-action="onboarding-abandon">Piszkozat törlése</button>`:'<button type="button" data-action="editor-cancel">← Vissza</button>'}</div><div class="onboarding-form-shell${editing?' is-editing':''}">${editing?'':`<div class="onboarding-free-label">${property?'Ingyenes hirdetés':'Ingyenes keresői hirdetés'}</div>`}<section class="panel onboarding-editor">${editorMarkup}</section></div></main>`;}else openModal(editorMarkup,true);
 const form=document.getElementById('entity-form');
 const picker=document.getElementById('location-picker'),input=document.getElementById('location-input'),list=document.getElementById('location-options'),chips=document.getElementById('location-chips'),error=document.getElementById('location-error');
 const streetPicker=property?document.getElementById('street-picker'):null,streetInput=property?document.getElementById('f-street'):null,streetList=property?document.getElementById('street-options'):null;
 const originalPropertyLocationId=selected[0]?.id;
 if(property)document.getElementById('f-houseNumber').addEventListener('input',()=>{
  const unchanged=selected[0]?.id===originalPropertyLocationId&&streetInput.value.trim()===String(address.street).trim()&&document.getElementById('f-houseNumber').value.trim()===String(address.houseNumber).trim();
  document.getElementById('f-postalCode').value=unchanged?address.postalCode:'';
 });
 const photoProgress=createPhotoUploadProgress(()=>!photoEditorDisposed&&editorCurrent());editorScope.photoProgress=photoProgress;
 let invalidateAddressCheck=()=>{},addressCheckController=null;
 let photoEditor,photoEditorDisposed=false,photoEditorReady=Promise.resolve(null),locationAutocomplete,streetAutocomplete,locationMap,attributeUi,navUi,persistEditor=()=>{},acceptEditorDraft=()=>{},editingPropertyLocation=property&&(!selected.length||!!draft?.editor?.query),editingPropertyStreet=property&&!address.street.trim();
 const pointUi=property?mountPropertyAddressPointEditor(form,{getLocations:()=>selected,current:editorCurrent,draftId:draft?.id,onChange:()=>{invalidateAddressCheck();persistEditor();}}):null;
 const clearError=()=>{error.textContent='';error.hidden=true;input.setCustomValidity('');input.removeAttribute('aria-invalid');picker.classList.remove('editor-invalid');};
 const closeOptions=()=>{const open=!!(locationAutocomplete?.isOpen()||streetAutocomplete?.isOpen());locationAutocomplete?.close();streetAutocomplete?.close();attributeUi?.close();return open;};
 const selection=createLocationSelection(chips,{compact:!property});
 const drawStreet=()=>{
  if(!property)return;
  const street=streetInput.value.trim(),editing=editingPropertyStreet||!street,summary=document.getElementById('property-street-selected');
  document.getElementById('property-address-fields').hidden=!selected.length;
  document.getElementById('property-street-query').hidden=!editing;summary.hidden=editing;
  summary.innerHTML=street?`<button id="property-street-edit" class="property-selected-location" type="button" aria-label="${esc(street)}: utca szerkesztése"><span>${esc(street)}</span>${icon('edit')}</button>`:'';
 };
 const drawChips=(focusId='')=>{
  if(property){const chosen=selected[0],editing=editingPropertyLocation||!chosen;document.getElementById('property-location-query').hidden=!editing;chips.hidden=editing;chips.innerHTML=chosen?`<button id="property-location-edit" class="property-selected-location" type="button" aria-label="${esc(chosen.label)}: helyszín szerkesztése"><span>${esc(chosen.label)}</span>${icon('edit')}</button>`:'';const help=document.getElementById('location-help');if(help)help.hidden=!!chosen&&!editing;}
  else selection.draw(selected);
  locationMap?.setSelection(selected.map(location=>location.id),focusId?{focusId}:{});drawStreet();pointUi?.sync();
 };
 const invalidateStreet=()=>{invalidateAddressCheck();selectedStreet=null;streetAutocomplete?.close();};
 const chooseEditorLocation=(location,{fromMap=false,ancestorIds=[]}={})=>{
  if(!property&&fromMap){
   const ids=toggleMapLocation(selected.map(chosen=>chosen.id),location.id,{ancestorIds});
   if(!ids){error.textContent=`Legfeljebb ${MAX_SEARCH_LOCATIONS} helyszínt választhatsz.`;error.hidden=false;input.setCustomValidity(error.textContent);return false;}
   selected=ids.map(getLocation);input.value='';clearError();drawChips();closeOptions();persistEditor();if(document.activeElement===input)input.blur?.();return true;
  }
  if(!property&&selected.some(chosen=>chosen.id===location.id))return false;
  if(!property&&selected.length>=MAX_SEARCH_LOCATIONS){error.textContent=`Legfeljebb ${MAX_SEARCH_LOCATIONS} helyszínt választhatsz.`;error.hidden=false;input.setCustomValidity(error.textContent);return false;}
  if(property&&selected[0]?.id!==location.id){pointUi?.clearPoint();invalidateStreet();streetInput.value='';streetInput.setCustomValidity('');editingPropertyStreet=true;document.getElementById('f-postalCode').value='';}
  selected=property?[location]:[...selected,location];if(property)editingPropertyLocation=false;input.value='';clearError();drawChips(location.id);closeOptions();persistEditor();if(property)document.getElementById('property-location-edit')?.focus();else input.focus();return true;
 };
 locationAutocomplete=editorAutocomplete({input,list,container:picker,prefix:'location',asynchronous:inline||typeof model?.findLocations==='function',lookup:(query,options)=>inline?findPublicLocations(query,12,{kind:property?'property':'search',...options}):typeof model?.findLocations==='function'?model.findLocations(query,12,{kind:property?'property':'search',...options}):searchLocations(query,12,{kind:property?'property':'search'}),filter:location=>(property?['city','district']:['city','district','area','neighborhood','street']).includes(location.kind)&&(property||!selected.some(chosen=>chosen.id===location.id)),onInput:clearError,closeAll:closeOptions,emptyMessage:property?'Nincs ilyen település vagy kerület. Próbálj másik nevet.':'Nincs ilyen találat. Próbáld a település, kerület, utca vagy városrész nevét.',onChoose:location=>{
  chooseEditorLocation(location);
 }});
 if(!property)locationMap=mountSearchLocationMap(document.getElementById('search-location-map'),{selectedIds:selected.map(location=>location.id),onSelect:(id,options)=>{const location=getLocation(id);return ['city','district','neighborhood'].includes(location?.kind)?chooseEditorLocation(location,{fromMap:true,ancestorIds:options?.ancestorIds}):false;}});
 if(property)streetAutocomplete=editorAutocomplete({input:streetInput,list:streetList,container:streetPicker,prefix:'street',asynchronous:inline||typeof model?.findStreets==='function',lookup:(query,options)=>selected[0]?(inline?findPublicStreets(query,selected[0].id,12,options):typeof model?.findStreets==='function'?model.findStreets(query,selected[0].id,12,options):[]):[],filter:street=>street.kind==='street'&&!!street.streetName&&!!selected[0]&&street.city===selected[0].city&&(!selected[0].district||street.district===selected[0].district),onInput:()=>{invalidateAddressCheck();selectedStreet=null;editingPropertyStreet=true;document.getElementById('f-postalCode').value='';},closeAll:closeOptions,emptyMessage:'Nincs ilyen közterület a kiválasztott település katalógusában. Ellenőrizd az utcanevet.',onChoose:street=>{
  if(selected[0].id==='city:Budapest'&&street.district){const district=Array.from({length:23},(_value,index)=>getLocation(`district:Budapest:${index+1}`)).find(location=>location?.district===street.district);if(district){selected=[district];drawChips();}}
  invalidateAddressCheck();selectedStreet={id:street.id,streetName:street.streetName,locationId:selected[0].id};streetInput.value=street.streetName;
  const postal=document.getElementById('f-postalCode'),codes=[...new Set((street.postalCodes||[]).filter(code=>/^[0-9]{4}$/.test(String(code))).map(String))];postal.value=codes.length===1?codes[0]:'';
  streetInput.setCustomValidity('');const note=document.getElementById('address-update-note');if(note)note.hidden=!!document.getElementById('f-houseNumber').value.trim();closeOptions();editingPropertyStreet=false;drawStreet();persistEditor();document.getElementById('property-street-edit')?.focus();
 }});
 const dismissOutside=event=>{if(!picker.contains(event.target)){locationAutocomplete.close();if(property&&editingPropertyLocation&&selected.length&&!input.value.trim()){editingPropertyLocation=false;input.value='';clearError();drawChips();}}if(streetPicker&&!streetPicker.contains(event.target)){streetAutocomplete.close();if(editingPropertyStreet&&streetInput.value.trim()){editingPropertyStreet=false;drawStreet();persistEditor();}}if(!chips.contains(event.target))selection.close();};
 document.addEventListener('pointerdown',dismissOutside,true);document.addEventListener('focusin',dismissOutside);
 const retireEditorSession=event=>{
  if(event?.key&&event.key!==API_CONFIG_KEY||document.getElementById('entity-form')!==form||editorScope.session===onboardingSessionKey())return;
  if(!editorScope.model){try{model=getModel();}catch{return;}if(!model)return;editorScope.model=model;editorScope.session=onboardingSessionKey();editorScope.userId=model.userId||null;if(propertyPointPageContext?.form===form&&!propertyPointPageContext.model&&propertyPointPageContext.guestAdoptable){propertyPointPageContext.model=model;propertyPointPageContext.session=editorScope.session;}for(const id of ['editor-save','editor-save-top']){const button=document.getElementById(id);if(button)button.innerHTML=icon('check')+'Létrehozás';}return;}
  cleanupPublicEditor();clearPrivateWorkspace();try{model=getModel();}catch{model=null;}document.getElementById('app').innerHTML='';void render();
 };
 window.addEventListener?.('storage',retireEditorSession);
 const cleanupEditor=()=>{pointUi?.dispose();addressCheckController?.abort();photoEditorDisposed=true;photoProgress.clear();photoEditor?.cleanup();window.removeEventListener?.('storage',retireEditorSession);navUi?.destroy();attributeUi?.destroy();selection.destroy();locationMap?.destroy();locationAutocomplete.dispose();streetAutocomplete?.dispose();document.removeEventListener('pointerdown',dismissOutside,true);document.removeEventListener('focusin',dismissOutside);};
 if(standalone)onboardingCleanup=cleanupEditor;else modalCleanup=cleanupEditor;
 drawChips();
 streetPicker?.addEventListener('click',event=>{if(!event.target.closest('#property-street-edit'))return;editingPropertyStreet=true;drawStreet();streetInput.focus();});
 chips.addEventListener('click',event=>{if(property&&event.target.closest('#property-location-edit')){editingPropertyLocation=true;drawChips();input.focus();return;}const button=event.target.closest('[data-remove-location]');if(!button)return;selected=selected.filter(location=>location.id!==button.dataset.removeLocation);if(property){pointUi?.clearPoint();invalidateStreet();streetInput.value='';editingPropertyStreet=true;document.getElementById('f-postalCode').value='';}drawChips();clearError();persistEditor();selection.focusAfterRemove(input);});
 if(property){const hideStreet=document.getElementById('f-hideStreet'),hideHouse=document.getElementById('f-hideHouseNumber'),houseChoice=document.getElementById('house-number-visibility');const syncPrivacy=()=>{houseChoice.hidden=hideStreet.checked;};hideStreet.addEventListener('change',()=>{if(hideStreet.checked)hideHouse.checked=true;syncPrivacy();persistEditor();});hideHouse.addEventListener('change',()=>{if(!hideHouse.checked)hideStreet.checked=false;syncPrivacy();persistEditor();});if(hideStreet.checked)hideHouse.checked=true;syncPrivacy();}
 let syncBudgetVisibility=()=>{};
 if(!property){
  const publicMaximum=document.getElementById('f-publicMaxPrice'),hide=document.getElementById('f-hideMaxPrice');
  syncBudgetVisibility=()=>{const hidden=hide.checked;document.getElementById('public-max-price-field').hidden=!hidden;document.getElementById('maxPrice-lock').hidden=!hidden;publicMaximum.disabled=!hidden;publicMaximum.required=hidden;if(!hidden)publicMaximum.setCustomValidity('');decorateRequiredFields(document.getElementById('entity-form'));};
  hide.addEventListener('change',()=>{syncBudgetVisibility();persistEditor();});
  bindSearchBudgetHelp(form);
  syncBudgetVisibility();
 }
 guardNonnegativeInputs(document.getElementById('entity-form'));

 const typeInput=document.getElementById('f-type'),typeOptions=document.getElementById('property-type-options'),typeError=document.getElementById('property-type-error');
 let addressType=typeInput.value;
 const updateType=()=>{const typeChanged=addressType!==typeInput.value;addressType=typeInput.value;const land=isLandProperty(typeInput.value),commercial=isCommercialProperty(typeInput.value),rooms=hasRoomParameters(typeInput.value);if(!land)for(const block of form.querySelectorAll('[data-residential-fields]'))for(const control of block.querySelectorAll('input,select,textarea,button'))control.disabled=false;propertyTypes.forEach((type,index)=>document.getElementById(`property-type-${index}`).setAttribute('aria-pressed',String(typeInput.value===type)));if(propertyTypes.includes(typeInput.value)){typeError.hidden=true;typeError.textContent='';typeOptions.removeAttribute('aria-invalid');typeOptions.classList.remove('editor-invalid');}const house=typeInput.value==='Ház',flat=typeInput.value==='Lakás',floorsRelevant=flat||typeInput.value==='Üzlethelyiség';document.getElementById('entity-gardens').classList.toggle('hidden',!flat);document.getElementById('f-privateGarden').disabled=!flat;if(property)for(const control of document.getElementById('privateGarden-group').querySelectorAll('input,button'))control.disabled=!flat;if(property){document.getElementById('f-buildingFloors').disabled=!floorsRelevant;document.getElementById('property-floor-field').disabled=!floorsRelevant;document.getElementById('f-isAttic').disabled=!floorsRelevant;for(const name of ['floor','buildingFloors']){document.getElementById('required-f-'+name).hidden=!flat;document.getElementById(name+'-group').setAttribute('aria-required',String(flat));}for(const name of ['floor','buildingFloors']){const other=document.getElementById(`f-${name}Other`);other.disabled=!floorsRelevant||document.getElementById(`${name}-other-field`).hidden;other.required=!other.disabled;}const lot=document.getElementById('f-lotArea');document.getElementById('lot-area-field').classList.toggle('hidden',!house);lot.disabled=!house;lot.required=house;const star=document.getElementById('required-f-lotArea');if(star)star.hidden=!house;document.getElementById('property-floor-field').classList.toggle('hidden',!floorsRelevant);document.getElementById('f-floor').disabled=!floorsRelevant;}else{const floors=document.getElementById('floors-group');floors.classList.toggle('hidden',house);floors.disabled=house;}document.getElementById('entity-amenities').classList.toggle('hidden',house);for(const name of ['balcony','elevator'])document.getElementById(`f-${name}`).disabled=house;if(property)for(const control of document.getElementById('balcony-group').querySelectorAll('input,button'))control.disabled=house;
  for(const [selector,visible] of [['[data-residential-fields]',!land],['[data-land-fields]',land],['[data-commercial-fields]',commercial],['[data-room-fields]',rooms]])for(const block of form.querySelectorAll(selector)){block.hidden=!visible;if(!visible||selector!=='[data-residential-fields]')for(const control of block.querySelectorAll('input,select,textarea,button'))control.disabled=!visible;}
  names[4]=land?'Közművek':property?'Felszereltség':'Kényelem és felszereltség';const topic=document.getElementById('editor-step-button-4');topic.setAttribute('aria-label',names[4]);topic.title=names[4];const topicLabel=topic.querySelector('.editor-step-label');topicLabel.textContent=names[4];topicLabel.dataset.compactLabel=land?'Közművek':'Kényelem';document.getElementById('editor-heading-4').textContent=names[4];
  if(!rooms){const roomError=document.getElementById('room-bounds-error');if(roomError){roomError.hidden=true;roomError.textContent='';}}const areaLabel=document.querySelector('label[for="f-area"]');if(areaLabel)areaLabel.innerHTML=(land?'Telek mérete (m²)':'Alapterület (m²)')+requiredMarker('f-area',true);pointUi?.sync();if(typeChanged)invalidateAddressCheck();persistEditor();};typeInput.addEventListener('change',updateType);updateType();
 const completedSteps=new Set(draft?.editor?.completedSteps||[]);let currentStep=0;
 const atticControl=document.getElementById('f-isAttic');if(property&&atticControl)atticControl.addEventListener('change',()=>{atticControl.dataset.touched='true';});
 navUi=mountCompactEditorNavigation(form);decorateRequiredFields(form);
 const floorRangeInput=property?document.getElementById('f-floorIsUpperRange'):null;

 const descriptionInput=document.getElementById('f-description'),contactWarning=document.getElementById('description-contact-warning');
 const validateDescription=()=>{const invalid=containsContactDetails(descriptionInput.value);descriptionInput.setCustomValidity(invalid?descriptionContactMessage:'');contactWarning.hidden=!invalid;contactWarning.textContent=invalid?descriptionContactMessage:'';if(invalid)descriptionInput.setAttribute('aria-invalid','true');else descriptionInput.removeAttribute('aria-invalid');return !invalid;};
 descriptionInput.addEventListener('input',validateDescription);descriptionInput.addEventListener('change',validateDescription);validateDescription();
 let roomValidationMessage='';
 const syncRoomReadouts=()=>{if(property)return;for(const [name,empty] of [['minRooms','Nincs minimum'],['maxRooms','Nincs maximum']]){const input=document.getElementById('f-'+name),readout=document.getElementById('f-'+name+'-value');readout.textContent=input.value===''?empty:`${num(Number(input.value))} szoba`;}};
 syncRoomReadouts();
 const titleInput=document.getElementById('f-title');
 const existingAutomaticSearchTitle=!property&&item.title&&[suggestEntityTitle(kind,{...item,locations:selected}),suggestEntityTitle(kind,{...item,locations:selected,publicMaxPrice:item.maxPrice})].includes(item.title);
 let titleGenerated=inline?draft.editor?.titleGenerated===true||!item.title:!id||!item.title||existingAutomaticSearchTitle,generatedTitle=titleInput.value;
 const syncTitle=({fallback=false}={})=>{
  if(titleGenerated&&titleInput.value!==generatedTitle)titleGenerated=false;
  if(!titleGenerated&&!(fallback&&!titleInput.value.trim()))return;
  titleGenerated=true;
  const fields=Object.fromEntries(new FormData(form));if(!property&&(fields.publicMaxPrice===''||!document.getElementById('f-hideMaxPrice').checked))fields.publicMaxPrice=null;
  titleInput.value=suggestEntityTitle(kind,{...fields,locations:selected});generatedTitle=titleInput.value;
 };
 titleInput.addEventListener('input',()=>{titleGenerated=false;});
 titleInput.addEventListener('change',()=>{syncTitle({fallback:true});});
 form.addEventListener('input',event=>{if(event.target!==titleInput)syncTitle();});
 form.addEventListener('change',event=>{if(event.target!==titleInput)syncTitle();});
 persistEditor=()=>{syncTitle();};
 const stepControls=property?[[],['location-input','f-street','f-houseNumber','f-postalCode'],['f-price','f-area','f-lotArea','f-wholeRooms','f-halfRooms'],['f-condition','f-floorOther','f-buildingFloorsOther','f-floor','f-buildingFloors','f-constructionYear-slider','f-constructionYear','f-constructionYearExact','f-view','f-building','f-ceilingHeight'],['f-heatingType','f-insulated','f-energyRating-slider','f-airConditioning','f-solarPanels','f-privateGarden'],['f-title','property-images','f-description']]:[['location-input'],[],['f-minPrice','f-maxPrice','f-publicMaxPrice','f-minArea','f-maxArea','f-minRooms','f-maxRooms'],['f-ceilingHeight'],[],['f-title','f-moveIn','f-financing','f-description']];
 stepControls[3].push(property?'f-maxBuildability-slider':'f-minBuildability-slider',property?'f-maxBuildingHeight':'f-minBuildingHeight');
 if(property)for(const name of ['street','houseNumber','postalCode']){const control=document.getElementById(`f-${name}`);control.addEventListener('input',()=>{invalidateAddressCheck();control.setCustomValidity('');const note=document.getElementById('address-update-note');if(note)note.hidden=!!(document.getElementById('f-street').value.trim()&&document.getElementById('f-houseNumber').value.trim());});}
 const showStep=(index,focus=true)=>{
  currentStep=Math.max(0,Math.min(names.length-1,index));syncTitle({fallback:currentStep===names.length-1});closeOptions();form.setAttribute('data-editor-current-step',String(currentStep));
  names.forEach((name,i)=>{document.getElementById(`editor-step-${i}`).hidden=i!==currentStep;const button=document.getElementById(`editor-step-button-${i}`),status=i===currentStep?'current':completedSteps.has(i)?'completed':'upcoming';button.dataset.state=status;button.dataset.editorState=status;if(i===currentStep)button.setAttribute('aria-current','step');else button.removeAttribute('aria-current');});
  for(const suffix of ['', '-top']){const saveFromTopic=editing&&suffix==='-top';document.getElementById('editor-back'+suffix).hidden=currentStep===0;document.getElementById('editor-next'+suffix).hidden=saveFromTopic||currentStep===names.length-1;document.getElementById('editor-save'+suffix).hidden=!saveFromTopic&&currentStep!==names.length-1;}
  if(currentStep===locationStep)selection.refresh();
  if(focus){if(standalone)window.scrollTo({top:0,behavior:'instant'});else document.querySelector('.modal')?.scrollTo?.({top:0,behavior:'instant'});document.getElementById(`editor-heading-${currentStep}`)?.focus();}
  persistEditor();
 };
 const validateNumbers=()=>{
  if(property){const whole=document.getElementById('f-wholeRooms'),half=document.getElementById('f-halfRooms');whole.setCustomValidity(hasRoomParameters(typeInput.value)&&whole.value!==''&&Number(whole.value||0)+Number(half.value||0)===0?'Adj meg legalább egy egész vagy fél szobát.':'');}
  else{
   for(const [minimum,maximum,label] of [['minPrice','maxPrice','ár'],['minArea','maxArea','alapterület']]){const min=document.getElementById(`f-${minimum}`),max=document.getElementById(`f-${maximum}`);max.setCustomValidity(min.value!==''&&max.value!==''&&Number(min.value)>Number(max.value)?`A maximum ${label} nem lehet kisebb a minimumnál.`:'');}
   const publicMaximum=document.getElementById('f-publicMaxPrice'),actualMaximum=document.getElementById('f-maxPrice'),minimumPrice=document.getElementById('f-minPrice');
   publicMaximum.setCustomValidity(publicMaximum.disabled?'':publicMaximum.value!==''&&actualMaximum.value!==''&&Number(publicMaximum.value)>Number(actualMaximum.value)?'A megjelenített maximum ár nem lehet magasabb a saját maximum áradnál.':publicMaximum.value!==''&&minimumPrice.value!==''&&Number(publicMaximum.value)<Number(minimumPrice.value)?'A megjelenített maximum ár nem lehet kisebb a minimum árnál.':'');
   const min=document.getElementById('f-minRooms'),max=document.getElementById('f-maxRooms');
   roomValidationMessage=hasRoomParameters(typeInput.value)&&min.value!==''&&max.value!==''&&Number(min.value)>Number(max.value)?'A maximum szobaszám nem lehet kisebb a minimumnál.':'';
   if(hasRoomParameters(typeInput.value)&&[min,max].some(control=>control.value!==''&&(!Number.isInteger(Number(control.value))||Number(control.value)<1)))roomValidationMessage='A szobaszám legalább 1, egész szám legyen.';
   const error=document.getElementById('room-bounds-error');if(error){error.hidden=!roomValidationMessage;error.textContent=roomValidationMessage;}
   for(const name of ['minRooms','maxRooms'])document.getElementById('f-'+name+'-value').setAttribute('aria-invalid',String(!!roomValidationMessage));syncRoomReadouts();
  }
 };
 for(const name of property?['wholeRooms','halfRooms']:['minPrice','maxPrice','publicMaxPrice','minArea','maxArea','minRooms','maxRooms']){const control=document.getElementById(`f-${name}`);control.addEventListener('input',validateNumbers);control.addEventListener('change',validateNumbers);}
 const groupFeedback=(name,message)=>{
  const group=name==='type'?typeOptions:document.getElementById(name+'-group'),error=document.getElementById(name==='type'?'property-type-error':name+'-validation-error');
  if(!group||!error)return error;
  error.hidden=!message;error.textContent=message;group.setAttribute('aria-invalid',String(!!message));group.classList.toggle('editor-invalid',!!message);group.setAttribute('aria-describedby',error.id);
  return error;
 };
 const nativeMessage=control=>nativeFormValidationMessage(control);
 const controlFeedback=(control,message)=>{
  const errorId=control.id==='location-input'?'location-error':control.id==='f-description'?'description-contact-warning':null;
  let error=errorId?document.getElementById(errorId):null;
  control.setAttribute('aria-invalid',String(!!message));control.closest('.field')?.classList.toggle('editor-invalid',!!message);
  if(!error)return null;
  if(control.id==='location-input'){error.textContent='';error.hidden=true;return null;}
  error.textContent=message;error.hidden=error.id==='location-error'?false:!message;
  const describedBy=new Set((control.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean));describedBy.add(error.id);control.setAttribute('aria-describedby',[...describedBy].join(' '));
  return error;
 };
 const focusFeedback=(error,control)=>{
  if(control&&control.type!=='hidden'){
   control.focus({preventScroll:true});
   if(error?.textContent){error.scrollIntoView?.({block:'center',behavior:'instant'});return;}
   control.scrollIntoView?.({block:'center',behavior:'instant'});reportInformalValidity(control);
  }else{error?.focus({preventScroll:true});error?.scrollIntoView?.({block:'center',behavior:'instant'});}
 };
 const propertyGroupMessages=()=>{
  if(!property||isLandProperty(typeInput.value))return [];
  const condition=document.getElementById('f-condition'),floor=document.getElementById('f-floor'),total=document.getElementById('f-buildingFloors'),other=name=>document.getElementById(name+'-group').dataset.choiceMode==='other';
  const messages=[['condition',!CONDITION_OPTIONS.includes(normalizeCondition(condition.value))?'Válaszd ki az ingatlan állapotát.':''],['floor',typeInput.value==='Lakás'&&!floor.disabled&&floor.value===''&&!other('floor')?'Válaszd ki, melyik emeleten található az ingatlan.':''],['buildingFloors',typeInput.value==='Lakás'&&!total.disabled&&total.value===''&&!other('buildingFloors')?'Válaszd ki az épület emeleteinek számát.':'']];
  if(!floor.disabled&&floor.value!==''&&total.value!==''&&Number(floor.value)>Number(total.value)&&!(Number(floor.value)===0.5&&Number(total.value)===0))messages[1][1]='Az emelet nem lehet magasabb az épület emeleteinek számánál.';
  return messages;
 };
 const refreshShownFeedback=event=>{
  const control=event.target;
  if(control?.id){const existing=document.getElementById(control.id==='location-input'?'location-error':control.id==='f-description'?'description-contact-warning':control.id+'-validation-error');if(existing?.textContent||control.getAttribute('aria-invalid')==='true')controlFeedback(control,control.disabled||checkInformalValidity(control)?'':nativeMessage(control));}
  for(const input of form.querySelectorAll('input[aria-invalid="true"],select[aria-invalid="true"],textarea[aria-invalid="true"]'))if(input.type!=='hidden'&&(input.disabled||checkInformalValidity(input)))controlFeedback(input,'');
  if(property)for(const [name,message] of propertyGroupMessages()){const error=document.getElementById(name+'-validation-error');if(error?.textContent)groupFeedback(name,message);}
  for(const error of form.querySelectorAll('.editor-field-error')){const nativeId=error.id==='location-error'?'location-input':error.id==='description-contact-warning'?'f-description':error.id.replace(/-validation-error$/,''),input=document.getElementById(nativeId);if(input&&['INPUT','SELECT','TEXTAREA'].includes(input.tagName)&&(input.disabled||checkInformalValidity(input)))controlFeedback(input,'');}
 };
 form.addEventListener('input',refreshShownFeedback);form.addEventListener('change',refreshShownFeedback);form.addEventListener('click',refreshShownFeedback);
 const validateStep=index=>{
  if(index===locationStep){const invalid=!selected.length||!!input.value.trim(),message=invalid?(property?'Add meg, melyik településen található az ingatlan.':'Adj meg legalább egy helyszínt.'):'';error.textContent='';error.hidden=true;input.setCustomValidity(message);if(property){for(const [name,label] of [['street','az utcát, közterületet'],['houseNumber','a házszámot']]){const control=document.getElementById(`f-${name}`);control.setCustomValidity(pointUi.isMap()||control.value.trim()?'':`Add meg ${label}.`);}}}
  if(index===typeStep&&!propertyTypes.includes(typeInput.value)){completedSteps.delete(index);showStep(index,false);focusFeedback(groupFeedback('type','Válassz ingatlantípust.'));return false;}
  if(index===2){validateNumbers();if(!property&&roomValidationMessage){completedSteps.delete(index);showStep(index,false);focusFeedback(document.getElementById('room-bounds-error'));return false;}}
  if(index===5)validateDescription();
  if(index===3&&property&&!isLandProperty(typeInput.value)){
   const errors=propertyGroupMessages();for(const [name,message] of errors)groupFeedback(name,message);
   const invalid=errors.find(([,message])=>message);if(invalid){completedSteps.delete(index);showStep(index,false);focusFeedback(document.getElementById(invalid[0]+'-validation-error'));return false;}
  }
  for(const controlId of stepControls[index]){const control=document.getElementById(controlId);if(!control||control.disabled)continue;if(checkInformalValidity(control)){const existing=document.getElementById(controlId+'-validation-error');if(existing)controlFeedback(control,'');continue;}completedSteps.delete(index);showStep(index,false);focusFeedback(controlFeedback(control,nativeMessage(control)),control);return false;}
  // Location selection is application state, independent of native input requirements.
  if(index===locationStep&&(!selected.length||input.value.trim())){completedSteps.delete(index);showStep(index,false);focusFeedback(null,input);return false;}
  if(index===locationStep&&pointUi?.isMap()&&!pointUi.getPoint()){completedSteps.delete(index);showStep(index,false);focusFeedback(pointUi.showError('Jelöld meg a telek helyét a térképen.'),pointUi.openButton);return false;}
  completedSteps.add(index);return true;
 };
 let validatedAddressKey='',addressVerification=typeof item.addressValidation==='string'&&item.addressValidation?{addressValidation:item.addressValidation,addressValidationExpiresAt:item.addressValidationExpiresAt}:null;
 const currentAddressInput=()=>pointUi.apply({type:typeInput.value,locationId:selected[0]?.id||'',city:selected[0]?.city||'',district:selected[0]?.district||'',street:streetInput?.value.trim()||'',streetId:selectedStreet?.locationId===selected[0]?.id&&selectedStreet?.streetName===streetInput?.value.trim()?selectedStreet.id:null,houseNumber:document.getElementById('f-houseNumber')?.value||'',postalCode:document.getElementById('f-postalCode')?.value||'',...(id?{propertyId:id}:draft?{creationRequestId:draft.creationRequestId||draft.id}:{})});
 const currentAddressKey=()=>JSON.stringify(currentAddressInput());
 invalidateAddressCheck=()=>{if(!property)return;validatedAddressKey='';addressVerification=null;addressCheckController?.abort();completedSteps.delete(locationStep);const status=document.getElementById('property-address-status');if(status)status.hidden=true;};
 const validateAddressStep=async()=>{
  if(!property)return true;
  const key=currentAddressKey();if(key===validatedAddressKey&&(pointUi.isMap()||!addressVerification||Date.parse(addressVerification.addressValidationExpiresAt)>Date.now()+5000))return true;
  const controller=new AbortController();addressCheckController?.abort();addressCheckController=controller;
  const status=document.getElementById('property-address-status');status.hidden=false;status.classList.remove('is-error');status.setAttribute('role','status');status.textContent='Ellenőrizzük a címet…';form.setAttribute('aria-busy','true');
  try{
   const check=editorScope.model?.validatePropertyAddress?.bind(editorScope.model)||validatePublicPropertyAddress;
   if(!check)throw new Error('A cím ellenőrzése most nem érhető el. Próbáld újra.');
   const result=await check({...currentAddressInput(),...(addressVerification||{})},{signal:controller.signal});
   if(controller.signal.aborted||!editorCurrent()||currentAddressKey()!==key)return false;
   const location=getLocation(result.locationId);if(!location)throw new Error('A cím ellenőrzése nem sikerült. Próbáld újra.');
   addressVerification=result.addressValidation?{addressValidation:result.addressValidation,addressValidationExpiresAt:result.addressValidationExpiresAt}:null;
   selected=[location];if(result.noPostalAddress)pointUi.setPoint({latitude:result.mapLatitude,longitude:result.mapLongitude});streetInput.value=result.street||'';document.getElementById('f-houseNumber').value=result.houseNumber;document.getElementById('f-postalCode').value=result.postalCode||'';
   selectedStreet=result.streetId?{id:result.streetId,streetName:result.street,locationId:location.id}:null;editingPropertyStreet=false;editingPropertyLocation=false;validatedAddressKey=currentAddressKey();drawChips();status.hidden=true;return true;
  }catch(error){
   if(controller.signal.aborted||!editorCurrent()||currentAddressKey()!==key||error?.code==='API_READ_CANCELLED')return false;
   completedSteps.delete(locationStep);showStep(locationStep,false);editingPropertyStreet=true;drawStreet();status.hidden=false;status.classList.add('is-error');status.setAttribute('role','alert');status.textContent=error.message||'A helyszín ellenőrzése nem sikerült. Próbáld újra.';if(pointUi.isMap()){status.hidden=true;focusFeedback(pointUi.showError(status.textContent),pointUi.openButton);}else{streetInput.focus();status.scrollIntoView?.({block:'nearest'});}return false;
  }finally{if(addressCheckController===controller){addressCheckController=null;form.removeAttribute('aria-busy');persistEditor();}}
 };
 const goToStep=async index=>{if(form.getAttribute('aria-busy')==='true'||!inline&&!ensureWorkspaceSession())return;if(index>currentStep)for(let step=0;step<index;step++){if(!validateStep(step))return;if(step===locationStep&&property&&currentAddressKey()!==validatedAddressKey&&!await validateAddressStep())return;}if(editorCurrent())showStep(index);};
 names.forEach((name,index)=>document.getElementById(`editor-step-button-${index}`).addEventListener('click',e=>{e.preventDefault();return goToStep(index);}));
 for(const suffix of ['', '-top']){document.getElementById('editor-back'+suffix).addEventListener('click',e=>{e.preventDefault();return goToStep(currentStep-1);});document.getElementById('editor-next'+suffix).addEventListener('click',e=>{e.preventDefault();return goToStep(currentStep+1);});}
 propertyTypes.forEach((type,index)=>document.getElementById(`property-type-${index}`).addEventListener('click',event=>{event.preventDefault();if(currentStep!==typeStep||form.getAttribute('aria-busy')==='true'||!inline&&!ensureWorkspaceSession())return;typeInput.value=type;updateType();}));
 if(inline){
  input.value=draft.editor?.query||'';
  const arrayFields=new Set(['conditions','buildings','constructionAges','views','heatingTypes','floors','parkingTypes',...LAND_SEARCH_FIELDS.filter(name=>name.endsWith('s')),'commercialTypes']);
  // Restore raw input text, including a deliberately cleared numeric field.
  for(const control of form.querySelectorAll('input,select,textarea'))if(control.name&&Object.hasOwn(item,control.name)&&!arrayFields.has(control.name)){
   if(control.type==='checkbox')control.checked=item[control.name]===true||item[control.name]==='true';
   else if(control.type==='radio')control.checked=String(control.value)===String(item[control.name]??'');
   else control.value=Array.isArray(item[control.name])?item[control.name].join('\n'):String(item[control.name]??'');
  }
  updateType();syncBudgetVisibility();
  let currentDraft=draft;acceptEditorDraft=next=>{currentDraft=next;onboardingRenderedDraft=JSON.stringify(next);};acceptEditorDraft(currentDraft);
  persistEditor=()=>{
   if(document.getElementById('entity-form')!==form||form.getAttribute('aria-busy')==='true')return;
   const stored=readEditingOnboardingDraft();if(!stored||stored.id!==currentDraft.id||stored.phase!=='editing'||JSON.stringify(stored)!==JSON.stringify(currentDraft))return;
   syncTitle();
   // A local draft is checkpointed after every successful photo.
   const fields=new FormData(form),data=Object.fromEntries(fields);
   for(const name of arrayFields)data[name]=fields.getAll(name);
   data.balcony=property?nullableFormBoolean(document.getElementById('f-balcony').value):document.getElementById('f-balcony').checked;data.elevator=document.getElementById('f-elevator').checked;
   if(!property){data.hideMaxPrice=document.getElementById('f-hideMaxPrice').checked;data.publicMaxPrice=data.hideMaxPrice?data.publicMaxPrice??null:null;}
   if(!property)for(const name of ['excludeTopFloor','excludeGroundFloorAndBelow','higherFloorWithElevator','airConditioning','privateGarden'])data[name]=fields.has(name);
   if(property){Object.assign(data,addressVerification||{addressValidation:null,addressValidationExpiresAt:null},normalizeConstructionYear({constructionYear:data.constructionYear,constructionYearExact:document.getElementById('f-constructionYearExact').checked}));data.photoCapacity=photoEditor?.getPhotoCapacity()??item.photoCapacity??10;data.images=photoEditor?.getStoredImages()??String(data.images||'').split('\n').filter(Boolean);data.isAttic=!['Lakás','Üzlethelyiség'].includes(typeInput.value)?null:(document.getElementById('f-isAttic').dataset.touched!=='true'&&item.isAttic==null?null:document.getElementById('f-isAttic').checked);data.hideStreet=document.getElementById('f-hideStreet').checked;data.hideHouseNumber=data.hideStreet||document.getElementById('f-hideHouseNumber').checked;for(const name of ['insulated','airConditioning','solarPanels','privateGarden'])data[name]=nullableFormBoolean(data[name]);data.floorIsUpperRange=['Lakás','Üzlethelyiség'].includes(typeInput.value)&&floorRangeInput.value==='true';data.locationId=selected[0]?.id||'';data.streetId=selectedStreet?.id||null;}else data.locationIds=selected.map(location=>location.id);
   Object.assign(data,collectLandFields(form,property,pointUi?pointUi.apply(data):data));
   try{currentDraft=saveOnboardingEditorDraft(updateDraft(currentDraft,{data,step:currentStep,phase:'editing',editor:{query:input.value,streetQuery:streetInput?.value||'',completedSteps:[...completedSteps],locations:selected,titleGenerated,...(property?{floorMode:document.getElementById('floor-group').dataset.choiceMode||'',buildingFloorsMode:document.getElementById('buildingFloors-group').dataset.choiceMode||'',floorOther:document.getElementById('f-floorOther').value,buildingFloorsOther:document.getElementById('f-buildingFloorsOther').value}:{})}}));onboardingRenderedDraft=JSON.stringify(currentDraft);}catch{toast('A piszkozat most nem menthető ebben a böngészőben.',true);}
  };
  form.addEventListener('input',persistEditor);form.addEventListener('change',persistEditor);form.addEventListener('click',persistEditor);
  const previousCleanup=onboardingCleanup;onboardingCleanup=()=>{persistEditor();previousCleanup();};
 }
 if(property&&typeof attachPropertyPhotoEditor==='function'){
  const scopeId=draft?.id||`property:${editorScope.userId}:${id}`;
  photoEditorReady=attachPropertyPhotoEditor(document.getElementById('property-photo-editor'),{scopeId,images:Array.isArray(item.images)?item.images:String(item.images||'').split('\n').filter(Boolean),photoCapacity:item.photoCapacity??10,basePhotoCapacity:editing?(item.photoCapacity??10):10,photoSlots:editing?(item.photoSlots||[]):[],propertyId:id||null,ownerKey:editorScope.userId,allowOwnerChange:!!draft&&!['saving','awaiting-photo-payment','uploading-photos'].includes(draft.phase),onProgress:value=>photoProgress.update(value),onRenew:async(slotId,{requestId,signal}={})=>{if(!editing||!editorCurrent())throw new Error('Ez a hirdetés már nem szerkeszthető.');const financialScope=captureWorkspaceWrite();observeHeaderCreditBalance(state);try{const receipt=await editorScope.model.renewPropertyPhotoSlot(id,slotId,{requestId,signal});if(!currentWorkspaceWrite(financialScope))throw new Error('A munkamenet megváltozott.');retireWorkspaceWriteRead();applyFinancialReceipt(receipt,financialScope,{accountWide:true});state.ledgerLoaded=false;if(!editorCurrent()){workspaceNeedsRefresh=true;scheduleWorkspaceRefresh();throw new Error('A munkamenet megváltozott.');}const renewed=receipt.property;if(!renewed||renewed.id!==id||renewed.ownerId!==editorScope.userId)throw new Error('A fénykép megújításának válasza érvénytelen.');Object.assign(item,renewed);if(state?.properties)state.properties=state.properties.map(property=>property.id===id?{...property,...renewed}:property);return receipt;}catch(error){if(editorCurrent()&&error.status===402)openCreditsNeeded({cost:1,forPhotos:true});throw error;}},cancelUpload:(assetId,options)=>editorScope.model.cancelPropertyPhotoUpload(assetId,options),upload:(bundle,options)=>editorScope.model?.uploadPropertyPhoto?editorScope.model.uploadPropertyPhoto(bundle,options):Promise.reject(new Error('A fájlfeltöltéshez nyisd meg a bejelentkezett API-tesztoldalt.')),isCurrent:()=>!photoEditorDisposed&&editorCurrent(),onChange:value=>{if(!editorCurrent()||photoEditorDisposed)return;document.getElementById('property-images').value=value.images.filter(url=>!String(url).startsWith('blob:')).join('\n');persistEditor();},onError:message=>{if(!editorCurrent())return;const status=document.getElementById('editor-save-status');status.hidden=false;status.classList.add('is-error');status.setAttribute('role','alert');status.textContent=message;}}).then(controller=>{if(photoEditorDisposed||!editorCurrent()){controller.cleanup();return null;}photoEditor=controller;return controller;});
  photoEditorReady.catch(()=>{});
 }
 if(!property)for(const name of ['minRooms','maxRooms']){const control=document.getElementById('f-'+name);if(control.value!==''&&Number.isFinite(Number(control.value))&&Number(control.value)>0)control.value=String(Math.ceil(Number(control.value)));}
 syncRoomReadouts();validateDescription();mountLandControls(form,()=>persistEditor());attributeUi=mountIllustratedAttributes(form,()=>persistEditor(),draft?.editor||{});
 if(!property)for(const button of form.querySelectorAll('button[data-room-stepper]'))button.addEventListener('click',event=>{
  event.preventDefault();if(form.getAttribute('aria-busy')==='true'||document.getElementById('entity-form')!==form)return;
  const control=document.getElementById(`f-${button.dataset.roomField}`),value=Number(control.value),up=Number(button.dataset.roomStepper)>0;
  control.value=up?String(control.value===''||!Number.isFinite(value)||value<1?1:Math.floor(value)+1):control.value===''||!Number.isFinite(value)||value<=1?'':String(Math.max(1,Math.ceil(value)-1));
  syncRoomReadouts();validateNumbers();syncTitle();persistEditor();
 });
 showStep(property&&!propertyTypes.includes(typeInput.value)?typeStep:draft?.step??options.step??0,false);
 if(property&&draft&&onboardingAddressError?.draftId===draft.id){const note=document.getElementById('property-address-status');showStep(locationStep,false);note.hidden=false;note.classList.add('is-error');note.setAttribute('role','alert');note.textContent=onboardingAddressError.message;onboardingAddressError=null;document.getElementById('f-houseNumber').focus();}
 form.addEventListener('submit',async e=>{e.preventDefault();if(currentStep<names.length-1&&!editing)return goToStep(currentStep+1);if(form.getAttribute('aria-busy')==='true'||onboardingSaving||!editorCurrent()||!inline&&busy)return;syncTitle({fallback:true});for(let step=0;step<names.length;step++)if(!validateStep(step))return;
  if(property&&!await validateAddressStep())return;
  if(property){try{await photoEditorReady;await photoEditor?.flush?.();await photoEditor?.validateForSave?.();if(!editorCurrent())return;}catch(error){if(error?.photoSelection)return;const status=document.getElementById('editor-save-status');if(editorCurrent()){status.hidden=false;status.classList.add('is-error');status.setAttribute('role','alert');status.textContent=error.message;}return;}}
  const formData=new FormData(form),data=Object.fromEntries(formData);data.balcony=property?nullableFormBoolean(data.balcony):formData.has('balcony');data.elevator=formData.has('elevator');if(property){Object.assign(data,addressVerification||{addressValidation:null,addressValidationExpiresAt:null},normalizeConstructionYear({constructionYear:data.constructionYear,constructionYearExact:document.getElementById('f-constructionYearExact').checked}));data.isAttic=!['Lakás','Üzlethelyiség'].includes(data.type)?null:(document.getElementById('f-isAttic').dataset.touched!=='true'&&item.isAttic==null?null:document.getElementById('f-isAttic').checked);data.hideStreet=document.getElementById('f-hideStreet').checked;data.hideHouseNumber=data.hideStreet||document.getElementById('f-hideHouseNumber').checked;data.address=item.address??'';for(const name of ['street','houseNumber','postalCode'])data[name]=String(data[name]??'').trim();data.streetId=selectedStreet&&selectedStreet.locationId===selected[0].id&&selectedStreet.streetName===data.street?selectedStreet.id:null;data.locationId=selected[0].id;data.city=selected[0].city;data.district=selected[0].district||'';data.lotArea=data.type==='Ház'&&data.lotArea!==''&&data.lotArea!=null?Number(data.lotArea):null;data.floor=['Lakás','Üzlethelyiség'].includes(data.type)&&hasAttribute(data.floor)?Number(data.floor):null;data.floorIsUpperRange=['Lakás','Üzlethelyiség'].includes(data.type)&&floorRangeInput.value==='true';data.buildingFloors=['Lakás','Üzlethelyiség'].includes(data.type)&&hasAttribute(data.buildingFloors)?Number(data.buildingFloors):null;if(data.type==='Ház'){data.balcony=false;data.elevator=false;}data.parkingTypes=[...formData].filter(([name])=>name==='parkingTypes').map(([,value])=>value);data.wholeRooms=Number(data.wholeRooms);data.halfRooms=Number(data.halfRooms);data.rooms=data.wholeRooms+data.halfRooms/2;for(const name of ['insulated','airConditioning','solarPanels','privateGarden'])data[name]=nullableFormBoolean(data[name]);data.images=String(data.images||'').split('\n').map(x=>x.trim()).filter(Boolean);data.photoCapacity=photoEditor?.getPhotoCapacity()??item.photoCapacity??10;}else{data.hideMaxPrice=document.getElementById('f-hideMaxPrice').checked;if(!data.hideMaxPrice)data.publicMaxPrice=null;for(const name of ['excludeTopFloor','excludeGroundFloorAndBelow','higherFloorWithElevator','airConditioning','privateGarden'])data[name]=formData.has(name);data.financing=String(data.financing??'');data.locationIds=selected.map(x=>x.id);data.city=selected[0].city;data.districts=selected.filter(x=>x.district).map(x=>x.district);for(const key of ['minPrice','publicMaxPrice','minRooms','maxArea','maxRooms'])data[key]=data[key]===''||data[key]==null?null:Number(data[key]);for(const key of ['conditions','buildings','constructionAges','views','heatingTypes','floors'])data[key]=[...formData].filter(([name])=>name===key).map(([,value])=>key==='floors'?Number(value):value);data.ceilingHeight=data.ceilingHeight||'';if(data.type==='Ház'){data.atticPreference='';data.floors=[];data.balcony=false;data.elevator=false;data.excludeTopFloor=false;data.excludeGroundFloorAndBelow=false;data.higherFloorWithElevator=false;}if(data.type!=='Lakás'){data.privateGarden=false;}}Object.assign(data,collectLandFields(form,property,pointUi?pointUi.apply(data):data));if(inline){persistEditor();const latest=readOnboardingDraft();if(!latest||latest.id!==draft.id||latest.phase!=='editing'||JSON.stringify(latest)!==onboardingRenderedDraft)return;const completed=updateDraft(latest,{data,step:names.length-1,editor:{query:'',completedSteps:names.map((_name,index)=>index),locations:selected}});onboardingSaveError='';if(model){acceptEditorDraft(saveOnboardingEditorDraft(completed));return completeOnboardingDraft({editorScope:{...editorScope,form,current:editorCurrent,photoEditor}});}saveDraft(prepareDraftForAuth(completed));cleanupPublicEditor();authMode='register';routeLocation.hash='register';authPage();return;}return run(async release=>{
  const status=document.getElementById('editor-save-status'),saveButtons=['editor-save','editor-save-top'].map(id=>document.getElementById(id)),saveLabels=saveButtons.map(button=>button.innerHTML);
  form.inert=true;form.setAttribute('aria-busy','true');for(const button of saveButtons){button.disabled=true;button.textContent='Mentés…';}status.hidden=false;status.classList.remove('is-error');status.setAttribute('role','status');status.textContent=property&&model.mode==='api'?'A cím ellenőrzése és mentése folyamatban…':'Mentés folyamatban…';
  try{
   if(!editorCurrent()||editorScope.userId&&state?.user?.id!==editorScope.userId)return;const scope=captureWorkspaceWrite();
   if(property&&photoEditor){
    await photoEditor.setOwnerKey(scope.userId);
    const plan=await photoEditor.validateForSave();
    if(plan.cost>0&&scope.model.mode==='api'){
     const previousDraft=readOnboardingDraft(),storedUrls=new Set(Array.isArray(item.images)?item.images:[]);
     const reservation=await scope.model.saveEntity('property',{...data,images:photoEditor.getStoredImages().filter(url=>storedUrls.has(url)),photoCapacity:plan.photoCapacity,photoPurchaseCredits:plan.cost},id);
     if(!editorCurrent()||!currentWorkspaceWrite(scope))return;
     const purchaseId=reservation.pendingPhotoPurchaseIds?.[0];
     if(purchaseId){
      if(JSON.stringify(readOnboardingDraft())!==JSON.stringify(previousDraft))throw new Error('A piszkozat időközben másik lapon megváltozott. A hirdetés módosításait elmentettük.');
      let paymentDraft=createDraft('property',data,{editor:{locations:selected,titleGenerated:false,completedSteps:names.map((_name,index)=>index)}});
      paymentDraft=prepareDraftSave(prepareDraftForAuth(paymentDraft),{id:scope.userId},{photoTerms:{photoCapacity:plan.photoCapacity,photoPurchaseCredits:plan.cost}});
      paymentDraft=acknowledgeDraftCreation(paymentDraft,id,{purchaseId,property:reservation,photoScopeId:`property:${scope.userId}:${id}`,editingExisting:true});
      saveDraft(paymentDraft);photoProgress.clear();cleanupPublicEditor();ownedEditorContext=null;routeLocation.hash='onboarding';return await completeOnboardingDraft();
     }
     await photoEditor.setActivePhotoRights(reservation);
    }else if(scope.model.mode==='api')await photoEditor.setActivePhotoRights(item);
    Object.assign(data,await photoEditor.prepareForSave({propertyId:id}));if(!editorCurrent()||!currentWorkspaceWrite(scope))return;
   }
   if(property)photoProgress.saving();
   const saved=await scope.model.saveEntity(kind,data,id,property?{enforceAddressValidation:true,isCurrent:()=>editorCurrent()&&currentWorkspaceWrite(scope)}:undefined);
   if(property&&currentWorkspaceWrite(scope)){await photoEditor?.commit().catch(()=>{});if(photoCapacityCost(item.photoCapacity??10,saved.photoCapacity??data.photoCapacity??10)>0){try{const latest=await scope.model.getState({includeLedger:false,includeDecisions:false});if(currentWorkspaceWrite(scope)&&latest.user?.id===scope.userId&&state)state={...state,credits:latest.credits};}catch{workspaceNeedsRefresh=true;}}}
   if(!release()||!currentWorkspaceWrite(scope))return;const interrupted=retireWorkspaceWriteRead(),beforeCriteria=recommendationScopeFor(state),accepted=adoptOwnedEntityReceipt(kind,saved,scope,id),activeEdited=accepted&&sameActive(state.active,{kind,id:saved.id}),criteriaEdited=activeEdited&&beforeCriteria!==recommendationScopeFor(state);
   if(activeEdited)observeActiveProfile(state,model,onboardingSessionKey());if(criteriaEdited){resetRecommendations();recommendationScope=recommendationScopeFor(state);markDiscoveryStale();}
   const originForm=document.getElementById('entity-form')===form,returnEditor=originForm&&release.sameView();
   if(originForm&&(!standalone||returnEditor)){if(standalone){cleanupPublicEditor();ownedEditorContext=null;}else closeModal();}
   if(returnEditor&&standalone){const destination=options.editorContext?.returnRoute||'#'+(property?'properties':'searches');await setEditorDestination(destination,options.editorContext?.publicReturn);await render();toast('A módosításokat elmentettük.');return;}
   if(originForm&&typeof options.afterSave==='function'){await options.afterSave(saved);return;}
   if(!accepted||interrupted&&!release.sameView()){if(await render({preserve:true})===false)return;}
   else if(release.sameView()&&originForm){if(isPublicListing())await publicListingPage({refresh:true});else if(criteriaEdited&&page==='discover'&&tab==='recommended'){await refillRecommendations({force:true});await repaintCachedDiscovery({refill:false});}else paintWorkspaceWrite(scope,release);}
   if(!originForm||isMapSearch()||isMapView()||isPublicLanding()||isPublicListing()||isOnboarding())return;
   if(!id&&kind==='search'){toast('A keresésedet elmentettük.');if(!feedbackPrompt&&!deferredFeedbackPrompt)openSearchCreated(saved);}else toast(id?'A módosításokat elmentettük.':'Elkészült az új profilod. Aktiváld a felfedezéshez.');
  }catch(error){
   if(property&&editorCurrent()&&(error.addressValidation||['PROPERTY_ADDRESS_INVALID','PROPERTY_ADDRESS_RECHECK'].includes(error.code))){
    invalidateAddressCheck();showStep(locationStep,false);const note=document.getElementById('property-address-status');note.hidden=false;note.classList.add('is-error');note.setAttribute('role','alert');note.textContent=error.message||'Ellenőrizd újra a pontos címet.';document.getElementById('f-houseNumber').focus();return;
   }
   if(document.getElementById('entity-form')===form){status.hidden=false;status.classList.add('is-error');status.setAttribute('role','alert');status.textContent=`A mentés nem sikerült. ${error.message||'Próbáld újra.'}`;status.scrollIntoView?.({block:'nearest'});}
   if(property&&editorCurrent()&&error.status===402)openCreditsNeeded({cost:photoEditor?.getPlan().cost||1,forPhotos:true});
   throw error;
  }finally{photoProgress.clear();if(document.getElementById('entity-form')===form){form.inert=false;form.removeAttribute('aria-busy');saveButtons.forEach((button,index)=>{button.disabled=false;button.innerHTML=saveLabels[index];});}}
 });});
}
function openSearchCreated(search){openModal(`<div class="eyebrow">Sikeres mentés</div><h2>Elkészült a keresésed.</h2><p class="modal-description">Elmentettük a(z) <strong>${esc(search.title)}</strong> keresésedet. Fedezd fel a feltételeidnek megfelelő ingatlanokat! A gombbal ezt a keresést aktiválod.</p><div class="modal-actions search-created-actions"><button class="btn btn-outline" data-action="close">Később</button><button class="btn btn-orange" data-action="discover-search" data-id="${esc(search.id)}">${icon('compass')}Ingatlanok felfedezése</button></div>`);}
function openDetails(){if(!discoveryReady||!ensureWorkspaceSession()){updateWorkspaceStatus();return;}if(feed[0])openListingDetails(feed[0],'discover');}
function matchContactMethodsMarkup(partner){
 if(!partner)return '';
 return `<div class="matched-contact-methods">${partner.phone?`<a class="matched-contact-method" href="tel:${esc(partner.phone)}">${icon('phone')}<span><small>Telefon</small><strong>${esc(partner.phone)}</strong></span>${icon('arrow')}</a>`:''}${partner.email?`<a class="matched-contact-method" href="mailto:${esc(partner.email)}">${icon('mail')}<span><small>E-mail</small><strong>${esc(partner.email)}</strong></span>${icon('arrow')}</a>`:''}</div>`;
}
let ownerPopupContext=null;
function ownerPopupCurrent(context=ownerPopupContext){
 return !!context&&context===ownerPopupContext&&context.model===model&&context.session===onboardingSessionKey()&&context.route===routeLocation.hash&&context.active===JSON.stringify(state?.active||null)&&document.querySelector('.modal')===context.modal&&!context.controller?.signal.aborted;
}
function ownerPopupMarkup(context,{loading=false,error=false}={}){
 const partner=context.match?.partner,known=!!partner,name=known?partner.name:context.name,type=normalizeAccountType(known?partner.accountType:context.accountType);
 return `<section class="person-info-popup${known?'':' public-listing-private-author'}"><h2 id="person-info-heading" class="person-info-name">${accountTypeIconMarkup({ownerAccountType:type})}<span>${esc(name||'Hirdető')}</span></h2><p class="contact-person-type">${type==='agent'?'Ingatlanközvetítő':'Magánszemély'}</p>${loading?'<p class="detail-copy" role="status">A felhasználó adatainak betöltése…</p>':error?'<p class="notice" role="alert">Az adatokat most nem sikerült betölteni.</p><div class="modal-actions"><button type="button" class="btn btn-outline" data-action="owner-popup-retry">Újrapróbálom</button></div>':known?`${matchContactMethodsMarkup(partner)}<div class="modal-actions"><button type="button" class="btn btn-dark" data-action="owner-popup-open-chat" data-id="${esc(context.match.id)}">${icon('chat')}Üzenet küldése</button></div>`:`<p class="notice">${icon('lock')}${esc(name||'A hirdető')} elérhetőségei jelenleg rejtve vannak. Ha fel szeretnéd venni vele a kapcsolatot, küldj neki egy kapcsolatfelvételi kérelmet, vagy ha már kaptál tőle ilyet, fogadd azt el.</p><div class="modal-actions"><button type="button" class="btn btn-outline" data-action="close">Bezárás</button></div>`}</section>`;
}
function paintOwnerPopup(context,options={}){
 if(!ownerPopupCurrent(context))return;
 const content=document.getElementById('person-info-content');if(content)content.innerHTML=ownerPopupMarkup(context,options);
}
function createOwnerPopup({name='',accountType='private',kind='',key='',match=null,returnRequest=null}={}){
 const context={name,accountType,kind,key,match,model,session:onboardingSessionKey(),route:routeLocation.hash,active:JSON.stringify(state?.active||null),controller:typeof AbortController==='function'?new AbortController():null,modal:null};
 openModal(`<div id="person-info-content">${ownerPopupMarkup(context,{loading:hasVerifiedSession()&&!match&&!!key})}</div>`);
 context.modal=document.querySelector('.modal');ownerPopupContext=context;context.modal?.setAttribute('aria-labelledby','person-info-heading');
 const returnVersion=notificationViewVersion,returnGeneration=returnRequest?recommendationGeneration:null;
 const cleanup=modalCleanup;modalCleanup=reason=>{cleanup?.(reason);context.controller?.abort();if(ownerPopupContext===context)ownerPopupContext=null;if(reason==='dismiss'&&returnRequest&&notificationViewVersion===returnVersion+1&&recommendationGeneration===returnGeneration)resumeIncomingRequestInfo(returnRequest,notificationViewVersion);};
 return context;
}
async function loadOwnerPopup(context){
 if(!ownerPopupCurrent(context)||!context.model||context.model.verificationRequired||!context.key||typeof context.model.getListingConnection!=='function')return;
 paintOwnerPopup(context,{loading:true});
 try{
  const connection=await context.model.getListingConnection(context.kind,context.key,context.controller?{signal:context.controller.signal}:{});
  if(!ownerPopupCurrent(context))return;
  if(connection?.connected===true){context.match={id:connection.matchId,partner:connection.contact,property:connection.property,search:connection.searchRequest,counterpartKind:context.kind};}
  paintOwnerPopup(context);
 }catch(error){
  if(!ownerPopupCurrent(context)||error.code==='API_READ_CANCELLED')return;
  if(hosted&&error.status===401){await expireSession(error.message);return;}
  paintOwnerPopup(context,{error:true});
 }
}
async function openOwnerInfo(target){
 if(busy||model&&!ensureWorkspaceSession())return;
 const data=target?.dataset||{},view=currentListingConnectionView(publicListingView)?publicListingView:null;
 let kind=data.ownerKind||'',key=data.ownerKey||'',name=data.ownerName||'',accountType=data.ownerAccountType||'private';
 if(view&&(!key||key===view.detail.key)&&(!kind||kind===view.detail.kind)){
  kind=view.detail.kind;key=view.detail.key;name=name||view.detail.ownerFirstName||view.detail.listing?.ownerFirstName||'Hirdető';accountType=view.detail.ownerAccountType||view.detail.listing?.ownerAccountType||accountType;
 }
 const sameDetail=!!view&&view.detail.kind===kind&&view.detail.key===key,pendingDetail=sameDetail&&listingConnectionRequest?.view===view;
 const receipt=sameDetail?publicListingContactConnection(view):null,detailKnown=sameDetail&&(view.context?.unavailableReason==='own_listing'||view.connectionChecked&&!view.connectionError||receipt?.connected===true);
 const cached=workspaceCacheCurrent()&&!pendingDetail&&!detailKnown?matches.find(match=>match?.partner&&(data.ownerMatchId?match.id===data.ownerMatchId:key&&match[kind]?.publicListingKey===key)):null;
 const match=receipt?.connected&&{id:receipt.matchId,partner:receipt.contact,property:receipt.property,search:receipt.searchRequest,counterpartKind:kind}||cached||null;
 const context=createOwnerPopup({name,accountType,kind,key:listingHref(kind,key)?key:'',match,returnRequest:incomingRequestOwnerReturn(target)});
 if(context.match||!context.model||!context.key){paintOwnerPopup(context);return;}
 if(view&&view.detail.kind===kind&&view.detail.key===key&&view.context?.unavailableReason==='own_listing'){paintOwnerPopup(context);return;}
 if(view&&view.detail.kind===kind&&view.detail.key===key&&listingConnectionRequest?.view===view){
  await listingConnectionRequest.promise;
  if(!ownerPopupCurrent(context))return;
  const connection=publicListingContactConnection(view);
  if(connection?.connected===true)context.match={id:connection.matchId,partner:connection.contact,property:connection.property,search:connection.searchRequest,counterpartKind:kind};
  paintOwnerPopup(context,{error:!!view.connectionError});return;
 }
 if(view&&view.detail.key===key&&view.connectionChecked&&!view.connectionError){paintOwnerPopup(context);return;}
 await loadOwnerPopup(context);
}
function openContact(id,providedMatch=null){
 const match=providedMatch?.id===id?providedMatch:workspaceCacheCurrent()?matches.find(value=>value.id===id):null;
 if(!match?.partner||model&&!ensureWorkspaceSession())return;
 const counterpart=matchCounterpart(match);
 createOwnerPopup({name:match.partner.name,accountType:match.partner.accountType,kind:counterpart.kind,key:counterpart.entity?.publicListingKey||'',match});
}
async function openOwnerPopupChat(id){
 const context=ownerPopupContext;if(busy||!ownerPopupCurrent(context)||!ensureWorkspaceSession()||context.match?.id!==id)return;
 const match=context.match,kind=context.kind==='property'?'search':context.kind==='search'?'property':matchOwnProfile(match).kind,profile=match[kind];
 if(!profile?.id)return;
 await run(async release=>{
  let snapshot=workspaceCacheCurrent()?state:landingSessionState();
  const findOwned=value=>(kind==='property'?value?.properties:value?.searches)?.find(item=>item.id===profile.id&&item.ownerId===value?.user?.id&&!item.archived);
  let own=findOwned(snapshot);
  if(!own){snapshot=await context.model.getState({includeLedger:false,includeDecisions:false});if(!ownerPopupCurrent(context)||!release())return;own=findOwned(snapshot);}
  if(!own)throw new Error('A beszélgetéshez tartozó saját profil már nem választható ki.');
  if(!ownerPopupCurrent(context)||!release())return;
  state=snapshot;workspaceCacheModel=context.model;workspaceCacheSession=context.session;
  if(!sameActive(state.active,{kind,id:own.id})){
   await activateProfile(kind,own.id,{owner:context.model,session:context.session,snapshot});
   if(model!==context.model||onboardingSessionKey()!==context.session||routeLocation.hash!==context.route||document.querySelector('.modal')!==context.modal||!release())return;
   adoptAcknowledgedActiveProfile(kind,own.id);retireActiveConversations();markDiscoveryStale();
  }
  if(model!==context.model||onboardingSessionKey()!==context.session||!release())return;
  release.closeModal();await openConversation(id);
 });
}
function celebrate(m,{publicListing=false}={}){if(!m?.partner)return;openModal(`<div id="match-celebrate" class="match-celebrate" ${matchSeenAttributes(m)}><div class="eyebrow">Kapcsolat az otthonhoz</div><div class="match-connection-art"><span class="avatar">${esc(state.user.avatar||initials(state.user.name))}</span>${icon('contact')}<span class="avatar photo">${esc(m.partner.avatar||initials(m.partner.name))}</span></div><h2>Kölcsönös az érdeklődés!</h2><p>Beszéljétek meg a következő lépést!</p>${matchContactMethodsMarkup(m.partner)}<div class="match-celebrate-actions"><button class="btn btn-orange" data-action="${publicListing?'public-listing-open-chat':'open-chat'}" data-id="${esc(m.id)}">${icon('chat')}Üzenet küldése</button><button class="btn btn-outline" data-action="close">${publicListing?'Bezárás':'Felfedezek tovább'}</button></div></div>`)}


async function decide(liked,{gesture=null}={}){
 if(isEmailAccountRoute()||emailVerificationPending()||isOnboarding()||isMapSearch()||isMapView()||isPublicLanding()||isPublicListing()||['#login','#register'].includes(routeLocation.hash)||feedbackPrompt||deferredFeedbackPrompt||busy||activeEntity()?.paused||!discoveryReady||!model||!ensureWorkspaceSession())return;
 if(useDeferredExactRecommendations()){await repaintCachedDiscovery();toast('Új tökéletes egyezések érkeztek. Először ezeket mutatjuk.');return;}
 const candidate=feed[0];if(!candidate||gesture&&!discoveryGestureCurrent(gesture))return;
 if(candidate.myDecision==='passed'){if(!liked){resetDiscoveryDrag();await skipRejectedRecommendation();}else await changeRequestDecision(candidate.kind,candidate.id,'reconsider',{gesture});return;}
 if(liked&&state.credits<currentLikeCost()){resetDiscoveryDrag();if(gesture){gesture.card.style.transform='';gesture.card.style.opacity='';}openCreditsNeeded();return;}
 resetDiscoveryDrag({preserve:!!gesture});
 const scope={...captureDecisionScope(candidate),decisionLiked:liked},originModal=document.querySelector('.modal'),presentation=++discoveryDecisionSequence;
 let motion=null;
 try{await run(async release=>{
  motion=startDiscoveryExit(liked);
  let result;
  try{result=await submitInterestDecision(candidate,liked,{resolveMatch:false,...(recommendationReview&&candidate.publicListingKey?{listingKey:candidate.publicListingKey}:{})},release);}
  catch(error){
   if(![400,404,409,410].includes(error.status)||!currentDecisionScope(scope,{criteria:true,view:true})||!release())throw error;
   // A definite validation rejection may mean the queued listing changed or
   // a new exact match appeared. Reconcile this feed once; never replay the
   // user's decision against the replacement card or an uncertain POST.
   cancelWorkspaceRead();resetRecommendations();recommendationScope=recommendationScopeFor(state);markDiscoveryStale();if(error.code==='LISTING_PAUSED')await render({preserve:true});else await refillRecommendations({force:true});toast(error.message||'Az ajánlat időközben megváltozott.',true);return;
  }
  if(motion)await motion.finished;
  if(!result||!release()||!applyDecisionReceipt(result,scope))return;
  consumeDiscoveryPair(candidate);imageIndex=0;
  if(!currentDecisionScope(scope,{criteria:true,view:true})||page!=='discover')return;
  // Retire a refresh started before this acknowledged decision. Its older
  // account/feed snapshot must not restore the card or pre-charge balance.
  cancelWorkspaceRead();workspaceLoading=false;workspaceError='';
  if(originModal&&document.querySelector('.modal')===originModal)closeModal(true);
  acceptFeedbackPrompt(normalizeFeedbackPrompt(result.feedbackPrompt));await repaintCachedDiscovery({animate:true});
  if(!currentDecisionScope(scope,{view:true})||document.querySelector('.modal')&&document.querySelector('.modal')!==originModal||feedbackPrompt||deferredFeedbackPrompt)return;
  const match=await resolveDecisionMatch(result,scope);if(presentation!==discoveryDecisionSequence||!currentDecisionScope(scope,{view:true}))return;
  if(match)celebrate(match);else showDiscoveryInterestFeedback(candidate,liked);
 });}finally{
  if(motion&&discoveryMotion===motion)cancelDiscoveryMotion();
  if(gesture){gesture.card.style.transform='';gesture.card.style.opacity='';}
 }
}
async function changePage(next,{preserveCurrent=false}={}){if(feedbackPrompt||!ensureWorkspaceSession())return false;setRequestMenuExpanded(['incoming','outgoing'].includes(next));if(preserveCurrent&&next===page){imageIndex=0;return await render({preserve:true});}if(next==='messages')return await openMessagesList();retireChatComposer();chatId=null;chatReadAttemptScope='';chatReadAttemptedIds.clear();notificationViewVersion++;closeModal();document.getElementById('sidebar')?.classList.remove('open');page=next;imageIndex=0;routeLocation.hash=next;if(page==='discover')discoveryReady=false;paintCachedWorkspace();window.scrollTo({top:0,behavior:'instant'});return await render({reuse:true,preserve:true});}
document.addEventListener('keydown',event=>{if(event.key==='Escape')for(const wrapper of document.querySelectorAll('.advertiser-info.help-visible'))closeAccountTypeHelp(wrapper);});
window.addEventListener?.('resize',()=>{for(const wrapper of document.querySelectorAll('.advertiser-info.help-visible'))positionAccountTypeHelp(wrapper);},{passive:true});
document.addEventListener('scroll',()=>{for(const wrapper of document.querySelectorAll('.advertiser-info.help-visible'))positionAccountTypeHelp(wrapper);},{passive:true,capture:true});
// Follow genuine public URLs without restarting the current application. Modified
// clicks retain normal browser behavior for sharing or opening a separate tab.
document.addEventListener('click',event=>{
 if(event.defaultPrevented||event.button>0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
 const anchor=event.target.closest?.('a[href]');
 if(!anchor||anchor.dataset?.action||anchor.dataset?.page||anchor.getAttribute?.('target')==='_blank'||anchor.hasAttribute?.('download'))return;
 const href=anchor.getAttribute?.('href'),listing=parsePublicListingRoute(href||'');
 if(!listing||!String(href).startsWith('/'))return;
 event.preventDefault();if(!pushListingNavigation(listing.kind,listing.key))return;void render({reuse:true});window.scrollTo?.({top:0,behavior:'instant'});
});
document.addEventListener('click',async e=>{dismissNotificationsPopup(e.target);dismissWorkspaceMenus(e.target);for(const help of document.querySelectorAll('.advertiser-info.help-visible'))if(!help.contains(e.target))closeAccountTypeHelp(help);const target=e.target.closest('[data-page],[data-action]');if(!target)return;if(e.button>0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey){const anchor=e.target.closest?.('a[href]');if(anchor&&(parsePublicListingRoute(anchor.getAttribute?.('href'))||parseMessagesRoute(anchor.getAttribute?.('href'))?.id))return;}if(!['disconnect','landing','landing-map','auth-mode','account-type-info','public-listing-contact-info','public-listing-retry','public-listing-map','public-listing-back','listing-map-back','listing-map-retry'].includes(target.dataset.action)&&!ensureWorkspaceSession())return;if(feedbackPrompt&&!['feedback-answer','disconnect'].includes(target.dataset.action))return;if(target.dataset.page){e.preventDefault();await changePage(target.dataset.page);return;}const {action,kind,id}=target.dataset;switch(action){case'email-code-paste':await pasteEmailCode();break;case'email-code-resend':await resendEmailCode(target);break;case'email-settings-retry':await loadOwnerEmailSettings({retry:true});break;case'email-resend-verification':await resendOwnerEmailVerification(target);break;case'decision-change':e.preventDefault();await changeRequestDecision(kind,id,target.dataset.change,{expectedSourceId:target.dataset.decisionId||null});break;case'review-rejected':e.preventDefault();await startRejectedReview();break;case'review-rejected-next':e.preventDefault();await skipRejectedRecommendation();break;case'discovery-share':e.preventDefault();await shareDiscoveryListing(kind,id);break;case'discovery-alert-toggle':e.preventDefault();await toggleDiscoveryAlerts(kind,id,target.dataset.enabled==='true');break;case'account-type-info':e.preventDefault();toggleAccountTypeHelp(target);break;case'public-listing-retry':e.preventDefault();await publicListingPage({refresh:true});break;case'public-listing-profiles':e.preventDefault();await openListingProfiles();break;case'public-listing-profiles-more':e.preventDefault();await loadListingProfiles(listingProfilePicker,true);break;case'public-listing-profiles-retry':e.preventDefault();await loadListingProfiles(listingProfilePicker,false);break;case'public-listing-select-profile':e.preventDefault();await selectListingProfile(kind,id);break;case'public-listing-new-profile':e.preventDefault();openListingNewProfile(kind);break;case'public-listing-profile-top':e.preventDefault();document.getElementById('public-listing-profile')?.scrollIntoView?.({block:'start',behavior:'smooth'});break;case'public-listing-report':openPublicListingReport(kind,target.dataset.key);break;case'confirm-listing-report':await confirmPublicListingReport();break;case'public-listing-contact-info':e.preventDefault();e.stopPropagation?.();await openOwnerInfo(target);break;case'owner-popup-retry':e.preventDefault();await loadOwnerPopup(ownerPopupContext);break;case'owner-popup-open-chat':e.preventDefault();await openOwnerPopupChat(id);break;case'public-listing-open-chat':await openPublicListingChat(id);break;case'public-listing-own-messages':e.preventDefault();await openOwnPublicListingAction('messages',kind,id);break;case'public-listing-own-edit':e.preventDefault();await openOwnPublicListingAction('edit',kind,id);break;case'public-listing-own-stats':e.preventDefault();await openOwnPublicListingAction('stats',kind,id);break;case'public-listing-back':e.preventDefault();await backFromListing();break;case'public-listing-map':e.preventDefault();await openListingMap(kind,target.dataset.key);break;case'public-listing-decision':e.preventDefault();await decidePublicListing(target.dataset.liked==='true');break;case'public-listing-interest-profile':e.preventDefault();await confirmPublicDecisionProfile(kind,id);break;case'public-listing-approximate':e.preventDefault();if(publicListingView?.route===routeLocation.hash&&publicListingView.context?.requiresApproximateConsent&&!publicListingView.context.hasUnseenExact){publicListingView.includeApproximate=true;drawPublicListing();}break;case'listing-map-back':e.preventDefault();if(history.state?.otthonraMapReturn)history.back();else{const listing=parsePublicListingRoute(routeLocation.hash.replace('#map-view/','#listing/'));if(listing&&pushListingNavigation(listing.kind,listing.key))await render();}break;case'listing-map-retry':e.preventDefault();cancelListingMap();document.getElementById('app').innerHTML='';await render();break;case'onboarding-copy-search':e.preventDefault();startSearchCopy(target.dataset.source);break;case'onboarding-resume-draft':e.preventDefault();resumeOnboardingDraft(id);break;case'onboarding-start':e.preventDefault();if(model&&target.dataset.discoveryWhenSignedIn==='true'){await changePage('discover');}else startOnboarding(kind||'search',target.dataset.source);break;case'onboarding-edit':e.preventDefault();{const draft=readOnboardingDraft();if(['awaiting-photo-payment','uploading-photos'].includes(draft?.phase)||draft?.phase==='saving'&&!onboardingValidationError)return;if(draft)saveDraft(updateDraft(draft,{phase:'editing'}));}onboardingSaveError='';onboardingValidationError=false;routeLocation.hash='onboarding';onboardingPage();break;case'onboarding-abandon':{const destination=onboardingReturnRoute();cleanupPublicEditor();const draft=readOnboardingDraft();if(draft)clearDraft(draft.id);onboardingTransientDraft=null;onboardingSaveError='';onboardingEntryContext=null;await setEditorDestination(destination);await render();break;}case'onboarding-pay-credits':e.preventDefault();await payOnboardingPhotoPlaces('credits');break;case'onboarding-pay-card':e.preventDefault();await payOnboardingPhotoPlaces('card');break;case'onboarding-save-retry':clearOnboardingPhotoPayment();onboardingSaveError='';await completeOnboardingDraft();break;case'discover-property':await run(async release=>{await activateProfile('property',id);if(!release())return;adoptAcknowledgedActiveProfile('property',id);markDiscoveryStale();if(!release.sameView()){await render({preserve:true});return;}tab='recommended';if(await changePage('discover')===false)return;});break;case'property-insights':await openProfileStatistics(kind||'property',id);break;case'insights-refresh':await run(()=>refreshPropertyInsights(),{readOnly:true});break;case'feedback-packages':if(state?.active?.kind==='property')openFeedbackPackages(id||state.active.id);break;case'feedback-plan':openFeedbackPurchase(id,Number(target.dataset.size));break;case'feedback-buy':await purchaseFeedback(id,Number(target.dataset.size),target.dataset.request);break;case'feedback-answer':await answerFeedbackPrompt(target.dataset.reason);break;case'feedback-more':await loadMorePropertyFeedback();break;case'review-approximate':tab='recommended';await changePage('discover');break;case'landing-map':e.preventDefault();cleanupPublicEditor();closeModal(true);routeLocation.hash='map-search';await render();break;case'landing':e.preventDefault();cleanupPublicEditor();closeModal();routeLocation.hash='landing';await render();break;case'landing-retry':await loadLanding(landingRegion);break;case'landing-national':landingManualGeneration++;rememberLandingRegion('');await loadLanding();break;case'notifications-popup':await openNotificationsPopup();break;case'notifications-popup-retry':if(notificationPopup)await loadNotificationPopup(notificationPopup);break;case'notification-read':await markNotificationSeen(id);break;case'notification-open':await openNotification(id);break;case'email-notification-confirm':e.preventDefault();await confirmEmailNotificationDecision(target);break;case'notifications-more':await loadMoreNotifications();break;case'auth-mode':e.preventDefault();authMode=target.dataset.mode==='register'?'register':'login';routeLocation.hash=authMode;authMessage='';initError=null;authPage();break;case'retry':await render();break;case'menu':document.getElementById('sidebar')?.classList.toggle('open');break;case'close':closeModal(false,{restoreParent:true});break;case'help':openHelp();break;case'focus-info':openFocusInfo(target.dataset.type);break;case'match-info':openMatchInfo(kind);break;case'feedback-scenario-reset':await resetFeedbackScenario();break;case'report-account':openReport(kind,id);break;case'confirm-report':{const choices=getReportReasons(reportEntity(kind,id)?.ownerAccountType),selected=choices.map(option=>document.getElementById('f-reportReason-'+option.value)).find(input=>input?.checked),reason=selected?.value,entity=reportEntity(kind,id);if(!entity||!choices.some(option=>option.value===reason)){const first=choices.length?document.getElementById('f-reportReason-'+choices[0].value):null;reportInformalValidity(first);return;}await run(async release=>{const receipt=await model.reportAccount(kind,id,reason);if(!release())return;release.closeModal();toast(receipt.alreadyReported?'Ezt a szabálytalanságot már jelentetted.':'A jelentésedet elmentettük.');});break;}case'message-profiles':openMessageProfiles(target.dataset.activityPage||page);break;case'activate':openActivation();break;case'new-profile':newEntity();break;case'new':newEntity(kind||(page==='properties'?'property':page==='searches'?'search':undefined));break;case'editor-cancel':e.preventDefault();await cancelOwnedEditor();break;case'edit':openEditor(kind,id);break;case'own-profile':e.preventDefault();openOwnedProfile(kind,id);break;case'active-criteria-summary':openActiveCriteriaSummary();break;case'edit-criteria':await editCriteriaSummary(kind,id);break;case'edit-active':{const a=activeEntity();if(a)openEditor(state.active.kind,a.id);else openActivation();break;}case'discover-search':await run(async release=>{await activateProfile('search',id);if(!release())return;adoptAcknowledgedActiveProfile('search',id);markDiscoveryStale();if(!release.sameView()){await render({preserve:true});return;}tab='recommended';if(await changePage('discover')===false)return;});break;case'activate-one':if(sameActive(state?.active,{kind,id})&&(target.closest('.message-profile-popup')||target.closest('.activation-profile-picker')||target.closest('.message-profile-card'))){if(target.closest('.message-profile-popup')||target.closest('.activation-profile-picker'))closeModal();break;}await run(async release=>{const destination=Object.hasOwn(titles,target.dataset.activationPage)?target.dataset.activationPage:['incoming','outgoing','matches'].includes(page)?page:'discover';const retired=page==='messages'&&!sameActive(state.active,{kind,id});if(retired)retireActiveConversations();try{await activateProfile(kind,id);if(!release())return;adoptAcknowledgedActiveProfile(kind,id);markDiscoveryStale();release.closeModal();if(!release.sameView()){await render({preserve:true});return;}tab='recommended';await changePage(destination,{preserveCurrent:!!target.dataset.activationPage});}catch(error){if(retired&&release())await render({preserve:true});throw error;}});break;case'tab':tab='recommended';imageIndex=0;await changePage(target.dataset.tab==='liked'?'outgoing':'discover');break;case'recommended':tab='recommended';await changePage('discover');break;case'expired-photos':e.preventDefault();await startOwnedEditor('property',id,{step:5});break;case'photo-gallery-open':e.preventDefault();openListingPhotoGallery(target.dataset.photoContext,Number(target.dataset.photoIndex)||0,target);break;case'photo':changePropertyPhoto(Number(target.dataset.dir),{relative:true,detail:target.dataset.photoContext==='detail'});break;case'photo-index':changePropertyPhoto(Number(target.dataset.index),{detail:target.dataset.photoContext==='detail'});break;case'details':e.preventDefault();openDetails();break;case'saved-detail':{const d=state.decisions.find(d=>d.id===id),item=isSeller()?d?.search:d?.property;if(item)openModal(`<div class="eyebrow">Elmentett érdeklődés</div><h2>${esc(item.title)}</h2>${ownerInfo(item)}${item.images?`<div class="property-image"><img src="${esc(photo(item))}" alt="${esc(item.title)}"></div>`:''}<p class="detail-copy">${esc(item.description)}</p>${reportControl(item,isSeller()?'search':'property')}<div class="notice">${icon(d.refundedAt?'wallet':'lock')}${d.refundedAt?`A kedvelésedre 14 napig nem érkezett válasz, ezért ${num(d.charged||0)} kreditet visszatérítettünk. Az érdeklődésed megmarad.`:'Visszajelzésre várunk.'} Az elérhetőségek kölcsönös párosítás után nyílnak meg.</div><div class="modal-actions"><button class="btn btn-dark" data-action="close">Rendben</button></div>`);break;}case'incoming-request-info':e.preventDefault();e.stopPropagation?.();await openIncomingRequestInfo(target);break;case'incoming-request-pass':e.preventDefault();await decideIncomingRequest(false);break;case'incoming-request-accept':e.preventDefault();await decideIncomingRequest(true);break;case'incoming-request-retry':e.preventDefault();await loadIncomingRequestInfo();break;case'public-listing-score':e.preventDefault();{const item=publicListingView?.context?.item;if(item)await openConnectionScore(item.kind,item.id,null,target);}break;case'connection-score':e.preventDefault();e.stopPropagation?.();await openConnectionScore(kind,id,target.dataset.matchId,target);break;case'connection-score-retry':e.preventDefault();await loadConnectionScore();break;case'matched-details':e.preventDefault();openMatchedDetails(id);break;case'incoming-details':e.preventDefault();openIncomingDetails(kind,id);break;case'outgoing-details':e.preventDefault();openOutgoingDetails(kind,id);break;case'outgoing-sort-retry':await changeOutgoingSort(outgoingSort,{retry:true});break;case'incoming-like':await decideIncoming(kind,id,true);break;case'incoming-pass':await decideIncoming(kind,id,false);break;case'incoming-more':await loadMoreIncoming();break;case'activity-page-retry':await loadActivityPage(target.dataset.activityPage);break;case'pass':await decide(false);break;case'like':await decide(true);break;case'contact':openContact(id);break;case'connection-contact':break;case'open-chat':e.preventDefault();await openConversation(id);break;case'messages-back':await openMessagesList();break;case'new-message':await openNewMessage();break;case'start-chat':if(newMessageContext&&newMessageContext.model===model&&newMessageContext.session===onboardingSessionKey()&&newMessageContext.userId===state?.user?.id&&sameActive(newMessageContext.active,state.active)&&newMessageContext.route===routeLocation.hash&&activeProfileMatches().some(match=>match.id===id))await openConversation(id);break;case'listing-pause':await openListingPauseConfirmation(kind,id);break;case'listing-resume':await changeListingPaused(kind,id,false);break;case'confirm-listing-pause':await changeListingPaused(kind,id,true);break;case'delete':await openListingPauseConfirmation(kind,id,{deleting:true});break;case'confirm-delete':await deleteOwnedProfile(kind,id);break;case'buy':if(hostedTest){openModal(`<h2>Tesztkreditek feltöltése</h2><p class="modal-description">${esc(target.dataset.amount)} tesztkreditet adunk a fiókodhoz. Ez ingyenes, bankkártyás fizetés nem történik.</p><div class="modal-actions"><button class="btn btn-outline" data-action="close">Mégse</button><button class="btn btn-orange" data-action="confirm-test-credits" data-amount="${esc(target.dataset.amount)}">Tesztkreditek hozzáadása</button></div>`);break;}if(model.mode==='api'){openModal(`<h2>${target.dataset.amount} kredit az új találkozásokhoz.</h2><p class="modal-description">A következő lépésben a Stripe biztonságos fizetési oldalára irányítunk. A végleges összeget ott ellenőrizheted, a krediteket a sikeres fizetés után kapod meg.</p><div class="modal-actions"><button class="btn btn-outline" data-action="close">Mégse</button><button class="btn btn-orange" data-action="checkout" data-amount="${target.dataset.amount}">Tovább a fizetéshez</button></div>`);break;}openModal(`<h2>Próbáld ki ${target.dataset.amount} kredittel.</h2><p class="modal-description">Ez egy demófeltöltés. Nem kérünk fizetési adatokat, és nem vonunk le pénzt. A kreditekkel kipróbálhatod az eladói ajánlásokat.</p><div class="modal-actions"><button class="btn btn-outline" data-action="close">Mégse</button><button class="btn btn-orange" data-action="confirm-buy" data-amount="${target.dataset.amount}">${target.dataset.amount} demókredit hozzáadása</button></div>`);break;case'checkout':await run(async release=>{target.disabled=true;try{const result=await model.createCheckout(Number(target.dataset.amount));if(!release())return;window.location.assign(result.checkoutUrl);}finally{target.disabled=false;}});break;case'confirm-test-credits':if(hostedTest)await topUpCredits(Number(target.dataset.amount),{test:true});break;case'confirm-buy':await topUpCredits(Number(target.dataset.amount));break;case'disconnect':emailSettingsCache?.controller?.abort();emailSettingsCache=null;resetHeaderCreditFeedback();requestMenuExpanded=false;clearActiveProfileProgress({resetObservation:true});sentMessageReceipts.clear();feedbackScenario=null;clearSellerFeedbackUi();resetRecommendations();initError=null;authMessage='';model=disconnectApi();closeModal();state=null;feed=[];matches=[];incoming=[];incomingPage=null;outgoing=[];outgoingPage=null;notificationPage=null;chatId=null;authMode='login';page='discover';tab='recommended';imageIndex=0;routeLocation.hash='landing';await render();break;case'reset':openModal('<h2>Újrakezded a demót?</h2><p class="modal-description">A böngészőben mentett demómódosításokat töröljük, és visszaállítjuk a példaprofilokat.</p><div class="modal-actions"><button class="btn btn-outline" data-action="close">Mégse</button><button class="btn btn-orange" data-action="confirm-reset">Demó visszaállítása</button></div>');break;case'confirm-reset':await run(async release=>{clearSellerFeedbackUi();resetRecommendations();await model.reset();if(!release())return;retireActiveConversations();messageReadReceipts.clear();sentMessageReceipts.clear();matchSeenReceipts.clear();matchSeenAttemptedIds.clear();chatReadAttemptScope='';chatReadAttemptedIds.clear();markDiscoveryStale();release.closeModal();await render({preserve:true});toast('A demó ismét készen áll.');});break;}});
document.addEventListener('input',event=>{for(const id of ['profile-form','chat-form','api-form','email-preferences-form']){const form=document.getElementById(id);if(form?.contains(event.target)){form.dataset.unsaved='true';workspaceDirtyVersion++;}}});
document.addEventListener('keydown',async e=>{if(e.defaultPrevented||document.querySelector('.property-photo-lightbox[open]'))return;if(notificationPopup){if(e.key==='Escape'){e.preventDefault();closeNotificationsPopup();return;}return;}if(e.key==='Escape'){if(feedbackPrompt){e.preventDefault();await answerFeedbackPrompt('decline');return;}closeModal(false,{restoreParent:true});document.getElementById('sidebar')?.classList.remove('open');return;}if(e.key==='Tab'&&document.querySelector('.modal')){const modal=document.querySelector('.modal'),items=[...modal.querySelectorAll('button,a,input,select,textarea')].filter(x=>!x.disabled&&x.offsetParent!==null);if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1)?.focus()}else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0]?.focus()}return;}if(isEmailAccountRoute()||emailVerificationPending()||isOnboarding()||isMapSearch()||isMapView()||isPublicLanding()||isPublicListing()||['#login','#register'].includes(routeLocation.hash)||!model||e.target.closest('input,textarea,select')||document.querySelector('.modal')||page!=='discover'||tab!=='recommended'||busy)return;if(e.key==='ArrowRight'){e.preventDefault();await decide(true)}if(e.key==='ArrowLeft'){e.preventDefault();await decide(false)}});
const campaignStart=routeLocation.hash.match(/^#onboarding\?kind=(property|search)$/);
if(campaignStart)startOnboarding(campaignStart[1]);
const hash=routeLocation.hash.slice(1);if(titles[hash])page=hash;syncMessagesRoute();
async function refreshOnboardingState(event){
 if(emailCodeView){
  if(retireSiblingEmailConfirmation()){void render();return;}
  if(['focus','pageshow'].includes(event?.type))void fillEmailCodeOnReturn();
 }
 if(isEmailAccountRoute()){emailActionView?.controller?.abort();void render();return;}
 if(event?.type==='storage'&&event.key&&![API_CONFIG_KEY,DRAFT_STORAGE_KEY].includes(event.key))return;
 if(emailVerificationPending()){
  if(event?.type==='storage'&&(!event.key||event.key===API_CONFIG_KEY)||model.token&&!pendingEmailReceiptCurrent(model,routeLocation.hash)){
   try{model=getModel();initError=null;}catch(error){model=null;initError=error.message;}
   void render();
  }else if(event?.type==='storage'&&event.key===DRAFT_STORAGE_KEY){onboardingTransientDraft=null;invalidateReplacedOnboardingWork();if(isOnboarding())void render();else refreshRecentSearch();}
  return;
 }
 if(await resumeListingEntryAfterAuth())return;
 if(event?.type==='storage'&&(!event.key||event.key===DRAFT_STORAGE_KEY))onboardingTransientDraft=null;
 invalidateReplacedOnboardingWork();refreshRecentSearch();await resumeOnboardingSession(event);refreshRecentSearch();
}
window.addEventListener?.('resize',positionNotificationPopup);
window.addEventListener?.('scroll',positionNotificationPopup,true);
window.addEventListener?.('storage',refreshOnboardingState);
window.addEventListener?.('focus',refreshOnboardingState);
window.addEventListener?.('pageshow',refreshOnboardingState);
window.addEventListener?.('blur',()=>{if(emailCodeView)emailCodeView.wasAway=true;});
window.addEventListener?.('pagehide',()=>{if(emailCodeView)emailCodeView.wasAway=true;if(!ownedEditorRoute()&&!isPropertyPointMap()){onboardingCleanup?.();onboardingCleanup=null;}workspaceWasHidden=true;cancelWorkspaceRead();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){if(emailCodeView)emailCodeView.wasAway=true;workspaceWasHidden=true;cancelWorkspaceRead();}else{void fillEmailCodeOnReturn();if(workspaceWasHidden){workspaceNeedsRefresh=true;workspaceWasHidden=false;}scheduleWorkspaceRefresh();}});
document.addEventListener('freeze',()=>{workspaceWasHidden=true;cancelWorkspaceRead();});
document.addEventListener('resume',()=>{workspaceNeedsRefresh=true;workspaceWasHidden=false;scheduleWorkspaceRefresh();});
window.addEventListener?.('focus',scheduleWorkspaceRefresh);
window.addEventListener?.('pageshow',()=>{if(workspaceWasHidden){workspaceNeedsRefresh=true;workspaceWasHidden=false;}scheduleWorkspaceRefresh();});
window.addEventListener?.('storage',event=>{if(isEmailAccountRoute()||emailVerificationPending())return;if(!event?.key||event.key===API_CONFIG_KEY){syncActiveProfileProgressSession();if(!ensureWorkspaceSession())return;scheduleWorkspaceRefresh();}});
window.addEventListener?.('pageshow',()=>{if(isOnboarding()&&!onboardingCleanup){document.getElementById('app').innerHTML='';onboardingPage();}});
window.addEventListener?.('hashchange',()=>{const route=routeLocation.hash.slice(1);if(route!==page)notificationViewVersion++;if(['login','register'].includes(route)&&authMode===route&&document.getElementById('hosted-auth-form'))return;if(titles[route])page=route;render({reuse:true,preserve:true});});
window.addEventListener?.('popstate',()=>{routeLocation.normalize();const route=routeLocation.hash.slice(1);if(titles[route])page=route;render({reuse:true,preserve:true});});
const paymentResult=new URLSearchParams(location.search).get('payment');if(paymentResult)page='credits';
await render();if(paymentResult==='success')toast('Köszönjük! Az egyenleg a fizetés ellenőrzése után frissül.');if(paymentResult==='cancel')toast('A fizetést megszakítottad. Pénzlevonás nem történt.');

document.addEventListener('pointerdown',event=>{
 if(event.isPrimary===false||event.button!==undefined&&event.button!==0||!discoveryGestureReady())return;
 const card=event.target.closest?.('#candidate');
 if(!card||event.target.closest('input,textarea,select,[contenteditable="true"]')||!feed[0])return;
 discoverySuppressedClick=null;resetDiscoveryDrag();stopRecommendationArrival(card);
 discoveryDrag={card,scope:captureDecisionScope(feed[0]),id:event.pointerId,x:event.clientX,y:event.clientY,locked:false};
});
document.addEventListener('pointermove',event=>{
 const drag=discoveryDrag;if(!drag||drag.id!==event.pointerId)return;
 if(!discoveryGestureCurrent(drag)||!discoveryGestureReady()){resetDiscoveryDrag();return;}
 const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
 if(Math.abs(dy)>Math.abs(dx)+15){resetDiscoveryDrag();return;}
 if(!drag.locked){
  if(Math.abs(dy)>10&&Math.abs(dy)>Math.abs(dx)){resetDiscoveryDrag();return;}
  if(Math.abs(dx)<8||Math.abs(dx)<Math.abs(dy)*1.15)return;
  drag.locked=true;drag.card.classList.add('discovery-card-dragging');drag.card.setPointerCapture?.(drag.id);
 }
 if(event.cancelable)event.preventDefault();
 drag.card.style.transform=`translateX(${dx}px) rotate(${dx*.025}deg)`;
 drag.card.style.opacity=String(Math.max(.45,1-Math.abs(dx)/700));
},{passive:false});
document.addEventListener('pointerup',async event=>{
 const drag=discoveryDrag;if(!drag||drag.id!==event.pointerId)return;
 const valid=discoveryGestureCurrent(drag)&&discoveryGestureReady(),dx=event.clientX-drag.x,dy=event.clientY-drag.y;
 const threshold=Math.max(48,Math.min(80,(drag.card.getBoundingClientRect?.().width||320)*.18));
 const commit=valid&&drag.locked&&Math.abs(dx)>=threshold&&Math.abs(dx)>Math.abs(dy)*1.15;
 if(drag.locked){discoverySuppressedClick={card:drag.card,pointerId:drag.id,until:Date.now()+500};if(event.cancelable)event.preventDefault();}
 resetDiscoveryDrag({preserve:commit});
 if(commit)await decide(dx>0,{gesture:drag});
});
document.addEventListener('pointercancel',event=>{if(discoveryDrag?.id===event.pointerId)resetDiscoveryDrag();});
document.addEventListener('lostpointercapture',event=>{if(discoveryDrag?.id===event.pointerId&&event.target===discoveryDrag.card)resetDiscoveryDrag();});
document.addEventListener('dragstart',event=>{if(event.target.closest?.('#candidate'))event.preventDefault();});
document.addEventListener('click',event=>{
 const suppressed=discoverySuppressedClick;if(!suppressed)return;
 discoverySuppressedClick=null;
 if(Date.now()>suppressed.until||event.detail===0)return;
 if(event.target.closest?.('#candidate')===suppressed.card&&(event.pointerId===undefined||event.pointerId===suppressed.pointerId)){
  event.preventDefault();event.stopImmediatePropagation();
 }
},true);
