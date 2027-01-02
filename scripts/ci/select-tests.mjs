// This is an allowlist of reviewed dependency boundaries, not an extension-based
// frontend/backend guess. Unclassified files and shared contracts require full validation.
// The caller must supply BOTH paths for renames and all paths for deletions.
export const CI_JOB_IDS = Object.freeze([
  'static-checks', 'container-package', 'browser-tests',
  'postal-street-integration', 'onboarding-integration', 'build-and-test', 'seed-importer'
]);
export const UI_BROWSER_GROUP_IDS = Object.freeze(['map', 'locations', 'workspace', 'onboarding']);
export const OCR_BROWSER_GROUP_IDS = Object.freeze(['photo-ocr-1', 'photo-ocr-2']);
export const BROWSER_GROUP_IDS = Object.freeze([...UI_BROWSER_GROUP_IDS, ...OCR_BROWSER_GROUP_IDS]);
export const MAX_CHANGED_PATHS = 10000;
export const EMAIL_BACKEND_PATHS = Object.freeze([
  'backend/Otthonra.Api/AccountEmail.cs',
  'backend/Otthonra.Api/EmailDelivery.cs',
  'backend/Otthonra.Api/TransactionalEmail.cs'
]);

const browserTests = {
  map: ['tests/neighborhood-map-browser.test.mjs'],
  locations: [
    'tests/browser.test.mjs', 'tests/street-search-browser.test.mjs',
    'tests/attributes-browser.test.mjs', 'tests/areas-browser.test.mjs',
    'tests/neighborhood-search-browser.test.mjs'
  ],
  workspace: [
    'tests/wizard-dock-browser.test.mjs', 'tests/seller-form-browser.test.mjs',
    'tests/broker-browser.test.mjs', 'tests/interaction-browser.test.mjs',
    'tests/matching-browser.test.mjs', 'tests/seller-feedback-browser.test.mjs',
    'tests/conversation-layout-browser.test.mjs', 'tests/property-photo-browser.test.mjs',
    'tests/connection-requests-browser.test.mjs'
  ],
  onboarding: [
    'tests/onboarding-browser.test.mjs', 'tests/public-listings-browser.test.mjs',
    'tests/landing-refund-browser.test.mjs', 'tests/tab-resume-browser.test.mjs',
    'tests/activity-notifications-browser.test.mjs'
  ],
  'photo-ocr-1': ['tests/property-photo-processing-browser.test.mjs'],
  'photo-ocr-2': ['tests/property-photo-processing-browser.test.mjs']
};

function ownership(jobs = [], browserGroups = [], backendMode = jobs.includes('build-and-test') ? 'integration' : 'none') {
  const wantedJobs = new Set(jobs);
  if (browserGroups.length) wantedJobs.add('browser-tests');
  return Object.freeze({
    jobs: Object.freeze(CI_JOB_IDS.filter(job => wantedJobs.has(job))),
    browserGroups: Object.freeze(BROWSER_GROUP_IDS.filter(group => browserGroups.includes(group))),
    backendMode: wantedJobs.has('build-and-test') ? backendMode : 'none'
  });
}

const tests = {};
function assign(paths, jobs, groups = [], backendMode) {
  for (const path of paths) {
    const previous = tests[path] ?? ownership();
    const incoming = ownership(jobs, groups, backendMode);
    const mergedMode = [previous.backendMode, incoming.backendMode].includes('integration') ? 'integration'
      : [previous.backendMode, incoming.backendMode].includes('unit') ? 'unit' : 'none';
    tests[path] = ownership([...previous.jobs, ...jobs], [...previous.browserGroups, ...groups], mergedMode);
  }
}
assign([
  'tests/ci-email-capture.test.mjs', 'tests/credit-pricing.test.mjs', 'tests/property-photo-policy.test.mjs', 'tests/property-photo-editor.test.mjs', 'tests/property-photo-drafts.test.mjs', 'tests/property-photo-gallery.test.mjs', 'tests/property-photo-processing-core.test.mjs',
  'tests/model.test.mjs', 'tests/connection-requests.test.mjs', 'tests/match-score-badges.test.mjs', 'tests/feedback.test.mjs', 'tests/seller-feedback-model.test.mjs',
  'tests/matching.test.mjs', 'tests/public-profile.test.mjs', 'tests/smoke-privacy.test.mjs',
  'tests/frontend.test.mjs', 'tests/api.test.mjs', 'tests/seller-feedback-api.test.mjs',
  'tests/property-address.test.mjs', 'tests/accounts.test.mjs', 'tests/phone-number.test.mjs', 'tests/user-names.test.mjs', 'tests/development.test.mjs', 'tests/locations.test.mjs',
  'tests/neighborhood-client.test.mjs', 'tests/neighborhood-map.test.mjs',
  'tests/neighborhood-map-data.test.mjs', 'tests/street-client.test.mjs',
  'tests/street-index-performance.test.mjs', 'tests/street-search-browser.test.mjs',
  'tests/areas.test.mjs', 'tests/regions.test.mjs', 'tests/attributes.test.mjs',
  'tests/contact-policy.test.mjs', 'tests/public-listings.test.mjs', 'tests/landing-carousel.test.mjs',
  'tests/campaign-pages.test.mjs', 'tests/public-pages.test.mjs',
  'tests/listing-navigation.test.mjs', 'tests/profile-switch-progress.test.mjs', 'tests/gcp-deployment.test.mjs',
  'tests/gcp-verification.test.mjs', 'tests/gcp-ci-validation.test.mjs',
  'tests/gcp-run-config.test.mjs', 'tests/gcp-test-emails.test.mjs', 'tests/gcp-initializer.test.mjs',
  'tests/gcp-bootstrap.test.mjs', 'tests/gcp-mysql.test.mjs', 'tests/gcp-firebase.test.mjs',
  'tests/gcp-runner.test.mjs', 'tests/gcp-push.test.mjs', 'tests/gcp-status.test.mjs',
  'tests/gcp-seed.test.mjs', 'tests/demo-data.test.mjs', 'tests/startup-seed-packaging.test.mjs',
  'tests/neighborhood-runtime-data.test.py', 'tests/street-data.test.py'
], ['static-checks']);
for (const [group, paths] of Object.entries(browserTests)) assign(paths, [], [group]);
assign(['tests/property-photo-ocr-cases.mjs'], ['static-checks'], OCR_BROWSER_GROUP_IDS);
assign(['tests/onboarding.test.mjs', 'tests/listing-entry.test.mjs', 'tests/activity-presentation.test.mjs', 'tests/email-account.test.mjs', 'tests/email-notification-entry.test.mjs'], ['static-checks']);
assign(['tests/hosted-browser.test.mjs', 'tests/feedback-scenario-browser.test.mjs'], ['onboarding-integration']);
assign([
  'tests/development-smoke.mjs', 'backend/fixtures/previous-schema.sql',
  'backend/smoke.mjs', 'backend/neighborhood-smoke.mjs', 'backend/matching-smoke.mjs',
  'backend/matching-store-smoke.py', 'backend/seller-feedback-smoke.mjs',
  'backend/seller-feedback-store.py', 'backend/upgrade-smoke.mjs',
  'backend/attributes-smoke.mjs', 'backend/areas-smoke.mjs', 'backend/seller-form-smoke.mjs',
  'backend/broker-smoke.mjs', 'backend/report-store-smoke.py',
  'backend/interaction-smoke.mjs', 'backend/interaction-store-smoke.py',
  'backend/landing-refund-smoke.mjs', 'backend/refund-store-smoke.py',
  'backend/landing-selection-smoke.mjs', 'backend/deployment-smoke.mjs',
  'backend/deployment-init-smoke.mjs', 'backend/form-refinements-smoke.mjs',
  'backend/property-duplicates-smoke.mjs',
  'backend/public-listing-smoke.mjs', 'backend/public-budget-smoke.mjs', 'backend/public-seo-smoke.mjs'
], ['build-and-test']);
assign([
  'backend/startup-seed-smoke.mjs', 'backend/startup-seed-store.py',
  'backend/street-store-smoke.py', 'backend/street-smoke.mjs'
], ['postal-street-integration', 'build-and-test']);
assign([
  'backend/onboarding-smoke.mjs', 'backend/onboarding-store.py',
  'backend/activity-notifications-smoke.mjs', 'backend/activity-notifications-store.py', 'backend/profile-activity-smoke.mjs'
], ['onboarding-integration']);
assign(['tests/postal-address-browser-fixtures.mjs'], ['static-checks'], ['locations', 'workspace', 'onboarding']);
assign(['backend/onboarding-store.py'], ['build-and-test']);
assign(['backend/seed-smoke.mjs'], ['seed-importer']);
// Test project C# sources are compiled only by build-and-test. Keep this exact:
// a new project file, helper outside this inventory, or build config stays full.
assign([
  'CreditPricingTests', 'PropertyPhotoTermsTests', 'PropertyPhotosTests', 'PropertyImageProcessorTests', 'PropertyImageFingerprintTests', 'PropertyParameterEditsTests', 'PropertyDuplicateTests', 'R2PhotoStorageTests',
  'ActivityNotificationsTests', 'ApiResponseCompressionTests', 'AreaLocationTests',
  'BrokerAccountTests', 'CloudSqlProxyAuthenticationTests', 'ContactTextPolicyTests',
  'DatabaseDeploymentTests', 'DecisionLifecycleTests', 'DeploymentSettingsTests', 'DiscoveryAlertsTests', 'EntityCreationTests',
  'FlatAmenitiesTests', 'FloorRefinementTests', 'HostedFixturePlanCollection',
  'IncomingLikeCountTests', 'InteractionTests', 'OutgoingRequestTests', 'LegacyStreetCatalogReference',
  'LikeRefundTests', 'ListingPrivacyEnergyTests', 'ListingProfileOptionsTests', 'ProfileActivityTests', 'MatchViewsTests',
  'LocationRelationshipConcurrencyTests', 'LocationStorageSchemaTests', 'LocationTests',
  'MatchingGeographyTests', 'MatchingRankingTests', 'MatchingTests',
  'NeighborhoodMatchingTests', 'NeighborhoodRuntimeDataTests', 'NotificationVisitsTests',
  'PasswordValidationTests', 'PaymentSignatureTests', 'PhotoPaymentTests', 'PhoneRequirementTests', 'PrebuiltStreetCatalogParityTests',
  'PrebuiltStreetIndexFormatTests', 'PropertyAddressValidationTests', 'PropertyAttributeTests', 'PropertyGeocodingTests', 'PropertyMapLocationTests', 'CommercialAttributesTests',
  'PropertyPhotoUploadConcurrencyTests',
  'PublicBudgetPublicTests', 'PublicBudgetTests', 'PublicLandingTests',
  'PublicListingConnectionsTests', 'PublicListingContextTests', 'PublicListingsTests',
  'PublicProfileTests', 'PublicSeoTests', 'PublicSitemapTests', 'RecommendationQueryTests', 'RequiredPropertyAttributesTests', 'SchemaAndInputTests',
  'SearchLocationIndexTests', 'SellerFeedbackPolicyTests', 'SellerFeedbackSchemaTests',
  'SellerFormTests', 'StreetCatalogTests', 'StreetMatchingTests',
  'TestActivitySeedTests', 'TestDataSeedTests', 'TestEmailScenariosTests', 'UserNameTests'
].map(name => `backend/Otthonra.Tests/${name}.cs`), ['build-and-test']);
assign(['backend/Otthonra.Tests/TransactionalEmailTests.cs'], ['build-and-test'], [], 'unit');
assign(['backend/smoke-address.mjs'], ['postal-street-integration', 'onboarding-integration', 'build-and-test']);
assign(['backend/smoke-email.mjs'], ['postal-street-integration', 'onboarding-integration', 'build-and-test', 'seed-importer']);
assign(['backend/smoke-privacy.mjs'], ['static-checks', 'build-and-test']);
assign(['tests/editor-browser-helpers.mjs', 'tests/map-browser-network.mjs'], ['static-checks', 'onboarding-integration'], UI_BROWSER_GROUP_IDS);

// Export the inventory so its coverage can be checked against the real workflow
// and browser runner. The planner itself never reads repository files or APIs.
export const TEST_OWNERS = Object.freeze(tests);

export const SOURCE_OWNERS = Object.freeze({
  // Email policy/transport changes run backend tests without SQL or browsers.
  ...Object.fromEntries(EMAIL_BACKEND_PATHS.map(path => [path, ownership(['build-and-test'], [], 'unit')])),
  // These helpers validate/render local deployment configuration, not API or SQL.
  ...Object.fromEntries([
    'scripts/gcp/bootstrap-dev.py', 'scripts/gcp/prepare-run.mjs', 'scripts/gcp/prepare-site.mjs', 'scripts/gcp/run-test-emails.mjs', 'scripts/gcp/r2-direct-upload-cors.json'
  ].map(path => [path, ownership(['static-checks'])])),
  // This module also supplies demo matching geometry. Exercise every client
  // consumer plus the static matching/model contracts, without starting SQL.
  'dist/location-map.js': ownership(['static-checks'], UI_BROWSER_GROUP_IDS),
  // Map styling and its rendering engine do not change geographic/matching data.
  'dist/location-map.css': ownership(['static-checks'], ['map', 'onboarding']),
  'dist/vendor/maplibre/maplibre-gl.css': ownership(['static-checks'], ['map', 'onboarding']),
  'dist/vendor/maplibre/maplibre-gl.mjs': ownership(['static-checks'], ['map', 'onboarding']),
  'dist/vendor/maplibre/maplibre-gl-worker.mjs': ownership(['static-checks'], ['map', 'onboarding']),
  // Public detail controls are used from discovery as well as anonymous landing.
  'dist/public-listings.js': ownership(['static-checks'], ['workspace', 'onboarding']),
  'dist/public-listings.css': ownership(['static-checks'], ['workspace', 'onboarding']),
  'dist/landing-carousel.js': ownership(['static-checks'], ['onboarding']),
  'dist/landing-carousel.css': ownership(['static-checks'], ['onboarding']),
  'dist/listing-entry.js': ownership(['static-checks'], ['workspace', 'onboarding']),
  'dist/email-account.js': ownership(['static-checks'], ['workspace', 'onboarding']),
  'dist/email-notification-entry.js': ownership(['static-checks'], ['workspace', 'onboarding']),
  // Same-origin image preparation is client-only, including every reviewed worker/model/codec asset.
  ...Object.fromEntries([
    'dist/property-photo-input.js',
    'dist/property-photo-processing.js',
    'dist/property-photo-processing-core.js',
    'dist/property-photo-worker.js',
    'dist/property-photo-scene-ocr.js',
    'dist/property-photo-runtime.js',
    'dist/property-photo-kernels.js',
    'dist/property-photo-detector.js',
    'dist/property-photo-recognizer.js',
    'dist/property-photo-rec-layers.js',
    'scripts/photo-kernels.c',
    'scripts/prepare-photo-detector.py',
    'scripts/prepare-photo-recognizer.py',
    'dist/vendor/photo-scene-ocr/provenance.json',
    'dist/vendor/photo-scene-ocr/kernels.wasm',
    'dist/vendor/photo-scene-ocr/detector-graph.json',
    'dist/vendor/photo-scene-ocr/detector-weights.bin',
    'dist/vendor/photo-scene-ocr/LICENSE-onnxruntime.txt',
    'dist/vendor/photo-scene-ocr/ThirdPartyNotices-onnxruntime.txt',
    'dist/vendor/photo-scene-ocr/LICENSE-paddleocr.txt',
    'dist/vendor/photo-scene-ocr/sha256.min.js',
    'dist/vendor/photo-scene-ocr/LICENSE-js-sha256.txt',
    'dist/vendor/photo-scene-ocr/ppocrv5-mobile-det.yml',
    'dist/vendor/photo-scene-ocr/ppocrv6-small-rec.onnx',
    'dist/vendor/photo-scene-ocr/ppocrv6-small-rec.yml',
    'dist/vendor/photo-scene-ocr/ppocrv6-small-rec-dict.json',
    'dist/vendor/photo-webp/LICENSE',
    'dist/vendor/photo-webp/codec.js',
    'dist/vendor/photo-webp/codec/enc/webp_enc.js',
    'dist/vendor/photo-webp/codec/enc/webp_enc.wasm',
    'dist/vendor/photo-webp/codec/enc/webp_enc_simd.js',
    'dist/vendor/photo-webp/codec/enc/webp_enc_simd.wasm',
    'dist/vendor/photo-webp/encode.core.js',
    'dist/vendor/photo-webp/encode.js',
    'dist/vendor/photo-webp/features.js',
    'dist/vendor/photo-webp/meta.js',
    'dist/vendor/photo-webp/provenance.json',
  ].map(path => [path, ownership(['static-checks'], ['workspace', 'onboarding', ...OCR_BROWSER_GROUP_IDS])])),
  'dist/property-photo-editor.js': ownership(['static-checks'], ['workspace','onboarding']),
  'dist/property-photo-editor.css': ownership(['static-checks'], ['workspace','onboarding']),
  'dist/photo-upload-progress.js': ownership(['static-checks'], ['workspace','onboarding']),
  'dist/photo-upload-progress.css': ownership(['static-checks'], ['workspace','onboarding']),
  'dist/property-photo-drafts.js': ownership(['static-checks'], ['workspace','onboarding']),
  'dist/property-photo-gallery.js': ownership(['static-checks'], ['workspace','onboarding']),
  'dist/property-photo-gallery.css': ownership(['static-checks'], ['workspace','onboarding']),
  'dist/credit-pricing.js': ownership(['static-checks'], ['workspace','onboarding']),
  // The decoder consumes the byte limit exported by this module.
  'dist/property-photo-policy.js': ownership(['static-checks'], ['workspace','onboarding', ...OCR_BROWSER_GROUP_IDS]),
  'dist/activity-presentation.js': ownership(['static-checks'], ['workspace']),
  'dist/matching-presentation.js': ownership(['static-checks'], ['workspace', 'onboarding']),
  'dist/interest.js': ownership(['static-checks'], ['workspace', 'onboarding']),
  // Frontend controls are verified against simulated API contracts. Real API,
  // persistence and full-stack checks have their own backend/contract ownership.
  'dist/app.js': ownership(['static-checks'], UI_BROWSER_GROUP_IDS),
  'dist/style.css': ownership(['static-checks'], UI_BROWSER_GROUP_IDS),
  'dist/attribute-card-art.js': ownership(['static-checks'], UI_BROWSER_GROUP_IDS),
  // Deployment prerendering and client campaign rendering share this pure
  // presentation module. Static checks include actual Hosting fixture packaging.
  'dist/campaign-pages.js': ownership(['static-checks'], ['onboarding']),
  'dist/campaign-pages.css': ownership(['static-checks'], ['onboarding']),
  // These are browser implementations, not server-consumed API/schema inputs.
  // Static checks include client model/adapter contracts and generated-data
  // parity; exercise all client consumers without starting a real API or SQL.
  ...Object.fromEntries([
    'dist/accounts.js', 'dist/agglomerations-data.js', 'dist/api.js',
    'dist/attributes.js', 'dist/land-attributes.js', 'dist/commercial-attributes.js', 'dist/contact-policy.js', 'dist/energy-rating.js',
    'dist/feedback.js', 'dist/locations-data.js', 'dist/locations.js',
    'dist/matching.js', 'dist/model.js', 'dist/neighborhood-demo-points.js',
    'dist/neighborhoods-data.js', 'dist/onboarding.js', 'dist/phone-number.js', 'dist/property-address.js', 'dist/demo-property-addresses.js',
    'dist/public-profile.js', 'dist/regions-data.js', 'dist/street-demo-data.js',
    'dist/user-names.js'
  ].map(path => [path, ownership(['static-checks'], UI_BROWSER_GROUP_IDS)]))
});

// Explicit conservative ownership distinguishes reviewed full dependencies from
// an accidentally omitted new UI/test file. Research tests remain full-only.
export const FULL_VALIDATION_PATHS = Object.freeze([
  '.gitattributes', // Checkout byte policy affects pinned data and release artifacts.
  'dist/data/credit-pricing.json', 'scripts/generate-credit-pricing.mjs',
  'backend/Otthonra.Api/PropertyAddressValidation.cs',
  'backend/Otthonra.Api/PropertyMapLocation.cs',
  'backend/Otthonra.Api/CommercialAttributes.cs',
  // Timed TEST fixtures exercise persisted lifecycle, matching and deployment fencing.
  'backend/Otthonra.Api/TestEmailScenarios.cs',
  'backend/Otthonra.Api/Data/test-property-addresses.json',
  'backend/Otthonra.Api/CreditPricing.cs', 'backend/Otthonra.Api/PropertyPhotoTerms.cs', 'backend/Otthonra.Api/PropertyPhotoPurchases.cs',
  'backend/Otthonra.Api/PropertyPhotos.cs', 'backend/Otthonra.Api/R2PhotoStorage.cs', 'backend/Otthonra.Api/PropertyImageProcessor.cs',
  '.devcontainer/Dockerfile',
  'backend/Otthonra.Api/PropertyImageFingerprint.cs', 'backend/Otthonra.Api/PropertyDuplicates.cs', 'backend/Otthonra.Api/PropertyParameterEdits.cs',
  // Shared persisted conversation read contract and deployment schema.
  'backend/Otthonra.Api/ConversationMessages.cs',
  'backend/Otthonra.Api/ProfileActivity.cs', 'backend/Otthonra.Api/MatchViews.cs',
  'backend/Otthonra.Api/OutgoingRequests.cs',
  'backend/Otthonra.Api/DecisionLifecycle.cs', 'backend/Otthonra.Api/DiscoveryAlerts.cs',
  'backend/Otthonra.Api/ListingPause.cs',
  'dist/index.html', 'dist/runtime-config.js',
  'tests/map-label-visibility.test.py', 'tests/neighborhood-barriers.test.py',
  'tests/neighborhood-country.test.py', 'tests/neighborhood-estimates.test.py',
  'tests/neighborhood-national-fetch.test.py', 'tests/neighborhood-supplement.test.py',
  'tests/neighborhoods-association.test.mjs', 'tests/neighborhoods-browser.test.mjs',
  'tests/neighborhoods-country.test.mjs', 'tests/neighborhoods-fetch.test.mjs',
  'tests/neighborhoods-manual-budapest.test.mjs', 'tests/neighborhoods-manual.test.mjs',
  'tests/neighborhoods-national.test.mjs', 'tests/neighborhoods-nationwide-report.test.mjs',
  'tests/neighborhoods-osm.test.mjs', 'tests/neighborhoods-report.test.mjs',
  'tests/neighborhoods-search-areas.test.py', 'tests/neighborhoods-secondary.test.mjs',
  'tests/neighborhoods-semantic.test.mjs', 'tests/neighborhoods.test.mjs'
]);

function result(mode, selection, reason) {
  return {mode, jobs: [...selection.jobs], browserGroups: [...selection.browserGroups], backendMode: selection.backendMode, reason};
}
function full(reason) {
  return result('full', ownership(CI_JOB_IDS, BROWSER_GROUP_IDS), reason);
}
function validPath(path) {
  return typeof path === 'string' && path.length > 0 && path.length <= 4096
    && !/[\x00-\x1f\x7f\\]/.test(path) && !path.startsWith('/')
    && !path.split('/').some(part => part === '' || part === '.' || part === '..');
}
function policyPath(path) {
  if (instructionPath(path)) return false;
  return path.startsWith('.github/') || path.startsWith('scripts/ci/')
    || /^tests\/ci-[^/]+\.test\.mjs$/.test(path);
}
function instructionPath(path) {
  return /(?:^|\/)AGENTS\.md$/i.test(path);
}
function documentationPath(path) {
  return ['README.md', 'backend/README.md', 'LICENSE', 'LICENSE.txt',
    'backend/THIRD-PARTY-NOTICES.txt', 'backend/cloud-sql-proxy-LICENSE.txt',
    'backend/tesseract-LICENSE.txt', 'backend/leptonica-LICENSE.txt',
    'dist/THIRD-PARTY-NOTICES.txt', 'dist/vendor/leaflet/LICENSE',
    'dist/vendor/maplibre/LICENSE.txt'].includes(path)
    || /^docs\/.+\.(?:md|txt)$/.test(path);
}
// Exact former server OCR paths keep conservative deletion/rename coverage,
// without pretending the removed implementation is part of the active inventory.
const retiredServerPhotoPaths = new Set([
  'backend/Otthonra.Api/PhotoContactRedaction.cs', 'backend/Otthonra.Tests/PhotoContactRedactionTests.cs',
  'backend/Otthonra.PhotoBench/Otthonra.PhotoBench.csproj', 'backend/Otthonra.PhotoBench/Program.cs',
  'scripts/benchmark-photo-ocr.mjs'
]);
// The retired OCR paths still select client checks for deletions/renames;
// they are deliberately outside the inventory of files required to exist.
const retiredClientOcrPaths = new Set([
  'dist/vendor/photo-scene-ocr/ort.wasm.min.mjs',
  'dist/vendor/photo-scene-ocr/ort-wasm-simd-threaded.mjs',
  'dist/vendor/photo-scene-ocr/ort-wasm-simd-threaded.wasm',
  'dist/vendor/photo-scene-ocr/ppocrv5-mobile-det.onnx',
  'dist/vendor/photo-scene-ocr/ppocrv6-small-rec-index.onnx',
  'dist/vendor/photo-ocr/LICENSE-js-sha256.txt',
  'dist/vendor/photo-ocr/LICENSE-leptonica.txt',
  'dist/vendor/photo-ocr/LICENSE-tesseract-core.txt',
  'dist/vendor/photo-ocr/LICENSE-tesseract-js.md',
  'dist/vendor/photo-ocr/LICENSE-tesseract.txt',
  'dist/vendor/photo-ocr/eng.traineddata.gz',
  'dist/vendor/photo-ocr/provenance.json',
  'dist/vendor/photo-ocr/sha256.min.js',
  'dist/vendor/photo-ocr/tesseract-core-lstm.js',
  'dist/vendor/photo-ocr/tesseract-core-lstm.wasm',
  'dist/vendor/photo-ocr/tesseract-core-simd-lstm.js',
  'dist/vendor/photo-ocr/tesseract-core-simd-lstm.wasm',
  'dist/vendor/photo-ocr/tesseract.min.js',
  'dist/vendor/photo-ocr/tesseract.min.js.LICENSE.txt',
  'dist/vendor/photo-ocr/worker.min.js',
  'dist/vendor/photo-ocr/worker.min.js.LICENSE.txt'
]);
export function classifyPath(path) {
  if (!validPath(path)) return {kind: 'unknown'};
  if (instructionPath(path)) return {kind: 'ignored'};
  if (policyPath(path)) return {kind: 'policy'};
  if (retiredClientOcrPaths.has(path)) return {kind: 'selected', owner: ownership(['static-checks'], ['workspace', 'onboarding', ...OCR_BROWSER_GROUP_IDS])};
  if (FULL_VALIDATION_PATHS.includes(path) || retiredServerPhotoPaths.has(path)) return {kind: 'full'};
  const owner = (Object.hasOwn(TEST_OWNERS, path) ? TEST_OWNERS[path] : null)
    ?? (Object.hasOwn(SOURCE_OWNERS, path) ? SOURCE_OWNERS[path] : null)
    ?? (documentationPath(path) ? ownership(['static-checks']) : null);
  return owner ? {kind: 'selected', owner} : {kind: 'unknown'};
}
function forcedReason(reason) {
  return typeof reason === 'string' && reason.trim() && reason.length <= 180
    && !/[\x00-\x1f\x7f]/.test(reason) ? reason.trim() : 'Full validation was explicitly requested.';
}

/** Fail closed when the caller cannot establish a complete, valid changed-path list. */
export function selectTests(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return full('The changed-path input is invalid.');
  }
  const {paths, forceFull = false, reason, complete = true, truncated = false} = options;
  if (typeof forceFull !== 'boolean' || complete !== true || truncated !== false) {
    return full('The changed-path list is incomplete or invalid.');
  }
  if (forceFull) return full(forcedReason(reason));
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_CHANGED_PATHS || !Array.from(paths).every(validPath)) {
    return full('A complete, bounded changed-path list is required.');
  }
  const changedPaths = [...new Set(paths)].sort();
  if (changedPaths.some(policyPath)) return full('CI policy, workflow, or validation tooling changed.');
  const selectedJobs = new Set(), selectedGroups = new Set();
  let backendMode = 'none';
  for (const path of changedPaths) {
    const classification = classifyPath(path);
    if (classification.kind === 'ignored') continue;
    if (classification.kind === 'full') return full('Reviewed shared dependencies require full validation.');
    if (classification.kind !== 'selected') return full(`A changed path has no reviewed CI classification: ${path.slice(0,100)}.`);
    const {owner} = classification;
    for (const job of owner.jobs) selectedJobs.add(job);
    for (const group of owner.browserGroups) selectedGroups.add(group);
    if (owner.backendMode === 'integration' || owner.backendMode === 'unit' && backendMode === 'none') backendMode = owner.backendMode;
  }
  return result('selected', ownership([...selectedJobs], [...selectedGroups], backendMode),
    selectedJobs.size ? 'Reviewed changed paths select their complete dependency groups.'
      : 'Only agent instruction files changed; no test groups are selected.');
}
