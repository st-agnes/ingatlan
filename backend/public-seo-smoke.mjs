import './smoke-email.mjs';
/** Public SEO endpoints through the real loopback API/web proxy and disposable MySQL. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {withTestAddress} from './smoke-address.mjs';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:3000');
const production = process.argv[3] === '--production';
if (process.env.CI !== 'true' || origin.protocol !== 'http:'
    || !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
    || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash
    || process.argv.length > 4 || process.argv[3] && !production) {
  throw new Error('Use only the disposable loopback CI environment, optionally with --production.');
}
const canonicalOrigin = 'https://otthonra.example';
const appTemplate = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
const appStylesheets = [...appTemplate.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="(\/(?!\/)[^"]+)"/g)].map(match => match[1]);
assert.ok(appStylesheets.length > 0);
const decode = value => value.replace(/&#x([a-f0-9]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
  .replace(/&#([0-9]+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const locations = xml => [...xml.matchAll(/<loc>(.*?)<\/loc>/gs)].map(match => decode(match[1]));
const publicKey = (kind, id) => kind + '-' + createHash('sha256')
  .update(`otthonra:landing-source:v1:${kind}:${id.replaceAll('-', '').toLowerCase()}`).digest('hex');
async function request(path, {method = 'GET', token, body, status = 200} = {}) {
  assert.ok(path.startsWith('/') && !path.startsWith('//'));
  const response = await fetch(new URL(path, origin), {
    method, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: {...(token ? {Authorization: `Bearer ${token}`} : {}), ...(body ? {'Content-Type': 'application/json'} : {})},
    ...(body ? {body: JSON.stringify(body)} : {})
  });
  assert.equal(response.status, status, `${method} ${path}: expected HTTP ${status}`);
  return {response, text: await response.text()};
}
async function api(path, options = {}) {
  const method = options.method || 'GET';
  const {response, text} = await request('/api' + path, {...options, body: withTestAddress(path, method, options.body)});
  return response.status >= 400 || !text ? null : JSON.parse(text);
}
function noindex(response) {
  const directives = (response.headers.get('x-robots-tag') || '').toLowerCase().split(/[,\s]+/);
  assert.ok(directives.includes('noindex') && directives.includes('nofollow'), 'Nonpublic responses must explicitly prevent indexing and following.');
}
function privateCache(response) {
  assert.match(response.headers.get('cache-control') || '', /\bno-store\b/i, 'A privacy change must affect the next HTML read.');
}
function htmlPage({response, text}, {indexable = false} = {}) {
  assert.match(response.headers.get('content-type') || '', /^text\/html\b/i);
  assert.match(text, /<!doctype html>/i);
  assert.match(text, /<html\b[^>]*lang="hu"/i);
  assert.match(text, /<title>[^<]+<\/title>/i);
  assert.match(text, /<h1\b/i, 'The first HTTP response must contain the actual public advertisement, before JavaScript.');
  assert.match(text, /<script\b[^>]*src="\/runtime-config\.js"/i);
  assert.match(text, /<script\b[^>]*src="\/app\.js"/i);
  assert.deepEqual([...text.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="(\/(?!\/)[^"]+)"/g)].map(match => match[1]), appStylesheets,
    'Direct public pages must load every same-origin app stylesheet before hydration.');
  assert.match(text, /<meta\b[^>]*property="og:title"/i);
  assert.match(text, /<meta\b[^>]*name="description"/i);
  privateCache(response);
  if (!indexable) noindex(response);
  else assert.doesNotMatch(response.headers.get('x-robots-tag') || '', /noindex/i);
  // JSON-LD is parseable structured public content, never a raw domain object.
  const blocks = [...text.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/gis)];
  assert.ok(blocks.length > 0);
  for (const [, json] of blocks) {
    const value = JSON.parse(json);
    assert.equal(value['@context'], 'https://schema.org');
    assert.ok(value['@type']);
    assert.doesNotMatch(json, /"(?:phone|email|telephone|ownerId|userId|latitude|longitude|position|publicMaxPrice|addressDetails|geocodingAddressKey)"\s*:/i);
  }
}
function xmlPage({response, text}) {
  assert.match(response.headers.get('content-type') || '', /^(?:application|text)\/xml\b/i);
  assert.match(text, /xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
  assert.ok(Buffer.byteLength(text) <= 50 * 1024 * 1024);
  assert.doesNotMatch(text, /<lastmod>/, 'A creation timestamp must not pretend to be a modification timestamp.');
  const urls = locations(text);
  assert.ok(urls.length <= 50000);
  for (const href of urls) {
    const url = new URL(href);
    assert.equal(url.origin, canonicalOrigin);
    assert.equal(url.hash, '');
    assert.equal(url.username, '');
    assert.equal(url.search, '');
  }
  return urls;
}

if (production) {
  // This phase performs no account or listing mutation. The preceding CI flows
  // provide active listings; ordinary Production has its synthetic geocoder off.
  const index = await request('/sitemap.xml');
  const chunks = xmlPage(index);
  assert.ok(chunks.includes(canonicalOrigin + '/sitemaps/static.xml'));
  assert.ok(chunks.some(url => /\/sitemaps\/properties-1\.xml$/.test(url)));
  assert.ok(chunks.some(url => /\/sitemaps\/searches-1\.xml$/.test(url)));
  assert.equal(new Set(chunks).size, chunks.length);
  const staticUrls = xmlPage(await request('/sitemaps/static.xml'));
  assert.deepEqual([...staticUrls].sort(), [canonicalOrigin + '/', canonicalOrigin + '/eladoknak/', canonicalOrigin + '/otthonkeresoknek/'].sort());
  for (const [family, route, kind] of [['properties', 'ingatlan', 'property'], ['searches', 'kereses', 'search']]) {
    const urls = xmlPage(await request(`/sitemaps/${family}-1.xml`));
    assert.ok(urls.length > 0 && urls.length <= 10000);
    assert.equal(new Set(urls).size, urls.length);
    for (const href of urls) assert.match(new URL(href).pathname, new RegExp(`^/${route}/${kind}-[a-f0-9]{64}$`));
    const path = new URL(urls[0]).pathname;
    const page = await request(path);
    htmlPage(page, {indexable: true});
    assert.match(page.text, new RegExp(`<link[^>]*rel="canonical"[^>]*href="${canonicalOrigin}${path}"`));
    assert.ok(!page.text.includes(origin.origin), 'Canonical metadata must use the configured public origin, never the incoming host.');
  }
  for (const path of ['/sitemaps/properties-0.xml', '/sitemaps/searches-0.xml', '/sitemaps/properties-1000000000.xml', '/sitemaps/unknown-1.xml']) {
    const missing = await request(path, {status: 404});
    noindex(missing.response);
  }
  const health = await request('/api/health');
  noindex(health.response);
  console.log('Production SEO read-only smoke passed: canonical HTML, explicit indexing gate, XML index/static/chunks, bounded unique public URLs and private API exclusion.');
} else {
  const suffix = Date.now() + '-' + Math.random().toString(16).slice(2);
  const password = 'SeoSmoke2026!';
  const phone = '+36 30 555 0917';
  const lastName = 'Titkosvezetéknév';
  const accounts = {};
  for (const [key, firstName] of [['seller', 'Anna'], ['buyer', 'Bálint']]) {
    accounts[key] = await api('/auth/register', {method: 'POST', body: {
      firstName, lastName, email: `seo-${key}-${suffix}@example.test`, password, phone
    }});
  }
  const propertyTitle = 'SEO próba & világos otthon';
  const searchTitle = 'SEO próba & tágas otthont keresek';
  const description = 'Csendes & napfényes <terasz> kapcsolattal.';
  const actualMaximum = 83123456, shownMaximum = 70123456;
  const property = await api('/properties', {token: accounts.seller.accessToken, method: 'POST', status: 201, body: {
    title: propertyTitle, description, locationId: 'city:Debrecen', city: 'Debrecen', type: 'Lakás',
    price: 65123456, area: 73, rooms: 3, wholeRooms: 3, halfRooms: 0,
    condition: 'Jó', floor: 2, buildingFloors: 4, hideStreet: true, hideHouseNumber: true,
    images: ['https://images.example.test/seo.jpg?size=large&crop=center'], balcony: true, elevator: false
  }});
  const search = await api('/searches', {token: accounts.buyer.accessToken, method: 'POST', status: 201, body: {
    title: searchTitle, description, city: 'Debrecen', locationIds: ['city:Debrecen'], type: 'Lakás',
    maxPrice: actualMaximum, publicMaxPrice: shownMaximum, minArea: 60, minRooms: 2, balcony: false, elevator: false
  }});
  for (const [kind, route, row, title] of [['property', 'ingatlan', property, propertyTitle], ['search', 'kereses', search, searchTitle]]) {
    const key = publicKey(kind, row.id), path = `/${route}/${key}`;
    const page = await request(path);
    htmlPage(page);
    const readable = decode(page.text);
    assert.ok(readable.includes(title));
    assert.ok(readable.includes(description));
    assert.match(page.text, /&amp;/, 'The public source must escape user-controlled ampersands.');
    assert.ok(!page.text.includes('<terasz>'), 'A description cannot create an HTML element.');
    assert.ok(!readable.includes('OTTHONRA TEST'), 'Hidden street names must stay out of HTML and metadata.');
    for (const account of Object.values(accounts)) {
      for (const secret of [account.user.email, account.user.phone, phone, phone.replace(/\D/g, ''), lastName, password]) {
        assert.ok(!readable.includes(secret), 'Public HTML must not expose contact data or credentials.');
      }
    }
    for (const field of ['latitude', 'longitude']) {
      const coordinate = property.addressDetails?.[field];
      assert.ok(Number.isFinite(coordinate));
      assert.ok(!readable.includes(String(coordinate)), 'Hidden geocoding coordinates must not enter the public HTML.');
    }
    if (kind === 'search') {
      const compact = readable.replace(/[\s\u00a0\u202f]/g, '');
      assert.ok(!compact.includes(String(actualMaximum)), 'Search HTML must hide the true private maximum price.');
      assert.ok(compact.includes(String(shownMaximum)), 'Search HTML must render the displayed maximum instead.');
    }
    const publicJson = await api(`/public/listings/${kind}/${key}`);
    assert.equal(publicJson.href, path);
    const apiResponse = await request(`/api/public/listings/${kind}/${key}`);
    noindex(apiResponse.response);
    await api(`/${kind === 'property' ? 'properties' : 'searches'}/${row.id}`, {
      token: accounts[kind === 'property' ? 'seller' : 'buyer'].accessToken, method: 'DELETE', status: 204
    });
    const archived = await request(path, {status: 404});
    noindex(archived.response);
    privateCache(archived.response);
  }
  for (const path of ['/sitemap.xml', '/sitemaps/static.xml', '/sitemaps/properties-1.xml', '/sitemaps/searches-1.xml',
    '/ingatlan/not-a-public-key', '/kereses/not-a-public-key', `/ingatlan/property-${'0'.repeat(64)}`, `/kereses/search-${'0'.repeat(64)}`]) {
    const missing = await request(path, {status: 404});
    noindex(missing.response);
  }
  // Verify that the HTML shell refers to actual same-origin deployment assets.
  for (const path of ['/app.js', '/runtime-config.js', ...appStylesheets]) {
    const asset = await request(path);
    assert.match(asset.response.headers.get('content-type') || '', path.endsWith('.css') ? /^text\/css\b/i : /(?:javascript|ecmascript)/i,
      'A public page asset must be served with its actual type, not a fallback HTML document.');
  }
  console.log('Public SEO native smoke passed: pre-rendered escaped advertisements, private contacts/address/coordinates/budget excluded, canonical public paths, immediate archived404, dev noindex and disabled sitemaps.');
}
