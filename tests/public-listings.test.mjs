import test from 'node:test';
import assert from 'node:assert/strict';
import {listingHref,parsePublicListingRoute,createPublicRouteLocation,createListingNavigationState,listingNavigationReturn,publicListingLoading,publicAuthorMarkup,publicSearchCard,publicPropertyCard,publicListingMarkup,publicListingError,visibleListingAddress,safeListingImages,listingContextMarkup,listingProfileOptionsMarkup,listingDecisionMarkup,listingScopedConnection,listingOtherConnectionMarkup,requestDecisionPanelMarkup} from '../dist/public-listings.js';
import {interestIconMarkup,decisionDockMarkup,mutualContactMarkup,connectionQuickActionsMarkup,INTEREST_SENT_MESSAGE} from '../dist/interest.js';
import {matchComparisonMarkup,matchScoreClass} from '../dist/matching-presentation.js';
import {evaluateMatch} from '../dist/matching.js';
import {MAX_PROPERTY_PHOTOS} from '../dist/property-photo-policy.js';

const key='property-'+'a'.repeat(64),searchKey='search-'+'b'.repeat(64);
const property={kind:'property',key,sourceKey:key,title:'Világos otthon <szöveg>',ownerFirstName:'Anna',ownerAccountType:'private',listing:{
 title:'Világos otthon <szöveg>',type:'Lakás',location:'Debrecen',price:82.123456,area:72.5,rooms:2.5,wholeRooms:2,halfRooms:1,
 hideStreet:true,hideHouseNumber:true,street:'Titkos út',houseNumber:'99999',addressDetails:{latitude:47.53,longitude:21.62},
 description:'Világos és csendes otthon.\nNyugodt környék.',floor:0.5,buildingFloors:10,isAttic:false,balcony:false,airConditioning:true,privateGarden:null,
 insulated:false,solarPanels:false,energyRating:'B',energyRatingScheme:'2023',heatingType:'Gázkazán / cirkó',
 images:['https://example.test/one.jpg','https://example.test/two.jpg'],phone:'private-phone',email:'private-email',creationRequestHash:'private-hash',ownerId:'private-owner'
}};
test('public listing routes remain stable and reject unrelated or executable paths',()=>{
 assert.equal(listingHref('property',key),'/ingatlan/'+key);
 assert.equal(listingHref('search',searchKey),'/kereses/'+searchKey);
 assert.deepEqual(parsePublicListingRoute('/ingatlan/'+key),{kind:'property',key});
 assert.deepEqual(parsePublicListingRoute('/kereses/'+searchKey+'/'),{kind:'search',key:searchKey});
 assert.deepEqual(parsePublicListingRoute('#listing/search/'+searchKey),{kind:'search',key:searchKey});
 for(const route of ['#discover','#listing/user/a','#listing/property/a?b=x','#listing/property/%3Cscript%3E','#listing/property/'+ 'a'.repeat(101)])assert.equal(parsePublicListingRoute(route),null);
 assert.equal(listingHref('user',key),'');assert.equal(listingHref('property','javascript:alert(1)'),'');
});
test('listing history keeps exact internal origins through reload and binds them to the destination',()=>{
 const origins=['/#discover','/#incoming','/#matches','/#messages','/#properties','/#searches','/#notifications','/#credits','/#settings','/#insights','/#landing','/','/eladoknak/?utm_source=campaign&utm_medium=display','/otthonkeresoknek/','/#map-search','/#map-view/search/'+searchKey,'/kereses/'+searchKey];
 for(const from of origins){
  const page=from.startsWith('/#')?from.slice(2):null,state=createListingNavigationState(from,'property',key,{page}),saved=JSON.parse(JSON.stringify(state)),navigation=listingNavigationReturn(saved,'/ingatlan/'+key);
  assert.ok(navigation,from);assert.equal(navigation.from,from);assert.equal(navigation.to,'/ingatlan/'+key);
  assert.deepEqual(listingNavigationReturn(saved,'#listing/property/'+key),navigation,'Clean and legacy representations identify the same destination');
  assert.equal(listingNavigationReturn(saved,'/kereses/'+searchKey),null,'A copied state cannot invent the origin of another listing');
 }
});
test('unproven, external and same-listing navigation never offers an invented return',()=>{
 for(const from of ['https://outside.example/#discover','//outside.example/path','javascript:alert(1)','/\\outside.example/path','/path\nunsafe'])assert.equal(createListingNavigationState(from,'property',key),null);
 for(const from of ['/ingatlan/'+key,'/#listing/property/'+key])assert.equal(createListingNavigationState(from,'property',key),null,'Opening the same listing adds no fake history entry');
 for(const state of [null,{}, {otthonraListingReturn:'discover'},{otthonraListingNavigation:{from:'/#messages',to:'/ingatlan/wrong'}}])assert.equal(listingNavigationReturn(state,'/ingatlan/'+key),null);
 const mismatch=createListingNavigationState('/#messages','property',key,{page:'discover'});assert.equal(listingNavigationReturn(mismatch,'/ingatlan/'+key).page,null,'A source-page hint cannot turn a messages entry into discovery');
});
test('listing history restores the exact conversation route and retains its messages source page',()=>{
 const from='/#messages/chat/match%20one',saved=createListingNavigationState(from,'property',key,{page:'messages'}),navigation=listingNavigationReturn(saved,'/ingatlan/'+key);
 assert.equal(navigation.from,from);assert.equal(navigation.page,'messages');
 assert.equal(listingNavigationReturn(createListingNavigationState(from,'property',key,{page:'matches'}),'/ingatlan/'+key).page,null,'A conversation cannot claim another workspace page');
});
test('loaded, loading and unavailable listings share one short proven Back control',()=>{
 const views=[navigation=>publicListingMarkup(property,navigation),navigation=>publicListingLoading(navigation),navigation=>publicListingError(false,navigation),navigation=>publicListingError(true,navigation)];
 for(const view of views){
  const direct=view({signedIn:true,canGoBack:false});assert.doesNotMatch(direct,/data-action="public-listing-back"|Vissza a kezdőoldalra/,'A typed or external URL does not invent a home origin');
  const tracked=view({signedIn:true,returnPage:'messages',canGoBack:true});assert.equal((tracked.match(/data-action="public-listing-back"/g)||[]).length,1);assert.match(tracked,/data-action="public-listing-back">Vissza<\/button>/);assert.doesNotMatch(tracked,/Vissza a (?:felfedezéshez|kezdőoldalra|kapcsolatfelvételi)/);
 }
});
test('street and house visibility are independent with street as the enclosing permission',()=>{
 const address={street:'Fő utca',houseNumber:'12',hideStreet:true,hideHouseNumber:false};
 assert.equal(visibleListingAddress(address),'');assert.equal(visibleListingAddress({...address,hideStreet:false,hideHouseNumber:true}),'Fő utca');
 assert.equal(visibleListingAddress({...address,hideStreet:false}),'Fő utca 12');assert.equal(visibleListingAddress({street:'Fő utca',houseNumber:'12'}),'');
});
test('author identity is an icon with an accessible explanation, never an inline account badge caption',()=>{
 const agent=publicAuthorMarkup({ownerFirstName:'Kata',ownerAccountType:'agent'}),privateOwner=publicAuthorMarkup({ownerFirstName:'Péter',ownerAccountType:'private'});
 assert.match(agent,/class="owner-first-name(?: [^"]*)?"[^>]*>Kata/);assert.match(agent,/aria-label="Ingatlanközvetítő"/);assert.match(agent,/data-account-help-panel role="tooltip">Ingatlanközvetítő/);
 assert.match(privateOwner,/aria-label="Magánszemély"/);assert.doesNotMatch(agent,/<button[^>]*>Ingatlanközvetítő/);
 assert.ok(agent.indexOf('data-account-help')<agent.indexOf('class="owner-first-name'),'The advertiser icon precedes the name');
 assert.match(agent,/popover="manual" hidden data-account-help-panel/,'An explicitly opened top-layer explanation can escape card clipping');
 assert.doesNotMatch(agent,/\btitle=/,'Account type text has no native hover tooltip');
});
test('a grammatical author label changes visible text while retaining the original public identity',()=>{
 const markup=publicAuthorMarkup({kind:'property',publicListingKey:key,ownerFirstName:'Péter',ownerAccountType:'private'},{displayName:'Péternek <üzenet> & adat'});
 assert.match(markup,/data-owner-name="Péter"/);assert.match(markup,/aria-label="Péter adatai"/);assert.match(markup,/>Péternek &lt;üzenet&gt; &amp; adat<svg/);assert.doesNotMatch(markup,/data-owner-name="Péternek|<üzenet>/);
});
test('search teaser cards open their detail without a separate creation action',()=>{
 const markup=publicSearchCard({key:searchKey,sourceKey:searchKey,title:'Kertes otthont keresek',ownerFirstName:'Anna',locations:['Debrecen'],type:'Ház',maxPrice:95,minArea:85,minRooms:3});
 assert.match(markup,/h3 class="landing-ad-title"><a class="landing-title-link" href="\/kereses\/[^" ]+">Kertes otthont keresek<\/a><\/h3>/);assert.match(markup,/class="landing-card-open"[^>]*tabindex="-1" aria-hidden="true"/);assert.match(markup,/href="\/kereses\//);
 assert.doesNotMatch(markup,/data-action="onboarding-start"|Ilyen ingatlanom van/);
 assert.doesNotMatch(markup,/Anna házat keres/);assert.match(markup,/listing-card-owner/);
});
test('teaser titles remain escaped inside their explicit listing links',()=>{
 for(const [kind,render,sourceKey] of [['search',publicSearchCard,searchKey],['property',publicPropertyCard,key]]){
  const markup=render({sourceKey,title:'Otthon & kert <b>kép</b>',ownerFirstName:'Anna',locations:['Debrecen'],location:'Debrecen',price:80});
  const title=markup.match(/<h3 class="landing-ad-title">([\s\S]*?)<\/h3>/)?.[1];
  assert.ok(title);assert.match(title,new RegExp('href="/'+(kind==='property'?'ingatlan':'kereses')+'/'));assert.match(title,/Otthon &amp; kert kép/);assert.doesNotMatch(title,/<b>|<img|<script|onerror=/);
 }
});
test('property cards show a valid supplied photo and reject executable image schemes',()=>{
 const actual=publicPropertyCard({...property.listing,...property,image:'https://example.test/one.jpg'});
 assert.match(actual,/src="https:\/\/example.test\/one.jpg"/);assert.match(actual,/class="landing-card-open"/);assert.match(actual,/class="landing-title-link" href="\/ingatlan\//);assert.doesNotMatch(actual,/data-action="onboarding-start"|Ilyen otthont keresek/);
 const unsafe=publicPropertyCard({...property.listing,sourceKey:key,title:'Példa',image:'javascript:alert(1)',images:['data:text/html,secret']});
 assert.doesNotMatch(unsafe,/javascript:|data:text/);assert.match(unsafe,/Illusztráció/);
});
test('complete property pages retain all images and known negative amenities without leaking private fields',()=>{
 const markup=publicListingMarkup(property);
 for(const value of ['private-phone','private-email','private-hash','private-owner','Titkos út','99999','47.53','21.62'])assert.equal(markup.includes(value),false,value);
 assert.match(markup,/id="public-listing"/);assert.match(markup,/82\s?123\s?456/);assert.match(markup,/Magasföldszint/);assert.match(markup,/Szobák<\/dt><dd>2 egész \+ 1 fél szoba/);assert.doesNotMatch(markup,/Egész szobák|Fél szobák/);assert.equal((markup.match(/<dt>Szobák<\/dt>/g)||[]).length,1);
 assert.match(markup,/Erkély<\/dt><dd>Nincs/);assert.match(markup,/Légkondi<\/dt><dd>Van/);assert.match(markup,/Szigetelés<\/dt><dd>Nincs/);
 assert.match(markup,/Világos otthon/);assert.doesNotMatch(markup,/<szöveg>/);assert.equal((markup.match(/https:\/\/example\.test\/one\.jpg/g)||[]).length,1);
 assert.match(markup,/https:\/\/example\.test\/two\.jpg/);assert.match(markup,/public-listing-gallery/);
 assert.match(markup,/data-photo-gallery-context="public-listing"/);assert.equal((markup.match(/data-action="photo-gallery-open"/g)||[]).length,2);assert.doesNotMatch(markup,/href="https:\/\/example\.test\/(one|two)\.jpg"/);
});
test('public photo collages show five bounded tiles while teaser cards use the small managed variant',()=>{
 const images=Array.from({length:10},(_,index)=>`https://photos.example/property-photos/${String(index).padStart(32,'0')}/gallery.webp`),detail={...property,listing:{...property.listing,images}};
 const markup=publicListingMarkup(detail);assert.equal((markup.match(/data-action="photo-gallery-open"/g)||[]).length,5);assert.match(markup,/>\+5<\/span>/);assert.ok(!markup.includes(images[5]));
 assert.ok(markup.includes(images[0]));assert.ok(markup.includes(images[1].replace('gallery.webp','thumb.webp')));
 const teaser=publicPropertyCard({...detail.listing,sourceKey:key});assert.ok(teaser.includes(images[0].replace('gallery.webp','thumb.webp')));assert.ok(!teaser.includes(images[0]));
});
test('public detail sanitization retains the shared photo maximum and rejects overflow without rendering an unbounded page',()=>{
 const images=Array.from({length:MAX_PROPERTY_PHOTOS+1},(_,index)=>`https://photos.example/property-photos/${String(index).padStart(32,'0')}/gallery.webp`),detail={...property,listing:{...property.listing,images}};
 const safe=safeListingImages(detail.listing);assert.equal(safe.length,MAX_PROPERTY_PHOTOS);assert.equal(safe.at(-1),images[MAX_PROPERTY_PHOTOS-1]);assert.ok(!safe.includes(images[MAX_PROPERTY_PHOTOS]));
 const markup=publicListingMarkup(detail);assert.equal((markup.match(/data-action="photo-gallery-open"/g)||[]).length,5);assert.ok(markup.includes('>+'+(MAX_PROPERTY_PHOTOS-5)+'</span>'));assert.ok(!markup.includes(images.at(-1)));
});
test('public detail visibility cannot accidentally echo a hidden house number through legacy address fields',()=>{
 const detail={...property,listing:{...property.listing,hideStreet:false,hideHouseNumber:true,address:'Titkos út 99999'}};
 const markup=publicListingMarkup(detail);assert.match(markup,/Titkos út/);assert.doesNotMatch(markup,/99999/);
 assert.match(publicListingMarkup({...detail,listing:{...detail.listing,hideHouseNumber:false}}),/Titkos út 99999/);
});
test('complete search pages display every supplied criterion and offer selling or full search cloning',()=>{
 const detail={kind:'search',key:searchKey,sourceKey:searchKey,title:'Napfényes lakást keresek',ownerFirstName:'Péter',ownerAccountType:'agent',listing:{
 type:'Lakás',locations:[{label:'Debrecen Vénkert'}],maxPrice:95,minArea:55,minRooms:3,conditions:['Jó','Új/felújított'],floors:[0.5,8],
 atticPreference:'exclude',excludeTopFloor:true,elevator:true,heatingTypes:['Hőszivattyú'],minEnergyRating:'A+',balcony:true,airConditioning:true,
 moveIn:'3 hónapon belül',financing:'Saját forrás',description:'Fontos a csend.'}};
 const markup=publicListingMarkup(detail);
 for(const text of ['Debrecen Vénkert','Magasföldszint','8 vagy afölötti','Tetőtéri ingatlan kizárva','Zárószint kizárva','Hőszivattyú','Legalább A+','Saját forrás','Fontos a csend.'])assert.ok(markup.includes(text),text);
 assert.match(markup,/Ilyen ingatlanom van/);assert.match(markup,/Én is ilyet keresek/);assert.match(markup,/data-action="onboarding-copy-search"/);
});
test('image safety and missing listing fallbacks stay usable without authentication',()=>{
 assert.deepEqual(safeListingImages({images:['https://example.test/a.jpg','http://example.test/b.jpg','javascript:alert(1)']}),['https://example.test/a.jpg']);
 assert.match(publicListingError(true),/public-listing-error/);assert.match(publicListingError(true),/már nem elérhető/);
 assert.doesNotMatch(publicListingError(true),/data-action="public-listing-retry"/);assert.match(publicListingError(),/data-action="public-listing-retry"/);
});
test('signed-in viewers without an active property can start the same seller choice from search details as guests',()=>{
 const detail={kind:'search',key:searchKey,sourceKey:searchKey,title:'Lakást keresek',listing:{type:'Lakás',locations:['Debrecen'],maxPrice:70}},
  guest=publicListingMarkup(detail);
 const action=guest.match(/<button[^>]*data-action="onboarding-start"[^>]*>[^<]*[\s\S]*?<\/button>/)?.[0];assert.ok(action);
 for(const active of [null,{kind:'search',id:'my-search',title:'Saját keresésem'}]){
  const context={unavailableReason:active?'opposite_profile_required':'no_active_profile',active,item:null},markup=publicListingMarkup(detail,{signedIn:true,context});
  assert.ok(markup.includes(action),'The same opaque source and opposite-kind action open the existing entry chooser');
  assert.match(markup,/Melyik ingatlanoddal érdeklődnél/);assert.match(markup,/data-action="public-listing-profiles"/);assert.match(markup,/data-action="public-listing-new-profile" data-kind="property"/,'The existing profile controls remain available beside the added source action');
  assert.equal((markup.match(/data-action="onboarding-start"/g)||[]).length,2,'The source chooser action stays at the guest header and bottom invitation positions');assert.equal((markup.match(/id="public-listing-profile"/g)||[]).length,1);
 }
 assert.doesNotMatch(publicListingMarkup(detail,{signedIn:true}),/data-action="onboarding-start"/,'An unverified/loading context never flashes creation actions');
 assert.doesNotMatch(publicListingMarkup(detail,{signedIn:true,context:{unavailableReason:'own_listing',active:null}}),/data-action="onboarding-start"/,'Own listings retain only their existing owner actions');
});
test('demo detail pages retain every real local asset photo and the computed neighborhood',()=>{
 const detail={...property,listing:{...property.listing,neighborhood:'Vénkert',images:['/assets/living.jpg','/assets/kitchen.jpg','/assets/terrace.jpg']}};
 assert.equal(safeListingImages(detail.listing).length,3);
 const markup=publicListingMarkup(detail);for(const path of detail.listing.images)assert.ok(markup.includes(path));assert.match(markup,/Vénkert/);
 assert.doesNotMatch(markup,/public-listing-placeholder/);assert.deepEqual(safeListingImages({images:['/assets/../runtime-config.js']}),[]);
});

const activeContext={active:{kind:'search',id:'my-search',title:'Kertre néző lakás <jó>',locations:['Debrecen'],maxPrice:90,minArea:50,minRooms:2,phone:'secret-contact'},item:{pair:{propertyId:'property-id',searchId:'search-id'}},available:true,compatible:true,isExact:true,compatibilityScore:100,myDecision:null,matchId:null,likeCost:2,credits:10,canDecide:true,hasUnseenExact:false,requiresApproximateConsent:false};
test('signed-in detail pages show the authoritative active-profile score and available decision actions',()=>{
 const markup=publicListingMarkup(property,{signedIn:true,context:activeContext,returnPage:'discover'});
 assert.match(markup,/Aktív keresésed/);assert.match(markup,/Kertre néző lakás &lt;jó&gt;/);assert.match(markup,/class="match-score-value">100%<\/span><small class="match-score-label">egyezés/);
 assert.match(markup,/data-action="public-listing-back"/);assert.doesNotMatch(markup,/href="#discover"/);assert.doesNotMatch(markup,/class="avatar landing-session-avatar"/);assert.match(markup,/data-action="public-listing-decision" data-liked="false"/);assert.match(markup,/data-liked="true"/);assert.match(markup,/class="decision-credit-cost"[^>]*aria-label="2 kredit"/);
 assert.doesNotMatch(markup,/secret-contact|data-action="auth-mode"/);
 assert.equal((markup.match(/id="public-listing-profile"/g)||[]).length,1,'The active profile is mounted once');
 assert.ok(markup.indexOf('id="public-listing-profile"')>markup.indexOf('class="public-listing-description"'),'The active profile follows the entire advertisement, including its description');
 assert.doesNotMatch(markup.slice(markup.indexOf('<header class="public-listing-heading"'),markup.indexOf('</header>',markup.indexOf('<header class="public-listing-heading"'))),/public-listing-context/,'The advertisement heading stays focused on the advertisement');
 assert.match(markup,/class="public-listing-relevance-header"><h3>Relevancia ehhez az ingatlanhoz/);
 assert.equal((markup.match(/data-action="public-listing-profiles"/g)||[]).length,1);
 assert.match(markup,/data-action="public-listing-new-profile" data-kind="search"/);
 assert.doesNotMatch(markup,/data-action="public-listing-profile-top"|Vissza az aktív profilodhoz/);
 assert.doesNotMatch(markup,/data-action="onboarding-start"/,'A relevant active profile replaces the generic creation CTA');
 assert.match(markup,/Nem az igazi/);assert.match(markup,/data-part="phone"/);assert.match(markup,/data-part="message"/);
 const ownProfile=listingContextMarkup(activeContext,{kind:'property'}),dock=markup.slice(markup.indexOf('</main>')+7);
 assert.match(ownProfile,/Kertre néző lakás &lt;jó&gt;/);assert.doesNotMatch(ownProfile,/data-action="public-listing-decision"/,'The active profile only owns its management controls');
 assert.match(dock,/public-listing-decision-dock public-listing-decisions/);assert.equal((dock.match(/data-action="public-listing-decision"/g)||[]).length,2);
 assert.doesNotMatch(markup,/Erről az ingatlanról döntesz|public-listing-target-response/);assert.match(markup,/<h1>Világos otthon<\/h1>/);assert.doesNotMatch(dock,/Világos otthon/,'The viewed listing title is not repeated above the dock');
 assert.match(publicListingMarkup(property,{signedIn:true,context:{...activeContext,compatibilityScore:0}}),/class="match-score-value">0%<\/span><small class="match-score-label">egyezés/);
 assert.doesNotMatch(publicListingMarkup(property,{context:activeContext}),/public-listing-context|public-listing-decision/);
 assert.equal(listingContextMarkup({...activeContext,active:{...activeContext.active,kind:'property'}},{kind:'property'}),'');
});
test('prior one-sided decisions retain safe read-only controls when source metadata is missing',()=>{
 const liked=publicListingMarkup(property,{signedIn:true,context:{...activeContext,myDecision:'liked'}});
 const sentButtons=liked.match(/<button\b[^>]*data-action="public-listing-decision"[^>]*>/g)||[];
 assert.ok(liked.includes(INTEREST_SENT_MESSAGE));assert.equal(sentButtons.length,2);assert.ok(sentButtons.every(button=>/ disabled>/.test(button)));assert.equal(sentButtons.filter(button=>/is-selected/.test(button)).length,1);assert.match(liked,/Ezt választottad/);
 const passed=publicListingMarkup(property,{signedIn:true,context:{...activeContext,myDecision:'passed'}});
 const rejectedButtons=passed.match(/<button\b[^>]*class="decision(?: like)?"[^>]*>/g)||[];
 assert.equal(rejectedButtons.length,2);assert.ok(rejectedButtons.every(button=>/ disabled>/.test(button)));assert.ok(rejectedButtons.every(button=>/aria-pressed="false"/.test(button)));assert.doesNotMatch(passed,/is-selected|Ezt választottad/);assert.match(passed,/Ez az ingatlan nem tetszett neked\./);
 const lowCredits=publicListingMarkup(property,{signedIn:true,context:{...activeContext,credits:1}});
 assert.match(lowCredits,/<button[^>]*data-liked="true"[^>]*aria-pressed="false">/);assert.match(lowCredits,/<button[^>]*data-liked="false"[^>]*aria-pressed="false">/);assert.doesNotMatch(lowCredits,/nincs elegendő kredited/);
});
test('mutual listings replace both decisions with the same three authorized contact actions as matched cards',()=>{
 for(const [context,connection] of [[{...activeContext,matchId:'match-id'},null],[{unavailableReason:'opposite_profile_required',active:{kind:'property'}},{connected:true,matchId:'match-id'}],[null,{connected:true,matchId:'match-id'}]]){
  const markup=publicListingMarkup(property,{signedIn:true,context,connection});
  assert.match(markup,/connection-quick-actions public-listing-decision-dock public-listing-decisions public-listing-mutual-dock/);assert.match(markup,/data-action="public-listing-open-chat" data-id="match-id"/);
  for(const label of ['Üzenetek','Hívás','Email'])assert.ok(markup.includes('>'+label+'</span>'));assert.equal((markup.match(/class="connection-quick-action(?: is-unavailable)?"/g)||[]).length,3);
  assert.doesNotMatch(markup,/data-action="public-listing-decision"|anna@example|555 0191/,'Pending contact lookup never exposes unverified contact values or submits a decision');
 }
 assert.doesNotMatch(publicListingMarkup(property,{context:{...activeContext,matchId:'match-id'},connection:{connected:true}}),/public-listing-mutual-dock/,'An anonymous page never gains account actions');
});
test('an existing listing connection prevents reconnecting through another owned profile',()=>{
 for(const kind of ['property','search']){
  const activeKind=kind==='property'?'search':'property',field=activeKind==='property'?'property':'searchRequest',ownKey=activeKind+'-'+ 'c'.repeat(64),otherId='other-owned-'+activeKind;
  const detail=kind==='property'?property:{...property,kind:'search',key:searchKey,sourceKey:searchKey};
  const context={...activeContext,active:{...activeContext.active,kind:activeKind,id:'current-owned-'+activeKind},matchId:null,myDecision:null};
  const connection={connected:true,matchId:'other-profile-match',contact:{email:'authorized@example.test',phone:'+36 30 555 0191'},[field]:{id:otherId,title:'Másik <saját> profil',publicListingKey:ownKey}};
  assert.equal(listingScopedConnection(context,{kind,connection}),connection);
  const markup=publicListingMarkup(detail,{signedIn:true,context,connection});
  assert.doesNotMatch(markup,/data-action="public-listing-decision"/,'A different own profile cannot initiate a second connection to an already connected listing');
  assert.match(markup,/public-listing-mutual-dock/);assert.match(markup,/data-action="public-listing-open-chat" data-id="other-profile-match"/);
  assert.match(markup,/href="mailto:authorized@example.test"/);assert.match(markup,/href="tel:\+36305550191"/);
  assert.equal((markup.match(/id="public-listing-connection-context"/g)||[]).length,1);
  assert.doesNotMatch(markup,/A másik (?:kereséseddel|ingatlanoddal)|Másik &lt;saját&gt; profil|public-listing-other-connection/,'An established contact does not explain another owned profile');
  assert.ok(!markup.includes(`data-id="${otherId}"`),'The historical owned profile is not rendered as extra context');
  assert.equal(listingOtherConnectionMarkup(context,{kind,connection}),'','Existing contact choices remain sufficient without a separate relationship notice');
  const sameProfile={...connection,[field]:{...connection[field],id:context.active.id}};
  assert.equal(listingOtherConnectionMarkup(context,{kind,connection:sameProfile}),'','A stale same-profile response cannot be described as a different profile');
 }
});
test('the authenticated context can supply an existing connection without another optional lookup',()=>{
 for(const kind of ['property','search']){
  const activeKind=kind==='property'?'search':'property',field=activeKind==='property'?'property':'searchRequest';
  const detail=kind==='property'?property:{...property,kind:'search',key:searchKey,sourceKey:searchKey};
  const existingConnection={connected:true,matchId:'existing-context-match',contact:{email:'already@example.test',phone:'+36 30 555 0191'},[field]:{id:'previous-owned-profile',title:'Korábbi saját profil',publicListingKey:activeKind+'-'+ 'c'.repeat(64)}};
  const context={...activeContext,active:{...activeContext.active,kind:activeKind,id:'current-owned-profile'},matchId:null,canDecide:false,unavailableReason:'already_connected_listing',existingConnection};
  for(const connection of [undefined,{connected:false}]){
   assert.equal(listingScopedConnection(context,{kind,connection}),existingConnection,'A verified context connection remains authoritative even if an optional lookup has stale negative data');
   const markup=publicListingMarkup(detail,{signedIn:true,context,connection});
   assert.doesNotMatch(markup,/data-action="public-listing-decision"/);assert.match(markup,/data-action="public-listing-open-chat" data-id="existing-context-match"/);
   assert.match(markup,/href="mailto:already@example.test"/);assert.doesNotMatch(markup,/Korábbi saját profil|public-listing-other-connection/);assert.match(markup,/Anna elérhetőségei és beszélgetés/);
  }
  const currentOwned={...existingConnection,[field]:{...existingConnection[field],id:context.active.id}};
  assert.equal(listingOtherConnectionMarkup({...context,existingConnection:currentOwned},{kind}),'','The inverse exclusion does not call the currently owned profile another profile');
  const notConnected={...context,canDecide:true,unavailableReason:null,existingConnection:{connected:false}};
  assert.equal((listingDecisionMarkup(notConnected,{kind}).match(/data-action="public-listing-decision"/g)||[]).length,2,'Unconnected pairs retain ordinary decisions');
 }
});
test('an active matched listing retains its exact conversation instead of the newest other-profile match',()=>{
 for(const kind of ['property','search']){
  const activeKind=kind==='property'?'search':'property',field=activeKind==='property'?'property':'searchRequest',ownKey=activeKind+'-'+ 'd'.repeat(64);
  const context={...activeContext,matchId:'active-pair-match',active:{...activeContext.active,kind:activeKind,id:'active-owned-'+activeKind,title:'Aktív saját profil',publicListingKey:ownKey}};
  const raw={connected:true,matchId:'newer-other-pair-match',unread:7,seenAt:'2026-12-01T10:00:00Z',contact:{email:'authorized@example.test'},[field]:{id:'other-owned-profile',title:'Másik saját profil',publicListingKey:activeKind+'-'+ 'e'.repeat(64)}};
  const before=structuredClone(raw),scoped=listingScopedConnection(context,{kind,connection:raw});
  assert.equal(scoped.matchId,'active-pair-match');assert.equal(scoped[field].id,context.active.id);assert.equal(scoped[field].title,context.active.title);assert.equal(scoped[field].publicListingKey,ownKey);
  assert.equal(scoped.contact,raw.contact,'The existing viewed-listing contact permission is retained');assert.equal(scoped.unread,0);assert.equal(Object.hasOwn(scoped,'seenAt'),false,'Unknown current-pair first-view state is never borrowed from another pair');assert.deepEqual(raw,before,'Presentation cannot mutate the account-wide contact record');
  const dock=listingDecisionMarkup(context,{kind,connection:raw});assert.match(dock,/data-action="public-listing-open-chat" data-id="active-pair-match"/);assert.doesNotMatch(dock,/newer-other-pair-match|connection-unread-badge|public-listing-decision"/);
  assert.equal(listingOtherConnectionMarkup(context,{kind,connection:raw}),'','A matched active pair does not show the pending-pair historical notice');
  const current={...raw,matchId:context.matchId,[field]:{id:context.active.id}};
  assert.equal(listingScopedConnection(context,{kind,connection:current}),current);assert.equal(listingScopedConnection(context,{kind,connection:current}).seenAt,raw.seenAt,'Exact current-match read evidence remains intact');
 }
});
test('account-wide contact access without a relevant active pair remains available while own listings suppress it',()=>{
 const raw={connected:true,matchId:'historical-match',contact:{email:'authorized@example.test'}};
 for(const context of [null,{active:null,unavailableReason:'no_active_profile'},{active:{kind:'property',id:'unrelated-home'},unavailableReason:'opposite_profile_required'}]){
  assert.equal(listingScopedConnection(context,{kind:'property',connection:raw}),raw);
  assert.match(listingDecisionMarkup(context,{kind:'property',connection:raw}),/data-action="public-listing-open-chat" data-id="historical-match"/);
  assert.equal(listingOtherConnectionMarkup(context,{kind:'property',connection:raw}),'');
 }
 const own={...activeContext,unavailableReason:'own_listing'};
 assert.equal(listingScopedConnection(own,{kind:'property',connection:raw}),null);assert.equal(listingOtherConnectionMarkup(own,{kind:'property',connection:raw}),'');
 assert.doesNotMatch(publicListingMarkup(property,{signedIn:true,context:own,connection:raw}),/id="public-listing-connection-context"|public-listing-mutual-dock|authorized@example/);
});

test('mutual contact cards and detail footers share exact copy, artwork and escaped action metadata',()=>{
 const markup=mutualContactMarkup({className:'connection-mutual-contact',action:'contact',data:{id:'match"<&',invalid_key:'ignored'}});
 assert.match(markup,/class="mutual-contact-panel connection-mutual-contact"/);assert.match(markup,/Az érdeklődés kölcsönös!/);assert.match(markup,/data-part="phone"/);assert.match(markup,/data-part="message"/);assert.match(markup,/class="btn btn-orange" data-action="contact" data-id="match&quot;&lt;&amp;"/);assert.doesNotMatch(markup,/data-invalid_key|incoming-like|incoming-pass|public-listing-decision/);
});
test('direct partial public listing decisions need no discovery consent or exact-first prompt',()=>{
 const partial={...activeContext,isExact:false,compatibilityScore:74,requiresApproximateConsent:true};
 for(const hasUnseenExact of [false,true]){
  const markup=publicListingMarkup(property,{signedIn:true,context:{...partial,hasUnseenExact}});
  assert.equal((markup.match(/data-action="public-listing-decision"/g)||[]).length,2);
  assert.doesNotMatch(markup,/data-action="public-listing-approximate"|Előbb nézd meg|Részleges találatok megjelenítése/);
 }
 for(const denied of [{compatible:false},{canDecide:false}])assert.doesNotMatch(publicListingMarkup(property,{signedIn:true,context:{...partial,...denied}}),/data-action="public-listing-decision"/);
});
test('public locations link to the map only when a safe map descriptor is available',()=>{
 const linked=publicListingMarkup(property,{mapAvailable:true});assert.match(linked,/data-action="public-listing-map"/);assert.match(linked,/data-kind="property" data-key="property-/);
 for(const value of ['Titkos út','99999','47.53','21.62'])assert.equal(linked.includes(value),false,value);
 const streetSearch={kind:'search',key:searchKey,title:'Nádor utcában keresek',listing:{locations:['Budapest V. kerület, Nádor utca'],type:'Lakás'}};
 assert.doesNotMatch(publicListingMarkup(streetSearch,{mapAvailable:false}),/data-action="public-listing-map"/);
 assert.match(publicListingMarkup(streetSearch,{mapAvailable:true}),/data-action="public-listing-map"/);
});
test('detail creation actions are repeated at top and bottom without a redundant invitation heading',()=>{
 const markup=publicListingMarkup(property);assert.equal((markup.match(/data-action="onboarding-start"/g)||[]).length,2);assert.doesNotMatch(markup,/Ilyen otthont keresel\?/);
 const searchMarkup=publicListingMarkup({kind:'search',key:searchKey,listing:{type:'Lakás',minEnergyRating:'C'}});
 assert.equal((searchMarkup.match(/data-action="onboarding-copy-search"/g)||[]).length,2);assert.match(searchMarkup,/Minimum energetikai besorolás/);assert.doesNotMatch(searchMarkup,/Minimum energetikai tanúsítvány/);
});
test('floor alternatives and attic choices are described with their actual OR semantics',()=>{
 const markup=publicListingMarkup({kind:'search',key:searchKey,listing:{type:'Lakás',floors:[3],atticPreference:'only'}});
 assert.match(markup,/3\. emelet vagy tetőtér/);assert.doesNotMatch(markup,/Tetőtéri ingatlant keres|Csak tetőtéri/);
 assert.match(publicListingMarkup({kind:'search',key:searchKey,listing:{type:'Lakás',floors:[],atticPreference:'only'}}),/Csak tetőtéri ingatlan/);
});

test('interest presentation combines phone and message and preserves the requested sent copy',()=>{
 const markup=interestIconMarkup('large " contact');
 assert.equal((markup.match(/<svg\b/g)||[]).length,1);assert.equal((markup.match(/<path\b/g)||[]).length,2);
 assert.match(markup,/data-icon="contact"/);assert.match(markup,/data-part="phone"/);assert.match(markup,/data-part="message"/);
 assert.match(markup,/class="large &quot; contact"/);
 assert.equal(INTEREST_SENT_MESSAGE,'Elküldtük érdeklődésedet! Most a másik félen a sor, hogy felvegyétek a kapcsolatot.');
});
test('shared decision docks always offer the same two choices and escape listing metadata',()=>{
 const markup=decisionDockMarkup({likeAction:'incoming-like',passAction:'incoming-pass',data:{id:'unsafe" onclick="bad',kind:'search','invalid"':'ignored'},cost:2,decision:'passed',message:'<untrusted>'});
 assert.equal((markup.match(/<button\b/g)||[]).length,2);assert.equal((markup.match(/ disabled>/g)||[]).length,2);assert.doesNotMatch(markup,/decision-headings|>Tetszik</);assert.match(markup,/decision-pass-caption[^>]*><span class="decision-caption-text">Nem az igazi<\/span>/);
 assert.match(markup,/decision is-selected[^>]*data-action="incoming-pass"[^>]*aria-pressed="true"/);assert.match(markup,/data-part="phone"/);assert.match(markup,/data-part="message"/);
 assert.match(markup,/data-id="unsafe&quot; onclick=&quot;bad"/);assert.doesNotMatch(markup,/data-invalid|<untrusted>|Részletek/);assert.match(markup,/&lt;untrusted&gt;/);
});
test('advancing decision captions keep two deliberate lines and inline dynamic coins without another cost row',()=>{
 for(const cost of [0,1,2]){
  const markup=decisionDockMarkup({cost,advanceAfterPass:true});assert.match(markup,/decision-caption-text">Nem az igazi,<br>\s*lássuk a következőt!/);assert.match(markup,/decision-caption-text">Vegyük fel<br>\s*a kapcsolatot!/);
  assert.equal((markup.match(/class="decision-credit-cost"/g)||[]).length,cost?1:0);if(cost){assert.match(markup,new RegExp('aria-label="'+cost+' kredit"'));assert.match(markup,new RegExp('<text[^>]*>'+cost+'<\\/text>'));}assert.doesNotMatch(markup,/<small>\s*\d+ kredit<\/small>/);
 }
 const custom=decisionDockMarkup({passLabel:'Köszönöm, nem',likeLabel:'Elfogadom',cost:2});assert.match(custom,/decision-caption-text">Köszönöm, nem<\/span>/);assert.match(custom,/decision-caption-text">Elfogadom/);assert.doesNotMatch(custom,/lássuk a következőt|vegyük fel|Vegyük fel/,'An explicit request popup retains its short reply captions');
});
test('only discovery-returning detail decisions promise another recommendation',()=>{
 for(const returnPage of [undefined,'discover','incoming','outgoing','matches','messages','landing'])for(const pending of [false,true]){
  const context={...activeContext,item:{...activeContext.item,...(pending?{likedYou:true,incomingDecisionId:'request-one',ownerFirstName:'Anna'}:{})}};
  const markup=publicListingMarkup(property,{signedIn:true,context,returnPage});
  const caption=markup.match(/class="decision-pass-caption"[^>]*><span class="decision-caption-text">([\s\S]*?)<\/span>/)?.[1];assert.ok(caption);
  const short=pending?'Köszönöm, nem':'Nem az igazi';
  assert.equal(caption,returnPage==='discover'?short+',<br>\nlássuk a következőt!':short,`${returnPage??'direct'} / pending=${pending}`);
 }
 const card=decisionDockMarkup({passAction:'incoming-pass',likeAction:'incoming-like'});assert.match(card,/decision-caption-text">Nem az igazi<\/span>/);assert.doesNotMatch(card,/lássuk a következőt/,'Incoming cards remain in their current list');
});
test('only actionable pending listing requests get the dock tab, retaining two existing decision actions',()=>{
 const pending={likedYou:true,incomingDecisionId:'incoming-one',kind:'property',id:'property-id'};
 for(const [changes,expected]of [[{},true],[{likedYou:false},false],[{incomingDecisionId:null},false],[{myDecision:'passed'},false],[{matchId:'matched'},false],[{isExpired:true},false]]){
  const context={...activeContext,item:{...activeContext.item,...pending,...changes}},markup=publicListingMarkup(property,{signedIn:true,context});assert.equal(markup.includes('class="decision-incoming-request"'),expected,JSON.stringify(changes));assert.doesNotMatch(markup,/id="public-listing-incoming-interest-region"/,'The public listing has no separate top request banner');
  if(expected){assert.match(markup,/data-request-context="listing"/);assert.match(markup,/fel szeretné venni veled a kapcsolatot/);assert.match(markup,/decision-caption-text">Köszönöm, nem<\/span>/);assert.match(markup,/Elfogadom, vegyük fel<br>\s*a kapcsolatot!/);}
 }
 for(const terminal of [{myDecision:'passed'},{myDecision:'liked'},{matchId:'already-matched'}])assert.doesNotMatch(publicListingMarkup(property,{signedIn:true,context:{...activeContext,...terminal,item:{...activeContext.item,...pending}}}),/class="decision-incoming-request"/);
 const dangerous=decisionDockMarkup({incomingRequest:{action:'incoming-request-info',senderName:'Anna <script> & "név"',data:{'request-context':'listing',kind:'property',id:'unsafe" onclick="evil'}}});assert.match(dangerous,/class="decision-incoming-sender"[^>]*>Anna &lt;script&gt; &amp; &quot;név&quot;<\/span>/);assert.match(dangerous,/aria-label="Anna &lt;script&gt; &amp; &quot;név&quot; fel szeretné venni/);assert.doesNotMatch(dangerous,/<script>/);assert.match(dangerous,/data-id="unsafe&quot; onclick=&quot;evil"/);const tab=dangerous.match(/<button[^>]*class="decision-incoming-request"[^>]*>/)?.[0]||'';assert.ok(tab);assert.ok(![...tab.matchAll(/\s([\w-]+)="[^"]*"/g)].some(([,name])=>name==='onclick'),'Escaped request IDs cannot introduce a second HTML attribute');
});
test('signed-in missing or wrong-kind active profiles offer selecting or creating the opposite kind',()=>{
 for(const context of [{unavailableReason:'no_active_profile',active:null,item:null},{unavailableReason:'opposite_profile_required',active:{kind:'property',title:'Másik ingatlan'},item:null}]){
  const markup=publicListingMarkup(property,{signedIn:true,context});
  assert.match(markup,/data-action="public-listing-profiles"/);assert.match(markup,/data-action="public-listing-new-profile" data-kind="search"/);
  assert.doesNotMatch(markup,/data-action="public-listing-decision"/);assert.doesNotMatch(markup,/data-action="auth-mode"/);
 }
 const protectedMarkup=publicListingMarkup(property,{signedIn:true,context:{unavailableReason:'own_listing',active:activeContext.active,item:null}});
 assert.doesNotMatch(protectedMarkup,/data-action="public-listing-decision"|data-action="public-listing-profiles"/);
});
test('authenticated foreign listing details offer one discreet report by public key without an active profile',()=>{
 for(const unavailableReason of ['no_active_profile','opposite_profile_required','agent_pair_forbidden']){
  const markup=publicListingMarkup(property,{signedIn:true,context:{unavailableReason,active:null,item:null}}),button=markup.match(/<button[^>]*data-action="public-listing-report"[^>]*>/)?.[0];
  assert.ok(button,unavailableReason);assert.match(markup,/public-listing-report-tools/);assert.match(markup,/Hirdetés jelentése/);assert.ok(button.includes('data-key="'+property.key+'"'));assert.doesNotMatch(button,/data-id=|ownerId|email|phone/);
 }
 for(const options of [{signedIn:false},{signedIn:true,context:null},{signedIn:true,context:{unavailableReason:'own_listing'}}])assert.doesNotMatch(publicListingMarkup(property,options),/data-action="public-listing-report"/,'Own, anonymous and unknown-owner contexts expose no report action');
});
test('search detail reporting follows every content section immediately above the footer',()=>{
 const detail={kind:'search',key:searchKey,sourceKey:searchKey,title:'Lakást keresek',listing:{type:'Lakás',maxPrice:85}};
 const context={unavailableReason:'opposite_profile_required',active:{kind:'search',id:'own-search'},item:null};
 const markup=publicListingMarkup(detail,{signedIn:true,context});
 const row=markup.match(/<section class="public-listing-invitation"[^>]*>([\s\S]*?)<\/section>/)?.[1];
 assert.ok(row);assert.match(row,/data-action="onboarding-copy-search"/);assert.doesNotMatch(row,/data-action="public-listing-report"/);assert.ok(markup.indexOf('public-listing-report-tools')>markup.indexOf('public-listing-connection-context'));assert.match(markup,/public-listing-report-tools[\s\S]*?<\/div><\/main>/);assert.equal((markup.match(/data-action="public-listing-report"/g)||[]).length,1);
 for(const options of [{signedIn:false},{signedIn:true,context:null},{signedIn:true,context:{unavailableReason:'own_listing'}}])assert.doesNotMatch(publicListingMarkup(detail,options),/data-action="public-listing-report"/);
});
test('own listing details replace creation and profile options with their notice and exact owned actions',()=>{
 for(const kind of ['property','search']){
  const detail=kind==='property'?property:{kind:'search',key:searchKey,sourceKey:searchKey,title:'Saját keresésem',listing:{type:'Lakás',locations:['Debrecen'],maxPrice:90}};
  const context={...activeContext,active:{...activeContext.active,kind:kind==='property'?'search':'property'},unavailableReason:'own_listing',ownProfile:{kind,id:'owned-'+kind},ownProfileActivity:{kind,id:'owned-'+kind,unreadMessageCount:3}};
  assert.equal(listingContextMarkup(context,{kind}),'','Canonical ownership overrides even a stale active-profile comparison');
  const markup=publicListingMarkup(detail,{signedIn:true,context,connection:{connected:true}});
  assert.match(markup,/class="public-listing-own-notice"/);assert.match(markup,/class="public-listing-own-message" role="status"/);assert.ok(markup.includes('>Ez a saját '+(kind==='property'?'ingatlanod':'keresésed')+'.</span>'));
  assert.doesNotMatch(markup,/class="public-listing-context|class="public-listing-invitation|data-action="(?:onboarding-start|onboarding-copy-search|public-listing-profiles|public-listing-new-profile|public-listing-decision)"/);
  for(const action of ['messages','stats','edit'])assert.ok(markup.includes('data-action="public-listing-own-'+action+'" data-kind="'+kind+'" data-id="owned-'+kind+'"'));
  assert.equal(markup.includes('Statisztikák és visszajelzések'),kind==='property');assert.match(markup,/3 olvasatlan üzenet/);assert.match(markup,/connection-unread-badge profile-activity-badge is-inactive is-new"[^>]*>3 új<\/span>/);
  const activeOwn=publicListingMarkup(detail,{signedIn:true,context:{...context,active:{kind,id:'owned-'+kind}}});assert.match(activeOwn,/connection-unread-badge profile-activity-badge is-active is-new"[^>]*>3 új<\/span>/);
  const ownWithoutComparison=publicListingMarkup(detail,{signedIn:true,context:{...context,active:null,ownProfileActive:false}});assert.match(ownWithoutComparison,/connection-unread-badge profile-activity-badge is-inactive is-new"[^>]*>3 új<\/span>/,'An owned detail with no comparison still uses the verified workspace active identity');
  assert.match(markup,/<h1>/);assert.match(markup,/public-listing-specification/);
 }
 const pending=publicListingMarkup(property,{signedIn:true,context:null});
 assert.doesNotMatch(pending,/data-action="(?:onboarding-start|onboarding-copy-search)"/,'Unknown authenticated ownership never flashes guest creation actions');
 assert.doesNotMatch(publicListingMarkup(property),/public-listing-own-notice/,'Anonymous viewing does not invent ownership');
});
test('search detail replacement preserves the separate search-cloning action',()=>{
 const detail={kind:'search',key:searchKey,sourceKey:searchKey,title:'Házat keresek',listing:{type:'Ház',locations:['Debrecen'],maxPrice:90}};
 const context={...activeContext,active:{kind:'property',id:'own-property',title:'Saját házam',type:'Ház',locations:['Debrecen'],price:80}};
 const markup=publicListingMarkup(detail,{signedIn:true,context});
 assert.match(markup,/Aktív ingatlanod/);assert.match(markup,/Saját házam/);assert.match(markup,/data-action="public-listing-new-profile" data-kind="property"/);
 assert.match(markup,/class="public-listing-relevance-header"><h3>Relevancia ehhez a kereséshez/);
 assert.doesNotMatch(markup,/Erről a keresésről döntesz|public-listing-target-response/);assert.match(markup,/<h1>Házat keresek<\/h1>/);assert.equal((markup.match(/data-action="public-listing-decision"/g)||[]).length,2);
 assert.doesNotMatch(markup,/data-action="onboarding-start"/);assert.equal((markup.match(/data-action="onboarding-copy-search"/g)||[]).length,1);
});

test('listing relevance shares concise discovery criteria and shows only the opposite side of differences',()=>{
 const detail=(key,label,matches,expected='SAJÁT KERESÉSI ÉRTÉK',actual='MÁSIK INGATLAN ÉRTÉKE')=>({key,label,matches,expected,actual});
 const item={kind:'property',matchDetails:[detail('type','Típus',true),detail('location','Helyszín',true),detail('price','Ár',false),detail('rooms','Szobaszám',true),detail('floor','Emelet',true),detail('excludeTopFloor','Zárószint',false),detail('atticPreference','Tetőtér',true)]};
 const context={...activeContext,isExact:false,compatibilityScore:73,item};
 const buyer=listingContextMarkup(context,{kind:'property'});
 assert.match(buyer,/Az elképzeléseidtől eltérő paraméterek/);assert.doesNotMatch(buyer,/Nem teljesülő feltételek/);assert.match(buyer,/Teljesülő feltételek/);assert.match(buyer,/Megfelelő szobaszám/);
 assert.match(buyer,/MÁSIK INGATLAN ÉRTÉKE/);assert.doesNotMatch(buyer,/SAJÁT KERESÉSI ÉRTÉK/);
 assert.equal((buyer.match(/data-criterion="floor"/g)||[]).length,1);assert.match(buyer,/Nem megfelelő emelet/);assert.doesNotMatch(buyer,/data-criterion="(?:type|location|excludeTopFloor|atticPreference)"/);
 const seller=listingContextMarkup({...context,active:{...context.active,kind:'property'},item:{...item,kind:'search'}},{kind:'search'});
 assert.match(seller,/Nem teljesülő feltételek/);assert.doesNotMatch(seller,/Az elképzeléseidtől eltérő paraméterek/);assert.match(seller,/Teljesülő feltételek/);
 assert.match(seller,/SAJÁT KERESÉSI ÉRTÉK/);assert.doesNotMatch(seller,/MÁSIK INGATLAN ÉRTÉKE/);
 assert.ok(seller.includes(matchComparisonMarkup({...item,kind:'search'},{otherIsSearch:true})),'All seller comparison surfaces use the search-specific heading and requested values');
 assert.ok(buyer.includes(matchComparisonMarkup(item,{otherIsSearch:false})),'Details use the same markup as discovery');
 const escaped=matchComparisonMarkup({matchDetails:[detail('price','<unsafe>',false,'<expected>','<actual>')]});
 assert.match(escaped,/&lt;unsafe&gt;/);assert.match(escaped,/&lt;actual&gt;/);assert.doesNotMatch(escaped,/<unsafe>|<actual>/);
});
test('zero-percent detail and comparison surfaces keep concrete failed criteria and safe fulfilled criteria',()=>{
 const home={ownerId:'seller',locationId:'city:Debrecen',city:'Debrecen',type:'Lakás',price:10000,area:60,rooms:3,hideStreet:true,street:'PRIVATE-STREET',houseNumber:'PRIVATE-HOUSE'};
 const search={ownerId:'buyer',locationIds:['city:Debrecen'],type:'Lakás',maxPrice:1,minArea:50,minRooms:4};
 const evaluation=evaluateMatch(home,search);
 assert.equal(evaluation.score,0);assert.equal(evaluation.eligible,true);
 const context={...activeContext,compatibilityScore:0,isExact:false,item:{...evaluation,kind:'property'}};
 const buyer=listingContextMarkup(context,{kind:'property'});
 assert.match(buyer,/class="match-score-value">0%<\/span><small class="match-score-label">egyezés/);assert.match(buyer,/Az elképzeléseidtől eltérő paraméterek/);
 assert.match(buyer,/data-criterion="price"/);assert.match(buyer,/10000 M Ft/);assert.match(buyer,/data-criterion="rooms"/);assert.match(buyer,/Megfelelő alapterület/);
 assert.doesNotMatch(buyer,/data-criterion="(?:type|location)"|PRIVATE-STREET|PRIVATE-HOUSE/);
 const incompatible=evaluateMatch({...home,type:'Ház'},search);
 const wrongType=listingContextMarkup({...context,compatible:false,item:{...incompatible,kind:'property'}},{kind:'property'});
 assert.match(wrongType,/data-criterion="type"/);assert.match(wrongType,/>Ház<\/span>/);assert.match(wrongType,/Teljesülő feltételek/);
 const elsewhere=evaluateMatch({...home,locationId:'city:Szeged',city:'Szeged'},search);
 const wrongLocation=matchComparisonMarkup(elsewhere);
 assert.match(wrongLocation,/data-criterion="location"/);assert.match(wrongLocation,/>Szeged<\/span>/);assert.doesNotMatch(wrongLocation,/NaN|Infinity|km-re/);
 const sellerEvaluation=evaluateMatch({...home,type:'Ház',price:80},{...search,maxPrice:987.654321,publicMaxPrice:70},{perspective:'seller'});
 const seller=listingContextMarkup({...context,compatible:false,active:{...context.active,kind:'property'},item:{...sellerEvaluation,kind:'search'}},{kind:'search'});
 assert.match(seller,/Nem teljesülő feltételek/);assert.match(seller,/legfeljebb 70 M Ft/);assert.match(seller,/>Lakás<\/span>/);
 assert.doesNotMatch(seller,/987[.,]654321|PRIVATE-STREET|PRIVATE-HOUSE/);
});
test('missing zero-percent explanations use one explicit fallback instead of a blank relevance section',()=>{
 const fallback=/Ehhez az egyezéshez nincsenek megjeleníthető feltételek\./;
 for(const item of [{score:0},{compatible:false},{eligible:false,matchDetails:[]},{score:0,matchDetails:[{key:'type',label:'Ingatlantípus',expected:'Lakás',actual:'Lakás',matches:true}]}])assert.match(matchComparisonMarkup(item),fallback);
 assert.match(listingContextMarkup({...activeContext,compatibilityScore:0,item:{kind:'property'}},{kind:'property'}),fallback);
 assert.equal(matchComparisonMarkup({score:100,matchDetails:[{key:'type',label:'Ingatlantípus',expected:'Lakás',actual:'Lakás',matches:true},{key:'location',label:'Helyszín',expected:'Debrecen',actual:'Debrecen',matches:true}]}),'','Always-fulfilled hard criteria stay omitted rather than claiming missing details');
 assert.doesNotMatch(listingContextMarkup({...activeContext,compatibilityScore:'unavailable'},{kind:'property'}),/class="match-score-value">0%<\/span><small class="match-score-label">egyezés/,'A missing score must not become a fabricated zero');
});
test('profile choices show only the expected owned kind with each score, active state and pagination',()=>{
 const page={kind:'search',hasMore:true,items:[
  {profile:{kind:'search',id:'mine-1',title:'Pontos keresés <jó>',locations:['Debrecen'],maxPrice:75,minRooms:2},score:94,isActive:true,compatible:true},
  {profile:{kind:'search',id:'mine-2',title:'Másik keresés',locations:['Szeged']},score:0,isActive:false,compatible:false},
  {profile:{kind:'property',id:'wrong-kind',title:'Másik oldali profil'},score:100}
 ]};
 const markup=listingProfileOptionsMarkup(page);
 assert.equal((markup.match(/data-action="public-listing-select-profile"/g)||[]).length,2);
 assert.match(markup,/94%/);assert.match(markup,/0%/);assert.match(markup,/aria-pressed="true"/);assert.match(markup,/Aktív/);
 assert.match(markup,/Pontos keresés &lt;jó&gt;/);assert.doesNotMatch(markup,/wrong-kind|Másik oldali profil/);
 assert.match(markup,/data-action="public-listing-profiles-more"/);assert.match(markup,/data-action="public-listing-new-profile" data-kind="search"/);
 const busy=listingProfileOptionsMarkup(page,{switchingId:'mine-1'});assert.match(busy,/data-id="mine-1" aria-pressed="true" disabled/);assert.match(busy,/Profilváltás/);
});
test('profile picker errors remain text and unavailable pair gates do not offer activating a profile',()=>{
 const failure=listingProfileOptionsMarkup({kind:'property',items:[]},{error:'<img src=x onerror=alert(1)>'});
 assert.match(failure,/data-action="public-listing-profiles-retry"/);assert.match(failure,/role="alert"/);assert.doesNotMatch(failure,/<img/);assert.match(failure,/&lt;img/);
 for(const reason of ['own_listing','agent_pair_forbidden']){
  const markup=listingProfileOptionsMarkup({kind:'search',items:[],unavailableReason:reason});
  assert.doesNotMatch(markup,/data-action="public-listing-select-profile"|data-action="public-listing-new-profile"/);assert.match(markup,/data-action="close"/);
 }
});

test('every detail advertiser name opens a dialog while only verified signed-in contacts enter quick actions',()=>{
 const connection={connected:true,matchId:'match-1',contact:{name:'PRIVATE-FULL-NAME',email:'anna@example.test',phone:'+36 30 555 0191'}};
 for(const signedIn of [false,true])for(const connected of [false,true]){
  const html=publicListingMarkup(property,{signedIn,connection:{...connection,connected}});
  assert.match(html,/data-action="public-listing-contact-info"/);assert.match(html,/class="owner-first-name public-author-name"/);
  assert.equal(html.includes('href="mailto:anna@example.test"'),signedIn&&connected);
  assert.equal(html.includes('href="tel:+36305550191"'),signedIn&&connected);
  assert.doesNotMatch(html,/PRIVATE-FULL-NAME/);
 }
 const author=publicAuthorMarkup({ownerFirstName:'Anna',ownerAccountType:'private'},{clickable:true,contactAvailable:true});
 assert.match(author,/Anna elérhetőségei és beszélgetés/);assert.equal((author.match(/<button\b/g)||[]).length,2,'Contact and account explanation are sibling buttons');
 const ordinary=publicAuthorMarkup({ownerFirstName:'Anna'});assert.equal((ordinary.match(/<span\b/g)||[]).length,(ordinary.match(/<\/span>/g)||[]).length,'Account icons do not close an ancestor span');
});
test('connected detail and card quick actions share exact safe contact targets and icons',()=>{
 const contact={phone:'06 30 555 0191',email:'anna+otthon@example.test'},id='match"<&',connection={connected:true,matchId:id,contact};
 const detail=publicListingMarkup(property,{signedIn:true,connection}),card=connectionQuickActionsMarkup({id,partner:contact},{chatAction:'public-listing-open-chat',className:'public-listing-decision-dock public-listing-decisions public-listing-mutual-dock'});
 assert.ok(detail.includes(card),'Detail renders the same shared quick-action markup');assert.match(card,/data-id="match&quot;&lt;&amp;"/);assert.match(card,/href="tel:\+36305550191"/);assert.match(card,/href="mailto:anna%2Botthon@example.test"/);
 for(const partner of [{phone:'javascript:alert(1)',email:'bad@example.test?subject=private'},{phone:'+36 30 555 0191;ext=12',email:'" onmouseover="bad'}]){
  const html=connectionQuickActionsMarkup({id:'m',partner});assert.equal((html.match(/aria-disabled="true"/g)||[]).length,2);assert.doesNotMatch(html,/href=|javascript:|onmouseover/);
 }
});

test('clean public routes keep app identities without adding a fragment and preserve campaign attribution on exit',()=>{
 const location={pathname:'/ingatlan/'+key,search:'?utm_source=google&utm_campaign=elado',hash:''},writes=[],history={state:{origin:'discover'},replaceState(state,_title,url){writes.push({state,url});const target=new URL(url,'https://otthonra.example');Object.assign(location,{pathname:target.pathname,search:target.search,hash:target.hash});},pushState(state,_title,url){this.replaceState(state,_title,url);}};
 let notifications=0;const route=createPublicRouteLocation(location,history,()=>notifications++);
 assert.equal(route.hash,'#listing/property/'+key);route.normalize();assert.equal(writes.length,0,'A clean listing URL must stay clean');
 route.hash='discover';assert.equal(writes[0].url,'/?utm_source=google&utm_campaign=elado#discover');assert.equal(route.hash,'#discover');assert.equal(notifications,1);
 location.pathname='/otthonkeresoknek/';location.hash='';assert.equal(route.hash,'#campaign/buyer');
 location.pathname='/eladoknak/';assert.equal(route.hash,'#campaign/seller');
 location.hash='#register';route.normalize();assert.equal(location.pathname,'/');assert.equal(location.search,'?utm_source=google&utm_campaign=elado');assert.equal(route.hash,'#register');
});

test('current-profile summaries link to the already supplied owned public key',()=>{
 const key='search-'+ 'a'.repeat(64),context={active:{kind:'search',id:'owned-search',title:'Saját keresésem',publicListingKey:key},item:{matchDetails:[]},compatibilityScore:100};
 const markup=listingContextMarkup(context,{kind:'property'});assert.match(markup,new RegExp('href="/kereses/'+key+'" data-action="own-profile" data-kind="search" data-id="owned-search"'));
 assert.doesNotMatch(listingContextMarkup({...context,active:{...context.active,publicListingKey:'javascript:alert(1)'}},{kind:'property'}),/href="javascript:/);
});

test('match score colors use the requested continuous ranges without coloring missing values',()=>{
 for(const [value,color] of [[100,'green'],[101,'green'],[99.99,'blue'],[90,'blue'],[89.99,'purple'],[80,'purple'],[79.99,'yellow'],[70,'yellow'],[69.99,'orange'],[50,'orange'],[49.99,'red'],[0,'red'],[-1,'red'],['90','blue']])assert.equal(matchScoreClass(value),'match-score match-score-'+color);
 for(const value of [null,undefined,'',NaN,Infinity,'not-a-score','<script>'])assert.equal(matchScoreClass(value),'');
});

test('detail relevance and all own-profile choices share the compatibility palette in both perspectives',()=>{
 for(const [score,color] of [[100,'green'],[90,'blue'],[80,'purple'],[70,'yellow'],[50,'orange'],[0,'red']]){
  const context={...activeContext,compatibilityScore:score};
  const buyer=listingContextMarkup(context,{kind:'property'}),seller=listingContextMarkup({...context,active:{kind:'property',id:'owned-property',title:'Kertes otthonom',price:70}},{kind:'search'});
  for(const markup of [buyer,seller])assert.ok(markup.includes('class="public-listing-match-score match-score match-score-'+color+'"'));
  for(const kind of ['property','search']){
   const markup=listingProfileOptionsMarkup({kind,items:[{profile:{kind,id:'owned',title:'Saját profil'},score}]});
   assert.ok(markup.includes('class="listing-profile-option-score match-score match-score-'+color+'"'));
  }
 }
});

test('land listings show planning limits and utilities without residential facts',()=>{
 const land={...property,listing:{...property.listing,type:'Telek',area:1200,rooms:0,wholeRooms:null,halfRooms:null,landType:'Lakóövezeti telek',landPosition:'Belterület',landZone:'Lke',maxBuildability:0,maxBuildingHeight:6.5,landElectricity:'plot',landWater:'street',landGas:'none',landSewer:''}};
 const markup=publicListingMarkup(land);
 for(const value of ['Lakóövezeti telek','Belterület','Lke','0%','6,5 m','Telken belül','Utcában'])assert.ok(markup.includes(value),value);
 assert.doesNotMatch(markup,/<dt>(?:Szobák|Állapot|Emelet|Falazat|Fűtés típusa|Lift|Erkély)<\/dt>/);
 assert.doesNotMatch(publicPropertyCard({...land.listing,sourceKey:key}),/szoba/);
});
test('land search pages expose minimum planning criteria and no room bounds',()=>{
 const listing={type:'Telek',title:'Építési telket keresek',locations:['Debrecen'],maxPrice:40,minArea:600,maxArea:1500,minRooms:3,maxRooms:5,landTypes:['Lakóövezeti telek'],landPositions:['Belterület'],landZones:['Lke'],minBuildability:30,minBuildingHeight:6,landElectricityOptions:['plot','street'],landWaterOptions:['plot']};
 const markup=publicListingMarkup({kind:'search',key:searchKey,sourceKey:searchKey,title:listing.title,ownerFirstName:'Anna',listing});
 for(const value of ['Minimum beépíthetőség','30%','Minimum épületmagasság','6 m','Lke'])assert.ok(markup.includes(value),value);
 assert.doesNotMatch(markup,/<dt>(?:Szobaszám|Állapot|Emelet|Falazat|Fűtés típusa|Lift|Költözés)<\/dt>/);
 assert.doesNotMatch(publicSearchCard({...listing,key:searchKey,sourceKey:searchKey}),/szoba/);
});

test('commercial public cards and full listings expose subtype instead of room facts',()=>{
 const p={...property,listing:{...property.listing,type:'Üzlethelyiség',commercialType:'Utcai bejáratos',rooms:999,wholeRooms:999,halfRooms:999}},q={kind:'search',key:searchKey,sourceKey:searchKey,title:'Udvari üzletet keresek',listing:{type:'Üzlethelyiség',commercialTypes:['Udvarban található','Egyéb'],locations:['Debrecen'],minRooms:999,maxRooms:999,minArea:40,maxPrice:45}};
 const propertyPage=publicListingMarkup(p),searchPage=publicListingMarkup(q);assert.match(propertyPage,/Üzlethelyiség típusa/);assert.match(propertyPage,/Utcai bejáratos/);assert.match(searchPage,/Udvarban található vagy Egyéb/);
 for(const html of [propertyPage,searchPage,publicPropertyCard({...p.listing,key}),publicSearchCard({...q.listing,key:searchKey})])assert.doesNotMatch(html,/szoba|Szobák|Szobaszám|999/);
});

test('sent request panels use emphasized relative time and separate sent, expiry and rejection dates',()=>{
 const at='2026-12-15T10:00:00Z',base={kind:'property',id:'foreign',ownerFirstName:'Anna <script>',myDecisionId:'own-positive',myDecision:'liked',myDecisionAt:'2026-12-12T10:00:00Z',oppositeDecisionLiked:null};
 let markup=requestDecisionPanelMarkup(base,{at,className:'detail-frame'});assert.match(markup,/Kapcsolatfelvételi kérelem elküldve <strong>3 napja<\/strong>/);assert.doesNotMatch(markup,/decision-change/);assert.match(markup,/request-decision-panel is-pending detail-frame/);assert.match(markup,/class="request-decision-summary"/);
 markup=requestDecisionPanelMarkup({...base,myDecisionAt:'2026-12-15T09:00:00Z'},{at});assert.match(markup,/elküldve <strong>ma<\/strong>/);assert.doesNotMatch(markup,/0 napja/);
 const expired={...base,myDecisionAt:'2026-12-01T10:00:00Z'};markup=requestDecisionPanelMarkup({item:expired,myDecision:'liked',likeCost:2},{at});assert.match(markup,/request-decision-panel is-expired/);assert.match(markup,/Kapcsolatfelvételi kérelem elküldve: <strong><time datetime="2026-12-01T10:00:00\.000Z">/);assert.match(markup,/<span class="request-decision-status">Lejárt: <time datetime="2026-12-15T10:00:00\.000Z">/);assert.match(markup,/data-action="decision-change" data-change="resend" data-kind="property" data-id="foreign" data-decision-id="own-positive"/);assert.match(markup,/Újraküldés/);assert.equal((markup.match(/class="decision-credit-cost"/g)||[]).length,1);assert.match(markup,/aria-label="2 kredit"/);assert.doesNotMatch(markup,/class="decision(?: like)?"/);
 const before=requestDecisionPanelMarkup(expired,{at:'2026-12-15T09:59:59.999Z'});assert.match(before,/is-pending/);assert.match(before,/<strong>13 napja<\/strong>/);assert.doesNotMatch(before,/Újraküldés/);
 const declined={...base,oppositeDecisionId:'negative',oppositeDecisionLiked:false,oppositeDecisionAt:'2026-12-14T10:00:00Z'};markup=requestDecisionPanelMarkup(declined,{at});assert.match(markup,/request-decision-panel is-rejected/);assert.match(markup,/Kapcsolatfelvételi kérelmet küldtél: <strong><time datetime="2026-12-12T10:00:00\.000Z">/);assert.match(markup,/<span class="request-decision-status">Elutasítva: <time datetime="2026-12-14T10:00:00\.000Z">/);assert.doesNotMatch(markup,/Újraküldés|decision-change/);
 markup=requestDecisionPanelMarkup(declined,{at:'2027-01-30T10:00:00Z'});assert.match(markup,/is-rejected/);assert.doesNotMatch(markup,/Újraküldés|decision-change/,'A declined sender never gains an automatic cooldown resend');
 const unknown=requestDecisionPanelMarkup({...base,myDecisionAt:'not-a-date',oppositeDecisionLiked:false,oppositeDecisionAt:'<img src=x>'},{at});assert.match(unknown,/ismeretlen időpont/);assert.doesNotMatch(unknown,/NaN|Invalid Date|<img|0 napja/);
});

test('rejected request docks are unselected and distinguish live incoming requests from expired or ordinary rejections',()=>{
 const at='2026-12-15T10:00:00Z',base={kind:'property',id:'foreign',ownerFirstName:'Anna <script>',myDecisionId:'own-negative',myDecision:'passed',myDecisionAt:'2026-12-14T10:00:00Z',oppositeDecisionId:'positive',oppositeDecisionLiked:true,oppositeDecisionAt:'2026-12-02T10:00:00Z'};
 const live=requestDecisionPanelMarkup(base,{at,reviewRejected:true,cost:2});assert.match(live,/request-reconsider-live/);assert.match(live,/kapcsolatfelvételi kérelmét 1 napja elutasítottad\./);assert.match(live,/data-change="reconsider"/);assert.match(live,/Mégis elfogadom,<br>\nvegyük fel a kapcsolatot!/);assert.match(live,/Lássuk a<br>\nkövetkezőt!/);assert.doesNotMatch(live,/is-selected|aria-pressed="true"|Ezt választottad| disabled|<script>/);assert.equal((live.match(/aria-pressed="false"/g)||[]).length,2);
 const detail=requestDecisionPanelMarkup(base,{at});assert.match(detail,/aria-label="Elutasítottad"[^>]* disabled/);assert.match(detail,/class="decision-pass-caption is-disabled"/);assert.match(detail,/class="decision like"[^>]*aria-pressed="false">/);assert.doesNotMatch(detail,/Lássuk a|is-selected|aria-pressed="true"/);
 const exactDeadline=requestDecisionPanelMarkup(base,{at:'2026-12-16T10:00:00Z',reviewRejected:true});assert.match(exactDeadline,/request-reconsider-expired/);assert.match(exactDeadline,/Ez az ingatlan nem tetszett neked\./);assert.match(exactDeadline,/Lássuk a<br>\nkövetkezőt!/);assert.match(exactDeadline,/decision-caption-text">Vegyük fel<br>\na kapcsolatot!/);assert.doesNotMatch(exactDeadline,/Mégis elfogadom|kapcsolatfelvételi kérelmét/);
 const expiredDetail=requestDecisionPanelMarkup(base,{at:'2026-12-16T10:00:00Z'});assert.match(expiredDetail,/aria-label="Nem az igazi"[^>]* disabled/);assert.match(expiredDetail,/class="decision-pass-caption is-disabled"/);
 const ordinary=requestDecisionPanelMarkup({...base,kind:'search',oppositeDecisionLiked:null,oppositeDecisionId:null,oppositeDecisionAt:null},{at});assert.match(ordinary,/Ez a keresés nem tetszett neked\./);assert.match(ordinary,/data-change="reconsider"/);assert.doesNotMatch(ordinary,/Mégis elfogadom|is-selected/);
 const unknown=requestDecisionPanelMarkup({...base,myDecisionAt:'unknown'},{at});assert.match(unknown,/kapcsolatfelvételi kérelmét korábban elutasítottad\./);assert.doesNotMatch(unknown,/NaN|Invalid Date|0 napja/);
 const missingId=requestDecisionPanelMarkup({...base,myDecisionId:null},{at});assert.doesNotMatch(missingId,/is-selected|aria-pressed="true"/);assert.equal((missingId.match(/ disabled>/g)||[]).length,2,'Without a source ID there is no authorized paid change');
 assert.equal(requestDecisionPanelMarkup({...activeContext,item:base,unavailableReason:'own_listing'},{at}),'');assert.equal(requestDecisionPanelMarkup({...activeContext,item:base,matchId:'connected'},{at}),'');
 const fresh={...base,myDecisionAt:new Date(Date.now()-86400000).toISOString(),oppositeDecisionAt:new Date(Date.now()-2*86400000).toISOString()};
 for(const returnPage of [undefined,'discover','incoming']){
  const dock=listingDecisionMarkup({...activeContext,myDecision:'passed',item:fresh},{kind:'property',returnPage});assert.match(dock,/public-listing-decision-dock public-listing-decisions/);assert.match(dock,/data-change="reconsider"/);assert.match(dock,/class="decision-pass-caption is-disabled"/);assert.match(dock,/aria-label="Elutasítottad"[^>]* disabled/);assert.doesNotMatch(dock,/Lássuk a|is-selected|aria-pressed="true"/,'Public details never behave as the discovery page');
 }
});

test('request relative ages say today for zero elapsed days without producing negative or invalid day counts',()=>{
 const at='2026-12-15T10:00:00Z',base={kind:'property',id:'foreign',ownerFirstName:'Anna',myDecisionId:'own-negative',myDecision:'passed',oppositeDecisionLiked:true,oppositeDecisionAt:'2026-12-14T10:00:00Z'};
 for(const myDecisionAt of ['2026-12-15T10:00:00Z','2026-12-15T09:00:00Z','2026-12-15T10:01:00Z']){
  const rejected=requestDecisionPanelMarkup({...base,myDecisionAt},{at});assert.match(rejected,/kapcsolatfelvételi kérelmét ma elutasítottad\./);assert.doesNotMatch(rejected,/0 napja|-1 napja|NaN|Invalid Date/);
  const sent=requestDecisionPanelMarkup({...base,myDecision:'liked',myDecisionAt,oppositeDecisionLiked:null},{at});assert.match(sent,/elküldve <strong>ma<\/strong>/);assert.doesNotMatch(sent,/0 napja|-1 napja|NaN|Invalid Date/);
 }
 const yesterday=requestDecisionPanelMarkup({...base,myDecisionAt:'2026-12-14T10:00:00Z'},{at});assert.match(yesterday,/kérelmét 1 napja elutasítottad\./);
 for(const myDecisionAt of [null,'','not-a-date']){const unknown=requestDecisionPanelMarkup({...base,myDecisionAt},{at});assert.match(unknown,/kérelmét korábban elutasítottad\./);assert.doesNotMatch(unknown,/0 napja|NaN|Invalid Date/);}
});


test('paused listings retain a grey public detail and functional photos and copy actions without new contact',()=>{
 for(const detail of [property,{kind:'search',key:searchKey,sourceKey:searchKey,title:'Telket keresek',listing:{type:'Telek',maxPrice:85}}]){
  const paused={...detail,listing:{...detail.listing,paused:true}},active={...activeContext,active:{...activeContext.active,kind:detail.kind==='property'?'search':'property'},item:{...activeContext.item,kind:detail.kind,paused:true}};
  const markup=publicListingMarkup(paused,{signedIn:true,context:active});
  assert.match(markup,/class="public-listing-main is-paused"/);assert.match(markup,/Ez a hirdetés jelenleg szünetel\./);assert.ok(markup.indexOf('public-listing-paused-label')<markup.indexOf('<h1>'));assert.match(markup,/data-action="onboarding-start"/);assert.doesNotMatch(markup,/data-action="public-listing-decision"|data-action="decision-change"/);
  if(detail.kind==='property')assert.match(markup,/public-listing-gallery/);else assert.match(markup,/data-action="onboarding-copy-search"/);
 }
 assert.doesNotMatch(listingDecisionMarkup({...activeContext,active:{...activeContext.active,paused:true}},{kind:'property'}),/public-listing-decision/,'A paused owned active profile cannot initiate contact with a live listing');
 assert.doesNotMatch(listingDecisionMarkup({...activeContext,unavailableReason:'paused',myDecision:'passed'},{kind:'property'}),/data-action="decision-change"|data-action="public-listing-decision"/,'The authoritative pause reason blocks old request panels even without repeated raw flags');
 const mutual=publicListingMarkup({...property,listing:{...property.listing,paused:true}},{signedIn:true,context:{...activeContext,matchId:'existing-match'},connection:{connected:true,matchId:'existing-match',contact:{phone:'+36305550111',email:'already@example.test'}}});assert.match(mutual,/public-listing-open-chat/,'Already authorized conversations remain accessible');
});
