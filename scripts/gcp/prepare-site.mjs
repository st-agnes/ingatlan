import {cp, lstat, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {dirname, extname, join, resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const expected = {
  serviceName: 'otthonra-api-dev', registry: 'otthonra-dev', sqlInstance: 'otthonra-mysql-dev',
  mysqlSecret: 'otthonra-mysql-dev', jwtSecret: 'otthonra-jwt-dev'
};
const assetExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg', '.ico', '.woff', '.woff2']);
const codeFiles = new Set(['index.html', 'app.js', 'attribute-card-art.js', 'contact-policy.js','phone-number.js','user-names.js', 'energy-rating.js','interest.js', 'public-listings.js', 'public-listings.css', 'style.css', 'api.js', 'model.js', 'matching.js', 'matching-presentation.js', 'public-profile.js', 'feedback.js', 'onboarding.js', 'locations.js', 'locations-data.js', 'agglomerations-data.js', 'neighborhoods-data.js', 'neighborhood-demo-points.js', 'street-demo-data.js', 'data/streets.json.gz', 'regions-data.js', 'attributes.js', 'land-attributes.js', 'accounts.js', 'runtime-config.js', 'data/settlements.json', 'data/agglomerations.json', 'THIRD-PARTY-NOTICES.txt']);
for (const file of ['location-map.js', 'location-map.css', 'data/map/index.json', 'data/map/hierarchy.json', 'data/map/labels.json', 'data/map/style.json', 'vendor/maplibre/maplibre-gl.mjs', 'vendor/maplibre/maplibre-gl-worker.mjs', 'vendor/maplibre/maplibre-gl.css', 'vendor/maplibre/LICENSE.txt', 'vendor/maplibre/provenance.json']) codeFiles.add(file);
// Old vendored assets may remain during the renderer transition, but the new
// map cannot be published with a missing module, worker, stylesheet or licence.
const optionalCodeFiles = new Set(['vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/leaflet/LICENSE']);
for (const name of ['campaign-pages.js','campaign-pages.css','landing-carousel.js','landing-carousel.css']) codeFiles.add(name);
codeFiles.add('listing-entry.js');
codeFiles.add('property-address.js');
codeFiles.add('demo-property-addresses.js');
codeFiles.add('activity-presentation.js');
codeFiles.add('credit-pricing.js');
codeFiles.add('email-account.js');
codeFiles.add('email-notification-entry.js');
for(const name of ['commercial-attributes.js','photo-upload-progress.js','photo-upload-progress.css'])codeFiles.add(name);
for (const name of ['property-photo-editor.js', 'property-photo-editor.css', 'property-photo-drafts.js', 'property-photo-gallery.js', 'property-photo-gallery.css', 'property-photo-policy.js', 'property-photo-input.js', 'property-photo-processing.js', 'property-photo-processing-core.js', 'property-photo-worker.js', 'property-photo-scene-ocr.js','property-photo-runtime.js']) codeFiles.add(name);
// Pin reviewed OCR/encoder bytes independently of each shipped provenance manifest.
export const PHOTO_PROCESSING_VENDOR_RELEASES = Object.freeze({
  "photo-scene-ocr": {
    "metadata": {
      "schemaVersion": 1,
      "runtime": "onnxruntime-web 1.23.2 (MIT), one-thread WASM with direct OCR tensor access",
      "detector": "PaddlePaddle PP-OCRv5_mobile_det_onnx e6f4fa85f00e168c862bc462aebca69eef9b3d3d (Apache-2.0)",
      "recognizer": "PaddlePaddle PP-OCRv6_small_rec_onnx b8f84f0b80c529de40b4fbb3544b84fa7233a513 (Apache-2.0)",
      "dictionary": "Derived without changing character order from pinned recognition inference.yml: CTC blank at0, character_dict then space, 18710 classes",
      "npmIntegrity": "sha512-T09JUtMn+CZLk3mFwqiH0lgQf+4S7+oYHHtk6uhaYAAJI95bTcKi5bOOZYwORXfS/RLZCjDDEXGWIuOCAFlEjg=="
    },
    "files": {
      "ort-wasm-simd-threaded.mjs": {
        "bytes": 20321,
        "sha256": "90a557d15c02bac4504d95b67f431d8594635ed2a0a62a7f2cd83d090ff91d3e"
      },
      "ort-wasm-simd-threaded.wasm": {
        "bytes": 11905541,
        "sha256": "45eaee27761ad883742a8d4b8fce1538d60ce43b51adf1726fafccc59b8c1a15"
      },
      "LICENSE-onnxruntime.txt": {
        "bytes": 1073,
        "sha256": "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c"
      },
      "ThirdPartyNotices-onnxruntime.txt": {
        "bytes": 326866,
        "sha256": "e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc"
      },
      "LICENSE-paddleocr.txt": {
        "bytes": 11376,
        "sha256": "3840c5c0c61c294264d2dd77b8777be6ddd90121ef4e0e64abcd22edea581d6e"
      },
      "sha256.min.js": {
        "bytes": 9229,
        "sha256": "4b53da9acab6a5d4010107be2025002fe1a22da64804dd5200b46895cb899219"
      },
      "LICENSE-js-sha256.txt": {
        "bytes": 1076,
        "sha256": "0fea2e0cffe72ee17adc25c42e55daf5c87c6e9cd5b3362ee4213890bda0ee7c"
      },
      "ppocrv5-mobile-det.onnx": {
        "bytes": 4832716,
        "sha256": "e37426019953304348d63367363c7d4aac12f00dbb9227870d955ccb4684c6f5"
      },
      "ppocrv5-mobile-det.yml": {
        "bytes": 903,
        "sha256": "98069072e1b6b37d727fd9d9f11725faa46d6ea0de012f2ed26caea011c37699"
      },
      "ppocrv6-small-rec-index.onnx": {
        "bytes": 130342,
        "sha256": "f14e1f04073af0e61a48460e13f243f71a51da13900d5b5cd041dde4efa249d3"
      },
      "ppocrv6-small-rec.onnx": {
        "bytes": 21159378,
        "sha256": "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634"
      },
      "ppocrv6-small-rec.yml": {
        "bytes": 150579,
        "sha256": "ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1"
      },
      "ppocrv6-small-rec-dict.json": {
        "bytes": 192050,
        "sha256": "80e30dfddf9a72d6f2bc3a637d61ef84d6e476f317caba0a27495bc5fdfd4abe"
      }
    }
  },
  "photo-webp": {
    "metadata": {
      "schemaVersion": 1,
      "package": "@jsquash/webp",
      "version": "2.1.0",
      "tarball": "https://registry.npmjs.org/@jsquash/webp/-/webp-2.1.0.tgz",
      "integrity": "sha512-mlt1U6XOF3m1szcs2f70ZuwRZxqC5un52uMVYazJyEq+TERi/hQPQKHSZbBSr2TbfIB2eJxTgpTh8G8brcfiaw=="
    },
    "files": {
      "encode.js": {
        "bytes": 434,
        "sha256": "cb7f47dffb19258b7103cc2767b7238e147979679753d881f94680c5e67a2f00"
      },
      "encode.core.js": {
        "bytes": 1150,
        "sha256": "f603e32fe893455e00830edb079765964490a3d28ed9f3b838451ecf033578ef"
      },
      "codec.js": {
        "bytes": 2598,
        "sha256": "b67199eeb36a18243ec9e981e757026e2fa1d7fb48eda2b41f8889f8d56224d1"
      },
      "features.js": {
        "bytes": 993,
        "sha256": "0672e0da34d351ae6cfe895271a768b4e076490796e848905c502c43275edb4a"
      },
      "meta.js": {
        "bytes": 1060,
        "sha256": "bc34d9832efee0915572e56759853280723f225f5d24649b920dd995ec819a62"
      },
      "LICENSE": {
        "bytes": 11343,
        "sha256": "8c3690b09c168f196446cf5904332023bbc15eb92b6a7cee470ac829e6a65d20"
      },
      "codec/enc/webp_enc.js": {
        "bytes": 32338,
        "sha256": "52dae0aafa5bc10e3ca01487af0534158031842d8f630b3a9edcd6f7e6274909"
      },
      "codec/enc/webp_enc.wasm": {
        "bytes": 293535,
        "sha256": "01ad66d904b43c8f8367405a2ddce8d5533b9c49e3fc10fad81706353259dbdc"
      },
      "codec/enc/webp_enc_simd.js": {
        "bytes": 32348,
        "sha256": "343fe30473ac610bee8bfb03a21dcad859cb52a994919b194c57d63897910bd4"
      },
      "codec/enc/webp_enc_simd.wasm": {
        "bytes": 340102,
        "sha256": "819793ce8a11cee0de45defbf99d9282422c5799a76679fe7dd6ced0ec57b707"
      }
    }
  }
});
for(const [directory,release] of Object.entries(PHOTO_PROCESSING_VENDOR_RELEASES)){
  codeFiles.add(`vendor/${directory}/provenance.json`);
  for(const name of Object.keys(release.files))codeFiles.add(`vendor/${directory}/${name}`);
}
const mapCityFile = /^data\/map\/city-[a-f0-9]{20}\.json$/;
const mapTownFile = /^data\/map\/town-[a-f0-9]{20}\.json$/;
// Verified from the integrity-checked public npm 6.19.0 archive. Pin the bytes
// independently of provenance.json so editing a module and its manifest together
// cannot accidentally publish an unreviewed renderer/worker combination.
const mapLibreRelease = Object.freeze({
  package: 'maplibre-gl', version: '6.19.0', registry: 'https://registry.npmjs.org/maplibre-gl/6.19.0',
  integrity: 'sha512-3bOrnfddggUYudLGJFsYFvqulUyvSxy4iQzd/uURI7ZhgYEZifdSrECujRSghaCpc+v/ZsFI0Y6ZsGSilEtE+w==',
  tarballSha256: '8a0648e7a1f3baf757f3a9d994c3fdc7383ea0ebfc52ce1e90f3e7264dc9a20f',
  files: {
    'maplibre-gl.mjs': {bytes:1106041,sha256:'01590c9875ea5bb0e8cdc534479f607f7d1695ca5debbccaf730edf5fa5f39e5'},
    'maplibre-gl-worker.mjs': {bytes:550754,sha256:'c8564c4a4147326a587c9cc4c2a871c4b02a6c37c3f1ea51da55be3220d4b112'},
    'maplibre-gl.css': {bytes:71596,sha256:'a90798a1953017790e590f7e1bd35ff103a8a4263972cb47290b78adf86f8c20'},
    'LICENSE.txt': {bytes:5984,sha256:'ee5fc05a0677eaf69601d2c7db0d9ecd6cc27c3abc1d0733bc9ed34707cf8ef2'}
  }
});
export const DEV_PROPERTY_IMAGES = Object.freeze({
  propertyImagesEndpoint: 'https://f3475e98a89e095081f4ab3cad060b9d.eu.r2.cloudflarestorage.com',
  propertyImagesBucket: 'lakaspiac-images-dev',
  propertyImagesPublicBaseUrl: 'https://pub-064ae91f60244b25a3e4eced4a8e94ab.r2.dev',
  propertyImagesAccessKeySecret: 'otthonra-r2-access-key-dev',
  propertyImagesSecretKeySecret: 'otthonra-r2-secret-key-dev'
});
export const DEV_SES_EMAIL = Object.freeze({
  emailRegion: 'eu-central-1',
  emailAccessKeySecret: 'otthonra-ses-access-key-dev',
  emailSecretKeySecret: 'otthonra-ses-secret-key-dev'
});
const emailFields = ['emailEnabled', ...Object.keys(DEV_SES_EMAIL), 'emailFromAddress', 'emailFromName', 'emailPublicOrigin', 'emailAllowedRecipients'];
const optionalEmailFields = ['emailDevRecipient'];
const configFields = new Set(['projectId', 'projectNumber', 'region', 'serviceName', 'registry', 'sqlInstance', 'connectionName', 'databaseName', 'databaseUser', 'mysqlSecret', 'jwtSecret', 'googleGeocodingSecret', 'siteId', 'runtimeServiceAccount', 'deployServiceAccount', 'workloadIdentityProvider', 'emailTestScenarios', ...Object.keys(DEV_PROPERTY_IMAGES), ...emailFields, ...optionalEmailFields]);

// Test delivery is deliberately limited to explicit real mailboxes. Selectors
// never contain AWS credential values, and errors never echo supplied values.
function realMailbox(value) {
  if (typeof value !== 'string' || value.length > 254 || value !== value.trim()) return false;
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(value)) return false;
  const [local, domain] = value.toLowerCase().split('@');
  return local.length <= 64 && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..')
    && !/(?:^|\.)(?:local|test|example|invalid)$/.test(domain);
}

/** Validate every resource selector before any cloud or filesystem mutation. */
export function validateDevConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('A development config object is required.');
  if (Object.keys(input).some(key => !configFields.has(key))) throw new Error('The development manifest contains an unexpected field; credentials must not be included.');
  const config = {...input};
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(config.projectId ?? '')) throw new Error('Invalid GCP projectId.');
  if (!/^[1-9][0-9]{5,19}$/.test(String(config.projectNumber ?? ''))) throw new Error('Invalid GCP projectNumber.');
  config.projectNumber = String(config.projectNumber);
  if (config.region !== 'europe-west1') throw new Error('This test deployment is configured for europe-west1.');
  for (const [field, value] of Object.entries(expected)) {
    if (config[field] !== value) throw new Error(`Only the test ${field} (${value}) may be deployed.`);
  }
  if (Object.hasOwn(config, 'googleGeocodingSecret') && config.googleGeocodingSecret !== 'otthonra-geocoding-dev') {
    throw new Error('The optional googleGeocodingSecret must name otthonra-geocoding-dev; API keys must stay in Secret Manager.');
  }
  if (Object.keys(DEV_PROPERTY_IMAGES).some(field => Object.hasOwn(config, field))) {
    if (config.projectId !== 'ingatlan-513620'
      || Object.entries(DEV_PROPERTY_IMAGES).some(([field, value]) => config[field] !== value)) {
      throw new Error('Property images require all fixed DEV R2 selectors in ingatlan-513620; credentials must stay in Secret Manager.');
    }
  }
  if (config.databaseName !== 'otthonra_dev' || config.databaseUser !== 'otthonra_dev') throw new Error('Only the test database and user may be deployed.');
  if (config.connectionName !== `${config.projectId}:${config.region}:${config.sqlInstance}`) throw new Error('Cloud SQL connectionName does not match the test instance.');
  if (config.siteId !== `otthonra-dev-${config.projectNumber}` || config.siteId.length > 30) throw new Error('Only this project’s otthonra-dev Hosting site may be deployed.');
  if ([...emailFields, ...optionalEmailFields].some(field => Object.hasOwn(config, field))) {
    if (config.projectId !== 'ingatlan-513620' || emailFields.some(field => !Object.hasOwn(config, field))
      || typeof config.emailEnabled !== 'boolean'
      || Object.entries(DEV_SES_EMAIL).some(([field, value]) => config[field] !== value)
      || !realMailbox(config.emailFromAddress)
      || typeof config.emailFromName !== 'string' || !config.emailFromName.trim() || config.emailFromName.length > 100 || /[\u0000-\u001f\u007f]/.test(config.emailFromName)
      || config.emailPublicOrigin !== `https://${config.siteId}.web.app`
      || !Array.isArray(config.emailAllowedRecipients) || config.emailAllowedRecipients.length < 1 || config.emailAllowedRecipients.length > 100
      || config.emailAllowedRecipients.some(value => typeof value !== 'string' || !realMailbox(value.trim()))) {
      throw new Error('SES email requires complete explicit DEV configuration, the trusted Hosting HTTPS origin and a nonempty real-recipient allowlist; AWS credentials must stay in Secret Manager.');
    }
    config.emailFromAddress = config.emailFromAddress.toLowerCase();
    config.emailFromName = config.emailFromName.trim();
    config.emailAllowedRecipients = [...new Set(config.emailAllowedRecipients.map(value => value.trim().toLowerCase()))];
    if (Object.hasOwn(config, 'emailDevRecipient')) {
      if (typeof config.emailDevRecipient !== 'string' || !realMailbox(config.emailDevRecipient.trim())
        || !config.emailAllowedRecipients.includes(config.emailDevRecipient.trim().toLowerCase())) {
        throw new Error('The optional DEV email recipient must be a real mailbox in emailAllowedRecipients.');
      }
      config.emailDevRecipient = config.emailDevRecipient.trim().toLowerCase();
    }
  }
  if (Object.hasOwn(config, 'emailTestScenarios') && typeof config.emailTestScenarios !== 'boolean')
    throw new Error('The deployment-only emailTestScenarios selector must be a boolean.');
  if (config.emailTestScenarios === true && (config.emailEnabled !== true || !config.emailDevRecipient))
    throw new Error('Test emails require enabled SES delivery and an explicit allowlisted DEV recipient.');
  const account = role => `otthonra-${role}-dev@${config.projectId}.iam.gserviceaccount.com`;
  if (config.runtimeServiceAccount !== account('runtime') || config.deployServiceAccount !== account('deploy')) throw new Error('Unexpected development service account.');
  if (config.workloadIdentityProvider !== `projects/${config.projectNumber}/locations/global/workloadIdentityPools/otthonra-dev/providers/github`) throw new Error('Unexpected development Workload Identity provider.');
  return config;
}

export async function readDevConfig(path) {
  return validateDevConfig(JSON.parse(await readFile(path, 'utf8')));
}

export function hostingConfig(config) {
  config = validateDevConfig(config);
  return {hosting: {
    site: config.siteId,
    public: 'public',
    ignore: ['firebase.json', '**/.*', '**/node_modules/**'],
    headers: [{source: '**', headers: [
      {key: 'Cache-Control', value: 'no-store'},
      {key: 'X-Content-Type-Options', value: 'nosniff'},
      {key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin'},
      {key: 'X-Robots-Tag', value: 'noindex, nofollow'}
    ]}, {source: '**/*.mjs', headers: [
      {key: 'Content-Type', value: 'text/javascript; charset=utf-8'}
    ]}, {source: '**/*.wasm', headers: [
      {key: 'Content-Type', value: 'application/wasm'}
    ]}, {source: '**/*.gz', headers: [
      {key: 'Content-Type', value: 'application/gzip'}
    ]}, ...['/vendor/photo-scene-ocr/**', '/vendor/photo-webp/**'].map(source => ({source, headers: [
      // Reuse public model/codec bytes and compiled WASM while checking each
      // request against the current deployment. Private/application paths keep no-store.
      {key: 'Cache-Control', value: 'public, max-age=0, must-revalidate'}
    ]}))],
    // Keep every dynamic public/API path in ONE pinned rewrite: Firebase CLI
    // replaces the same service concurrently if separate rewrites repeat it.
    rewrites: [{regex: '^/(api(/.*)?|ingatlan/[^/]+/?|kereses/[^/]+/?|sitemap\\.xml|sitemaps/[^/]+\\.xml)$', run: {
      serviceId: config.serviceName, region: config.region, pinTag: true
    }}]
  }};
}

async function collectFiles(directory, relative = '') {
  const result = [];
  for (const name of await readdir(directory)) {
    const path = join(directory, name), key = relative ? `${relative}/${name}` : name;
    const details = await lstat(path);
    if (details.isSymbolicLink()) throw new Error(`A symlink cannot be published: ${key}`);
    if (name.startsWith('.')) throw new Error(`A hidden file cannot be published: ${key}`);
    if (details.isDirectory()) result.push(...await collectFiles(path, key));
    else if (details.isFile()) {
      // Exact search boundaries remain server-only; map layers are separate,
      // simplified and content-addressed city files loaded by the viewport.
      if (key === 'data/neighborhoods.json.gz') continue;
      // Canonical pricing is embedded by .NET and generated into credit-pricing.js.
      if (key === 'data/credit-pricing.json') continue;
      if (!codeFiles.has(key) && !optionalCodeFiles.has(key) && !mapCityFile.test(key) && !mapTownFile.test(key) && !(key.startsWith('assets/') && assetExtensions.has(extname(name).toLowerCase()))) throw new Error(`Unexpected frontend file; refusing to publish: ${key}`);
      result.push({path, key});
    } else throw new Error(`Not a regular frontend file: ${key}`);
  }
  return result;
}

async function assertNoSymlinkParents(target, stopAt) {
  for (let path = target;; path = dirname(path)) {
    try {
      const details = await lstat(path);
      if (details.isSymbolicLink() || !details.isDirectory()) throw new Error('Staging directories must be real directories, not symlinks or files.');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (path === stopAt) return;
    if (path === dirname(path)) throw new Error('Invalid staging root.');
  }
}

const validBounds = value => Array.isArray(value) && value.length === 4 && value.every(Number.isFinite)
  && value[0] >= -180 && value[2] <= 180 && value[1] >= -90 && value[3] <= 90
  && value[0] <= value[2] && value[1] <= value[3];
const hashPattern = /^[a-f0-9]{64}$/;
const mapLocationKind = id => typeof id !== 'string' ? null : /^neighborhood:[a-f0-9]{24}$/.test(id) ? 'neighborhood'
  : /^district:Budapest:(?:[1-9]|1[0-9]|2[0-3])$/.test(id) ? 'district'
    : /^city:[^\u0000-\u001f]{1,100}$/.test(id) ? 'city' : null;

function validPolygon(geometry, maximumPoints = 200000) {
  const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates]
    : geometry?.type === 'MultiPolygon' ? geometry.coordinates : null;
  if (!Array.isArray(polygons) || !polygons.length) return false;
  let count = 0;
  return polygons.every(polygon => Array.isArray(polygon) && polygon.length > 0 && polygon.every(ring => {
    if (!Array.isArray(ring) || ring.length < 4) return false;
    for (const point of ring) {
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)
        || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90 || ++count > maximumPoints) return false;
    }
    return ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1];
  }));
}

async function validateMapLibre(source) {
  let provenance;
  try { provenance = JSON.parse(await readFile(join(source, 'vendor/maplibre/provenance.json'), 'utf8')); }
  catch { throw new Error('Invalid MapLibre release provenance.'); }
  if (!provenance || ['package','version','registry','integrity','tarballSha256'].some(key => provenance[key] !== mapLibreRelease[key])
    || !provenance.files || Object.keys(provenance.files).length !== Object.keys(mapLibreRelease.files).length) {
    throw new Error('MapLibre release provenance does not match the pinned release.');
  }
  for (const [name, expected] of Object.entries(mapLibreRelease.files)) {
    const declared = provenance.files[name];
    const content = await readFile(join(source, 'vendor/maplibre', name));
    const digest = createHash('sha256').update(content).digest('hex');
    const gitBlob = createHash('sha1').update(Buffer.from(`blob ${content.length}\0`)).update(content).digest('hex');
    if (!declared || content.length !== expected.bytes || declared.bytes !== expected.bytes
      || digest !== expected.sha256 || declared.sha256 !== expected.sha256 || declared.gitBlob !== gitBlob) {
      throw new Error(`MapLibre asset does not match the pinned release: ${name}.`);
    }
  }
}

async function validatePhotoVendors(source) {
  for (const [directory, release] of Object.entries(PHOTO_PROCESSING_VENDOR_RELEASES)) {
    let provenance;
    try { provenance = JSON.parse(await readFile(join(source, 'vendor', directory, 'provenance.json'), 'utf8')); }
    catch { throw new Error('Invalid photo processing release provenance.'); }
    if (!provenance || Object.entries(release.metadata).some(([key, value]) => provenance[key] !== value)
      || !Array.isArray(provenance.files) || provenance.files.length !== Object.keys(release.files).length) {
      throw new Error('Photo processing provenance does not match the pinned release.');
    }
    const declared = new Map(provenance.files.map(entry => [entry?.file, entry]));
    if (declared.size !== provenance.files.length) throw new Error('Duplicate photo processing provenance entry.');
    for (const [name, expected] of Object.entries(release.files)) {
      const entry = declared.get(name), content = await readFile(join(source, 'vendor', directory, name));
      if (!entry || Object.entries(expected).some(([key, value]) => entry[key] !== value)
        || content.length !== expected.bytes || createHash('sha256').update(content).digest('hex') !== expected.sha256) {
        throw new Error(`Photo processing asset does not match the pinned release: ${directory}/${name}.`);
      }
    }
  }
}

/** Validate local display data completely before touching a staged release. */
async function validateMapLabels(source, filesByKey, mapIndex) {
  let labels, style;
  try {
    labels = JSON.parse(await readFile(join(source, 'data/map/labels.json'), 'utf8'));
    style = JSON.parse(await readFile(join(source, 'data/map/style.json'), 'utf8'));
  } catch { throw new Error('Invalid map labels or basemap style.'); }
  if (style?.version !== 8 || !Array.isArray(style.layers) || style.sources?.openmaptiles?.type !== 'vector'
    || style.sources.openmaptiles.url !== 'https://tiles.openfreemap.org/planet'
    || typeof style.glyphs !== 'string' || !style.glyphs.startsWith('https://tiles.openfreemap.org/fonts/')) {
    throw new Error('Invalid map basemap style.');
  }
  const policy = labels?.visibilityPolicy;
  if (!labels || labels.schemaVersion !== 2 || labels.type !== 'FeatureCollection' || labels.displayOnly !== true
    || typeof labels.version !== 'string' || !labels.version || labels.version.length > 160
    || labels.mapVersion !== mapIndex.version || labels.sourceSha256 !== mapIndex.sourceSha256
    || labels.municipalitiesSha256 !== mapIndex.municipalitiesSha256
    || !hashPattern.test(labels.namedNodesSha256 ?? '') || !hashPattern.test(labels.sourceSha256 ?? '')
    || !hashPattern.test(labels.municipalitiesSha256 ?? '') || !Array.isArray(labels.features)
    || labels.features.length > 8000 || labels.count !== labels.features.length
    || !Array.isArray(labels.towns) || !labels.districtBoundaries || typeof labels.districtBoundaries !== 'object'
    || Array.isArray(labels.districtBoundaries) || !validPolygon(labels.coverage, 50000)
    || policy?.version !== '20261203-projected-scale-bands-v1' || policy.projection !== 'web-mercator'
    || policy.tileSize !== 512 || policy.zoomStep !== 0.5 || policy.minVisibleZoomSpan !== 2
    || policy.minZoom !== 6 || policy.maxZoom !== 20.5 || policy.maxMapZoom !== 20.5 || policy.unplacedZoom !== 21
    || ![policy.minCityDiameterPx, policy.minAreaDiameterPx, policy.maxDiameterPx].every(value => Number.isFinite(value) && value > 0)
    || policy.maxDiameterPx < Math.max(policy.minCityDiameterPx, policy.minAreaDiameterPx)) {
    throw new Error('Invalid map labels manifest.');
  }
  const features = new Map(), counts = {city: 0, district: 0, neighborhood: 0};
  for (const feature of labels.features) {
    const id = feature?.id, kind = mapLocationKind(id), properties = feature?.properties;
    const point = feature?.geometry?.coordinates;
    if (feature?.type !== 'Feature' || !kind || !Object.hasOwn(mapIndex.focus ?? {}, id) || features.has(id)
      || properties?.id !== id || properties.kind !== kind
      || typeof properties.name !== 'string' || !properties.name.trim() || properties.name.length > 200
      || typeof properties.label !== 'string' || !properties.label || properties.label.length > 512
      || typeof properties.city !== 'string' || !properties.city || properties.city.length > 100
      || !Number.isFinite(properties.minZoom) || properties.minZoom < policy.minZoom || properties.minZoom > policy.unplacedZoom
      || !Number.isFinite(properties.maxZoom) || properties.maxZoom > policy.unplacedZoom || properties.maxZoom < properties.minZoom
      || !(properties.minZoom === policy.unplacedZoom && properties.maxZoom === policy.unplacedZoom
        || properties.maxZoom <= policy.maxZoom && properties.maxZoom - properties.minZoom >= policy.minVisibleZoomSpan)
      || !Number.isInteger(properties.minZoom / policy.zoomStep) || !Number.isInteger(properties.maxZoom / policy.zoomStep)
      || !Number.isFinite(properties.diameterAtZoom0) || properties.diameterAtZoom0 <= 0 || properties.diameterAtZoom0 > 512
      || !['top', 'bottom', 'left', 'right'].includes(properties.textAnchor) || typeof properties.collisionRelaxed !== 'boolean'
      || !Number.isFinite(properties.priority) || properties.priority < 0 || properties.priority > 100000
      || !Object.hasOwn(mapIndex.focus, properties.boundaryId)
      || feature.geometry?.type !== 'Point' || !Array.isArray(point) || point.length !== 2
      || !point.every(Number.isFinite) || point[0] < 16 || point[0] > 23.1 || point[1] < 45.5 || point[1] > 48.8) {
      throw new Error('Invalid or duplicate map label.');
    }
    if (kind === 'city' && (id !== 'city:' + properties.city || properties.boundaryId !== id)
      || kind === 'neighborhood' && properties.boundaryId !== id
      || kind === 'district' && !/^neighborhood:[a-f0-9]{24}$/.test(properties.boundaryId)) {
      throw new Error('Invalid map label boundary reference.');
    }
    if (properties.minZoom !== policy.unplacedZoom) {
      const minimum = kind === 'city' ? policy.minCityDiameterPx : policy.minAreaDiameterPx;
      if (properties.diameterAtZoom0 * 2 ** properties.minZoom < minimum - 1e-7
        || properties.diameterAtZoom0 * 2 ** properties.maxZoom > policy.maxDiameterPx + 1e-7) {
        throw new Error('Map label visibility band exceeds its original-boundary size limits.');
      }
    }
    counts[kind]++; features.set(id, feature);
  }
  for (const id of Object.keys(mapIndex.focus ?? {})) {
    if (mapLocationKind(id) && !features.has(id)) throw new Error('Missing canonical map label.');
  }
  if (counts.neighborhood !== mapIndex.count || Object.keys(counts).some(kind => labels.counts?.[kind] !== counts[kind])
    || labels.towns.length !== counts.city || Object.keys(labels.districtBoundaries).length !== counts.district) {
    throw new Error('Map label counts do not match the map manifest.');
  }
  for (const [id, boundaryId] of Object.entries(labels.districtBoundaries)) {
    const district = features.get(id), boundary = features.get(boundaryId);
    if (district?.properties.kind !== 'district' || district.properties.boundaryId !== boundaryId
      || boundary?.properties.kind !== 'neighborhood' || boundary.properties.city !== 'Budapest'
      || district.properties.city !== boundary.properties.city
      || ['minZoom', 'maxZoom', 'diameterAtZoom0', 'textAnchor', 'collisionRelaxed'].some(key => district.properties[key] !== boundary.properties[key])
      || district.geometry.coordinates.some((value, index) => value !== boundary.geometry.coordinates[index])) {
      throw new Error('Invalid map district boundary alias.');
    }
  }
  const audit = labels.visibilityAudit;
  const boundaryIds = new Set([...features.values()].map(feature => feature.properties.boundaryId));
  const unplaced = [...features.values()].filter(feature => feature.properties.minZoom === policy.unplacedZoom);
  const relaxed = [...features.values()].filter(feature => feature.properties.collisionRelaxed);
  const unplacedBoundaries = new Set(unplaced.map(feature => feature.properties.boundaryId));
  const relaxedBoundaries = new Set(relaxed.map(feature => feature.properties.boundaryId));
  if (!audit || audit.boundaryCount !== boundaryIds.size || audit.placedBoundaryCount !== boundaryIds.size - unplacedBoundaries.size
    || audit.unplacedBoundaryCount !== unplacedBoundaries.size || audit.placedFeatureCount !== features.size - unplaced.length
    || audit.unplacedFeatureCount !== unplaced.length || audit.relaxedBoundaryCount !== relaxedBoundaries.size
    || audit.relaxedFeatureCount !== relaxed.length) throw new Error('Invalid map label visibility audit counts.');
  for (const [rows, expected, isRelaxed] of [[audit.unplaced, unplaced, false], [audit.relaxed, relaxed, true]]) {
    const identities = new Set(), expectedById = new Map(expected.map(feature => [feature.id, feature]));
    if (!Array.isArray(rows) || rows.length !== expected.length) throw new Error('Invalid map label visibility audit.');
    for (const row of rows) {
      const feature = expectedById.get(row?.id);
      const keys = ['id', 'boundaryId', 'name', 'city', 'kind', ...(isRelaxed ? ['minZoom', 'maxZoom', 'textAnchor'] : [])];
      if (!feature || identities.has(row.id) || keys.some(key => row[key] !== feature.properties[key])
        || isRelaxed && (!Number.isInteger(row.conflictCohortPairs) || row.conflictCohortPairs < 0
          || !Number.isFinite(row.overlapAreaPx2) || row.overlapAreaPx2 < 0)
        || !isRelaxed && row.reason !== 'size-band-shorter-than-minimum') {
        throw new Error('Invalid map label visibility audit entry.');
      }
      identities.add(row.id);
    }
  }
  const townIds = new Set(), listed = new Set();
  for (const town of labels.towns) {
    const key = 'data/map/' + town?.file;
    if (features.get(town?.id)?.properties.kind !== 'city' || townIds.has(town.id)
      || !mapTownFile.test(key) || listed.has(key) || !validBounds(town.bounds)) throw new Error('Invalid map town layer reference.');
    const file = filesByKey.get(key);
    if (!file) throw new Error(`Missing map town layer ${key}.`);
    const content = await readFile(file.path);
    const digest = createHash('sha256').update(content).digest('hex').slice(0, 20);
    if (town.file !== `town-${digest}.json`) throw new Error(`Map town layer checksum mismatch: ${key}.`);
    let value;
    try { value = JSON.parse(content.toString('utf8')); } catch { throw new Error('Invalid map town layer.'); }
    if (value?.type !== 'Feature' || value.id !== town.id || value.properties?.id !== town.id
      || value.version !== labels.version || value.mapVersion !== mapIndex.version
      || !validBounds(value.bbox) || !value.bbox.every((number, index) => number === town.bounds[index])
      || !validPolygon(value.geometry)) throw new Error('Invalid map town layer.');
    townIds.add(town.id); listed.add(key);
  }
  if ([...filesByKey.keys()].some(key => mapTownFile.test(key) && !listed.has(key))) throw new Error('Unlisted map town layer cannot be published.');
}

export async function prepareSite({config, source = join(projectRoot, 'dist'), output = join(projectRoot, '.local/gcp/site')}) {
  config = validateDevConfig(config);
  const target = resolve(output), allowedRoot = resolve(projectRoot, '.local/gcp');
  if (!target.startsWith(allowedRoot + '/')) throw new Error('Staging output must be a child of .local/gcp.');
  const sourceRoot = resolve(source), sourceDetails = await lstat(sourceRoot);
  if (sourceDetails.isSymbolicLink() || !sourceDetails.isDirectory()) throw new Error('The frontend source must be a real directory.');
  if (sourceRoot === target || sourceRoot.startsWith(target + '/') || target.startsWith(sourceRoot + '/')) throw new Error('Frontend source and staging output must not overlap.');
  await assertNoSymlinkParents(target, resolve(projectRoot));
  const files = await collectFiles(source);
  const filesByKey = new Map(files.map(file => [file.key, file]));
  for (const required of codeFiles) if (!files.some(file => file.key === required)) throw new Error(`Missing frontend file ${required}.`);
  await validateMapLibre(source);
  await validatePhotoVendors(source);
  const mapIndex = JSON.parse(await readFile(join(source, 'data/map/index.json'), 'utf8'));
  if (mapIndex.schemaVersion !== 1 || !Array.isArray(mapIndex.cities) || !mapIndex.cities.length) throw new Error('Invalid neighborhood map manifest.');
  const listed = new Set();
  for (const city of mapIndex.cities) {
    const key = 'data/map/' + city.file;
    if (typeof city.file !== 'string' || !mapCityFile.test(key) || listed.has(key)) throw new Error('Invalid neighborhood map layer path.');
    listed.add(key);
    const file = filesByKey.get(key);
    if (!file) throw new Error(`Missing neighborhood map layer ${key}.`);
    const hash = createHash('sha256').update(await readFile(file.path)).digest('hex').slice(0, 20);
    if (city.file !== `city-${hash}.json`) throw new Error(`Neighborhood map layer checksum mismatch: ${key}.`);
  }
  if (files.some(file => mapCityFile.test(file.key) && !listed.has(file.key))) throw new Error('Unlisted neighborhood map layer cannot be published.');
  let hierarchy;
  try { hierarchy = JSON.parse(await readFile(join(source, 'data/map/hierarchy.json'), 'utf8')); }
  catch { throw new Error('Invalid neighborhood map hierarchy.'); }
  if (!hierarchy || hierarchy.schemaVersion !== 1 || typeof hierarchy.version !== 'string' || !hierarchy.version
    || hierarchy.mapVersion !== mapIndex.version || hierarchy.sourceSha256 !== mapIndex.sourceSha256
    || !Number.isInteger(hierarchy.count) || hierarchy.count < 0 || hierarchy.count !== mapIndex.count
    || !hierarchy.parents || typeof hierarchy.parents !== 'object' || Array.isArray(hierarchy.parents)
    || Object.keys(hierarchy.parents).length > hierarchy.count) throw new Error('Invalid neighborhood map hierarchy.');
  const areaId = /^neighborhood:[a-f0-9]{24}$/;
  for (const [child, parent] of Object.entries(hierarchy.parents)) {
    if (!areaId.test(child) || typeof parent !== 'string' || !areaId.test(parent)
      || !Object.hasOwn(mapIndex.focus ?? {}, child) || !Object.hasOwn(mapIndex.focus ?? {}, parent)) throw new Error('Unknown neighborhood map hierarchy reference.');
    const ancestors = new Set([child]);
    for (let id = parent; id !== undefined; id = hierarchy.parents[id]) {
      if (ancestors.has(id)) throw new Error('Cyclic neighborhood map hierarchy.');
      ancestors.add(id);
    }
  }
  await validateMapLabels(source, filesByKey, mapIndex);
  // Config-only consumers do not need the HTML generator or frontend modules.
  // Validate generated pages before replacing an existing staging directory.
  const {publicPages} = await import('../public-pages.mjs');
  const pages = publicPages(await readFile(join(source, 'index.html'), 'utf8'), {environment:'test'});
  // Validate the entire tree first, then replace only this ignored staging directory.
  await rm(target, {recursive: true, force: true});
  await mkdir(join(target, 'public'), {recursive: true});
  for (const file of files) {
    const destination = join(target, 'public', file.key);
    await mkdir(dirname(destination), {recursive: true});
    await cp(file.path, destination);
  }
  await writeFile(join(target, 'public/runtime-config.js'), 'globalThis.OTTHONRA_CONFIG = Object.freeze({mode: "api", environment: "test"});\n');
  // The dev generator is deliberately unable to enable production indexing.
  // Campaign copy and SEO metadata exist in the first HTML response, before JS.
  for (const [name, html] of pages) {
    const destination = join(target, 'public', name);
    await mkdir(dirname(destination), {recursive:true});
    await writeFile(destination, html);
  }
  await writeFile(join(target, 'firebase.json'), JSON.stringify(hostingConfig(config), null, 2) + '\n');
  return {directory: target, url: `https://${config.siteId}.web.app`};
}

async function main() {
  const [configPath = '.local/gcp/dev-config.json', output] = process.argv.slice(2);
  const result = await prepareSite({config: await readDevConfig(resolve(configPath)), output});
  console.log(`Prepared test Hosting files: ${result.directory}`);
  console.log(`Test web address: ${result.url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
