import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {DEV_PROPERTY_IMAGES, DEV_SES_EMAIL, PHOTO_PROCESSING_VENDOR_RELEASES, hostingConfig, prepareSite, validateDevConfig} from '../scripts/gcp/prepare-site.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const config = Object.freeze({
  projectId: 'ingatlan-513620', projectNumber: '123456789012', region: 'europe-west1',
  serviceName: 'otthonra-api-dev', registry: 'otthonra-dev', sqlInstance: 'otthonra-mysql-dev',
  connectionName: 'ingatlan-513620:europe-west1:otthonra-mysql-dev',
  databaseName: 'otthonra_dev', databaseUser: 'otthonra_dev',
  mysqlSecret: 'otthonra-mysql-dev', jwtSecret: 'otthonra-jwt-dev',
  siteId: 'otthonra-dev-123456789012',
  runtimeServiceAccount: 'otthonra-runtime-dev@ingatlan-513620.iam.gserviceaccount.com',
  deployServiceAccount: 'otthonra-deploy-dev@ingatlan-513620.iam.gserviceaccount.com',
  workloadIdentityProvider: 'projects/123456789012/locations/global/workloadIdentityPools/otthonra-dev/providers/github'
});
test('direct R2 uploads permit only the explicit DEV Hosting origin and signed PUT headers',async()=>{
 const cors=JSON.parse(await readFile(join(root,'scripts/gcp/r2-direct-upload-cors.json'),'utf8'));
 assert.equal(cors.length,1);const rule=cors[0];
 assert.deepEqual(Object.keys(rule).sort(),['AllowedOrigins','AllowedMethods','AllowedHeaders','ExposeHeaders','MaxAgeSeconds'].sort());
 assert.deepEqual(rule.AllowedOrigins,['https://otthonra-dev-120611818277.web.app']);
 const origin=new URL(rule.AllowedOrigins[0]);assert.equal(origin.protocol,'https:');assert.equal(origin.hostname,'otthonra-dev-120611818277.web.app');assert.equal(origin.origin,rule.AllowedOrigins[0]);
 assert.deepEqual(rule.AllowedMethods,['PUT']);
 assert.deepEqual(rule.AllowedHeaders,['Content-Type','If-None-Match','x-amz-checksum-sha256']);
 assert.deepEqual(rule.ExposeHeaders,['ETag','x-amz-checksum-sha256']);assert.equal(rule.MaxAgeSeconds,300);
 assert.doesNotMatch(JSON.stringify(cors),/\*/,'Origins, methods and headers never expand to a wildcard');
});
const required = ['index.html','app.js','attribute-card-art.js','contact-policy.js','demo-property-addresses.js','property-address.js','phone-number.js','user-names.js','energy-rating.js','interest.js','public-listings.js','public-listings.css','style.css','api.js','model.js','matching.js','matching-presentation.js','public-profile.js','feedback.js','onboarding.js','locations.js','locations-data.js','agglomerations-data.js','neighborhoods-data.js','neighborhood-demo-points.js','street-demo-data.js','data/streets.json.gz','regions-data.js','attributes.js','land-attributes.js','commercial-attributes.js','photo-upload-progress.js','photo-upload-progress.css','accounts.js','runtime-config.js','data/settlements.json','data/agglomerations.json','THIRD-PARTY-NOTICES.txt'];
required.push('location-map.js', 'location-map.css', 'data/map/index.json', 'data/map/hierarchy.json', 'data/map/labels.json', 'data/map/style.json', 'vendor/maplibre/maplibre-gl.mjs', 'vendor/maplibre/maplibre-gl-worker.mjs', 'vendor/maplibre/maplibre-gl.css', 'vendor/maplibre/LICENSE.txt', 'vendor/maplibre/provenance.json');
required.push('campaign-pages.js','campaign-pages.css','landing-carousel.js','landing-carousel.css');
required.push('listing-entry.js');
required.push('activity-presentation.js', 'credit-pricing.js');
required.push('email-account.js','email-notification-entry.js');
required.push('property-photo-editor.js', 'property-photo-editor.css', 'property-photo-drafts.js', 'property-photo-gallery.js', 'property-photo-gallery.css', 'property-photo-policy.js');
required.push('property-photo-input.js','property-photo-processing.js','property-photo-processing-core.js','property-photo-worker.js','property-photo-scene-ocr.js','property-photo-runtime.js');
const photoVendorFiles=Object.entries(PHOTO_PROCESSING_VENDOR_RELEASES).flatMap(([directory,release])=>[`vendor/${directory}/provenance.json`,...Object.keys(release.files).map(name=>`vendor/${directory}/${name}`)]);
required.push(...photoVendorFiles);
const realIndex = await readFile(join(root,'dist/index.html'),'utf8');
const vendorAssets = new Map(await Promise.all(required.filter(name => name.startsWith('vendor/')).map(async name => [name, await readFile(join(root, 'dist', name))])));
const mapLayer = JSON.stringify({type:'FeatureCollection', features:[]});
const mapLayerName = `city-${createHash('sha256').update(mapLayer).digest('hex').slice(0,20)}.json`;
const mapVersion = 'fixture-map-v1', labelVersion = 'fixture-labels-v1';
const areaId = 'neighborhood:' + '1'.repeat(24), townId = 'city:Debrecen';
const bounds = [21.5,47.4,21.7,47.6];
const geometry = {type:'Polygon',coordinates:[[[21.5,47.4],[21.7,47.4],[21.7,47.6],[21.5,47.6],[21.5,47.4]]]};
const townLayer = JSON.stringify({type:'Feature',version:labelVersion,mapVersion,id:townId,bbox:bounds,properties:{id:townId,city:'Debrecen',name:'Debrecen',label:'Debrecen'},geometry});
const townLayerName = `town-${createHash('sha256').update(townLayer).digest('hex').slice(0,20)}.json`;
const visibilityPolicy = {version:'20261203-projected-scale-bands-v1',projection:'web-mercator',tileSize:512,zoomStep:.5,
  minVisibleZoomSpan:2,maxMapZoom:20.5,minCityDiameterPx:40,minAreaDiameterPx:110,maxDiameterPx:1800,minZoom:6,maxZoom:20.5,unplacedZoom:21};
function auditedLabels(labels) {
  const properties = labels.features.map(feature => feature.properties), boundaries = new Set(properties.map(p => p.boundaryId));
  const unplaced = properties.filter(p => p.minZoom === 21), relaxed = properties.filter(p => p.collisionRelaxed);
  const entry = (p, keys) => Object.fromEntries(keys.map(key => [key, p[key]]));
  const identity = ['id','boundaryId','name','city','kind'];
  const unplacedBoundaries = new Set(unplaced.map(p => p.boundaryId));
  labels.visibilityAudit = {boundaryCount:boundaries.size,placedBoundaryCount:boundaries.size-unplacedBoundaries.size,
    unplacedBoundaryCount:unplacedBoundaries.size,placedFeatureCount:properties.length-unplaced.length,unplacedFeatureCount:unplaced.length,
    relaxedBoundaryCount:new Set(relaxed.map(p => p.boundaryId)).size,relaxedFeatureCount:relaxed.length,
    unplaced:unplaced.map(p => ({...entry(p,identity),reason:'size-band-shorter-than-minimum'})),
    relaxed:relaxed.map(p => ({...entry(p,[...identity,'minZoom','maxZoom','textAnchor']),conflictCohortPairs:0,overlapAreaPx2:0}))};
  return labels;
}
const labelsFixture = () => auditedLabels({schemaVersion:2,type:'FeatureCollection',version:labelVersion,mapVersion,visibilityPolicy:{...visibilityPolicy},
  sourceSha256:'a'.repeat(64),municipalitiesSha256:'b'.repeat(64),namedNodesSha256:'c'.repeat(64),displayOnly:true,
  count:2,counts:{city:1,district:0,neighborhood:1},coverage:geometry,districtBoundaries:{},
  features:[{type:'Feature',id:townId,geometry:{type:'Point',coordinates:[21.6,47.5]},properties:{id:townId,name:'Debrecen',label:'Debrecen',city:'Debrecen',kind:'city',minZoom:6,maxZoom:11,diameterAtZoom0:40/2**6,textAnchor:'bottom',collisionRelaxed:false,priority:1,boundaryId:townId}},
    {type:'Feature',id:areaId,geometry:{type:'Point',coordinates:[21.6,47.5]},properties:{id:areaId,name:'Vénkert',label:'Vénkert (Debrecen)',city:'Debrecen',kind:'neighborhood',minZoom:10,maxZoom:14,diameterAtZoom0:110/2**10,textAnchor:'top',collisionRelaxed:false,priority:10,boundaryId:areaId}}],
  towns:[{id:townId,file:townLayerName,bounds}]});
const styleFixture = () => ({version:8,sources:{openmaptiles:{type:'vector',url:'https://tiles.openfreemap.org/planet'}},glyphs:'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',layers:[]});

async function fixture(run) {
  const source = await mkdtemp(join(tmpdir(), 'otthonra-hosting-source-'));
  const stagingRoot = join(root, '.local/gcp');
  await mkdir(stagingRoot, {recursive: true});
  const workspace = await mkdtemp(join(stagingRoot, 'hosting-test-'));
  const output = join(workspace, 'site');
  for (const name of required) {
    await mkdir(join(source, name, '..'), {recursive: true});
    await writeFile(join(source, name), vendorAssets.get(name) ?? (name === 'index.html' ? realIndex : name === 'runtime-config.js' ? 'globalThis.OTTHONRA_CONFIG={mode:"demo"};' : `fixture: ${name}`));
  }
  await writeFile(join(source, 'data/map', mapLayerName), mapLayer);
  await writeFile(join(source, 'data/map/index.json'), JSON.stringify({schemaVersion:1,version:mapVersion,sourceSha256:'a'.repeat(64),municipalitiesSha256:'b'.repeat(64),count:1,focus:{[areaId]:bounds,[townId]:bounds},cities:[{city:'Debrecen',file:mapLayerName,count:1}]}));
  await writeFile(join(source, 'data/map/hierarchy.json'), JSON.stringify({schemaVersion:1,version:'fixture-hierarchy-v1',mapVersion,sourceSha256:'a'.repeat(64),count:1,parents:{}}));
  await writeFile(join(source, 'data/map', townLayerName), townLayer);
  await writeFile(join(source, 'data/map/labels.json'), JSON.stringify(labelsFixture()));
  await writeFile(join(source, 'data/map/style.json'), JSON.stringify(styleFixture()));
  await mkdir(join(source, 'assets'));
  await writeFile(join(source, 'assets/living.jpg'), 'image-fixture');
  try { await run({source, output, workspace}); }
  finally { await rm(source, {recursive: true, force: true}); await rm(workspace, {recursive: true, force: true}); }
}

test('test deployment selectors cannot redirect a release to production or a different project identity', () => {
  assert.equal(validateDevConfig(config).projectId, config.projectId);
  for (const change of [
    {serviceName: 'otthonra-api-prod'}, {registry: 'otthonra-prod'}, {sqlInstance: 'otthonra-mysql-prod'},
    {mysqlSecret: 'otthonra-mysql-prod'}, {jwtSecret: 'otthonra-jwt-prod'},
    {databaseName: 'otthonra_prod'}, {databaseUser: 'root'}, {region: 'us-central1'},
    {projectId: 'another-project-123'}, {connectionName: 'another-project-123:europe-west1:otthonra-mysql-dev'},
    {siteId: 'production-site'}, {runtimeServiceAccount: config.deployServiceAccount},
    {deployServiceAccount: 'owner@another-project-123.iam.gserviceaccount.com'},
    {workloadIdentityProvider: 'projects/999999999999/locations/global/workloadIdentityPools/otthonra-dev/providers/github'}
  ]) assert.throws(() => validateDevConfig({...config, ...change}));
});

test('a public deployment manifest rejects accidental credential fields', () => {
  for (const name of ['password','connectionString','jwtKey','token','GOOGLE_APPLICATION_CREDENTIALS','PropertyImages__AccessKeyId','PropertyImages__SecretAccessKey','propertyImagesAccessKeyId','propertyImagesSecretAccessKey','Email__AccessKeyId','Email__SecretAccessKey','emailAccessKeyId','emailSecretAccessKey']) {
    assert.throws(() => validateDevConfig({...config, [name]: 'must-not-be-published'}), /unexpected field/);
  }
});

const sesConfig = {...DEV_SES_EMAIL, emailEnabled: true, emailFromAddress: 'noreply@lakaspiac.com',
  emailFromName: 'lakáspiac.com', emailPublicOrigin: `https://${config.siteId}.web.app`, emailAllowedRecipients: ['tester@lakaspiac.com']};

test('SES requires complete explicit DEV metadata, a pinned HTTPS origin and real test-recipient allowlist', () => {
  assert.deepEqual(validateDevConfig(config), config, 'Old manifests remain disabled without new fields.');
  assert.deepEqual(validateDevConfig({...config, ...sesConfig}), {...config, ...sesConfig});
  assert.equal(validateDevConfig({...config, ...sesConfig, emailEnabled: false}).emailEnabled, false);
  const normalized = validateDevConfig({...config, ...sesConfig, emailFromAddress: 'NoReply@lakaspiac.com', emailFromName: ' lakáspiac.com ',
    emailAllowedRecipients: [' TESTER@lakaspiac.com ', 'tester@lakaspiac.com']});
  assert.equal(normalized.emailFromAddress, 'noreply@lakaspiac.com');
  assert.equal(normalized.emailFromName, 'lakáspiac.com');
  assert.deepEqual(normalized.emailAllowedRecipients, ['tester@lakaspiac.com']);
  assert.equal(validateDevConfig({...config, ...sesConfig, emailDevRecipient: ' TESTER@lakaspiac.com '}).emailDevRecipient, 'tester@lakaspiac.com');
  assert.equal(validateDevConfig({...config, ...sesConfig, emailEnabled: false, emailDevRecipient: 'tester@lakaspiac.com'}).emailDevRecipient, 'tester@lakaspiac.com');
  assert.throws(() => validateDevConfig({...config, emailDevRecipient: 'tester@lakaspiac.com'}), /SES email requires complete explicit DEV/);
  for (const emailDevRecipient of ['', null, false, 1, [], {}, 'not-allowed@lakaspiac.com', 'tester@otthonra.local',
    'tester@foo.test', 'tester@foo.invalid', 'tester@foo.example', 'Tester <tester@lakaspiac.com>', 'tester@lakaspiac.com\r\nBcc: other@lakaspiac.com'])
    assert.throws(() => validateDevConfig({...config, ...sesConfig, emailDevRecipient}), /optional DEV email recipient/);
  for (const field of Object.keys(sesConfig)) {
    const partial = {...config, ...sesConfig}; delete partial[field];
    assert.throws(() => validateDevConfig(partial), /SES email requires complete explicit DEV/);
  }
  for (const change of [
    {emailEnabled: 'true'}, {emailRegion: 'us-east-1'}, {emailAccessKeySecret: 'otthonra-ses-access-key-prod'},
    {emailSecretKeySecret: 'private-test-marker-never-log'}, {emailFromName: 'sender\r\nInjected: value'},
    {emailFromAddress: 'sender@otthonra.local'}, {emailFromAddress: 'Sender <sender@lakaspiac.com>'},
    ...['', `http://${config.siteId}.web.app`, `https://${config.siteId}.web.app/`, `https://${config.siteId}.web.app/#x`,
      'https://evil.invalid', `https://${config.siteId}.web.app.evil.com`, `https://evil.com@${config.siteId}.web.app`].map(emailPublicOrigin => ({emailPublicOrigin})),
    ...[[], 'tester@lakaspiac.com', ['tester@otthonra.local'], ['tester@foo.test'], ['tester@foo.invalid'], ['tester@foo.example'],
      ['a@lakaspiac.com,b@lakaspiac.com'], ['Tester <tester@lakaspiac.com>'], ['tester@lakaspiac.com\r\nBcc: other@lakaspiac.com'], Array(101).fill('tester@lakaspiac.com')]
      .map(emailAllowedRecipients => ({emailAllowedRecipients}))
  ]) assert.throws(() => validateDevConfig({...config, ...sesConfig, ...change}), error =>
    /SES email requires complete explicit DEV/.test(error.message) && !error.message.includes('private-test-marker-never-log'));
});

test('R2 config accepts only the complete fixed EU DEV selectors, with credentials kept outside the manifest', () => {
  assert.deepEqual(validateDevConfig({...config, ...DEV_PROPERTY_IMAGES}), {...config, ...DEV_PROPERTY_IMAGES});
  for (const field of Object.keys(DEV_PROPERTY_IMAGES)) {
    for (const invalid of ['', null, false, 1, {}, 'private-marker-do-not-log', `${DEV_PROPERTY_IMAGES[field]}/`, String(DEV_PROPERTY_IMAGES[field]).replace('dev', 'prod')]) {
      if (invalid === DEV_PROPERTY_IMAGES[field]) continue;
      assert.throws(() => validateDevConfig({...config, ...DEV_PROPERTY_IMAGES, [field]: invalid}), /DEV R2/);
    }
    const partial = {...config, ...DEV_PROPERTY_IMAGES}; delete partial[field];
    assert.throws(() => validateDevConfig(partial), /DEV R2/);
  }
  const projectId = 'another-project-123';
  assert.throws(() => validateDevConfig({...config, ...DEV_PROPERTY_IMAGES, projectId,
    connectionName: `${projectId}:europe-west1:otthonra-mysql-dev`,
    runtimeServiceAccount: `otthonra-runtime-dev@${projectId}.iam.gserviceaccount.com`,
    deployServiceAccount: `otthonra-deploy-dev@${projectId}.iam.gserviceaccount.com`}), /DEV R2/);
});

test('one pinned rewrite covers API and dynamic SEO paths without concurrent updates of the same Run service', () => {
  const value = hostingConfig(config).hosting;
  assert.equal(value.site, config.siteId);
  // Firebase CLI pins once per rewrite, including repeated references to the
  // same service. Both API patterns must therefore share a single rewrite.
  assert.equal(value.rewrites.length, 1);
  const [rule] = value.rewrites;
  assert.equal(rule.source, undefined);
  assert.deepEqual(rule.run, {serviceId: config.serviceName, region: config.region, pinTag: true});
  const pattern = new RegExp(rule.regex);
  for (const path of ['/api','/api/','/api/health','/api/auth/login','/api/locations?q=Budapest']) {
    assert.equal(pattern.test(path), true, `API route missing: ${path}`);
  }
  for (const path of ['/ingatlan/property-abc','/kereses/search-abc','/sitemap.xml','/sitemaps/static.xml','/sitemaps/properties-1.xml','/sitemaps/searches-2.xml']) assert.equal(pattern.test(path),true,path);
  for (const path of ['/','/apix','/api-extra','/API/health','/runtime-config.js','/assets/api/image.jpg','/eladoknak/','/otthonkeresoknek/','/ingatlan/a/b','/sitemap.xmlx']) {
    assert.equal(pattern.test(path), false, `Frontend route wrongly sent to API: ${path}`);
  }
  const headers = Object.fromEntries(value.headers[0].headers.map(header => [header.key, header.value]));
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(headers['X-Robots-Tag'], 'noindex, nofollow');
  const moduleHeaders = value.headers.find(rule => rule.source === '**/*.mjs');
  assert.ok(moduleHeaders, 'MapLibre modules and its worker need an explicit JavaScript MIME type with nosniff');
  assert.equal(moduleHeaders.headers.find(header => header.key === 'Content-Type')?.value, 'text/javascript; charset=utf-8');
  assert.equal(value.headers.find(rule=>rule.source==='**/*.wasm')?.headers.find(header=>header.key==='Content-Type')?.value,'application/wasm');
  assert.equal(value.headers.find(rule=>rule.source==='**/*.gz')?.headers.find(header=>header.key==='Content-Type')?.value,'application/gzip');
  assert.ok(value.headers.every(rule=>rule.headers.every(header=>header.key!=='Content-Encoding')),'The OCR loader decompresses its gzip model itself');
});

test('only public photo vendor assets may revalidate cached bytes across deployments',()=>{
  const headers=hostingConfig(config).hosting.headers,cacheRules=headers.filter(rule=>rule.headers.some(header=>header.key==='Cache-Control'));
  assert.deepEqual(cacheRules.map(rule=>rule.source),['**','/vendor/photo-scene-ocr/**','/vendor/photo-webp/**']);
  const cacheFor=path=>cacheRules.filter(rule=>rule.source==='**'||path.startsWith(rule.source.slice(0,-2))).at(-1).headers.find(header=>header.key==='Cache-Control').value;
  for(const path of ['/vendor/photo-scene-ocr/ort-wasm-simd-threaded.wasm','/vendor/photo-scene-ocr/ppocrv6-small-rec.onnx','/vendor/photo-scene-ocr/provenance.json','/vendor/photo-webp/codec/enc/webp_enc.wasm','/vendor/photo-webp/LICENSE']){
    assert.equal(cacheFor(path),'public, max-age=0, must-revalidate',path);
    assert.doesNotMatch(cacheFor(path),/immutable|no-store/,'New releases must always revalidate these unversioned paths');
  }
  for(const path of ['/','/app.js','/runtime-config.js','/property-photo-worker.js','/api','/api/me','/api/properties/opaque/photos','/ingatlan/property-opaque','/vendor/photo-scene-ocr-private/private.wasm','/vendor/maplibre/maplibre-gl.mjs'])assert.equal(cacheFor(path),'no-store',path);
  assert.ok(headers.every(rule=>rule.headers.every(header=>header.key!=='Content-Encoding')),'The model remains a raw gzip file for the OCR loader');
});

test('frontend packaging enables the real hosted test API while preserving the source demo and excluding deployment metadata', async () => {
  await fixture(async ({source, output}) => {
    await writeFile(join(source, 'data/neighborhoods.json.gz'), 'server-only-boundaries');
    const result = await prepareSite({config: {...config, ...sesConfig, emailDevRecipient: 'tester@lakaspiac.com'}, source, output});
    assert.equal(result.url, `https://${config.siteId}.web.app`);
    const runtime = await readFile(join(output, 'public/runtime-config.js'), 'utf8');
    assert.match(runtime, /mode: "api"/); assert.match(runtime, /environment: "test"/);
    assert.doesNotMatch(runtime, /SES|Email__|emailAllowedRecipients|emailDevRecipient|tester@|noreply@|otthonra-ses-/);
    assert.equal(await readFile(join(output, 'public/email-account.js'), 'utf8'), 'fixture: email-account.js');
    assert.match(await readFile(join(source, 'runtime-config.js'), 'utf8'), /mode:"demo"/);
    assert.equal(await readFile(join(output, 'public/assets/living.jpg'), 'utf8'), 'image-fixture');
    assert.equal(await readFile(join(output, 'public/onboarding.js'), 'utf8'), 'fixture: onboarding.js');
    assert.equal(await readFile(join(output, 'public/attribute-card-art.js'), 'utf8'), 'fixture: attribute-card-art.js');
    assert.equal(await readFile(join(output, 'public/contact-policy.js'), 'utf8'), 'fixture: contact-policy.js');
    for (const name of ['energy-rating.js','interest.js','public-listings.js','public-listings.css','landing-carousel.js','landing-carousel.css']) assert.equal(await readFile(join(output, 'public', name), 'utf8'), `fixture: ${name}`);
    assert.equal(await readFile(join(output, 'public/location-map.js'), 'utf8'), 'fixture: location-map.js');
    assert.equal(await readFile(join(output, 'public/data/map', mapLayerName), 'utf8'), mapLayer);
    assert.deepEqual(await readFile(join(output, 'public/vendor/maplibre/LICENSE.txt')), vendorAssets.get('vendor/maplibre/LICENSE.txt'));
    assert.deepEqual(await readFile(join(output, 'public/vendor/maplibre/maplibre-gl-worker.mjs')), vendorAssets.get('vendor/maplibre/maplibre-gl-worker.mjs'));
    for(const name of photoVendorFiles)assert.deepEqual(await readFile(join(output,'public',name)),vendorAssets.get(name),`The complete pinned worker/model/codec distribution includes ${name}`);
    for(const name of ['property-photo-input.js','property-photo-processing.js','property-photo-processing-core.js','property-photo-worker.js','property-photo-scene-ocr.js','property-photo-runtime.js'])assert.equal(await readFile(join(output,'public',name),'utf8'),`fixture: ${name}`);
    assert.equal(await readFile(join(output, 'public/data/map', townLayerName), 'utf8'), townLayer);
    assert.deepEqual(JSON.parse(await readFile(join(output, 'public/data/map/labels.json'), 'utf8')), labelsFixture());
    assert.equal(await readFile(join(output, 'public/THIRD-PARTY-NOTICES.txt'), 'utf8'), 'fixture: THIRD-PARTY-NOTICES.txt');
    assert.deepEqual((await readdir(output)).sort(), ['firebase.json','public']);
    assert.ok(!(await readdir(join(output, 'public/data'))).includes('neighborhoods.json.gz'));
    assert.deepEqual(JSON.parse(await readFile(join(output, 'firebase.json'), 'utf8')), hostingConfig(config));
    for (const path of ['index.html','eladoknak/index.html','otthonkeresoknek/index.html']) {
      const html=await readFile(join(output,'public',path),'utf8');
      assert.match(html,/<meta name="robots" content="noindex, nofollow">/);
      assert.match(html,/<h1[\s>]/);
      assert.doesNotMatch(html,/<link rel="canonical"/);
    }
    const robots=await readFile(join(output,'public/robots.txt'),'utf8');
    assert.doesNotMatch(robots,/^Disallow:\s*\/$|Sitemap:/m);
    assert.equal(await readFile(join(source,'index.html'),'utf8'),realIndex,'Deploy-time SEO generation must not mutate the source HTML');
  });
});

test('the actual generated map registry packages with the current runtime visibility schema', async () => {
  await fixture(async ({output}) => {
    const source = join(root, 'dist');
    const actual = JSON.parse(await readFile(join(source, 'data/map/labels.json'), 'utf8'));
    assert.equal(actual.schemaVersion, 2);
    assert.equal(actual.features.length, 7486);
    await prepareSite({config, source, output});
    assert.deepEqual(JSON.parse(await readFile(join(output, 'public/data/map/labels.json'), 'utf8')), actual);
  });
});

test('invalid selectors leave a previous staged site intact', async () => {
  await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    await assert.rejects(prepareSite({config: {...config, siteId: 'prod-site'}, source, output}));
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('hidden files, unknown files and symlinks are refused before replacing a previous staged release', async () => {
  for (const kind of ['hidden','unknown','symlink']) await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    if (kind === 'hidden') await writeFile(join(source, '.env'), 'private');
    if (kind === 'unknown') await writeFile(join(source, 'credentials.json'), 'private');
    if (kind === 'symlink') await symlink(join(source, 'api.js'), join(source, 'assets/private.svg'));
    await assert.rejects(prepareSite({config, source, output}), /cannot be published|refusing to publish/);
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('an incomplete frontend cannot replace a working staged release', async () => {
  for (const missing of ['property-photo-input.js','property-photo-processing.js','property-photo-processing-core.js','property-photo-worker.js','property-photo-scene-ocr.js','property-photo-runtime.js','vendor/photo-scene-ocr/ort-wasm-simd-threaded.wasm','vendor/photo-scene-ocr/ppocrv5-mobile-det.onnx','vendor/photo-scene-ocr/ppocrv6-small-rec.onnx','vendor/photo-scene-ocr/LICENSE-paddleocr.txt','vendor/photo-scene-ocr/provenance.json','vendor/photo-webp/codec/enc/webp_enc_simd.wasm','vendor/photo-webp/LICENSE','vendor/photo-webp/provenance.json','attribute-card-art.js','contact-policy.js','demo-property-addresses.js','property-address.js','phone-number.js','user-names.js','energy-rating.js','interest.js','public-listings.js','public-listings.css','landing-carousel.js','landing-carousel.css','locations.js','accounts.js','matching.js','matching-presentation.js','public-profile.js','feedback.js','onboarding.js','location-map.js','location-map.css','vendor/maplibre/maplibre-gl.mjs','vendor/maplibre/maplibre-gl-worker.mjs','vendor/maplibre/maplibre-gl.css','vendor/maplibre/LICENSE.txt','vendor/maplibre/provenance.json','data/map/index.json','data/map/hierarchy.json','data/map/labels.json','data/map/style.json']) await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    await rm(join(source, missing));
    await assert.rejects(prepareSite({config, source, output}), new RegExp('Missing frontend file '+missing.replaceAll('.', '\\.')));
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('the renderer, worker and release provenance must all match the independently pinned npm package', async () => {
  for (const kind of ['version','integrity','archive','changed','rewritten','bytes','extra','missing','malformed']) await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    const provenance = JSON.parse(vendorAssets.get('vendor/maplibre/provenance.json').toString('utf8'));
    if (kind === 'version') provenance.version = '6.20.0';
    if (kind === 'integrity') provenance.integrity = 'sha512-unverified';
    if (kind === 'archive') provenance.tarballSha256 = 'f'.repeat(64);
    if (kind === 'bytes') provenance.files['maplibre-gl-worker.mjs'].bytes--;
    if (kind === 'extra') provenance.files['unexpected.mjs'] = {...provenance.files['maplibre-gl.mjs']};
    if (kind === 'missing') delete provenance.files['maplibre-gl-worker.mjs'];
    if (['changed','rewritten'].includes(kind)) {
      const content = Buffer.concat([vendorAssets.get('vendor/maplibre/maplibre-gl-worker.mjs'), Buffer.from('\n/* changed worker */\n')]);
      await writeFile(join(source, 'vendor/maplibre/maplibre-gl-worker.mjs'), content);
      if (kind === 'rewritten') provenance.files['maplibre-gl-worker.mjs'] = {
        bytes:content.length,sha256:createHash('sha256').update(content).digest('hex'),
        gitBlob:createHash('sha1').update(Buffer.from(`blob ${content.length}\0`)).update(content).digest('hex')
      };
    }
    await writeFile(join(source, 'vendor/maplibre/provenance.json'), kind === 'malformed' ? 'not JSON' : JSON.stringify(provenance));
    await assert.rejects(prepareSite({config, source, output}), /MapLibre/);
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('photo workers, models, encoder bytes and provenance cannot be rewritten or expanded during packaging',async()=>{
 for(const directory of ['photo-scene-ocr','photo-webp'])for(const kind of ['version','manifest','changed','rewritten','extra'])await fixture(async({source,output})=>{
  await mkdir(output);await writeFile(join(output,'sentinel'),'previous-release');
  const key=`vendor/${directory}/provenance.json`,provenance=JSON.parse(vendorAssets.get(key).toString('utf8'));
  if(kind==='version')provenance.schemaVersion='unreviewed';
  if(kind==='manifest')provenance.files.pop();
  if(kind==='extra')await writeFile(join(source,'vendor',directory,'unreviewed.wasm'),'unexpected');
  if(kind==='changed'||kind==='rewritten'){
   const entry=provenance.files.find(entry=>entry.file.endsWith('.wasm')),content=Buffer.concat([vendorAssets.get(`vendor/${directory}/${entry.file}`),Buffer.from('changed')]);
   await writeFile(join(source,'vendor',directory,entry.file),content);
   if(kind==='rewritten'){entry.bytes=content.length;entry.sha256=createHash('sha256').update(content).digest('hex');}
  }
  await writeFile(join(source,key),JSON.stringify(provenance));
  await assert.rejects(prepareSite({config,source,output}),/Photo processing|refusing to publish/);
  assert.equal(await readFile(join(output,'sentinel'),'utf8'),'previous-release');
 });
});

test('map layers must be present, content-addressed and explicitly listed before replacing Hosting files', async () => {
  for (const kind of ['missing','changed','unlisted','traversal']) await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    if (kind === 'missing') await rm(join(source, 'data/map', mapLayerName));
    if (kind === 'changed') await writeFile(join(source, 'data/map', mapLayerName), 'unexpected layer');
    if (kind === 'unlisted') await writeFile(join(source, 'data/map/city-00000000000000000000.json'), '{}');
    if (kind === 'traversal') await writeFile(join(source, 'data/map/index.json'), JSON.stringify({schemaVersion:1,cities:[{file:'../credentials.json'}]}));
    await assert.rejects(prepareSite({config, source, output}), /map layer/);
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('stale, dangling or cyclic map hierarchy cannot replace a working staged release', async () => {
  for (const kind of ['version','source','count','unknown','cycle','self','malformed']) await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    const index = JSON.parse(await readFile(join(source, 'data/map/index.json'), 'utf8'));
    const hierarchy = JSON.parse(await readFile(join(source, 'data/map/hierarchy.json'), 'utf8'));
    const first = 'neighborhood:'+'1'.repeat(24), second = 'neighborhood:'+'2'.repeat(24);
    if (kind === 'version') hierarchy.mapVersion = 'old-map';
    if (kind === 'source') hierarchy.sourceSha256 = 'b'.repeat(64);
    if (kind === 'count') hierarchy.count++;
    if (['unknown','cycle','self'].includes(kind)) {
      index.count = hierarchy.count = 2;
      index.focus = {[first]:[19,47,20,48], [second]:[19,47,20,48]};
      hierarchy.parents = kind === 'cycle' ? {[first]:second,[second]:first}
        : kind === 'self' ? {[first]:first} : {[first]:'neighborhood:'+'3'.repeat(24)};
    }
    await writeFile(join(source, 'data/map/index.json'), JSON.stringify(index));
    await writeFile(join(source, 'data/map/hierarchy.json'), kind === 'malformed' ? 'not JSON' : JSON.stringify(hierarchy));
    await assert.rejects(prepareSite({config, source, output}), /map hierarchy/);
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('the canonical label registry must be complete, unique and tied to the same display sources', async () => {
  for (const kind of ['version','source','municipalities','count','duplicate','unknown','missing','point','boundary','coverage','malformed']) await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    const labels = labelsFixture();
    if (kind === 'version') labels.mapVersion = 'old-map';
    if (kind === 'source') labels.sourceSha256 = 'd'.repeat(64);
    if (kind === 'municipalities') labels.municipalitiesSha256 = 'd'.repeat(64);
    if (kind === 'count') labels.counts.neighborhood++;
    if (kind === 'duplicate') { labels.features.push(structuredClone(labels.features[0])); labels.count++; }
    if (kind === 'unknown') { labels.features[0].id = 'city:Unknown'; labels.features[0].properties.id = 'city:Unknown'; }
    if (kind === 'missing') { labels.features.pop(); labels.count--; labels.counts.neighborhood--; }
    if (kind === 'point') labels.features[0].geometry.coordinates = [21.6,999];
    if (kind === 'boundary') labels.features[1].properties.boundaryId = townId;
    if (kind === 'coverage') labels.coverage = {type:'Point',coordinates:[21.6,47.5]};
    await writeFile(join(source, 'data/map/labels.json'), kind === 'malformed' ? 'not JSON' : JSON.stringify(labels));
    await assert.rejects(prepareSite({config, source, output}), /map label/i);
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('invalid projected visibility metadata cannot replace a staged release', async () => {
  for (const kind of ['old-schema','missing-policy','wrong-projection','wrong-max-zoom','invalid-scale',
    'missing-maximum','reversed-band','short-band','fractional-band','unsupported-maximum','mixed-sentinel',
    'early-size-band','late-size-band','missing-diameter','invalid-diameter','missing-anchor','invalid-anchor',
    'missing-collision-flag','invalid-collision-flag']) await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    const labels = labelsFixture(), properties = labels.features[1].properties;
    if (kind === 'old-schema') labels.schemaVersion = 1;
    if (kind === 'missing-policy') delete labels.visibilityPolicy;
    if (kind === 'wrong-projection') labels.visibilityPolicy.projection = 'geographic';
    if (kind === 'wrong-max-zoom') labels.visibilityPolicy.maxMapZoom = 20;
    if (kind === 'invalid-scale') labels.visibilityPolicy.minAreaDiameterPx = 0;
    if (kind === 'missing-maximum') delete properties.maxZoom;
    if (kind === 'reversed-band') properties.maxZoom = 9;
    if (kind === 'short-band') properties.maxZoom = 11.5;
    if (kind === 'fractional-band') properties.minZoom = 10.25;
    if (kind === 'unsupported-maximum') properties.maxZoom = 21;
    if (kind === 'mixed-sentinel') properties.minZoom = 21;
    if (kind === 'early-size-band') properties.minZoom = 9.5;
    if (kind === 'late-size-band') properties.maxZoom = 14.5;
    if (kind === 'missing-diameter') delete properties.diameterAtZoom0;
    if (kind === 'invalid-diameter') properties.diameterAtZoom0 = -1;
    if (kind === 'missing-anchor') delete properties.textAnchor;
    if (kind === 'invalid-anchor') properties.textAnchor = 'variable';
    if (kind === 'missing-collision-flag') delete properties.collisionRelaxed;
    if (kind === 'invalid-collision-flag') properties.collisionRelaxed = 'false';
    await writeFile(join(source, 'data/map/labels.json'), JSON.stringify(labels));
    await assert.rejects(prepareSite({config, source, output}), /map label/i, kind);
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('district aliases share the fixed point, scale band and placement metadata before publication', async () => {
  for (const kind of ['valid','point','minimum','maximum','diameter','anchor','collision-flag']) await fixture(async ({source, output}) => {
    const labels = labelsFixture(), boundary = labels.features[1];
    boundary.properties.city = 'Budapest';
    const district = structuredClone(boundary), id = 'district:Budapest:5';
    district.id = district.properties.id = id; district.properties.kind = 'district';
    labels.features.push(district); labels.count++; labels.counts.district++;
    labels.districtBoundaries[id] = areaId;
    const index = JSON.parse(await readFile(join(source, 'data/map/index.json'), 'utf8'));
    index.focus[id] = bounds;
    await writeFile(join(source, 'data/map/index.json'), JSON.stringify(index));
    if (kind === 'point') district.geometry.coordinates[0] += .001;
    if (kind === 'minimum') district.properties.minZoom += .5;
    if (kind === 'maximum') district.properties.maxZoom -= .5;
    if (kind === 'diameter') district.properties.diameterAtZoom0 += .001;
    if (kind === 'anchor') district.properties.textAnchor = 'left';
    if (kind === 'collision-flag') district.properties.collisionRelaxed = true;
    auditedLabels(labels);
    await writeFile(join(source, 'data/map/labels.json'), JSON.stringify(labels));
    if (kind === 'valid') await prepareSite({config, source, output});
    else {
      await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
      await assert.rejects(prepareSite({config, source, output}), /map (?:label|district)/i, kind);
      assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
    }
  });
});

test('audited empty bands and explicit collision fallback retain their canonical labels in the package', async () => {
  for (const sentinel of [false, true]) await fixture(async ({source, output}) => {
    const labels = labelsFixture(), properties = labels.features[1].properties;
    if (sentinel) properties.minZoom = properties.maxZoom = 21;
    else properties.collisionRelaxed = true;
    auditedLabels(labels);
    await writeFile(join(source, 'data/map/labels.json'), JSON.stringify(labels));
    await prepareSite({config, source, output});
    assert.deepEqual(JSON.parse(await readFile(join(output, 'public/data/map/labels.json'), 'utf8')), labels);
  });
});

test('visibility audit counts and fallback identities must match the packaged canonical metadata', async () => {
  for (const kind of ['missing','counts','missing-fallback','unknown-fallback','duplicate-fallback','stale-band','invalid-cost','unplaced-reason']) await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    const labels = labelsFixture(), properties = labels.features[1].properties;
    if (kind === 'unplaced-reason') properties.minZoom = properties.maxZoom = 21;
    else properties.collisionRelaxed = true;
    auditedLabels(labels);
    if (kind === 'missing') delete labels.visibilityAudit;
    if (kind === 'counts') labels.visibilityAudit.relaxedFeatureCount++;
    if (kind === 'missing-fallback') labels.visibilityAudit.relaxed = [];
    if (kind === 'unknown-fallback') labels.visibilityAudit.relaxed[0].id = 'city:Unknown';
    if (kind === 'duplicate-fallback') labels.visibilityAudit.relaxed.push({...labels.visibilityAudit.relaxed[0]});
    if (kind === 'stale-band') labels.visibilityAudit.relaxed[0].minZoom += .5;
    if (kind === 'invalid-cost') labels.visibilityAudit.relaxed[0].conflictCohortPairs = -1;
    if (kind === 'unplaced-reason') labels.visibilityAudit.unplaced[0].reason = 'collision-hidden';
    await writeFile(join(source, 'data/map/labels.json'), JSON.stringify(labels));
    await assert.rejects(prepareSite({config, source, output}), /map label visibility audit/i, kind);
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('selected-town outlines must be listed, content-addressed, current and valid before publication', async () => {
  for (const kind of ['missing','changed','unlisted','traversal','duplicate','version','identity','geometry']) await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    const labels = labelsFixture();
    if (kind === 'missing') await rm(join(source, 'data/map', townLayerName));
    if (kind === 'changed') await writeFile(join(source, 'data/map', townLayerName), 'unexpected outline');
    if (kind === 'unlisted') await writeFile(join(source, 'data/map/town-00000000000000000000.json'), '{}');
    if (kind === 'traversal') labels.towns[0].file = '../credentials.json';
    if (kind === 'duplicate') labels.towns.push(structuredClone(labels.towns[0]));
    if (['version','identity','geometry'].includes(kind)) {
      const value = JSON.parse(townLayer);
      if (kind === 'version') value.version = 'old-labels';
      if (kind === 'identity') value.id = 'city:Another';
      if (kind === 'geometry') value.geometry.coordinates[0].pop();
      const content = JSON.stringify(value), file = `town-${createHash('sha256').update(content).digest('hex').slice(0,20)}.json`;
      await rm(join(source, 'data/map', townLayerName));
      await writeFile(join(source, 'data/map', file), content); labels.towns[0].file = file;
    }
    await writeFile(join(source, 'data/map/labels.json'), JSON.stringify(labels));
    await assert.rejects(prepareSite({config, source, output}), /map (?:town|label)/i);
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('an invalid or unexpectedly redirected vector basemap style preserves the previous staged release', async () => {
  for (const kind of ['malformed','version','source','glyphs']) await fixture(async ({source, output}) => {
    await mkdir(output); await writeFile(join(output, 'sentinel'), 'previous-release');
    const style = styleFixture();
    if (kind === 'version') style.version = 7;
    if (kind === 'source') style.sources.openmaptiles.url = 'https://other-provider.example/planet';
    if (kind === 'glyphs') style.glyphs = 'https://other-provider.example/fonts/{fontstack}/{range}.pbf';
    await writeFile(join(source, 'data/map/style.json'), kind === 'malformed' ? 'not JSON' : JSON.stringify(style));
    await assert.rejects(prepareSite({config, source, output}), /map labels or basemap style|map basemap style/);
    assert.equal(await readFile(join(output, 'sentinel'), 'utf8'), 'previous-release');
  });
});

test('staging cannot overwrite the source or escape the ignored deployment directory', async () => {
  await fixture(async ({source, output, workspace}) => {
    await assert.rejects(prepareSite({config, source, output: source}), /child of/);
    await assert.rejects(prepareSite({config, source, output: join(root, 'dist')}), /child of/);
    await assert.rejects(prepareSite({config, source: workspace, output: join(workspace, 'nested')}), /must not overlap/);
    assert.equal(await readFile(join(source, 'app.js'), 'utf8'), 'fixture: app.js');
  });
});

test('invalid initial HTML cannot destroy the previous staged release', async () => {
  await fixture(async ({source, output}) => {
    await mkdir(output);
    await writeFile(join(output,'sentinel'),'previous-release');
    await writeFile(join(source,'index.html'),'<html><head></head><body>Missing application mount</body></html>');
    await assert.rejects(prepareSite({config,source,output}),/HTML template is incomplete/);
    assert.equal(await readFile(join(output,'sentinel'),'utf8'),'previous-release');
  });
});

test('a symlinked staging directory cannot expose or remove files outside deployment staging', async () => {
  await fixture(async ({source, output, workspace}) => {
    const protectedFolder = await mkdtemp(join(tmpdir(), 'otthonra-protected-'));
    try {
      await writeFile(join(protectedFolder, 'sentinel'), 'private-file');
      await symlink(protectedFolder, join(workspace, 'linked'));
      await assert.rejects(prepareSite({config, source, output: join(workspace, 'linked/site')}), /symlinks/);
      assert.equal(await readFile(join(protectedFolder, 'sentinel'), 'utf8'), 'private-file');
      const sourceLink = join(workspace, 'source-link');
      await symlink(source, sourceLink);
      await assert.rejects(prepareSite({config, source: sourceLink, output}), /real directory/);
    } finally { await rm(protectedFolder, {recursive: true, force: true}); }
  });
});


test('the pinned Firebase process receives the selected quota project and isolated login config without changing the caller', async () => {
  const source = await readFile(join(root, 'scripts/gcp/deploy-dev.sh'), 'utf8');
  const start = source.indexOf('GOOGLE_CLOUD_QUOTA_PROJECT="$project_id" XDG_CONFIG_HOME=');
  const end = source.indexOf('\nnode scripts/gcp/verify-dev.mjs --hosting', start);
  assert.ok(start > 0 && end > start);
  const workspace = await mkdtemp(join(tmpdir(), 'otthonra-firebase-env-'));
  try {
    const binary = join(workspace, '.local/gcp/tools/node_modules/.bin/firebase');
    await mkdir(join(binary, '..'), {recursive: true});
    await writeFile(binary, '#!/usr/bin/env node\nrequire("node:fs").writeFileSync(process.env.OBSERVED, JSON.stringify({quota:process.env.GOOGLE_CLOUD_QUOTA_PROJECT,config:process.env.XDG_CONFIG_HOME,adc:process.env.GOOGLE_APPLICATION_CREDENTIALS,args:process.argv.slice(2)}));\n', {mode: 0o700});
    const result = spawnSync('bash', ['-c', 'set -eu\ncd "$WORKSPACE"\nproject_id=ingatlan-513620\nrepo_root="$WORKSPACE"\ndeployment_tmp="$WORKSPACE/private-deployment"\n'+source.slice(start,end)+'\nprintf "%s|%s" "$GOOGLE_CLOUD_QUOTA_PROJECT" "$XDG_CONFIG_HOME"'], {
      encoding: 'utf8', timeout: 5000,
      env: {...process.env, WORKSPACE: workspace, OBSERVED: join(workspace, 'observed.json'), GOOGLE_CLOUD_QUOTA_PROJECT: 'different-project-123', XDG_CONFIG_HOME: '/prior/firebase', GOOGLE_APPLICATION_CREDENTIALS: '/user/adc.json'}
    });
    assert.equal(result.status, 0, result.stderr);
    const observed = JSON.parse(await readFile(join(workspace, 'observed.json'), 'utf8'));
    assert.equal(observed.quota, 'ingatlan-513620');
    assert.equal(observed.config, join(workspace, 'private-deployment/firebase-config'));
    assert.equal(observed.adc, '/user/adc.json');
    assert.equal(observed.args[observed.args.indexOf('--project')+1], 'ingatlan-513620');
    assert.equal(result.stdout, 'different-project-123|/prior/firebase');
  } finally { await rm(workspace, {recursive: true, force: true}); }
});


test('timed test emails require an explicit boolean and the existing enabled SES redirect',()=>{
 assert.equal(validateDevConfig({...config,emailTestScenarios:false}).emailTestScenarios,false);const enabled={...config,...sesConfig,emailDevRecipient:'tester@lakaspiac.com',emailTestScenarios:true};assert.equal(validateDevConfig(enabled).emailTestScenarios,true);
 for(const emailTestScenarios of ['true','false',1,null,{},[]])assert.throws(()=>validateDevConfig({...enabled,emailTestScenarios}),/selector must be a boolean/);
 for(const value of [{...config,emailTestScenarios:true},{...config,...sesConfig,emailTestScenarios:true},{...enabled,emailEnabled:false}])assert.throws(()=>validateDevConfig(value),/Test emails require/);
});
