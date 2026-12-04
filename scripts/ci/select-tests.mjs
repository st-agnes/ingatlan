// This is an allowlist of reviewed dependency boundaries, not an extension-based
// frontend/backend guess. New code files and shared contracts require full validation.
// The caller must supply BOTH paths for renames and all paths for deletions.
export const CI_JOB_IDS = Object.freeze([
  'static-checks', 'container-package', 'browser-tests',
  'postal-street-integration', 'onboarding-integration', 'build-and-test', 'seed-importer'
]);
export const BROWSER_GROUP_IDS = Object.freeze(['map', 'locations', 'workspace', 'onboarding']);
export const MAX_CHANGED_PATHS = 10000;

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
    'tests/conversation-layout-browser.test.mjs'
  ],
  onboarding: [
    'tests/onboarding-browser.test.mjs', 'tests/public-listings-browser.test.mjs',
    'tests/landing-refund-browser.test.mjs', 'tests/tab-resume-browser.test.mjs',
    'tests/activity-notifications-browser.test.mjs'
  ]
};

function ownership(jobs = [], browserGroups = []) {
  const wantedJobs = new Set(jobs);
  if (browserGroups.length) wantedJobs.add('browser-tests');
  return Object.freeze({
    jobs: Object.freeze(CI_JOB_IDS.filter(job => wantedJobs.has(job))),
    browserGroups: Object.freeze(BROWSER_GROUP_IDS.filter(group => browserGroups.includes(group)))
  });
}

const tests = {};
function assign(paths, jobs, groups = []) {
  for (const path of paths) {
    const previous = tests[path] ?? ownership();
    tests[path] = ownership([...previous.jobs, ...jobs], [...previous.browserGroups, ...groups]);
  }
}
assign([
  'tests/model.test.mjs', 'tests/feedback.test.mjs', 'tests/seller-feedback-model.test.mjs',
  'tests/matching.test.mjs', 'tests/public-profile.test.mjs', 'tests/smoke-privacy.test.mjs',
  'tests/frontend.test.mjs', 'tests/api.test.mjs', 'tests/seller-feedback-api.test.mjs',
  'tests/accounts.test.mjs', 'tests/phone-number.test.mjs', 'tests/user-names.test.mjs', 'tests/development.test.mjs', 'tests/locations.test.mjs',
  'tests/neighborhood-client.test.mjs', 'tests/neighborhood-map.test.mjs',
  'tests/neighborhood-map-data.test.mjs', 'tests/street-client.test.mjs',
  'tests/street-index-performance.test.mjs', 'tests/street-search-browser.test.mjs',
  'tests/areas.test.mjs', 'tests/regions.test.mjs', 'tests/attributes.test.mjs',
  'tests/contact-policy.test.mjs', 'tests/public-listings.test.mjs',
  'tests/listing-navigation.test.mjs', 'tests/gcp-deployment.test.mjs',
  'tests/gcp-verification.test.mjs', 'tests/gcp-ci-validation.test.mjs',
  'tests/gcp-run-config.test.mjs', 'tests/gcp-initializer.test.mjs',
  'tests/gcp-bootstrap.test.mjs', 'tests/gcp-mysql.test.mjs', 'tests/gcp-firebase.test.mjs',
  'tests/gcp-runner.test.mjs', 'tests/gcp-push.test.mjs', 'tests/gcp-status.test.mjs',
  'tests/gcp-seed.test.mjs', 'tests/demo-data.test.mjs', 'tests/startup-seed-packaging.test.mjs',
  'tests/neighborhood-runtime-data.test.py', 'tests/street-data.test.py'
], ['static-checks']);
for (const [group, paths] of Object.entries(browserTests)) assign(paths, [], [group]);
assign(['tests/onboarding.test.mjs', 'tests/gcp-deployment.test.mjs'], ['onboarding-integration']);
assign([
  'tests/development-smoke.mjs', 'tests/hosted-browser.test.mjs',
  'tests/feedback-scenario-browser.test.mjs', 'backend/fixtures/previous-schema.sql',
  'backend/smoke.mjs', 'backend/neighborhood-smoke.mjs', 'backend/matching-smoke.mjs',
  'backend/matching-store-smoke.py', 'backend/seller-feedback-smoke.mjs',
  'backend/seller-feedback-store.py', 'backend/upgrade-smoke.mjs',
  'backend/attributes-smoke.mjs', 'backend/areas-smoke.mjs', 'backend/seller-form-smoke.mjs',
  'backend/broker-smoke.mjs', 'backend/report-store-smoke.py',
  'backend/interaction-smoke.mjs', 'backend/interaction-store-smoke.py',
  'backend/landing-refund-smoke.mjs', 'backend/refund-store-smoke.py',
  'backend/landing-selection-smoke.mjs', 'backend/deployment-smoke.mjs',
  'backend/deployment-init-smoke.mjs', 'backend/form-refinements-smoke.mjs',
  'backend/public-listing-smoke.mjs', 'backend/public-budget-smoke.mjs'
], ['build-and-test']);
assign([
  'backend/startup-seed-smoke.mjs', 'backend/startup-seed-store.py',
  'backend/street-store-smoke.py', 'backend/street-smoke.mjs'
], ['postal-street-integration', 'build-and-test']);
assign([
  'backend/onboarding-smoke.mjs', 'backend/onboarding-store.py',
  'backend/activity-notifications-smoke.mjs', 'backend/activity-notifications-store.py'
], ['onboarding-integration']);
assign(['backend/onboarding-store.py'], ['build-and-test']);
assign(['backend/seed-smoke.mjs'], ['seed-importer']);
// Test project C# sources are compiled only by build-and-test. Keep this exact:
// a new project file, helper outside this inventory, or build config stays full.
assign([
  'ActivityNotificationsTests', 'ApiResponseCompressionTests', 'AreaLocationTests',
  'BrokerAccountTests', 'CloudSqlProxyAuthenticationTests', 'ContactTextPolicyTests',
  'DatabaseDeploymentTests', 'DeploymentSettingsTests', 'EntityCreationTests',
  'FlatAmenitiesTests', 'FloorRefinementTests', 'HostedFixturePlanCollection',
  'IncomingLikeCountTests', 'InteractionTests', 'LegacyStreetCatalogReference',
  'LikeRefundTests', 'ListingPrivacyEnergyTests', 'ListingProfileOptionsTests',
  'LocationRelationshipConcurrencyTests', 'LocationStorageSchemaTests', 'LocationTests',
  'MatchingGeographyTests', 'MatchingRankingTests', 'MatchingTests',
  'NeighborhoodMatchingTests', 'NeighborhoodRuntimeDataTests', 'NotificationVisitsTests',
  'PaymentSignatureTests', 'PhoneRequirementTests', 'PrebuiltStreetCatalogParityTests',
  'PrebuiltStreetIndexFormatTests', 'PropertyAttributeTests', 'PropertyGeocodingTests',
  'PublicBudgetPublicTests', 'PublicBudgetTests', 'PublicLandingTests',
  'PublicListingConnectionsTests', 'PublicListingContextTests', 'PublicListingsTests',
  'PublicProfileTests', 'RecommendationQueryTests', 'SchemaAndInputTests',
  'SearchLocationIndexTests', 'SellerFeedbackPolicyTests', 'SellerFeedbackSchemaTests',
  'SellerFormTests', 'StreetCatalogTests', 'StreetMatchingTests',
  'TestActivitySeedTests', 'TestDataSeedTests'
].map(name => `backend/Otthonra.Tests/${name}.cs`), ['build-and-test']);
assign(['backend/smoke-address.mjs'], ['postal-street-integration', 'onboarding-integration', 'build-and-test']);
assign(['backend/smoke-privacy.mjs'], ['static-checks', 'build-and-test']);
assign(['tests/editor-browser-helpers.mjs', 'tests/map-browser-network.mjs'], ['static-checks', 'build-and-test'], BROWSER_GROUP_IDS);

// Export the inventory so its coverage can be checked against the real workflow
// and browser runner. The planner itself never reads repository files or APIs.
export const TEST_OWNERS = Object.freeze(tests);

const sourceOwners = Object.freeze({
  // This module also supplies demo matching geometry. Exercise every client
  // consumer plus the static matching/model contracts, without starting SQL.
  'dist/location-map.js': ownership(['static-checks'], BROWSER_GROUP_IDS),
  // Map styling and its rendering engine do not change geographic/matching data.
  'dist/location-map.css': ownership(['static-checks'], ['map', 'onboarding']),
  'dist/vendor/maplibre/maplibre-gl.css': ownership(['static-checks'], ['map', 'onboarding']),
  'dist/vendor/maplibre/maplibre-gl.mjs': ownership(['static-checks'], ['map', 'onboarding']),
  'dist/vendor/maplibre/maplibre-gl-worker.mjs': ownership(['static-checks'], ['map', 'onboarding']),
  // Public detail controls are used from discovery as well as anonymous landing.
  'dist/public-listings.js': ownership(['static-checks'], ['workspace', 'onboarding']),
  'dist/public-listings.css': ownership(['static-checks'], ['workspace', 'onboarding']),
  'dist/matching-presentation.js': ownership(['static-checks'], ['workspace', 'onboarding']),
  'dist/interest.js': ownership(['static-checks', 'build-and-test'], ['workspace', 'onboarding']),
  // The shared application shell also hosts real API authentication and forms.
  'dist/app.js': ownership(['static-checks', 'onboarding-integration', 'build-and-test'], BROWSER_GROUP_IDS),
  'dist/style.css': ownership(['static-checks'], BROWSER_GROUP_IDS),
  'dist/attribute-card-art.js': ownership(['static-checks', 'build-and-test'], BROWSER_GROUP_IDS)
});

function result(mode, selection, reason) {
  return {mode, jobs: [...selection.jobs], browserGroups: [...selection.browserGroups], reason};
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
  return path === 'AGENTS.md' || path.endsWith('/AGENTS.md')
    || path.startsWith('.github/') || path.startsWith('scripts/ci/')
    || /^tests\/ci-[^/]+\.test\.mjs$/.test(path);
}
function documentationPath(path) {
  return ['README.md', 'backend/README.md', 'LICENSE', 'LICENSE.txt',
    'backend/THIRD-PARTY-NOTICES.txt', 'backend/cloud-sql-proxy-LICENSE.txt',
    'dist/THIRD-PARTY-NOTICES.txt', 'dist/vendor/leaflet/LICENSE',
    'dist/vendor/maplibre/LICENSE.txt'].includes(path)
    || /^docs\/.+\.(?:md|txt)$/.test(path);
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
  for (const path of changedPaths) {
    const owner = (Object.hasOwn(TEST_OWNERS, path) ? TEST_OWNERS[path] : null)
      ?? (Object.hasOwn(sourceOwners, path) ? sourceOwners[path] : null)
      ?? (documentationPath(path) ? ownership(['static-checks']) : null);
    if (!owner) return full('A changed path has shared or unreviewed dependencies.');
    for (const job of owner.jobs) selectedJobs.add(job);
    for (const group of owner.browserGroups) selectedGroups.add(group);
  }
  return result('selected', ownership([...selectedJobs], [...selectedGroups]),
    'Reviewed changed paths select their complete dependency groups.');
}
