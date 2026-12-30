import './smoke-email.mjs';
/** Duplicate metadata stays private; property edit quotas hold through the real disposable API/MySQL. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {testStreetAddress} from './smoke-address.mjs';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:3000');
if (origin.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
    || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash)
  throw new Error('Use only a disposable loopback API.');

async function request(path, {token, method = 'GET', body} = {}) {
  const response = await fetch(new URL('/api' + path, origin), {
    method, redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: {...(token ? {Authorization: `Bearer ${token}`} : {}),
      ...(body === undefined ? {} : {'Content-Type': 'application/json'})},
    ...(body === undefined ? {} : {body: JSON.stringify(body)})
  });
  const text = await response.text();
  let value;
  try { value = text ? JSON.parse(text) : null; }
  catch { throw new Error(`${method} ${path}: response was not JSON (HTTP ${response.status}).`); }
  return {status: response.status, value};
}

async function call(path, options = {}) {
  const {status = 200, ...input} = options;
  const response = await request(path, input);
  assert.equal(response.status, status, `${input.method || 'GET'} ${path}: HTTP ${response.status}`);
  return response.value;
}

function noPrivateDuplicateMetadata(value) {
  if (Array.isArray(value)) { value.forEach(noPrivateDuplicateMetadata); return; }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    assert.doesNotMatch(key, /duplicate|fingerprint|differenceHash|averageHash|parameterEdit|originalPropertyId/i,
      'Neither owners nor anonymous visitors may learn about duplicate detection or its evidence.');
    noPrivateDuplicateMetadata(child);
  }
}

const suffix = randomUUID();
async function register(role, accountType) {
  return call('/auth/register', {method: 'POST', body: {
    firstName: 'Próba', lastName: role, email: `duplicate-api-${role}-${suffix}@example.test`,
    password: 'DuplicateApiSmoke2026!', phone: '+36 30 555 0871', accountType
  }});
}

const seller = await register('seller', 'private');
const agent = await register('agent', 'agent');
const sellerToken = seller.accessToken, agentToken = agent.accessToken;
const beforeNotifications = await call('/notifications?limit=100', {token: sellerToken});
const beforeAgentNotifications = await call('/notifications?limit=100', {token: agentToken});
const base = {
  title: 'Világos lakás a szerkesztési szabályok próbájához', city: 'Debrecen', district: '',
  locationId: 'city:Debrecen', ...testStreetAddress({city: 'Debrecen'}),
  hideStreet: true, hideHouseNumber: true, type: 'Lakás', condition: 'Jó', building: 'Tégla',
  price: 50000000, area: 68, rooms: 3, wholeRooms: 3, halfRooms: 0,
  floor: 1, buildingFloors: 4, floorIsUpperRange: false, balcony: false, elevator: false,
  description: 'Csendes, világos szobák és külön konyha.', images: []
};

let currentBody = {...base};
let property = await call('/properties', {token: sellerToken, method: 'POST', body: currentBody, status: 201});
noPrivateDuplicateMetadata(property);
const originalId = property.id;
const originalPublicKey = property.publicListingKey;

// Duplicate detection is deliberately observational, including between private and agent accounts.
const possibleCopy = await call('/properties', {token: agentToken, method: 'POST', body: {
  ...base, title: 'Ugyanazokkal az adatokkal feladott közvetítői próba'
}, status: 201});
noPrivateDuplicateMetadata(possibleCopy);
for (const listing of [property, possibleCopy]) {
  const publicDetail = await call('/public/listings/property/' + listing.publicListingKey);
  assert.equal(publicDetail.listing.title, listing.title, 'Suspected copies remain publicly available.');
  noPrivateDuplicateMetadata(publicDetail);
}
const afterNotifications = await call('/notifications?limit=100', {token: sellerToken});
const afterAgentNotifications = await call('/notifications?limit=100', {token: agentToken});
assert.deepEqual(afterNotifications.items.map(row => row.id), beforeNotifications.items.map(row => row.id),
  'Finding another advertisement must not notify its original owner.');
assert.deepEqual(afterAgentNotifications.items.map(row => row.id), beforeAgentNotifications.items.map(row => row.id),
  'Finding another advertisement must not notify the possible duplicate owner.');

// Creation, no-op saves and rejected inputs do not consume either material edit.
await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: {...base, area: -1}, status: 400});
await call('/properties/' + originalId, {token: agentToken, method: 'PUT', body: base, status: 404});
await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: currentBody});
currentBody = {...currentBody, title: 'Tágasabb lakás első sikeres módosítása', area: 70};
property = await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: currentBody});
assert.equal(property.area, 70);
await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: currentBody});

// Unpaid photo rights conflict with attachment after validation; the staged material edit must roll back too.
const unapprovedPaidImages = Array.from({length: 11}, (_, index) => `https://images.example.test/duplicate-quota-${index}.jpg`);
const failedPhotoSave = await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: {
  ...currentBody, title: 'Ez a sikertelen mentés nem maradhat meg', images: unapprovedPaidImages
}, status: 409});
assert.match(failedPhotoSave.message, /fizetett|kredit|képhely/i, 'The regression must reach photo allocation.');
currentBody = {...currentBody, floor: 2};
property = await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: currentBody});
assert.equal(property.floor, 2, 'The second committed edit remains available after failed/repeated saves.');

const limited = await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: {
  ...currentBody, condition: 'Felújítandó'
}, status: 409});
assert.match(limited.message, /60/);
assert.doesNotMatch(limited.message, /duplik|másolat|eredeti/i, 'The ordinary edit limit never discloses a duplicate mark.');

// Every exempt kind remains editable independently even after both permitted edits are spent.
currentBody = {...currentBody, price: 49000000};
property = await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: currentBody});
assert.equal(property.price, 49000000);
currentBody = {...currentBody, description: 'Frissített szöveg a lakásról, elérhetőség nélkül.'};
property = await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: currentBody});
assert.equal(property.description, currentBody.description);
currentBody = {...currentBody, images: ['https://images.example.test/duplicate-quota-free.jpg']};
property = await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: currentBody});
assert.deepEqual(property.images, currentBody.images);
await call('/properties/' + originalId, {token: sellerToken, method: 'PUT', body: currentBody});
noPrivateDuplicateMetadata(property);
const publicAfterEditing = await call('/public/listings/property/' + originalPublicKey);
assert.equal(publicAfterEditing.listing.title, currentBody.title);
assert.equal(publicAfterEditing.listing.price, currentBody.price);
noPrivateDuplicateMetadata(publicAfterEditing);

// Parallel requests for the last permitted change must not both pass on separate API instances.
const concurrent = await call('/properties', {token: sellerToken, method: 'POST', body: {
  ...base, title: 'Párhuzamos szerkesztéshez külön ingatlan', area: 83
}, status: 201});
const onceChanged = {...base, title: 'Párhuzamos próba első módosítása', area: 84};
await call('/properties/' + concurrent.id, {token: sellerToken, method: 'PUT', body: onceChanged});
const attempts = await Promise.all([85, 86].map(area => request('/properties/' + concurrent.id, {
  token: sellerToken, method: 'PUT', body: {...onceChanged, area}
})));
assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409],
  'Owner/property locks must permit exactly one of two competing final edits.');
const rejected = attempts.find(result => result.status === 409);
assert.match(rejected.value.message, /60/);
const owned = await call('/properties', {token: sellerToken});
const saved = owned.find(row => row.id === concurrent.id);
assert.ok(saved && [85, 86].includes(saved.area));
assert.equal(owned.find(row => row.id === originalId).condition, 'Jó', 'The rejected third edit never changes stored data.');
noPrivateDuplicateMetadata(owned);

console.log('Property duplicate/API policy passed: private metadata, unchanged publication and notifications, two committed edits, rejected/no-op retries, exempt price/text/photos, ownership and concurrent last-edit enforcement.');
