import './smoke-email.mjs';
/** Real profile activity, explicit match receipts and searchable owned choices on a disposable CI API. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {withTestAddress} from './smoke-address.mjs';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:3000');
if (process.env.CI !== 'true' || origin.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
    || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash)
  throw new Error('Use only a disposable loopback CI API.');

async function api(path, {owner, method = 'GET', body, status = 200} = {}) {
  body = withTestAddress(path, method, body);
  const response = await fetch(new URL('/api' + path, origin), {
    method, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: {...(owner ? {Authorization: `Bearer ${owner.token}`} : {}), ...(body === undefined ? {} : {'Content-Type': 'application/json'})},
    ...(body === undefined ? {} : {body: JSON.stringify(body)})
  });
  assert.equal(response.status, status, `${method} ${path}: HTTP ${response.status}`);
  const raw = await response.text();
  return response.status >= 400 || !raw ? null : JSON.parse(raw);
}

const run = randomUUID();
async function account(role) {
  const session = await api('/auth/register', {method: 'POST', body: {
    name: 'Profilteszt ' + role, email: `profile-activity-${role}-${run}@example.test`,
    password: 'ProfileActivity2026!', phone: '+36 30 555 8811', accountType: 'private'
  }});
  return {id: session.user.id, token: session.accessToken};
}
const owner = await account('owner'), partner = await account('partner'), outsider = await account('outsider'), pendingPartner = await account('pending');
const criteria = {city: 'Debrecen', locationIds: ['city:Debrecen'], type: 'Lakás', minPrice: null, maxPrice: 90000000,
  minArea: 20, maxArea: null, minRooms: 1, maxRooms: null, balcony: false, elevator: false};
const listing = {buildingFloors: 3, hideStreet: true, hideHouseNumber: true, locationId: 'city:Debrecen', city: 'Debrecen',
  type: 'Lakás', price: 50000000, area: 60, rooms: 2, wholeRooms: 2, halfRooms: 0, condition: 'Jó', floor: 1,
  balcony: false, elevator: false, images: [], street: 'OTTHONRA TEST', houseNumber: '1', postalCode: null};
const createSearch = (account, title) => api('/searches', {owner: account, method: 'POST', body: {...criteria, title}, status: 201});
const createProperty = (account, title) => api('/properties', {owner: account, method: 'POST', body: {...listing, title}, status: 201});
const activate = (account, kind, id) => api('/me/active', {owner: account, method: 'PUT', body: {kind, id}});
const decide = (account, property, search, liked = true) => api('/decisions', {owner: account, method: 'POST', body: {
  propertyId: property.id, searchRequestId: search.id, liked
}});
const me = account => api('/me', {owner: account});
const matches = account => api('/matches', {owner: account});
const connection = (account, kind, listing) => api(`/listings/${kind}/${listing.publicListingKey}/connection`, {owner: account});
const match = async (account, id) => {
  const result = (await matches(account)).find(item => item.id === id);
  assert.ok(result, 'An authorized historical conversation must remain readable');
  return result;
};
const seen = (account, matchIds, status = 200) => api('/matches/seen', {owner: account, method: 'POST', body: {matchIds}, status});
const seenIncoming = (account, kind, id, decisionIds, status = 200) => api('/incoming-likes/seen', {owner: account, method: 'POST', body: {kind,id,decisionIds}, status});
const send = (account, id, text) => api(`/matches/${id}/messages`, {owner: account, method: 'POST', body: {text}, status: 201});
const read = (account, id, messageIds) => api(`/matches/${id}/messages/read`, {owner: account, method: 'POST', body: {messageIds}});
const archive = (account, kind, id) => api(`/${kind === 'property' ? 'properties' : 'searches'}/${id}`, {owner: account, method: 'DELETE', status: 204});

function activity(profile, kind, id, expected) {
  assert.ok(Array.isArray(profile.profileActivity));
  const rows = profile.profileActivity.filter(item => item.kind === kind && item.id === id);
  assert.equal(rows.length, 1, 'Every live owned profile has exactly one summary, including zero activity');
  assert.deepEqual(Object.keys(rows[0]).sort(), ['id', 'kind', 'pendingIncomingLikeCount', 'unreadMessageCount', 'unseenMatchCount','unseenIncomingLikeCount','totalMatchCount','conversationCount'].sort());
  for (const [key, value] of Object.entries(expected)) assert.equal(rows[0][key], value, `${kind} ${key}`);
  return rows[0];
}
function noActivity(profile, id) {
  assert.equal(profile.profileActivity.some(item => item.id === id), false, 'Foreign and archived profiles never enter the compact owner summary');
}
function stableActivity(profile) {
  return profile.profileActivity.map(item => ({...item})).sort((first, second) => first.id.localeCompare(second.id));
}
async function noticeState(account) {
  const result = await api('/notifications?limit=100', {owner: account});
  return {unreadCount: result.unreadCount, newCount: result.newCount, visitedAt: result.visitedAt,
    items: result.items.map(item => ({id: item.id, readAt: item.readAt})).sort((first, second) => first.id.localeCompare(second.id))};
}
async function mutual(propertyAccount, property, searchAccount, search) {
  await activate(propertyAccount, 'property', property.id);
  await decide(propertyAccount, property, search);
  await activate(searchAccount, 'search', search.id);
  const result = await decide(searchAccount, property, search);
  assert.ok(result.matchId);
  return result.matchId;
}

await api('/me', {status: 401});
await seen(null, [], 401);
await seenIncoming(null, 'search', randomUUID(), [], 401);
assert.deepEqual((await me(owner)).profileActivity, []);
for (const account of [owner, partner, outsider, pendingPartner]) await api('/credits/demo-topup', {owner: account, method: 'POST', body: {amount: 20}});

const activeSearch = await createSearch(owner, 'Aktív profil');
const inactiveSearch = await createSearch(owner, 'Másik profil');
const zeroSearch = await createSearch(owner, 'Esemény nélküli profil');
const archivedSearch = await createSearch(owner, 'Archivált profil');
const ownedProperty = await createProperty(owner, 'Saját eladó profil');
const firstProperty = await createProperty(partner, 'Első párosított ingatlan');
// One search may have several independent people in its inbox and matches,
// but may not reconnect the same person's other property after a mutual match.
const secondProperty = await createProperty(outsider, 'Második párosított ingatlan');
const pendingProperty = await createProperty(pendingPartner, 'Függő kapcsolatfelvétel');
const archivedProperty = await createProperty(partner, 'Archivált profilhoz ajánlott ingatlan');
const foreignProperty = await createProperty(partner, 'Más fiókok párosítása');
const partnerSearch = await createSearch(partner, 'A másik fél keresése');
const foreignSearch = await createSearch(outsider, 'choice specialneedle idegen keresés');
const outsiderProperty = await createProperty(outsider, 'choice specialneedle idegen ingatlan');

await activate(owner, 'search', activeSearch.id);
await activate(pendingPartner, 'property', pendingProperty.id);
await decide(pendingPartner, pendingProperty, inactiveSearch);
let profile = await me(owner);
assert.equal(profile.activeEntityId, activeSearch.id);
assert.equal(profile.pendingIncomingLikeCount, 0, 'The legacy active-profile badge remains scoped to the current profile');
activity(profile, 'search', inactiveSearch.id, {pendingIncomingLikeCount: 1, unseenIncomingLikeCount:1, totalMatchCount:0, conversationCount:0, unreadMessageCount: 0, unseenMatchCount: 0});
activity(profile, 'search', zeroSearch.id, {pendingIncomingLikeCount: 0, unreadMessageCount: 0, unseenMatchCount: 0});
activity(profile, 'property', ownedProperty.id, {pendingIncomingLikeCount: 0, unreadMessageCount: 0, unseenMatchCount: 0});
noActivity(profile, firstProperty.id);

await decide(pendingPartner, pendingProperty, activeSearch);
assert.equal((await me(owner)).pendingIncomingLikeCount, 1);
const beforeIncomingSeen=await noticeState(owner),beforeIncomingCredits=(await me(owner)).credits;
const inboxBefore=await api('/incoming-likes',{owner});assert.equal(inboxBefore.total,1);
const displayedIncoming=inboxBefore.items[0];assert.match(displayedIncoming.incomingDecisionId,/^[a-f0-9-]{36}$/i);assert.equal(displayedIncoming.incomingSeenAt,null);
const pendingContext=await api(`/listings/property/${pendingProperty.publicListingKey}/context`,{owner});assert.equal(pendingContext.canDecide,true);
assert.equal(pendingContext.item.incomingDecisionId,displayedIncoming.incomingDecisionId);assert.equal(pendingContext.item.incomingSeenAt,null,'A direct detail GET exposes the exact pending receipt but never acknowledges it');
activity(await me(owner),'search',activeSearch.id,{pendingIncomingLikeCount:1,unseenIncomingLikeCount:1});
await seenIncoming(owner,'search',inactiveSearch.id,[displayedIncoming.incomingDecisionId],409);
await seenIncoming(owner,'search',activeSearch.id,null,400);
await seenIncoming(owner,'search',activeSearch.id,['00000000-0000-0000-0000-000000000000'],400);
await seenIncoming(owner,'search',activeSearch.id,Array(501).fill(displayedIncoming.incomingDecisionId),400);
assert.deepEqual((await seenIncoming(pendingPartner,'property',pendingProperty.id,[displayedIncoming.incomingDecisionId])).items,[],'The initiator cannot acknowledge the recipient side');
assert.deepEqual((await seenIncoming(owner,'search',activeSearch.id,[])).items,[]);
const incomingReceipts=await Promise.all(Array.from({length:6},()=>seenIncoming(owner,'search',activeSearch.id,[displayedIncoming.incomingDecisionId,displayedIncoming.incomingDecisionId,randomUUID()])));
const incomingFirstSeen=incomingReceipts[0].items[0].seenAt;assert.ok(Number.isFinite(Date.parse(incomingFirstSeen)));
for(const receipt of incomingReceipts){assert.deepEqual(receipt.items,[{id:displayedIncoming.incomingDecisionId,seenAt:incomingFirstSeen}]);assert.deepEqual(receipt.activity,{kind:'search',id:activeSearch.id,unseenIncomingLikeCount:0});}
assert.equal((await api('/incoming-likes',{owner})).items[0].incomingSeenAt,incomingFirstSeen);
assert.equal((await api(`/listings/property/${pendingProperty.publicListingKey}/context`,{owner})).item.incomingSeenAt,incomingFirstSeen);
activity(await me(owner),'search',activeSearch.id,{pendingIncomingLikeCount:1,unseenIncomingLikeCount:0});
activity(await me(owner),'search',inactiveSearch.id,{pendingIncomingLikeCount:1,unseenIncomingLikeCount:1});
assert.deepEqual(await noticeState(owner),beforeIncomingSeen,'Incoming first-view receipts never acknowledge notifications');
assert.equal((await me(owner)).credits,beforeIncomingCredits);
await decide(owner, pendingProperty, activeSearch, false);
assert.equal((await me(owner)).pendingIncomingLikeCount, 0, 'An answered request no longer contributes to pending activity');
const answeredContext=await api(`/listings/property/${pendingProperty.publicListingKey}/context`,{owner});assert.equal(answeredContext.item.incomingDecisionId,displayedIncoming.incomingDecisionId);assert.equal(answeredContext.item.incomingSeenAt,incomingFirstSeen);assert.equal(answeredContext.myDecision,'passed');
assert.deepEqual((await seenIncoming(owner,'search',activeSearch.id,[displayedIncoming.incomingDecisionId])).items,[{id:displayedIncoming.incomingDecisionId,seenAt:incomingFirstSeen}],'Displayed rejected history preserves its original immutable view receipt without becoming a pending request again');
await activate(partner, 'property', archivedProperty.id);
await decide(partner, archivedProperty, archivedSearch);
activity(await me(owner), 'search', archivedSearch.id, {pendingIncomingLikeCount: 1});
await archive(owner, 'search', archivedSearch.id);
noActivity(await me(owner), archivedSearch.id);

const firstMatch = await mutual(partner, firstProperty, owner, inactiveSearch);
const matchedContext=await api(`/listings/property/${firstProperty.publicListingKey}/context`,{owner});assert.equal(matchedContext.matchId,firstMatch);assert.equal(matchedContext.item.incomingDecisionId,null);assert.equal(matchedContext.item.incomingSeenAt,null,'Established matches must not create another pending-interest receipt');
const secondMatch = await mutual(outsider, secondProperty, owner, inactiveSearch);
const propertyMatch = await mutual(owner, ownedProperty, partner, partnerSearch);
const unrelatedMatch = await mutual(partner, foreignProperty, outsider, foreignSearch);
await activate(owner, 'search', activeSearch.id);
profile = await me(owner);
activity(profile, 'search', inactiveSearch.id, {pendingIncomingLikeCount: 1, unseenIncomingLikeCount:1, totalMatchCount:2, conversationCount:0, unseenMatchCount: 2, unreadMessageCount: 0});
activity(profile, 'property', ownedProperty.id, {totalMatchCount:1,conversationCount:0,unseenMatchCount: 1, unreadMessageCount: 0});
assert.deepEqual(await api('/matches?activeOnly=true', {owner}), []);
const beforeSwitch = stableActivity(profile);
await activate(owner, 'property', ownedProperty.id);
assert.deepEqual(stableActivity(await me(owner)), beforeSwitch, 'Changing active profile never redistributes account activity');
assert.equal((await me(owner)).activeEntityId, ownedProperty.id, 'Summary reads never change activation');

const incomingFirst = await send(partner, firstMatch, 'Első beérkező üzenet');
const outgoingFirst = await send(owner, firstMatch, 'Saját válasz');
const incomingSecond = await send(outsider, secondMatch, 'Másik párosítás üzenete');
const propertyIncoming = await send(partner, propertyMatch, 'Eladó profilnak érkező üzenet');
profile = await me(owner);
activity(profile, 'search', inactiveSearch.id, {conversationCount:2,totalMatchCount:2,unreadMessageCount: 2, unseenMatchCount: 2});
activity(profile, 'property', ownedProperty.id, {conversationCount:1,totalMatchCount:1,unreadMessageCount: 1, unseenMatchCount: 1});
activity(await me(partner), 'property', firstProperty.id, {unreadMessageCount: 1, unseenMatchCount: 1});
assert.equal((await match(owner, firstMatch)).seenAt, null, 'Fetching cards never marks a match viewed');
assert.equal((await match(partner, firstMatch)).seenAt, null);
assert.equal((await match(owner, firstMatch)).messages.find(item => item.id === outgoingFirst.id).readAt, null);

await api('/matches/seen', {owner, method: 'POST', body: {}, status: 400});
await seen(owner, null, 400);
await seen(owner, ['00000000-0000-0000-0000-000000000000'], 400);
await seen(owner, Array(501).fill(firstMatch), 400);
assert.deepEqual(await seen(owner, []), {items: []});
assert.deepEqual(await seen(outsider, [firstMatch]), {items: []});
assert.deepEqual(await seen(owner, [unrelatedMatch, randomUUID()]), {items: []});
assert.equal((await match(outsider, unrelatedMatch)).seenAt, null, 'Unrelated explicit IDs cannot acknowledge another account');
assert.equal((await match(partner, unrelatedMatch)).seenAt, null);
assert.equal((await match(owner, firstMatch)).seenAt, null, 'An empty displayed snapshot acknowledges nothing');

const noticesBeforeSeen = await noticeState(owner);
const firstReceipt = await seen(owner, [firstMatch, firstMatch, unrelatedMatch, randomUUID()]);
assert.equal(firstReceipt.items.length, 1);
assert.deepEqual(Object.keys(firstReceipt.items[0]).sort(), ['id', 'seenAt']);
assert.equal(firstReceipt.items[0].id, firstMatch);
assert.ok(Number.isFinite(Date.parse(firstReceipt.items[0].seenAt)));
const firstSeenAt = firstReceipt.items[0].seenAt;
assert.equal((await match(owner, firstMatch)).seenAt, firstSeenAt);
assert.equal((await match(partner, firstMatch)).seenAt, null, 'The recipient receipt is independent of the opposite side');
assert.equal((await match(owner, secondMatch)).seenAt, null, 'A match absent from the painted ID list stays unseen');
activity(await me(owner), 'search', inactiveSearch.id, {unseenMatchCount: 1, unreadMessageCount: 2});
// A fresh public-detail session can know the compact count for unseen B while
// its only loaded connection is already-seen A. The connection must carry A's
// viewer receipt so an idempotent revisit cannot consume B's unread activity.
const activityBeforeConnection = stableActivity(await me(owner));
const existingConnection = await connection(owner, 'property', firstProperty);
assert.equal(existingConnection.connected, true);
assert.equal(existingConnection.matchId, firstMatch);
assert.equal(existingConnection.seenAt, firstSeenAt, 'A public connection exposes the viewer-side first-seen timestamp');
assert.deepEqual(Object.keys(existingConnection).sort(), ['connected', 'contact', 'matchId', 'property', 'searchRequest', 'seenAt'].sort());
for (const linked of [existingConnection.property, existingConnection.searchRequest])
  assert.deepEqual(Object.keys(linked).sort(), ['id', 'publicListingKey', 'title']);
assert.deepEqual(Object.keys(existingConnection.contact).sort(), ['accountType', 'email', 'id', 'name', 'phone']);
assert.doesNotMatch(JSON.stringify(existingConnection), /"(?:sellerSeenAt|buyerSeenAt|ownerId|messages|addressDetails|latitude|longitude|maxPrice|publicMaxPrice|passwordHash)"\s*:/,
  'The authenticated connection retains its compact contact/profile whitelist');
const unseenConnection = await connection(owner, 'property', secondProperty);
assert.equal(unseenConnection.matchId, secondMatch);
assert.equal(unseenConnection.seenAt, null, 'The other match remains explicitly unseen');
assert.deepEqual(stableActivity(await me(owner)), activityBeforeConnection, 'Reading already-seen A or unseen B never acknowledges either match');
assert.equal((await seen(owner, [existingConnection.matchId])).items[0].seenAt, firstSeenAt);
assert.deepEqual(stableActivity(await me(owner)), activityBeforeConnection, 'An explicit idempotent revisit of already-seen A leaves unseen B in its exact profile count');
assert.equal((await me(owner)).activeEntityId, ownedProperty.id, 'Account-wide public connections preserve the unrelated active profile');
assert.deepEqual(await noticeState(owner), noticesBeforeSeen, 'Viewing a match never reads notifications');
assert.equal((await match(owner, firstMatch)).messages.find(item => item.id === incomingFirst.id).readAt, null, 'Viewing a match never reads received messages');

const concurrent = await Promise.all(Array.from({length: 8}, () => seen(owner, [secondMatch, secondMatch])));
assert.ok(concurrent[0].items[0].seenAt);
assert.ok(concurrent.every(receipt => receipt.items.length === 1 && receipt.items[0].id === secondMatch
  && receipt.items[0].seenAt === concurrent[0].items[0].seenAt), 'Concurrent receipts preserve exactly the first timestamp');
assert.equal((await seen(owner, [firstMatch])).items[0].seenAt, firstSeenAt);
assert.equal((await seen(owner, Array(500).fill(firstMatch))).items[0].seenAt, firstSeenAt, 'The maximum bounded snapshot is accepted and deduplicated');
activity(await me(owner), 'search', inactiveSearch.id, {unseenMatchCount: 0, unreadMessageCount: 2});
activity(await me(owner), 'property', ownedProperty.id, {unseenMatchCount: 1, unreadMessageCount: 1});
activity(await me(outsider), 'property', secondProperty.id, {unseenMatchCount: 1});
await seen(partner, [firstMatch]);
assert.equal((await match(owner, firstMatch)).seenAt, firstSeenAt);
activity(await me(partner), 'property', firstProperty.id, {unseenMatchCount: 0, unreadMessageCount: 1});

await read(owner, firstMatch, [incomingFirst.id]);
activity(await me(owner), 'search', inactiveSearch.id, {conversationCount:2,totalMatchCount:2,unseenMatchCount: 0, unreadMessageCount: 1});
assert.equal((await match(owner, secondMatch)).messages.find(item => item.id === incomingSecond.id).readAt, null);
assert.equal((await match(owner, propertyMatch)).messages.find(item => item.id === propertyIncoming.id).readAt, null);
const noticesAfterMessageRead = await noticeState(owner);
assert.deepEqual(noticesAfterMessageRead, noticesBeforeSeen, 'Message and match receipts leave activity notification read state independent');

await activate(owner, 'search', inactiveSearch.id);
const laterMatch = (await decide(owner, pendingProperty, inactiveSearch)).matchId;
assert.ok(laterMatch);
await seen(owner, [firstMatch, secondMatch]);
assert.equal((await match(owner, laterMatch)).seenAt, null, 'A later match is never acknowledged by an older displayed snapshot');
activity(await me(owner), 'search', inactiveSearch.id, {pendingIncomingLikeCount: 0,unseenIncomingLikeCount:0,totalMatchCount:3,conversationCount:2, unseenMatchCount: 1, unreadMessageCount: 1});
// Match-list pages never load historical message bodies, and explicit seen
// receipts do not move their creation-time cursor ordering.
const firstPage=await api('/matches?paged=true&activeOnly=true&messageMode=none&limit=1',{owner});
assert.deepEqual(firstPage.active,{kind:'search',id:inactiveSearch.id});assert.equal(firstPage.total,3);
assert.equal(firstPage.items.length,1);assert.equal(firstPage.hasMore,true);assert.ok(firstPage.nextCursor);
assert.equal(firstPage.items[0].messagesIncluded,false);assert.deepEqual(firstPage.items[0].messages,[]);
await seen(owner,firstPage.items.map(item=>item.id));
const pageItems=[...firstPage.items];let matchPage=firstPage;
while(matchPage.hasMore){matchPage=await api('/matches?paged=true&limit=1&cursor='+encodeURIComponent(matchPage.nextCursor),{owner});assert.equal(matchPage.total,3);assert.equal(matchPage.snapshotAt,firstPage.snapshotAt);pageItems.push(...matchPage.items);}
assert.equal(new Set(pageItems.map(item=>item.id)).size,3);
assert.deepEqual(pageItems.map(item=>item.id).sort(),[firstMatch,secondMatch,laterMatch].sort());
await api('/matches?paged=true&messageMode=full',{owner,status:400});
await activate(owner,'search',zeroSearch.id);
await api('/matches?paged=true&cursor='+encodeURIComponent(firstPage.nextCursor),{owner,status:409});
await activate(owner,'search',inactiveSearch.id);
await archive(owner, 'search', inactiveSearch.id);
noActivity(await me(owner), inactiveSearch.id);
await activate(owner, 'property', ownedProperty.id);
assert.equal((await seen(owner, [laterMatch])).items[0].id, laterMatch, 'Archived owned profiles retain historical match-view authorization');
assert.ok((await match(owner, laterMatch)).seenAt);
assert.equal((await read(owner, secondMatch, [incomingSecond.id])).unread, 0, 'Historical message authorization remains account-wide');
assert.ok((await match(owner, firstMatch)).contact);
noActivity(await me(owner), inactiveSearch.id);

// Both public-detail pickers must search beyond the first page, while returning only live owned opposite profiles.
const pickerSearches = [], pickerProperties = [];
for (let index = 0; index < 12; index++) {
  const title = `choice ${String(index).padStart(2, '0')}${index === 5 || index === 11 ? ' specialneedle' : ''}`;
  pickerSearches.push(await createSearch(owner, title));
  pickerProperties.push(await createProperty(owner, title));
}
const archivedPickerSearch = await createSearch(owner, 'choice 20 specialneedle archivált');
const archivedPickerProperty = await createProperty(owner, 'choice 20 specialneedle archivált');
await archive(owner, 'search', archivedPickerSearch.id);
await archive(owner, 'property', archivedPickerProperty.id);
for (const [kind, target, ownedChoices, expectedIds, forbiddenIds] of [
  ['property', firstProperty, 'search', [pickerSearches[5].id, pickerSearches[11].id], [foreignSearch.id, archivedPickerSearch.id, ownedProperty.id]],
  ['search', partnerSearch, 'property', [pickerProperties[5].id, pickerProperties[11].id], [outsiderProperty.id, archivedPickerProperty.id, activeSearch.id]]
]) {
  const path = `/listings/${kind}/${target.publicListingKey}/profiles`;
  await api(path, {status: 401});
  const initial = await api(path + '?limit=3', {owner});
  assert.equal(initial.kind, ownedChoices);
  assert.ok(initial.total > 10);
  assert.equal(initial.unfilteredTotal, initial.total);
  assert.equal(initial.items.length, 3);
  assert.equal(initial.hasMore, true);
  const filtered = await api(path + '?q=%20specialneedle%20&limit=1', {owner});
  assert.equal(filtered.total, 2);
  assert.equal(filtered.unfilteredTotal, initial.total);
  assert.equal(filtered.items.length, 1);
  assert.equal(filtered.hasMore, true);
  const last = await api(path + '?q=specialneedle&limit=1&offset=1', {owner});
  assert.equal(last.total, 2);
  assert.equal(last.unfilteredTotal, initial.total);
  assert.equal(last.hasMore, false);
  assert.deepEqual([...filtered.items, ...last.items].map(item => item.profile.id).sort(), [...expectedIds].sort());
  for (const item of [...filtered.items, ...last.items]) {
    assert.equal(item.profile.kind, ownedChoices);
    assert.equal(forbiddenIds.includes(item.profile.id), false);
  }
  const empty = await api(path + '?q=doesnotexist', {owner});
  assert.equal(empty.total, 0);
  assert.equal(empty.unfilteredTotal, initial.total);
  assert.deepEqual(empty.items, []);
  assert.equal(empty.hasMore, false);
  assert.equal((await api(path + '?q=' + 'x'.repeat(120), {owner})).total, 0);
  await api(path + '?q=' + 'x'.repeat(121), {owner, status: 400});
  const outsiderChoices = await api(path + '?q=specialneedle', {owner: outsider});
  assert.equal(outsiderChoices.total, 1, 'The same title query remains scoped to the requesting account');
  assert.equal(outsiderChoices.items[0].profile.id, kind === 'property' ? foreignSearch.id : outsiderProperty.id);
  const own = await api(path + '?q=specialneedle', {owner: partner});
  assert.equal(own.unavailableReason, 'own_listing');
  assert.equal(own.total, 0);
  assert.deepEqual(own.items, []);
}

console.log('Profile activity: live owner summaries, inactive pending requests, received unread messages, independent explicit first-view receipts, historical conversation access and both searchable profile pickers passed.');
